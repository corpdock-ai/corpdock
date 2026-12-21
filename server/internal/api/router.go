package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/observability"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

type Server struct {
	cfg           config.Config
	store         *db.Store
	vault         *crypto.Vault
	registry      *core.Registry
	billing       *gov.BillingEngine
	exporter      *observability.Exporter
	scheduler     *gov.AutomationScheduler
	runHub        *drivers.RunHub
	imManager     *drivers.IMManager
	longConn      *drivers.IMLongConnManager
	imAsyncSem    chan struct{}
	apiKeyLimiter *apiKeyRateLimiter
	loginLimiter  *loginRateLimiter
	accountLocker *accountLockTracker
	httpMetrics   *httpMetricsCollector
}

func NewServer(
	cfg config.Config,
	store *db.Store,
	vault *crypto.Vault,
	reg *core.Registry,
	billing *gov.BillingEngine,
	exporter *observability.Exporter,
	scheduler *gov.AutomationScheduler,
) http.Handler {
	s := &Server{
		cfg:           cfg,
		store:         store,
		vault:         vault,
		registry:      reg,
		billing:       billing,
		exporter:      exporter,
		scheduler:     scheduler,
		runHub:        drivers.NewRunHub(),
		imManager:     drivers.NewIMManager(),
		longConn:      drivers.NewIMLongConnManager(),
		imAsyncSem:    make(chan struct{}, 16),
		apiKeyLimiter: newAPIKeyRateLimiter(),
		loginLimiter:  newLoginRateLimiter(),
		accountLocker: newAccountLockTracker(),
		httpMetrics:   newHTTPMetricsCollector(),
	}
	if reg != nil {
		if eino, ok := reg.Agent.(*drivers.EinoAgentEngine); ok {
			eino.WithRunHub(s.runHub)
		}
	}
	s.syncCustomDLPTermsFromDB(context.Background())
	s.recoverStaleAsyncJobs()
	mux := http.NewServeMux()

	// Health, Metrics, Auth/Identity & Pluggable Module Space
	mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	mux.HandleFunc("GET /metrics", s.handlePrometheusMetrics)
	mux.HandleFunc("GET /api/v1/system/metrics", s.handlePrometheusMetrics)
	mux.HandleFunc("GET /api/v1/system/telemetry", s.handleSystemTelemetry)
	mux.HandleFunc("GET /api/v1/system/config-snapshot", s.handleExportConfigSnapshot)
	mux.HandleFunc("GET /api/v1/auth/config", s.handleAuthConfigGet)
	mux.HandleFunc("PUT /api/v1/auth/config", s.handleAuthConfigPut)
	mux.HandleFunc("GET /api/v1/auth/me", s.handleAuthMe)
	mux.HandleFunc("GET /api/v1/me/summary", s.handleMeSummary)
	mux.HandleFunc("POST /api/v1/me/quota-request", s.handleCreateQuotaRequest)
	mux.HandleFunc("GET /api/v1/me/quota-requests", s.handleListMyQuotaRequests)
	mux.HandleFunc("GET /api/v1/me/usage-summary", s.handleMyUsageSummary)
	mux.HandleFunc("POST /api/v1/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/v1/auth/register", s.handleAuthRegister)
	mux.HandleFunc("POST /api/v1/auth/refresh", s.handleAuthRefresh)
	mux.HandleFunc("POST /api/v1/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("POST /api/v1/auth/password", s.handleAuthSetPassword)
	mux.HandleFunc("POST /api/v1/auth/revoke-my-sessions", s.handleRevokeMySessions)
	mux.HandleFunc("POST /api/v1/system/seed-demo", s.handleSeedDemoTemplates)
	mux.HandleFunc("GET /api/v1/system/diagnostics", s.handleSystemDiagnostics)
	mux.HandleFunc("GET /api/v1/search/global", s.handleGlobalSearch)
	mux.HandleFunc("GET /api/v1/system/drivers", s.handleDrivers)
	mux.HandleFunc("GET /api/v1/system/modules", s.handleGetModules)
	mux.HandleFunc("PUT /api/v1/system/modules", s.handleUpdateModules)

	// Workspace Chat SSE (with Background RunHub + Disconnect Resume + Cancel), File Upload, Session Fork/Rewind/Search, Artifacts & Portal
	mux.HandleFunc("POST /api/v1/chat/stream", s.handleChatStream)
	mux.HandleFunc("GET /api/v1/sessions/{id}/status", s.handleSessionRunStatus)
	mux.HandleFunc("GET /api/v1/sessions/{id}/stream", s.handleSessionResumeStream)
	mux.HandleFunc("POST /api/v1/sessions/{id}/cancel", s.handleSessionCancel)
	mux.HandleFunc("POST /api/v1/sessions/{id}/steer", s.handleSessionSteer)
	mux.HandleFunc("POST /api/v1/sessions/{id}/upload", s.handleSessionUpload)
	mux.HandleFunc("GET /api/v1/sessions/{id}/sandbox/files", s.handleListSessionSandboxFiles)
	mux.HandleFunc("GET /api/v1/sessions/{id}/sandbox/download", s.handleDownloadSessionSandboxFile)
	mux.HandleFunc("DELETE /api/v1/sessions/{id}/sandbox/files", s.handleCleanSessionSandboxFiles)
	mux.HandleFunc("GET /api/v1/sessions", s.handleListSessions)
	mux.HandleFunc("GET /api/v1/sessions/search", s.handleSearchSessions)
	mux.HandleFunc("POST /api/v1/sessions/batch-delete", s.handleBatchDeleteSessions)
	mux.HandleFunc("PATCH /api/v1/sessions/{id}", s.handlePatchSession)
	mux.HandleFunc("DELETE /api/v1/sessions/{id}", s.handleDeleteSession)
	mux.HandleFunc("POST /api/v1/sessions/{id}/fork", s.handleForkSession)
	mux.HandleFunc("POST /api/v1/sessions/{id}/rewind", s.handleRewindSession)
	mux.HandleFunc("GET /api/v1/sessions/{id}/events", s.handleSessionEvents)
	mux.HandleFunc("GET /api/v1/sessions/{id}/context-stats", s.handleGetSessionContextStats)
	mux.HandleFunc("POST /api/v1/sessions/{id}/compact", s.handleCompactSession)
	mux.HandleFunc("POST /api/v1/sessions/{id}/uncompact", s.handleUncompactSession)
	mux.HandleFunc("POST /api/v1/sessions/{id}/confirm-action", s.handleConfirmSessionAction)
	mux.HandleFunc("DELETE /api/v1/sessions/{id}/trusted-tools", s.handleResetSessionTrustedTools)
	mux.HandleFunc("PUT /api/v1/sessions/{id}/pinned-instructions", s.handleUpdateSessionPinnedInstructions)
	mux.HandleFunc("GET /api/v1/sessions/{id}/debug-bundle", s.handleSessionDebugBundle)
	mux.HandleFunc("GET /api/v1/sessions/{id}/export", s.handleExportSession)
	mux.HandleFunc("POST /api/v1/sessions/{id}/archive-to-kb", s.handleArchiveSessionToKB)
	mux.HandleFunc("POST /api/v1/sessions/{id}/share", s.handleCreateSessionShare)
	mux.HandleFunc("GET /api/v1/sessions/{id}/shares", s.handleListSessionShares)
	mux.HandleFunc("GET /api/v1/shares", s.handleListAllShares)
	mux.HandleFunc("POST /api/v1/shares/revoke-all", s.handleRevokeAllShares)
	mux.HandleFunc("DELETE /api/v1/shares/{token}", s.handleRevokeSessionShare)
	mux.HandleFunc("GET /api/v1/public/shares/{token}", s.handleGetPublicShare)
	mux.HandleFunc("GET /api/v1/artifacts", s.handleListArtifacts)
	mux.HandleFunc("POST /api/v1/artifacts/batch-zip", s.handleBatchZipArtifacts)
	mux.HandleFunc("POST /api/v1/artifacts/batch-delete", s.handleBatchDeleteArtifacts)
	mux.HandleFunc("GET /api/v1/artifacts/{id}/preview", s.handlePreviewArtifact)
	mux.HandleFunc("DELETE /api/v1/artifacts/{id}", s.handleDeleteArtifact)
	mux.HandleFunc("GET /api/v1/artifacts/{id}/download", s.handleDownloadArtifact)
	mux.HandleFunc("POST /api/v1/artifacts/{id}/archive-to-kb", s.handleArchiveArtifactToKB)
	mux.HandleFunc("GET /api/v1/portal/overview", s.handlePortalOverview)

	// WMA: Agents, Versions, Access, Metrics, Traces, Runtimes, Skills, Connectors, Credentials, Knowledge Bases
	mux.HandleFunc("GET /api/v1/agents", s.handleListAgents)
	mux.HandleFunc("POST /api/v1/agents", s.handleCreateAgent)
	mux.HandleFunc("PUT /api/v1/agents/{id}", s.handleUpdateAgent)
	mux.HandleFunc("DELETE /api/v1/agents/{id}", s.handleDeleteAgent)
	mux.HandleFunc("POST /api/v1/agents/draft", s.handleDraftAgentFromPrompt)
	mux.HandleFunc("POST /api/v1/agents/{id}/clone", s.handleCloneAgent)
	mux.HandleFunc("PUT /api/v1/agents/{id}/access", s.handleUpdateAgentAccess)
	mux.HandleFunc("PUT /api/v1/agents/{id}/publish-scope", s.handleUpdateAgentPublishScope)
	mux.HandleFunc("POST /api/v1/agents/{id}/dispatch", s.handleDispatchAgentAnnouncement)
	mux.HandleFunc("GET /api/v1/agents/{id}/agent-card.json", s.handleAgentCard)
	mux.HandleFunc("GET /api/v1/agents/{id}/versions", s.handleListAgentVersions)
	mux.HandleFunc("POST /api/v1/agents/{id}/versions", s.handleCreateAgentVersion)
	mux.HandleFunc("PUT /api/v1/agents/{id}/traffic", s.handleUpdateAgentTraffic)
	mux.HandleFunc("DELETE /api/v1/agents/{id}/versions/{vid}", s.handleDeleteAgentVersion)
	mux.HandleFunc("POST /api/v1/agents/{id}/versions/{vid}/rollback", s.handleRollbackAgentVersion)
	mux.HandleFunc("GET /api/v1/agents/{id}/metrics", s.handleAgentMetrics)

	mux.HandleFunc("GET /api/v1/traces", s.handleListTraces)
	mux.HandleFunc("GET /api/v1/traces/{id}", s.handleGetTraceDetail)
	mux.HandleFunc("POST /api/v1/traces/{id}/feedback", s.handleTraceFeedback)

	mux.HandleFunc("GET /api/v1/runtimes", s.handleListRuntimes)
	mux.HandleFunc("POST /api/v1/runtimes/sweep", s.handleSweepRuntimes)
	mux.HandleFunc("DELETE /api/v1/runtimes/{id}", s.handleDestroyRuntime)

	// Enterprise Skills 2.0 (Multi-File Bundles + Static Security Scanner + Categories + Batch + Usage Stats)
	mux.HandleFunc("GET /api/v1/skills", s.handleListSkillsV6)
	mux.HandleFunc("POST /api/v1/skills", s.handleCreateSkillV6)
	mux.HandleFunc("POST /api/v1/skills/batch", s.handleBatchSkills)
	mux.HandleFunc("POST /api/v1/skills/rescan-all", s.handleRescanAllSkills)
	mux.HandleFunc("POST /api/v1/skills/import-zip", s.handleImportSkillZip)
	mux.HandleFunc("GET /api/v1/skills/stats", s.handleSkillStats)
	mux.HandleFunc("GET /api/v1/skills/{id}", s.handleGetSkillDetail)
	mux.HandleFunc("PUT /api/v1/skills/{id}", s.handleUpdateSkillV6)
	mux.HandleFunc("DELETE /api/v1/skills/{id}", s.handleDeleteSkillV6)
	mux.HandleFunc("PUT /api/v1/skills/{id}/files", s.handleUpsertSkillFile)
	mux.HandleFunc("DELETE /api/v1/skills/{id}/files", s.handleDeleteSkillFile)
	mux.HandleFunc("GET /api/v1/skills/{id}/export-zip", s.handleExportSkillZip)
	mux.HandleFunc("POST /api/v1/skills/{id}/scan", s.handleRescanSkill)
	mux.HandleFunc("POST /api/v1/skills/{id}/override-risk", s.handleOverrideSkillRisk)
	mux.HandleFunc("GET /api/v1/skills/{id}/scan-report", s.handleDownloadSkillScanReport)
	mux.HandleFunc("GET /api/v1/skill-categories", s.handleListSkillCategories)
	mux.HandleFunc("POST /api/v1/skill-categories", s.handleCreateSkillCategory)
	mux.HandleFunc("PUT /api/v1/skill-categories/{id}", s.handleUpdateSkillCategory)
	mux.HandleFunc("DELETE /api/v1/skill-categories/{id}", s.handleDeleteSkillCategory)

	// Enterprise Agent Regression Eval Suites (v0.1.15)
	mux.HandleFunc("GET /api/v1/evals/suites", s.handleListEvalSuites)
	mux.HandleFunc("POST /api/v1/evals/suites", s.handleCreateEvalSuite)
	mux.HandleFunc("PUT /api/v1/evals/suites/{id}", s.handleUpdateEvalSuite)
	mux.HandleFunc("DELETE /api/v1/evals/suites/{id}", s.handleDeleteEvalSuite)
	mux.HandleFunc("POST /api/v1/evals/suites/{id}/run", s.handleRunEvalSuite)
	mux.HandleFunc("GET /api/v1/evals/suites/{id}/runs", s.handleListEvalRuns)

	// Persistent RAG / Embedding / Parser Benchmark History & A/B Comparison (v0.1.214)
	mux.HandleFunc("GET /api/v1/benchmarks/suites", s.handleListBenchmarkSuites)
	mux.HandleFunc("POST /api/v1/benchmarks/run-batch", s.handleRunBenchmarkBatch)
	mux.HandleFunc("GET /api/v1/benchmarks/batch-jobs", s.handleListBenchmarkBatchJobs)
	mux.HandleFunc("POST /api/v1/benchmarks/batch-jobs/{id}/cancel", s.handleCancelBenchmarkBatchJob)
	mux.HandleFunc("GET /api/v1/benchmarks/runs", s.handleListBenchmarkRuns)
	mux.HandleFunc("POST /api/v1/benchmarks/runs", s.handleCreateBenchmarkRun)
	mux.HandleFunc("GET /api/v1/benchmarks/runs/{id}", s.handleGetBenchmarkRun)
	mux.HandleFunc("DELETE /api/v1/benchmarks/runs/{id}", s.handleDeleteBenchmarkRun)
	mux.HandleFunc("GET /api/v1/benchmarks/compare", s.handleCompareBenchmarkRuns)
	mux.HandleFunc("GET /api/v1/benchmarks/summary", s.handleBenchmarkSummary)
	mux.HandleFunc("GET /api/v1/jobs", s.handleListAsyncJobs)

	// Connectors 2.0 (Gateway preview + Policy + Stats), Read-Only SQL DataSources & Credentials 2.0
	mux.HandleFunc("GET /api/v1/datasources", s.handleListDataSources)
	mux.HandleFunc("POST /api/v1/datasources", s.handleCreateDataSource)
	mux.HandleFunc("PUT /api/v1/datasources/{id}", s.handleUpdateDataSource)
	mux.HandleFunc("DELETE /api/v1/datasources/{id}", s.handleDeleteDataSource)
	mux.HandleFunc("POST /api/v1/datasources/{id}/test", s.handleTestDataSource)
	mux.HandleFunc("GET /api/v1/datasources/{id}/schema", s.handleInspectDataSourceSchema)
	mux.HandleFunc("POST /api/v1/datasources/{id}/query", s.handleQueryDataSource)
	mux.HandleFunc("GET /api/v1/connectors", s.handleListConnectorsV7)
	mux.HandleFunc("POST /api/v1/connectors", s.handleCreateConnectorV7)
	mux.HandleFunc("POST /api/v1/connectors/probe", s.handleProbeConnector)
	mux.HandleFunc("POST /api/v1/connectors/health-sweep", s.handleConnectorHealthSweep)
	mux.HandleFunc("GET /api/v1/connectors/stats", s.handleConnectorStats)
	mux.HandleFunc("PUT /api/v1/connectors/{id}", s.handleUpdateConnectorV7)
	mux.HandleFunc("DELETE /api/v1/connectors/{id}", s.handleDeleteConnectorV7)
	mux.HandleFunc("POST /api/v1/connectors/{id}/sync", s.handleSyncConnector)
	mux.HandleFunc("POST /api/v1/connectors/{id}/call", s.handleCallConnectorTool)
	mux.HandleFunc("PUT /api/v1/connectors/{id}/personal-credential", s.handleUpsertPersonalConnectorCred)
	mux.HandleFunc("DELETE /api/v1/connectors/{id}/personal-credential", s.handleDeletePersonalConnectorCred)

	mux.HandleFunc("GET /api/v1/enterprise/executive-summary", s.handleExecutiveSummary)
	mux.HandleFunc("GET /api/v1/enterprise/readiness-brief", s.handleEnterpriseReadinessBrief)
	mux.HandleFunc("POST /api/v1/enterprise/executive-report/push", s.handlePushExecutiveReport)
	mux.HandleFunc("GET /api/v1/enterprise/backup/export", s.handleExportEnterpriseBackup)
	mux.HandleFunc("POST /api/v1/enterprise/backup/validate", s.handleValidateEnterpriseBackup)
	mux.HandleFunc("POST /api/v1/enterprise/backup/import", s.handleImportEnterpriseBackup)
	mux.HandleFunc("GET /api/v1/workspace/announcement", s.handleGetWorkspaceAnnouncement)
	mux.HandleFunc("PUT /api/v1/workspace/announcement", s.handleUpdateWorkspaceAnnouncement)
	mux.HandleFunc("GET /api/v1/workspace/branding", s.handleGetWorkspaceBranding)
	mux.HandleFunc("PUT /api/v1/workspace/branding", s.handleUpdateWorkspaceBranding)
	mux.HandleFunc("GET /api/v1/knowledge-bases/gaps", s.handleKnowledgeGaps)
	mux.HandleFunc("GET /api/v1/knowledge-bases/review-radar", s.handleKBReviewRadar)
	mux.HandleFunc("GET /api/v1/knowledge-bases/permission-matrix", s.handleKBPermissionMatrix)
	mux.HandleFunc("GET /api/v1/portal/starter-packs", s.handleListStarterPacks)
	mux.HandleFunc("POST /api/v1/portal/starter-packs/{id}/install", s.handleInstallStarterPack)
	mux.HandleFunc("GET /api/v1/notifications", s.handleListNotifications)
	mux.HandleFunc("GET /api/v1/approvals", s.handleListApprovals)
	mux.HandleFunc("GET /api/v1/approvals/export", s.handleExportApprovals)
	mux.HandleFunc("GET /api/v1/approvals/policy", s.handleGetApprovalPolicy)
	mux.HandleFunc("PUT /api/v1/approvals/policy", s.handleUpdateApprovalPolicy)
	mux.HandleFunc("POST /api/v1/approvals/batch-decide", s.handleBatchApprovalDecision)
	mux.HandleFunc("POST /api/v1/approvals/{id}/decision", s.handleApprovalDecision)

	mux.HandleFunc("GET /api/v1/credentials", s.handleListCredentials)
	mux.HandleFunc("POST /api/v1/credentials", s.handleCreateCredential)
	mux.HandleFunc("POST /api/v1/credentials/{id}/rotate", s.handleRotateCredential)
	mux.HandleFunc("DELETE /api/v1/credentials/{id}", s.handleDeleteCredential)

	mux.HandleFunc("GET /api/v1/knowledge-bases", s.handleListKBs)
	mux.HandleFunc("POST /api/v1/knowledge-bases", s.handleCreateKB)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}", s.handleUpdateKB)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}", s.handleDeleteKB)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/images", s.handleListKBImages)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/images/{chunkId}", s.handleUpdateKBImageCaption)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/health", s.handleKBHealthDiagnostics)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/analytics", s.handleKBAnalytics)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/documents", s.handleListKBDocs)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/documents/export-csv", s.handleExportKBGovernanceCSV)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/batch-review", s.handleBatchReviewKBDocs)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/documents/{docId}", s.handleGetKBDocument)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents", s.handleUploadKBDoc)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}/documents/{docId}", s.handleDeleteKBDoc)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/documents/{docId}/chunks", s.handleListDocChunks)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/chunks", s.handleCreateDocChunk)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/chunks/{chunkId}", s.handleUpdateChunk)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/chunks/{chunkId}/revisions", s.handleListKBChunkRevisions)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/chunks/{chunkId}/revisions/{revId}/rollback", s.handleRollbackKBChunkRevision)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}/chunks/{chunkId}", s.handleDeleteChunk)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/faq/import", s.handleImportFAQ)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/faq/entries", s.handleListFAQEntries)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/faq/entries", s.handleCreateFAQEntry)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/faq/entries/{entryId}", s.handleUpdateFAQEntry)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}/faq/entries/{entryId}", s.handleDeleteFAQEntry)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/faq/batch", s.handleBatchImportFAQ)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/faq/export", s.handleExportFAQ)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/import-url", s.handleImportKBURL)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/documents/{docId}/tags", s.handleUpdateDocTags)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/rechunk", s.handleRechunkDoc)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/documents/{docId}/content", s.handleUpdateKBDocContent)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/documents/{docId}/revisions", s.handleListKBDocRevisions)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/revisions/{revId}/rollback", s.handleRollbackKBDocRevision)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/documents/{docId}/governance", s.handleUpdateKBDocGovernance)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/auto-tag", s.handleAutoTagKBDoc)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/reparse", s.handleReparseKBDoc)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/{docId}/refresh-url", s.handleRefreshKBDocURL)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/batch-delete", s.handleBatchDeleteKBDocs)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/batch-tags", s.handleBatchTagKBDocs)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/documents/move", s.handleMoveKBDocs)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/graph/extract", s.handleExtractKBGraphV11)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/graph/extract/status", s.handleGetKBGraphExtractStatus)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/graph", s.handleGetKBGraphV11)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/graph/entities", s.handleCreateKBEntity)
	mux.HandleFunc("PUT /api/v1/knowledge-bases/{id}/graph/entities/{entId}", s.handleUpdateKBEntity)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}/graph/entities/{entId}", s.handleDeleteKBEntity)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/graph/relations", s.handleCreateKBRelation)
	mux.HandleFunc("DELETE /api/v1/knowledge-bases/{id}/graph/relations/{relId}", s.handleDeleteKBRelation)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/graph/query", s.handleQueryKBGraph)
	mux.HandleFunc("GET /api/v1/graph/plugins", s.handleGetGraphPlugins)
	mux.HandleFunc("PUT /api/v1/graph/plugins", s.handleUpdateGraphPlugins)
	mux.HandleFunc("POST /api/v1/graph/lightrag/test", s.handleTestLightRAG)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/upload", s.handleUploadKBFile)
	mux.HandleFunc("GET /api/v1/knowledge-bases/{id}/export", s.handleExportKBZip)
	mux.HandleFunc("POST /api/v1/knowledge-bases/{id}/import-zip", s.handleImportKBZip)
	mux.HandleFunc("POST /api/v1/knowledge-bases/reindex", s.handleReindexKBs)
	mux.HandleFunc("GET /api/v1/knowledge-bases/reindex/status", s.handleGetReindexStatus)
	mux.HandleFunc("POST /api/v1/knowledge-bases/search", s.handleSearchKB)

	// v0.4 RAG Chunk Preview Debugger, Rerank & External RAGFlow Plugin APIs
	mux.HandleFunc("POST /api/v1/rag/chunk-preview", s.handleChunkPreview)
	mux.HandleFunc("GET /api/v1/rag/plugins", s.handleGetRAGPlugins)
	mux.HandleFunc("PUT /api/v1/rag/plugins", s.handleUpdateRAGPlugins)
	mux.HandleFunc("POST /api/v1/rag/rerank/test", s.handleTestRerank)
	mux.HandleFunc("POST /api/v1/rag/ragflow/test", s.handleTestRAGFlow)

	// v1.3 -> v2.0 Official Standalone WeKnora DocReader (MIT) gRPC Parser Catalog & Overrides
	mux.HandleFunc("GET /api/v1/parser/info", s.handleGetParserInfo)
	mux.HandleFunc("POST /api/v1/parser/test", s.handleTestParser)
	mux.HandleFunc("GET /api/v1/parser/engines", s.handleListParserEngines)
	mux.HandleFunc("PUT /api/v1/parser/engines", s.handleUpdateParserEngines)
	mux.HandleFunc("POST /api/v1/knowledge-bases/recommend-graph-tags", s.handleRecommendGraphTags)

	// v2.0 Built-in Right-Path 22-Tool Catalog (Per-Agent Policy Picker)
	mux.HandleFunc("GET /api/v1/tools/catalog", s.handleListToolsCatalog)

	// v2.0 Pluggable Enterprise Web Search Settings (DuckDuckGo / SearXNG / Tavily / Bocha / Brave)
	mux.HandleFunc("GET /api/v1/web-search/settings", s.handleGetWebSearchSettings)
	mux.HandleFunc("PUT /api/v1/web-search/settings", s.handleUpdateWebSearchSettings)
	mux.HandleFunc("POST /api/v1/web-search/test", s.handleTestWebSearch)

	// Billing, Credits & Observability
	mux.HandleFunc("GET /api/v1/billing/summary", s.handleBillingSummary)
	mux.HandleFunc("GET /api/v1/billing/export", s.handleExportBillingLedger)
	mux.HandleFunc("POST /api/v1/billing/recharge", s.handleBillingRecharge)
	mux.HandleFunc("PUT /api/v1/billing/settings", s.handleBillingSettings)
	mux.HandleFunc("POST /api/v1/billing/reset-monthly-budgets", s.handleBillingResetMonthlyBudgets)
	mux.HandleFunc("POST /api/v1/billing/departments/{id}/budget", s.handleUpdateDepartmentBudget)
	mux.HandleFunc("GET /api/v1/billing/policy", s.handleGetBillingPolicy)
	mux.HandleFunc("PUT /api/v1/billing/policy", s.handleUpdateBillingPolicy)
	mux.HandleFunc("GET /api/v1/observability/settings", s.handleGetObservability)
	mux.HandleFunc("PUT /api/v1/observability/settings", s.handleUpdateObservability)
	mux.HandleFunc("POST /api/v1/observability/test", s.handleTestObservability)

	// Enterprise Governance: Models, Org/RBAC, Multi-IM Bindings, Channels, Automations, Audit
	mux.HandleFunc("GET /api/v1/models", s.handleListModels)
	mux.HandleFunc("GET /api/v1/models/health-summary", s.handleModelHealthSummary)
	mux.HandleFunc("POST /api/v1/models", s.handleCreateModel)
	mux.HandleFunc("POST /api/v1/models/probe", s.handleProbeModel)
	mux.HandleFunc("PUT /api/v1/models/reorder", s.handleReorderModels)
	mux.HandleFunc("PUT /api/v1/models/{id}", s.handleUpdateModel)
	mux.HandleFunc("DELETE /api/v1/models/{id}", s.handleDeleteModel)
	mux.HandleFunc("POST /api/v1/models/{id}/test", s.handleTestModel)
	mux.HandleFunc("POST /api/v1/models/{id}/failover/reset", s.handleResetModelFailover)
	mux.HandleFunc("POST /api/v1/models/compare", s.handleCompareModels)

	// Unified WorkBuddy Enterprise Policy Engine (Restrict / Block + Permission Lookup) & Security Center
	mux.HandleFunc("GET /api/v1/policies", s.handleListPolicies)
	mux.HandleFunc("POST /api/v1/policies", s.handleCreatePolicy)
	mux.HandleFunc("PUT /api/v1/policies/{id}", s.handleUpdatePolicy)
	mux.HandleFunc("DELETE /api/v1/policies/{id}", s.handleDeletePolicy)
	mux.HandleFunc("GET /api/v1/policies/evaluate", s.handleEvaluatePolicies)
	mux.HandleFunc("GET /api/v1/security/settings", s.handleGetSecuritySettings)
	mux.HandleFunc("PUT /api/v1/security/settings", s.handleUpdateSecuritySettings)
	mux.HandleFunc("POST /api/v1/security/self-test", s.handleSecuritySelfTest)
	mux.HandleFunc("GET /api/v1/security/compliance-report", s.handleSecurityComplianceReport)
	mux.HandleFunc("GET /api/v1/security/compliance-pack", s.handleDownloadCompliancePack)

	mux.HandleFunc("GET /api/v1/departments", s.handleListDepartments)
	mux.HandleFunc("POST /api/v1/departments", s.handleCreateDepartment)
	mux.HandleFunc("DELETE /api/v1/departments/{id}", s.handleDeleteDepartment)
	mux.HandleFunc("GET /api/v1/users", s.handleListUsers)
	mux.HandleFunc("POST /api/v1/users", s.handleCreateUser)
	mux.HandleFunc("POST /api/v1/users/onboard", s.handleOnboardUser)
	mux.HandleFunc("POST /api/v1/users/import-csv", s.handleImportUsersCSV)
	mux.HandleFunc("POST /api/v1/users/batch-transfer", s.handleBatchTransferUsers)
	mux.HandleFunc("PATCH /api/v1/users/{id}", s.handlePatchUser)
	mux.HandleFunc("DELETE /api/v1/users/{id}", s.handleDeleteUser)
	mux.HandleFunc("GET /api/v1/users/{id}/offboard-preview", s.handleOffboardUserPreview)
	mux.HandleFunc("POST /api/v1/users/{id}/offboard", s.handleOffboardUserHandover)
	mux.HandleFunc("POST /api/v1/users/{id}/revoke-sessions", s.handleRevokeUserSessions)
	mux.HandleFunc("POST /api/v1/users/{id}/im-bindings", s.handleCreateIMBinding)
	mux.HandleFunc("DELETE /api/v1/users/{id}/im-bindings/{bindId}", s.handleDeleteIMBinding)

	mux.HandleFunc("GET /api/v1/channels", s.handleListChannels)
	mux.HandleFunc("GET /api/v1/channels/bridge-status", s.handleChannelBridgeStatus)
	mux.HandleFunc("GET /api/v1/channels/longconn/status", s.handleLongConnStatus)
	mux.HandleFunc("POST /api/v1/channels/{platform}/longconn/start", s.handleLongConnStart)
	mux.HandleFunc("POST /api/v1/channels/{platform}/longconn/stop", s.handleLongConnStop)
	mux.HandleFunc("POST /api/v1/channels/health-check", s.handleTriIMHealthCheck)
	mux.HandleFunc("POST /api/v1/channels/broadcast", s.handleBroadcastIMAnnouncement)
	mux.HandleFunc("PUT /api/v1/channels/{platform}", s.handleUpdateChannel)
	mux.HandleFunc("GET /api/v1/channels/{platform}/webhook", s.handleChannelWebhookGet)
	mux.HandleFunc("POST /api/v1/channels/{platform}/webhook", s.handleChannelWebhookPost)
	mux.HandleFunc("POST /api/v1/channels/{platform}/simulate", s.handleChannelSimulate)
	mux.HandleFunc("POST /api/v1/channels/{platform}/card-callback", s.handleChannelCardCallback)
	mux.HandleFunc("POST /api/v1/channels/{platform}/test-connection", s.handleChannelTestConnection)
	mux.HandleFunc("POST /api/v1/channels/{platform}/send-test", s.handleChannelSendTest)

	// Enterprise Scoped API Keys & OpenAI-Compatible API Gateway (v0.1.19)
	mux.HandleFunc("GET /api/v1/api-keys", s.handleListAPIKeys)
	mux.HandleFunc("POST /api/v1/api-keys", s.handleCreateAPIKey)
	mux.HandleFunc("POST /api/v1/api-keys/{id}/revoke", s.handleRevokeAPIKey)
	mux.HandleFunc("DELETE /api/v1/api-keys/{id}", s.handleDeleteAPIKey)
	mux.HandleFunc("GET /v1/models", s.handleOpenAIListModels)
	mux.HandleFunc("POST /v1/chat/completions", s.handleOpenAIChatCompletions)
	// Built-in CorpDock MCP Server (Streamable HTTP JSON-RPC 2.0 for Cursor / Claude / WorkBuddy)
	mux.HandleFunc("GET /api/v1/mcp", s.handleBuiltInMCPInfo)
	mux.HandleFunc("POST /api/v1/mcp", s.handleBuiltInMCPPost)

	// Automations 2.0 (Visual Schedule + Run Logs + Signed Webhooks)
	mux.HandleFunc("GET /api/v1/automations", s.handleListAutomationsV7)
	mux.HandleFunc("GET /api/v1/automations/preview", s.handleAutomationPreview)
	mux.HandleFunc("GET /api/v1/automations/health", s.handleAutomationHealth)
	mux.HandleFunc("POST /api/v1/automations", s.handleCreateAutomationV7)
	mux.HandleFunc("PUT /api/v1/automations/{id}", s.handleUpdateAutomationV7)
	mux.HandleFunc("DELETE /api/v1/automations/{id}", s.handleDeleteAutomationV7)
	mux.HandleFunc("POST /api/v1/automations/{id}/run", s.handleRunAutomationNow)
	mux.HandleFunc("GET /api/v1/automations/{id}/runs", s.handleListAutomationRuns)
	mux.HandleFunc("POST /api/v1/automations/{id}/webhook-test", s.handleTestAutomationWebhook)

	// Enterprise Custom Slash Commands (/), Team Prompt Presets & Cross-Session Long-Term Memory
	mux.HandleFunc("GET /api/v1/prompt-presets", s.handleListPromptPresets)
	mux.HandleFunc("POST /api/v1/prompt-presets", s.handleCreatePromptPreset)
	mux.HandleFunc("POST /api/v1/prompt-presets/{id}/use", s.handleUsePromptPreset)
	mux.HandleFunc("DELETE /api/v1/prompt-presets/{id}", s.handleDeletePromptPreset)
	mux.HandleFunc("GET /api/v1/commands", s.handleListCommands)
	mux.HandleFunc("POST /api/v1/commands", s.handleCreateCommand)
	mux.HandleFunc("PUT /api/v1/commands/{id}", s.handleUpdateCommand)
	mux.HandleFunc("DELETE /api/v1/commands/{id}", s.handleDeleteCommand)

	mux.HandleFunc("GET /api/v1/memories", s.handleListMemories)
	mux.HandleFunc("POST /api/v1/memories", s.handleCreateMemory)
	mux.HandleFunc("POST /api/v1/memories/import", s.handleImportMemories)
	mux.HandleFunc("GET /api/v1/memories/export", s.handleExportMemories)
	mux.HandleFunc("PUT /api/v1/memories/{id}", s.handleUpdateMemory)
	mux.HandleFunc("DELETE /api/v1/memories/{id}", s.handleDeleteMemory)

	// WeKnora-style Web Embed Channels (Admin + Public Token-Gated Widget API)
	mux.HandleFunc("GET /api/v1/embed-channels", s.handleListEmbedChannels)
	mux.HandleFunc("POST /api/v1/embed-channels", s.handleCreateEmbedChannel)
	mux.HandleFunc("PUT /api/v1/embed-channels/{id}", s.handleUpdateEmbedChannel)
	mux.HandleFunc("DELETE /api/v1/embed-channels/{id}", s.handleDeleteEmbedChannel)
	mux.HandleFunc("POST /api/v1/embed-channels/{id}/rotate-token", s.handleRotateEmbedToken)
	mux.HandleFunc("GET /api/v1/embed/{id}/config", s.handleEmbedPublicConfig)
	mux.HandleFunc("POST /api/v1/embed/{id}/chat", s.handleEmbedPublicChat)

	mux.HandleFunc("GET /api/v1/audit/logs", s.handleListAuditLogs)
	mux.HandleFunc("GET /api/v1/audit/anomalies", s.handleAuditAnomalies)
	mux.HandleFunc("GET /api/v1/audit/retention-summary", s.handleAuditRetentionSummary)
	mux.HandleFunc("GET /api/v1/audit/export", s.handleExportAuditLogs)

	// v1.1.0 Pluggable S3 Object Storage Center (RustFS / MinIO / AWS S3 / Aliyun OSS / Tencent COS / R2 / Local)
	mux.HandleFunc("GET /api/v1/storage/settings", s.handleGetStorageSettings)
	mux.HandleFunc("PUT /api/v1/storage/settings", s.handleUpdateStorageSettings)
	mux.HandleFunc("POST /api/v1/storage/test", s.handleTestStorage)
	mux.HandleFunc("GET /api/v1/storage/objects", s.handleListStorageObjects)
	mux.HandleFunc("POST /api/v1/storage/upload", s.handleUploadStorageObject)
	mux.HandleFunc("GET /api/v1/storage/download", s.handleDownloadStorageObject)
	mux.HandleFunc("DELETE /api/v1/storage/objects", s.handleDeleteStorageObject)
	mux.HandleFunc("POST /api/v1/storage/migrate", s.handleMigrateStorage)

	// v1.1.0 Dual-Source Enterprise Living Wiki Center (KB Living Wiki + Private Semble Code DeepWiki)
	mux.HandleFunc("GET /api/v1/wikis", s.handleListWikiSpaces)
	mux.HandleFunc("POST /api/v1/wikis", s.handleCreateWikiSpace)
	mux.HandleFunc("DELETE /api/v1/wikis/{id}", s.handleDeleteWikiSpace)
	mux.HandleFunc("POST /api/v1/wikis/{id}/upload-code", s.handleUploadWikiCodeZip)
	mux.HandleFunc("POST /api/v1/wikis/{id}/generate", s.handleGenerateWiki)
	mux.HandleFunc("GET /api/v1/wikis/{id}/generate/status", s.handleGetWikiGenerateStatus)
	mux.HandleFunc("GET /api/v1/wikis/{id}/pages", s.handleListWikiPages)
	mux.HandleFunc("POST /api/v1/wikis/{id}/pages", s.handleCreateWikiPage)
	mux.HandleFunc("GET /api/v1/wikis/{id}/pages/{pageId}", s.handleGetWikiPage)
	mux.HandleFunc("PUT /api/v1/wikis/{id}/pages/{pageId}", s.handleUpdateWikiPage)
	mux.HandleFunc("DELETE /api/v1/wikis/{id}/pages/{pageId}", s.handleDeleteWikiPage)
	mux.HandleFunc("GET /api/v1/wikis/{id}/pages/{pageId}/revisions", s.handleListWikiRevisions)
	mux.HandleFunc("POST /api/v1/wikis/{id}/pages/{pageId}/restore", s.handleRestoreWikiRevision)
	mux.HandleFunc("GET /api/v1/wikis/{id}/lint", s.handleWikiLint)
	mux.HandleFunc("POST /api/v1/wikis/{id}/sync-to-kb", s.handleSyncWikiToKB)
	mux.HandleFunc("GET /api/v1/wikis/{id}/export", s.handleExportWikiZip)
	mux.HandleFunc("GET /api/v1/wiki/plugins", s.handleGetWikiPlugins)
	mux.HandleFunc("PUT /api/v1/wiki/plugins", s.handleUpdateWikiPlugins)

	return s.withRequestMetrics(withCORS(s.withAuthPrincipal(s.withRBACPolicyGuard(mux))))
}

func (s *Server) audit(ctx context.Context, r *http.Request, action, resType, resID string, detail map[string]any) {
	if s.store == nil {
		return
	}
	b, _ := json.Marshal(detail)
	if len(b) == 0 || string(b) == "null" {
		b = []byte("{}")
	}
	ip := "async"
	if r != nil {
		ip = extractClientIP(r)
	}
	p := PrincipalFromContext(ctx)
	_, _ = s.store.Pool.Exec(ctx, `
		INSERT INTO audit_logs (id, actor_user_id, actor_name, channel, action, resource_type, resource_id, detail, ip_addr)
		VALUES ($1, $2, $3, 'web', $4, $5, $6, $7::jsonb, $8)
	`, "aud-"+uuid.NewString()[:8], p.UserID, p.DisplayName, action, resType, resID, string(b), ip)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	dbStatus := "disconnected"
	if s.store != nil {
		if err := s.store.Pool.Ping(r.Context()); err == nil {
			dbStatus = "ok"
		}
	}
	storageStatus := "unconfigured"
	storageDriver := "none"
	if s.registry != nil && s.registry.Storage != nil {
		storageDriver = s.registry.Storage.Name()
		if err := s.registry.Storage.HealthCheck(r.Context()); err == nil {
			storageStatus = "ok"
		} else {
			storageStatus = "degraded"
		}
	}
	parserDriver := "none"
	if s.registry != nil && s.registry.Parser != nil {
		parserDriver = s.registry.Parser.Name()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":         "ok",
		"service":        "corpdock-server",
		"version":        "0.1.214",
		"database":       dbStatus,
		"object_storage": storageStatus,
		"storage_driver": storageDriver,
		"parser_driver":  parserDriver,
		"time":           time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleDrivers(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"architecture": "brain-outside-sandbox",
		"drivers":      s.registry.Summary(),
	})
}

func (s *Server) handleGetModules(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	err := s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='pluggable_modules'`).Scan(&raw)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"modules": map[string]any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"modules": raw,
		"active":  s.registry.Summary(),
	})
}

func (s *Server) handleUpdateModules(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	b, _ := json.Marshal(body)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('pluggable_modules', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_pluggable_modules", "system_settings", "pluggable_modules", body)
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved", "modules": body})
}

type chatStreamReq struct {
	SessionID           string   `json:"session_id"`
	AgentID             string   `json:"agent_id"`
	ModelProviderID     string   `json:"model_provider_id"`
	UserID              string   `json:"user_id"`
	Prompt              string   `json:"prompt"`
	Channel             string   `json:"channel"`
	AttachmentKeys      []string `json:"attachment_keys"`
	ImageKeys           []string `json:"image_keys"`
	ImageURLs           []string `json:"image_urls"`
	ScopedKBIDs         []string `json:"scoped_kb_ids"`
	ScopedDocIDs        []string `json:"scoped_doc_ids"`
	PreferredSkillSlugs []string `json:"preferred_skill_slugs"`
	PermissionMode      string   `json:"permission_mode"`
	ThinkingEffort      string   `json:"thinking_effort"`
	EnableWebSearch     *bool    `json:"enable_web_search"`
	MaxStepsOverride    int      `json:"max_steps_override"`
}

func (s *Server) handleChatStream(w http.ResponseWriter, r *http.Request) {
	var req chatStreamReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Prompt == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "prompt is required"})
		return
	}
	if req.Channel == "" {
		req.Channel = "web"
	}
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() || strings.TrimSpace(req.UserID) == "" {
		req.UserID = p.UserID
	}
	if req.SessionID != "" && !s.canAccessSession(r.Context(), req.SessionID) {
		s.audit(r.Context(), r, "rbac_denied", "session", req.SessionID, map[string]any{"action": "chat_stream_hijack"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权向其他员工的私密会话发送消息"})
		return
	}
	if req.AgentID != "" && !p.IsSuperAdmin() && s.store != nil {
		if exists, allowed := s.canAccessAgent(r.Context(), req.AgentID); exists && !allowed {
			s.audit(r.Context(), r, "rbac_denied", "agent", req.AgentID, map[string]any{"action": "chat_stream_agent"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权调用该专属智能体"})
			return
		}
	}
	if len(req.ScopedKBIDs) > 0 && !p.IsSuperAdmin() && s.store != nil {
		safeKBs := make([]string, 0, len(req.ScopedKBIDs))
		for _, kid := range req.ScopedKBIDs {
			kid = strings.TrimSpace(kid)
			if kid != "" && s.canAccessKB(r.Context(), kid) {
				safeKBs = append(safeKBs, kid)
			}
		}
		if len(safeKBs) == 0 {
			s.audit(r.Context(), r, "rbac_denied", "knowledge_base", strings.Join(req.ScopedKBIDs, ","), map[string]any{"action": "chat_stream_kb"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权检索指定的专属知识库"})
			return
		}
		req.ScopedKBIDs = safeKBs
	}
	if len(req.ScopedDocIDs) > 0 && !p.IsSuperAdmin() && s.store != nil && s.store.Pool != nil {
		safeDocs := make([]string, 0, len(req.ScopedDocIDs))
		for _, did := range req.ScopedDocIDs {
			did = strings.TrimSpace(did)
			if did == "" {
				continue
			}
			var docKBID string
			if err := s.store.Pool.QueryRow(r.Context(), `SELECT kb_id FROM kb_documents WHERE id=$1`, did).Scan(&docKBID); err == nil && s.canAccessKB(r.Context(), docKBID) {
				safeDocs = append(safeDocs, did)
			}
		}
		if len(safeDocs) == 0 {
			s.audit(r.Context(), r, "rbac_denied", "kb_document", strings.Join(req.ScopedDocIDs, ","), map[string]any{"action": "chat_stream_doc"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权检索指定的专属文档"})
			return
		}
		req.ScopedDocIDs = safeDocs
	}
	if req.PermissionMode == "full_access" && !p.IsDeptOrSuperAdmin() {
		req.PermissionMode = "default_safe"
	}
	if req.SessionID == "" {
		req.SessionID = "sess-" + uuid.NewString()[:8]
	}
	safeAttachmentKeys := filterSafeSessionAttachmentKeys(req.SessionID, req.AttachmentKeys)
	safeImageKeys := filterSessionObjectKeys("chat-images", req.SessionID, req.ImageKeys, 4)
	safeImageURLs := make([]string, 0, len(safeImageKeys))
	for _, key := range safeImageKeys {
		safeImageURLs = append(safeImageURLs, "/api/v1/storage/download?key="+url.QueryEscape(key)+"&inline=1")
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "streaming unsupported"})
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("X-CorpDock-Session-ID", req.SessionID)

	// Run detached from the HTTP request context so browser refresh/tab switches never kill active Agent tasks.
	// Explicit cancellation goes through POST /api/v1/sessions/{id}/cancel.
	runCtx, runCancel := context.WithTimeout(context.Background(), 15*time.Minute)
	events, err := s.registry.Agent.Run(runCtx, core.RunRequest{
		SessionID:           req.SessionID,
		AgentID:             req.AgentID,
		ModelProviderID:     req.ModelProviderID,
		UserID:              req.UserID,
		Channel:             req.Channel,
		Prompt:              req.Prompt,
		Attachments:         safeAttachmentKeys,
		ImageKeys:           safeImageKeys,
		ImageURLs:           safeImageURLs,
		ScopedKBIDs:         req.ScopedKBIDs,
		ScopedDocIDs:        req.ScopedDocIDs,
		PreferredSkillSlugs: req.PreferredSkillSlugs,
		PermissionMode:      req.PermissionMode,
		ThinkingEffort:      req.ThinkingEffort,
		EnableWebSearch:     req.EnableWebSearch,
		MaxStepsOverride:    req.MaxStepsOverride,
	})
	if err != nil {
		runCancel()
		if errors.Is(err, db.ErrSessionAccessDenied) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		}
		return
	}

	s.runHub.Start(req.SessionID, runCancel, events)
	s.audit(r.Context(), r, "agent_run", "session", req.SessionID, map[string]any{"agent_id": req.AgentID, "channel": req.Channel})

	// Emit session handshake first so frontend binds session_id cleanly
	metaEv, _ := json.Marshal(map[string]any{"type": "session", "content": req.SessionID})
	fmt.Fprintf(w, "event: session\ndata: %s\n\n", metaEv)
	flusher.Flush()

	subCh, _, ok, unsub := s.runHub.Subscribe(req.SessionID, 0)
	if !ok {
		return
	}
	defer unsub()

	for {
		select {
		case <-r.Context().Done():
			return
		case se, open := <-subCh:
			if !open {
				return
			}
			payload, _ := json.Marshal(se.Event)
			fmt.Fprintf(w, "id: %d\nevent: %s\ndata: %s\n\n", se.Seq, se.Event.Type, payload)
			flusher.Flush()
		}
	}
}

func (s *Server) handleSessionRunStatus(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查询其他员工的会话运行状态"})
		return
	}
	st := s.runHub.Status(sid)
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleSessionCancel(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() && s.store != nil {
		var ownerID string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(user_id,'') FROM sessions WHERE id=$1`, sid).Scan(&ownerID); err == nil && ownerID != "" && ownerID != p.UserID {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权中止其他员工的运行中任务"})
			return
		}
	}
	canceled := s.runHub.Cancel(sid)
	if canceled {
		s.audit(r.Context(), r, "cancel_agent_run", "session", sid, nil)
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": sid, "canceled": canceled})
}

func (s *Server) handleSessionSteer(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() && s.store != nil {
		var ownerID string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(user_id,'') FROM sessions WHERE id=$1`, sid).Scan(&ownerID); err == nil && ownerID != "" && ownerID != p.UserID {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权向其他员工的会话注入实时指令"})
			return
		}
	}
	var body struct {
		Content string `json:"content"`
		Prompt  string `json:"prompt"`
		Message string `json:"message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	text := strings.TrimSpace(body.Content)
	if text == "" {
		text = strings.TrimSpace(body.Prompt)
	}
	if text == "" {
		text = strings.TrimSpace(body.Message)
	}
	if text == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "纠偏指令内容不能为空"})
		return
	}
	qLen, ok := s.runHub.PushSteer(sid, text)
	if !ok {
		writeJSON(w, http.StatusConflict, map[string]any{
			"session_id": sid,
			"steered":    false,
			"error":      "当前会话没有运行中的智能体任务，请直接发送新消息",
		})
		return
	}
	s.audit(r.Context(), r, "steer_agent_run", "session", sid, map[string]any{"pending_steers": qLen})
	writeJSON(w, http.StatusOK, map[string]any{
		"session_id":     sid,
		"steered":        true,
		"pending_steers": qLen,
	})
}

func (s *Server) handleSessionResumeStream(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权订阅其他员工的会话流"})
		return
	}
	afterSeq := 0
	if raw := r.URL.Query().Get("after_seq"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			afterSeq = n
		}
	}
	if rawLast := r.Header.Get("Last-Event-ID"); afterSeq == 0 && rawLast != "" {
		if n, err := strconv.Atoi(rawLast); err == nil && n >= 0 {
			afterSeq = n
		}
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "streaming unsupported"})
		return
	}
	subCh, st, exists, unsub := s.runHub.Subscribe(sid, afterSeq)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]any{"running": false, "error": "no active or recent run for session"})
		return
	}
	defer unsub()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("X-CorpDock-Session-ID", sid)

	handshake, _ := json.Marshal(map[string]any{"type": "session", "content": sid, "resumed": true, "running": st.Running})
	fmt.Fprintf(w, "event: session\ndata: %s\n\n", handshake)
	flusher.Flush()

	for {
		select {
		case <-r.Context().Done():
			return
		case se, open := <-subCh:
			if !open {
				return
			}
			payload, _ := json.Marshal(se.Event)
			fmt.Fprintf(w, "id: %d\nevent: %s\ndata: %s\n\n", se.Seq, se.Event.Type, payload)
			flusher.Flush()
		}
	}
}

func (s *Server) handleSessionUpload(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sessionID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权向其他员工的会话上传文件"})
		return
	}
	rawBytes, header, ok := readDocumentUpload(w, r, 32<<20)
	if !ok {
		return
	}
	cleanName := filepath.Base(strings.ReplaceAll(header.Filename, "\\", "/"))
	if err := security.ValidateUploadedFile(cleanName, rawBytes); err != nil {
		s.audit(r.Context(), r, "upload_blocked_executable", "session", sessionID, map[string]any{"filename": cleanName, "reason": err.Error()})
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	p := PrincipalFromContext(r.Context())
	if err := s.store.ClaimSession(r.Context(), db.SessionClaim{
		ID: sessionID, UserID: &p.UserID, Channel: "web", Title: "新会话", Draft: true,
	}, func() error {
		return drivers.CheckNewSandboxWorkspace(s.registry.Sandbox, sessionID)
	}); err != nil {
		if errors.Is(err, db.ErrSessionAccessDenied) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		} else {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "无法确认会话归属，请稍后重试"})
		}
		return
	}
	relPath := filepath.Join("uploads", cleanName)
	if s.registry.Sandbox != nil {
		if err := s.registry.Sandbox.UploadFile(r.Context(), sessionID, relPath, bytes.NewReader(rawBytes)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}

	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(cleanName), "."))
	isImage := ext == "png" || ext == "jpg" || ext == "jpeg" || ext == "webp" || ext == "gif" || ext == "bmp"
	mt := strings.TrimSpace(header.Header.Get("Content-Type"))
	if mt == "" || mt == "application/octet-stream" {
		if guessed := mime.TypeByExtension("." + ext); guessed != "" {
			mt = guessed
		}
	}
	objKey := ""
	imageURL := ""
	if isImage && s.registry.Storage != nil {
		key := drivers.SessionObjectPrefix("chat-images", sessionID) + uuid.NewString()[:6] + "_" + cleanName
		if meta, putErr := s.registry.Storage.Put(r.Context(), key, bytes.NewReader(rawBytes), int64(len(rawBytes)), mt); putErr == nil {
			objKey = meta.Key
			imageURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
		}
	}

	parsed := false
	parserUsed := ""
	parsedChars := 0
	parsedKey := ""
	parsedPath := ""
	parsedPreview := ""
	if !isImage {
		if md, eng, pErr := s.parseSessionAttachment(r.Context(), cleanName, ext, rawBytes); pErr == nil && strings.TrimSpace(md) != "" {
			parsed = true
			parserUsed = eng
			mdRunes := []rune(md)
			parsedChars = len(mdRunes)
			if len(mdRunes) > 320 {
				parsedPreview = string(mdRunes[:320]) + "…"
			} else {
				parsedPreview = md
			}
			parsedRel := filepath.Join("uploads", cleanName+".parsed.md")
			parsedPath = "/workspace/" + parsedRel
			if s.registry.Sandbox != nil {
				_ = s.registry.Sandbox.UploadFile(r.Context(), sessionID, parsedRel, strings.NewReader(md))
			}
			if s.registry.Storage != nil {
				pKey := drivers.SessionObjectPrefix("chat-attachments", sessionID) + uuid.NewString()[:6] + "_" + cleanName + ".parsed.md"
				if meta, putErr := s.registry.Storage.Put(r.Context(), pKey, strings.NewReader(md), int64(len(md)), "text/markdown; charset=utf-8"); putErr == nil {
					parsedKey = meta.Key
				}
			}
		}
	}

	s.audit(r.Context(), r, "upload_file", "session", sessionID, map[string]any{
		"filename":     cleanName,
		"is_image":     isImage,
		"object_key":   objKey,
		"parsed":       parsed,
		"parser_used":  parserUsed,
		"parsed_chars": parsedChars,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"session_id":     sessionID,
		"filename":       cleanName,
		"sandbox_path":   "/workspace/" + relPath,
		"is_image":       isImage,
		"mime_type":      mt,
		"object_key":     objKey,
		"image_url":      imageURL,
		"parsed":         parsed,
		"parser_used":    parserUsed,
		"parsed_chars":   parsedChars,
		"parsed_key":     parsedKey,
		"parsed_path":    parsedPath,
		"parsed_preview": parsedPreview,
	})
}

func filterSafeSessionAttachmentKeys(sessionID string, keys []string) []string {
	return filterSessionObjectKeys("chat-attachments", sessionID, keys, 8)
}

func filterSessionObjectKeys(namespace, sessionID string, keys []string, limit int) []string {
	if sessionID == "" || len(keys) == 0 {
		return nil
	}
	out := make([]string, 0, len(keys))
	seen := make(map[string]bool, len(keys))
	for _, k := range keys {
		if seen[k] || !drivers.IsSessionObjectKey(namespace, sessionID, k) {
			continue
		}
		seen[k] = true
		out = append(out, k)
		if len(out) >= limit {
			break
		}
	}
	return out
}

func isPlainTextAttachmentExt(ext string) bool {
	switch ext {
	case "md", "markdown", "txt", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml",
		"log", "sql", "py", "go", "ts", "tsx", "js", "jsx", "sh", "ini", "toml", "conf", "env":
		return true
	}
	return false
}

func isRichDocAttachmentExt(ext string) bool {
	switch ext {
	case "pdf", "docx", "doc", "xlsx", "xls", "pptx", "ppt", "html", "htm", "eml", "epub", "xmind":
		return true
	}
	return false
}

func (s *Server) parseSessionAttachment(ctx context.Context, filename, ext string, rawBytes []byte) (string, string, error) {
	if len(rawBytes) == 0 {
		return "", "", fmt.Errorf("empty file")
	}
	const maxRunes = 250000
	if isPlainTextAttachmentExt(ext) {
		if len(rawBytes) > 4<<20 {
			rawBytes = rawBytes[:4<<20]
		}
		txt := strings.TrimSpace(strings.ReplaceAll(string(rawBytes), "\x00", ""))
		if rs := []rune(txt); len(rs) > maxRunes {
			txt = string(rs[:maxRunes]) + "\n\n...（附件过长，后续内容已截断）"
		}
		return txt, "plain-text", nil
	}
	if !isRichDocAttachmentExt(ext) || s.registry.Parser == nil {
		return "", "", fmt.Errorf("unsupported attachment parser ext: %s", ext)
	}
	parseCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if wp, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser); ok {
		res, err := wp.ParseRich(parseCtx, filename, bytes.NewReader(rawBytes), drivers.DocParseOptions{
			EnableVLM: false,
			EnableASR: false,
		})
		if err != nil {
			return "", "", err
		}
		txt := strings.TrimSpace(res.Markdown)
		if rs := []rune(txt); len(rs) > maxRunes {
			txt = string(rs[:maxRunes]) + "\n\n...（附件过长，后续内容已截断）"
		}
		eng := res.EngineUsed
		if eng == "" {
			eng = "docreader"
		}
		return txt, eng, nil
	}
	md, err := s.registry.Parser.ParseToMarkdown(parseCtx, filename, bytes.NewReader(rawBytes))
	if err != nil {
		return "", "", err
	}
	txt := strings.TrimSpace(md)
	if rs := []rune(txt); len(rs) > maxRunes {
		txt = string(rs[:maxRunes]) + "\n\n...（附件过长，后续内容已截断）"
	}
	return txt, s.registry.Parser.Name(), nil
}

func (s *Server) handleListArtifacts(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	sessionFilter := r.URL.Query().Get("session_id")
	q := `
		SELECT a.id, a.session_id, COALESCE(a.agent_id,''), a.filename, a.rel_path, a.mime_type, a.size_bytes,
		       COALESCE(a.object_key,''), COALESCE(a.storage_provider,''), a.created_at
		FROM artifacts a
		LEFT JOIN sessions s ON s.id = a.session_id
		WHERE 1=1
	`
	var args []any
	if !p.IsSuperAdmin() {
		args = append(args, p.UserID)
		q += fmt.Sprintf(` AND COALESCE(s.user_id,'') = $%d`, len(args))
	}
	if sessionFilter != "" {
		args = append(args, sessionFilter)
		q += fmt.Sprintf(` AND a.session_id = $%d`, len(args))
	}
	q += ` ORDER BY a.created_at DESC LIMIT 100`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, sid, aid, fn, rp, mt, objKey, objProv string
		var sz int64
		var ts time.Time
		if rows.Scan(&id, &sid, &aid, &fn, &rp, &mt, &sz, &objKey, &objProv, &ts) == nil {
			items = append(items, map[string]any{
				"id":               id,
				"session_id":       sid,
				"agent_id":         aid,
				"filename":         fn,
				"rel_path":         rp,
				"mime_type":        mt,
				"size_bytes":       sz,
				"object_key":       objKey,
				"storage_provider": objProv,
				"created_at":       ts,
				"download_url":     fmt.Sprintf("/api/v1/artifacts/%s/download", id),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDownloadArtifact(w http.ResponseWriter, r *http.Request) {
	artID := r.PathValue("id")
	var sid, fn, rp, mt, objKey string
	err := s.store.Pool.QueryRow(r.Context(),
		`SELECT session_id, filename, rel_path, mime_type, COALESCE(object_key,'') FROM artifacts WHERE id=$1`, artID).
		Scan(&sid, &fn, &rp, &mt, &objKey)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "artifact not found"})
		return
	}
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权下载其他员工的私密沙箱产物"})
		return
	}

	rc, err := s.registry.Sandbox.DownloadFile(r.Context(), sid, rp)
	if err != nil && objKey != "" && s.registry.Storage != nil {
		rc, _, err = s.registry.Storage.Get(r.Context(), objKey)
	}
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "artifact file missing on disk and object store"})
		return
	}
	defer rc.Close()

	active := isActiveWebContent(mt, fn)
	safeName := sanitizeDownloadFilename(fn)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if active {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", safeName))
	} else {
		w.Header().Set("Content-Type", mt)
		if r.URL.Query().Get("inline") != "1" {
			w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", safeName))
		}
	}
	_, _ = io.Copy(w, rc)
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// OWASP standard enterprise security headers
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if !strings.HasPrefix(r.URL.Path, "/api/v1/embed/") {
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		}
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-CorpDock-User-ID")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Expose-Headers", "X-CorpDock-Session-ID")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
