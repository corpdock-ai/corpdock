# Changelog

All notable changes to **CorpDock（企坞）** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned (M2)
- Feishu (`larkws`), DingTalk (`Stream`), and WeCom (`AIBot WS`) live IM bot adapters
- Interactive IM HITL approval cards

## [0.3.0] - 2026-12-09

### Added
- **Real Streamable HTTP MCP Client (`server/internal/drivers/mcp_client.go`)**: Full JSON-RPC 2.0 `initialize`, `tools/list`, and `tools/call` supporting both JSON and SSE responses, decrypted Vault auth tokens, dynamic Eino Tool binding, live UI Sync & Test modal, and seeded public `DeepWiki` MCP (`https://mcp.deepwiki.com/mcp`)
- **Real HITL High-Risk Tool Approval Gate**: `approval_requests` table + SSE `approval_required` interactive approval cards in chat (`AgentChatPanel.tsx`) + `POST /api/v1/approvals/{id}/decision` that genuinely pauses high-risk MCP calls and executes or rejects upon admin action
- **Real CloudWeGo Eino Callbacks + Self-Hostable OTLP / Langfuse Observability (`server/internal/observability/tracer.go`)**:
  - Genuine `github.com/cloudwego/eino/callbacks` instrumentation capturing millisecond-accurate LLM spans, `ReasoningContent`, and exact Prompt/Completion/Cached token counts
  - Zero-code async export to **OpenTelemetry OTLP/HTTP** (local Jaeger / Arize Phoenix / Grafana Tempo) and self-hosted **Langfuse** + `docker-compose.observability.yml` one-command local trace stack
- **Real Enterprise Credits & Token Billing Engine (`server/internal/gov/billing.go` & `BillingPage.tsx`)**:
  - Migration `003_real_runtime_billing_mcp.sql`: per-model pricing (`input_price_per_1m`, `output_price_per_1m`, `cached_input_price_per_1m`), `enterprise_wallets`, and immutable `billing_ledger`
  - Real pre-flight enforcement (offboarding `disabled` user instant block, per-employee monthly USD budget circuit breaker, enterprise credit pool balance check) and post-flight exact USD & credit settlement
- **True Hybrid `pgvector` 1024d RAG + Binary File Parsing + Real Multi-Turn Context & Cron**:
  - `PGKnowledgeEngine.SearchScoped` combining 1024d `pgvector` cosine similarity + FTS + SQL department RBAC + Agent `kb_ids` scoping
  - Real multipart file upload (`POST /api/v1/knowledge-bases/{id}/upload`) parsed via MarkItDown inside isolated Docker sandbox + batch `POST /api/v1/knowledge-bases/reindex`
  - Multi-turn session history replay into Eino messages, weighted `agent_versions.traffic_weight` routing, host-controlled `web_fetch` tool, and background `robfig/cron/v3` automation scheduler

### Fixed
- Fixed `handleRunAutomationNow` background context cancellation bug by routing executions through detached `AutomationScheduler.RunTaskBackground`
- Fixed blocked/errored requests avoiding fallback token estimation in billing settlement

## [0.2.0] - 2026-12-09

### Added
- **WorkBuddy Managed Agents (WMA) Enterprise Parity**: Audited all non-OpenAPI WorkBuddy Enterprise chapters and documented the full feature matrix in `docs/WMA_PARITY.md`
- **Database Migration `002_wma_parity.sql` & Backend APIs (`wma_v2_handlers.go`)**:
  - `agent_versions` (Manifest v2.0 snapshots, traffic weight routing, Diff support)
  - `traces` with `spans JSONB` (`AGENT -> USER / SYSTEM / LLM / TOOL` waterfall spans recorded automatically on every Eino run)
  - Agent clone, enterprise publish scope, VPC/A2A access config + live `GET /api/v1/agents/{id}/agent-card.json`
  - Real-time Agent Metrics aggregation (`GET /api/v1/agents/{id}/metrics`: sessions, DAU, tokens/credits, TTFT/duration P50/P90/P99, 24h trends, Top10 tools)
  - One-click Credential secret rotation (`POST /api/v1/credentials/{id}/rotate`) and Automation immediate test-run (`POST /api/v1/automations/{id}/run`)
- **Crisp Light-Mode Enterprise Console UI Redesign**:
  - Rebuilt the entire frontend in a bright, airy WorkBuddy-grade enterprise SaaS theme (`#F5F7FA` canvas, `#FFFFFF` cards, `#165DFF` royal-blue accent) with a collapsible grouped sidebar (`智能体构建 / 智能体运行 / 智能体管理 / 企业内互通`)
  - **5-Tab Agent Detail Workbench (`AgentsWorkbench.tsx`)**: Split `Agent 配置` + live right-side `效果测试` chat, `版本管理` (+ Traffic Routing & Manifest v2.0 Diff modal), `渠道配置`, `接入配置` (+ live A2A Agent Card preview), and `数据监控` (Recharts emerald/violet AreaCharts + Top10 tools)
  - **Trace & Waterfall Observability (`TracesPage.tsx`)**: `Trace (单轮对话)` / `Session (任务会话)` toggle, multi-filter bar, 4 KPI cards, and click-to-drill-down OpenTelemetry-style 2-pane Span Waterfall inspector
  - Upgraded `AgentChatPanel.tsx`, `ChatWorkbench.tsx`, `AssetsPage.tsx`, `KnowledgePage.tsx`, and `EnterprisePage.tsx` with light-mode visual polish, one-click credential rotation, artifact preview + Trace jump, automation run-now, and runtime monitor

## [0.1.0] - 2026-12-09

### Added
- Completed end-to-end verified M1 closed loop: PostgreSQL 17 (`pgvector`) + CloudWeGo Eino v0.9 + Docker SDK isolated sandbox (`corpdock/sandbox:latest`) + React 19 Enterprise Workbench
- Added HTTP API unit tests (`server/internal/api/router_test.go`) alongside Vault AES-256-GCM and Sandbox path safety tests

### Fixed
- Configured `sandbox/Dockerfile` to default to Tsinghua PyPI mirror (`PIP_INDEX_URL`) with 120s timeout, cutting sandbox image build time to ~25s in China networks
- Returned empty JSON array `[]` instead of `null` when department RBAC knowledge search yields zero unauthorized hits
- Added inline SVG favicon in `web/index.html` for zero browser console errors

## [0.1.0-alpha.3] - 2026-12-09

### Added
- **Interactive AI Agent Chat UI (`web/src/components/ChatWorkbench.tsx`)**: Session history Event-Log replay, Agent & BYOK model picker, `/workspace/uploads/` file uploader, collapsible Thinking block, **clickable expandable Tool-Call Inspector (Arguments + Stdout/Output tabs)**, Markdown rendering, and Artifact delivery cards with inline HTML Preview modal & Download
- **Enterprise Pages (`web/src/components/`)**:
  - Managed Agents (WMA) & Live Docker Runtime inspector (`AgentsPage.tsx`)
  - AI Assets & Automations (`AssetsPage.tsx`: Skills, MCP Connectors, AES Credentials Vault, Artifacts archive, Cron Automations)
  - Department-Scoped RAG Knowledge Bases with live SQL RBAC search tester (`KnowledgePage.tsx`)
  - Enterprise Governance Console (`EnterprisePage.tsx`: BYOK Models + Connectivity Test, 6 Pluggable Module Space switcher, Org & Feishu/DingTalk/WeCom unified account bindings + one-click offboarding, Multi-IM channel config, Audit Logs)
- **Documentation**: Added `docs/API.md` and `docs/PLUGINS.md`

## [0.1.0-alpha.2] - 2026-12-09

### Added
- **Database (`server/internal/db`)**: PostgreSQL 17 (`pgvector`) 20-table enterprise schema with auto-migrations and idempotent enterprise seed data (departments, users, multi-IM bindings, BYOK models, agents, skills, KBs, connectors, channels, automations, pluggable module settings, audit logs)
- **Vault (`server/internal/crypto`)**: AES-256-GCM authenticated encryption for BYOK model API keys and MCP credentials
- **Agent Engine (`server/internal/drivers/eino_agent.go`)**: Real `CloudWeGo Eino v0.9.23` autonomous ToolCalling ReAct loop with Session-as-Event-Log persistence and zero-config local sandbox closed-loop mode
- **Sandbox Runtime (`server/internal/drivers/docker_sandbox.go`)**: Real Docker Go SDK v28 persistent workspace runtime (`/workspace/uploads` -> `/workspace/outputs`), `NetworkMode: none`, non-root, CPU/RAM/PID limits
- **Enterprise RAG (`server/internal/drivers/pg_knowledge.go`)**: SQL department RBAC pre-filtered hybrid search + pluggable `DocParser` (`MarkItDown` / `MinerU` / `Docling`) & `EmbeddingProvider` (`BGE-M3` / `Qwen` / `OpenAI` / `Ollama`)
- **REST/SSE APIs (`server/internal/api`)**: Complete CRUD & runtime endpoints for Agents, Runtimes, Sessions, Artifacts, Skills, Connectors, Credentials, KBs, Models (+connectivity test), Org/Users/Multi-IM bindings, Channels, Automations, Pluggable Modules, and Audit Logs

## [0.1.0-alpha.1] - 2026-12-09

### Added
- Initialized Apache-2.0 monorepo (`server/` Go 1.26 + `web/` React 19 + `sandbox/` Python Office runtime)
- Defined 6 pluggable Go interfaces (`AgentEngine`, `SandboxRuntime`, `KnowledgeEngine`, `DocParser`, `EmbeddingProvider`, `ChannelAdapter`)
- Added `README.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `docker-compose.yml`, and `Makefile`
- Added separated Nginx SSE proxy (`proxy_buffering off`) and initial dark enterprise workbench shell
