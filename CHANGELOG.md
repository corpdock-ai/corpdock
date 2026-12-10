# Changelog

All notable changes to **CorpDock（企坞）** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned (M2)
- Feishu (`larkws`), DingTalk (`Stream`), and WeCom (`AIBot WS`) live IM bot adapters
- Interactive IM HITL approval cards

## [2.1.0] - 2026-12-10

### Added & Changed
- **Self-Hosted Intranet SearXNG Meta-Search (`docker-compose.yml`, `searxng/settings.yml`, `web_search_v2.go`, `WebSearchSettingsPanel.tsx`)**:
  - Upgraded the default single-host Docker Compose stack from 5 to **6 containers** by adding `corpdock-searxng` (`searxng/searxng:latest`, `:8888->8080`, `healthcheck` on `/healthz`, `limiter: false`, `formats: [html, json]`, Chinese+English engines pre-enabled with zero API keys required)
  - Auto-defaults `web_search` provider to `searxng` when `SEARXNG_URL` is configured in `docker-compose.yml`, adds `X-Forwarded-For` / `User-Agent` headers, and falls back gracefully without `&language=zh-CN` when a technical query returns 0 localized hits
- **Native Multimodal Model (`deepseek-v4.1-flash`) & End-to-End Real Chart PDF/DOCX VLM Pipeline (`rag_v2_pipeline.go`, `weknora_docreader.go`, `storage_v11_handlers.go`, `enterprise_handlers.go`, `ModelsPage.tsx`)**:
  - Updated frontend model quick presets to `deepseek-v4.1-flash` (native multimodal Chat + Vision), `text-embedding-3-small` (1024d Embedding), and `whisper-1` (Audio ASR), and bumped VLM/Chat test probe `max_tokens` to 32 for reasoning-enabled multimodal models
  - Hardened inline archived image serving (`?inline=1`) with MIME extension fallback (`image/png`, `image/jpeg`) and `Cache-Control: public, max-age=86400`
  - Enhanced `ResolveParentAndEnrichHits()` to propagate `image_url` across direct `image` chunks, text chunks containing archived RustFS links, AND parent-resolved (Small-to-Big) chunks so chat citations consistently render inline chart thumbnails
  - Ensured extracted document images are always indexed for the Document Online Reader's 「多模态归档图集」, and logged explicit warnings if VLM captioning encounters upstream errors
- **Real-World Bug Fixes Caught in Live E2E & Visual Audits (`eino_agent.go`, `AgentChatPanel.tsx`)**:
  - Fixed `kb_list_docs` and `kb_read_doc` to respect per-turn `req.ScopedKBIDs` (`@知识库` scope selection), aligning all 5 KB tools (`kb_search`, `kb_list_docs`, `kb_read_doc`, `kb_graph_query`, `kb_chunk_snippet`)
  - Fixed session-switch SSE stream isolation in `AgentChatPanel.tsx` so switching to another conversation in the sidebar cleanly aborts and clears any previous in-flight streaming thinking/text state
  - Added `shrink-0 whitespace-nowrap` on Citation Drawer `父块` / score badges to eliminate vertical text wrapping

### Verified (v2.1.0 Live 6-Container E2E + 5 Chrome DevTools Screenshots)
- **Go `go vet ./... && go test -race -count=1 ./...`**: 6/6 packages PASS with 0 data races; Frontend `tsc -b && vite build`: 0 errors
- **Live 4-Model Connectivity & 1024d Vectorization**: `deepseek-v4.1-flash` (Chat `1536ms` & Vision VLM `2089ms`), `text-embedding-3-small` (1024d `492ms`), `whisper-1` (`269ms`) all `ok: true`; 100% KB chunks embedded in real `pgvector(1024)`
- **Real Chart-Embedded Word (`.docx`) & PDF (`.pdf`) Multimodal Verification**: WeKnora DocReader extracted embedded charts from BOTH `.docx` and `.pdf` → archived to RustFS (`HTTP 200`, `image/png` & `image/jpeg`) → `deepseek-v4.1-flash` VLM accurately extracted chart-only financial figures (`4,820k`, `3,190k`, `12,230k`, `128.6%`) → live Agent SSE chat cross-verified numbers with 6 citations (4 carrying inline chart `image_url`) + live `web_search` via self-hosted `corpdock-searxng`
- **5 Chrome DevTools Visual Audits (0 console errors)**: verified Chat Citation Drawer inline chart thumbnails, Document Reader 「多模态归档图集」, Chunk Inspector `多模态图片 Image` + `1024d 向量 ✓`, 6-tab Model Hub, and live SearXNG test hits

## [2.0.0] - 2026-12-10

### Added & Changed
- **Pure Right-Path Agentic RAG Architecture + Full 23-Tool WeKnora-Parity Toolset (`agent_tools_v2.go`, `web_search_v2.go`, `eino_agent.go`, `docs/TOOLS.md`)**:
  - Standardized CorpDock strictly on the autonomous ReAct right-hand path (CloudWeGo Eino) sharing one pluggable knowledge base foundation, completing full parity with Tencent/WeKnora's `internal/agent/tools/` suite:
    - Added **`kb_grep_chunks`** (exact literal/code/amount substring match), **`kb_chunk_snippet`** (dual-mode `chunk_id` OR `doc_id + chunk_index` ±N neighbor window reader), **`memory_search`** (on-demand long-term memory recall), **`search_conversations`** (cross-session history search), **`wiki_write_page`** (agent-driven Living Wiki authoring with immutable revision snapshots), **`data_analysis`** (isolated offline Docker Python+SQLite+Pandas read-only SQL over CSV & multi-sheet Excel), **`web_search`** (5 pluggable providers), upgraded **`web_fetch`** (SSRF-hardened HTML→Markdown + offset pagination), and **`todo_write`** (structured task plan rendered as inline checklist cards in chat)
  - **Per-Agent 23-Tool Whitelist & Dedicated RAG Tuning (`008_agent_tools_v2.sql`, `GET /api/v1/tools/catalog`, `AgentsWorkbench.tsx`)**:
    - Added `enabled_tools`, `max_iterations`, `rag_top_k`, `rerank_mode`, and `enable_hyde` per Agent with defense-in-depth enforcement in both `buildToolInfos()` and `executeTool()`, plus one-click policy templates (`全量放行` / `纯合规只读问答` / `沙箱数据分析`)
- **10 Pluggable Go Core Interfaces & Multimodal SOTA RAG v2 (`007_rag_v2_multimodal_pluggable.sql`, `chunker_v2.go`, `rag_v2_pipeline.go`, `multimodal_v2.go`)**:
  - Expanded Go `core.Registry` from 7 to **10 pluggable interfaces** by adding `ChunkingStrategy`, `Reranker`, and `MultimodalProcessor`
  - **Adaptive Parent-Child (Small-to-Big) & Table-Safe Chunker (`AdaptiveChunker`)**: supports `auto / heading / heuristic / fixed` strategies, atomic Markdown table & fenced code block protection (with header repetition on oversized tables), Contextual Retrieval headers, Parent-Child indexing with automatic parent restoration on retrieval, and optional synthetic question indexing
  - **3-Mode Composite Reranker + HyDE**: automatic cascade across `remote` (Cross-Encoder API) → `llm` (zero-sidecar listwise LLM reranking) → `local` (zero-latency Chinese bigram composite) + HyDE hypothetical document embedding + 1.3x Living Wiki boost + 1.25x FAQ boost
  - **Multimodal Image VLM/OCR + Audio ASR**: standalone & PDF/DOCX-embedded images archived automatically to RustFS/S3 (`kb-images/`) with Vision LLM captioning/OCR; audio files (`.mp3/.wav/.m4a/.flac/.ogg`) transcribed via OpenAI-compatible Whisper/SenseVoice endpoints; inline image thumbnails rendered in Chunk Inspector, Retrieval Playground, Document Reader, and Chat Citation Drawer
  - **8-Engine Document Parser Matrix (`GET/PUT /api/v1/parser/engines`, `ParserEngineSettingsPanel.tsx`)**: live 2-column monogram cards (`内置 / Simple / MarkItDown / OpenDataLoader / MinerU / MinerU Cloud / PaddleOCR-VL / PaddleOCR-VL Cloud`) with live availability probes and slide-over override configuration drawer (AES-256-GCM encrypted keys + SSRF URL guard)
  - **5-Provider Enterprise Web Search Settings (`GET/PUT /api/v1/web-search/settings`, `POST /api/v1/web-search/test`, `WebSearchSettingsPanel.tsx`)**: hot-swappable `DuckDuckGo` / `Bocha (博查)` / `Tavily` / `Brave` / `SearXNG` + domain blocklist + live test bar
  - **Customizable Knowledge Graph v2**: per-KB custom entity/relation tags + live AI domain tag recommendation (`POST /api/v1/knowledge-bases/recommend-graph-tags`) + auto-extract on upload
- **Complete WeKnora-Grade Pure-White & Emerald UI Overhaul + Flagship Daily UX**:
  - **5-Category Model Hub (`ModelsPage.tsx`)**: exact crisp layout with underlined emerald count tabs (`全部 / 对话 / Embedding / ReRank / 视觉 / 语音`), live search, interactive `[▶ 模型测试]` drawer, quick presets, and single-line zero-wrap cards
  - **10-Tab Create & Edit Knowledge Base Wizard (`KnowledgeBaseWizardModal.tsx`)**: full 2-pane wizard (`基本信息 / 模型配置 / 向量存储 / 解析引擎 / 分块设置 / 图像处理 / 音频处理 / 知识图谱 / 高级设置 / 存储引擎`) with RAG/Wiki dual-strategy cards (auto-creating linked Wiki spaces) and live chunking debugger
  - **Document Online Reader Drawer (`DocumentPreviewDrawer.tsx`, `GET /api/v1/knowledge-bases/{id}/documents/{docId}`)**: full rendered Markdown + GFM tables + Mermaid + left TOC outline + Multi-Modal Archived Image Gallery + batch multi-file upload queue + KB Indexing Overview Strip
  - **Upgraded Chat Workbench (`AgentChatPanel.tsx`, `ChatWorkbench.tsx`, `RichMarkdown.tsx`)**: real-time `AbortController` Stop Generation, Regenerate Last Turn, clickable right-side **Agent Capabilities & 23-Tool Drawer**, inline `todo_write` checklist cards, friendly Chinese badges for all 23 tools, multimodal citation image previews, and unified `#FFFFFF / #EAECEF / #07C160` pure-white emerald harmony across all 22 frontend components
  - **Zero-502 Nginx Upstream Resilience (`web/nginx.conf`)**: enabled Docker embedded DNS `resolver 127.0.0.11 valid=10s` with dynamic upstream variable so recreating `corpdock-server` never causes stale-IP 502 errors

### Verified (v2.0.0 Production Release)
- **Go `go vet ./... && go test -race -count=1 ./...`**: 6/6 packages PASS with 0 data races (including chunker, composite reranker, SSRF guard, mock Tavily/Bocha parsers, `todo_write`, and 23-tool whitelist policy tests)
- **Frontend `tsc -b && vite build`**: 0 TypeScript errors across all 3,953 modules
- **3 Rounds of Live 5-Container E2E Verification** against real `deepseek-v4-flash-0731` + PG17 + RustFS + WeKnora DocReader `v0.9.1` + offline Docker Sandbox: verified 10 registered drivers, 8 parser engines, 23-tool catalog, Parent-Child Small-to-Big retrieval, multimodal PNG upload, `llm-listwise` rerank (score `0.939`), live `hyde_used: true`, AI graph tag recommendation, real sandboxed SQL `data_analysis` over CSV (`华东 ¥200,000`), `todo_write` + `kb_grep_chunks` + dual-mode `kb_chunk_snippet`, `web_fetch` SSRF guard, per-Agent tool whitelist enforcement, zero-502 server restart, and 3 Chrome DevTools visual screenshot audits (0 console errors)

## [1.3.0] - 2026-12-10

### Added & Changed
- **True Token-by-Token SSE Chat Streaming (`eino_agent.go`, `observability/tracer.go`, `AgentChatPanel.tsx`, `nginx.conf`)**:
  - Upgraded `runRealEinoLoop` from blocking `chatModel.Generate()` to live `chatModel.Stream()` emitting incremental `thinking_delta` and `message_delta` SSE frames in real time (zero per-token PostgreSQL row spam; full final assistant turn persisted cleanly on completion)
  - Implemented race-free `OnEndWithStreamOutputFn` with `sync.WaitGroup` draining in `observability.RunRecorder` so streaming ChatModel runs still record exact `prompt_tokens`, `completion_tokens`, `cached_tokens`, `total_tokens`, TTFT, and enterprise credit deductions
  - Upgraded `AgentChatPanel.tsx` with live streaming typing cursor, live collapsible reasoning stream, automatic merging of consecutive thinking steps (eliminating duplicate stacked thinking bars), and clean top-right session badge truncation
  - Added `gzip off` alongside `proxy_buffering off` on `/api/` in `web/nginx.conf` to guarantee zero proxy buffering on small token frames
- **Full Official Standalone Tencent WeKnora DocReader Integration (`方案 A` · MIT License · gRPC `:50051`)**:
  - Replaced legacy sandbox MarkItDown default with official multi-arch standalone image `wechatopenai/weknora-docreader:latest` directly inside `docker-compose.yml` (hardened: `read_only: true`, `cap_drop: [ALL]`, `GRPC_AUTH_TOKEN` Bearer auth, `grpc_health_probe` healthcheck)
  - Imported MIT-licensed `docreader.proto` + `LICENSE.WeKnora.MIT` and generated native Go gRPC stubs (`server/internal/docreaderpb/`)
  - Implemented `drivers.WeKnoraDocReaderParser` (`ReadStream` streaming parse, 128MB recv limit, Bearer auth metadata, automatic archiving of extracted document images into active `ObjectStore` RustFS/OSS/S3 under `kb-images/` with rewritten inline URLs, plus `GetInfo` + `ListEngines` live diagnostics)
  - Added `GET /api/v1/parser/info` and `POST /api/v1/parser/test` diagnostics APIs and upgraded `设置 → 文档解析引擎` with live WeKnora DocReader status, version, latency, supported engine/format badges, and one-click connection probe
  - Expanded Knowledge Base file upload support to `.pdf/.doc/.docx/.xls/.xlsx/.ppt/.pptx/.xmind/.epub/.html/.png/.jpg/.jpeg/.webp/.md/.txt/.csv` and removed legacy `PluggableDocParser` / `docker-compose.docreader.yml`

## [1.2.0] - 2026-12-10

### Changed & Added
- **WeKnora-Inspired Daily Workspace vs. Centered Settings Modal UI Refactor (`App.tsx`, `SettingsModal.tsx`, `ToolboxPage.tsx`, `CommandPaletteModal.tsx`)**:
  - **Minimalist Daily Sidebar**: Streamlined from 21 cluttered Ops entries to clean daily entries (`新对话`, `应用广场`, `知识库`, `企业 Wiki`, `智能体`, `产物`, `自动化`, `工具箱`) + live **Recent Conversations** list (with pin/delete/switch) + bottom single user/settings anchor (`Leo · 企业超管`)
  - **Unified Toolbox (`ToolboxPage.tsx`)**: Consolidated Skills 2.0, MCP Connectors 2.0, and Custom `/` Slash Commands into a single tabbed daily hub
  - **Global Command Palette (`⌘K` / `Ctrl+K`) & Settings Shortcut (`⌘,` / `Ctrl+,`)**: Instant fuzzy jump to any daily page, pluggable engine, governance setting, or recent chat
  - **Centered WeKnora-Style Settings Modal (`SettingsModal.tsx`)**: Organized all non-daily admin & pluggable infrastructure into 6 clean groups (`工作台与个人`, `企业治理`, `模型`, `发布与集成`, `数据与扩展`, `平台`)
  - **Pluggable Engine Card Architecture (`数据与扩展`)**: Unified default engine cards + dashed `+ 添加实例` cards for Retrieval/Graph (`PG17` / `LightRAG` / `RAGFlow` / `Rerank`), Document Parsers (`MarkItDown` / `WeKnora DocReader (MIT)` / `MinerU` / `Docling`), Object Storage (`RustFS` / `Aliyun OSS` / `Tencent COS` / `AWS S3` / `R2`), Sandbox (`Docker + Semble` / `E2B` / `OpenSandbox`), and Wiki Engine (`CorpDock Dual-Source` / `DeepWiki-Open`)
  - **Toggleable Workspace Modules (`常规与模块显示`)**: Admins/users can live-toggle visibility of `应用广场`, `企业 Wiki`, `产物`, `自动化`, `工具箱` and choose default landing view (`新对话` / `应用广场` / `知识库`)
- **WeKnora DocReader (MIT) Sidecar Compose (`docker-compose.docreader.yml`)**:
  - Added ready-to-run sidecar overlay (`wechatopenai/weknora-docreader:latest`, gRPC `:50051`) pre-wired to CorpDock's built-in RustFS S3 storage (`rustfs:9000`)

## [1.1.0] - 2026-12-10

### Added
- **Mainstream Local S3 Object Storage (RustFS Apache-2.0) + One-Click Cloud Switch (`ObjectStore` interface, `drivers/object_store.go`, `api/storage_v11_handlers.go`, `StorageCenterPage.tsx`)**:
  - Added `corpdock-rustfs` (`rustfs/rustfs:latest`, Apache-2.0, multi-arch amd64/arm64, S3 API `:9000` + built-in Web Console `:9001`, ~27 MiB idle RAM) to `docker-compose.yml` for the 4C 16G enterprise single-host stack
  - Built pluggable `S3ObjectStore` (`minio-go/v7` with automatic path-style vs virtual-host DNS lookup per cloud vendor) + `LocalObjectStore` + hot-reloading `DynamicObjectStore` with AES-256-GCM encrypted credentials
  - One-click switch presets & live cross-provider migration (`POST /api/v1/storage/migrate`) across **RustFS / MinIO / Aliyun OSS / Tencent COS / Volcengine TOS / Huawei OBS / AWS S3 / Cloudflare R2 / Local Disk**
  - Transparently wired S3 archiving into KB original uploads (`kb-docs/`), Sandbox output artifacts (`artifacts/`, surviving container reap!), Skill ZIP bundles (`skills/`), and Wiki exports & code repos (`wiki/`)
- **WeKnora-Grade LLM Knowledge Graph + PG17 2-Hop GraphRAG + Pluggable HKUDS/LightRAG (`drivers/graph_v11_engine.go`, `api/graph_v11_handlers.go`, `KBGraphPanel.tsx`, `docker-compose.lightrag.yml`)**:
  - Migration `006_graph_wiki_storage_v11.sql` adds `aliases`, `weight`, `source_chunk_ids`, `extraction_mode` to `kb_entities` / `kb_relations` plus `wiki_spaces`, `wiki_pages`, `wiki_revisions`
  - 15-type LLM deep entity/relation extraction with alias canonicalization & cross-document deduplication (graceful fallback to deterministic rule mode when offline)
  - Genuine PostgreSQL 17 `WITH RECURSIVE` **2-Hop GraphRAG** multi-hop traversal fused directly into `PGKnowledgeEngine.AdvancedSearch` RRF + exposed as built-in Eino tool **`kb_graph_query`**
  - Real pluggable **`HKUDS/LightRAG` REST client** (`/health`, `/documents/text`, `/query`, `/graphs`) + optional `docker-compose.lightrag.yml` sidecar
  - Upgraded `KBGraphPanel.tsx` into a 4-mode workbench: **Interactive Force-Directed SVG Graph Canvas** (zoom, drag, click-to-inspect), Entities/Triples table with manual CRUD, **2-Hop GraphRAG Query Playground**, and LightRAG Plugin Settings
- **Dual-Source Enterprise Living Wiki Center (`drivers/wiki_v11_engine.go`, `api/wiki_v11_handlers.go`, `WikiPage.tsx`, `MermaidDiagram.tsx`)**:
  - **Source 1 — Knowledge Base → Living Wiki** (modeled on Tencent/WeKnora Wiki): 2-stage LLM taxonomy planning + 3-worker parallel synthesis with auto-generated Mermaid diagrams, `[[wikilink]]` bi-directional links + Backlinks, `[1][2]` source citations, **WeKnora Wiki Lint** health diagnostics (broken links, orphans, stubs, stale KB), human-edit protection lock, immutable `wiki_revisions` + 1-click rollback, Sync-to-KB RAG, and ZIP export archived to RustFS
  - **Source 2 — Private Code Repo `.zip` → Private DeepWiki** (modeled on DeepWiki-Open + offline MinishLab Semble): archives private code ZIP to RustFS, runs offline `semble search` inside isolated `--network=none` sandbox, and synthesizes multi-page architecture DeepWiki with Mermaid diagrams & `file:line` references (zero code leaves intranet!)
  - Added built-in Eino agent tools **`wiki_search`** & **`wiki_read_page`** (department RBAC scoped) and live **Mermaid.js SVG rendering** inside both `WikiPage.tsx` and `AgentChatPanel.tsx`
- **Built-in Offline Semble Code Search Tools (`sandbox/Dockerfile`, `server/internal/drivers/semble_tools.go`, `eino_agent.go`)**:
  - Pre-installed MinishLab `semble` (MIT, pure CPU Model2Vec + BM25 + Tree-Sitter) and pre-baked offline dense/sparse weights into `corpdock/sandbox:latest` (`HF_HOME=/opt/semble-hf`, `HF_HUB_OFFLINE=1`), running 100% offline inside `--network=none` sandboxes with **0 MiB** extra idle RAM on `corpdock-server`
  - Added `sandbox_code_search` & `sandbox_find_related` built-in Eino tools + starter **`研发代码审查与沙箱排障专家` (`agent-code-ops`)**
- **Production SPA Upgrade Cache Protection (`web/nginx.conf`)**:
  - Added `Cache-Control: no-cache, no-store` on `index.html` and strict `404` + immutable caching on `/assets/` so container upgrades never serve stale JS hashes

### Verified (v1.1.0 Production Release)
- **4-Container 4C16G Footprint**: `corpdock-postgres` (42.7 MiB) + `corpdock-rustfs` (27.2 MiB) + `corpdock-server` (23.3 MiB) + `corpdock-web` (10.2 MiB) = **~103.3 MiB total idle RAM**
- **All Go Unit Tests Passing (`api`, `crypto`, `drivers`, `gov`, `security`) + 22/22 Live DeepSeek + RustFS + Offline Semble E2E Checks + Chrome DevTools Visual Audit (0 console errors)**

## [1.0.0] - 2026-12-09

### Added
- **Four-Category Model Hub, Unified WorkBuddy Resource Policy Engine & Security Center (`v0.5.0`)**:
  - Migration `005_enterprise_parity_v5.sql` covering 4-category models (`chat` / `embedding` / `rerank` / `vlm`), `resource_policies`, multi-file `skill_files` / `skill_categories` / `skill_usage_logs`, `connectors` v2, `automation_runs`, `custom_commands`, `user_memories`, `embed_channels`, FAQ dedup/anti-match metadata, pure-PG17 `kb_entities` / `kb_relations`, session fork/pin/permission_mode, and trace feedback
  - Exact WorkBuddy precedence policy engine (`gov/policy_engine.go`: `Block > Restrict(intersection) > Scope + Enabled`) with live **权限查询** (`GET /api/v1/policies/evaluate`) across Models, Skills & Connectors
  - **Security Center (`SecurityCenterPage.tsx`)**: high-risk skill install gate, default permission mode, file backup toggle, output **DLP sensitive data redaction** (`RedactSensitiveText`), and cross-session memory toggle
- **Enterprise Skills 2.0 (`v0.6.0`)**:
  - Multi-file Skill bundles (`SKILL.md`, `manifest.yaml`, `scripts/`, `references/`, `assets/`), safe ZIP import/export with Zip-Slip & size/count guards, **10-rule static security scanner** (`gov/skill_scanner.go`) with risk override + mandatory audit + `.md`/`.json` scan report download
  - 6-Tab `SkillsPage.tsx` (Skill List + Multi-file IDE modal + Security Scan modal + Featured Skills + 2-level Categories + Policy Engine + Usage Analytics & UTF-8 BOM CSV export)
  - Real Docker Sandbox skill mounting at `/workspace/skills/<slug>/` + `skill_read_file` Eino tool + real invoke logging
- **WorkBuddy Deep Parity & WeKnora Web Embed (`v0.7.0`)**:
  - **Connectors 2.0 (`ConnectorsPage.tsx`)**: 3-step creation wizard, enterprise gateway route preview (`/gateway/mcp/<slug>`), policy engine, usage stats, and Credentials 2.0 delete
  - **Automations 2.0 & Signed Webhooks (`AutomationsPage.tsx`, `gov/webhook.go`)**: visual cron presets, `automation_runs` history drawer with Trace deep-links, and HMAC-SHA256 signed `X-Webhook-Signature` event delivery with SSRF guard
  - **Custom `/` Commands & Cross-Session Long-Term Memory (`CommandsMemoryPage.tsx`)**: `/` slash prompt templates with KB bindings + per-user cross-session memories auto-injected into Eino prompt + `memory_save` tool + "Import from ChatGPT/Claude/DeepSeek" migration wizard + JSON export
  - **WeKnora-Style Web Embed Channels (`EmbedWidgetView.tsx`, `/embed/{id}`)**: server-locked Agent ID, `em_` publish token auth & rotation, per-minute sliding-window rate limiter, one-click `<iframe>` embed code copy, and standalone chat widget
- **Deep WeKnora RAG Power-Ups (`v0.8.0`)**:
  - **Dedicated FAQ Workbench (`KBFAQWorkbench.tsx`)**: `standard_question`, `similar_questions[]`, **`negative_questions[]` exact anti-match suppression (never embedded into vectors!)**, SHA-256 content-hash dedup (`409 Conflict` + `dry_run` batch preview), and UTF-8 BOM CSV/JSON export
  - **SSRF-Safe Web URL Import (`POST .../import-url`)**, Document Tags & Tag-Filtered Search, **One-Click Re-Chunk with custom separator**, **Neighbor Chunk Context Expansion (`#k±1`)**, and **Multi-Turn Query Rewriter** (`RewriteFollowUpQuery`)
  - **Pure-PG17 Lightweight Knowledge Graph (`KBGraphPanel.tsx`)**: deterministic entity & relation triple extraction stored directly in PostgreSQL 17 (`kb_entities` / `kb_relations`) with zero Neo4j overhead
- **Flagship Chat Workbench & Employee Portal (`v0.9.0` → `v1.0.0`)**:
  - **Employee AI App Store (`EmployeePortalPage.tsx`)**: department-filtered published Agents, Featured Skills carousel, and team `/` commands quick-launch
  - **Flagship `AgentChatPanel.tsx` & `ChatWorkbench.tsx`**: `@` mention popover (`@知识库/@文档/@技能`), `/` slash command picker, Default-Safe vs Full-Access permission mode toggle, clickable `[1][2]` **Citation Source Side-Drawer**, Session **Fork / Rewind / Pin / Cross-Session Search / Export Markdown**, **Save Answer to Knowledge Base**, **👍/👎 Feedback** persisted to `traces`, and syntax-highlighted **Artifact Text/Code Preview** (`GET /api/v1/artifacts/{id}/preview`)

### Verified (v1.0.0 Production Release)
- **3-Container Low-Memory Footprint**: `corpdock-postgres` (38.4 MiB) + `corpdock-server` (10.2 MiB) + `corpdock-web` (9.7 MiB) = **~58.3 MiB total idle RAM**
- **17 Go Unit Tests + 26/26 Live E2E Tests (real `deepseek-v4-flash-0731` + real Docker Sandbox) + 12-Page Chrome DevTools Visual Audit (0 console errors)**

## [0.4.0] - 2026-12-09

### Added
- **Enterprise-Grade Agentic RAG Engine (`server/internal/drivers/rag_chunker.go`, `rag_reranker.go`, `pg_knowledge.go`)**:
  - **Header-Aware Overlapping Markdown Chunker**: Tracks `# / ## / ###` heading hierarchy breadcrumbs (`heading_path`), configurable `chunk_size` & `chunk_overlap`, plus automatic document TOC (`headings`) and summary extraction
  - **PostgreSQL 17 `pg_trgm` Chinese Hybrid Retrieval + RRF + WeKnora-style MMR Diversity**: Migration `004_enterprise_rag_v4.sql` enables `pg_trgm` with GIN trigram index on `kb_chunks.content`, fusing 1024d `pgvector` cosine + `word_similarity` via weighted RRF (`k=60`), applying FAQ `1.25x` priority boost, threshold auto-degradation (`0.7x` floor), and bilingual Jaccard MMR deduplication (`lambda=0.7`)
  - **Agentic RAG Tool Trio in CloudWeGo Eino (`eino_agent.go`)**: Agents autonomously compose `kb_list_docs` (directory + TOC overview), `kb_search` (hybrid RRF/MMR with `[1][2]` citations), and `kb_read_doc` (paginated full-document reading), all strictly scoped by SQL department RBAC ∩ Agent `kb_ids`
  - **Pluggable External Rerank API & Real RAGFlow REST Adapter (`ragflow_knowledge.go`)**: Supports SiliconFlow / Alibaba Bailian / Jina / vLLM `/rerank` endpoints and hot-swappable external RAGFlow `ListDatasets` + `Retrieve` with AES-256-GCM encrypted key storage and per-KB `external_dataset_id` mapping
  - **FAQ Structured Batch Import & Chunk Lifecycle APIs (`rag_v4_handlers.go`)**: CSV & `Q:/A:` Markdown batch import, chunk inspection/inline editing with automatic 1024d re-embedding, chunk enable/disable/delete, live chunk preview debugger (`POST /api/v1/rag/chunk-preview`), and seeded `kb-faq` enterprise FAQ base
- **4-Tab WeKnora+WorkBuddy Knowledge Workbench (`web/src/components/KnowledgePage.tsx`)**:
  - Tab 1 (`文档与切片`): Upload binary docs / paste Markdown / batch import FAQ + full-screen **Chunk Inspector modal** (inline edit + auto re-embed, toggle, delete)
  - Tab 2 (`召回与 RBAC 调试台`): Department simulator, retrieval mode, vector/keyword weight & threshold sliders, MMR/Rerank toggles, and per-hit score breakdown (`vector_score`, `keyword_score`, `rrf_score`, `faq_boosted`)
  - Tab 3 (`切片与检索配置`): Per-KB chunking/retrieval/RBAC settings paired with live **Chunk Preview Debugger** showing extracted TOC & `# heading` breadcrumbs
  - Tab 4 (`Rerank 与 RAGFlow 插件`): Global Rerank & RAGFlow configuration with live connectivity test & Dataset discovery

### Security & Hardening
- **SSRF Protection (`server/internal/security/url_guard.go`)**: Added `ValidateExternalURL` / `NewSafeHTTPClient` (blocking private/loopback/DNS-rebinding for agent `web_fetch`) and `ValidateServiceEndpointURL` (instant `<1ms` block of AWS/GCP/Azure `169.254.169.254` and Alibaba Cloud `100.100.100.200` metadata endpoints on Rerank/RAGFlow plugin routes while permitting enterprise self-hosted LAN services)
- **Sandbox Memory & Escape Guards (`docker_sandbox.go`)**: Added background `IdleSweeper` (15m TTL), startup `OrphanReaper`, and symlink-escape-safe `safeJoinNoSymlink`
- **Long-Conversation Auto-Compaction (`eino_agent.go`)**: Automatic context summarization + rolling window when multi-turn session history exceeds threshold
- **3-Container Low-Memory Footprint**: Full production stack (`corpdock-postgres` + `corpdock-server` + `corpdock-web`) idles at **~61 MiB total RAM**, easily deployable on 2C4G SMB hosts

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
