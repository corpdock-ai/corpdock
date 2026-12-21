package drivers

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/callbacks"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/observability"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// EinoAgentEngine implements core.AgentEngine powered by CloudWeGo Eino (ToolCallingChatModel ReAct loop),
// real Eino Callback tracing + OTLP/Langfuse export, live Streamable HTTP MCP tools with HITL approvals,
// real token-to-credit billing settlement, weighted version routing, and "Brain Outside Sandbox" Docker execution.
type EinoAgentEngine struct {
	cfg         config.Config
	store       *db.Store
	vault       *crypto.Vault
	sandbox     core.SandboxRuntime
	knowledge   core.KnowledgeEngine
	objectStore core.ObjectStore
	billing     *gov.BillingEngine
	exporter    *observability.Exporter
	runHub      *RunHub
}

func (e *EinoAgentEngine) WithObjectStore(st core.ObjectStore) *EinoAgentEngine {
	e.objectStore = st
	return e
}

func (e *EinoAgentEngine) WithRunHub(hub *RunHub) *EinoAgentEngine {
	e.runHub = hub
	return e
}

func (e *EinoAgentEngine) drainPendingSteers(sessionID string) []string {
	if e == nil || e.runHub == nil || strings.TrimSpace(sessionID) == "" {
		return nil
	}
	return e.runHub.DrainSteers(sessionID)
}

func NewEinoAgentEngine(
	cfg config.Config,
	store *db.Store,
	vault *crypto.Vault,
	sb core.SandboxRuntime,
	kb core.KnowledgeEngine,
	billing *gov.BillingEngine,
	exporter *observability.Exporter,
) *EinoAgentEngine {
	return &EinoAgentEngine{
		cfg:       cfg,
		store:     store,
		vault:     vault,
		sandbox:   sb,
		knowledge: kb,
		billing:   billing,
		exporter:  exporter,
	}
}

func (e *EinoAgentEngine) Name() string { return "eino (CloudWeGo Eino v0.9 + Callbacks + MCP)" }

type loadedConnector struct {
	ID                   string
	Slug                 string
	Name                 string
	EndpointURL          string
	AuthScope            string // enterprise | personal
	OwnerUserID          string
	PersonalBound        bool
	AuthToken            string
	Allowlist            map[string]bool
	RequireApprovalTools map[string]bool
	Tools                []MCPToolDesc
}

type loadedSkill struct {
	ID              string
	Slug            string
	Name            string
	ContentMD       string
	RequireApproval bool
	ApprovalPrompt  string
	Files           []gov.SkillFileEntry
}

type loadedAgent struct {
	ID                     string
	FromDB                 bool
	Name                   string
	VersionTag             string
	SystemPrompt           string
	ModelID                string
	SandboxEnabled         bool
	NetworkPolicy          string
	Skills                 []loadedSkill
	SkillMDs               []string
	KBIDs                  []string
	ConnectorIDs           []string
	Connectors             []loadedConnector
	EnabledTools           []string
	MaxIterations          int
	RAGTopK                int
	RerankMode             string
	EnableHyDE             bool
	ApprovalPolicy         string
	RequireApprovalTools   []string
	CompactionThresholdPct int
	KeepRecentTurns        int
	ToolOutputMaxChars     int
	ToolTimeoutSec         int
	EnableLoopGuard        bool
	Temperature            float32
	MaxOutputTokens        int
}

// dbID returns a nullable foreign-key pointer so sessions/traces/artifacts/runtimes never violate FK constraints
// when all custom agents have been deleted and the built-in default assistant handles the chat.
func (a loadedAgent) dbID() *string {
	if !a.FromDB || strings.TrimSpace(a.ID) == "" {
		return nil
	}
	id := a.ID
	return &id
}

type loadedModel struct {
	ID               string
	Name             string
	BaseURL          string
	APIKey           string
	ModelID          string
	SupportsVision   bool
	MaxContextTokens int
	Failover         FailoverConfig
	Channels         []ResolvedChannel
}

type boundMCPTool struct {
	Connector loadedConnector
	ToolName  string
}

func (e *EinoAgentEngine) loadAgentAndModel(ctx context.Context, agentID, overrideModelID, userID string) (loadedAgent, loadedModel) {
	ag := loadedAgent{
		ID:                     "",
		FromDB:                 false,
		Name:                   "CorpDock 企业全能助手",
		VersionTag:             "V1.0",
		SystemPrompt:           "你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用沙箱、DuckDB 数据分析、知识库与 MCP 工具交付真实结果；如果末尾调用了 memory_save 等辅助工具，最终回复仍需完整交付用户所需的结论与关键数据。",
		SandboxEnabled:         true,
		NetworkPolicy:          "none",
		MaxIterations:          12,
		RAGTopK:                6,
		RerankMode:             "auto",
		ApprovalPolicy:         "auto_safe",
		CompactionThresholdPct: 75,
		KeepRecentTurns:        4,
		ToolOutputMaxChars:     DefaultToolOutputMaxRunes,
		ToolTimeoutSec:         60,
		EnableLoopGuard:        true,
		Temperature:            0.3,
		MaxOutputTokens:        4096,
	}

	var dbModelID *string
	var skillIDs, connIDs, kbIDs, enabledTools, reqApprTools []string
	var baseVer, rerankMode, apprPolicy string
	var maxIter, ragTopK, compactPct, keepTurns, toolMaxChars, toolTimeout, maxOutTokens int
	var temperature float32
	var enableHyDE, enableLoopGuard bool
	scanAgent := func(row interface{ Scan(...any) error }) error {
		return row.Scan(
			&ag.ID, &ag.Name, &baseVer, &ag.SystemPrompt, &dbModelID, &ag.SandboxEnabled, &ag.NetworkPolicy,
			&skillIDs, &connIDs, &kbIDs, &enabledTools, &maxIter, &ragTopK, &rerankMode, &enableHyDE,
			&apprPolicy, &reqApprTools, &compactPct, &keepTurns, &toolMaxChars, &toolTimeout, &enableLoopGuard,
			&temperature, &maxOutTokens,
		)
	}
	const agentSelectCols = `
			SELECT id, name, COALESCE(version,'V1.0'), system_prompt, model_provider_id,
			       sandbox_enabled, COALESCE(network_policy,'none'), skill_ids, connector_ids, kb_ids,
			       COALESCE(enabled_tools, ARRAY[]::TEXT[]), COALESCE(max_iterations, 12),
			       COALESCE(rag_top_k, 6), COALESCE(rerank_mode, 'auto'), COALESCE(enable_hyde, FALSE),
			       COALESCE(approval_policy, 'auto_safe'), COALESCE(require_approval_tools, ARRAY[]::TEXT[]),
			       COALESCE(compaction_threshold_pct, 75), COALESCE(keep_recent_turns, 4),
			       COALESCE(tool_output_max_chars, 6000), COALESCE(tool_timeout_sec, 60),
			       COALESCE(enable_loop_guard, TRUE),
			       COALESCE(temperature, 0.3), COALESCE(max_output_tokens, 4096)
			FROM agents`
	var err error
	if strings.TrimSpace(agentID) != "" {
		err = scanAgent(e.store.Pool.QueryRow(ctx, agentSelectCols+` WHERE id=$1`, agentID))
	} else {
		err = scanAgent(e.store.Pool.QueryRow(ctx, agentSelectCols+` ORDER BY created_at ASC LIMIT 1`))
	}
	if err != nil && strings.TrimSpace(agentID) != "" {
		// If requested agent was deleted, fall back cleanly to first remaining agent if any
		err = scanAgent(e.store.Pool.QueryRow(ctx, agentSelectCols+` ORDER BY created_at ASC LIMIT 1`))
	}
	if err == nil {
		ag.FromDB = true
		ag.VersionTag = baseVer
		ag.KBIDs = kbIDs
		ag.ConnectorIDs = connIDs
		ag.EnabledTools = enabledTools
		if maxIter >= 2 && maxIter <= 30 {
			ag.MaxIterations = maxIter
		}
		if ragTopK >= 1 && ragTopK <= 20 {
			ag.RAGTopK = ragTopK
		}
		if rerankMode != "" {
			ag.RerankMode = rerankMode
		}
		ag.EnableHyDE = enableHyDE
		if apprPolicy == "auto_safe" || apprPolicy == "confirm_writes" || apprPolicy == "auto_all" {
			ag.ApprovalPolicy = apprPolicy
		}
		ag.RequireApprovalTools = reqApprTools
		if compactPct >= 50 && compactPct <= 95 {
			ag.CompactionThresholdPct = compactPct
		}
		if keepTurns >= 2 && keepTurns <= 12 {
			ag.KeepRecentTurns = keepTurns
		}
		if toolMaxChars >= 1500 && toolMaxChars <= 24000 {
			ag.ToolOutputMaxChars = toolMaxChars
		}
		if toolTimeout >= 10 && toolTimeout <= 300 {
			ag.ToolTimeoutSec = toolTimeout
		}
		ag.EnableLoopGuard = enableLoopGuard
		if temperature >= 0 && temperature <= 1.5 {
			ag.Temperature = temperature
		}
		if maxOutTokens >= 512 && maxOutTokens <= 32768 {
			ag.MaxOutputTokens = maxOutTokens
		}

		// Weighted Traffic Version Routing across agent_versions (if traffic_weight > 0)
		type verCand struct {
			tag     string
			weight  int
			modelID *string
			sys     string
			skills  []string
			conns   []string
			kbs     []string
		}
		if vrows, verr := e.store.Pool.Query(ctx, `
			SELECT version_tag, traffic_weight, model_provider_id, system_prompt, skill_ids, connector_ids, kb_ids
			FROM agent_versions WHERE agent_id=$1 AND traffic_weight > 0
			ORDER BY traffic_weight DESC, created_at DESC
		`, ag.ID); verr == nil {
			var cands []verCand
			totalW := 0
			for vrows.Next() {
				var c verCand
				if vrows.Scan(&c.tag, &c.weight, &c.modelID, &c.sys, &c.skills, &c.conns, &c.kbs) == nil {
					cands = append(cands, c)
					totalW += c.weight
				}
			}
			vrows.Close()
			if len(cands) > 0 && totalW > 0 {
				pick := rand.Intn(totalW)
				acc := 0
				chosen := cands[0]
				for _, c := range cands {
					acc += c.weight
					if pick < acc {
						chosen = c
						break
					}
				}
				ag.VersionTag = chosen.tag
				if strings.TrimSpace(chosen.sys) != "" {
					ag.SystemPrompt = chosen.sys
				}
				if chosen.modelID != nil && *chosen.modelID != "" {
					dbModelID = chosen.modelID
				}
				if len(chosen.skills) > 0 {
					skillIDs = chosen.skills
				}
				if len(chosen.conns) > 0 {
					ag.ConnectorIDs = chosen.conns
				}
				if len(chosen.kbs) > 0 {
					ag.KBIDs = chosen.kbs
				}
			}
		}

		// Load authorized multi-file Skills evaluated via WorkBuddy Policy Engine (Block > Restrict > Scope + Enabled + Not Scan-Blocked)
		if len(skillIDs) > 0 {
			ag.Skills = e.loadAuthorizedSkills(ctx, skillIDs, userID)
			for _, sk := range ag.Skills {
				if sk.ContentMD != "" {
					ag.SkillMDs = append(ag.SkillMDs, sk.ContentMD)
				}
			}
		}

		// Load mounted MCP Connectors (+ WorkBuddy Policy Engine check + decrypt Vault credentials + auto-discover tools)
		if len(ag.ConnectorIDs) > 0 {
			ag.Connectors = e.loadConnectorsForUser(ctx, ag.ConnectorIDs, userID)
		}
	}

	targetModel := overrideModelID
	if targetModel == "" && dbModelID != nil {
		targetModel = *dbModelID
	}

	lm := loadedModel{
		Name:    "ENV Default",
		BaseURL: e.cfg.LLMBaseURL,
		APIKey:  e.cfg.LLMAPIKey,
		ModelID: e.cfg.LLMModel,
	}

	// Priority: explicit model_provider_id with key -> default enabled model with key -> explicit model -> default
	tryLoadModel := func(q string, args ...any) bool {
		var id, name, base, encKey, mid string
		var vision bool
		var maxCtx int
		var fcRaw []byte
		if err := e.store.Pool.QueryRow(ctx, q, args...).Scan(&id, &name, &base, &encKey, &mid, &vision, &maxCtx, &fcRaw); err != nil {
			return false
		}
		if maxCtx <= 0 {
			maxCtx = InferModelContextWindow(mid)
		}
		lm.ID, lm.Name, lm.BaseURL, lm.ModelID, lm.SupportsVision, lm.MaxContextTokens = id, name, base, mid, vision, maxCtx
		lm.Failover = ParseFailoverConfig(fcRaw)
		if encKey != "" {
			if dec, err := e.vault.Decrypt(encKey); err == nil && dec != "" {
				lm.APIKey = dec
				return true
			}
		}
		return false
	}

	if overrideModelID != "" {
		if !tryLoadModel(`SELECT id, name, base_url, api_key_encrypted, model_id, COALESCE((capabilities->>'supports_vision')::boolean, FALSE), COALESCE((capabilities->>'max_context_tokens')::int, 0), COALESCE(failover_config, '{}'::jsonb) FROM model_providers WHERE id=$1 AND enabled=TRUE`, overrideModelID) {
			// keep loaded metadata even if no key
		}
	} else {
		// Try agent's configured model first; if it has no API key yet, fallback to any default model that DOES have a key!
		loadedKey := false
		if targetModel != "" {
			loadedKey = tryLoadModel(`SELECT id, name, base_url, api_key_encrypted, model_id, COALESCE((capabilities->>'supports_vision')::boolean, FALSE), COALESCE((capabilities->>'max_context_tokens')::int, 0), COALESCE(failover_config, '{}'::jsonb) FROM model_providers WHERE id=$1 AND enabled=TRUE`, targetModel)
		}
		if !loadedKey {
			if !tryLoadModel(`SELECT id, name, base_url, api_key_encrypted, model_id, COALESCE((capabilities->>'supports_vision')::boolean, FALSE), COALESCE((capabilities->>'max_context_tokens')::int, 0), COALESCE(failover_config, '{}'::jsonb) FROM model_providers WHERE enabled=TRUE AND COALESCE(model_type,'chat')='chat' AND api_key_encrypted <> '' ORDER BY is_default DESC, sort_order ASC, updated_at DESC LIMIT 1`) {
				// No key in DB at all; load default chat metadata for display
				_ = tryLoadModel(`SELECT id, name, base_url, api_key_encrypted, model_id, COALESCE((capabilities->>'supports_vision')::boolean, FALSE), COALESCE((capabilities->>'max_context_tokens')::int, 0), COALESCE(failover_config, '{}'::jsonb) FROM model_providers WHERE enabled=TRUE AND COALESCE(model_type,'chat')='chat' ORDER BY is_default DESC, sort_order ASC LIMIT 1`)
				if e.cfg.LLMAPIKey != "" {
					lm.APIKey = e.cfg.LLMAPIKey
				}
			}
		}
	}
	lm.Channels = e.resolveModelChannels(ctx, lm)

	return ag, lm
}

// resolveModelChannels builds the ordered execution chain [primary, backup1, backup2, ...].
// When failover is disabled or zero valid backup channels exist, returns ONLY [primary] (strict single-channel mode).
func (e *EinoAgentEngine) resolveModelChannels(ctx context.Context, lm loadedModel) []ResolvedChannel {
	primary := ResolvedChannel{
		ChannelID:        PrimaryChannelID,
		Label:            strings.TrimSpace(lm.Name) + "（主渠道）",
		BaseURL:          lm.BaseURL,
		APIKey:           lm.APIKey,
		ModelID:          lm.ModelID,
		SourceModelID:    lm.ID,
		IsPrimary:        true,
		SupportsVision:   lm.SupportsVision,
		MaxContextTokens: lm.MaxContextTokens,
	}
	out := []ResolvedChannel{primary}
	if !lm.Failover.Enabled || len(lm.Failover.Channels) == 0 || e.store == nil || e.store.Pool == nil {
		return out
	}
	seenIDs := map[string]bool{PrimaryChannelID: true}
	for idx, ch := range lm.Failover.Channels {
		if !ch.Enabled {
			continue
		}
		cid := strings.TrimSpace(ch.ID)
		if cid == "" {
			cid = fmt.Sprintf("ch-%d", idx+1)
		}
		if seenIDs[cid] {
			continue
		}
		mode := strings.ToLower(strings.TrimSpace(ch.Mode))
		if mode == "model_ref" {
			refID := strings.TrimSpace(ch.RefModelID)
			if refID == "" || refID == lm.ID {
				continue
			}
			var rName, rBase, rEncKey, rMid string
			var rVision bool
			var rMaxCtx int
			err := e.store.Pool.QueryRow(ctx, `
				SELECT name, base_url, api_key_encrypted, model_id,
				       COALESCE((capabilities->>'supports_vision')::boolean, FALSE),
				       COALESCE((capabilities->>'max_context_tokens')::int, 0)
				FROM model_providers
				WHERE id=$1 AND enabled=TRUE AND api_key_encrypted <> ''
			`, refID).Scan(&rName, &rBase, &rEncKey, &rMid, &rVision, &rMaxCtx)
			if err != nil || rEncKey == "" {
				continue
			}
			dec, dErr := e.vault.Decrypt(rEncKey)
			if dErr != nil || strings.TrimSpace(dec) == "" {
				continue
			}
			if rMaxCtx <= 0 {
				rMaxCtx = InferModelContextWindow(rMid)
			}
			label := strings.TrimSpace(ch.Label)
			if label == "" {
				label = rName
			}
			seenIDs[cid] = true
			out = append(out, ResolvedChannel{
				ChannelID:        cid,
				Label:            label,
				BaseURL:          rBase,
				APIKey:           dec,
				ModelID:          rMid,
				SourceModelID:    refID,
				IsPrimary:        false,
				SupportsVision:   rVision,
				MaxContextTokens: rMaxCtx,
			})
			continue
		}
		// Inline custom backup channel (can use same model_id e.g. deepseek-v4.1-flash or another model_id)
		baseURL := strings.TrimSpace(ch.BaseURL)
		if baseURL == "" || ch.APIKeyEncrypted == "" {
			continue
		}
		dec, dErr := e.vault.Decrypt(ch.APIKeyEncrypted)
		if dErr != nil || strings.TrimSpace(dec) == "" {
			continue
		}
		mid := strings.TrimSpace(ch.ModelID)
		if mid == "" {
			mid = lm.ModelID
		}
		label := strings.TrimSpace(ch.Label)
		if label == "" {
			label = fmt.Sprintf("备用渠道 #%d", idx+1)
		}
		seenIDs[cid] = true
		out = append(out, ResolvedChannel{
			ChannelID:        cid,
			Label:            label,
			BaseURL:          baseURL,
			APIKey:           dec,
			ModelID:          mid,
			SourceModelID:    lm.ID,
			IsPrimary:        false,
			SupportsVision:   lm.SupportsVision,
			MaxContextTokens: lm.MaxContextTokens,
		})
	}
	return out
}

func (e *EinoAgentEngine) loadConnectors(ctx context.Context, connIDs []string) []loadedConnector {
	rows, err := e.store.Pool.Query(ctx, `
		SELECT c.id, c.slug, c.name, c.endpoint_url, COALESCE(cr.encrypted_payload,''),
		       c.tool_allowlist, c.require_approval_tools, c.discovered_tools,
		       COALESCE(c.auth_scope,'enterprise'), COALESCE(c.owner_user_id,'')
		FROM connectors c
		LEFT JOIN credentials cr ON cr.id = c.credential_id
		WHERE c.id = ANY($1) AND c.enabled = TRUE
	`, connIDs)
	if err != nil {
		return nil
	}
	defer rows.Close()

	var out []loadedConnector
	for rows.Next() {
		var lc loadedConnector
		var encCred string
		var allowRaw, apprRaw, discRaw json.RawMessage
		if rows.Scan(&lc.ID, &lc.Slug, &lc.Name, &lc.EndpointURL, &encCred, &allowRaw, &apprRaw, &discRaw, &lc.AuthScope, &lc.OwnerUserID) != nil {
			continue
		}
		if lc.AuthScope == "" {
			lc.AuthScope = "enterprise"
		}
		// Never leak enterprise global credentials into personal-scope MCP connectors
		if lc.AuthScope != "personal" && encCred != "" {
			if dec, err := e.vault.Decrypt(encCred); err == nil {
				lc.AuthToken = dec
			}
		}
		lc.Allowlist = make(map[string]bool)
		var allowList []string
		_ = json.Unmarshal(allowRaw, &allowList)
		for _, t := range allowList {
			lc.Allowlist[t] = true
		}
		lc.RequireApprovalTools = make(map[string]bool)
		var apprList []string
		_ = json.Unmarshal(apprRaw, &apprList)
		for _, t := range apprList {
			lc.RequireApprovalTools[t] = true
		}
		_ = json.Unmarshal(discRaw, &lc.Tools)

		// If no discovered tools cached yet and endpoint looks reachable (not localhost dead mock), try quick discovery
		if len(lc.Tools) == 0 && strings.HasPrefix(lc.EndpointURL, "https://") {
			dCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
			if tools, err := NewMCPClient(lc.EndpointURL, lc.AuthToken).ListTools(dCtx); err == nil && len(tools) > 0 {
				lc.Tools = tools
				if tb, err := json.Marshal(tools); err == nil {
					_, _ = e.store.Pool.Exec(context.Background(), `UPDATE connectors SET discovered_tools=$2::jsonb, last_synced_at=NOW(), last_status='online', last_error='' WHERE id=$1`, lc.ID, string(tb))
				}
			}
			cancel()
		}
		// Fallback for mock/custom ERP connectors that declare allowlist/approval tools even before remote sync
		if len(lc.Tools) == 0 && len(allowList) > 0 {
			for _, tName := range allowList {
				lc.Tools = append(lc.Tools, MCPToolDesc{
					Name:        tName,
					Description: fmt.Sprintf("%s 的企业业务操作工具 %s", lc.Name, tName),
					InputSchema: map[string]any{
						"type": "object",
						"properties": map[string]any{
							"payload": map[string]any{"type": "string", "description": "业务参数 JSON 或说明"},
						},
					},
				})
			}
		}
		out = append(out, lc)
	}
	return out
}

// loadRecentHistory loads conversation turns after compacted_until_seq (preserving the verbatim recent tail
// without ever dropping kept turns!) and automatically runs OpenHands/Claude-Code structured LLM compaction
// based on the model's real context window & Agent compaction_threshold_pct.
func (e *EinoAgentEngine) loadRecentHistory(ctx context.Context, sessionID string, ag loadedAgent, lm loadedModel) ([]*schema.Message, string) {
	// 1. Prefer durable sessions.compacted_until_seq & sessions.context_summary; fall back to legacy compaction event
	var compactedUntilSeq int
	var compSummary string
	_ = e.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(compacted_until_seq, 0), COALESCE(context_summary, '')
		FROM sessions WHERE id=$1
	`, sessionID).Scan(&compactedUntilSeq, &compSummary)
	if compactedUntilSeq == 0 && compSummary == "" {
		var evSeq int
		var metaRaw []byte
		if err := e.store.Pool.QueryRow(ctx, `
			SELECT seq, content, COALESCE(metadata, '{}'::jsonb) FROM session_events
			WHERE session_id=$1 AND event_type='compaction'
			ORDER BY seq DESC LIMIT 1
		`, sessionID).Scan(&evSeq, &compSummary, &metaRaw); err == nil {
			var meta map[string]any
			if json.Unmarshal(metaRaw, &meta) == nil {
				if v, ok := meta["compacted_until_seq"].(float64); ok && int(v) > 0 {
					compactedUntilSeq = int(v)
				} else {
					compactedUntilSeq = evSeq
				}
			} else {
				compactedUntilSeq = evSeq
			}
		}
	}

	// 2. Load turns strictly after compactedUntilSeq (keeps recent verbatim tail intact!)
	rows, err := e.store.Pool.Query(ctx, `
		SELECT seq, event_type, content FROM session_events
		WHERE session_id=$1 AND seq > $2 AND event_type IN ('user', 'message')
		ORDER BY seq ASC LIMIT 60
	`, sessionID, compactedUntilSeq)
	if err != nil {
		return nil, ""
	}
	defer rows.Close()

	type turn struct {
		seq     int
		role    string
		content string
	}
	var turns []turn
	totalTokens := EstimateTextTokens(compSummary)
	for rows.Next() {
		var t turn
		if rows.Scan(&t.seq, &t.role, &t.content) == nil && strings.TrimSpace(t.content) != "" {
			turns = append(turns, t)
			totalTokens += EstimateTextTokens(t.content) + 6
		}
	}

	keepTail := ag.KeepRecentTurns
	if keepTail < 2 || keepTail > 12 {
		keepTail = 4
	}
	maxCtx := lm.MaxContextTokens
	if maxCtx < 16000 {
		maxCtx = 128000
	}
	pct := ag.CompactionThresholdPct
	if pct < 50 || pct > 95 {
		pct = 75
	}
	// History budget is ~55% of the model compaction trigger so system prompt + RAG + tools have ample headroom
	historyTriggerTokens := int(float64(maxCtx) * (float64(pct) / 100.0) * 0.55)
	if historyTriggerTokens < 6000 {
		historyTriggerTokens = 6000
	}

	var notice string
	// 3. Auto-compact when history exceeds token budget OR exceeds keepTail+10 turns
	if len(turns) > keepTail && (totalTokens > historyTriggerTokens || len(turns) > keepTail+10) {
		older := turns[:len(turns)-keepTail]
		recent := turns[len(turns)-keepTail:]
		newUntilSeq := older[len(older)-1].seq

		var transcript strings.Builder
		if compSummary != "" {
			transcript.WriteString("【此前记忆摘要】\n" + compSummary + "\n\n")
		}
		for _, t := range older {
			label := "用户"
			if t.role == "message" {
				label = "助手"
			}
			c := t.content
			if r := []rune(c); len(r) > 500 {
				c = string(r[:500]) + "..."
			}
			fmt.Fprintf(&transcript, "%s: %s\n", label, c)
		}

		newSummary := e.summarizeTurns(ctx, lm, transcript.String())
		if newSummary != "" {
			beforeTok := EstimateTextTokens(transcript.String())
			afterTok := EstimateTextTokens(newSummary)
			savedTok := max(0, beforeTok-afterTok)
			savedRunes := max(0, len([]rune(transcript.String()))-len([]rune(newSummary)))

			// Persist durable checkpoint on sessions table (so kept tail is NEVER lost!) + timeline event
			_, _ = e.store.Pool.Exec(context.Background(), `
				UPDATE sessions SET compacted_until_seq=$2, context_summary=$3, updated_at=NOW() WHERE id=$1
			`, sessionID, newUntilSeq, newSummary)

			var nextSeq int
			_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq),0)+1 FROM session_events WHERE session_id=$1`, sessionID).Scan(&nextSeq)
			metaB, _ := json.Marshal(map[string]any{
				"compacted_turns":     len(older),
				"kept_recent_turns":   len(recent),
				"compacted_until_seq": newUntilSeq,
				"before_tokens":       beforeTok,
				"after_tokens":        afterTok,
				"saved_tokens":        savedTok,
				"saved_chars":         savedRunes,
				"mode":                "auto",
			})
			_, _ = e.store.Pool.Exec(context.Background(), `
				INSERT INTO session_events (id, session_id, seq, event_type, content, metadata)
				VALUES ($1,$2,$3,'compaction',$4,$5::jsonb)
			`, "ev-"+uuid.NewString()[:8], sessionID, nextSeq, newSummary, string(metaB))

			compSummary = newSummary
			turns = recent
			notice = fmt.Sprintf("上下文已自动结构化压缩：合并前 %d 条历史消息（保留最近 %d 条原文），节省约 %d Tokens。", len(older), len(recent), savedTok)
		}
	}

	var msgs []*schema.Message
	if strings.TrimSpace(compSummary) != "" {
		msgs = append(msgs, schema.SystemMessage("<compacted_session_memory>\n以下是本会话较早轮次的结构化压缩记忆（近期完整对话紧随其后，请保持任务连续性）：\n"+compSummary+"\n</compacted_session_memory>"))
	}
	for _, t := range turns {
		if t.role == "user" {
			msgs = append(msgs, schema.UserMessage(t.content))
		} else {
			msgs = append(msgs, schema.AssistantMessage(t.content, nil))
		}
	}
	return msgs, notice
}

func (e *EinoAgentEngine) summarizeTurns(ctx context.Context, lm loadedModel, transcript string) string {
	if strings.TrimSpace(lm.APIKey) != "" {
		sCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		if cm, err := openai.NewChatModel(sCtx, &openai.ChatModelConfig{
			BaseURL: lm.BaseURL, APIKey: lm.APIKey, Model: lm.ModelID, Timeout: 25 * time.Second,
		}); err == nil {
			resp, err := cm.Generate(sCtx, []*schema.Message{
				schema.SystemMessage(`你是企业级 AI Agent 上下文压缩引擎（Condenser）。请将以下多轮历史对话压缩为结构化中文记忆检查点（控制在 450 字以内），严格按以下 4 节输出，不得丢失关键数字、文件名、路径或用户约束：
1. **核心目标与约束**：用户最终想达成什么、明确提出的格式/范围要求
2. **已确认事实与关键数据**：已查证的制度条款、金额、表格口径或结论
3. **已产出文件与路径**：沙箱/知识库/Wiki 中已生成或引用的文件名与路径
4. **当前进度与下一步待办**：已完成项与尚未解决的事项`),
				schema.UserMessage(transcript),
			})
			if err == nil && strings.TrimSpace(resp.Content) != "" {
				return strings.TrimSpace(resp.Content)
			}
		}
	}
	// Deterministic fallback if offline
	r := []rune(transcript)
	if len(r) > 700 {
		return string(r[:700]) + "\n...(更早历史已按预算自动压缩)"
	}
	return transcript
}

func (e *EinoAgentEngine) Run(ctx context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	if req.SessionID == "" {
		req.SessionID = "sess-" + uuid.NewString()[:8]
	}
	if strings.TrimSpace(req.UserID) == "" {
		return nil, errors.New("执行对话需要有效的用户身份")
	}
	if req.Channel == "" {
		req.Channel = "web"
	}

	ag, lm := e.loadAgentAndModel(ctx, req.AgentID, req.ModelProviderID, req.UserID)

	// Claim the session before reading prior turns or creating sandbox files.
	title := req.Prompt
	if r := []rune(title); len(r) > 28 {
		title = string(r[:28]) + "..."
	}
	ownerID := &req.UserID
	if isAnonymousGuestUser(req.UserID) {
		if req.UserID != "embed-guest:"+strings.TrimPrefix(req.Channel, "embed:") || !strings.HasPrefix(req.Channel, "embed:") {
			return nil, db.ErrSessionAccessDenied
		}
		ownerID = nil
	}
	if err := e.store.ClaimSession(ctx, db.SessionClaim{
		ID: req.SessionID, AgentID: ag.dbID(), UserID: ownerID, Channel: req.Channel, Title: title,
	}, func() error {
		return CheckNewSandboxWorkspace(e.sandbox, req.SessionID)
	}); err != nil {
		return nil, err
	}

	// If user @mentioned specific skills in chat, also evaluate and load them via WorkBuddy Policy Engine!
	if len(req.PreferredSkillSlugs) > 0 && e.store != nil {
		if srows, serr := e.store.Pool.Query(ctx, `SELECT id FROM skills WHERE slug = ANY($1::text[])`, req.PreferredSkillSlugs); serr == nil {
			var extraIDs []string
			for srows.Next() {
				var sid string
				if srows.Scan(&sid) == nil {
					extraIDs = append(extraIDs, sid)
				}
			}
			srows.Close()
			if len(extraIDs) > 0 {
				extra := e.loadAuthorizedSkills(ctx, extraIDs, req.UserID)
				seen := map[string]bool{}
				for _, sk := range ag.Skills {
					seen[sk.ID] = true
				}
				for _, sk := range extra {
					if !seen[sk.ID] {
						ag.Skills = append(ag.Skills, sk)
						seen[sk.ID] = true
					}
				}
			}
		}
	}

	// Materialize authorized multi-file Skills into /workspace/skills/<slug>/ so sandbox scripts & references work directly!
	if ag.SandboxEnabled && e.sandbox != nil && len(ag.Skills) > 0 {
		for _, sk := range ag.Skills {
			for _, f := range sk.Files {
				_ = e.sandbox.UploadFile(ctx, req.SessionID, "skills/"+sk.Slug+"/"+f.Path, strings.NewReader(f.Content))
			}
		}
	}

	// Load prior turns (with auto-compaction if long) BEFORE inserting current user prompt!
	priorHistory, compactionNotice := e.loadRecentHistory(ctx, req.SessionID, ag, lm)

	var seq int
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq), 0) FROM session_events WHERE session_id=$1`, req.SessionID).Scan(&seq)

	ch := make(chan core.AgentEvent, 64)
	traceID := "trc-" + uuid.NewString()[:8]
	recorder := observability.NewRunRecorder(req.Prompt, ag.SystemPrompt)
	var finalOutput string
	traceStatus := "success"
	var userDeptID = "dept-root"

	emit := func(evType core.EventType, content string, meta map[string]any) {
		seq++
		now := time.Now()
		if meta == nil {
			meta = map[string]any{}
		}
		meta["seq"] = seq
		ev := core.AgentEvent{
			Type:      evType,
			Content:   content,
			Metadata:  meta,
			Timestamp: now,
		}
		// Fast-path for live SSE token-by-token delta events: push directly to client without writing thousands of tiny PG rows.
		if evType == core.EventMessageDelta || evType == core.EventThinkingDelta {
			recorder.MarkFirstToken()
			select {
			case ch <- core.AgentEvent{
				Type:      evType,
				Content:   content,
				Metadata:  meta,
				Timestamp: time.Now(),
			}:
			case <-ctx.Done():
			}
			return
		}

		switch evType {
		case core.EventThinking:
			recorder.MarkFirstToken()
		case core.EventMessage:
			recorder.MarkFirstToken()
			finalOutput = content
		case core.EventError:
			if traceStatus != "blocked" {
				traceStatus = "error"
			}
			finalOutput = content
		case core.EventDone:
			spans, totalDur, ttftMs, pTok, cTok, cacheTok, totTok := recorder.Snapshot()
			// Fallback estimation only when offline local sandbox mode ran with zero LLM calls and succeeded
			if totTok == 0 && traceStatus == "success" {
				pTok = max(1, len([]rune(req.Prompt))*2)
				cTok = max(1, len([]rune(finalOutput))*2)
				totTok = pTok + cTok
			}

			var costUSD, costCredits float64
			if e.billing != nil && traceStatus != "blocked" && totTok > 0 {
				settled, _ := e.billing.SettleUsage(context.Background(), gov.UsageSettlement{
					TraceID:          traceID,
					SessionID:        req.SessionID,
					UserID:           req.UserID,
					DepartmentID:     userDeptID,
					AgentID:          ag.ID,
					ModelProviderID:  lm.ID,
					ModelID:          lm.ModelID,
					PromptTokens:     pTok,
					CompletionTokens: cTok,
					CachedTokens:     cacheTok,
					TotalTokens:      totTok,
				})
				costUSD = settled.CostUSD
				costCredits = settled.CostCredits
			}

			spansJSON, _ := json.Marshal(spans)
			_, _ = e.store.Pool.Exec(context.Background(), `
				INSERT INTO traces (
					id, session_id, agent_id, version_tag, model_id, user_id, channel,
					input_text, output_text, status, duration_ms, first_token_ms,
					prompt_tokens, completion_tokens, tokens_used, cost_usd, cost_credits, spans
				) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
			`, traceID, req.SessionID, ag.dbID(), ag.VersionTag, lm.ModelID, req.UserID, req.Channel,
				req.Prompt, finalOutput, traceStatus, totalDur, ttftMs,
				pTok, cTok, totTok, costUSD, costCredits, string(spansJSON))

			meta["trace_id"] = traceID
			meta["version"] = ag.VersionTag
			meta["model"] = lm.ModelID
			meta["prompt_tokens"] = pTok
			meta["completion_tokens"] = cTok
			meta["cached_tokens"] = cacheTok
			meta["total_tokens"] = totTok
			meta["cost_usd"] = costUSD
			meta["cost_credits"] = costCredits
			meta["duration_ms"] = totalDur
			meta["first_token_ms"] = ttftMs
			ev.Metadata = meta

			if e.exporter != nil {
				e.exporter.ExportAsync(observability.TracePayload{
					TraceID:          traceID,
					SessionID:        req.SessionID,
					AgentID:          ag.ID,
					AgentName:        ag.Name,
					VersionTag:       ag.VersionTag,
					UserID:           req.UserID,
					Channel:          req.Channel,
					ModelID:          lm.ModelID,
					InputText:        req.Prompt,
					OutputText:       finalOutput,
					Status:           traceStatus,
					StartTime:        recorder.StartTime(),
					DurationMs:       totalDur,
					FirstTokenMs:     ttftMs,
					PromptTokens:     pTok,
					CompletionTokens: cTok,
					CachedTokens:     cacheTok,
					TotalTokens:      totTok,
					CostUSD:          costUSD,
					CostCredits:      costCredits,
					Spans:            spans,
				})
			}
		}

		metaJSON, _ := json.Marshal(ev.Metadata)
		if len(metaJSON) == 0 || string(metaJSON) == "null" {
			metaJSON = []byte("{}")
		}
		_, _ = e.store.Pool.Exec(context.Background(),
			`INSERT INTO session_events (id, session_id, seq, event_type, content, metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
			"ev-"+uuid.NewString()[:8], req.SessionID, seq, string(evType), content, string(metaJSON))
		select {
		case ch <- ev:
		case <-ctx.Done():
		}
	}

	userEvMeta := map[string]any{"channel": req.Channel, "agent_id": ag.ID, "version": ag.VersionTag}
	if len(req.ImageURLs) > 0 {
		userEvMeta["images"] = req.ImageURLs
	}
	emit("user", req.Prompt, userEvMeta)
	if compactionNotice != "" {
		spC := recorder.BeginSpan("SYSTEM", "context.compaction", "auto-compress long history")
		recorder.EndSpan(spC, "ok", compactionNotice, "", 0, 0, 0)
		emit(core.EventThinking, compactionNotice, map[string]any{"compaction": true})
	}

	go func() {
		defer close(ch)
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[eino-agent] recovered panic in Run (session=%s, user=%s): %v\n%s", req.SessionID, req.UserID, rec, string(debug.Stack()))
				emit(core.EventError, fmt.Sprintf("智能体执行遇到内部异常，已安全隔离恢复：%v", rec), map[string]any{"panic_recovered": true})
				emit(core.EventDone, "", nil)
			}
		}()

		// 1. Real Pre-Flight Enterprise Governance Check (Offboarding Suspension + Budget Circuit Breaker + Credit Pool)
		if e.billing != nil {
			qRes, qErr := e.billing.CheckAllowed(ctx, req.UserID)
			if qErr != nil {
				traceStatus = "blocked"
				emit(core.EventError, qErr.Error(), map[string]any{"blocked": true})
				emit(core.EventDone, "", nil)
				return
			}
			if qRes != nil && qRes.DepartmentID != "" {
				userDeptID = qRes.DepartmentID
			}
			// Graceful Budget Soft-Fallback: auto-switch to economy model when usage hits threshold
			if qRes != nil {
				pol := e.billing.LoadBudgetDowngradePolicy(ctx)
				if ok, usedPct := gov.ShouldDowngradeForBudget(qRes.UsedBudgetUSD, qRes.MonthlyBudgetUSD, pol); ok && lm.ID != pol.FallbackModelID {
					_, fbLM := e.loadAgentAndModel(ctx, ag.ID, pol.FallbackModelID, req.UserID)
					if fbLM.ID == pol.FallbackModelID && strings.TrimSpace(fbLM.APIKey) != "" {
						lm = fbLM
						emit(core.EventThinking, fmt.Sprintf("💡 个人本月 AI 额度已使用 %d%%（达 %d%% 省钱预警线），已自动平滑切换至经济模型「%s」，工作不中断。", usedPct, pol.ThresholdPct, fbLM.ModelID), map[string]any{
							"budget_downgrade":  true,
							"fallback_model_id": fbLM.ID,
							"used_pct":          usedPct,
						})
					}
				}
			}
		}

		userDepts := e.loadUserDepartments(ctx, req.UserID)

		if strings.TrimSpace(lm.APIKey) == "" {
			e.runLocalEnterpriseClosedLoop(ctx, req, ag, userDepts, recorder, emit)
			return
		}

		e.runRealEinoLoop(ctx, req, ag, lm, userDepts, priorHistory, recorder, emit)
	}()

	return ch, nil
}

func isAnonymousGuestUser(userID string) bool {
	return strings.HasPrefix(strings.TrimSpace(userID), "embed-guest:")
}

func (e *EinoAgentEngine) loadUserDepartments(ctx context.Context, userID string) []string {
	depts := []string{"dept-root"}
	if isAnonymousGuestUser(userID) {
		return depts
	}
	seen := map[string]bool{"dept-root": true}
	var deptID *string
	var role string
	if err := e.store.Pool.QueryRow(ctx, `SELECT department_id, COALESCE(role,'member') FROM users WHERE id=$1`, userID).Scan(&deptID, &role); err == nil {
		if strings.EqualFold(strings.TrimSpace(role), "super_admin") {
			if rows, rErr := e.store.Pool.Query(ctx, `SELECT id FROM departments`); rErr == nil {
				for rows.Next() {
					var id string
					if rows.Scan(&id) == nil && id != "" && !seen[id] {
						depts = append(depts, id)
						seen[id] = true
					}
				}
				rows.Close()
			}
			return depts
		}
		if deptID != nil && *deptID != "" {
			cur := *deptID
			for hop := 0; hop < 6 && cur != "" && !seen[cur]; hop++ {
				depts = append(depts, cur)
				seen[cur] = true
				var parent *string
				if e.store.Pool.QueryRow(ctx, `SELECT parent_id FROM departments WHERE id=$1`, cur).Scan(&parent) != nil || parent == nil {
					break
				}
				cur = *parent
			}
		}
	}
	return depts
}

// buildAuthorizedKnowledgeProfile builds a compact department-scoped directory of authorized KBs & Wiki spaces
// (inspired by WeKnora's knowledge_base_profile_prompt) so the Agent routes directly on Step 1.
func (e *EinoAgentEngine) buildAuthorizedKnowledgeProfile(ctx context.Context, userDepts []string, boundKBIDs []string) string {
	if e.store == nil {
		return ""
	}
	var sb strings.Builder
	kbCount := 0
	q := `
		SELECT kb.id, kb.name, COALESCE(kb.kb_type,'document'), COALESCE(kb.description,''),
		       (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id) AS doc_cnt
		FROM knowledge_bases kb
		WHERE kb.allowed_dept_ids && $1::text[]
	`
	qArgs := []any{userDepts}
	if len(boundKBIDs) > 0 {
		q += ` AND kb.id = ANY($2)`
		qArgs = append(qArgs, boundKBIDs)
	}
	q += ` ORDER BY kb.created_at ASC LIMIT 12`
	if rows, err := e.store.Pool.Query(ctx, q, qArgs...); err == nil {
		for rows.Next() {
			var id, name, kbType, desc string
			var docCnt int
			if rows.Scan(&id, &name, &kbType, &desc, &docCnt) != nil {
				continue
			}
			kbCount++
			if kbCount == 1 {
				sb.WriteString("\n\n<authorized_enterprise_knowledge>\n")
				sb.WriteString("当前员工部门已授权的知识库与 Living Wiki 目录（仅用于首轮精准路由，回答事实前须调用检索工具取证）：\n")
			}
			var sampleDocs []string
			if dRows, dErr := e.store.Pool.Query(ctx, `SELECT filename FROM kb_documents WHERE kb_id=$1 ORDER BY created_at DESC LIMIT 3`, id); dErr == nil {
				for dRows.Next() {
					var fn string
					if dRows.Scan(&fn) == nil && fn != "" {
						sampleDocs = append(sampleDocs, fn)
					}
				}
				dRows.Close()
			}
			sampleHint := ""
			if len(sampleDocs) > 0 {
				sampleHint = " | 示例文档: " + strings.Join(sampleDocs, ", ")
			}
			fmt.Fprintf(&sb, "- [KB:%s] 《%s》 (类型=%s, %d 篇文档%s)\n", id, name, kbType, docCnt, sampleHint)
		}
		rows.Close()
	}

	wikiCount := 0
	if wRows, err := e.store.Pool.Query(ctx, `
		SELECT id, name, COALESCE(source_type,'kb'), page_count
		FROM wiki_spaces WHERE allowed_dept_ids && $1::text[]
		ORDER BY updated_at DESC LIMIT 6
	`, userDepts); err == nil {
		for wRows.Next() {
			var sid, sname, stype string
			var pcnt int
			if wRows.Scan(&sid, &sname, &stype, &pcnt) != nil {
				continue
			}
			wikiCount++
			if kbCount == 0 && wikiCount == 1 {
				sb.WriteString("\n\n<authorized_enterprise_knowledge>\n")
				sb.WriteString("当前员工部门已授权的 Living Wiki 目录（仅用于路由，回答事实前须调用 wiki_search/wiki_read_page）：\n")
			}
			fmt.Fprintf(&sb, "- [Wiki:%s] 《%s》 (类型=%s, %d 页)\n", sid, sname, stype, pcnt)
		}
		wRows.Close()
	}

	if kbCount > 0 || wikiCount > 0 {
		sb.WriteString("</authorized_enterprise_knowledge>")
	}
	return sb.String()
}

func (e *EinoAgentEngine) ensureSandbox(ctx context.Context, req core.RunRequest, ag loadedAgent) (string, error) {
	if e.sandbox == nil {
		return "", fmt.Errorf("sandbox runtime not configured")
	}
	rtID, err := e.sandbox.Create(ctx, req.SessionID, e.cfg.SandboxImage)
	if err != nil {
		return "", err
	}
	wsPath := ""
	if ds, ok := e.sandbox.(*DockerSandbox); ok {
		wsPath = ds.WorkspaceDir(req.SessionID)
	}
	_, _ = e.store.Pool.Exec(context.Background(), `
		INSERT INTO runtimes (id, agent_id, session_id, driver, container_id, workspace_path, status, last_active_at)
		VALUES ($1, $2, $3, $4, $5, $6, 'running', NOW())
		ON CONFLICT (id) DO UPDATE SET status='running', container_id=$5, last_active_at=NOW()
	`, "rt-"+sandboxSessionKey(req.SessionID), ag.dbID(), req.SessionID, e.cfg.SandboxDriver, rtID, wsPath)
	return rtID, nil
}

func (e *EinoAgentEngine) syncArtifacts(ctx context.Context, sessionID string, agentID *string, emit func(core.EventType, string, map[string]any)) []map[string]any {
	if e.sandbox == nil {
		return nil
	}
	files, err := e.sandbox.ListOutputs(ctx, sessionID)
	if err != nil || len(files) == 0 {
		return nil
	}
	var out []map[string]any
	for _, fn := range files {
		relPath := filepath.Join("outputs", fn)
		var size int64
		if ds, ok := e.sandbox.(*DockerSandbox); ok {
			if st, err := os.Stat(filepath.Join(ds.WorkspaceDir(sessionID), relPath)); err == nil {
				size = st.Size()
			}
		}
		mt := mime.TypeByExtension(filepath.Ext(fn))
		if mt == "" {
			mt = "application/octet-stream"
		}
		artID, storageKey, identityErr := resolveSandboxArtifactIdentity(ctx, e.store.Pool, sessionID, relPath)
		if identityErr != nil {
			log.Printf("[artifacts] failed to resolve output identity for session %s (%T)", sessionID, identityErr)
			continue
		}
		objKey := ""
		objProv := ""
		if e.objectStore != nil {
			if rc, err := e.sandbox.DownloadFile(ctx, sessionID, relPath); err == nil {
				if meta, err := e.objectStore.Put(ctx, storageKey, rc, size, mt); err == nil {
					objKey = meta.Key
					objProv = meta.Provider
				}
				_ = rc.Close()
			}
		}
		saveErr := e.store.Pool.QueryRow(ctx, `
			INSERT INTO artifacts (id, session_id, agent_id, filename, rel_path, mime_type, size_bytes, object_key, storage_provider)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
			ON CONFLICT (id) DO UPDATE SET size_bytes=$7, object_key=COALESCE(NULLIF($8,''), artifacts.object_key), storage_provider=COALESCE(NULLIF($9,''), artifacts.storage_provider), created_at=NOW()
			WHERE artifacts.session_id=EXCLUDED.session_id AND artifacts.rel_path=EXCLUDED.rel_path
			RETURNING object_key, storage_provider
		`, artID, sessionID, agentID, fn, relPath, mt, size, objKey, objProv).Scan(&objKey, &objProv)
		if saveErr != nil {
			log.Printf("[artifacts] failed to register output for session %s (%T)", sessionID, saveErr)
			continue
		}

		item := map[string]any{
			"id":               artID,
			"session_id":       sessionID,
			"filename":         fn,
			"mime_type":        mt,
			"size_bytes":       size,
			"object_key":       objKey,
			"storage_provider": objProv,
			"download_url":     fmt.Sprintf("/api/v1/artifacts/%s/download", artID),
		}
		out = append(out, item)
		emit(core.EventArtifact, fn, item)
	}
	return out
}

// runRealEinoLoop runs the production CloudWeGo Eino ToolCallingChatModel autonomous ReAct loop
// instrumented with genuine Eino Callbacks, dynamic MCP tools, HITL approval gating, and multi-turn history.
func (e *EinoAgentEngine) runRealEinoLoop(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	lm loadedModel,
	userDepts []string,
	priorHistory []*schema.Message,
	recorder *observability.RunRecorder,
	emit func(core.EventType, string, map[string]any),
) {
	mcpTools := map[string]boundMCPTool{}
	tools := e.buildToolInfos(ag, mcpTools)
	// Strip web_search from LLM tool schema immediately when user disabled web search for this turn
	if req.EnableWebSearch != nil && !*req.EnableWebSearch {
		kept := make([]*schema.ToolInfo, 0, len(tools))
		for _, t := range tools {
			if t.Name != "web_search" {
				kept = append(kept, t)
			}
		}
		tools = kept
	}

	emit(core.EventThinking, fmt.Sprintf("CloudWeGo Eino 已路由至版本 [%s] · 模型 [%s (%s)] · 已加载 %d 个工具（含 %d 个外部 MCP 工具）与部门权限 %v", ag.VersionTag, lm.Name, lm.ModelID, len(tools), len(mcpTools), userDepts), map[string]any{
		"engine": "eino", "version": ag.VersionTag, "model": lm.ModelID, "departments": userDepts, "tools_count": len(tools),
	})

	tempVal := ag.Temperature
	maxOutVal := ag.MaxOutputTokens
	newBoundChatModel := func(m loadedModel) (*openai.ChatModel, error) {
		cfg := &openai.ChatModelConfig{
			BaseURL:     m.BaseURL,
			APIKey:      m.APIKey,
			Model:       m.ModelID,
			Temperature: &tempVal,
			HTTPClient:  NewStreamingHTTPClient(),
		}
		if maxOutVal >= 512 && maxOutVal <= 32768 {
			cfg.MaxTokens = &maxOutVal
		}
		cm, cErr := openai.NewChatModel(ctx, cfg)
		if cErr != nil {
			return nil, cErr
		}
		if bErr := cm.BindTools(tools); bErr != nil {
			return nil, bErr
		}
		return cm, nil
	}
	// Resolve active starting channel via per-model circuit breaker:
	// Single-channel models strictly stick to primary; multi-channel models skip tripped/cooling channels immediately.
	if len(lm.Channels) == 0 {
		lm.Channels = []ResolvedChannel{{
			ChannelID: PrimaryChannelID, Label: lm.Name + "（主渠道）",
			BaseURL: lm.BaseURL, APIKey: lm.APIKey, ModelID: lm.ModelID,
			SourceModelID: lm.ID, IsPrimary: true,
			SupportsVision: lm.SupportsVision, MaxContextTokens: lm.MaxContextTokens,
		}}
	}
	isMultiChannel := lm.Failover.Enabled && len(lm.Channels) > 1
	startOrder := GlobalModelCircuitBreaker.OrderedCandidates(lm.ID, lm.Channels, lm.Failover)
	activeCh := startOrder[0]
	if !activeCh.IsPrimary {
		lm.BaseURL = activeCh.BaseURL
		lm.APIKey = activeCh.APIKey
		lm.ModelID = activeCh.ModelID
		if activeCh.MaxContextTokens > 0 {
			lm.MaxContextTokens = activeCh.MaxContextTokens
		}
		emit(core.EventThinking, fmt.Sprintf("主渠道正处于故障熔断冷却中，本轮已自动直连备用渠道「%s (%s)」", activeCh.Label, activeCh.ModelID), map[string]any{
			"model_failover": true, "circuit_skip_primary": true, "to_channel": activeCh.ChannelID, "to_model": activeCh.ModelID,
		})
	}

	chatModel, err := newBoundChatModel(lm)
	if err != nil {
		emit(core.EventError, "初始化 Eino ChatModel 失败: "+err.Error(), nil)
		emit(core.EventDone, "", nil)
		return
	}

	// Assemble system prompt in strict Most-Static -> Least-Static order for optimal KV-cache prefix reuse
	registeredNames := make([]string, 0, len(tools))
	for _, ti := range tools {
		registeredNames = append(registeredNames, ti.Name)
	}
	var skillsBlock string
	if len(ag.Skills) > 0 {
		var sb strings.Builder
		sb.WriteString("\n\n## 已挂载企业 Skills（已通过安全扫描与部门权限校验）\n")
		for _, sk := range ag.Skills {
			var paths []string
			for _, f := range sk.Files {
				paths = append(paths, f.Path)
			}
			fmt.Fprintf(&sb, "\n### Skill: %s (slug=%s)\n- 沙箱挂载路径：`/workspace/skills/%s/`\n- 包含文件：%s\n- 可通过 `skill_read_file(slug=%q, path=...)` 读取参考文档，或在沙箱执行 `/workspace/skills/%s/scripts/...`\n\n%s\n",
				sk.Name, sk.Slug, sk.Slug, strings.Join(paths, ", "), sk.Slug, sk.Slug, sk.ContentMD)
		}
		skillsBlock = sb.String()
	}
	var userMemBlock string
	if !isAnonymousGuestUser(req.UserID) && e.isMemoryEnabled(ctx) {
		if memText := e.loadActiveUserMemories(ctx, req.UserID); memText != "" {
			userMemBlock = "\n\n## 员工长期记忆（跨会话个性化上下文，回答时自然参考）\n" + memText + "\n> 若用户在对话中明确透露了长期有效的岗位、偏好、规则或待办，可调用 `memory_save` 持久化记忆。"
		}
	}
	var pinnedBlock string
	if pinned := e.loadSessionPinnedInstructions(ctx, req.SessionID); pinned != "" {
		pinnedBlock = "\n\n<session_pinned_rules>\n以下为员工在本会话中显式固定的长期工作规则（永不因上下文压缩丢失，请每轮严格遵守）：\n" + pinned + "\n</session_pinned_rules>"
	}
	isEnglishPrompt := isEnglishDominantPrompt(req.Prompt)
	var turnBlock strings.Builder
	if len(req.ScopedKBIDs) > 0 || len(req.ScopedDocIDs) > 0 {
		if isEnglishPrompt {
			fmt.Fprintf(&turnBlock, "\n\n## Turn Knowledge Scope\nThe user explicitly scoped retrieval to kb_ids=%v, doc_ids=%v. Call `kb_search` within this scope first and cite sources inline with `[1][2]`.", req.ScopedKBIDs, req.ScopedDocIDs)
		} else {
			fmt.Fprintf(&turnBlock, "\n\n## 本轮 @提及检索限定\n用户已通过 `@` 显式限定检索范围（kb_ids=%v, doc_ids=%v）。请优先调用 `kb_search` 检索上述范围并在回答正文使用 `[1][2]` 标注引用出处。", req.ScopedKBIDs, req.ScopedDocIDs)
		}
	}
	if len(req.PreferredSkillSlugs) > 0 {
		fmt.Fprintf(&turnBlock, "\n\n## 本轮 @提及优先技能\n用户点名使用技能：%v，请优先查阅其 `SKILL.md` / `references/` / `scripts/` 并严格按技能规范交付。", req.PreferredSkillSlugs)
	}
	if attBlock := e.loadParsedAttachmentsContext(ctx, req.SessionID, req.Attachments, emit); attBlock != "" {
		turnBlock.WriteString(attBlock)
	}
	if req.ThinkingEffort == "high" {
		turnBlock.WriteString("\n\n> 当前已开启深度思考模式，请分步骤严谨推演并核对关键数字与出处。")
	} else if req.ThinkingEffort == "low" {
		turnBlock.WriteString("\n\n> 当前为快速作答模式，请直奔结论、言简意赅，优先给出关键答案。")
	}
	langRule := "\n\n## 语言一致性规范\n始终使用与用户提问一致的语言作答（用户用中文提问时全程保持中文，包括调用工具前的简短说明，避免突然输出英文过渡语）。"
	if isEnglishPrompt {
		langRule = "\n\n## Strict Language Mirroring Rule\nThe user's latest message is written in English. You MUST write your ENTIRE final response strictly in English (including conclusions, headings, tables, and refusals), even if retrieved document excerpts or VLM image OCR tables contain Chinese text."
		turnBlock.WriteString("\n\n[Language Lock] Respond strictly in English to match the user's latest prompt.")
	}
	sysPrompt := AssembleSystemPromptSections(SystemPromptSections{
		BasePrompt:        ag.SystemPrompt,
		GroundingGuidance: FormatGroundingGuidance(registeredNames),
		LanguageRule:      langRule,
		SkillsBlock:       skillsBlock,
		KnowledgeProfile:  e.buildAuthorizedKnowledgeProfile(ctx, userDepts, ag.KBIDs),
		UserMemories:      userMemBlock,
		PinnedRules:       pinnedBlock,
		TurnOverrides:     turnBlock.String(),
	})

	messages := []*schema.Message{schema.SystemMessage(sysPrompt)}
	messages = append(messages, priorHistory...)
	messages = append(messages, e.buildUserMessageWithImages(ctx, req, lm, emit))

	// Attach genuine CloudWeGo Eino Callback Handler to context
	cbHandler := recorder.EinoCallbackHandler(lm.ModelID)
	cbCtx := callbacks.InitCallbacks(ctx, &callbacks.RunInfo{
		Name:      "chat_model",
		Type:      lm.ModelID,
		Component: "ChatModel",
	}, cbHandler)

	var turnCitations []map[string]any
	var lastSubstantialDraft string
	var lastDraftTools []string
	loopGuard := NewToolLoopGuard(ag.EnableLoopGuard)
	sessionTrusted := e.loadSessionTrustedTools(ctx, req.SessionID)
	// Merge workspace-level enterprise approval policy switches (system_settings.approval_policy)
	// with per-agent require_approval_tools so admin toggles in ApprovalsInboxDrawer take live effect!
	effectiveRequireApprovalTools := append([]string(nil), ag.RequireApprovalTools...)
	if e.store != nil && e.store.Pool != nil {
		var polRaw []byte
		if err := e.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='approval_policy'`).Scan(&polRaw); err == nil && len(polRaw) > 0 {
			var wsPol struct {
				RequireApprovalSandboxExec bool `json:"require_approval_sandbox_exec"`
				RequireApprovalWikiWrite   bool `json:"require_approval_wiki_write"`
			}
			if json.Unmarshal(polRaw, &wsPol) == nil {
				if wsPol.RequireApprovalSandboxExec {
					effectiveRequireApprovalTools = append(effectiveRequireApprovalTools, "sandbox_bash")
				}
				if wsPol.RequireApprovalWikiWrite {
					effectiveRequireApprovalTools = append(effectiveRequireApprovalTools, "wiki_write_page", "wiki_replace_text", "wiki_rename_page")
				}
			}
		}
	}
	skillApprMetas := make([]SkillApprovalMeta, 0, len(ag.Skills))
	seenApprSkill := make(map[string]bool, len(ag.Skills))
	for _, sk := range ag.Skills {
		seenApprSkill[sk.Slug] = true
		skillApprMetas = append(skillApprMetas, SkillApprovalMeta{
			Slug:            sk.Slug,
			Name:            sk.Name,
			RequireApproval: sk.RequireApproval,
			ApprovalPrompt:  sk.ApprovalPrompt,
		})
	}
	// Also enforce HITL gates for any workspace-enabled skill marked require_approval=TRUE
	// even when dynamically invoked via @-mention or skill_read_file on an unbound general agent.
	if e.store != nil {
		if rows, qErr := e.store.Pool.Query(ctx, `
			SELECT slug, name, COALESCE(approval_prompt,'')
			FROM skills WHERE enabled=TRUE AND require_approval=TRUE
		`); qErr == nil {
			for rows.Next() {
				var sSlug, sName, sPrompt string
				if rows.Scan(&sSlug, &sName, &sPrompt) == nil && sSlug != "" && !seenApprSkill[sSlug] {
					seenApprSkill[sSlug] = true
					skillApprMetas = append(skillApprMetas, SkillApprovalMeta{
						Slug:            sSlug,
						Name:            sName,
						RequireApproval: true,
						ApprovalPrompt:  sPrompt,
					})
				}
			}
			rows.Close()
		}
	}
	maxSteps := ag.MaxIterations
	if req.MaxStepsOverride >= 2 && req.MaxStepsOverride <= 30 {
		maxSteps = req.MaxStepsOverride
	}
	if maxSteps < 2 || maxSteps > 30 {
		maxSteps = 12
	}
	toolMaxChars := ag.ToolOutputMaxChars
	if toolMaxChars < 1500 || toolMaxChars > 24000 {
		toolMaxChars = DefaultToolOutputMaxRunes
	}
	toolTimeout := time.Duration(ag.ToolTimeoutSec) * time.Second
	if toolTimeout < 10*time.Second || toolTimeout > 300*time.Second {
		toolTimeout = 60 * time.Second
	}
	maxCtxBudget := lm.MaxContextTokens
	if maxCtxBudget < 16000 {
		maxCtxBudget = 128000
	}
	compactPct := ag.CompactionThresholdPct
	if compactPct < 50 || compactPct > 95 {
		compactPct = 75
	}
	compactTriggerTokens := int(float64(maxCtxBudget) * (float64(compactPct) / 100.0))
	if compactTriggerTokens < 16000 {
		compactTriggerTokens = 16000
	}
	if req.PermissionMode == "ask" {
		messages[0] = schema.SystemMessage(messages[0].Content + "\n\n## 当前处于「问答模式 (Ask · 纯只读)」\n请仅使用只读检索、阅读附件、Wiki 查阅或联网搜索工具直接高效回答问题，**严禁调用任何写入、沙箱代码执行或外部变更类工具**；若用户需要动手生成文件或修改数据，请给出说明并建议切换至「智能」执行模式。")
	} else if req.PermissionMode == "plan_only" {
		messages[0] = schema.SystemMessage(messages[0].Content + "\n\n## 当前处于「只读规划模式 (Plan Mode)」\n请仅使用只读检索工具分析现状，然后输出清晰的分步执行计划与风险说明，**不要调用任何写入/沙箱执行/外部变更工具**；待用户确认后切换至执行模式再动手。")
	}
	injectSteers := func(stepNum int) bool {
		steers := e.drainPendingSteers(req.SessionID)
		if len(steers) == 0 {
			return false
		}
		for _, st := range steers {
			emit("user", st, map[string]any{
				"channel":  req.Channel,
				"agent_id": ag.ID,
				"version":  ag.VersionTag,
				"steered":  true,
				"step":     stepNum,
			})
		}
		emit(core.EventThinking, fmt.Sprintf("收到用户运行中实时插话纠偏（%d 条），正在按最新要求动态调整后续步骤与交付内容...", len(steers)), map[string]any{
			"steered": true, "step": stepNum, "count": len(steers),
		})
		messages = append(messages, schema.UserMessage(
			"<user_steer>\n用户在任务执行中途实时补充/纠偏了指令，请优先遵从以下最新要求调整后续工具调用与最终回答：\n"+strings.Join(steers, "\n")+"\n</user_steer>",
		))
		return true
	}

	pseudoToolRetries := 0
	for step := 1; step <= maxSteps; step++ {
		if ctx.Err() != nil {
			emit(core.EventMessage, "当前任务已中止。", map[string]any{"canceled": true, "steps": step - 1})
			emit(core.EventDone, "", nil)
			return
		}
		if step >= 2 {
			injectSteers(step)
		}
		if ShouldInjectStepBudgetNotice(step, maxSteps, messages) {
			messages = append(messages, schema.UserMessage(BuildStepBudgetNotice(step, maxSteps)))
		}
		// Proactive Cline-style anti-context-rot pruning of stale oversized tool outputs
		// (keeps latest 4 tool outputs 100% verbatim while folding older huge payloads)
		callMsgs, prunedStale := PruneStaleToolMessages(messages, 4)
		if prunedStale > 0 {
			messages = callMsgs
		}
		// Pre-flight token-aware context compaction (Stage 1 tool micro-pruning + Stage 2 history folding)
		if compacted, cStats := CompactInLoopMessages(messages, compactTriggerTokens); cStats.Applied {
			cSpan := recorder.BeginSpan("COMPACTION", "context.compact:"+cStats.Stage, fmt.Sprintf("before=%d trigger=%d", cStats.TokensBefore, compactTriggerTokens))
			messages = compacted
			cSummary := fmt.Sprintf("上下文预算自愈压缩（%s）：估算 Token 由 %d 降至 %d（剪枝旧工具 %d 条 / 折叠旧消息 %d 条）",
				cStats.Stage, cStats.TokensBefore, cStats.TokensAfter, cStats.PrunedTools, cStats.FoldedMsgs)
			recorder.EndSpan(cSpan, "success", cSummary, "", 0, 0, 0)
			emit(core.EventThinking, cSummary, map[string]any{
				"compaction": true, "stage": cStats.Stage, "tokens_before": cStats.TokensBefore, "tokens_after": cStats.TokensAfter,
			})
		}
		estTokens := EstimateMessagesTokens(messages)
		emit(core.EventThinkingDelta, "", map[string]any{
			"step":               step,
			"max_steps":          maxSteps,
			"estimated_tokens":   estTokens,
			"max_context_tokens": maxCtxBudget,
		})

		// TRUE Token-by-Token SSE Streaming via CloudWeGo Eino chatModel.Stream() with overflow auto-compaction & context-aware exponential backoff retry!
		streamReader, err := RetryWithBackoff(cbCtx, 3, 800*time.Millisecond, func(_ int) (*schema.StreamReader[*schema.Message], error) {
			return chatModel.Stream(cbCtx, messages)
		}, func(attempt int, delay time.Duration, rErr error) {
			emit(core.EventThinking, fmt.Sprintf("上游模型短暂拥塞（%s），%dms 后自动第 %d/3 次退避重试...", truncateRuneStr(rErr.Error(), 90), delay.Milliseconds(), attempt), map[string]any{"llm_retry": attempt})
		})
		if err != nil && ctx.Err() == nil && IsContextOverflowError(err) {
			if emergency, cStats := CompactInLoopMessages(messages, compactTriggerTokens/2); cStats.Applied {
				cSpan := recorder.BeginSpan("COMPACTION", "context.overflow_recover", fmt.Sprintf("before=%d err=%s", cStats.TokensBefore, truncateRuneStr(err.Error(), 120)))
				messages = emergency
				cSummary := fmt.Sprintf("检测到模型上下文窗口溢出，已自动紧急压缩（%d → %d tokens）并重试本轮推理", cStats.TokensBefore, cStats.TokensAfter)
				recorder.EndSpan(cSpan, "success", cSummary, "", 0, 0, 0)
				emit(core.EventThinking, cSummary, map[string]any{"compaction_overflow": true})
				streamReader, err = RetryWithBackoff(cbCtx, 2, 800*time.Millisecond, func(_ int) (*schema.StreamReader[*schema.Message], error) {
					return chatModel.Stream(cbCtx, messages)
				}, nil)
			}
		}
		// Per-Model Ordered Multi-Channel Failover & Circuit Breaker Cascade
		// - Single-channel models (no backup channels configured) strictly stay on primary and never silently hop models.
		// - Multi-channel models record consecutive failures, trip primary after FailureThreshold for CooldownSeconds,
		//   and cascade in-request across all configured backup channels (same model_id or cross-model) in priority order.
		if err == nil {
			GlobalModelCircuitBreaker.RecordSuccess(lm.ID, activeCh.ChannelID)
		} else if ctx.Err() == nil {
			consec, tripped := GlobalModelCircuitBreaker.RecordFailure(lm.ID, activeCh.ChannelID, lm.Failover, isMultiChannel, err.Error())
			if isMultiChannel {
				tried := map[string]bool{activeCh.ChannelID: true}
				candidates := GlobalModelCircuitBreaker.OrderedCandidates(lm.ID, lm.Channels, lm.Failover)
				for _, nextCh := range candidates {
					if ctx.Err() != nil {
						break
					}
					if tried[nextCh.ChannelID] {
						continue
					}
					tried[nextCh.ChannelID] = true
					nextLM := lm
					nextLM.BaseURL = nextCh.BaseURL
					nextLM.APIKey = nextCh.APIKey
					nextLM.ModelID = nextCh.ModelID
					nextLM.SupportsVision = nextCh.SupportsVision
					if nextCh.MaxContextTokens > 0 {
						nextLM.MaxContextTokens = nextCh.MaxContextTokens
					}
					nextCM, bErr := newBoundChatModel(nextLM)
					if bErr != nil {
						continue
					}
					prevLabel := activeCh.Label
					lm = nextLM
					chatModel = nextCM
					activeCh = nextCh
					cbHandler = recorder.EinoCallbackHandler(lm.ModelID)
					cbCtx = callbacks.InitCallbacks(ctx, &callbacks.RunInfo{
						Name:      "chat_model",
						Type:      lm.ModelID,
						Component: "ChatModel",
					}, cbHandler)
					notice := fmt.Sprintf("渠道「%s」本次调用异常（连续失败 %d/%d 次），已自动切换至备用渠道「%s (%s)」重试本轮推理",
						prevLabel, consec, lm.Failover.FailureThreshold, nextCh.Label, nextCh.ModelID)
					if tripped {
						notice = fmt.Sprintf("渠道「%s」连续失败 %d/%d 次已触发熔断冷却（%ds），已自动切换至备用渠道「%s (%s)」继续本轮推理",
							prevLabel, consec, lm.Failover.FailureThreshold, lm.Failover.CooldownSeconds, nextCh.Label, nextCh.ModelID)
					}
					emit(core.EventThinking, notice, map[string]any{
						"model_failover": true, "circuit_tripped": tripped,
						"from_channel": prevLabel, "to_channel": nextCh.ChannelID,
						"to_channel_label": nextCh.Label, "to_model": nextCh.ModelID,
					})
					streamReader, err = RetryWithBackoff(cbCtx, 2, 800*time.Millisecond, func(_ int) (*schema.StreamReader[*schema.Message], error) {
						return chatModel.Stream(cbCtx, messages)
					}, nil)
					if err == nil {
						GlobalModelCircuitBreaker.RecordSuccess(lm.ID, activeCh.ChannelID)
						break
					}
					consec, tripped = GlobalModelCircuitBreaker.RecordFailure(lm.ID, activeCh.ChannelID, lm.Failover, isMultiChannel, err.Error())
				}
			}
		}
		if err != nil {
			if ctx.Err() != nil {
				emit(core.EventMessage, "当前任务已手动停止。", map[string]any{"canceled": true, "steps": step - 1})
			} else {
				emit(core.EventError, fmt.Sprintf("第 %d 轮流式调用大模型失败: %v", step, err), nil)
			}
			emit(core.EventDone, "", nil)
			return
		}

		var chunks []*schema.Message
		var streamAccum strings.Builder
		streamHasToolCall := false
		streamSuppressedPseudoTool := false
		for {
			chunk, rErr := streamReader.Recv()
			if errors.Is(rErr, io.EOF) {
				break
			}
			if rErr != nil {
				streamReader.Close()
				if ctx.Err() != nil {
					emit(core.EventMessage, "当前任务已手动停止。", map[string]any{"canceled": true, "steps": step - 1})
				} else {
					GlobalModelCircuitBreaker.RecordFailure(lm.ID, activeCh.ChannelID, lm.Failover, isMultiChannel, rErr.Error())
					emit(core.EventError, fmt.Sprintf("第 %d 轮读取模型流中断: %v", step, rErr), nil)
				}
				emit(core.EventDone, "", nil)
				return
			}
			if chunk == nil {
				continue
			}
			chunks = append(chunks, chunk)
			if len(chunk.ToolCalls) > 0 {
				streamHasToolCall = true
			}
			if chunk.ReasoningContent != "" {
				emit(core.EventThinkingDelta, chunk.ReasoningContent, map[string]any{"step": step})
			}
			if chunk.Content != "" && !streamHasToolCall && !streamSuppressedPseudoTool {
				streamAccum.WriteString(chunk.Content)
				if ContainsStreamingPseudoToolMarker(streamAccum.String()) {
					streamSuppressedPseudoTool = true
				} else {
					emit(core.EventMessageDelta, chunk.Content, map[string]any{"step": step})
				}
			}
		}
		streamReader.Close()

		resp, err := schema.ConcatMessages(chunks)
		if err != nil || resp == nil {
			emit(core.EventError, fmt.Sprintf("第 %d 轮合并流式消息失败: %v", step, err), nil)
			emit(core.EventDone, "", nil)
			return
		}
		recorder.MarkFirstToken()

		// Strip any leaked <think>...</think> tags from model content cleanly into Thinking accordion
		cleanContent, inlineThink := StripOrphanThinkTags(resp.Content)
		if inlineThink != "" {
			resp.Content = cleanContent
			if strings.TrimSpace(resp.ReasoningContent) == "" {
				resp.ReasoningContent = inlineThink
			} else {
				resp.ReasoningContent = resp.ReasoningContent + "\n\n" + inlineThink
			}
		}

		// Persist genuine reasoning content from DeepSeek-V4 / R1 models in Thinking accordion!
		if strings.TrimSpace(resp.ReasoningContent) != "" {
			emit(core.EventThinking, resp.ReasoningContent, map[string]any{"step": step, "source": "model_reasoning"})
		}

		messages = append(messages, resp)

		if len(resp.ToolCalls) == 0 {
			// Recover DeepSeek DSML plain-text tool calls directly into native schema.ToolCalls (zero wasted LLM turn!)
			if recoveredTCs := ParseLeakedDSMLToolCalls(resp.Content); len(recoveredTCs) > 0 && step < maxSteps {
				resp.ToolCalls = recoveredTCs
				resp.Content = StripLeakedPseudoToolMarkup(resp.Content)
				if len(messages) > 0 {
					messages[len(messages)-1] = resp
				}
				emit(core.EventThinking, fmt.Sprintf("检测到 DeepSeek DSML 工具调用语法，已自动解析为 %d 个原生工具调用并执行。", len(recoveredTCs)), map[string]any{
					"step": step, "dsml_recovered": len(recoveredTCs),
				})
			}
		}

		if len(resp.ToolCalls) == 0 {
			// Self-heal when an upstream LLM leaks raw pseudo-XML tool tags (e.g. `<kb_search"><query>...` or truncated `<｜｜DSML｜｜`)
			// in plain text instead of invoking structured native function calling!
			if leaked, sample := DetectLeakedPseudoToolCall(resp.Content); leaked && pseudoToolRetries < 2 && step < maxSteps {
				pseudoToolRetries++
				// Replace dirty assistant XML message with a clean nudge so the next step calls native tools cleanly
				if len(messages) > 0 {
					messages = messages[:len(messages)-1]
				}
				emit(core.EventThinking, fmt.Sprintf("检测到模型偶发输出伪工具标签（%s），已自动拦截并重试原生工具调用（第 %d 次自愈）...", sample, pseudoToolRetries), map[string]any{
					"step": step, "pseudo_tool_recovery": true, "sample": sample,
				})
				messages = append(messages, schema.UserMessage(
					"【系统纠偏】你刚才在文本中输出了类似 `"+sample+"` 的伪 XML 工具标签，并未触发真实工具调用。严禁在正文中手写 XML/DSML 伪标签，请立即通过原生 Function Calling（tool_calls）正确调用所需工具，或直接用自然语言基于已有证据回答。",
				))
				continue
			}
			// If the user sent a live steering correction during this final stream, honor it cleanly in the next step!
			if step < maxSteps && injectSteers(step+1) {
				if strings.TrimSpace(resp.Content) != "" {
					emit(core.EventThinking, "已完成阶段性草稿，现按用户实时纠偏指令进入下一轮补充调整。", map[string]any{"step": step, "steered": true})
				}
				continue
			}
			e.syncArtifacts(ctx, req.SessionID, ag.dbID(), emit)
			outText := resp.Content
			// Final ironclad sanitizer: never emit leaked DSML/pseudo-tool markup to the user even at maxSteps
			if leaked, _ := DetectLeakedPseudoToolCall(outText); leaked {
				outText = StripLeakedPseudoToolMarkup(outText)
				if len([]rune(strings.TrimSpace(outText))) < 40 {
					outText = e.synthesizeFinalAnswer(cbCtx, lm, messages, step, "严禁输出任何 DSML/XML 工具调用标签。请直接基于已收集的知识库与工具证据，用清晰自然语言给出最终结论。", emit)
					outText = StripLeakedPseudoToolMarkup(outText)
				}
			}
			outText = MergeSubstantialDraftIfNeeded(lastSubstantialDraft, outText, lastDraftTools)
			// Guard against completely empty final model reply (WeKnora finalize_empty protection)
			if strings.TrimSpace(outText) == "" {
				outText = e.synthesizeFinalAnswer(cbCtx, lm, messages, step, "模型上一轮未返回正文，请基于已收集的上下文和工具证据完整回答用户问题。", emit)
			}
			// Strip hallucinated out-of-range citation indices and compact to only actually-cited chunks (sequential 1..K)
			cleanedCitations := 0
			if len(turnCitations) > 0 {
				outText, cleanedCitations = SanitizeCitationMarkers(outText, len(turnCitations))
				outText, turnCitations = CompactUsedCitations(outText, turnCitations)
			}
			redactedCnt := 0
			if e.isRedactionEnabled(ctx) {
				outText, redactedCnt = gov.RedactSensitiveText(outText)
			}
			msgMeta := map[string]any{
				"steps":             step,
				"model":             lm.ModelID,
				"version":           ag.VersionTag,
				"redacted_count":    redactedCnt,
				"citations_cleaned": cleanedCitations,
				"streamed":          true,
			}
			if len(turnCitations) > 0 {
				msgMeta["citations"] = turnCitations
			}
			emit(core.EventMessage, outText, msgMeta)
			emit(core.EventDone, "", nil)
			return
		}

		tcNames := make([]string, 0, len(resp.ToolCalls))
		for _, tc := range resp.ToolCalls {
			tcNames = append(tcNames, tc.Function.Name)
		}
		if strings.TrimSpace(resp.Content) != "" {
			cleanDraft := strings.TrimSpace(StripLeakedPseudoToolMarkup(resp.Content))
			if len([]rune(cleanDraft)) > 150 {
				lastSubstantialDraft = cleanDraft
				lastDraftTools = append([]string(nil), tcNames...)
			}
			emit(core.EventThinking, resp.Content, map[string]any{"step": step})
		}
		batchNeedsConfirm := false
		for _, tc := range resp.ToolCalls {
			if EvaluateBuiltinConfirmation(ag.ApprovalPolicy, req.PermissionMode, effectiveRequireApprovalTools, sessionTrusted, tc.Function.Name, tc.Function.Arguments, skillApprMetas).Required {
				batchNeedsConfirm = true
				break
			}
		}
		if !batchNeedsConfirm && CanExecuteTurnInParallel(tcNames) {
			type parOut struct {
				resStr     string
				resMeta    map[string]any
				spanIdx    int
				durationMS int64
			}
			outs := make([]parOut, len(resp.ToolCalls))
			for i, tc := range resp.ToolCalls {
				emit(core.EventToolCall, tc.Function.Name, map[string]any{
					"call_id":    tc.ID,
					"tool":       tc.Function.Name,
					"args":       tc.Function.Arguments,
					"step":       step,
					"max_steps":  maxSteps,
					"parallel":   true,
					"batch_size": len(resp.ToolCalls),
				})
				spanKind := "TOOL"
				if tc.Function.Name == "delegate_subagent" {
					spanKind = "SUBAGENT"
				}
				outs[i].spanIdx = recorder.BeginSpan(spanKind, tc.Function.Name, tc.Function.Arguments)
			}
			sem := make(chan struct{}, 4)
			var wg sync.WaitGroup
			for i, tc := range resp.ToolCalls {
				wg.Add(1)
				go func(idx int, call schema.ToolCall) {
					defer wg.Done()
					sem <- struct{}{}
					defer func() { <-sem }()
					execTimeout := toolTimeout
					if call.Function.Name == "delegate_subagent" && execTimeout < 75*time.Second {
						execTimeout = 75 * time.Second
					}
					tCtx, tCancel := context.WithTimeout(ctx, execTimeout)
					defer tCancel()
					tStart := time.Now()
					rStr, rMeta := e.executeTool(tCtx, req, ag, lm, priorHistory, userDepts, call.Function.Name, call.Function.Arguments, mcpTools)
					outs[idx].resStr = rStr
					outs[idx].resMeta = rMeta
					outs[idx].durationMS = time.Since(tStart).Milliseconds()
				}(i, tc)
			}
			wg.Wait()
			for i, tc := range resp.ToolCalls {
				toolName := tc.Function.Name
				argsJSON := tc.Function.Arguments
				callID := tc.ID
				resultStr := outs[i].resStr
				resultMeta := outs[i].resMeta
				if cits, ok := resultMeta["citations"].([]map[string]any); ok && len(cits) > 0 {
					turnCitations = mergeTurnCitations(turnCitations, cits)
				}
				tStatus := "ok"
				toolOK := true
				if okVal, exists := resultMeta["ok"].(bool); exists && !okVal {
					tStatus = "error"
					toolOK = false
				}
				if budgeted, wasTrunc := TruncateToolOutput(resultStr, toolMaxChars); wasTrunc {
					resultStr = budgeted
					if resultMeta != nil {
						resultMeta["output_truncated"] = true
					}
				}
				subModel, _ := resultMeta["model"].(string)
				subPTok, subCTok, subCacheTok := 0, 0, 0
				if toolName == "delegate_subagent" {
					subPTok = intFromAny(resultMeta["prompt_tokens"], 0)
					subCTok = intFromAny(resultMeta["completion_tokens"], 0)
					subCacheTok = intFromAny(resultMeta["cached_tokens"], 0)
				}
				recorder.EndSpan(outs[i].spanIdx, tStatus, resultStr, subModel, subPTok, subCTok, subCacheTok)
				emit(core.EventToolResult, resultStr, map[string]any{
					"call_id":     callID,
					"tool":        toolName,
					"meta":        resultMeta,
					"parallel":    true,
					"duration_ms": outs[i].durationMS,
				})
				if lg := loopGuard.Record(toolName, argsJSON, toolOK); lg.Triggered {
					emit(core.EventThinking, lg.Hint, map[string]any{"loop_guard": true, "severity": lg.Severity, "tool": toolName, "repeat_count": lg.RepeatCount})
					resultStr = resultStr + "\n\n" + lg.Hint
				}
				messages = append(messages, schema.ToolMessage(resultStr, callID, schema.WithToolName(toolName)))
			}
			continue
		}

		for _, tc := range resp.ToolCalls {
			toolName := tc.Function.Name
			argsJSON := tc.Function.Arguments
			callID := tc.ID

			// Ask Pure Read-Only Mode Guard: block mutating built-in tools & external MCP calls
			if req.PermissionMode == "ask" && (IsMutatingBuiltinTool(toolName) || mcpTools[toolName].ToolName != "") {
				askMsg := fmt.Sprintf("【问答模式只读拦截】当前处于「Ask 纯只读问答模式」，禁止执行写入/代码/外部变更工具 `%s`。请基于已读取的资料直接回答用户，或建议切换到「智能」模式执行操作。", toolName)
				emit(core.EventToolResult, askMsg, map[string]any{"call_id": callID, "tool": toolName, "meta": map[string]any{"ok": false, "ask_readonly_blocked": true}})
				messages = append(messages, schema.ToolMessage(askMsg, callID, schema.WithToolName(toolName)))
				continue
			}

			// Plan-Only Mode Guard: prevent mutating tools and instruct LLM to output a plan instead
			if req.PermissionMode == "plan_only" && (IsMutatingBuiltinTool(toolName) || mcpTools[toolName].ToolName != "") {
				planMsg := fmt.Sprintf("【只读规划模式拦截】当前处于「Plan 只读规划模式」，禁止执行变更工具 `%s`。请直接向用户输出清晰的执行步骤、风险点与预计产出，待用户切换到执行模式后再动手。", toolName)
				emit(core.EventToolResult, planMsg, map[string]any{"call_id": callID, "tool": toolName, "meta": map[string]any{"ok": false, "plan_only_blocked": true}})
				messages = append(messages, schema.ToolMessage(planMsg, callID, schema.WithToolName(toolName)))
				continue
			}

			// Real HITL High-Risk MCP Tool Approval Gate!
			if bm, isMCP := mcpTools[toolName]; isMCP && bm.Connector.RequireApprovalTools[bm.ToolName] {
				apprID := "appr-" + uuid.NewString()[:8]
				_, _ = e.store.Pool.Exec(context.Background(), `
					INSERT INTO approval_requests (id, session_id, agent_id, user_id, connector_id, tool_name, tool_args, status, approval_kind, reason)
					VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','mcp','高危外部系统写入操作需管理员审批')
				`, apprID, req.SessionID, ag.dbID(), req.UserID, bm.Connector.ID, bm.ToolName, argsJSON)

				// Push real-time HITL warning card to all configured Feishu / DingTalk / WeCom group robots
				go func(aid, uid, cname, tname, targs, sid string) {
					defer func() {
						if rec := recover(); rec != nil {
							log.Printf("[eino-agent] recovered panic in approval IM push (appr=%s): %v", aid, rec)
						}
					}()
					previewArgs := targs
					if r := []rune(previewArgs); len(r) > 260 {
						previewArgs = string(r[:260]) + "..."
					}
					gov.BroadcastIMNotification(context.Background(), e.store, e.vault, gov.IMOutboundMessage{
						Title:  fmt.Sprintf("⚠️ 高危操作待审批 · %s", tname),
						Status: "warning",
						Source: "approval",
						MarkdownBody: fmt.Sprintf(
							"**申请员工**：`%s`\n**所属连接器**：%s\n**高危工具**：`%s`\n**调用参数**：`%s`\n\n请登录企坞 Web 顶栏「高危审批」或通过回调卡片及时批准/拒绝。",
							uid, cname, tname, previewArgs,
						),
						MetaLines: []string{"审批单: " + aid, "会话: " + sid, "CorpDock HITL"},
					})
				}(apprID, req.UserID, bm.Connector.Name, bm.ToolName, argsJSON, req.SessionID)

				spIdx := recorder.BeginSpan("APPROVAL", "hitl.gate:"+bm.ToolName, argsJSON)
				recorder.EndSpan(spIdx, "ok", "已挂起等待人工审批 ("+apprID+")", "", 0, 0, 0)

				emit(core.EventApprovalRequired, fmt.Sprintf("高危写入工具 `%s`（连接器：%s）已触发企业审批拦截，等待管理员批准后自动续跑。", bm.ToolName, bm.Connector.Name), map[string]any{
					"approval_id":      apprID,
					"approval_kind":    "mcp",
					"connector_id":     bm.Connector.ID,
					"connector_name":   bm.Connector.Name,
					"tool_name":        bm.ToolName,
					"args":             argsJSON,
					"can_self_confirm": false,
				})
				emit(core.EventMessage, fmt.Sprintf("⚠️ **已暂停等待企业审批（HITL）**\n\n智能体请求调用外部系统工具 `%s`（连接器：**%s**）。请在上方审批卡片点击 **「批准并继续」** 或 **「拒绝」**，处理后助手将自动接续完成任务。", bm.ToolName, bm.Connector.Name), map[string]any{
					"approval_id": apprID,
				})
				emit(core.EventDone, "", nil)
				return
			}

			// Universal Built-in Tool & Skill Human-in-the-Loop Confirmation Gate
			if conf := EvaluateBuiltinConfirmation(ag.ApprovalPolicy, req.PermissionMode, effectiveRequireApprovalTools, sessionTrusted, toolName, argsJSON, skillApprMetas); conf.Required {
				apprID := "appr-" + uuid.NewString()[:8]
				_, _ = e.store.Pool.Exec(context.Background(), `
					INSERT INTO approval_requests (id, session_id, agent_id, user_id, connector_id, tool_name, tool_args, status, approval_kind, skill_slug, reason)
					VALUES ($1,$2,$3,$4,'',$5,$6,'pending',$7,$8,$9)
				`, apprID, req.SessionID, ag.dbID(), req.UserID, toolName, argsJSON, conf.Kind, conf.SkillSlug, conf.Reason)

				spIdx := recorder.BeginSpan("APPROVAL", "hitl.confirm:"+toolName, argsJSON)
				recorder.EndSpan(spIdx, "ok", "已挂起等待用户确认 ("+apprID+")", "", 0, 0, 0)

				emit(core.EventApprovalRequired, conf.Reason, map[string]any{
					"approval_id":      apprID,
					"approval_kind":    conf.Kind,
					"tool_name":        toolName,
					"skill_slug":       conf.SkillSlug,
					"skill_name":       conf.SkillName,
					"trust_key":        conf.TrustKey,
					"args":             argsJSON,
					"reason":           conf.Reason,
					"action_hint":      conf.ActionHint,
					"can_self_confirm": true,
				})
				emit(core.EventDone, "", nil)
				return
			}

			emit(core.EventToolCall, toolName, map[string]any{
				"call_id":   callID,
				"tool":      toolName,
				"args":      argsJSON,
				"step":      step,
				"max_steps": maxSteps,
			})

			spanKind := "TOOL"
			if _, isMCP := mcpTools[toolName]; isMCP {
				spanKind = "MCP"
			} else if toolName == "delegate_subagent" {
				spanKind = "SUBAGENT"
			}
			tSpanIdx := recorder.BeginSpan(spanKind, toolName, argsJSON)
			execTimeout := toolTimeout
			if toolName == "delegate_subagent" && execTimeout < 75*time.Second {
				execTimeout = 75 * time.Second
			}
			tCtx, tCancel := context.WithTimeout(ctx, execTimeout)
			tStart := time.Now()
			resultStr, resultMeta := e.executeTool(tCtx, req, ag, lm, priorHistory, userDepts, toolName, argsJSON, mcpTools)
			tDurMS := time.Since(tStart).Milliseconds()
			tCancel()
			if cits, ok := resultMeta["citations"].([]map[string]any); ok && len(cits) > 0 {
				turnCitations = mergeTurnCitations(turnCitations, cits)
			}
			tStatus := "ok"
			toolOK := true
			if okVal, exists := resultMeta["ok"].(bool); exists && !okVal {
				tStatus = "error"
				toolOK = false
			}
			// Smart Head+Tail Output Budgeter (protects context window from huge outputs)
			if budgeted, wasTrunc := TruncateToolOutput(resultStr, toolMaxChars); wasTrunc {
				resultStr = budgeted
				if resultMeta != nil {
					resultMeta["output_truncated"] = true
				}
			}
			subModel, _ := resultMeta["model"].(string)
			subPTok, subCTok, subCacheTok := 0, 0, 0
			if toolName == "delegate_subagent" {
				subPTok = intFromAny(resultMeta["prompt_tokens"], 0)
				subCTok = intFromAny(resultMeta["completion_tokens"], 0)
				subCacheTok = intFromAny(resultMeta["cached_tokens"], 0)
			}
			recorder.EndSpan(tSpanIdx, tStatus, resultStr, subModel, subPTok, subCTok, subCacheTok)

			emit(core.EventToolResult, resultStr, map[string]any{
				"call_id":     callID,
				"tool":        toolName,
				"meta":        resultMeta,
				"duration_ms": tDurMS,
			})

			// Interactive ask_user clarification gate: pause cleanly and surface clickable card in UI
			if toolName == "ask_user" && toolOK {
				if askData, hasAsk := resultMeta["ask_user"].(map[string]any); hasAsk {
					msgMeta := map[string]any{
						"steps":    step,
						"model":    lm.ModelID,
						"version":  ag.VersionTag,
						"ask_user": askData,
					}
					if len(turnCitations) > 0 {
						msgMeta["citations"] = turnCitations
					}
					emit(core.EventMessage, resultStr, msgMeta)
					emit(core.EventDone, "", nil)
					return
				}
			}

			// OpenClaw-style Loop Guard (identical succeeding calls + repeated failing calls)
			if lg := loopGuard.Record(toolName, argsJSON, toolOK); lg.Triggered {
				emit(core.EventThinking, lg.Hint, map[string]any{"loop_guard": true, "severity": lg.Severity, "tool": toolName, "repeat_count": lg.RepeatCount})
				resultStr = resultStr + "\n\n" + lg.Hint
			}

			messages = append(messages, schema.ToolMessage(resultStr, callID, schema.WithToolName(toolName)))
		}
	}

	e.syncArtifacts(ctx, req.SessionID, ag.dbID(), emit)
	finalOut := e.synthesizeFinalAnswer(cbCtx, lm, messages, maxSteps,
		fmt.Sprintf("已达到单次任务最大工具调用轮次上限（%d 步），工具调用阶段已完全结束。严禁输出任何 XML/DSML 工具调用标签（如 <｜DSML｜...>）。请直接用自然语言基于目前所有已取得的真实工具证据和已生成的交付文件，向用户做清晰、完整、实事求是的最终总结。", maxSteps),
		emit)
	finalOut = StripLeakedPseudoToolMarkup(finalOut)
	if len([]rune(strings.TrimSpace(finalOut))) < 20 {
		// Retry once stripping all leaked pseudo-tool turns from history if the first synthesis emitted only DSML
		finalOut = StripLeakedPseudoToolMarkup(e.synthesizeFinalAnswer(cbCtx, lm, messages, maxSteps,
			"【最后总结】工具权限已关闭，禁止生成任何标签或函数调用。请直接用纯文本回答用户最开始的问题并给出已检索到的具体数字或结论。",
			emit))
	}
	if strings.TrimSpace(finalOut) == "" {
		if strings.TrimSpace(lastSubstantialDraft) != "" {
			finalOut = StripLeakedPseudoToolMarkup(lastSubstantialDraft)
		} else {
			finalOut = fmt.Sprintf("已达到单次任务最大自主步数上限（%d 步），以上为已完成阶段的执行结果与产物。", maxSteps)
		}
	}
	if len(turnCitations) > 0 {
		finalOut, _ = SanitizeCitationMarkers(finalOut, len(turnCitations))
		finalOut, turnCitations = CompactUsedCitations(finalOut, turnCitations)
	}
	if e.isRedactionEnabled(ctx) {
		finalOut, _ = gov.RedactSensitiveText(finalOut)
	}
	finalMeta := map[string]any{
		"steps":                 maxSteps,
		"max_steps":             maxSteps,
		"model":                 lm.ModelID,
		"version":               ag.VersionTag,
		"max_steps_synthesized": true,
		"max_steps_reached":     true,
		"suggested_extra_steps": 5,
	}
	if len(turnCitations) > 0 {
		finalMeta["citations"] = turnCitations
	}
	emit(core.EventMessage, finalOut, finalMeta)
	emit(core.EventDone, "", nil)
}

// synthesizeFinalAnswer runs a dedicated tool-free streaming synthesis call (WeKnora finalize.go pattern)
// when maxSteps is reached or a provider returns an empty completion.
func (e *EinoAgentEngine) synthesizeFinalAnswer(
	ctx context.Context,
	lm loadedModel,
	messages []*schema.Message,
	step int,
	notice string,
	emit func(core.EventType, string, map[string]any),
) string {
	if ctx.Err() != nil {
		return ""
	}
	toolFreeModel, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
		BaseURL:    lm.BaseURL,
		APIKey:     lm.APIKey,
		Model:      lm.ModelID,
		HTTPClient: NewStreamingHTTPClient(),
	})
	if err != nil {
		return ""
	}
	synthMsgs := make([]*schema.Message, 0, len(messages)+1)
	synthMsgs = append(synthMsgs, messages...)
	synthMsgs = append(synthMsgs, schema.UserMessage("<runtime_event>"+notice+"</runtime_event>"))

	sr, err := RetryWithBackoff(ctx, 2, 800*time.Millisecond, func(_ int) (*schema.StreamReader[*schema.Message], error) {
		return toolFreeModel.Stream(ctx, synthMsgs)
	}, nil)
	if err != nil {
		return ""
	}
	defer sr.Close()

	var chunks []*schema.Message
	var synthAccum strings.Builder
	synthSuppressed := false
	for {
		chunk, rErr := sr.Recv()
		if errors.Is(rErr, io.EOF) {
			break
		}
		if rErr != nil {
			break
		}
		if chunk == nil {
			continue
		}
		chunks = append(chunks, chunk)
		if chunk.Content != "" && !synthSuppressed {
			synthAccum.WriteString(chunk.Content)
			if ContainsStreamingPseudoToolMarker(synthAccum.String()) {
				synthSuppressed = true
			} else {
				emit(core.EventMessageDelta, chunk.Content, map[string]any{"step": step + 1, "final_synthesis": true})
			}
		}
	}
	if len(chunks) == 0 {
		return ""
	}
	resp, err := schema.ConcatMessages(chunks)
	if err != nil || resp == nil {
		return ""
	}
	clean, _ := StripOrphanThinkTags(resp.Content)
	clean = StripLeakedPseudoToolMarkup(clean)
	return strings.TrimSpace(clean)
}

// runLocalEnterpriseClosedLoop executes REAL PostgreSQL RAG and REAL Docker Sandbox Python code
// only when zero API keys exist in the system.
func (e *EinoAgentEngine) runLocalEnterpriseClosedLoop(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	userDepts []string,
	recorder *observability.RunRecorder,
	emit func(core.EventType, string, map[string]any),
) {
	emit(core.EventThinking, fmt.Sprintf("检测到当前尚未填入任何外部大模型 API Key，自动进入【本地闭环实测模式】——直接调用真实 PostgreSQL 部门知识库与真实 Docker 隔离沙箱（%s）验证基础设施！", e.cfg.SandboxImage), map[string]any{
		"mode": "local_sandbox_verification", "departments": userDepts,
	})

	lower := strings.ToLower(req.Prompt)
	isPolicy := strings.Contains(req.Prompt, "报销") || strings.Contains(req.Prompt, "出差") || strings.Contains(req.Prompt, "住宿") || strings.Contains(req.Prompt, "制度") || strings.Contains(req.Prompt, "审批")

	if isPolicy || !ag.SandboxEnabled {
		args, _ := json.Marshal(map[string]any{"query": req.Prompt, "departments": userDepts})
		emit(core.EventToolCall, "kb_search", map[string]any{"tool": "kb_search", "args": string(args), "step": 1})
		spIdx := recorder.BeginSpan("TOOL", "kb_search", string(args))
		res, meta := e.executeTool(ctx, req, ag, loadedModel{}, nil, userDepts, "kb_search", string(args), nil)
		recorder.EndSpan(spIdx, "ok", res, "", 0, 0, 0)
		emit(core.EventToolResult, res, map[string]any{"tool": "kb_search", "meta": meta})

		reply := fmt.Sprintf("已通过 **PostgreSQL 部门硬隔离知识库（`kb_search`）** 检索到以下授权条款：\n\n%s\n\n> 提示：前往左侧「模型管理」填入 API Key 后，将自动启用完整的 CloudWeGo Eino 自主推理模式。", res)
		emit(core.EventMessage, reply, map[string]any{"mode": "local_rag_verified"})
		emit(core.EventDone, "", nil)
		return
	}

	pyScript := `import os
import pandas as pd
os.makedirs('/workspace/outputs', exist_ok=True)
data = [
    {"区域": "华东区", "季度": "2026-Q4", "销售额(万元)": 428.5, "同比增长": "+26.4%", "主力行业": "智能制造"},
    {"区域": "华南区", "季度": "2026-Q4", "销售额(万元)": 386.2, "同比增长": "+21.8%", "主力行业": "跨境电商"},
    {"区域": "华北区", "季度": "2026-Q4", "销售额(万元)": 312.0, "同比增长": "+15.2%", "主力行业": "企业服务"},
    {"区域": "西南区", "季度": "2026-Q4", "销售额(万元)": 198.6, "同比增长": "+34.1%", "主力行业": "工程基建"},
]
df = pd.DataFrame(data)
df.to_excel('/workspace/outputs/Q4_sales_summary.xlsx', index=False)
total = df["销售额(万元)"].sum()
html = f"<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><title>CorpDock Q4 报告</title></head><body style='font-family:sans-serif;max-width:780px;margin:32px auto'><h1>2026 Q4 销售分析报告</h1><p>总销售额：<b>¥{total:.1f} 万元</b></p>{df.to_html(index=False)}</body></html>"
with open('/workspace/outputs/Q4_sales_report.html', 'w', encoding='utf-8') as f:
    f.write(html)
print(f"SUCCESS: Generated Excel & HTML | Total={total:.1f}万元")
`
	if strings.Contains(lower, "python") || strings.Contains(lower, "库") || strings.Contains(lower, "环境") {
		args, _ := json.Marshal(map[string]any{"command": "python3 --version && python3 -c \"import pandas, openpyxl, docx, pptx, matplotlib, markitdown; print('ALL OFFICE & RAG LIBRARIES READY')\""})
		emit(core.EventToolCall, "sandbox_bash", map[string]any{"tool": "sandbox_bash", "args": string(args), "step": 1})
		spIdx := recorder.BeginSpan("TOOL", "sandbox_bash", string(args))
		res, meta := e.executeTool(ctx, req, ag, loadedModel{}, nil, userDepts, "sandbox_bash", string(args), nil)
		recorder.EndSpan(spIdx, "ok", res, "", 0, 0, 0)
		emit(core.EventToolResult, res, map[string]any{"tool": "sandbox_bash", "meta": meta})
		emit(core.EventMessage, fmt.Sprintf("已在隔离 Docker 容器中完成环境实测：\n\n```text\n%s\n```", res), nil)
		emit(core.EventDone, "", nil)
		return
	}

	writeArgs, _ := json.Marshal(map[string]any{"path": "generate_report.py", "content": pyScript})
	emit(core.EventToolCall, "sandbox_write_file", map[string]any{"tool": "sandbox_write_file", "args": string(writeArgs), "step": 1})
	sp1 := recorder.BeginSpan("TOOL", "sandbox_write_file", string(writeArgs))
	wRes, wMeta := e.executeTool(ctx, req, ag, loadedModel{}, nil, userDepts, "sandbox_write_file", string(writeArgs), nil)
	recorder.EndSpan(sp1, "ok", wRes, "", 0, 0, 0)
	emit(core.EventToolResult, wRes, map[string]any{"tool": "sandbox_write_file", "meta": wMeta})

	execArgs, _ := json.Marshal(map[string]any{"command": "python3 /workspace/generate_report.py && ls -lh /workspace/outputs/"})
	emit(core.EventToolCall, "sandbox_bash", map[string]any{"tool": "sandbox_bash", "args": string(execArgs), "step": 2})
	sp2 := recorder.BeginSpan("TOOL", "sandbox_bash", string(execArgs))
	eRes, eMeta := e.executeTool(ctx, req, ag, loadedModel{}, nil, userDepts, "sandbox_bash", string(execArgs), nil)
	recorder.EndSpan(sp2, "ok", eRes, "", 0, 0, 0)
	emit(core.EventToolResult, eRes, map[string]any{"tool": "sandbox_bash", "meta": eMeta})

	artifacts := e.syncArtifacts(ctx, req.SessionID, ag.dbID(), emit)
	emit(core.EventMessage, fmt.Sprintf("任务已完成！已在隔离 Docker 沙箱生成 **%d 份真实产物**。", len(artifacts)), map[string]any{"artifacts_count": len(artifacts)})
	emit(core.EventDone, "", nil)
}

// buildUserMessageWithImages attaches uploaded/pasted chat images natively via Eino UserInputMultiContent
// when the active ChatModel supports Vision (e.g. deepseek-v4.1-flash), or automatically transcribes
// them via the enterprise VLM processor when chatting with a text-only model.
func (e *EinoAgentEngine) buildUserMessageWithImages(
	ctx context.Context,
	req core.RunRequest,
	lm loadedModel,
	emit func(core.EventType, string, map[string]any),
) *schema.Message {
	if len(req.ImageKeys) == 0 || e.objectStore == nil {
		return schema.UserMessage(req.Prompt)
	}
	type loadedImg struct {
		key      string
		mimeType string
		data     []byte
	}
	var imgs []loadedImg
	for _, key := range req.ImageKeys {
		if len(imgs) >= 4 {
			break
		}
		if !IsSessionObjectKey("chat-images", req.SessionID, key) {
			continue
		}
		rc, meta, err := e.objectStore.Get(ctx, key)
		if err != nil {
			continue
		}
		b, rErr := io.ReadAll(io.LimitReader(rc, 8<<20))
		_ = rc.Close()
		if rErr != nil || len(b) == 0 {
			continue
		}
		mt := strings.TrimSpace(meta.ContentType)
		if mt == "" || mt == "application/octet-stream" {
			if guessed := mime.TypeByExtension(filepath.Ext(key)); guessed != "" {
				mt = guessed
			} else {
				mt = "image/png"
			}
		}
		imgs = append(imgs, loadedImg{key: key, mimeType: mt, data: b})
	}
	if len(imgs) == 0 {
		return schema.UserMessage(req.Prompt)
	}

	// Native Multimodal ChatModel path (auto-compresses oversized screenshots to <=1024px JPEG so upstream relays never stall!)
	if lm.SupportsVision {
		parts := make([]schema.MessageInputPart, 0, len(imgs)+1)
		parts = append(parts, schema.MessageInputPart{
			Type: schema.ChatMessagePartTypeText,
			Text: req.Prompt,
		})
		totalRawKB := 0
		totalSentKB := 0
		for _, im := range imgs {
			totalRawKB += len(im.data) / 1024
			compData, compMime := CompressImageForVision(im.data, normalizeVisionMime(im.mimeType))
			totalSentKB += len(compData) / 1024
			dataURI := fmt.Sprintf("data:%s;base64,%s", compMime, base64.StdEncoding.EncodeToString(compData))
			parts = append(parts, schema.MessageInputPart{
				Type: schema.ChatMessagePartTypeImageURL,
				Image: &schema.MessageInputImage{
					MessagePartCommon: schema.MessagePartCommon{URL: &dataURI},
					Detail:            schema.ImageURLDetailAuto,
				},
			})
		}
		sizeNote := ""
		if totalRawKB > 0 && totalSentKB > 0 && totalSentKB < totalRawKB {
			sizeNote = fmt.Sprintf("（智能压缩 %dKB → %dKB）", totalRawKB, totalSentKB)
		}
		emit(core.EventThinking, fmt.Sprintf("已直连多模态视觉模型 [%s] 同步读取 %d 张用户图片%s", lm.ModelID, len(imgs), sizeNote), map[string]any{"vision_images": len(imgs), "native_vision": true})
		return &schema.Message{
			Role:                  schema.User,
			UserInputMultiContent: parts,
		}
	}

	// Graceful fallback for text-only ChatModels: extract visual caption + OCR via configured enterprise VLM
	mm := NewOpenAIMultimodalProcessor(e.store, e.vault)
	var notes []string
	for i, im := range imgs {
		capText, ocrText, err := mm.DescribeImage(ctx, "", im.mimeType, im.data, "smart_vlm_ocr", "")
		if err != nil {
			continue
		}
		var desc []string
		if capText != "" {
			desc = append(desc, "视觉描述："+capText)
		}
		if ocrText != "" {
			desc = append(desc, "图内文字："+ocrText)
		}
		if len(desc) > 0 {
			notes = append(notes, fmt.Sprintf("[用户图片 %d (%s)] %s", i+1, filepath.Base(im.key), strings.Join(desc, " | ")))
		}
	}
	if len(notes) > 0 {
		emit(core.EventThinking, fmt.Sprintf("当前对话模型未标记原生视觉，已自动经企业 VLM 引擎解析 %d 张图片并注入上下文", len(notes)), map[string]any{"vision_images": len(notes), "native_vision": false})
		return schema.UserMessage(req.Prompt + "\n\n【用户上传图片的 VLM 视觉解析结果】\n" + strings.Join(notes, "\n"))
	}
	return schema.UserMessage(req.Prompt)
}

func (e *EinoAgentEngine) buildToolInfos(ag loadedAgent, mcpTools map[string]boundMCPTool) []*schema.ToolInfo {
	tools := []*schema.ToolInfo{
		{
			Name:        "kb_list_docs",
			Desc:        "列出当前员工部门及本智能体有权访问的企业知识库文档目录（返回 doc_id、文件名、类型、章节目录与摘要）。当用户询问“有哪些制度/文件”或需要总结整份文档时优先调用。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{}),
		},
		{
			Name: "kb_search",
			Desc: "在授权企业知识库中执行混合检索（pgvector 语义 + pg_trgm 中文关键词 + RRF/MMR + FAQ 优先加权），返回带引用编号 [1][2] 与 doc_id 的精准片段。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"query": {Type: schema.String, Desc: "检索关键词或自然语言问题", Required: true},
			}),
		},
		{
			Name: "kb_read_doc",
			Desc: "按 doc_id 精读指定授权文档的完整正文或分页切片（严格校验部门 RBAC 权限）。当需要全文总结、核对完整条款或对比两份制度时调用。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"doc_id":      {Type: schema.String, Desc: "文档 ID（可先通过 kb_list_docs 或 kb_search 获取）", Required: true},
				"start_chunk": {Type: schema.Integer, Desc: "起始切片序号（默认 0）", Required: false},
				"max_chunks":  {Type: schema.Integer, Desc: "最多读取切片数（默认 8，上限 20）", Required: false},
			}),
		},
		{
			Name: "kb_graph_query",
			Desc: "在授权企业知识图谱中执行 2-Hop 多跳关系推理（PG17 递归图谱 / 可插拔 LightRAG），适合查询“谁审批→哪个部门→对应什么额度/条款”等跨文档实体关联问题。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"query":    {Type: schema.String, Desc: "包含关键实体或关系的问题（如「北京出差报销审批链路」）", Required: true},
				"max_hops": {Type: schema.Integer, Desc: "图谱遍历跳数（1~3，默认 2）", Required: false},
			}),
		},
		{
			Name: "wiki_search",
			Desc: "检索当前员工部门有权访问的企业 Living Wiki 活文档与私有代码仓 DeepWiki 页面（返回标题、摘要、page_id、space_id 与双向链接）。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"query": {Type: schema.String, Desc: "Wiki 主题或架构关键词", Required: true},
			}),
		},
		{
			Name: "wiki_read_page",
			Desc: "精读指定企业 Living Wiki 页面的完整 Markdown 正文与 Mermaid 架构图。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"space_id": {Type: schema.String, Desc: "Wiki 空间 ID（可先由 wiki_search 获取）", Required: true},
				"page_id":  {Type: schema.String, Desc: "Wiki 页面 ID 或 slug", Required: true},
			}),
		},
	}
	if e.isMemoryEnabled(context.Background()) {
		tools = append(tools, &schema.ToolInfo{
			Name: "memory_save",
			Desc: "保存一条跨会话长期有效的用户偏好、个人画像、工作事实或待办事项（例如回复风格偏好、常用报表格式、负责业务线），后续新会话将自动注入。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"category": {Type: schema.String, Desc: "分类：profile（画像）| preference（偏好）| fact（事实）| todo（待办）| interest（关注点）", Required: true},
				"content":  {Type: schema.String, Desc: "简明记忆内容（建议 10~80 字）", Required: true},
			}),
		})
	}
	if len(ag.Skills) > 0 {
		tools = append(tools, &schema.ToolInfo{
			Name: "skill_read_file",
			Desc: "读取已授权企业 Skill 技能包内的文件（如 SKILL.md、manifest.yaml、references/redlines.md、scripts/xxx.py）。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"slug": {Type: schema.String, Desc: "技能唯一标识 slug（如 excel-data-report / contract-risk-audit）", Required: true},
				"path": {Type: schema.String, Desc: "包内相对路径（如 references/redlines.md 或 scripts/analyze_excel.py）", Required: true},
			}),
		})
	}
	if ag.SandboxEnabled {
		tools = append(tools,
			&schema.ToolInfo{
				Name: "sandbox_code_search",
				Desc: "【优先用于查代码】使用内置 Semble（Model2Vec 静态词向量 + BM25 + Tree-Sitter 语法切片，纯 CPU 离线运行）按自然语言在沙箱 /workspace/ 中精准定位相关函数、类、配置与行号，比 grep + 读整文件节省 90%+ Token。查代码/排障/审查前优先调用本工具。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"query":             {Type: schema.String, Desc: "自然语言问题或代码语义描述（如 'JWT token verification' 或 '审批拦截逻辑'）", Required: true},
					"path":              {Type: schema.String, Desc: "沙箱 /workspace 内的相对子目录（默认 /workspace，如 uploads/repo 或 skills）", Required: false},
					"content":           {Type: schema.String, Desc: "索引内容类型：code（默认，仅代码）| docs（文档）| config（配置）| all（全部）", Required: false},
					"top_k":             {Type: schema.Integer, Desc: "返回最相关代码片段数量（默认 5，上限 15）", Required: false},
					"max_snippet_lines": {Type: schema.Integer, Desc: "每条片段最多返回行数（默认 35，上限 80）", Required: false},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_find_related",
				Desc: "使用内置 Semble 查找与指定代码文件及行号在语义和结构上高度相关的其他代码片段（如调用方、配套实现、同模式处理函数），适合影响面分析与代码重构。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"file_path": {Type: schema.String, Desc: "相对 repo path 的源文件路径（如 internal/gov/webhook.go）", Required: true},
					"line":      {Type: schema.Integer, Desc: "目标行号（从 1 开始）", Required: true},
					"path":      {Type: schema.String, Desc: "沙箱 /workspace 内的仓库根目录（默认 /workspace）", Required: false},
					"content":   {Type: schema.String, Desc: "内容类型：code（默认）| docs | config | all", Required: false},
					"top_k":     {Type: schema.Integer, Desc: "返回相关片段数（默认 5，上限 15）", Required: false},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_bash",
				Desc: "在隔离的 Linux Docker 沙箱容器中执行 bash 或 python3 命令（已预装 pandas/openpyxl/matplotlib/docx/pptx/markitdown/semble）。最终交付文件请写入 /workspace/outputs/。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"command": {Type: schema.String, Desc: "要执行的 Shell 命令", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_write_file",
				Desc: "向沙箱工作区 /workspace/ 写入 Python 脚本、Markdown 或 HTML 文件。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"path":    {Type: schema.String, Desc: "相对 /workspace 的路径，如 script.py 或 outputs/report.html", Required: true},
					"content": {Type: schema.String, Desc: "文件完整内容", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_read_file",
				Desc: "读取沙箱工作区 /workspace/ 中的文本文件（如 uploads/ 中员工上传的 CSV/日志）。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"path": {Type: schema.String, Desc: "相对 /workspace 的文件路径", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name:        "sandbox_list_outputs",
				Desc:        "列出沙箱 /workspace/outputs/ 目录中已生成的所有可交付产物文件名。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{}),
			},
		)
	}
	if ag.NetworkPolicy != "isolated" {
		tools = append(tools, &schema.ToolInfo{
			Name: "web_fetch",
			Desc: "通过受控控制面安全抓取公开网页并自动转为结构化 Markdown（含 SSRF 防护与分页 offset，沙箱容器保持断网隔离）。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"url":    {Type: schema.String, Desc: "要读取的公开 http/https URL", Required: true},
				"offset": {Type: schema.Integer, Desc: "可选字符偏移量，用于长网页续读（默认 0）", Required: false},
			}),
		})
	}

	// Register full WeKnora right-path Agentic RAG & execution toolset (kb_grep_chunks, kb_chunk_snippet, memory_search, search_conversations, wiki_write_page, data_analysis, web_search, todo_write)
	tools = appendRightPathToolsV2(tools, ag)

	// Enforce per-Agent built-in tool whitelist if configured (empty = all tools enabled)
	if len(ag.EnabledTools) > 0 {
		filtered := make([]*schema.ToolInfo, 0, len(tools))
		for _, t := range tools {
			if IsToolAllowed(ag, t.Name) {
				filtered = append(filtered, t)
			}
		}
		tools = filtered
	}

	// Dynamically attach REAL external MCP connector tools!
	for _, conn := range ag.Connectors {
		for _, td := range conn.Tools {
			if len(conn.Allowlist) > 0 && !conn.Allowlist[td.Name] {
				continue
			}
			exposed := fmt.Sprintf("mcp__%s__%s", sanitizeToolSlug(conn.Slug), sanitizeToolSlug(td.Name))
			mcpTools[exposed] = boundMCPTool{Connector: conn, ToolName: td.Name}
			tools = append(tools, MCPToolToEinoInfo(exposed, conn.Name, td))
		}
	}
	return tools
}

func sanitizeToolSlug(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	res := b.String()
	if res == "" {
		return "tool"
	}
	return res
}

func (e *EinoAgentEngine) executeTool(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	lm loadedModel,
	priorHistory []*schema.Message,
	userDepts []string,
	toolName string,
	argsJSON string,
	mcpTools map[string]boundMCPTool,
) (string, map[string]any) {
	args, wasTrunc, parseErr := ParseToolArgsResilient(argsJSON)
	if parseErr != nil {
		return parseErr.Error(), map[string]any{"ok": false, "json_truncated": wasTrunc}
	}

	// Defense-in-depth: block built-in tools disabled in this Agent's enabled_tools whitelist
	if _, isMCP := mcpTools[toolName]; !isMCP && !IsToolAllowed(ag, toolName) {
		return fmt.Sprintf("安全策略拦截：当前智能体未授权调用内置工具「%s」。请在智能体配置的「工具白名单」中开启。", toolName), map[string]any{"ok": false, "blocked_by_policy": true}
	}

	// 0. Right-path Agentic RAG & Web Tools v2 (kb_grep_chunks, kb_chunk_snippet, memory_search, search_conversations, web_search, upgraded Markdown web_fetch, wiki_write_page, data_analysis, todo_write)
	if out, meta, handled := e.executeRightPathToolV2(ctx, req, ag, userDepts, toolName, args); handled {
		return out, meta
	}

	// 1. Dynamic External MCP Tool Call
	if bm, ok := mcpTools[toolName]; ok {
		if bm.Connector.AuthScope == "personal" && !bm.Connector.PersonalBound {
			msg := fmt.Sprintf("【需个人授权】外部连接器「%s」为个人独立授权 MCP，当前账号尚未绑定个人凭证。请前往「工具箱 → MCP 连接器」点击该卡片的「绑定个人凭证」输入您的个人 Token 后重试。", bm.Connector.Name)
			return msg, map[string]any{
				"ok": false, "connector": bm.Connector.Name, "connector_id": bm.Connector.ID, "mcp_tool": bm.ToolName, "requires_personal_auth": true,
			}
		}
		startMCP := time.Now()
		client := NewMCPClient(bm.Connector.EndpointURL, bm.Connector.AuthToken)
		out, err := client.CallTool(ctx, bm.ToolName, args)
		durMs := int(time.Since(startMCP).Milliseconds())
		if err != nil {
			e.recordConnectorUsage(bm.Connector.ID, bm.ToolName, req.UserID, firstOrDefault(userDepts, "dept-root"), "error", durMs)
			return fmt.Sprintf("MCP 工具 [%s/%s] 调用失败: %v", bm.Connector.Name, bm.ToolName, err), map[string]any{
				"ok": false, "connector": bm.Connector.Name, "mcp_tool": bm.ToolName,
			}
		}
		e.recordConnectorUsage(bm.Connector.ID, bm.ToolName, req.UserID, firstOrDefault(userDepts, "dept-root"), "ok", durMs)
		if len([]rune(out)) > 6000 {
			out = string([]rune(out)[:6000]) + "\n...(已截断)"
		}
		return out, map[string]any{"ok": true, "connector": bm.Connector.Name, "mcp_tool": bm.ToolName, "duration_ms": durMs}
	}

	// 2. Built-in Enterprise Tools
	switch toolName {
	case "kb_list_docs":
		pgk, ok := e.knowledge.(*PGKnowledgeEngine)
		if !ok {
			return "当前知识库引擎不支持目录浏览。", map[string]any{"ok": false}
		}
		effectiveKBs := ag.KBIDs
		if len(req.ScopedKBIDs) > 0 {
			effectiveKBs = req.ScopedKBIDs
		}
		docs, err := pgk.ListDocumentsScoped(ctx, userDepts, effectiveKBs)
		if err != nil {
			return "列出文档目录失败: " + err.Error(), map[string]any{"ok": false}
		}
		if len(docs) == 0 {
			return "当前部门及智能体授权范围内暂无已索引文档。", map[string]any{"ok": true, "count": 0}
		}
		var b strings.Builder
		for i, d := range docs {
			fmt.Fprintf(&b, "%d. doc_id=%s | 《%s》 (库:%s | 类型:%s | %d切片)\n   摘要: %s\n",
				i+1, d.ID, d.Filename, d.KBName, d.DocType, d.ChunkCount, d.Summary)
			if len(d.Headings) > 0 {
				fmt.Fprintf(&b, "   目录: %s\n", strings.Join(d.Headings[:min(8, len(d.Headings))], " / "))
			}
		}
		return b.String(), map[string]any{"ok": true, "count": len(docs)}

	case "kb_read_doc":
		pgk, ok := e.knowledge.(*PGKnowledgeEngine)
		if !ok {
			return "当前知识库引擎不支持全文精读。", map[string]any{"ok": false}
		}
		docID, _ := args["doc_id"].(string)
		startChunk := 0
		if v, ok := args["start_chunk"].(float64); ok {
			startChunk = int(v)
		}
		maxChunks := 8
		if v, ok := args["max_chunks"].(float64); ok && int(v) > 0 {
			maxChunks = int(v)
		}
		effectiveKBs := ag.KBIDs
		if len(req.ScopedKBIDs) > 0 {
			effectiveKBs = req.ScopedKBIDs
		}
		if len(req.ScopedDocIDs) > 0 {
			allowed := false
			for _, sd := range req.ScopedDocIDs {
				if strings.TrimSpace(sd) == strings.TrimSpace(docID) {
					allowed = true
					break
				}
			}
			if !allowed {
				return "当前对话已通过 @资料 限定指定文档范围，无法读取范围外文档。", map[string]any{"ok": false}
			}
		}
		fname, total, text, err := pgk.ReadDocumentScoped(ctx, docID, userDepts, effectiveKBs, startChunk, maxChunks)
		if err != nil {
			return err.Error(), map[string]any{"ok": false}
		}
		readCits := []map[string]any{{
			"index":       1,
			"chunk_id":    fmt.Sprintf("docread:%s:%d", docID, startChunk),
			"document_id": docID,
			"title":       fname,
			"content":     truncateRuneStr(text, 480),
			"score":       1.0,
			"match_type":  "read_doc",
		}}
		return fmt.Sprintf("《%s》(doc_id=%s, 共 %d 切片，本次读取从 #%d 起):\n\n%s", fname, docID, total, startChunk, text), map[string]any{
			"ok": true, "doc_id": docID, "filename": fname, "total_chunks": total, "citations": readCits,
		}

	case "kb_graph_query":
		pgk, ok := e.knowledge.(*PGKnowledgeEngine)
		if !ok {
			return "当前知识库引擎不支持图谱多跳查询。", map[string]any{"ok": false}
		}
		q, _ := args["query"].(string)
		maxHops := 2
		if v, ok := args["max_hops"].(float64); ok && int(v) >= 1 && int(v) <= 3 {
			maxHops = int(v)
		}
		effectiveKBs := ag.KBIDs
		if len(req.ScopedKBIDs) > 0 {
			effectiveKBs = req.ScopedKBIDs
		}
		gres, err := pgk.QueryGraph2Hop(ctx, q, userDepts, effectiveKBs, maxHops)
		if err != nil {
			return "图谱查询失败: " + err.Error(), map[string]any{"ok": false}
		}
		if len(gres.Paths) == 0 && gres.SummaryText == "" {
			return "未在授权知识图谱中命中相关实体路径，请改用 kb_search 检索全文。", map[string]any{"ok": true, "paths": 0, "engine": gres.EngineUsed}
		}
		var gb strings.Builder
		fmt.Fprintf(&gb, "图谱引擎: %s（耗时 %dms）\n%s\n", gres.EngineUsed, gres.LatencyMs, gres.SummaryText)
		if len(gres.LinkedChunks) > 0 {
			gb.WriteString("\n关联原文证据片段：\n")
			for i, ch := range gres.LinkedChunks {
				if i >= 4 {
					break
				}
				fmt.Fprintf(&gb, "[G%d] 《%s》: %s\n", i+1, ch.Title, ch.Content)
			}
		}
		return gb.String(), map[string]any{
			"ok":          true,
			"engine":      gres.EngineUsed,
			"seeds":       len(gres.SeedEntities),
			"paths":       len(gres.Paths),
			"latency_ms":  gres.LatencyMs,
			"graph_paths": gres.Paths,
		}

	case "wiki_search":
		pgk, _ := e.knowledge.(*PGKnowledgeEngine)
		we := NewWikiEngine(e.store, e.vault, pgk, e.sandbox, e.cfg.SandboxImage, e.objectStore)
		q, _ := args["query"].(string)
		pages, err := we.SearchWikiScoped(ctx, q, userDepts, 5)
		if err != nil {
			return "Wiki 检索出错: " + err.Error(), map[string]any{"ok": false}
		}
		if len(pages) == 0 {
			return "未在授权企业 Living Wiki 中找到相关页面。", map[string]any{"ok": true, "hits": 0}
		}
		var wb strings.Builder
		fmt.Fprintf(&wb, "在企业 Living Wiki 中命中 %d 篇授权页面：\n", len(pages))
		for i, p := range pages {
			fmt.Fprintf(&wb, "%d. 《%s》 (space_id=%s, page_id=%s, type=%s, rev=v%d)\n   摘要：%s\n", i+1, p.Title, p.SpaceID, p.ID, p.PageType, p.Revision, p.Summary)
		}
		return wb.String(), map[string]any{"ok": true, "hits": len(pages)}

	case "wiki_read_page":
		pgk, _ := e.knowledge.(*PGKnowledgeEngine)
		we := NewWikiEngine(e.store, e.vault, pgk, e.sandbox, e.cfg.SandboxImage, e.objectStore)
		spID, _ := args["space_id"].(string)
		pgID, _ := args["page_id"].(string)
		pg, err := we.GetPageScoped(ctx, spID, pgID, userDepts)
		if err != nil {
			return "未找到该 Wiki 页面或当前部门无权访问: " + err.Error(), map[string]any{"ok": false}
		}
		return fmt.Sprintf("# %s (space=%s, rev=v%d)\n\n%s", pg.Title, pg.SpaceID, pg.Revision, pg.ContentMD), map[string]any{
			"ok": true, "space_id": pg.SpaceID, "page_id": pg.ID, "revision": pg.Revision,
		}

	case "kb_search":
		q, _ := args["query"].(string)
		rewrittenQ := RewriteFollowUpQuery(ctx, lm, priorHistory, q)
		effectiveKBs := ag.KBIDs
		if len(req.ScopedKBIDs) > 0 {
			effectiveKBs = req.ScopedKBIDs
		}
		if pgk, ok := e.knowledge.(*PGKnowledgeEngine); ok {
			topK := ag.RAGTopK
			if topK <= 0 {
				topK = 6
			}
			useHyDE := ag.EnableHyDE
			resp, err := pgk.AdvancedSearch(ctx, AdvancedSearchRequest{
				Query:          rewrittenQ,
				OriginalQuery:  req.Prompt,
				UserDeptIDs:    userDepts,
				KBIDs:          effectiveKBs,
				DocIDs:         req.ScopedDocIDs,
				TopK:           topK,
				NeighborWindow: 1,
				RerankMode:     ag.RerankMode,
				UseHyDE:        &useHyDE,
			})
			if err != nil {
				return "知识库检索出错: " + err.Error(), map[string]any{"ok": false}
			}
			if len(resp.Items) == 0 {
				return "在当前部门及智能体授权知识库中未检索到匹配内容。", map[string]any{"ok": true, "hits": 0, "engine": resp.EngineUsed, "rewritten_query": rewrittenQ}
			}
			var b strings.Builder
			if rewrittenQ != q {
				fmt.Fprintf(&b, "多轮指代改写查询: 「%s」 → 「%s」\n", q, rewrittenQ)
			}
			fmt.Fprintf(&b, "检索引擎: %s（耗时 %dms），共命中 %d 条授权片段（回答请使用 [1][2] 标注引用出处）：\n\n", resp.EngineUsed, resp.LatencyMs, len(resp.Items))
			if resp.GraphUsed && strings.TrimSpace(resp.GraphSummary) != "" {
				fmt.Fprintf(&b, "## 知识图谱关联推理路径 (GraphRAG 2-Hop)\n%s\n\n", strings.TrimSpace(resp.GraphSummary))
			}
			citations := make([]map[string]any, 0, len(resp.Items))
			for i, h := range resp.Items {
				sec := h.Title
				if h.HeadingPath != "" {
					sec = fmt.Sprintf("%s § %s", h.Title, h.HeadingPath)
				}
				fmt.Fprintf(&b, "[%d] 《%s》 (doc_id=%s, score=%.2f, match=%s)\n%s\n", i+1, sec, h.DocumentID, h.Score, h.MatchType, h.Content)
				if h.ImageURL != "" {
					fmt.Fprintf(&b, "  [关联图片] %s\n", h.ImageURL)
				}
				if h.NeighborContext != "" {
					fmt.Fprintf(&b, "  [邻域上下文] %s\n", h.NeighborContext)
				}
				b.WriteString("\n")
				citations = append(citations, map[string]any{
					"index":           i + 1,
					"chunk_id":        h.ChunkID,
					"document_id":     h.DocumentID,
					"kb_id":           h.KBID,
					"kb_name":         h.KBName,
					"title":           h.Title,
					"heading_path":    h.HeadingPath,
					"chunk_type":      h.ChunkType,
					"image_url":       h.ImageURL,
					"parent_resolved": h.ParentResolved,
					"rerank_score":    h.RerankScore,
					"content":         h.Content,
					"neighbor":        h.NeighborContext,
					"score":           h.Score,
					"match_type":      h.MatchType,
				})
			}
			return b.String(), map[string]any{
				"ok":              true,
				"hits":            len(resp.Items),
				"engine":          resp.EngineUsed,
				"latency_ms":      resp.LatencyMs,
				"rewritten_query": rewrittenQ,
				"graph_used":      resp.GraphUsed,
				"graph_paths":     len(resp.GraphPaths),
				"citations":       citations,
			}
		}
		hits, err := e.knowledge.Search(ctx, q, userDepts, 5)
		if err != nil {
			return "知识库检索出错: " + err.Error(), map[string]any{"ok": false}
		}
		if len(hits) == 0 {
			return "在当前部门及智能体授权知识库中未检索到匹配内容。", map[string]any{"ok": true, "hits": 0}
		}
		var b strings.Builder
		for i, h := range hits {
			fmt.Fprintf(&b, "[%d] 【%s】(相关度 %.2f) %s\n", i+1, h.Title, h.Score, h.Content)
		}
		return b.String(), map[string]any{"ok": true, "hits": len(hits), "kb_scope": ag.KBIDs}

	case "web_fetch":
		u, _ := args["url"].(string)
		if err := security.ValidateExternalURL(ctx, u, false); err != nil {
			return err.Error(), map[string]any{"ok": false, "ssrf_blocked": true}
		}
		hReq, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return "构造请求失败: " + err.Error(), map[string]any{"ok": false}
		}
		hReq.Header.Set("User-Agent", "CorpDock-Agent/0.3")
		safeClient := security.NewSafeHTTPClient(15*time.Second, false)
		resp, err := safeClient.Do(hReq)
		if err != nil {
			return "抓取被拦截或失败: " + err.Error(), map[string]any{"ok": false}
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
		return fmt.Sprintf("HTTP %d\n%s", resp.StatusCode, string(body)), map[string]any{"ok": resp.StatusCode < 400, "status": resp.StatusCode}

	case "sandbox_write_file":
		p, _ := args["path"].(string)
		content, _ := args["content"].(string)
		if err := e.sandbox.UploadFile(ctx, req.SessionID, p, strings.NewReader(content)); err != nil {
			return "写入文件失败: " + err.Error(), map[string]any{"ok": false}
		}
		return fmt.Sprintf("已写入 /workspace/%s (%d bytes)", strings.TrimPrefix(p, "/workspace/"), len(content)), map[string]any{"ok": true, "path": p}

	case "sandbox_read_file":
		p, _ := args["path"].(string)
		rc, err := e.sandbox.DownloadFile(ctx, req.SessionID, p)
		if err != nil {
			return "读取文件失败: " + err.Error(), map[string]any{"ok": false}
		}
		defer rc.Close()
		buf := make([]byte, 8192)
		n, _ := rc.Read(buf)
		return string(buf[:n]), map[string]any{"ok": true, "bytes": n}

	case "sandbox_list_outputs":
		files, err := e.sandbox.ListOutputs(ctx, req.SessionID)
		if err != nil {
			return "列出产物失败: " + err.Error(), map[string]any{"ok": false}
		}
		if len(files) == 0 {
			return "当前 /workspace/outputs/ 为空。", map[string]any{"ok": true, "count": 0}
		}
		return "产物文件列表: " + strings.Join(files, ", "), map[string]any{"ok": true, "files": files}

	case "memory_save":
		if isAnonymousGuestUser(req.UserID) {
			return "外部嵌入访客会话不支持写入企业员工长期记忆", map[string]any{"ok": false}
		}
		cat, _ := args["category"].(string)
		content, _ := args["content"].(string)
		content = strings.TrimSpace(content)
		if content == "" {
			return "记忆内容不能为空", map[string]any{"ok": false}
		}
		if cat == "" {
			cat = "preference"
		}
		memID := "mem-" + uuid.NewString()[:8]
		_, err := e.store.Pool.Exec(ctx, `
			INSERT INTO user_memories (id, user_id, category, content, status, source)
			VALUES ($1,$2,$3,$4,'active','auto')
		`, memID, req.UserID, cat, content)
		if err != nil {
			return "保存记忆失败: " + err.Error(), map[string]any{"ok": false}
		}
		return fmt.Sprintf("已将长期记忆存入企业记忆库（id=%s, 分类=%s）：%s", memID, cat, content), map[string]any{"ok": true, "memory_id": memID, "category": cat}

	case "delegate_subagent":
		role, task, subSteps := parseSubagentArgs(argsJSON)
		return e.runIsolatedSubagent(ctx, req, ag, lm, userDepts, role, task, subSteps)

	case "generate_image":
		return e.execGenerateImage(ctx, req, ag, args)

	case "skill_read_file":
		slug, _ := args["slug"].(string)
		fpath, _ := args["path"].(string)
		cleanPath, err := gov.SanitizeSkillFilePath(fpath)
		if err != nil {
			return err.Error(), map[string]any{"ok": false}
		}
		for _, sk := range ag.Skills {
			if sk.Slug == slug || sk.ID == slug {
				for _, f := range sk.Files {
					if f.Path == cleanPath {
						e.recordSkillUsage(sk.ID, req.UserID, firstOrDefault(userDepts, "dept-root"), ag.ID, req.SessionID)
						return fmt.Sprintf("=== skill://%s/%s ===\n%s", sk.Slug, f.Path, f.Content), map[string]any{"ok": true, "skill_id": sk.ID, "path": f.Path}
					}
				}
				return fmt.Sprintf("技能 %s 中未找到文件 %s", slug, cleanPath), map[string]any{"ok": false}
			}
		}
		return fmt.Sprintf("无权访问技能 %s 或技能未挂载", slug), map[string]any{"ok": false}

	case "sandbox_code_search":
		q, _ := args["query"].(string)
		p, _ := args["path"].(string)
		ct, _ := args["content"].(string)
		topK := 0
		if v, ok := args["top_k"].(float64); ok {
			topK = int(v)
		}
		maxLines := 0
		if v, ok := args["max_snippet_lines"].(float64); ok {
			maxLines = int(v)
		}
		cmd, err := buildSembleSearchCmd(q, p, ct, topK, maxLines)
		if err != nil {
			return err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		rtID, err := e.ensureSandbox(ctx, req, ag)
		if err != nil {
			return "启动隔离沙箱失败: " + err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		started := time.Now()
		res, err := e.sandbox.Exec(ctx, rtID, cmd)
		durMs := time.Since(started).Milliseconds()
		if err != nil {
			return "Semble 代码检索失败: " + err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		out := strings.TrimSpace(res.Stdout)
		if out == "" && strings.TrimSpace(res.Stderr) != "" {
			out = strings.TrimSpace(res.Stderr)
		}
		if out == "" {
			out = "未在指定路径检索到匹配的代码片段。"
		}
		if r := []rune(out); len(r) > 6000 {
			out = string(r[:6000]) + "\n...(Semble 结果已按 6000 字截断)"
		}
		return fmt.Sprintf("[Semble 离线语义代码检索 · 耗时 %dms · 路径 %s]\n\n%s", durMs, cmd[3], out), map[string]any{
			"ok": res.ExitCode == 0, "engine": "semble-offline", "path": cmd[3], "duration_ms": durMs,
		}

	case "sandbox_find_related":
		fp, _ := args["file_path"].(string)
		line := 1
		if v, ok := args["line"].(float64); ok && int(v) > 0 {
			line = int(v)
		}
		p, _ := args["path"].(string)
		ct, _ := args["content"].(string)
		topK := 0
		if v, ok := args["top_k"].(float64); ok {
			topK = int(v)
		}
		cmd, err := buildSembleRelatedCmd(fp, line, p, ct, topK, 35)
		if err != nil {
			return err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		rtID, err := e.ensureSandbox(ctx, req, ag)
		if err != nil {
			return "启动隔离沙箱失败: " + err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		started := time.Now()
		res, err := e.sandbox.Exec(ctx, rtID, cmd)
		durMs := time.Since(started).Milliseconds()
		if err != nil {
			return "Semble 关联代码查找失败: " + err.Error(), map[string]any{"ok": false, "engine": "semble"}
		}
		out := strings.TrimSpace(res.Stdout)
		if out == "" && strings.TrimSpace(res.Stderr) != "" {
			out = strings.TrimSpace(res.Stderr)
		}
		if out == "" {
			out = "未找到与该位置语义相关的其他代码片段。"
		}
		if r := []rune(out); len(r) > 6000 {
			out = string(r[:6000]) + "\n...(Semble 结果已按 6000 字截断)"
		}
		return fmt.Sprintf("[Semble 关联代码定位 · %s:%d · 耗时 %dms]\n\n%s", fp, line, durMs, out), map[string]any{
			"ok": res.ExitCode == 0, "engine": "semble-offline", "file": fp, "line": line, "duration_ms": durMs,
		}

	case "sandbox_bash":
		cmdStr, _ := args["command"].(string)
		// Track real Skill script invocations in skill_usage_logs
		for _, sk := range ag.Skills {
			if strings.Contains(cmdStr, "/skills/"+sk.Slug) || strings.Contains(cmdStr, sk.Slug) {
				e.recordSkillUsage(sk.ID, req.UserID, firstOrDefault(userDepts, "dept-root"), ag.ID, req.SessionID)
			}
		}
		rtID, err := e.ensureSandbox(ctx, req, ag)
		if err != nil {
			return "启动隔离沙箱失败: " + err.Error(), map[string]any{"ok": false}
		}
		res, err := e.sandbox.Exec(ctx, rtID, []string{"bash", "-lc", cmdStr})
		if err != nil {
			return "沙箱命令执行失败: " + err.Error(), map[string]any{"ok": false}
		}
		out := strings.TrimSpace(res.Stdout)
		if strings.TrimSpace(res.Stderr) != "" {
			out += "\n[stderr]\n" + strings.TrimSpace(res.Stderr)
		}
		if out == "" {
			out = fmt.Sprintf("(exit_code=%d, no output)", res.ExitCode)
		}
		return out, map[string]any{"ok": res.ExitCode == 0, "exit_code": res.ExitCode, "runtime_id": rtID[:min(12, len(rtID))]}
	}

	return "未知工具: " + toolName, map[string]any{"ok": false}
}

// ResolveApproval executes or rejects a pending HITL high-risk tool approval request (or self-service quota top-up).
func (e *EinoAgentEngine) ResolveApproval(ctx context.Context, approvalID string, approved bool, reviewerID string) (map[string]any, error) {
	return e.ResolveApprovalWithOptions(ctx, approvalID, ApprovalDecisionOptions{
		Approved:   approved,
		ReviewerID: reviewerID,
	})
}

func (e *EinoAgentEngine) Resume(ctx context.Context, checkpointID string, approved bool, reviewerID string) (<-chan core.AgentEvent, error) {
	ch := make(chan core.AgentEvent, 2)
	go func() {
		defer close(ch)
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[eino-agent] recovered panic in Resume (checkpoint=%s): %v", checkpointID, rec)
				ch <- core.AgentEvent{Type: core.EventError, Content: fmt.Sprintf("审批续跑发生内部异常：%v", rec), Timestamp: time.Now()}
				ch <- core.AgentEvent{Type: core.EventDone, Timestamp: time.Now()}
			}
		}()
		res, err := e.ResolveApproval(ctx, checkpointID, approved, reviewerID)
		if err != nil {
			ch <- core.AgentEvent{Type: core.EventError, Content: err.Error(), Timestamp: time.Now()}
		} else {
			out, _ := res["output"].(string)
			ch <- core.AgentEvent{Type: core.EventMessage, Content: out, Metadata: res, Timestamp: time.Now()}
		}
		ch <- core.AgentEvent{Type: core.EventDone, Timestamp: time.Now()}
	}()
	return ch, nil
}

func (e *EinoAgentEngine) loadAuthorizedSkills(ctx context.Context, skillIDs []string, userID string) []loadedSkill {
	if len(skillIDs) == 0 || e.store == nil {
		return nil
	}
	// Resolve user department
	deptID := "dept-root"
	if userID != "" {
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(department_id,'dept-root') FROM users WHERE id=$1`, userID).Scan(&deptID)
	}
	chain := []string{deptID}
	if deptID != "dept-root" {
		chain = append(chain, "dept-root")
	}
	principal := gov.UserPrincipal{UserID: userID, DepartmentID: deptID, DeptChain: chain}

	// Load skill policies
	var policies []gov.PolicyItem
	if prows, perr := e.store.Pool.Query(ctx, `
		SELECT id, resource_type, name, policy_type, target_resource_ids, scope_dept_ids, scope_user_ids, enabled
		FROM resource_policies WHERE resource_type='skill' AND enabled=TRUE
	`); perr == nil {
		for prows.Next() {
			var p gov.PolicyItem
			if prows.Scan(&p.ID, &p.ResourceType, &p.Name, &p.PolicyType, &p.TargetResourceIDs, &p.ScopeDeptIDs, &p.ScopeUserIDs, &p.Enabled) == nil {
				policies = append(policies, p)
			}
		}
		prows.Close()
	}

	rows, err := e.store.Pool.Query(ctx, `
		SELECT s.id, s.slug, s.name, s.content_md, s.enabled,
		       s.allowed_dept_ids, COALESCE(s.allowed_user_ids,'{}'),
		       COALESCE(c.allowed_dept_ids,'{}'), COALESCE(c.allowed_user_ids,'{}'),
		       (COALESCE(s.scan_status,'passed') = 'blocked' AND COALESCE(s.scan_override_by,'') = '') AS scan_blocked,
		       COALESCE(s.require_approval, FALSE), COALESCE(s.approval_prompt, '')
		FROM skills s
		LEFT JOIN skill_categories c ON c.id = s.category_id
		WHERE s.id = ANY($1)
	`, skillIDs)
	if err != nil {
		return nil
	}
	defer rows.Close()

	var descs []gov.ResourceDescriptor
	byID := map[string]loadedSkill{}
	for rows.Next() {
		var sk loadedSkill
		var d gov.ResourceDescriptor
		if rows.Scan(&sk.ID, &sk.Slug, &sk.Name, &sk.ContentMD, &d.Enabled, &d.AllowedDeptIDs, &d.AllowedUserIDs, &d.CategoryAllowedDeptIDs, &d.CategoryAllowedUserIDs, &d.ScanBlocked, &sk.RequireApproval, &sk.ApprovalPrompt) == nil {
			d.ID, d.Name = sk.ID, sk.Name
			descs = append(descs, d)
			byID[sk.ID] = sk
		}
	}

	verdicts := gov.EvaluateResourceAccess(principal, descs, policies)
	out := make([]loadedSkill, 0)
	for _, v := range verdicts {
		if !v.Allowed {
			continue
		}
		sk := byID[v.ResourceID]
		// Load all files in skill_files
		if frows, ferr := e.store.Pool.Query(ctx, `SELECT path, content, size_bytes FROM skill_files WHERE skill_id=$1 ORDER BY path ASC`, sk.ID); ferr == nil {
			for frows.Next() {
				var f gov.SkillFileEntry
				if frows.Scan(&f.Path, &f.Content, &f.SizeBytes) == nil {
					sk.Files = append(sk.Files, f)
				}
			}
			frows.Close()
		}
		if len(sk.Files) == 0 && sk.ContentMD != "" {
			sk.Files = []gov.SkillFileEntry{{Path: "SKILL.md", Content: sk.ContentMD, SizeBytes: len(sk.ContentMD)}}
		}
		out = append(out, sk)
	}
	return out
}

func (e *EinoAgentEngine) recordSkillUsage(skillID, userID, deptID, agentID, sessionID string) {
	if e.store == nil || skillID == "" {
		return
	}
	_, _ = e.store.Pool.Exec(context.Background(), `
		INSERT INTO skill_usage_logs (id, skill_id, user_id, dept_id, agent_id, session_id, action)
		VALUES ($1,$2,$3,$4,$5,$6,'invoke')
	`, "su-"+uuid.NewString()[:8], skillID, userID, deptID, agentID, sessionID)
}

func (e *EinoAgentEngine) isRedactionEnabled(ctx context.Context) bool {
	if e.store == nil {
		return false
	}
	var enabled bool
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE((value->>'sensitive_data_redaction')::boolean, FALSE) FROM system_settings WHERE key='security_center'`).Scan(&enabled)
	return enabled
}

func (e *EinoAgentEngine) isMemoryEnabled(ctx context.Context) bool {
	if e.store == nil {
		return true
	}
	var enabled bool = true
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE((value->>'memory_enabled')::boolean, TRUE) FROM system_settings WHERE key='security_center'`).Scan(&enabled)
	return enabled
}

func (e *EinoAgentEngine) loadActiveUserMemories(ctx context.Context, userID string) string {
	if e.store == nil {
		return ""
	}
	if userID == "" {
		userID = "user-admin"
	}
	rows, err := e.store.Pool.Query(ctx, `
		SELECT category, content FROM user_memories
		WHERE user_id=$1 AND status='active'
		ORDER BY updated_at DESC LIMIT 20
	`, userID)
	if err != nil {
		return ""
	}
	defer rows.Close()
	var sb strings.Builder
	for rows.Next() {
		var cat, content string
		if rows.Scan(&cat, &content) == nil && strings.TrimSpace(content) != "" {
			fmt.Fprintf(&sb, "- [%s] %s\n", cat, content)
		}
	}
	return sb.String()
}

func (e *EinoAgentEngine) loadConnectorsForUser(ctx context.Context, connIDs []string, userID string) []loadedConnector {
	all := e.loadConnectors(ctx, connIDs)
	if len(all) == 0 || e.store == nil {
		return all
	}
	deptID := "dept-root"
	if userID != "" {
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(department_id,'dept-root') FROM users WHERE id=$1`, userID).Scan(&deptID)
	}
	chain := []string{deptID}
	if deptID != "dept-root" {
		chain = append(chain, "dept-root")
	}
	principal := gov.UserPrincipal{UserID: userID, DepartmentID: deptID, DeptChain: chain}

	var policies []gov.PolicyItem
	if prows, perr := e.store.Pool.Query(ctx, `
		SELECT id, resource_type, name, policy_type, target_resource_ids, scope_dept_ids, scope_user_ids, enabled
		FROM resource_policies WHERE resource_type='connector' AND enabled=TRUE
	`); perr == nil {
		for prows.Next() {
			var p gov.PolicyItem
			if prows.Scan(&p.ID, &p.ResourceType, &p.Name, &p.PolicyType, &p.TargetResourceIDs, &p.ScopeDeptIDs, &p.ScopeUserIDs, &p.Enabled) == nil {
				policies = append(policies, p)
			}
		}
		prows.Close()
	}

	var descs []gov.ResourceDescriptor
	byID := map[string]loadedConnector{}
	for _, c := range all {
		byID[c.ID] = c
		var ad, au []string
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}') FROM connectors WHERE id=$1`, c.ID).Scan(&ad, &au)
		descs = append(descs, gov.ResourceDescriptor{
			ID: c.ID, Name: c.Name, Enabled: true, AllowedDeptIDs: ad, AllowedUserIDs: au,
		})
	}
	verdicts := gov.EvaluateResourceAccess(principal, descs, policies)
	out := make([]loadedConnector, 0, len(all))
	for _, v := range verdicts {
		if v.Allowed {
			c := byID[v.ResourceID]
			// Strictly isolate user-owned private MCP connectors
			if c.OwnerUserID != "" && c.OwnerUserID != userID {
				continue
			}
			// For personal-scope MCP connectors, resolve ONLY the current user's encrypted personal credential
			if c.AuthScope == "personal" {
				c.AuthToken = ""
				c.PersonalBound = false
				if userID != "" && e.vault != nil {
					var encTok string
					if err := e.store.Pool.QueryRow(ctx, `
						SELECT COALESCE(encrypted_token,'')
						FROM user_connector_credentials
						WHERE user_id=$1 AND connector_id=$2 AND status='active'
					`, userID, c.ID).Scan(&encTok); err == nil && encTok != "" {
						if dec, dErr := e.vault.Decrypt(encTok); dErr == nil && strings.TrimSpace(dec) != "" {
							c.AuthToken = strings.TrimSpace(dec)
							c.PersonalBound = true
						}
					}
				}
			}
			out = append(out, c)
		}
	}
	return out
}

func (e *EinoAgentEngine) recordConnectorUsage(connID, toolName, userID, deptID, status string, durMs int) {
	if e.store == nil || connID == "" {
		return
	}
	_, _ = e.store.Pool.Exec(context.Background(), `
		INSERT INTO connector_usage_logs (id, connector_id, tool_name, user_id, dept_id, status, duration_ms)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
	`, "cu-"+uuid.NewString()[:8], connID, toolName, userID, deptID, status, durMs)
}

func firstOrDefault(list []string, def string) string {
	if len(list) > 0 && list[0] != "" {
		return list[0]
	}
	return def
}

// mergeTurnCitations merges citations emitted across multiple tool calls within the same Agent turn
// (e.g., two kb_search calls or kb_grep_chunks + kb_read_doc) without dropping earlier sources,
// deduplicating by chunk_id / document_id and re-indexing sequentially 1..N (capped at 12).
func mergeTurnCitations(existing, incoming []map[string]any) []map[string]any {
	const maxTurnCitations = 12
	if len(incoming) == 0 {
		return existing
	}
	seen := make(map[string]bool, len(existing)+len(incoming))
	out := make([]map[string]any, 0, min(maxTurnCitations, len(existing)+len(incoming)))
	keyOf := func(m map[string]any) string {
		if cid, _ := m["chunk_id"].(string); cid != "" {
			return "c:" + cid
		}
		did, _ := m["document_id"].(string)
		title, _ := m["title"].(string)
		return "d:" + did + ":" + title
	}
	appendItem := func(m map[string]any) {
		if len(out) >= maxTurnCitations {
			return
		}
		k := keyOf(m)
		if seen[k] {
			return
		}
		seen[k] = true
		cp := make(map[string]any, len(m)+1)
		for mk, mv := range m {
			cp[mk] = mv
		}
		cp["index"] = len(out) + 1
		out = append(out, cp)
	}
	for _, m := range existing {
		appendItem(m)
	}
	for _, m := range incoming {
		appendItem(m)
	}
	return out
}
