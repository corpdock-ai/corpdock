# Changelog

All notable changes to **CorpDock（企坞）** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

> **Versioning Policy (`0.x.y`)**: Prior to `v1.0.0` GA (after M2 Feishu/DingTalk/WeCom IM adapters and production soak), all releases follow disciplined `0.1.x` / `0.2.x` pre-1.0 semantic versioning.

## [Unreleased]

### Added
- **内置部门 RBAC 企业级 CorpDock MCP Server（`POST/GET /api/v1/mcp`，对标 WeKnora / WorkBuddy）**：
  - 新增 [`mcp_server_handlers.go`](./server/internal/api/mcp_server_handlers.go) 与单测 [`mcp_server_handlers_test.go`](./server/internal/api/mcp_server_handlers_test.go)，以标准 Streamable HTTP JSON-RPC 2.0（兼容 `2026-07-28` / `2025-11-25`）向 Cursor、Claude Desktop、WorkBuddy 等外部客户端暴露 5 个受部门权限硬隔离保护的工具（`corpdock_list_knowledge_bases`、`corpdock_kb_search`、`corpdock_kb_read_document`、`corpdock_wiki_search`、`corpdock_graph_query`），支持企业 API Key（`cd_sk_...`）与用户 JWT 双重鉴权。
  - 在 [`ApiGatewayPanel.tsx`](./web/src/components/ApiGatewayPanel.tsx) 新增「MCP Server」接入配置页签与一键「测 MCP」连通探针，并在 [`SettingsModal.tsx`](./web/src/components/SettingsModal.tsx) 将入口更名为「API 与 MCP 服务」。
- **WorkBuddy「纯问答只读模式（Ask）」、全局后台任务队列中心与对话附件免沙箱直读（`eino_agent.go` / `agent_tools_v2.go` / `AgentChatPanel.tsx` / `NotificationBell.tsx` / `EmbedWidgetView.tsx`）**：
  - 在对话输入区与 `/` 斜杠指令新增 `ask`（问答模式：`问答 | 规划 | 确认 | 智能 | 全权`），后端对一切写操作、沙箱命令与外部 MCP 强制硬拦截（`ask_readonly_blocked`），并对齐 `/ask` 与 `/confirm` 全站菜单与快捷键提示。
  - 上传至对话的 PDF/Word/Excel/PPT/CSV/Markdown/HTML/EPUB/XMind/EML 附件自动经 `DocReader` 解析落盘（`/workspace/uploads/*.parsed.md` + RustFS `chat-attachments/`），小文档自动注入本轮上下文、大文档暴露零沙箱只读工具 `read_chat_attachment`（内置右路工具集达 `36` 项），无 Docker 沙箱即可精准问答附件。
  - 在顶栏 [`NotificationBell.tsx`](./web/src/components/NotificationBell.tsx) 内嵌「后台任务」实时队列标签（对接 `GET /api/v1/jobs`，运行中显示动态徽标），零额外顶栏占位；为 [`EmbedWidgetView.tsx`](./web/src/components/EmbedWidgetView.tsx) 补齐 `localStorage` 会话持久化、「新对话」重置与自动滚动。
- **WeKnora 级 RAG 运营与调优闭环（`KnowledgePage.tsx` / `KBImageGalleryPanel.tsx` / `AgentChatPanel.tsx` / `rag_v4_handlers.go` / `rag_v8_handlers.go` / `enterprise_innovations_handlers.go`）**：
  - **零停机原子重解析与图集纠偏重向量化**：[`rag_v2_pipeline.go`](./server/internal/drivers/rag_v2_pipeline.go) 重解析改为单事务原子替换切片（实测并发检索 0 掉底）；[`KBImageGalleryPanel.tsx`](./web/src/components/KBImageGalleryPanel.tsx) 新增按 `P.<N>` PDF 页码排序与管理员 Lightbox 内联「纠偏图注」编辑（保存立即重算 1024 维 `BAAI/bge-m3` 向量生效）。
  - **对话一键沉淀 FAQ 飞轮 + 知识盲区自动消解 + 手动补增切片**：新增 `POST /api/v1/knowledge-bases/{id}/documents/{docId}/chunks`（`dept_admin`+，立即向量化）与切片浏览器「+ 补增切片」表单；对话「存至知识库」弹窗支持一键切换「沉淀为标准 FAQ（问答飞轮）」并自动带入上一轮提问；[`handleKnowledgeGaps`](./server/internal/api/enterprise_innovations_handlers.go) 自动排除本部门可见库已有启用 FAQ 的已修复盲区，补录后实时消解。
  - **检索调试台全面升级**：新增多选「按指定文档限定 (`doc_ids`)」、单条命中「屏蔽此切片」、一键「对比无精排 A/B」Top-3 排名变化差异卡、一键「加入评测集」沉淀回归用例，以及「实时分段预览调试器」直接载入本库真实文档预览切片与父子块标识。
- **WorkBuddy 模型绑定助手透视、展示排序与企业级交付导出（`ModelsPage.tsx` / `RichMarkdown.tsx` / `MermaidDiagram.tsx`）**：
  - [`ModelsPage.tsx`](./web/src/components/ModelsPage.tsx) 卡片展示「绑定 N 助手」徽章（悬浮查看具体绑定助手名单，删除时精准预警影响范围），并接通 `PUT /api/v1/models/reorder` 支持卡片菜单「上移排序 / 下移排序」。
  - [`RichMarkdown.tsx`](./web/src/components/RichMarkdown.tsx) Markdown 表格工具栏新增防公式注入的 UTF-8 BOM「导出 CSV」按钮，[`MermaidDiagram.tsx`](./web/src/components/MermaidDiagram.tsx) 新增一键「下载 SVG 图表」。
- **纯 Go OOXML `.pptx` 容错降级解析器与精排 429 短熔断器（`markdown_normalize.go` / `weknora_docreader.go` / `rag_v2_pipeline.go`）**：
  - 新增零外部依赖的纯 Go `ParsePPTXToMarkdown`（按页序提取正文与演讲备注，内置 32 MiB 解压防炸弹保护），当 DocReader MarkItDown 遇非标准/WPS/Keynote `.pptx` 失败时自动无损降级并完整记录 `parser_trace` 回退原因。
  - 为远端 Cross-Encoder 精排增加按端点+模型粒度的 **8 秒 HTTP 429 冷却短熔断器**（`checkRerankCooldown` / `tripRerankCooldown`），高并发触发上游 TPM 限流时 0ms 快速切回 `local-composite` 避免连续撞墙，冷却后自动恢复远端精排。
- **评测体系 10 倍量级扩容：40 套内置基准（3,212 篇文档 / 2,641 道 QA 用例）与 `make eval-xl`（`benchmarks/build_xl_datasets.py` / `benchmarks/datasets/*_xl.json` / `benchmarks/registry.json` / `Makefile`）**：
  - 新增 10 套大规模 XL 权威基准并纳入 Web 控制台「`xl_scale` 超大规模压测」分组及 BEIR/MTEB SciFact 竞品对照：`cmrc2018_zh_xl`（248 题）、`squad_v2_refusal_xl`（250 题）、`pubmedqa_bio_xl`（200 题）、`scifact_ir_xl`（200 题 / 337 篇，实测检索 91.5% 领先开源基线 72%–82%）、`financebench_full_150_xl`（150 题 / 84 份美股 10-K）、`convfinqa_xl`（200 题 / 200 份 S&P 500 独立可解年报）、`hotpotqa_multihop_xl`（200 题 / 499 篇）、`twowiki_multihop_xl`（200 题 / 468 篇）、`enterprise_haystack_500_xl`（500 篇大海捞针）、`bilingual_mixed_300_xl`（300 篇中英混排）；内置评测集由 30 套扩容至 **40 套**，文档总量 `374 → 3,212`（`8.6x`），用例总量 `493 → 2,641`（核心集 `10x–15x`）。
  - 新增 `make eval-xl` 快捷指令，并在 CLI (`runner.py`) 与纯 Go 控制台引擎 (`benchmark_runner.go`) 落地 6 并发入库与 4 并发用例执行，显著压缩千级用例压测耗时。
- **全站 HTTP-LAN 安全剪贴板底座 `copyTextReliable`（`web/src/lib/clipboard.ts` / `web/tests/clipboard.test.ts`）**：
  - 统一替换全站 `web/src/` 中全部 28+ 处直调 `navigator.clipboard.writeText` 为支持内网 HTTP 回退的安全实现（前端单测提升至 **`137 / 137`**），彻底消除内网 HTTP 部署下点击复制按钮崩溃或静默失败问题。
- **模型级多渠道容灾与熔断配置（`model_failover.go` / `ModelsPage.tsx`）**：
  - 支持为单个模型配置多个上游渠道（主备渠道可指向同模型不同中转或异构备选模型），连续故障自动熔断切换至健康备选渠道并在冷却后半开探测恢复。
- **系统基准评测管理中心与纯 Go 一键批量压测引擎（`benchmark_runner.go` / `BenchmarkHistoryPanel.tsx` / `EvalWorkbench.tsx` / `docker-compose.yml`）**：
  - 新增纯 Go 进程内一键批量评测后端（`GET /api/v1/benchmarks/suites`、`POST /api/v1/benchmarks/run-batch`、`GET /api/v1/benchmarks/batch-jobs`、`POST /api/v1/benchmarks/batch-jobs/{id}/cancel`），复用持久化 `async_jobs`（`job_type='benchmark_batch'`）实现 F5 刷新不断线、随时可中止与 `defer` 自动清理临时知识库及评测会话；通过 `docker-compose.yml` 只读挂载 `./benchmarks:/app/benchmarks:ro`。
  - 升级「工具箱 → 效果评测 → 系统基准评测管理与对比」专属管理页：支持 6 个预设分组一键勾选、单集/多选启动（支持 `retrieval`/`e2e`、解析引擎切换与用例截断）、实时进度条与中止、**9 项主流开源基准竞品横向对照表**（FinanceBench、MMLongBench-Doc、MultiHop-RAG/HotpotQA、LegalBench-RAG、CMRC/DRCD/RGB、PubMedQA、RAGBench-TechQA、FinQA/TAT-QA、arXiv 学术长论文与公式表格）、失败用例一键筛选详情弹窗与异常权限提示。
  - 将 [`benchmarks/`](./benchmarks/README.md) 扩充至 **30 套内置一键可跑基准评测集**（覆盖 **39 份公开复杂 PDF**），新增 10 套权威基准：`legal_contract_rag`、`pubmedqa_bio_en`（HuggingFace `qiaojin/PubMedQA`）、`twowiki_multihop`（HuggingFace `framolfese/2WikiMultihopQA`）、`multihop_rag_news`（MultiHop-RAG 跨报道时序推理）、`rag_adversarial_stress`（企业级 5 类对抗陷阱）、`code_api_docs_rag`（RAGBench-TechQA 排障）、`finqa_zh_reports`（FinQA-ZH 中文年报计算）、`complex_pdf_tech_specs`（arXiv DeepSeek-R1 86 页 + IBM Docling 9 页）、`complex_pdf_graphrag_qwen`（Microsoft GraphRAG 26 页 + Qwen2.5）、`complex_pdf_rag_surveys`（ICLR 2024 Self-RAG 30 页 + RAPTOR 23 页）。
- **持久化后台异步任务引擎与防重并发机制（`026_async_jobs.sql` / `async_jobs.go` / `KBGraphPanel.tsx` / `WikiPage.tsx` / `KnowledgePage.tsx`）**：
  - 新增 PostgreSQL 持久化任务表 `async_jobs` 与统一查询/附着 API（`GET /api/v1/jobs`、`GET /api/v1/jobs/{id}`），使 **知识图谱抽取**、**Living Wiki 生成** 与 **知识库重算向量化（`POST /api/v1/knowledge-bases/reindex?async=true`）** 全部转为 F5 刷新不中断的后台持久任务，并在页面顶部实时展示阶段进度条与重连状态。
  - 引入 `asyncJobStartMu` 进程内互斥锁消除快速双击创建重复异步任务的 TOCTOU 竞态，并在 `GET /api/v1/jobs`、`POST /api/v1/knowledge-bases/reindex` 与 `GET .../reindex/status` 上强制执行超管/部门级 RBAC 隔离。
- **GraphRAG 2-Hop 融合检索、Wiki 双向同步与 20 套内置多领域复杂 PDF 评测库**：
  - `QueryGraph2Hop` 引入图谱命中加权融合重排与 `GraphSummary` 结构化关系摘要注入；Living Wiki 生成完毕自动触发 `SyncSpaceToLinkedKB` 并给予 `wiki_page` 1.3x 检索加权，20 篇高难度跨文档多跳基准实测平均端到端响应提速 **`-33.8%`**（3 跳 SLA 联合查询提速 **`-51.1%`**）。
  - 扩充 [`benchmarks/`](./benchmarks/README.md) 至 **20 套内置一键可跑评测集**（覆盖 33 份公开复杂 PDF：7 份世界 500 强 SEC 10-K 年报、Pew Research 信息图报告、SlideShare 视觉演示稿、256 页硬件/设备维修手册、82MB GPT-4V 报告、196 页中文《南瓜书》、122 页中国信通院中文 AI 白皮书、ACL 2023 论文及 41 页扫描件），支持 `builtin` / `mineru_cloud` / `opendataloader` / `markitdown` 四引擎同口径对比留痕。
- **仓库内置标准化 RAG 与复杂 PDF 自动化评测体系（`benchmarks/` + `benchmark_runs` 持久化表 + 可视化对比面板）**：
  - 新增数据库迁移 [`025_benchmark_runs.sql`](./server/internal/db/migrations/025_benchmark_runs.sql) 与 REST API [`benchmark_handlers.go`](./server/internal/api/benchmark_handlers.go)（`GET/POST/DELETE /api/v1/benchmarks/runs`、同口径 `mode=retrieval|e2e` 跨数据集 A/B 对比矩阵 `/compare`、汇总 `/summary`），支持模型/Embedding 切换前后长期留痕与量化复盘。
  - 新增前端「工具箱 → 效果评测 → RAG / Embedding 基准对比历史 (DB)」[`BenchmarkHistoryPanel.tsx`](./web/src/components/BenchmarkHistoryPanel.tsx)（KPI 卡片、按 Embedding/标签 + 同口径模式筛选的确定性排序对比表、数据集筛选、一键导出对比 Markdown 报告 [`benchmarkReport.ts`](./web/src/lib/benchmarkReport.ts)）。

### Changed
- **RAG 引擎并发入库、精排算法与前端瘦身（`rag_v2_pipeline.go` / `pg_knowledge.go` / `AssetsPage.tsx` / `EnterprisePage.tsx` / `AgentChatPanel.tsx`）**：
  - `embedBatchedSafe` 升级为有界 **4 路并发分批向量化**（`batchSize=32`），4,192 切片 SEC 10-K 年报入库耗时由 `159.8s → 121.2s–126.2s`（**`-21%`**）；本地兜底重排升级为 **Robertson/Lucene BM25-IDF 候选池加权 + 短字母缩写+数字家族词边界匹配**（如 `TET` 命中 `Tet1/Tet2` 且不误匹配 `state`），配合后置 **显式文件名亲和加权（`applyExplicitFilenameAffinity`）** 与纯字母连字符复合词拆词（严格保护下划线文件名/代码标识符）：`scifact_ir_xl` 检索 `89.0% → 91.5%`（MRR `+8.0pp`）、`convfinqa_xl` **`100.0% (200/200，MRR 99.4%)`**、`financebench_full_150_xl` 峰值 **`100.0% (150/150，MRR 95.1%)`**、`enterprise_haystack_500_xl` **`100.0% (200/200)`**。
  - **大刀阔斧裁剪 `-1,049 行` 历史死代码**：清理 `AssetsPage.tsx`（`-724 行`，打包体积 **`49.63 kB → 32.88 kB`，`-33.8%`**）与 `EnterprisePage.tsx`（`-292 行`，**`85.10 kB → 78.03 kB`，`-8.3%`**）的废弃遗留代码；全站消除最后 3 处浏览器原生 `window.confirm` 弹窗统一改用 Ant Design `modal.confirm`。
  - 对话区 `@ 资料` 选择器支持打开时实时拉取最新文档（`LIMIT 200`，自动排除 `doc_type='faq'` 虚拟容器）并展示所属知识库副标题；输入框未发送草稿自动按 `sessionStorage` 持久化，切换页面不丢稿。
- **RAG 检索与批量入库全链路提速（`028_perf_indexes_cleanup.sql` / `pg_knowledge.go` / `rag_v2_pipeline.go` / `rag_reranker.go` / `agent_grounding_compaction.go`）**：
  - 解锁 PostgreSQL 17 `pgvector` HNSW 索引扫描（`ORDER BY c.embedding <=> $1::vector ASC` 配合 `hnsw.iterative_scan=strict_order`），新增局部索引 `idx_kb_chunks_kb_enabled` 并清理重复索引 `idx_sessions_user_pin_upd`；将混合检索 Leg 1（向量）+ Leg 2（全文/三元组）+ Leg 3（GraphRAG）改为真并发执行；新增文件名词干加权与高区分度词元优先抽取（上限 16 词），批量入库改用 `pgx.Batch` 管道化写入；在 10 套 XL 2,148 题严格 A/B 实测中，检索通过率 `97.35% → 98.88%`、宏平均 MRR `92.18% → 94.86%`、宏平均延迟 **`445.8ms → 309.5ms`（`-30.6%`）**（`cmrc2018_zh_xl` `-69.6%`、`hotpotqa_multihop_xl` `-66.5%`），500 文档 30 并发混合检索实测 **`38.4 QPS` / 0 错误**。
  - 在 `FormatGroundingGuidance` 细化是非核验直答、明确「暂无/无」事实引用、财务定量推演与跨文档多跳桥接第 2 跳强制追查规则，5 套核心/对抗/多跳 E2E 严格 A/B 净提分 **`+9.4%`**（`rag_adversarial_stress` 升至 **`100.0% (16/16)`**、`hotpotqa_multihop` 升至 **`90.0%`**、`financebench_full_150_xl` 升至 **`86.7%`**）。
- **多模态复杂 PDF 解析与 VLM 抽图质量全面升级（`docker-compose.yml` / `weknora_docreader.go` / `multimodal_v2.go` / `agent_grounding_compaction.go`）**：
  - 在 `docker-compose.yml` 放宽 `DOCREADER_PDF_EMBED_MAX_IMAGES=200` 与 `100MB` gRPC 负载上限，突破超长图集 PDF（如 166 页 GPT-4V 报告、151 页硬件手册）早期抽图截断瓶颈。
  - 引入基于 SHA-256 的重复图标去重、50% 位置分层 + 50% 全局重要度混合抽图、Figure 1 / 架构图 2.2x 优先加权、默认 VLM 配额提升至 `32` 张（纯扫描件/图片型 PDF 自动按比例放宽至 `48` 张），并升级 VLM 提示词同步忠实转录表格数值与关键视觉属性（颜色/状态/标识）。
  - 去除正文行内已回插 `> [图注]` 的重复文末 VLM 附录副本（保留独立画廊图文切片），幻灯片类 PDF 切片冗余直降 **`-34.3%`**；补齐中英双语锁定（`isEnglishDominantPrompt`）与双语 VLM 名词注记。
- **7 大主模块功能精简、Wiki 100/100 质量打磨与交互体验升级**：
  - 裁撤无后端依赖的空壳入口与视觉噪音：移除知识库新建向导中无效的音频/对象存储空标签与未配置 `LightRAG`/`RAGFlow` 占位项、合并「业务技能」子页签为 4 栏、移除应用广场空置快捷指令卡，并在 [`Pagination.tsx`](./web/src/components/ui/Pagination.tsx) 单页数据时自动隐藏无效禁用分页条；为 [`SkillsPage.tsx`](./web/src/components/SkillsPage.tsx) 图标按钮补齐无障碍 `aria-label`。
  - 强化 Living Wiki 质量引擎（`NormalizeGeneratedWikiLinks` 链接规范化、110s 大纲规划超时、陈旧 AI 页自动剪枝、排除 `wiki_sync` 误报），Wiki Lint 健康分从 `7/100` 稳定提升至 **`100/100`**；升级 Wiki PDF/HTML 导出为完整排版正文 + 内联矢量 Mermaid 图表；修正定时任务成功率口径并补齐 3 秒运行态实时轮询。
- **默认向量模型兼容国产免费 `BAAI/bge-m3`（1024 维 · 8192 上下文）与多模态入库提速**：
  - 修复硅基流动 `BAAI/bge-m3` 不接受显式 `dimensions` 参数及超 8192 token 报错问题，并在 `pg_knowledge.go`、`rag_v2_pipeline.go`、`rag_v8_weknora.go` 落地输入安全截断 + 二分容错分批向量化（`embedBatchedSafe`），同时支持按知识库维度路由 `resolveEmbeddingForKB` 与一键重算同步更新 `knowledge_bases.embedding_model`。
  - `ImportFAQ` 与 `UpdateChunkContent` 全面切至知识库专属 Embedding 与 24 条分批容错向量化，消除超 64 条 FAQ 批量导入触发上游 batch 上限的问题。

### Fixed
- **Round 9 多模态 PDF 稳健性、防假性拒答、安全权限与前端细节修复（`weknora_docreader.go` / `agent_grounding_compaction.go` / `router.go` / `KnowledgePage.tsx` / `AgentChatPanel.tsx`）**：
  - **多模态幻灯片 VLM 限流防丢页**：将 `weknora_docreader.go` VLM 并发由 `6` 路收窄至 `3` 路并加装单图 `55s` 超时 + 瞬时失败退避重试 1 次（文本型 `180s` / 图片扫描型 `270s` 阶段预算），B 站 27 页财报 PPT 切片由 `74 → 103` 片、`complex_pdf_formulas` 全链路 E2E 由 `87.5% → 95.8% (23/24)`（MRR `+10.2pp`，耗时腰斩 `-49.5%`）、112 页纯视觉 SlideShare PPT 检索 **`100.0% (15/15)`** / 端到端 **`93.3% (14/15)`**。
  - **消除 Agent 假性拒答自问自答前缀**：移除 `FormatGroundingGuidance` 中引发“粉红大象效应”的英文拒答字面例句并改为纯正向直答约束，`complex_pdf_financebench_10k` 全链路 E2E 由 `92.9% → 100.0% (14/14，耗时 -29.6%)`、`complex_pdf_rag_surveys` 全链路 E2E 由 `92.9% → 100.0% (14/14，耗时 -22.1%)`。
  - **安全与体验修复**：封堵聊天 `scoped_doc_ids` 跨部门 IDOR（返回 `403`）；修复附带文档空文本无法发送、`KnowledgePage` 实时切片预览 `indexed` 状态过滤与 `ChunkUnit.index`/字符数字段对齐、`extractKeywords` 误拆下划线文件名等缺陷。
- **Round 8 全链路排雷：精排超长查询 400、上游 `<original_code_invoke>` 伪工具泄漏、多图 PDF VLM 超时预算、内存泄漏、僵尸文档与全站 13 页静默按钮清零（`rag_v2_pipeline.go` / `rag_reranker.go` / `agent_resilience.go` / `weknora_docreader.go` / `chunker_v2.go` / `export_diag_handlers.go` / `v3_handlers.go` / `workbuddy_v7_handlers.go` / `billing.go` / `run_hub.go` / `nginx.conf` / `web/src/components/*`）**：
  - **RAG 精排与重型 PDF 稳定性**：修复 `CompositeReranker` 与 `rag_reranker.go` 未对超长查询做 UTF-8 rune 安全截断导致 `BAAI/bge-reranker-v2-m3` 触发 `HTTP 400` 降级的问题；为 `weknora_docreader.go` 多图 VLM 描述增加单图 45s 超时与阶段总预算（文本型 PDF 120s / 扫描件 210s），彻底解决 16.4MB / 233 图重型论文因个别 VLM 挂起拖垮整份入库的问题（`complex_pdf_formulas` E2E 通过率 `75.0% → 87.5%`，入库耗时 `-47.7%`）；加固 `chunker_v2.go` 多级长标题（>140 runes）前不产生孤立空标题切片。
  - **伪 XML 工具标签全格式恢复**：扩展 `ParseLeakedDSMLToolCalls`、`ContainsStreamingPseudoToolMarker` 与 `StripLeakedPseudoToolMarkup` 覆盖上游中转偶发泄漏的 `<original_code_invoke><name>...</name><parameter ...>`、`< calls will be here >` 与 `<tool_call>{...}</tool_call>` JSON 格式（`finqa_zh_reports` E2E 即时由 `90.9% → 100.0% (11/11)`）。
  - **后端安全、内存有界与僵尸记录清零**：为 `embedRateBuckets` 补齐 4,096 桶上限防公网 IP 内存泄漏，为 `BillingEngine.alertSent` 清理过期冷却键，为 `RunHub.Start` 广播协程加装 `recover()`；收紧 `⌘K` 全局搜索产物越权条件并统一对 `handleGlobalSearch` / Traces / FAQ 全部 `ILIKE` 查询做 `%`/`_`/`\` 转义；为 6 处知识库文档入库/重解析路径加装基于 `context.WithoutCancel` 的失败自动回滚/标记 `failed` 机制，彻底杜绝僵尸 `status='indexing'` 记录与孤儿对象存储文件；消除 `nginx.conf` 与 Go 网关重复输出 `X-Content-Type-Options` / `Referrer-Policy` / `Permissions-Policy` 安全响应头。
  - **全前端 13 大核心页面 28 处静默按钮与 `fetch` 容错补全**：统一为 `EnterprisePage`（含「新建嵌入渠道」自动聚焦提示）、`KBGraphPanel`、`EvalWorkbench`、`DataSourcesPanel`、`SkillsPage`、`WikiPage`、`KnowledgePage`、`TracesPage`、`AgentsWorkbench`、`CommandsMemoryPage`、`AssetsPage`、`ExecutiveDashboardPage`、`KBGapRadarDrawer`、`EmbedWidgetView`、`StorageCenterPage` 补齐空值校验提示、异常 `try/catch` 反馈及 `⌘/Ctrl + Enter` 检索快捷键。
- **安全 RBAC、后端稳定性、并发防崩溃、UTF-8 截断与幽灵审批单全量加固（`server/internal/`）**：
  - **RBAC 与连接池**：收紧 `POST /api/v1/parser/test` 为 `super_admin` 专属，为 `/api/v1/benchmarks/` 补齐中央 `dept_admin` 路由鉴权规则并新增 `rbac_guard_test.go` 回归单测；消除 13 处热路径每请求新建 `&http.Client{}` 与 MCP 客户端连接池泄漏，补齐 `http.NewRequestWithContext` 空指针判空。
  - **防崩溃、防 OOM 与瞬时限流重试**：为全部后台独立协程（`async_jobs.go`、`eino_agent.go`、`observability/tracer.go`、`gov/im_outbound.go`、`scheduler.go`、`openai_gateway_handlers.go` 等）补齐 `recover()` 防进程崩毁与失败态落库；为 docreader HTTP（32MB）与 Wiki 代码 ZIP（64MB）加装读取上限防 OOM；补齐 Rerank HTTP 429 与硅基流动短文本瞬时 `code 20015` 单次退避重试。
  - **UTF-8 字符安全与幽灵审批清理**：全面改用 rune 安全截断修复 `model_failover.go`、`skill_scanner.go`、`benchmark_runner.go` 截断中文引发 Postgres `SQLSTATE 22021` 风险；修复删除/批量删除会话或删除 MCP 连接器时未级联取消 `approval_requests` 待审批单导致导航栏角标残留“幽灵待审批”的缺陷；对称修复 Python/Go 评测打分器支持 IR-only E2E 评分且避免误杀合理「No」事实答复。
- **全站 62 组件按钮交互反馈与报错提示全量加固（`web/src/`）**：
  - 逐页审计并修复 `App.tsx`、`AgentChatPanel`、`AgentsWorkbench`、`ApiGatewayPanel`、`AssetsPage`、`AutomationsPage`、`BillingPage`、`CommandsMemoryPage`、`ConnectorsPage`、`EnterprisePage`、`ExecutiveDashboardPage`、`BenchmarkHistoryPanel`、`KBGraphPanel`、`KnowledgePage`、`ModelsPage`、`PolicyManagerPanel`、`SettingsModal`、`SkillsPage`、`StorageCenterPage`、`WikiPage` 等 20+ 核心组件中 60+ 处静默失败、无刷新反馈、无防重提交锁或直调 `navigator.clipboard` 的交互按钮；Live Chrome `1440×900` 全站 25 个视图巡检实现 **`0` 控制台报错、`0` 失败请求（178/178 全 200）、`0` 横向溢出**。
- **P0 DeepSeek DSML 伪工具标签全链路恢复与拦截、DNS 瞬断退避及 UI 交互漏洞修复（`agent_resilience.go` / `eino_agent.go` / `agent_grounding_compaction.go` / `KnowledgePage.tsx` / `ChatWorkbench.tsx`）**：
  - 修复 DeepSeek V4.1 Flash 在多步检索中偶发输出 `<｜｜DSML｜｜ calls>` 伪标签的 P0 缺陷：参考 vLLM/SGLang 方案实现 `ParseLeakedDSMLToolCalls` 无损解析回原生 `schema.ToolCall`、`ContainsStreamingPseudoToolMarker` 流式逐 token 实时拦截，以及 `synthesizeFinalAnswer` / `maxSteps` 收尾清洗兜底（`complex_pdf_visual_infographics` 实测从 `94.4%` 跃升至 **`100.0% (18/18)`**，均耗时 `-36.1%`、P95 `-66.3%`）。
  - 在 `IsRetryableLLMError` 补齐 `no such host` / `server misbehaving` / `network is unreachable` 瞬时 DNS 抖动自动指数退避重试；在 `FormatGroundingGuidance` 补齐 IRCoT 多跳桥接实体追查规则。
  - 修复 [`KnowledgePage.tsx`](./web/src/components/KnowledgePage.tsx) 知识库顶部「概览与运维操作」按钮因 `<Popover><Tooltip>` 嵌套 + 双重触发导致点击无反应的交互缺陷；补齐 [`ChatWorkbench.tsx`](./web/src/components/ChatWorkbench.tsx) 会话置顶/重命名/删除及 [`BenchmarkHistoryPanel.tsx`](./web/src/components/BenchmarkHistoryPanel.tsx) 数据加载的显式错误提示；修正取消不存在批量评测任务时返回准确 HTTP `404`。
- **诚实解析通道回退守卫、知识库级联清理与核心缺陷修复**：
  - `weknora_docreader.go` 在调用 gRPC 前显式预检自部署 `mineru_endpoint` / `paddleocr_vl_url`，杜绝未配置引擎被上游静默伪装成功的问题，清晰回报 `fallback=true`、`fallback_from` 与中文降级原因。
  - 修复 [`enterprise_innovations_handlers.go`](./server/internal/api/enterprise_innovations_handlers.go) `handleExportKBGovernanceCSV` 中两处错误 SQL 列名（`c.document_id` → `c.doc_id`、`d.updated_at` → `d.created_at`）导致治理 CSV 静默导出空表头的 P1 缺陷。
  - 修复 [`rag_v4_handlers.go`](./server/internal/api/rag_v4_handlers.go) 删除知识库时因外键 `ON DELETE SET NULL` 残留孤儿 `source_type='kb'` Wiki 空间并污染全局检索的问题，改为删库前级联删除绑定该库的伴生 Wiki 空间。
  - 放宽 GraphRAG 查询实体召回长度上限（`40 → 200` runes），修复长问题无法命中图谱节点的问题；前端 [`markdownMath.ts`](./web/src/lib/markdownMath.ts) + [`WikiPage.tsx`](./web/src/components/WikiPage.tsx) 修复裸 URL 紧跟中文标点被误吞为坏链接的问题；[`DocumentPreviewDrawer.tsx`](./web/src/components/DocumentPreviewDrawer.tsx) 清理自动摘要中的原始 LaTeX 片段；[`main.tsx`](./web/src/main.tsx) 增加 `vite:preloadError` 懒加载分包版本漂移自动刷新兜底（15s 防循环保护）。
- **超大型复杂 PDF 与 MinerU Cloud / KaTeX 全链路稳定性加固**：
  - `markdown_normalize.go` 新增 `SanitizeExtractedPDFMarkdown`（清除 `pypdf` 控制字符、目录点线与重复页眉噪声）与 `ConvertHTMLTablesToMarkdown`（将 MinerU Cloud 复杂跨行/跨列 HTML `<table>` 100% 转为 GFM 表格）。
  - `mineru_cloud.go` 加固大体积 PDF 上传超时（120s）、ZIP 下载上限（150 MB / 180s）与 HTTP/1.1 无压缩重试及 TLS 1.2 兜底；`multimodal_v2.go` 增加思考型 VLM 输出截断后的简洁降级重试。
  - [`markdownMath.ts`](./web/src/lib/markdownMath.ts) 修复 MinerU 公式中 `\text{Gini_index}` 未转义下划线与 `\textbf{\mathrm{...}}` 导致的 KaTeX 渲染报错，并在 [`RichMarkdown.tsx`](./web/src/components/RichMarkdown.tsx) 开启 KaTeX `strict: false, throwOnError: false` 彻底消除中文数学公式控制台刷屏告警。
  - `enterprise_handlers.go` 改用 `*float64` 保留模型显式 `0.0` 免费定价，防止免费国产模型单价被误写回默认收费值；`wma_handlers.go` 创建知识库时动态读取默认 Embedding 模型不再写死 `text-embedding-3-small`。

### Planned
- External OIDC / SAML 2.0 enterprise IdP federation & multi-workspace tenancy (`v0.2.x`)

## [0.1.214] - 2026-12-15

### Added
- **全新企业级前端设计体系（Ant Design v6 + `@ant-design/x` · MaxKB × WeKnora 冷静企业审美）**：
  - 引入 `antd@6.7.4`、`@ant-design/x@2.10.0` 与 `@ant-design/icons@6.3.4`，新建统一主题底座 [`web/src/theme/antdTheme.tsx`](./web/src/theme/antdTheme.tsx)（`6px` 控件圆角 / `8px` 卡片圆角 / `#F5F6F8` 冷静灰画布 / `#FFFFFF` 卡片与 `#EAECEF` 发丝线边框 / `#0D9468` 企业主色 / 中英日三语 Locale 同步），并新增通用页面骨架 [`PageScaffold.tsx`](./web/src/components/ui/PageScaffold.tsx)（`PageHeader` / `FilterToolbar` / `SurfaceCard`）。
  - 对话核心 [`AgentChatPanel.tsx`](./web/src/components/AgentChatPanel.tsx) 接入 `@ant-design/x` 原生 `Welcome`、`Prompts`、`Think` 组件，同时 100% 完整保留 RunHub SSE 流式编排、HITL 在线改参审批卡、`/compact` ↔ `/uncompact` 无损压缩与 KV-Cache 命中透出。
  - 将「系统管理」后台 [`SettingsModal.tsx`](./web/src/components/SettingsModal.tsx) 从悬浮弹窗全面升级为 **全视口企业级控制台**（左侧分组菜单 + 顶部面包屑 + `ESC` 返回工作台）。

### Changed
- **全站 60+ 页面重设计与旧 CSS 彻底清理（零后端接口破坏）**：
  - 逐页重构主壳层与对话工作台、知识库与团队文档（10 个组件）、应用广场/助手管理/工具箱/定时任务（9 个组件）、经营驾驶舱/组织/计费/安全/追踪（6 个组件）、模型/存储/网关/解析/文件中心（8 个组件）及全部全局弹窗抽屉（15 个组件）；升级 `web/src/components/ui/` 全部基础原语为原生 AntD v6。
  - 重写 [`web/src/index.css`](./web/src/index.css)，全站清零旧版 `.cd-card`、`.cd-card-interactive`、`.cd-eyebrow`、冗余自定义阴影变量、`rounded-2xl`/`rounded-3xl` 嵌套圆角盒及 AntD v5 废弃属性；配置 `@layer theme, base, antd, antdx, components, utilities;` 与 Tailwind v4 样式隔离，并在 [`vite.config.ts`](./web/vite.config.ts) 拆分 `vendor-antd` chunk 与配置 `@ant-design/cssinjs` 去重。
  - 全量重拍并更新 GitHub README 实机界面展示图（`docs/images/readme/spotlight-*.webp`，`1440×900` 实机直出），同步刷新中英文 README 版本徽标与 `131 / 131` 前端单测基线。

### Fixed
- **CSS-in-JS 路由切换侧边栏高度塌陷修复（`antdTheme.tsx` / `vite.config.ts` / `index.css`）**：移除重复嵌套的外层 `ConfigProvider`（统一收敛至单层 `XProvider`）并通过 `resolve.dedupe` 合并 `@ant-design/cssinjs` 实例，根治切路由后 `.ant-menu-item` 高度从 `34px` 塌陷至 `13px` 的问题。
- **实机视觉与稀疏数据鲁棒性打磨（`App.tsx` / `AgentsWorkbench.tsx` / `BillingPage.tsx` / `AutomationsPage.tsx` / `ExecutiveDashboardPage.tsx` / `TracesPage.tsx` / `SkillsPage.tsx`）**：
  - 修复稀疏响应下 `ExecutiveDashboardPage`、`BillingPage`、`AutomationsPage` 的空值异常；
  - 修复 `TracesPage` 将 `status: "ok"` 误标为红点及详情栏空助手名留白的问题；
  - 收紧 `SkillsPage` 表格列宽消除 `1440×900` 横向滚动条；修复 `AgentsWorkbench` 场景预设卡标题折行与 4 卡指标基线对齐；精简 `App.tsx` 重复入口并将初始密码提示条升级为轻量可临时关闭样式。

## [0.1.213] - 2026-12-15

### Added
- **引入 4 大成熟纯 Go 开源库升级多格式解析与中文检索（零 CGO、Alpine 原生兼容）**：
  - **`github.com/xuri/excelize/v2 v2.11.1`**：取代手写 OOXML 解析，完整支持 Excel 合并单元格值向下/向右继承、日期（`yyyy-mm-dd`）/百分比/货币数字样式格式化与公式缓存值提取（`corpdock:xlsx-excelize`）。
  - **`github.com/JohannesKaufmann/html-to-markdown/v2 v2.5.2` + `codeberg.org/readeck/go-readability/v2 v2.1.3`**：重构 `CleanHTMLToMarkdown` 与 `CleanWebPageToMarkdown`，为 `.html`/`.htm` 上传、网页 URL 导入与 `web_fetch` 补齐 Mozilla Readability 正文去噪（剔除侧边栏/导航/广告/脚本）、真实 DOM 表格与围栏代码块转换，并自动清理 VitePress/Docusaurus 标题零宽锚点噪音。
  - **`github.com/go-ego/gse v1.3.3`**：内置纯 Go 中文搜索分词（`LoadDictEmbed("zh_s")` + `CutSearch`）并支持初始化后 `runtime.GC() + debug.FreeOSMemory()` 及时归还解析临时堆（常驻 RSS 直降 `85 MiB`），同时赋能超长中文复合词检索与词序无关的 FAQ 负向排除拦截。
- **新增 5 类结构化多格式原生解析与渠道徽标（`markdown_normalize.go` / `weknora_docreader.go` / `parserLabel.ts` / `KnowledgePage.tsx`）**：
  - 原生支持 `.xmind`（Zen JSON + 旧版 XML 思维导图大纲与备注，`corpdock:xmind-outline`）、`.csv`/`.tsv`（UTF-8/GBK 自动转 GFM Markdown 表格，跨块保留表头，`corpdock:csv-table`）、`.epub`（按 OPF `<spine>` 阅读顺序提取章节，`corpdock:epub-reader`）、`.mhtml`/`.mht`（浏览器网页归档，`corpdock:mhtml-archive`）与 `.eml`（RFC 2047 中文标题解码与邮件正文提取，`corpdock:eml-email`），前端补齐对应中文解析渠道标签与 `Wiki 同步` 徽标。
- **PC 端聊天渲染与输出质量升级（`RichMarkdown.tsx` / `markdownMath.ts` / `agent_grounding_compaction.go`）**：
  - 新增 `preprocessMarkdownMath` 预处理，支持将大模型输出的 `\[...\]` / `\(...\)` 自动转义为 KaTeX 公式，同时保护财报美元金额（如 `$1,577.00 ... $1,699.00`）免被 `remark-math` 误渲染成斜体乱码。
  - 为 PC 端聊天 Markdown 表格新增顶部「复制表格」按钮（一键复制 TSV 直接粘贴至 Excel / 飞书表格）。
  - 在 `FormatGroundingGuidance` 补齐强语言一致性护栏（Strict Language Mirroring），解决多轮中文工具回包后英文提问偶发漂移成中文回复的问题（多跳与长文测试语言漂移降至 `0`）。
- **WeKnora 风格重排前清洗与跨文档多样性（`pg_knowledge.go` / `rag_v2_pipeline.go` / `rag_reranker.go`）**：
  - 新增 `cleanTextForRerank`（剔除 base64/长 URL/表格分隔线噪声）并在送入跨编码器精排前补齐文档标题上下文，提升跨文档辨识度。
  - 新增 `ApplyPerDocDiversityCap` 单文档软上限与保底回填机制，防止超长单文档在多跳场景垄断 Top-K 槽位（`MultiHop-RAG` 全证据召回 `AllEv@10` 提升 `+14.3%` / `+3.5%`）。

### Fixed
- **P0 安全修复：`wiki_read_page` 跨部门越权读取（IDOR）与会话属主加固（`wiki_v11_engine.go` / `eino_agent.go` / `rbac_guard.go` / `wma_handlers.go`）**：
  - 新增 `GetPageScoped` 强制校验 `wiki_spaces.allowed_dept_ids && userDeptIDs`，阻断跨部门通过 Agent 工具参数猜测直接读取私密 Wiki 页面的风险；同步收紧 `canAccessSession` 对空 `ownerID` 会话的放行条件并统一复用至 `handleSessionEvents`。
- **P1 缺陷修复：大批量长文档灌库零重试丢向量（`pg_knowledge.go`）**：
  - 修复 `OpenAICompatEmbedding.embedUncached` 对 `len(texts) > 4` 索引批次误写死 `maxAttempts = 1` 导致上游 429/5xx 限流时整批丢向量的问题，升级为 3 次指数退避重试（尊重 `Retry-After`）并记录告警日志，实测千级长合同/IT 文档批次达 `100%` 向量化。
- **P1 缺陷修复：FAQ 负向排除词序绕过、多工具引用覆盖与 `@资料` 范围泄漏（`rag_v8_weknora.go` / `eino_agent.go` / `agent_tools_v2.go`）**：
  - `MatchesNegativeQuestion` 引入 `gse` 语义实词 100% 覆盖校验（兼顾防词序调换与防近义对误杀），并在 `kb_search` 同时传入 `OriginalQuery`；
  - 新增 `mergeTurnCitations` 合并单轮多次检索/精读产生的引用并补齐 `kb_read_doc` / `kb_grep_chunks` / `kb_chunk_snippet` 的可点击引用徽标，同时在这 3 个工具上强制执行 `req.ScopedDocIDs` 单文档范围隔离。
- **P1 缺陷修复：损坏/截断文件上传误报 500（`v3_handlers.go`）**：
  - 解析失败由 `500 Internal Server Error` 修正为 `422 Unprocessable Entity`（仅在底层服务不可达/超时时返回 `502 Bad Gateway`），Fuzz 压测下 `5xx` 归零。

## [0.1.212] - 2026-12-15

### Added
- **原生多工作表 Excel (`.xlsx`) → 标准 Markdown 表格直出解析器（`markdown_normalize.go` / `weknora_docreader.go` / `parserLabel.ts`）**：零新增外部依赖，纯 Go 标准库解析 OOXML `workbook.xml` / `sharedStrings.xml` / `worksheets/*.xml`，按工作表自动输出 `## 工作表：<SheetName>` 与对齐稀疏列的 GFM Markdown 表格（解析耗时降至 `~1ms`），让 `ChunkerV2` 在 200+ 行超大财务台账上 100% 保留表头且 PC 端文档预览可直接渲染高清表格与工作表目录。
- **反前提翻转与否定词防幻觉护栏（`agent_grounding_compaction.go`）**：在企业级 `FormatGroundingGuidance` 新增「前提与否定词严格核验」规范，强制模型核对时间/世纪、主体对象、数量口径与否定词（如“非燃烧/non-X”与“燃烧/X”），对抗性前提偏差识别率提升至 `100%`。
- **PC 端父子分层切片视图优化（`DocumentPreviewDrawer.tsx` / `KnowledgePage.tsx` / `wma_handlers.go` / `rag_v4_handlers.go`）**：后端返回 `parent_chunk_count` 并在 PC 端按可检索子切片准确计算 `100%` 向量覆盖率；文档抽屉与切片管理自动区分「父段落 / 子切片」快捷筛选，并以靛蓝 `父块容器` 徽标取代误导性的黄色 `待向量化` 告警。
- **文档内嵌极小装饰图过滤（`markdown_normalize.go` / `weknora_docreader.go`）**：PDF/DOCX/PPTX 抽取图送 VLM 理解前自动跳过 `<1.5KB` 的纯色分隔条/微图标，节省 VLM Token 并保持多模态归档画廊纯净。
- **明确 PC/桌面端优先规范（`AGENTS.md` / `DESIGN_SYSTEM.md`）**：明确 CorpDock 为 PC 桌面端（`>=1280px`，主基线 `1440×900`）高密度企业工作台，不再维护移动端手机小屏布局。

### Fixed
- **ChunkerV2 六大中英混合表格、代码与公式切片缺陷（`chunker_v2.go` / `wma_handlers.go` / `db.go`）**：
  - 补齐默认英文断句分隔符（`. ` / `! ` / `? ` / `; `）与非零默认重叠，彻底消除英文长文单词腰斩（`consolidate|d`）与 `<50` 字微型碎片。
  - 折叠纯标题孤儿切片并合并紧凑表格与单位注释，避免财报数值与 `(in thousands)` 脱节；超大表格拆分自动保留二级财报子表头。
  - 超大围栏代码块切分自动闭合与重开原语言标记（` ```go `）；新增 LaTeX `$$...$$` 展示公式块原子保护，并修复相邻块重复重叠（double-overlap）与表格/公式半截重叠污染。
- **父子分层（Parent-Child）全链路 60% 重复父块 P0 缺陷（`pg_knowledge.go` / `rag_v2_pipeline.go` / `rag_v8_weknora.go` / `agent_tools_v2.go` / `readiness_brief_handlers.go`）**：
  - Leg 2 关键词/全文检索、`ReindexKB` 与 `kb_grep_chunks` 统一排除 `chunk_type='parent'` 容器块；`ResolveParentAndEnrichHits` 增加规范化父块 ID 去重（`parent` 与 `child→parent` 碰撞零重复）；`enrichNeighborContext` 在父块回溯命中时扩展相邻父段落而非重复当前父块的子切片；`ReadDocumentScoped` 在父子模式下避免双倍吐出全文。
- **一键重切（`RechunkDocument`）误删多模态图片切片与绕过 ChunkerV2 缺陷（`rag_v8_weknora.go`）**：全面升级至 `ChunkerV2` + 24 条分批向量化 + 知识库专属 Embedding 模型路由，严格保留既有 `chunk_type='image'` VLM 归档图片切片与父子结构。
- **DOCX/HTML 技术标识符下划线过度转义修复（`markdown_normalize.go`）**：在代码块外无损还原词内转义下划线（`ef\_construction` → `ef_construction`、`pg\_trgm` → `pg_trgm`），修复精确关键词与 `kb_grep_chunks` 搜不到技术参数名的问题。
- **超管检索子部门知识库 0 命中与 `@资料` 盲区修复（`auth_rbac.go` / `wma_handlers.go` / `chat_v9_handlers.go` / `eino_agent.go`）**：为 `super_admin` 默认展开全公司部门列表，同时完整保留超管在「检索与权限调试」中显式指定 `dept_id` 模拟子部门员工隔离的能力，普通员工与部门主管跨部门硬隔离 100% 保持。
- **HyDE 推理模型兼容与长英文查询修复（`rag_v2_pipeline.go`）**：将 `GenerateHyDEPassage` 查询长度上限放宽至 `240` 字符、提升 `max_tokens` 至 `1600` 并补充 `reasoning_content` 兜底与失败日志，解决 `deepseek-v4.1-flash` 等思考链模型开启 HyDE 时正文为空静默退回的问题。
- **FAQ 批量追加索引撞车与图谱抽取模式别名修复（`rag_v8_handlers.go` / `graph_v11_engine.go`）**：修复 `handleBatchImportFAQ` 追加模式 `chunk_index` 从 0 碰撞的问题；`ExtractKBGraphV11` 对 `deterministic` 等别名自动归一化为 `rule`，避免未知模式静默清空图谱。

### Changed
- **全栈版本号升级至 `v0.1.212`**，完成 9 组跨领域公开评测集（TAT-QA / SQuAD v2.0 / CRUD-RAG / DRCD / FinQA / HotpotQA / CMRC2018 / PubMedQA / SEC LEDGAR / MBPP）+ 5 种复杂二进制格式 + 200 并发压测与 PC 端 Chrome 全链路回归验收。

## [0.1.211] - 2026-12-15

### Security
- **全量 API 越权与 IDOR 深度加固（Go 后端安全闭环）**：
  - 修复 `rag_v4_handlers.go` 与 `rag_v8_handlers.go` 中切片列表/编辑/删除及 FAQ 条目更新遗漏 `canAccessKB` / `kb_id` 归属与 `RowsAffected()==0` 校验的跨部门切片 IDOR 漏洞。
  - 修复 `eval_handlers.go` 评测台权限越权：禁止非超管指定 `TestUserID` 伪造他人/超管身份执行用例，补齐 `canAccessEvalSuite` 与 `canAccessAgent` 跨部门校验。
  - 封堵插件连通测试密钥外泄与 SSRF：将 `/api/v1/rag/rerank/test`、`/api/v1/rag/ragflow/test`、`/api/v1/graph/lightrag/test` 严格收口为 `super_admin` 专属，更改 `BaseURL` 时禁止复用库内加密密钥，并补齐 LightRAG SSRF 端点校验。
  - 加固 HITL 审批与工作台边界：`handleListApprovals` / `handleApprovalDecision` / `handleBatchApprovalDecision` 强制按本部门隔离并严禁部门主管自行审批本人发起的提额/高危申请；`handleUpdateKB` / `handleCreateWikiSpace` 补齐 `resolveManagedDeptScope` 防止部门范围放大，禁止将受限部门 Wiki 同步至全员知识库；按智能体/部门边界收紧定时任务、网页嵌入渠道、通知中心、连接器统计、快捷指令及个人记忆 SQL 隔离。

### Fixed
- **RustFS 多模态提取图片垃圾回收零泄漏（`rag_v4_handlers.go` / `rag_v8_handlers.go`）**：删除单个文档、批量删除或删除整个知识库时，自动从 `kb_documents.raw_markdown` 与 `kb_chunks.image_object_key` 回收全部 `kb-images/{batchID}/...` 提取图对象，彻底消除对象存储孤儿文件累积。
- **中文企业 GBK/GB18030 CSV 入库崩溃与空白幽灵文档修复（`text_decode.go` / `v3_handlers.go`）**：新增 `DecodeTextBytesToUTF8` 自动识别并无损转码 UTF-8 BOM、UTF-16 LE/BE 及 Windows Excel 默认导出的 GB18030/GBK 文本并剥离 `\x00`，彻底解决 PostgreSQL `SQLSTATE 22021` 500 报错；拦截 0 字节与纯空白上传文件返回清晰 `400`。
- **LLM 伪 XML 工具调用泄漏自动纠偏（`agent_resilience.go` / `eino_agent.go`）**：新增 `DetectLeakedPseudoToolCall` 自动捕获 `<kb_search">...` / `<function_calls><invoke...` 等畸形文本泄漏并触发原生 Function Calling 重试恢复。
- **生图产件行内展示鉴权修复（`auth_rbac.go`）**：将 `generated-images/` 纳入 `isPublicInlineStorageKey` 安全白名单（仅限 `inline=1` 且阻断路径穿越与 SVG 活跃内容），解决 `generate_image` 生成海报在对话流中偶发 `401` 裂图问题。
- **文档自动摘要与 Contextual Retrieval 噪声净化（`rag_v2_pipeline.go` / `rag_chunker.go` / `DocumentPreviewDrawer.tsx`）**：生成文档摘要与切片上下文头前剥离 Markdown 图片标签与截断 URL，消除预览卡片与检索片段中的脏链接。
- **前端多端布局与交互细节修复**：
  - 修复手机（`390×844`）与平板（`768×1024`）视口下单行对话顶栏模型选择器遮挡通知铃铛与能力图标的问题；收口 `CommandPaletteModal` 右侧提示词挤压、以及普通成员视角下 `⌘K` / 设置页 / 连接器卡片的管理员按钮暴露。
  - 修复 `WikiPage` 双链预处理器误转换反引号与围栏代码块内 `[[...]]` 语法的问题（抽离 `web/src/lib/wikiLinks.ts` 并新增单元测试）。
  - 为待审批抽屉、知识库权限审计矩阵、知识盲区雷达与企坞小助手统一补齐 `Escape` 键与遮罩层关闭支持；修复重解析 `/reparse` 忽略自定义 `parser_engine` 与空白 FAQ 残留幽灵文档。

### Performance & UX
- **RAG 多跳召回精度与长尾延迟大幅优化（`rag_v2_pipeline.go` / `pg_knowledge.go` / `embedding_cache.go` / `rag_reranker.go`）**：
  - 升级中英文关键词提取与 `OR to_tsquery`、扩大重排候选池（20 → 30）、引入零 LLM 复合问句拆分与多路向量轮询交错融合、单 SQL `unnest` 术语覆盖及小批次（≤4）Embedding 细粒度缓存；在 CMRC2018 + RGB 基准集实测中 Recall@1 提升至 **98.18%**（Doc MRR **1.0000**），150 篇多跳强干扰库 Joint@10 达 **98.67%**。
  - 新增共享连接池 `rerankHTTPClient`（10s/8s 首包超时）并为查询级 Embedding 设定 10s 快超时 + 瞬断自动重试 1 次，将冷启动并发压测 `p95` 长尾从 `30.5s` 降至 **`1.3s–1.6s`**。
- **知识库图文画廊与文件中心体验升级（`KBImageGalleryPanel.tsx` / `AssetsPage.tsx` / `workspace_ux_handlers.go`）**：
  - 知识库图文画廊升级为双栏视觉检查器（缩放原图 + 完整 VLM/OCR 解读放宽至 2000 字无截断 + 键盘切图 + 来源跳转）；文件中心图片产件卡片新增带鉴权自动释放内存的实时缩略图预览。
- **同步全栈版本号至 `v0.1.211`**，通过 Go 全量 `go test -race`（9/9 包 0 竞态）、前端 `128/128` 单元测试与连续 5 波多小时浸泡压测。

## [0.1.210] - 2026-12-14

### Added
- **全屏企业级登录与自助注册页面（学习 WeKnora 认证实践）**：
  - 新增独立全屏 `LoginPage`（品牌展示 + 登录 / 注册双页签），未认证访问直接进入登录页，彻底杜绝工作台闪现与未授权内容泄露；支持自定义企业品牌标识、密码显隐切换与实时密码强度校验清单（`8–32 位` · `含字母` · `含数字` · `无空格`）。
  - 后端新增 `GET/PUT /api/v1/auth/config`（公开读取认证与注册策略，超管可在「设置 → 常规与模块显示」一键开关新成员自助注册）、`POST /api/v1/auth/register`（支持首个账号自动成为超管、用户名/邮箱唯一性校验与限流）及 `POST /api/v1/auth/refresh`（域隔离 Refresh Token 自动静默续签）。
- **个人自助改密与初始密码安全提醒**：
  - 新增 `ChangePasswordModal`（验证原密码、禁止新旧密码相同、实时强度评估），改密后自动签发新访问/刷新令牌并使其他设备旧会话立即失效。
  - 新增迁移 `024_auth_password_hardening.sql`（`must_change_password`、`last_login_at`）及启动自检 `EnsureInitialPasswords`，升级或全新部署时自动为未设密码的预置账号写入独立加盐 PBKDF2-HMAC-SHA256 初始密码（默认 `CorpDock2026`，可通过 `CORPDOCK_DEFAULT_ADMIN_PASSWORD` 自定义），登录后顶部出现温和的「立即修改密码」安全提示条。
- **防暴力破解与强密码策略闭环**：
  - `crypto.ValidatePasswordPolicy` 全链路强制 `8–32 位且同时包含字母和数字`（覆盖注册、自助改密、超管重置密码与新建员工）；`EnterprisePage` 新增员工表单要求设置初始密码并提供「生成强密码」一键按钮。
  - 新增按账号维度的连续输错锁定器（`accountLockTracker`）：连续 5 次密码错误自动临时锁定 5 分钟并返回剩余尝试次数提示，登录成功自动清零。

### Changed
- **彻底去除前端「账号切换」与免密默认登录**：
  - 默认认证模式由 `optional` 切换为严格 JWT 认证 `required`（`config.go` 与 `docker-compose.yml`）；`/api/v1/auth/me` 不再返回 `switchable_users`，前端完全移除「切换员工身份」下拉列表、「当前视角：... 切回管理员」横幅及 `X-CorpDock-User-ID` 请求头。
  - 侧边栏左下角个人卡片升级为纯净 **个人账号菜单**（修改登录密码、账号与工作台设置、退出所有设备、退出登录），不再暴露或切换其他员工身份。
  - 禁止清空用户密码（移除 `clear_password` 后门）与免密登录；本人改密（含超级管理员）均强制校验当前原密码。
- **同步全栈版本号至 `v0.1.210`**，补充 Go 与前端密码策略、刷新令牌域隔离及账号锁定单元测试。

## [0.1.209] - 2026-12-14

### Added
- **聊天内个人 MCP 一键授权卡片与能力抽屉状态透视**：
  - 当智能体调用未绑定凭证的「个人独立授权 MCP」时，`AgentChatPanel` 工具卡片直接呈现靛青色 `需个人授权` 徽章与行内 **「立即绑定个人凭证」** 加密弹窗，员工无需离开对话即可当场绑定并重试（`eino_agent.go` 同步在事件元数据透传 `connector_id`）。
  - `ChatWorkbench` 右侧「能力」抽屉新增 **「已挂载外部连接器」** 分区，一眼区分 `企业公共`、`个人·已授权` 与 `个人·待绑定`。
- **文档阅读抽屉解析链路透视与切片双栏对照（RAGFlow / WeKnora 对标）**：
  - `DocumentPreviewDrawer` 顶部新增 **解析通道链路追踪条**（请求引擎 → 实际命中渠道 → 模型版本 → 耗时 → 抽取插图数，以及回退原因高亮）。
  - 「语义切片」页签新增搜索关键词高亮（`<mark>`），点击含图切片缩略图即可直接唤起双栏 Lightbox（左原图 + 右 VLM 视图说明与 OCR）。

### Performance
- **多图 PDF/DOCX VLM 视觉理解 4 路并发加速**（`weknora_docreader.go`）：将嵌入插图 VLM 理解由串行改为 4 路并发信号量池（保持原图有序），大幅降低复杂图文 PDF 解析耗时，避免长文档超时。

### Fixed
- **修复「经营驾驶舱」助手活跃排行与单助手指标静默为空的 SQL 类型 Bug**：`enterprise_innovations_handlers.go`（`top_agents`）与 `wma_v2_handlers.go`（`agent metrics`）原先误将文本列 `traces.feedback_rating`（`'up'`/`'down'`）与整数 `0/1/-1` 比较，导致 PostgreSQL 报错被吞；修复后 30 天助手排行与满意度指标实时准确呈现。
- **修复双栏图片 Lightbox 长哈希文件名溢出 Bug**：为右侧面板补充 `min-w-0`、`truncate` 与 `overflow-wrap: anywhere`，防止 64 位哈希文件名将右上角「新窗口原图」与关闭按钮挤出弹窗可视区域。
- **强化思考型 VLM 图片解析容错**（`multimodal_v2.go`）：提升 `max_tokens` 至 `4096`、新增截断 JSON 字段恢复（`extractJSONStringField`）与原始英文 CoT 思维链过滤，避免密集表格图片出现半截 `{"caption":` 或思维过程文本泄露，并补充 `TestParseVLMJSONOutput_Resilience` 单测。
- **修复个人 MCP 凭证绑定弹窗触发浏览器密码管理器误填**：为聊天内与连接器页的个人凭证输入框补充 `autoComplete="off"` / `autoComplete="new-password"`。
- **同步全栈版本号至 `v0.1.209`**（Go 控制面 `/health`、Prometheus `build_info`、前端 `package.json` 与「版本与系统状态」面板）。

## [0.1.208] - 2026-12-14

### Added
- **企业公共 MCP vs 个人独立授权 MCP 双模体系**：
  - 新增迁移 `023_mcp_personal_auth.sql`：为 `connectors` 增加 `auth_scope`（`enterprise` | `personal`）与 `owner_user_id`（个人私有连接器），新增 `user_connector_credentials` 表按 `(user_id, connector_id)` 独立 AES-256-GCM 加密存储每位员工的个人 Token，绝不跨用户泄漏。
  - 后端新增 `PUT /api/v1/connectors/{id}/personal-credential` 与 `DELETE /api/v1/connectors/{id}/personal-credential` 接口；Eino 智能体运行时（`eino_agent.go`）及在线试调/工具发现接口（`v3_handlers.go`）在 `auth_scope='personal'` 模式下严格按当前登录员工加载个人凭证，未绑定时返回清晰可执行的 `【需个人授权】` 引导，并补充 `TestExecuteToolBlocksUnboundPersonalMCP` 单测。
  - 前端「连接器管理」新增 `全部 / 企业公共 / 个人授权` 筛选标签、授权模式状态徽章、三步向导授权作用域选择与 **「绑定 / 更新个人 MCP 凭证」** 加密弹窗。
- **智能体内置工具白名单配置升级（`AgentsWorkbench.tsx`）**：
  - 35 项内置工具配置面板新增关键词实时搜索、各分组「全选本组 / 取消本组」快捷切换与第 4 套预设 **「模板：内容生产含生图」**。

### Fixed
- **修复「一键巡检连接器」后卡片状态标签回落为「待同步」的 UI/API 不一致缺陷**：`connector_sweep_handlers.go` 原写入 `last_status='connected'`，与同步接口及前端判定的 `'online'` 不一致；现已统一写入 `'online'` 并在前端兼容 `'connected'`。
- **加固个人私有连接器访问控制**：`canAccessConnector` 补充 `owner_user_id` 校验，确保个人私有连接器仅本人可访问与调用。

## [0.1.207] - 2026-12-14

### Added
- **第 35 号内置工具 `generate_image` 与图像生成模型（`model_type=image`）支持**：
  - 新增 `server/internal/drivers/image_gen_tool.go` 及单测，支持 OpenAI 兼容 `/v1/images/generations`（兼容 `b64_json` 与 `url` 双返回，并优雅兼容中继聊天生图），自动将生成高清图片归档至 RustFS/S3 对象存储并写入 `artifacts` 产物库，在对话气泡内直接渲染预览。
  - 前端「模型管理」新增「生图 (Image)」分类标签页、下拉类型与 `GPT-Image-2.6-Flare (ePhone 生图)` 快捷预设。
- **对照 RAGFlow / WeKnora 升级文档阅读抽屉（`DocumentPreviewDrawer.tsx`）**：
  - 新增 **「语义切片 (Chunks)」** 可视化页签，支持按正文/章节检索、纯文本/含图切片筛选、向量化状态徽章、内嵌缩略图预览与一键复制。
  - 升级 **「多模态归档图集」**，新增按 VLM 说明/OCR 关键词检索、一键复制说明及 **点击放大 Lightbox（左原图 + 右 VLM 视觉语义与 OCR 双栏对照）**。

### Fixed
- **修复外部精排 `rerank_mode="api"` 静默回退本地重排的缺陷**（`rag_v2_pipeline.go`）：原先仅匹配 `remote`/`auto`，遗漏了前端与智能体实际传递的 `api`，导致配置硅基流动等外部 Rerank 后仍回落至 `local-composite`；修复后实测 `BAAI/bge-reranker-v2-m3` 精准命中重排分达 `0.9998`。
- **修复思考型 VLM 视觉模型图片理解偶发 `empty VLM content`**（`multimodal_v2.go`）：将 `max_tokens` 提升至 `2048` 并增加 `reasoning_content` 兜底读取。
- **修复文档自动摘要泄露原始 Markdown 图片语法**：在 `DocumentPreviewDrawer.tsx` 渲染自动摘要前清洗 `![alt](url)` 标记，界面更清爽。

## [0.1.206] - 2026-12-14

### Added
- **MinerU Cloud v4 与 PaddleOCR-VL Cloud 原生直连及透明解析渠道追踪**：
  - **MinerU Cloud v4 Go 原生客户端**（`server/internal/drivers/mineru_cloud.go`）：完整落地预签名 OSS 批量申请（`POST /api/v4/file-urls/batch`）→ 原始二进制 `PUT` 上传 → 状态轮询（`GET /api/v4/extract-results/batch/{batch_id}`）→ ZIP 结果解压提取 Markdown 并自动将插图归档至对象存储（RustFS/S3）且重写引用链接。
  - **PaddleOCR-VL Cloud Go 原生客户端**（`server/internal/drivers/paddleocr_vl_cloud.go`）：默认直连百度飞桨 AI Studio 异步作业接口（`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`，支持 PDF 与常见图片），同步兼容自定义 `/layout-parsing` 端点，自动解析 JSONL 多页 Markdown 并归档内嵌图片。
  - **透明解析渠道与失败回退诊断（Migration `022_kb_doc_parser_trace.sql`）**：为 `kb_documents` 新增 `parser_trace` JSONB 列，全程记录 `requested_engine`、`actual_engine`、`fallback`、`fallback_from`、`fallback_reason`、`duration_ms`、`model_version` 与 `batch_id`；当云端或专用解析引擎失败时优雅回退至内置 `DocReader` 并保留精确报错原因。
  - **全链路前端渠道徽章**：在批量上传队列、文档卡片/表格视图、重解析通知与文档阅读抽屉中以分色徽章清晰展示真实解析渠道（`MinerU Cloud` 紫色、`PaddleOCR Cloud` 粉色、`OpenDataLoader` 靛蓝、`DocReader 内置` 灰色），回退时展示琥珀黄警告徽章与详细排障横幅。
- **RAG 引用体验升级**：
  - 支持交互式行内引用角标（点击定位来源抽屉与对应切片）、同文档重复引用智能聚合以及自动裁剪未被引用的候选切片并重新顺排编号。

## [0.1.205] - 2026-12-14

### Added
- **企业级智能体运行引擎、通用人工确认 (HITL)、循环控制与三层上下文引擎全面升级（第 3 轮 4 小时深度打磨里程碑）**：
  - **全覆盖人工确认门控 (Universal HITL)**：新增数据库迁移 `018`–`021`（含热路径复合/部分索引），将人工确认从外部 MCP 扩展至**单技能级（`skills.require_approval` + `approval_prompt`）**与**内置变更工具**；对话内确认卡支持**人类可读操作意图 + 实时等待计时器**、**批准前在线编辑工具 JSON 参数**、**同意并本会话免确认（`sessions.trusted_tools`）**、**拒绝并附修改建议让助手重规划**；底层升级为 PostgreSQL 原子 CAS 防重入状态机（真机 5 并发审批实测严格只执行 1 次），同步打通飞书 / 钉钉 / 企业微信三端审批卡片、待审批中心滞留单清理与定时任务 `awaiting_approval` 挂起通知。
  - **可配循环控制、优雅续跑与防死循环守卫**：在「助手管理 → 运行与上下文」新增最大循环轮数（2–30 轮）、温度、输出上限、工具超时与**一键企业场景策略预设**（合规审慎型 / 日常办公均衡型 / 深度攻坚分析型），并修复助手蓝图导入与克隆完整保留全部 14 项运行策略；触达轮次上限不再报错，自动输出阶段总结并弹出**「一键继续 +5 轮」**；内置规范化 JSON 指纹防死循环守卫、`/max N` 单轮放宽、运行中快捷纠偏（`⚡ 加快收尾` / `表格汇总`）以及备模型故障转移精准计费归因。
  - **三层上下文引擎、实测 79% KV 缓存命中与无损 `/uncompact`**：采用严格静态前缀优先的系统提示词编排（`AssembleSystemPromptSections`），在真实工作区实现 **79%** 跨轮 KV 缓存命中率（单会话最高 95%–98%），全链路呈现于对话气泡、Traces 瀑布图、账单大盘、经营驾驶舱与 OpenAI 网关 `prompt_tokens_details.cached_tokens`；落地工具大输出头尾截断、旧工具结果微剪枝、超阈值四段式压缩（`/compact`）、**一键无损撤销压缩恢复原文（`/uncompact`）**、永不随压缩丢失的**会话固定规则（`/pin`）**，且 `/compact` / `/uncompact` / `/pin` 全面支持 Web 与飞书 / 钉钉 / 企业微信三端；新增上下文透明检视浮窗、静态前缀预算预估器与零密钥会话运行诊断包（`GET /api/v1/sessions/{id}/debug-bundle`）。
  - **第 34 号内置工具 `delegate_subagent` 与互动 HTML 分屏画布**：新增隔离只读子专家委派工具 `delegate_subagent`（最多 6 步、深度=1 防递归、严格只读工具白名单），独立完成重度调研后仅将精炼结论回传主会话；彻底修复分屏 HTML 报告预览白屏，新增 `网页 | 源码` 切换与分屏「边看边改」交互闭环；`Traces` 新增 `APPROVAL` / `SUBAGENT` / `COMPACTION` Span 追踪与多维筛选。
- **全栈实测与质量基线**：自动化测试升级至 **236 项**零残留 E2E 冒烟回归 + **108 项**前端原生单元测试 + Go 全包 `-race` 竞态单测（新增 Migration `021` 5 条运行态热索引、并行子专家 `SUBAGENT` Span 与 Token/KV 缓存精确计费归因、末步软着陆提示、离线评测 HITL 暂停捕获与自动归档、`SKILL.md` ZIP 导入原生保留 `require_approval`/`approval_prompt`、回复 `ⓘ` 详情浮窗首字延迟与一键复制 Trace ID、追踪抽屉一键下载零密钥会话诊断包）；真机完成 DeepSeek V4.1 Flash 单技能 HITL 暂停/信任、在线改参执行、`delegate_subagent` 隔离调研、`/compact ↔ /uncompact` 无损往返、5 并发原子 CAS 防重入与三角色桌面/移动端浏览器 0 警告验收。

## [0.1.200] - 2026-12-13

### Added
- **第 2 轮 4 小时持续打磨里程碑收官（`v0.1.151` → `v0.1.200`，50 轮连续迭代）**：
  - **零信任安全与合规治理体系**：JWT `token_version` 强制全端吊销、**知识库 × 部门 RBAC 权限审计矩阵**（支持 CSV 导出）、7 天安全异常雷达、审计日志保留期与完整性核验、审批策略矩阵 + 批量审批 + SLA 逾期升级横幅 + 服务端合规导出（CSV/JSON）、API 密钥 14 天到期预警、90 天凭据轮换雷达、中小企业 DLP 预设包（财务/人事/研发）、**41 路由 × 三角色 = 123 项**自动化 RBAC 矩阵单测。
  - **零 Grafana 实时遥测与 6 维企业生产就绪度体检**：实时运行态监控面板 + 一键导出递归脱敏零密钥配置快照（`GET /api/v1/system/config-snapshot`）、**6 维企业生产就绪度评分**（`GET /api/v1/enterprise/readiness-brief`，同步接入 `make doctor`）、**统一 7 信号优先级通知中心**、模型池对话主备容灾与 7 日可靠性雷达（自动排除音频/ASR 模型）+ 5～100 人团队成本计算器、MCP 连接器并发全量巡检、技能库全量安全复扫、定时任务调度健康预览。
  - **原生 IM 长连接与全员旗舰办公体验**：飞书 WebSocket 与钉钉 Stream 免公网 IP 原生长连接管理器、三端办公群统一广播台、对话分屏产物画布（Split-Screen Canvas）、消息原地编辑重发与换模型重生成、会话内多词检索引擎、个人月度额度自助申请（审批通过自动叠加 PG17 预算）、制度文档历史版本 Diff 与一键回滚、URL 文档一键刷新、跨库制度复核雷达与 30 天知识引用统计、沙箱工作区在线巡检清理、智能体 4 维时间窗监控大盘（流量/成本/延迟/质量 + CSV）、Wiki 质量巡检 CSV 与月度费用预测 Markdown 简报导出。
- **全栈验证与性能基线**：80 并发 4,000 混合请求实测 **`2,740 – 3,364 req/s`**（`0/4,000` 错误、`P50 14.1ms`、Go 协程 `13→13` 零泄漏、6 容器常驻内存 `707–855 MiB`）；全栈自动化验收扩充至 **215 项**零残留 E2E 冒烟（`0.87s`）+ **86 项**前端原生单测（含 Web 端 6 维就绪度可视化体检卡、API 密钥脱敏台账 CSV、《企业 AI 安全与合规管理制度》一键生成入库及 Trace 慢查询筛选与 CSV 公式注入加固）；更新 4 张旗舰 WebP 截图并全量同步 8 份 100% 品牌纯净公开文档。

## [0.1.150] - 2026-12-13

### Changed
- **60 轮持续打磨整里程碑收官（`v0.1.91` → `v0.1.150`）**：将外链管控台、防篡改合规举证包、个人额度简报、额度预警自动降级经济模型、按部门批量调额、A4 月度费用报表、全员上手指南、追踪固化标准 FAQ、文件批量打包 ZIP 与零密钥助手蓝图全量纳入 `⌘K` 全局速查索引，并完成 6 容器生产态全绿验收（`125/125` 冒烟 + `23/23` 前端单测 + 80 并发 `4,387+ RPS` 零泄漏）。

## [0.1.148] - 2026-12-13

### Added
- **零密钥助手蓝图 JSON 导出与导入（`web/src/lib/agentBlueprint.ts`）**：在「助手管理」页支持将任意助手的角色提示词、工具白名单、沙箱开关与快捷提问一键导出为 `.corpdock-agent.json`（严格零密钥），并可一键导入复用或社区共享，前端单元测试扩充至 **23 项**。

## [0.1.147] - 2026-12-13

### Added
- **文件中心批量勾选 + 一键安全打包下载 ZIP（`POST /api/v1/artifacts/batch-zip`）**：在「文件」页支持多选沙箱产物一键打包下载为 ZIP（逐文件强制校验会话归属 RBAC、单次上限 50 个文件 / 64 MB 防 OOM、重名自动加序号并写入审计日志），端到端零残留冒烟扩充至 **125 项**。

## [0.1.146] - 2026-12-13

### Changed
- **全站文档阅读抽屉与 FAQ 列表去技术化收口**：将 `DocumentPreviewDrawer.tsx`、`KBFAQWorkbench.tsx` 与 `KnowledgePage.tsx` 残余的解析器原始标识与 `1024d 向量`/`pgvector` 提示全面替换为员工友好的中文办公文案；同步收官 6 份核心公开文档与 6 小时持续迭代验收日志至 `v0.1.146`（56 轮交付、123 项冒烟、20 项前端单测全绿）。

## [0.1.145] - 2026-12-13

### Changed
- **定时任务页办公文案中文化与快捷复制汇报（`AutomationsPage.tsx`）**：全面中文化推送渠道（`飞书群 / 钉钉群 / 企微群 / 工作台通知`）、执行状态与触发方式标签，运行日志抽屉新增一键「复制汇报」按钮，并补齐删除与关闭图标的 `aria-label`。

## [0.1.144] - 2026-12-13

### Added
- **生产追踪一键「固化为标准 FAQ 知识」（`TracesPage.tsx`）**：管理员在「对话追踪与审计」抽屉查看真实业务提问时，可一键校准回答并固化写入指定知识库的标准 FAQ（自动向量化并享 1.25x 优先召回权重），打通「线上真实提问 → 人工审核校准 → 全员高准召回」飞轮。
- **计费中心「月度费用对账报表 (PDF)」打印导出（`web/src/lib/billingStatement.ts`）**：在「计费与企业积分中心」新增面向老板与财务的 A4 单页月度费用对账报表（主积分余额 / Token 总量 / 美元与人民币实耗 / 部门预算使用率 / 模型成本拆分），新增 3 项前端单测（前端单元测试突破整 **20 项**）。

## [0.1.143] - 2026-12-13

### Added
- **应用广场个人星标常用助手置顶（`EmployeePortalPage.tsx`）**：员工可星标置顶高频使用的部门助手并一键切换「已收藏」筛选，持久化保存个人偏好。
- **全套中英文文档与 6 小时持续迭代全量同步（100% 品牌纯净）**：同步更新 `README.md`、`ARCHITECTURE.md`、`docs/API.md`、`docs/DEPLOYMENT.md`、`docs/PLUGINS.md` 与 `docs/TOOLS.md` 至 `v0.1.143`（123 项活体冒烟、17 项前端单测、80 并发 `4,419–7,036 RPS` 实测与 `677 MiB` 全栈内存数据）。

## [0.1.142] - 2026-12-13

### Added
- **一键复制零密钥排障诊断快照**：在「设置 → 版本与平台运行状态」新增「复制排障诊断快照」按钮，一键汇总服务版本、Go 运行态、PG17 索引、10 驱动清单与生产就绪度（严格零密钥），方便管理员提 Issue 或内部巡检。
- **外链分享防泄漏 Go 竞态单测 & 全站表单无障碍 100% 清零**：新增 `share_handlers_test.go` 验证脱敏分享快照严格剥离手机号/身份证/密钥/思考链/工具原始参数，并完成剩余 6 个组件共 10 处密码表单无障碍字段补齐。

## [0.1.141] - 2026-12-13

### Added
- **全员上线推广一页纸生成器（`web/src/lib/rolloutKit.ts`）**：在「经营驾驶舱 → 企业上线落地进度」新增「生成全员上手指南」，自动结合当前门户地址、已建企业知识库与高频助手生成可直接群发飞书/钉钉/企微的上线公告与离线可打印 A4 HTML 员工一页纸手册，补充 3 项前端单测（前端测试扩充至 **17 项**）。
- **设置面板表单无障碍清零**：为 API 网关、对象存储与联网搜索密码表单补齐隐藏 `username` 字段，消除 Chrome DevTools 表单提示。

## [0.1.140] - 2026-12-13

### Added
- **「省钱不断工」个人额度预警自动切换经济模型（`GET/PUT /api/v1/billing/policy`）**：超管在「计费与企业积分」页可按 70%/80%/90% 阈值配置目标经济模型（如低价 Flash 或本地 Ollama）；当员工月度消费触发预警线时，Eino 对话引擎自动平滑切换至指定经济模型并在前端思考流提示，既控预算又不中断工作。
- **端到端冒烟扩充至 123 项**：新增自动降级策略 RBAC 校验与策略读写验收，补充 `TestShouldDowngradeForBudget` 与 `TestBillingPolicyValidation` Go 竞态单测。

## [0.1.139] - 2026-12-13

### Added
- **员工自助「我的 AI 工作简报与月度额度」（`GET /api/v1/me/summary`）**：面向全体员工（含普通成员）在「设置 → 常规与工作台显示」顶部新增严格本人隔离的个人 AI 工作简报卡，直观展示月度个人额度进度条、近 30 天提问次数、历史会话/长期记忆/生效外链统计与飞书/钉钉/企业微信三端绑定状态。
- **端到端零残留冒烟突破整 120 项**：`make smoke` 扩充至 **120/120** 全绿验收，同步补充 `TestMeSummarySelfScoped` Go 单测。

## [0.1.138] - 2026-12-13

### Added
- **一键企业合规举证打包 ZIP（`GET /api/v1/security/compliance-pack`）**：超管在「安全与权限策略」页点击「打包举证 ZIP」，即时流式生成包含 **7 维合规报告、30 天审计日志 CSV、计费积分台账 CSV、外链分享台账 CSV、零密钥配置备份 JSON** 及防篡改 **`SHA256SUMS.txt`** 校验清单的 6 文件审厂举证包（ISO27001 / 等保 / 大客户审厂 10 秒交卷）。
- **经营驾驶舱 KPI 交互式下钻**：将 4 张核心经营 KPI 卡片（立省费用 / 团队采用率 / 回答满意度 / 安全防护）升级为可点击跳转卡，一键直达计费、组织、追踪与安全中心；端到端冒烟扩充至 **119 项**，新增 `compliance_pack_test.go` SHA-256 与 RBAC 单测。

## [0.1.137] - 2026-12-13

### Added
- **企业外链分享管控台（`GET /api/v1/shares` & `POST /api/v1/shares/revoke-all`）**：在「安全与权限策略」页新增全公司脱敏外链统一审计与管控台，支持按角色三级隔离查看生效中/已过期/已作废外链与浏览次数，支持单条链接一键作废（同部门主管亦可吊销本部门外链）及超管「一键作废全部外链」紧急熔断开关。
- **端到端冒烟扩充至 116 项 & DevTools 零表单警告**：新增外链熔断 RBAC 越权与治理台账校验（`116/116` 全绿），补充 `TestShareGovernanceRBAC` Go 并发单测，并完善隐藏表单字段 `name` 属性。

## [0.1.136] - 2026-12-13

### Changed
- **全站真机巡检收口与办公文案去技术化（`web/src/lib/parserLabel.ts`）**：移除知识库详情页残余的 `(1024d pgvector)`、`markitdown (Pluggable Parser)`、`Rerank: auto`、`VLM 识图开` 等技术缩写，全面替换为面向普通员工的直观中文办公标签（悬停仍保留原始解析器名供排障），同步优化浏览器页面标题与多模型对比台中文标题。
- **表单无障碍零提示加固**：为三端 IM 密钥、模型 API Key 与成员密码表单补充隐藏 `autoComplete="username"` 字段，消除 Chrome DOM 无障碍提示；新增 `parserLabel.test.ts` 前端单测（前端测试扩充至 **14 项**）。

## [0.1.135] - 2026-12-13

### Added
- **部门级 AI 月度额度一键批量调额（`POST /api/v1/billing/departments/{id}/budget`）**：支持超管在「计费与企业积分」页直接按部门统一调整该部门全体在职员工的人均月度额度（自动校验 `$0～$10,000` 边界、即时失效驾驶舱缓存并写入审计日志）。
- **端到端冒烟扩充至 113 项**：新增普通员工与部门主管越权拦截以及负额度参数校验，并补充 `TestUpdateDepartmentBudgetValidation` Go 并发单测。

## [0.1.134] - 2026-12-13

### Added
- **多模型擂台一键导出选型评估报告（`.md`）**：新增纯函数报告引擎 `arenaReport.ts` 与「导出评估报告 (.md)」按钮，自动汇总多模型耗时、Token、预估费用（CNY）、⚡ 最快 / 💰 最省标记、同步注入的知识库出处与各模型完整回答，方便 IT/管理层选型留档。
- **团队文档一键导出单文件离线 HTML 员工手册**：在「团队文档」顶栏新增「离线 HTML」按钮，生成免登录可直接在手机/电脑打开传阅的精美单文件手册。
- **前端单元测试扩充至 12 项**：新增 `web/tests/arenaReport.test.ts`（4 项边界用例），覆盖多模型对比标记、引用去重、单模型降级与异常容错格式化。

## [0.1.133] - 2026-12-13

### Added
- **知识库「制度治理台账 CSV」一键导出（`GET /api/v1/knowledge-bases/{id}/documents/export-csv`）**：带跨部门 RBAC 隔离、UTF-8 BOM 与 OWASP CSV 防公式注入，完整导出文档名、切片数、解析引擎、制度责任人、上次/下次复核日期、实时到期状态（有效 / 即将到期 / 已逾期）与标签。
- **端到端冒烟扩充至 110 项**：新增跨部门导出知识库台账拦截与管理员 UTF-8 BOM CSV 导出验证。
- **80 并发 4,000 请求耐力压测与 `make backup` 灾备实弹通过**：实测 **`7,036.3 req/s`**（P50 `8.9ms` · P95 `21.7ms` · P99 `29.1ms` · 0 错，协程 `10→10`、连接池 `0→0`、`corpdock-server` 仅占 `31.8 MiB` 内存）。

## [0.1.132] - 2026-12-13

### Added
- **团队 `/指令` 6 大中小企业场景模板库与 JSON 导出**：在「工具箱 → 常用指令」新增可展开预设模板库（`/meeting-notes`、`/jd-draft`、`/customer-reply`、`/bid-check`、`/kpi-review`、`/announce`），支持 1 键幂等装入与团队指令一键 JSON 导出共享。
- **合规自检报告 10s 微缓存加速**：`GET /api/v1/security/compliance-report` 新增按用户/角色隔离的 10 秒微缓存，消除高并发安全审计访问下的数据库重复聚合压力。

## [0.1.131] - 2026-12-13

### Docs & Polish
- **旗舰级 WebP README 截图全面焕新**：实采 5 张最新 `1440×900` 高清 WebP 配图（`spotlight-home`、`spotlight-chat`、`spotlight-files`、`spotlight-executive`、`spotlight-compliance`，单张 63–88 KB、PSNR >50 dB），直观呈现 6 小时攻坚全部企业创新能力。
- **全套开源文档零外厂词净度同步**：全面更新 `README.md`、`docs/API.md` 与 `docs/PLUGINS.md`，同步至 `v0.1.131`、108 项冒烟回归、80 并发 `3,943 req/s` 压测成绩与 14 项中小企业企业级治理新接口。

## [0.1.130] - 2026-12-13

### Added
- **三端 IM 连通性一键巡检（`POST /api/v1/channels/health-check`）**：一次性实时诊断飞书、钉钉、企业微信的启用状态、App ID / 密文密钥 / 群机器人 Webhook 齐备度与已绑定员工数，在「IM 与网页嵌入」页顶部一键呈现缺失项清单。
- **定时任务 5 大中小企业开箱模板**：在原有每日早报、周五周报、月度制度巡检基础上，新增「安全与额度周报」与「制度到期复核提醒」模板，支持 1 键定时推送三端管理群。
- **端到端冒烟扩充至 108 项**：新增三端 IM 一键巡检的普通员工越权拦截与管理员全量返回验证。

## [0.1.129] - 2026-12-13

### Added
- **中文可视化生产体检脚本 `scripts/doctor.sh`（`make doctor`）**：一键输出版本、PostgreSQL 17 索引与连接池、Go 协程与堆内存、10 个可插拔 Go 驱动、7 维 AI 安全合规评分、6 项生产就绪清单及 6 容器健康状态，彻底取代原始 Unicode 转义 JSON 输出。
- **产物归档边界单测**：在 `enterprise_innovations_test.go` 补充 `TestArchiveArtifactToKBValidation` 并发边界单测。

## [0.1.128] - 2026-12-13

### Added
- **长对话内实时检索与平滑定位（「搜本对话」）**：在对话区右上角新增「搜本对话」浮层，支持实时统计当前会话匹配条数、`↑/↓` 逐条平滑滚动跳转并以翡翠绿高亮框标出命中轮次。
- **全局快捷键与高效操作速查卡（`⌘/`）**：支持按 `⌘/`（Windows/Linux 为 `Ctrl+/`）或点击顶栏键盘图标打开 8 项快捷键速查面板，无缝联动 4 步新手指引。
- **三角色（超管 / 部门主管 / 员工）+ `375×812` 移动端全站实测通过**：验证 0 控制台报错、0 横向溢出、0 无标签按钮、0 越权按钮泄漏与设置表格 0px 裁剪。

## [0.1.127] - 2026-12-13

### Fixed
- **设置中心 3 大核心表格裁剪与折行清零**：
  - **对话追踪与审计**：收紧摘要列宽（`max-w-[290px]`）并将操作按钮精简为翡翠绿「详情」胶囊，彻底消除模态框右侧裁切，同时将 KPI 卡片中文化（对话总记录数 / 首字响应耗时 / 累计积分消耗）。
  - **组织架构与三端账号**：将角色标签中文化（超管 / 主管 / 成员）、三端绑定前缀中文化（飞书 / 钉钉 / 企微）并限制最大宽度，精简操作列间距，使编辑、设密码、离职交接、停权与删除 5 项按钮在 `1440px` 弹窗内 100% 完整可见、无横向滚动条。
  - **计费与企业积分**：右侧模型成本表头加上 `whitespace-nowrap` 并改为「模型名称」，消除「调用次数」两行折行并简化顶部业务说明。

## [0.1.126] - 2026-12-13

### Added
- **知识库切片浏览器实时搜索与多维筛选**：切片管理弹窗新增按正文/章节/序号实时检索、已启用/已停用分段统计切换与类型筛选（正文切片/父段落/子切片/图文图片/关联问法），快速定位长文档噪点切片。
- **单篇解析文档一键导出 `.md`**：文档预览抽屉支持将 PDF/Word/Excel 解析后的干净 Markdown 一键下载存档。
- **`⌘K` 全局命令面板关键词全覆盖**：补齐多模型擂台、新员工入职包、离职交接、AI 安全合规证明与零密钥容灾备份的直达检索词。

## [0.1.125] - 2026-12-13

### Added
- **沙箱文件「一键归档入企业知识库」知识飞轮**：新增 `POST /api/v1/artifacts/{id}/archive-to-kb`（双重校验会话归属与目标知识库部门 RBAC），并在「文件中心」为文档/表格/报告类产物新增「入知识库」按钮与弹窗，直接读取 RustFS/沙箱产物解析切片并写入 pgvector 索引，实现「AI 对话产出 → 文件中心预览 → 沉淀至企业知识库 → 全员溯源复用」完整闭环。
- **端到端冒烟扩充至 106 项**：新增跨部门归档越权拦截与空知识库参数校验。

### Fixed
- **6 屏巡检细节打磨**：修正助手管理列表「对话数」表头折行（`whitespace-nowrap`），统一文件中心「全部助手」下拉文案、技能搜索「按技能名称或标识搜索」与应用广场「支持数据处理」业务化表达。

## [0.1.124] - 2026-12-13

### Added
- **多行自适应聊天输入框（中文输入法防误触 + Shift+Enter 换行）**：将聊天输入区由单行 `<input>` 升级为自动增高多行 `<textarea>`（1～6 行平滑伸缩），支持多行粘贴会议纪要与日志不压扁，并加入中文拼音 `isComposing` 选词回车防误发送保护。
- **对话画布全屏拖拽上传文件与截图**：支持将 PDF、Word、Excel、CSV、Markdown 或截图直接拖入对话区（单次最多 5 份），展示翡翠绿拖拽提示遮罩并即时上传。
- **引用来源悬停摘要预览**：鼠标悬停在回答下方的参考来源徽章时，直接悬浮预览对应制度切片前 110 字摘要。
- **真实大模型双链路端到端实测通过**：使用 DeepSeek V4.1 Flash 现场验证知识库 RAG 溯源（`[1][2][5]` 引用 + 复制带出处 + 3 条上下文追问）与自部署 SearXNG 联网搜索（`[W1][W2][W4]` 网页实时聚合）双链路 100% 畅通。

## [0.1.123] - 2026-12-13

### Added
- **企业 AI 安全合规自检证明（7 维量化评级 + A4 可打印 PDF + Markdown 导出）**：新增 `GET /api/v1/security/compliance-report`（仅限部门主管与企业超管），实时汇总高风险技能拦截、审批护栏、DLP 脱敏与企业机密词库、AES-256-GCM 凭据库、SSRF/SVG 防护、近 30 天越权拦截/审计日志与知识库制度复核健康度，在安全中心顶部呈现 0～100 实时合规评级并支持一键打印 PDF 盖章证明（方便中小企业招投标与客户审厂）。
- **端到端冒烟扩充至 104 项**：新增普通员工越权拦截与管理员 7 维合规报告签发验证。

### Fixed
- **新员工入职 IM 欢迎推送表名笔误**：修正 `handleOnboardUser` 中查询群机器人 Webhook 密钥误写 `FROM channels` 的隐藏问题，统一改为 `FROM channel_configs`。

## [0.1.122] - 2026-12-13

### Added
- **统一办公模板与团队指令中心**：聊天框底部「模板」浮层全面升级，融合内置 15 个中小企业高频办公模板与企业自定义 `/指令`（带翡翠绿「团队指令」徽章），点击团队指令时自动填入模板并绑定其关联知识库，支持跨分类统一关键词搜索。
- **企业上线 5 步就绪进度条**：经营驾驶舱顶部新增可折叠「企业上线落地进度」看板，实时核验 AI 对话模型、企业知识库、员工账号、三端 IM 接入与安全合规防线 5 项指标，未完成项支持一键直达对应配置页。
- **企业备份校验与 RBAC 竞态单测**：在 `enterprise_innovations_test.go` 新增备份校验/导入/自动标签路由权限与零密钥防泄露（`password_hash` 侦测）并发单测。

### Fixed
- **沙箱文件回复「继续追问」显示边界**：将最新助手回复判定由 `idx === blocks.length - 1` 修正为 `lastAssistantIdx`，确保沙箱生成图表或表格附件后依然正常展示上下文追问建议芯片。
- **指令浮层大小写检索**：修正 `/` 快捷指令浮层筛选时未统一小写的问题。

## [0.1.121] - 2026-12-13

### 性能优化与企业容灾闭环
- **前端构建分包瘦身 + Mermaid 按需懒加载**：在 `vite.config.ts` 中拆分 `vendor-highlight` 与 `vendor-math` 独立长效缓存块，并将 `RichMarkdown.tsx` 中的 `MermaidDiagram` 改为按需懒加载，显著降低首屏主入口 JS 体积。
- **企业配置容灾安全合并导入（`POST /api/v1/enterprise/backup/import`）**：补齐「导出 → 校验差异 → 安全合并导入」完整容灾三部曲，单事务 `ON CONFLICT (id) DO NOTHING` 仅补齐缺失配置、绝不覆盖已有企业资产；端到端冒烟回归突破百项大关（**102 项全绿**）。

## [0.1.120] - 2026-12-13

### 新增功能
- **企业配置容灾备份 Dry-Run 校验器（`POST /api/v1/enterprise/backup/validate`）**：在「设置 → 版本与系统状态」新增「校验备份包」按钮，超管上传备份 `.json` 后自动校验格式与零密钥安全，并逐项展示「将新增 / 已存在跳过」的跨服迁移差异面板。
- **经营驾驶舱部门月度对账单 CSV 导出**：在「经营驾驶舱 → 各部门活跃度与月度预算健康」新增一键导出部门月度 AI 用量与对比 SaaS 省钱估算对账单 CSV（带 UTF-8 BOM 与防公式注入转义）；端到端冒烟回归增至 **99 项**（含备份导出→校验实机闭环）。

## [0.1.119] - 2026-12-13

### 新增功能
- **企业敏感审批中心 SLA 时效提醒 + 快捷批语 + 合规台账导出**：审批收件箱自动计算待审等待时长（超过 30 分钟红色超时告警）、提供 4 组常用企业批语一键填入、支持按申请人/工具名搜索过滤以及一键导出防公式注入的审批台账 CSV。
- **知识库文档零成本智能打标（`POST /api/v1/knowledge-bases/{id}/documents/{docId}/auto-tag`）**：在文档阅读抽屉新增「✨ 智能打标」按钮（仅主管/超管可见），毫秒级自动抽取中文业务领域标签与文档摘要（零模型 Token 费用，离线可用），冒烟验收扩充至 **96 项**。

## [0.1.118] - 2026-12-13

### 对话工作台效率升级
- **一键「复制带出处」权威汇报**：带知识库引用的回答新增「复制带出处」按钮，一键复制正文并自动附加去重后的制度文档出处落款，方便员工直接粘贴到飞书/钉钉/企微群汇报。
- **零 Token 成本「继续追问」智能胶囊**：在最新一轮助手回复下方，按场景（制度引用 / 沙盒图表 / 数值表格 / 通用办公）自动生成 3 条可一键点击发起的上下文追问建议，并补齐前端单元测试（8 组全绿）。

## [0.1.117] - 2026-12-13

### 角色体验与无障碍精修
- **普通员工（`member`）知识库只读界面纯净收口**：基于三角色实机巡检，按角色隐藏仅限主管/超管操作的「全库重索引 / 本库向量重索引 / 知识库设置 / 跨库移动 / 批量删除 / 在线编辑 / 制度复核」按钮，杜绝普通员工误点触发 403 报错。
- **工具箱「效果评测」无障碍补齐**：为评测集列表删除图标补齐 `aria-label` 与 `title`，实现全站 0 无标签图标按钮与移动端 `375px` 零水平溢出。

## [0.1.116] - 2026-12-13

### 新增功能与测试加固
- **企业配置一键容灾备份（零密钥脱敏包 · `GET /api/v1/enterprise/backup/export`）**：超管可在「设置 → 版本与系统状态」一键导出全量企业治理配置 JSON（含部门、助手、技能、快捷指令、知识库元数据、团队文档 Wiki、定时任务与权限策略），严格剔除所有密码哈希、API Key 与凭据密文，并写入审计日志。
- **Go 竞态单元测试覆盖扩充**：新增 `enterprise_innovations_test.go`，覆盖全部新增企业治理接口的三角色 RBAC 矩阵、随机强密码生成与并发企业自定义保密词 DLP 脱敏；端到端冒烟回归增至 **94 项**。

## [0.1.115] - 2026-12-13

### 体验打磨与跨页联动
- **应用广场精选技能零留白兜底**：未手动设置精选技能时自动展示前 4 项已启用的企业内置技能，支持一键 `@` 挂载直达对话，彻底消除空卡片留白。
- **团队文档一键提问 + 打印/导出 PDF**：文档阅读栏新增「基于本页提问」直达工作台与「打印/PDF」精美排版导出，并将版本来源标签中文化（`AI 生成 / 人工修订 / 对话沉淀`）。
- **助手管理、定时任务与技能列表全中文化细节**：助手列表渠道徽标中文化（`网页工作台 / 飞书 / 钉钉 / 企微`）并新增「立即对话」直达入口；定时任务月度 Cron 表达式人话翻译（如 `0 9 1 * *` → `每月 1 日 09:00 执行`）；技能绑定统计改为「个助手 · 次调用」。

## [0.1.114] - 2026-12-13

### 新增功能与缺陷修复
- **知识库制度责任人与过期复核提醒（`PUT /api/v1/knowledge-bases/{id}/documents/{docId}/governance`）**：为知识库文档扩展 `owner_name`、`review_due_at`、`last_reviewed_at` 字段；在文档阅读抽屉上线「制度复核」治理条，支持指派责任人、设置 90/180/365 天复核周期并一键「标记已复核」；临期（14 天内）及超期制度自动推送至顶部消息铃铛。
- **修复部门预算 ≥80% 预警 SQL 列名偏差**：将 `workspace_ux_handlers.go` 中的 `monthly_used_usd` 修正为 `used_budget_usd`，使部门预算软预警实时生效；并将多模型对比台默认 `max_tokens` 提升至 `2048`，避免推理模型尾句截断。

## [0.1.113] - 2026-12-13

### 新增功能
- **多模型并排实测对比台（Arena · `POST /api/v1/models/compare`）**：在「设置 → 模型配置」顶栏上线「并排对比」工作台，支持管理员选择 1～3 个对话模型并发回答同一业务问题（可选挂载真实企业知识库进行 RAG 实测），自动核算响应耗时、Token 消耗与单次费用（元），高亮「⚡ 最快」「💰 最省」胜出模型并全程经过企业 DLP 脱敏。

## [0.1.112] - 2026-12-13

### 新增功能
- **新员工入职一键配齐（`POST /api/v1/users/onboard`）**：与「员工离职停权交接」形成中小企业全生命周期闭环；HR/管理员填一次表单即可原子完成建账号、生成 12 位强密码、继承部门知识库/助手权限、设置月度 AI 额度、绑定飞书/钉钉/企微 ID，并即时输出可一键复制发送的《新员工 AI 入职欢迎包》（可选向办公群推送脱敏欢迎卡片，绝不含明文密码）。

## [0.1.111] - 2026-12-13

### 新增功能
- **文件中心 CSV/TSV 交互电子表格预览 + 实时行搜索**：新增 RFC-4180 兼容表格解析器（附前端单测，支持 UTF-8 BOM、带引号逗号与转义字符），`.csv`/`.tsv`/`.xlsx` 文件在文件中心统一以电子表格视图展示行列统计，并支持顶部即时筛选数据行。
- **一键「带此文件问数分析」直达工作台**：在文件预览弹窗顶栏新增「带此文件问数分析」按钮，按文件类型（表格 / 图表 / 文档）自动预填高价值分析指令并回跳关联对话工作台。

## [0.1.110] - 2026-12-13

### 性能调优与压测加固
- **老板经营驾驶舱消除 N+1 SQL + 10 秒部门隔离微缓存**：将各部门近 30 天活跃度与提问量循环查询合并为单条 CTE 聚合 SQL，并新增按部门权限链严格隔离的 10 秒微缓存（支持 `?refresh=1` 强制刷新），高并发驾驶舱 P95 延迟大幅下降。
- **`⌘K` 全局跨模块搜索 6 路并发扇出**：将 `GET /api/v1/search/global` 的会话、文档、Wiki、智能体、技能与产物 6 张表检索由串行改为 `sync.WaitGroup` 并发执行并保持结果分组顺序一致。
- **Prometheus Embedding 缓存命中率遥测**：在 `/metrics` 新增 `corpdock_embed_cache_events_total{outcome="hit|coalesced|miss"}` 与 `corpdock_embed_cache_entries` 指标，可实时观测向量缓存命中率与 Singleflight 并发合并节省效果。

## [0.1.109] - 2026-12-13

### 新增功能
- **跨知识库无损移动 / 复制文档（零重算向量治理）**：新增 `POST /api/v1/knowledge-bases/{id}/documents/move` 与知识库批量操作「移动/复制」弹窗；管理员可一键将放错部门库的制度文档无损迁移或跨库复用至另一知识库，PostgreSQL 事务级完整保留已有 pgvector 向量、多模态图引用与父子切片指针（零重新解析与 Embedding 费用），严格双向校验来源库与目标库部门权限，并记录中文审计日志。

## [0.1.108] - 2026-12-13

### 验证与工程洁净度
- **Docker 沙盒端到端实测验证**：实弹验证智能体在隔离容器内自动编写并执行 Python 脚本，生成 Q4 区域销售汇总表（`q4_sales_verify.csv`）与柱状图（`q4_sales_chart.png`），自动归档至 RustFS 对象存储并在文件中心在线预览与回跳来源会话。
- **全站零控制台告警收口**：为全站 11 个设置/凭证面板中的 21 处密钥与密码输入框补齐无布局侵入 `<form className="contents">` 包裹与 `autoComplete="new-password"`，彻底消除 Chromium DOM 表单告警。
- **前端源码注释品牌纯净化**：清理前端源码中残留的历史参考注释，保持代码库与可见界面 100% 企坞（CorpDock）统一规范。

## [0.1.107] - 2026-12-13
### Online KB Document Quick-Edit & Auto-Reindex + Actionable Readiness Checklist
- **Online KB Document Editor (`PUT /api/v1/knowledge-bases/{id}/documents/{docId}/content`, `DocumentPreviewDrawer.tsx`)**: Authorized admins can now edit any Knowledge Base document's Markdown directly inside the preview drawer and automatically re-chunk + re-vectorize in place without re-uploading (RBAC & department isolation enforced, audited as `edit_kb_doc_content`).
- **Actionable Production Readiness Items (`SettingsModal.tsx`)**: Converted passive 「建议加固」 badges into clickable 「去配置 →」 buttons jumping directly to the corresponding Settings panel, and cleaned raw parser driver display text.
- **Expanded Smoke Suite (`81/81`)**: Added live member & cross-department `403` RBAC checks for online KB document editing.

## [0.1.106] - 2026-12-13
### Settings Panel Visual Bugfixes — Billing Trend Chart Height, Storage Preset Overflow & Full Audit Localization
- **Fixed Collapsed 14-Day Token Trend Bars (`BillingPage.tsx`)**: Replaced percentage height inside auto-height flex items (which collapsed bars to `0px`) with deterministic pixel bar heights and live `K` token labels above each day.
- **Fixed Storage Provider Preset Overflow (`StorageCenterPage.tsx`)**: Added `min-w-0 overflow-hidden` and icon `shrink-0` on provider preset tiles so long names (`AWS S3 / 通用 S3 兼容`) truncate cleanly without bleeding across neighboring tiles.
- **Completed Audit Action Localization (`EnterprisePage.tsx`, `SettingsModal.tsx`)**: Added Chinese labels for `create_api_key`, `revoke_api_key`, `delete_api_key`, `upload_storage_object`, `delete_storage_object`, and `update_workspace_announcement`, and humanized `对话记录与调用明细`.

## [0.1.105] - 2026-12-13
### Enterprise Workspace Announcement Banner & Interactive 10–100 Seat SMB Savings Calculator
- **Workspace Announcement Banner (`GET/PUT /api/v1/workspace/announcement`, `SettingsModal.tsx`, `App.tsx`)**: Admins can broadcast dismissible top-bar notices (`常规通知 / 新功能上线 / 重要提醒`) with optional 1-click navigation links to all employees; writes are RBAC-gated (`dept_admin`/`super_admin`) and audited.
- **Interactive SMB Savings Simulator (`ExecutiveDashboardPage.tsx`)**: Added a live 10–100 seat slider inside the Executive Cockpit comparing ¥198/seat/mo commercial licenses against CorpDock self-hosted + pay-as-you-go API costs.
- **Expanded Smoke Suite (`79/79`)**: Added live read/RBAC assertions for the workspace announcement endpoint.

## [0.1.104] - 2026-12-13
### Sidebar Instant Conversation Filter & Printable HTML/PDF Report Export
- **Sidebar Recent Chats Filter (`App.tsx`)**: Added an inline quick-filter search box above Recent Conversations (auto-shown when >5 chats exist) for instant filtering across pinned and time-grouped history.
- **Multi-Format Chat Export Popover (`ChatWorkbench.tsx`)**: Upgraded header 「导出」 into a 3-format menu supporting styled self-contained Printable Reports (`HTML/PDF`), Markdown (`.md`), and structured JSON archives (`.json`).

## [0.1.103] - 2026-12-13
### Humanized Enterprise Audit Trail & 3-IM Quick Setup Guide
- **Chinese Compliance Action Badges & Quick Filters (`EnterprisePage.tsx`)**: Mapped 22 internal audit action codes (`rbac_denied`, `user_offboard_handover`, `agent_dispatch`, `executive_report_push`, `update_security_center`, etc.) to crisp Chinese compliance badges with 1-click quick filter pills (`越权拦截 / 离职交接 / 三端下发与推送 / 密钥与安全变更`).
- **3-Minute Feishu / DingTalk / WeCom Setup Walkthrough (`EnterprisePage.tsx`)**: Added an inline quick-start guide card above the 3-IM channel matrix explaining zero-public-IP long-connection setup steps.

## [0.1.102] - 2026-12-13
### Knowledge Base Health & Duplicate-Version Governance Diagnostics
- **KB Health Diagnostics API (`GET /api/v1/knowledge-bases/{id}/health`, RBAC-enforced)**: Computes a 0–100 health score, vector embedding coverage rate, duplicate multi-version document clusters (stripping `_v1/_v2/终版/(1)/副本`), empty/failed parses, stale (>90d) docs, and actionable recommendations.
- **Interactive KB Health Modal (`KBHealthModal.tsx`, `KnowledgePage.tsx`)**: Accessible via the 「知识体检」 button inside every Knowledge Base with 1-click 「一键补齐向量索引」 remediation.
- **Expanded Smoke Suite (`77/77`)**: Added live KB health scoring and cross-department `403` isolation checks.

## [0.1.101] - 2026-12-13
### Enterprise Custom Confidential DLP Dictionary (`custom_dlp_terms`)
- **Thread-Safe Custom Confidential Terms Engine (`server/internal/gov/policy_engine.go`, `policy_security_handlers.go`, `router.go`)**: Admins can now register company-specific confidential terms (project codenames, VIP client lists, executive payroll keywords) in `security_center` settings; longest-first case-insensitive redaction (`[企业保密词已脱敏]`) automatically protects chat outputs, read-only share snapshots, and live Security Self-Test dry runs.
- **Security Center Custom Dictionary UI (`SecurityCenterPage.tsx`)**: Added chip editor with 1-click preset suggestions and live `保密词` counter inside the Security Self-Test Workbench.
- **Expanded Smoke Suite (`75/75`)**: Added live self-test assertion verifying custom enterprise confidential term redaction.

## [0.1.100] - 2026-12-13
### Enterprise Office Prompt Templates Library (15 Ready-to-Use Templates) & Live LLM E2E Verification
- **Inline Office Prompt Templates Popover (`promptTemplates.ts`, `AgentChatPanel.tsx`)**: Added a 「模板」 trigger inside the chat composer housing 15 fillable Chinese SMB office templates across 5 categories (`全员通用 / 行政人事 / 财务法务 / 销售运营 / 研发技术`) — covering meeting minutes, weekly reports, Excel analysis, contract risk checks, reimbursement self-audits, sales proposals, and postmortems.
- **Unit Test Coverage (`web/tests/promptTemplates.test.ts`)**: Added deterministic validation for all 15 templates and 5 department categories (6/6 frontend unit suites passing).

## [0.1.99] - 2026-12-13
### Full-Site Visual Craft & Humanized Office Copy Polish
- **Automations Actionable Empty State (`AutomationsPage.tsx`)**: Replaced blank empty state with 3 clickable 1-click office scenario template cards (Daily Morning Digest, Friday Weekly Report, Monthly Policy Audit) that open the scheduler pre-filled.
- **3-IM Channel Card Readability (`EnterprisePage.tsx`)**: Replaced raw English protocol badges (`stream_long_conn` / `larkws_long_conn` / `aibot_ws_long_conn`) with compact Chinese badges (`免公网长连接` / `智能机器人`) so platform titles no longer truncate awkwardly.
- **Humanized Copy across Team Wiki, Business Skills & Seed Data (`WikiPage.tsx`, `SkillsPage.tsx`)**: Replaced remaining developer terminology (`Backlinks / Outbound / Lint / Skills 2.0`) with natural office language (`谁引用了本页 / 本页引用了 / 质量体检 / 企业业务技能`) and cleaned demo KB descriptions.

## [0.1.98] - 2026-12-13
### Executive Report Export & Boss-Group Push + Proactive Department Budget Soft-Alerts
- **Executive Monthly Report Export & Management Group Push (`POST /api/v1/enterprise/executive-report/push`, `ExecutiveDashboardPage.tsx`)**: Generates board-ready Markdown ROI/adoption/security digests with 1-click `.md` download, clipboard copy, and simultaneous Feishu/DingTalk/WeCom webhook dispatch (with RBAC enforcement & audit logging).
- **Proactive ≥80% Department Budget Soft-Alerts (`workspace_ux_handlers.go`, `ExecutiveDashboardPage.tsx`, `App.tsx`)**: Automatically surfaces department budget warnings inside the topbar Notification Center (`🔔`) linking straight into the Executive Cockpit, alongside inline amber badges in the Department Health table.
- **Expanded Smoke Suite (`74/74`)**: Added live RBAC & dry-run report assertions for the executive report push endpoint.

## [0.1.97] - 2026-12-13
### Enterprise Employee Offboarding & AI Asset Handover Wizard
- **Atomic Offboarding & Handover API (`GET /api/v1/users/{id}/offboard-preview`, `POST /api/v1/users/{id}/offboard`)**: Inventories departing employee's sessions, generated artifacts, active share links, API keys, and IM bindings, then atomically locks out Web + 3-IM access, revokes share links & API keys, transfers session/artifact ownership to a chosen active successor with `[交接]` prefix, and writes an immutable `user_offboard_handover` audit record (with self/super-admin lockout guard).
- **Interactive Offboarding Wizard UI (`EnterprisePage.tsx`)**: Added 「离职交接」 action button & guided handover modal with live asset counts, successor picker, revocation toggles, and structured handover receipt.
- **Expanded Smoke Suite (`72/72`)**: Added live RBAC & self-lockout assertions for the employee offboarding endpoint.

## [0.1.96] - 2026-12-13
### Knowledge Capture & Compliance Sharing — 1-Click Promote Answer to Team Wiki & Watermarked Share Snapshots
- **1-Click Promote Answer → Team Wiki (`AgentChatPanel.tsx`)**: Added 「存团队文档」 action on every assistant message bubble so employees can promote high-value AI outputs directly into any authorized Team Wiki space with category tagging and automatic revision tracking.
- **Enterprise Compliance Watermark on Shared Reports (`ShareSnapshotView.tsx`)**: Added subtle repeating diagonal SVG watermark (`企坞内部只读 · 分享人（部门）`) across read-only shared snapshots and PDF printouts to deter unauthorized external leaks.

## [0.1.95] - 2026-12-13
### Exhaustive Live Click-Through Audit & Accessibility / Doc Hardening
- **Full-Site Live Interactive Sweep (`123/123 HTTP 200 OK`)**: Audited all 8 daily workspace modules, 16 sub-tabs, all 18 Settings Modal sections, topbar popovers/drawers, Desktop (`1440×900`) & Mobile (`375×812`, `0px` horizontal overflow), and RBAC persona switching (`super_admin ↔ member` with zero unexpected 403 network requests).
- **Zero Unlabeled Icon Controls (`KBGraphPanel.tsx`, `CommandsMemoryPage.tsx`, `ConnectorsPage.tsx`, `ApprovalsInboxDrawer.tsx`)**: Added descriptive Chinese `aria-label` and `title` tooltips to every remaining icon-only action button discovered during live DOM audit.
- **Documentation & Version Alignment (`ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/TOOLS.md`)**: Synced architecture, deployment, and tool catalog docs to `v0.1.95`.

## [0.1.94] - 2026-12-13
### Multi-IM One-Click Dispatch Center, Inline KB Gap Radar, Deep ⌘K Resource Jump & Office Automation Templates
- **Multi-IM One-Click Dispatch Center (`POST /api/v1/agents/{id}/dispatch`, `AgentsWorkbench.tsx`)**: Added unified launch announcement generator & simultaneous Feishu / DingTalk / WeCom group webhook dispatcher inside Agent Channels tab, with live Markdown preview, 1-click copy, per-platform status badges, RBAC enforcement, and `agent_dispatch` audit logging.
- **Knowledge Base Inline Gap Radar Drawer (`KBGapRadarDrawer.tsx`, `KnowledgePage.tsx`)**: Surfaced unanswered/negative-feedback employee questions directly in the Knowledge Base header with a live badge and 1-click 「补录为标准问答」 workflow into any target KB.
- **Global Search (`⌘K`) Deep Resource Navigation (`CommandPaletteModal.tsx`, `App.tsx`, `KnowledgePage.tsx`, `AgentsWorkbench.tsx`, `WikiPage.tsx`)**: Clicking live search hits for KBs/documents, Agents, or Wiki pages now opens the exact target resource immediately instead of only switching top-level tabs.
- **Office Automation Scenario Templates (`AutomationsPage.tsx`)**: Added Friday weekly report (`0 17 * * 5`) & monthly 1st (`0 9 1 * *`) Cron presets plus 1-click SMB office templates (daily standup digest, weekly report summary, monthly policy audit).

## [0.1.93] - 2026-12-13
### SMB Enterprise Innovations — Executive ROI Cockpit, Knowledge Gap Radar, 1-Click Department Starter Packs & Page-Aware Copilot
- **Executive ROI & Savings Cockpit (`GET /api/v1/enterprise/executive-summary`, `ExecutiveDashboardPage.tsx`)**: Role-scoped (`super_admin` / `dept_admin`) enterprise governance cockpit tracking real SaaS-vs-API monthly & annual savings (vs 198 CNY/seat benchmark), 30-day team adoption rate, satisfaction & latency, security blocks/DLP redactions/disabled accounts, department budget health bars, top agents, and a 14-day daily trend chart.
- **Knowledge Gap Radar → 1-Click FAQ (`GET /api/v1/knowledge-bases/gaps`, `ExecutiveDashboardPage.tsx`)**: Automatically mines 👎 negative-feedback traces and unanswered knowledge queries so admins can convert gaps directly into curated FAQ entries with one click.
- **1-Click Department Starter Packs (`GET /api/v1/portal/starter-packs`, `POST /api/v1/portal/starter-packs/{id}/install`, `EmployeePortalPage.tsx`)**: 4 idempotent SMB department packs (`人事行政 / 财务报销 / 销售拓客 / 研发效能`) that provision a ready-to-use department Agent + `/` slash command in one click.
- **Page-Aware Platform Copilot Drawer (`PlatformCopilotDrawer.tsx`, `App.tsx`)**: Accessible from the sidebar `✨` button on every workspace view, adapting quick prompts and shortcuts to the current page with an embedded live compact chat.

## [0.1.92] - 2026-12-13
### Chat & Knowledge UX Leap — Inline Web Search, 3-Level Thinking, Multi-Turn Question Outline, KB Image Gallery & Onboarding Tour
- **Chat Composer & Navigation Upgrades (`AgentChatPanel.tsx`, `eino_agent.go`)**: Vertically balanced centered empty-state welcome canvas, inline `🌐 联网` toggle (`enable_web_search`), 3-level thinking effort selector (`快速作答 / 自动思考 / 深度思考` mapped to `low / auto / high`), and floating multi-turn Question Outline (`大纲 · N 轮`) for 1-click jump navigation in long conversations.
- **Knowledge Base Image Gallery (`GET /api/v1/knowledge-bases/{id}/images`, `KBImageGalleryPanel.tsx`, `KnowledgePage.tsx`)**: Dedicated 「图片画廊」 tab inside every knowledge base displaying extracted PDF/Word/Markdown images with filter search, interactive lightbox zoom, and 1-click jump to source document preview.
- **Interactive 4-Step Employee Onboarding Tour (`OnboardingTourModal.tsx`, `App.tsx`)**: Clean guided walkthrough accessible anytime via the topbar `?` guide button covering private deployment, `@` mentions / `/` commands, KB isolation, and 3-IM approvals.

## [0.1.91] - 2026-12-13
### Workspace UX Parity — Unified Notification Center, Time-Grouped Chats, AI Natural-Language Agent Builder & Brand/Jargon Sweep
- **Unified Notification Center (`GET /api/v1/notifications`, `NotificationBell.tsx`)**: Added role-scoped real-time notification popover aggregating pending approvals, recent scheduled automation runs, and newly indexed knowledge documents with direct one-click navigation.
- **AI Natural-Language Agent Builder (`POST /api/v1/agents/draft`, `AgentsWorkbench.tsx`)**: Added one-sentence agent creation modal grounded in user-accessible KBs and skills, combining fast LLM drafting (5s bounded timeout) with deterministic enterprise-domain fallback templates.
- **Time-Grouped Sidebar Chats, Favorites/Sorting & File→Chat Jump (`App.tsx`, `KnowledgePage.tsx`, `AgentsWorkbench.tsx`, `AssetsPage.tsx`)**: Grouped sidebar conversations by `置顶 / 今天 / 近 7 天 / 更早`, added persistent Favorites (`收藏`), scope tabs, and sorting to Knowledge Bases & Agents, and added direct 「对话」 jump from any generated file back to its source conversation.
- **Zero External Brand Leaks**: Eliminated all remaining visible external vendor/product references and technical jargon across 15+ frontend components.

## [0.1.90] - 2026-12-10
### UI/UX & Chat Rendering Overhaul — WeKnora-Grade Renderers, Breathable Light Palette & Human-First Copy
- **WeKnora-Equivalent React Chat & Document Renderers (`RichMarkdown.tsx`, `ArtifactFileIcon.tsx`, `ImageLightbox.tsx`, `DocxPreviewPane.tsx`)**: Adopted WeKnora's framework-agnostic rendering stack in React (`highlight.js` light syntax palette, `katex` + `remark-math` + `rehype-katex` LaTeX math, `docx-preview` inline Word `.docx` page viewer, native PDF inline preview, folded-corner colored SVG document icons for Word/Excel/PPT/PDF/Image/Code, and full-screen interactive image lightbox with wheel/button zoom, `90°` rotation, keyboard shortcuts & authenticated download).
- **Breathable Neutral Palette & Clutter-Free Workspace (`index.css`, `App.tsx`, `AgentChatPanel.tsx`, `ChatWorkbench.tsx`, `AssetsPage.tsx`)**: Replaced dark muddy green fills (`#047857`/`#E6F4EE`) and heavy boxed AI messages with a pure-white canvas (`#FFFFFF`), soft warm-zinc sidebar (`#F8F9FA`), and restrained crisp emerald-teal (`#0D9468`) reserved strictly for focal actions; unified floating chat composer, borderless WeKnora-style citation pills (`参考来源`), whisper-quiet neutral thinking/tool timeline, and collapsible `ⓘ` reply info popover instead of dumping raw `Tokens/Trace` footers under every message.
- **Employee-Friendly Human Copy (`App.tsx`, `LoginModal.tsx`, `CommandPaletteModal.tsx`, `EmployeePortalPage.tsx`, `KnowledgePage.tsx`, `AgentsWorkbench.tsx`, `AutomationsPage.tsx`, `ToolboxPage.tsx`, `SettingsModal.tsx`)**: Removed top-bar DevOps pills (`PG17 · RustFS · DocReader · 沙箱在线`, `自主 Agent · 沙箱就绪 · 33 工具`, raw `sess-*` IDs) and replaced dense engineering jargon (`HS256 JWT`, `PBKDF2`, `SQL RBAC`, `HITL`, `DLP`, `2-Hop GraphRAG`, `Semble`, `/workspace/uploads/`) with plain, concise office language built for everyday employees.

## [0.1.89] - 2026-12-10
### Verification & Release Gate — 60-Point Zero-Residue Live Smoke Suite (`make smoke`) & 8-Hour Marathon Milestone
- **60-Point Live Full-Stack & Security Smoke Suite (`scripts/smoke-e2e.sh`)**: Expanded `make smoke` from 53 to **60 live zero-residue assertions**, adding runtime verification of all 10 pluggable Go drivers (`/api/v1/system/drivers`), exact 33 built-in Right-Path tools (`/api/v1/tools/catalog`), 8 online DocReader engines (`/api/v1/parser/engines`), unauthenticated inline storage path traversal rejection, escaped `ILIKE` session wildcard queries, Security Center DLP + cloud-metadata SSRF self-test, and live SVG upload → `?inline=1` download Stored-XSS neutralization (`application/octet-stream` + `attachment` + `nosniff` + `default-src 'none'; sandbox` + clean object GC).
- **8-Hour Continuous Improvement Marathon Final Release (`v0.1.89`)**: Synchronized `server/`, `web/`, and all open-source documentation (`README.md`, `ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/TOOLS.md`, `docs/WMA_PARITY.md`) to **`v0.1.89`**.

## [0.1.88] - 2026-12-10
### Quality, Security & Final 8-Hour Milestone Alignment — Core Foundation Coverage (`crypto` 90.5%, `observability` 88.0%, `security` 78.4%) & Live OpenAI SSE E2E
- **Core Foundation Coverage Sprint (`vault_edge_test.go`, `security_edge_test.go`, `tracer_edge_test.go`)**: Added race-clean boundary tests for AES-256-GCM tamper/cross-key/PBKDF2 malformed hash defenses (`internal/crypto` **`79.8% → 90.5%`**), Eino `OnStart`/`OnEnd`/`OnEndWithStreamOutput`/`OnError` callback lifecycle (`internal/observability` **`76.0% → 88.0%`**), and Windows PE/Mach-O/PDF magic bytes + IPv6/SafeHTTPClient SSRF guards (`internal/security` **`75.0% → 78.4%`**).
- **Live OpenAI Gateway Streaming E2E**: Verified `POST /v1/chat/completions` (`stream: true`, `include_usage: true`) with a scoped `cd_sk_...` key against live `deepseek-v4.1-flash` (`HTTP 200`, streamed chunks, usage payload, `[DONE]`, and `X-RateLimit-Remaining-Requests: 29/30`) with zero-residue cleanup.
- **Full Monorepo & Docs Synchronization**: Aligned `server/`, `web/`, `README.md`, `ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/TOOLS.md`, and `docs/WMA_PARITY.md` to **`v0.1.88`**.

## [0.1.87] - 2026-12-10
### Quality, CI & Live Regression — Zero-Dep Node 22 Frontend Unit Test Suite, `cronPreview` Range Guard & 2,042 req/s Soak Verification
- **Zero-Dependency Frontend TypeScript Unit Tests (`web/tests/lib.test.ts`, `web/package.json`, `.github/workflows/ci.yml`)**: Added native Node 22 `node --test` unit test coverage for `cronPreview.ts`, `textDiff.ts` (LCS + >250k fallback), `skillTemplates.ts`, `connectorTemplates.ts`, `workspacePrefs.ts`, and `api.ts` formatters with zero added npm dependencies, and wired `npm test` into GitHub Actions CI.
- **Cron Parser Edge-Case Fix (`web/src/lib/cronPreview.ts`)**: Tightened range parsing in `parseField` to strictly reject malformed multi-hyphen ranges (e.g., `1-2-3`) instead of silently dropping trailing segments.
- **Live Full-Stack Regression & Sustained Soak**: Re-verified both persistent Eval Suites (`evals-778d106c` & `evals-0f1e3a28`) against live `deepseek-v4.1-flash` → **`6/6 (100% PASS)`**; 80-concurrency 2,400-request mixed soak (incl. 300 real PG17 hybrid RAG queries) reached **`2,042.5 req/s`, `0/2,400` errors, `p50=16.5ms`, `p95=81.6ms`**. Synchronized full monorepo version to **`v0.1.87`**.

## [0.1.86] - 2026-12-10
### Quality & Security — `browser_browse` Link Scheme Hardening & `internal/drivers` Coverage Sprint #5
- **Browser Extracted Link Scheme Guard (`drivers/browser_tool.go`)**: Extended `BrowseWebPage` link sanitizer to reject `data:`, `vbscript:`, and `file:` URIs (in addition to `javascript:` and `mailto:`) before returning extracted links to LLM context.
- **Real Edge-Case Bugfixes (`wiki_v11_engine.go`, `weknora_docreader.go`)**: Fixed `extractFirstSummaryLine` to track Markdown code/Mermaid fence state so leading diagram/code blocks never pollute Wiki page summaries, and hardened `firstSlice` to ignore whitespace-only slices before falling back.
- **Drivers Coverage Sprint (`drivers/drivers_coverage_sprint_test.go`)**: Added race-clean coverage across 11 driver modules pushing `internal/drivers` **`36.2% → 38.7%`** (33-tool catalog integrity, `intFromAny`, `IsReadableTextArtifact`, `SliceLinesWindow`, `NewStreamingHTTPClient`, `buildEmbedCacheKey`, 8-engine DocReader catalog & routing, Wiki slug/summary helpers, `AdaptiveChunker` 4 strategies + parent-child mode, `EinoAgentEngine.buildToolInfos` allowlist + MCP binding, `IMManager` counters, `BrowseWebPage` SSRF guard, and fallback stubs).

## [0.1.85] - 2026-12-10
### Docs, DB & Runtime Verification — Complete `docs/` Parity (`API`/`TOOLS`/`PLUGINS`), 14-Migration Idempotency Test & Offline Sandbox Audit
- **Permanent Migration Idempotency Guard (`db/migrations_test.go`)**: Added `TestEmbeddedMigrationsIdempotentDDL` verifying all 14 embedded PostgreSQL 17 migrations enforce `IF NOT EXISTS` on every `CREATE TABLE / INDEX / EXTENSION` and `ADD COLUMN` statement (`0` violations).
- **Offline Sandbox Live Audit (`corpdock/sandbox:latest`)**: Verified `--network=none --user sandbox` execution of DuckDB SQL, WenQuanYi Chinese chart PNG rendering (`14.5 KB`), and offline Model2Vec Semble semantic code search.
- **Complete Open-Source Docs Parity (`docs/TOOLS.md`, `docs/PLUGINS.md`, `docs/API.md`, `README.md`, `ARCHITECTURE.md`, `docs/WMA_PARITY.md`)**: Fixed stale `23 → 33` tool count in `docs/API.md`, added Section 21 documenting `v0.1.58`–`v0.1.85` enterprise security boundaries, updated `docs/TOOLS.md` & `docs/PLUGINS.md` with Singleflight embedding cache (`1,728 req/s`) and sandbox/storage limits, and aligned `53`-check smoke metrics.

## [0.1.84] - 2026-12-10
### UI, UX & Release Alignment — 3-Role Full-Viewport Verification, Member `full_access` UI Guard & Monorepo Version Sync
- **Chat Permission Mode RBAC UI Parity (`App.tsx`, `ChatWorkbench.tsx`, `AgentChatPanel.tsx`)**: Passed `currentUserRole` into `AgentChatPanel` so regular `member` accounts see a clear read-only `默认安全权限` safety indicator (matching backend `v0.1.82` RBAC enforcement) instead of a clickable `full_access` toggle that returns `403`.
- **Global Scrollbar Overflow Guard & Version Sync (`index.css`, `web/package.json`, `web/package-lock.json`, `SettingsModal.tsx`, Go server)**: Added `html, body { overflow-x: clip; }` eliminating transient 6px horizontal scroll shifts on Wiki view transitions, and synchronized frontend package metadata, fallback badge, `/api/v1/health`, and Prometheus `corpdock_build_info` to **`v0.1.84`**.
- **Full 3-Role × 3-Viewport Chrome DevTools Sweep**: Verified `super_admin` (30 views), `dept_admin` (21 views), `member` (11 views), Mobile (`375×812`), and Tablet (`768×1024`) with **0 console errors, 0 warnings, 0 issues, 0 missing form attributes, and 0 horizontal overflows**.

## [0.1.83] - 2026-12-10
### Quality & Tests — Backend Unit Coverage Sprint #4 (`internal/config` 100%, `internal/core` 100%, Deterministic Driver Registry)
- **Deterministic & Typed-Nil-Safe Driver Registry (`core/registry.go`, `registry_test.go`)**: Fixed non-deterministic channel ordering in `Registry.Summary()` (`sort.Strings`), guarded `safeName` against typed-nil pointers via reflection, and made `RegisterChannel` nil-receiver/nil-map safe (`internal/core` `0.0% → 100.0%`).
- **Config, Governance & API Coverage Expansion (`config_test.go`, `gov_coverage_sprint_test.go`, `api_coverage_sprint_test.go`, `gov/billing.go`)**: Added race-clean suites covering `config.Load()` defaults & env overrides (`internal/config` `0.0% → 100.0%`), `BillingEngine` bounds/nil-guards (caught & fixed a real nil-store dereference panic in `BillingEngine.Recharge`), `AutomationScheduler` lifecycle, `BuildSkillZip`/`ParseSkillZip` + scanner round-trip, Tri-IM outbound masking/signing/HTTP mock delivery (`internal/gov` `55.8% → 59.5%`), and `withCORS`/Gateway/Health/Drivers/Masking helpers (`internal/api` `16.7% → 17.0%`).

## [0.1.82] - 2026-12-10
### Security — Deep Chat/Artifact/Agent/Embed/Memory Boundary Hardening (`53`-Check Smoke Suite)
- **Artifact Download Stored-XSS Neutralization (`router.go`)**: Added `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `isActiveWebContent` downgrade (`application/octet-stream` + `attachment` even with `?inline=1`) to `GET /api/v1/artifacts/{id}/download`, neutralizing malicious `.svg`/`.html`/`.js` sandbox artifacts.
- **Chat Stream Session Hijacking, Cross-Dept Agent/KB & `full_access` Guards (`router.go`, `chat_v9_handlers.go`)**: Enforced `canAccessSession`, `canAccessAgent`, and `canAccessKB` inside `POST /api/v1/chat/stream`; blocked regular `member` accounts from escalating `permission_mode` to `full_access` via `PATCH /api/v1/sessions/{id}` or `/chat/stream`; escaped `ILIKE` wildcards and filtered internal `eval`/`openai_api` channels in `GET /api/v1/sessions/search`.
- **Department Scope Escalation Prevention (`rbac_guard.go`, `wma_handlers.go`, `wma_v2_handlers.go`, `workbuddy_v7_handlers.go`)**: Added `resolveManagedDeptScope` preventing `dept_admin` accounts from creating or re-scoping Agents, Knowledge Bases, or MCP Connectors into sibling departments or company-wide `dept-root` / `publish_scope: "all"` scope; enforced `canAccessAgent` on Automation and Embed Channel agent bindings, required explicit `agent_id` for `dept_admin` embed channels, restricted public `/embed/{id}/chat` sessions to channel-owned `sess-emb-<id>-` prefixes + 8,000-char prompt cap, capped `/memories/import` to 128 KiB / 200 lines, and sanitized memory export filenames. Added race-clean `round81_security_test.go` and expanded `make smoke` to **53 live assertions**.

## [0.1.81] - 2026-12-10
### Security, Ops & Docs — Billing Summary Dept Isolation, Backup Script CLI Args & Full Open-Source Docs Sync
- **Dept-Admin Billing Summary Isolation (`v3_handlers.go`, `scripts/smoke-e2e.sh`)**: Scoped `GET /api/v1/billing/summary` (`totals`, `by_user`, `by_model`, `by_department`, `daily_trend`, `ledger`) strictly to `p.DepartmentID` for `dept_admin` principals (matching `GET /api/v1/billing/export`), and expanded `make smoke` to **48 live assertions**.
- **Backup Script CLI Argument Parity & DR Verification (`scripts/backup.sh`)**: Updated `backup.sh` to accept optional positional arguments (`./scripts/backup.sh <backup_root> <keep_days>`) matching `docs/DEPLOYMENT.md`; live-verified full `backup.sh` + `restore.sh --dry-run` (`SHA-256 OK`, `247` PG17 objects).
- **Open-Source Documentation Sync (`README.md`, `ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/WMA_PARITY.md`)**: Updated all architectural specs, security defenses, 6-container `(healthy)` healthchecks, 80-concurrency `1,728 req/s` RAG soak benchmarks, `427/427` app-wide form a11y milestone, and `48`-check smoke instructions to `v0.1.81`.

## [0.1.80] - 2026-12-10
### Security — OWASP CSV Formula Injection Neutralization & Dept-Admin Audit/Billing Export Isolation
- **Cross-Department Audit & Billing Isolation for `dept_admin` (`enterprise_handlers.go`, `export_diag_handlers.go`)**: Enforced department SQL scoping inside `buildAuditQueryFilters` (`GET /api/v1/audit/logs`, `GET /api/v1/audit/export`, and 7-day security alert counter) and `handleExportBillingLedger` (`GET /api/v1/billing/export`) so `dept_admin` roles can only inspect or export records from their own department (never super-admin or sibling departments), and escaped `ILIKE` wildcards in audit keyword search.
- **OWASP CSV/Excel Formula Injection Guard Across All 4 CSV Exporters (`export_diag_handlers.go`, `skills_v6_handlers.go`, `rag_v8_handlers.go`)**: Added `sanitizeCSVCell` / `sanitizeCSVRow` neutralizing cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` while preserving pure negative decimal numbers (e.g., `-0.1560`) for finance spreadsheets, added `X-Content-Type-Options: nosniff`, and sanitized `kbID` in FAQ export `Content-Disposition` headers. Added race-clean `export_csv_security_test.go` and expanded `make smoke` to **47 live assertions**.

## [0.1.79] - 2026-12-10
### UI & A11y Milestone — 100% App-Wide Form Control Accessibility (`0` Missing `id`/`name` Across All 40+ Components)
- **Final 81 Knowledge Controls Cleared (`KBFAQWorkbench.tsx`, `KBGraphPanel.tsx`, `KnowledgePage.tsx`)**: Bound every remaining input, select, textarea, radio, checkbox, and modal close/action icon button across FAQ management & dry-run batch import, 2-Hop GraphRAG canvas/list/query/LightRAG settings, KB retrieval playground, chunk/rechunk/tag/URL/paste/FAQ modals, and Rerank/RAGFlow plugin forms with explicit `id`, `name`, `htmlFor`, and `aria-label`.
- **App-Wide Zero-Gap Verification**: Automated JSX-aware scanner verified **0** form controls missing `id`/`name` across the entire `web/src/` codebase (`App.tsx` + all 39 components).

## [0.1.78] - 2026-12-10
### UI & A11y — Workspace Form A11y Sweep #2 (Eval Workbench, MCP Connectors, Skills IDE & Agents 5-Tab Workbench)
- **79 Form Controls Cleared Across 4 Core Workbenches (`EvalWorkbench.tsx`, `ConnectorsPage.tsx`, `SkillsPage.tsx`, `AgentsWorkbench.tsx`)**: Bound every input, select, textarea, checkbox, and modal close/swatch button across Eval suite/case builders, 3-step MCP Connector wizard & tool tester, Skills IDE / security risk override / ZIP upload / batch scope & category modals, and the 5-tab Agents Workbench (Basic, Caps, ReAct/Tool Matrix, Sandbox, Channels, Access/A2A, Canary Routing & LCS Diff modal) with explicit semantic `id`, `name`, `htmlFor`, and `aria-label`.

## [0.1.77] - 2026-12-10
### UI & A11y — Full-App Workspace Form A11y Sweep #1 (11 Core Modules) & Zero `#2563EB` Legacy Blue Cleanup
- **Core Chat, Modals & Navigation A11y (`App.tsx`, `LoginModal.tsx`, `SessionShareModal.tsx`, `CommandPaletteModal.tsx`, `ApprovalsInboxDrawer.tsx`, `EmbedWidgetView.tsx`, `ChatWorkbench.tsx`, `AgentChatPanel.tsx`)**: Added semantic `id`, `name`, `htmlFor`, `autoComplete`, and `aria-label` across every remaining form control and icon close button in login, session share, command palette, approvals drawer, embedded chat widget, session search/rename, and save-to-KB modal.
- **Automations, SQL DataSources, Parser Engines & Living Wiki A11y (`AutomationsPage.tsx`, `DataSourcesPanel.tsx`, `ParserEngineSettingsPanel.tsx`, `WikiPage.tsx`)**: Bound all remaining inputs, selects, checkboxes, and Markdown/SQL editors with explicit `id`/`name`/`htmlFor`/`aria-label`, replaced orphan `<label>` wrappers over button groups, and eliminated the final 2 `#2563EB` legacy blue hex literals across `web/src/` (`ParserEngineSettingsPanel.tsx`, `KBGraphPanel.tsx`).

## [0.1.76] - 2026-12-10
### Performance & Verified — Query Embedding TTL Cache + Singleflight Coalescing, Pooled HTTP Client & 6/6 Live Eval Regression
- **Query Embedding TTL Cache & Singleflight Deduplication (`drivers/embedding_cache.go`, `drivers/pg_knowledge.go`)**: Identified via 80-concurrency live mixed soak that repeated hot RAG queries were fanning out redundant upstream embedding HTTP calls (causing `p95=1,753ms` and burst timeouts); added a bounded 512-entry 15-minute TTL LRU cache with singleflight coalescing and a shared pooled `http.Client` (eliminating per-query TLS handshakes).
- **Race-Clean Singleflight Tests (`drivers/embedding_cache_test.go`)**: Verified 32 concurrent workers coalesce into strictly 1 upstream compute call, returned slices are isolated clones, errors are never cached, and cache size stays strictly bounded under eviction.
- **Live Regression Benchmarks**: Re-ran both persistent Eval Suites (`evals-0f1e3a28` & `evals-778d106c`) against live `deepseek-v4.1-flash` (`6/6 PASS`, `score=100` on every case); 80-concurrency 2,400-request mixed soak (incl. 300 real PG17 hybrid RAG queries) improved from `116.0 req/s` / `p95=1,753.4ms` / `3 timeouts` to **`1,728.4 req/s` (`14.9x`) / `p95=79.1ms` (`-95.5%`) / `0/2,400 errors`**, with Go goroutines steady at `12 → 13` and `corpdock-server` RSS at `55.65 MiB`.

## [0.1.75] - 2026-12-10
### Security — Object Storage Stored-XSS Neutralization, Cloud Endpoint SSRF & LocalRoot Guard, 128 MiB Put Cap & KB ZIP Bomb Hardening
- **Inline Object Download Stored-XSS Neutralization (`storage_v11_handlers.go`)**: Added `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` on `GET /api/v1/storage/download`, and downgraded active web content types/extensions (`.svg`, `.html`, `.htm`, `.xhtml`, `.js`, `.xml`) to `application/octet-stream` + `Content-Disposition: attachment` even when `inline=1` is requested.
- **Object Storage SSRF, LocalRoot Boundary & Key Traversal Hardening (`drivers/object_store.go`, `storage_v11_handlers.go`)**: Added `ValidateObjectStorageConfig` across settings save, probe (`/api/v1/storage/test`), and one-click migration (`/api/v1/storage/migrate`) to block cloud metadata SSRF (`169.254.169.254`, `100.100.100.200`, `metadata.google.internal`), cross-container probes (`postgres`, `rustfs` from cloud presets), out-of-bounds `local_root` paths (e.g., `/etc`, `/`), and `javascript:` `console_url` injection; enforced `SanitizeObjectKey` on object uploads & deletes, 64 MiB HTTP upload limit, and 128 MiB `DynamicObjectStore.Put` OOM cap.
- **Cross-Platform KB ZIP Anti-Zip-Slip & 32 MiB Decompression Cap (`kb_archive_handlers.go`)**: Normalized Windows backslashes before `path.Clean`, blocked absolute-path archive entries, and enforced a 32 MiB cumulative decompression cap against ZIP bombs. Added race-clean `storage_archive_security_test.go` and expanded `make smoke` to **45 live assertions**.

## [0.1.74] - 2026-12-10
### UI, A11y & UX — Knowledge Base 10-Tab Wizard Zero-Issue A11y & `dept_admin` 403 Fix, Interactive Preview TOC & Mermaid Cleanup
- **Eliminated `dept_admin` 403 Console Error in KB Wizard (`App.tsx`, `KnowledgePage.tsx`, `KnowledgeBaseWizardModal.tsx`)**: Passed `currentUserRole` into `KnowledgePage` and `KnowledgeBaseWizardModal` so non-`super_admin` roles (`dept_admin`) no longer issue an unauthorized `GET /api/v1/storage/settings` request when opening the 10-tab Create/Edit Knowledge Base wizard.
- **Complete 10-Tab KB Wizard A11y & Emerald Harmony (`KnowledgeBaseWizardModal.tsx`)**: Added semantic `id`, `name`, `htmlFor`, and `aria-label` across every control and icon button across all 10 wizard tabs (Basic, Models, Vector, Parser Rules, Chunking + Live Debugger, Image VLM, Audio ASR, Knowledge Graph, Advanced Rerank/HyDE, Storage), replaced non-control `<label>` wrappers to eliminate Chrome DevTools form-association warnings, and harmonized Knowledge Graph relation tag borders to `#047857`.
- **Interactive Document Preview TOC & Mermaid Error Guard (`DocumentPreviewDrawer.tsx`, `MermaidDiagram.tsx`)**: Converted Document Preview Drawer TOC headings into smooth-scrolling interactive anchor buttons with active deep-emerald highlighting, added `aria-label` to close & zoom buttons, enabled Mermaid `suppressErrorRendering: true`, and cleaned up any orphan error DOM nodes on malformed diagram syntax.

## [0.1.73] - 2026-12-10
### Hardened & Ops — Docker Sandbox OOM Output Cap, 50 MiB Upload Guard, Timeout Unblock & 6-Container `(healthy)` Healthchecks
- **Docker Sandbox OOM & Goroutine-Leak Guard (`drivers/docker_sandbox.go`)**: Replaced unbounded `bytes.Buffer` streams in `DockerSandbox.Exec` with `limitedBuffer` (2 MiB cap per stream with silent drain + explicit truncation notice so runaway sandbox stdout can never OOM `corpdock-server`), added context-cancel stream closing so timed-out execs never leak goroutines, enforced a 50 MiB upload ceiling with partial-file cleanup in `UploadFile`, and capped `lastActiveAt` at 2,048 entries with oldest/stale eviction.
- **Sandbox Security & Symlink-Escape Unit Suite (`drivers/docker_sandbox_test.go`)**: Added race-clean tests verifying `limitedBuffer` draining/truncation, `sanitizeID`/`safeJoin` path traversal defense, real OS symlink escape blocking (direct file symlink & ancestor directory symlink), hidden/symlink exclusion in `ListOutputs`, 50 MiB upload rejection & cleanup, and concurrent `lastActiveAt` cap enforcement.
- **Full 6-Container Compose Healthchecks & Privilege Hardening (`docker-compose.yml`)**: Added native `healthcheck` (`wget` probes) and `security_opt: [no-new-privileges:true]` to `server` and `web`, and upgraded `web`'s dependency on `server` to `condition: service_healthy` so all 6 containers report `(healthy)` in `docker compose ps`.

## [0.1.72] - 2026-12-10
### Security & Resilience — OpenAI Gateway Session Anti-IDOR, Spec-Compliant SSE Usage, Bounded Limiters & Truncated `<think>` Guard
- **OpenAI Gateway Session Anti-IDOR (`openai_gateway_handlers.go`)**: Enforced `canAccessSession` whenever clients supply `X-CorpDock-Session-ID` on `POST /v1/chat/completions`, blocking cross-user session hijacking with `403 session_access_denied` + `rbac_denied` audit logs, and validated `user_id`/`agent_id` existence on `POST /api/v1/api-keys` (`400` instead of raw FK `500`).
- **OpenAI SSE `include_usage` Spec Alignment (`openai_gateway_handlers.go`)**: Emitted the dedicated final usage SSE chunk (`choices: []`, `usage: {...}`) right after `finish_reason: "stop"` when `stream_options.include_usage` is true, matching official OpenAI Python/Node/LangChain/Cursor SDK expectations.
- **Bounded Rate-Limiter Eviction & Truncated Reasoning Guard (`openai_gateway_handlers.go`, `auth_rbac.go`, `agent_resilience.go`)**: Added automatic stale-bucket pruning with a `4096` hard cap to both `apiKeyRateLimiter` and `loginRateLimiter`, and hardened `StripOrphanThinkTags` to cleanly strip dangling unclosed `<think>` blocks caused by `max_tokens` truncation.

## [0.1.71] - 2026-12-10
### Hardened & Tested — RAG Hybrid SQL Wildcard Escaping, GraphRAG KB-Scope Isolation, RRF/Reranker Clamping & Drivers Coverage Sprint
- **SQL `ILIKE` Wildcard Escaping & Vector NaN Guard (`pg_knowledge.go`, `graph_v11_engine.go`)**: Escaped `\`, `%`, and `_` via `escapeLikePattern` + `ESCAPE '\'` across keyword/hybrid search and GraphRAG entity seed discovery (preventing `"%"` or `"100%"` queries from matching every chunk with a bogus exact-match boost), and sanitized non-finite (`NaN`/`±Inf`) embedding floats inside `formatVector`.
- **GraphRAG Multi-Hop KB-Scope Enforcement & Deterministic Alias Dedup (`graph_v11_engine.go`)**: Added explicit `kbFilter` (`kb_id = ANY($3)`) enforcement to Step 3 (reached entity metadata) and Step 4 (linked source chunks) inside `QueryGraph2Hop`, and refactored `deduplicateGraph` into a 2-pass deterministic alias merger fixing order-dependent duplicate entity nodes.
- **RRF Deduplication, Score Clamping & Runtime SSRF Defense (`rag_reranker.go`, `pg_knowledge.go`, `graph_v11_engine.go`)**: Fixed duplicate `ChunkID` rank overwrite inside `FuseRRF`, clamped raw & external reranker logit scores to `[0, 1]`, and added runtime `ValidateServiceEndpointURL` guards to `ExternalReranker`, `OpenAICompatEmbedding`, and `LightRAGClient`. Added comprehensive race-clean `rag_graph_deep_test.go`.

## [0.1.70] - 2026-12-10
### Security & Hardened — Tri-IM Mandatory Webhook Signature Enforcement, Card Approval RBAC & Cross-Platform Leak Closure
- **Mandatory Webhook Signature Verification (`im_v2_handlers.go`, `im_security_test.go`)**: Closed a signature-omission bypass across Feishu, DingTalk, and WeCom webhooks (`POST /webhook` and WeCom `GET /webhook?echostr=...`) — whenever an encrypted channel secret is configured, omitting signature headers now fails closed with `401 Unauthorized` (preserving Feishu's stateless `url_verification` challenge).
- **IM Interactive Card Approval RBAC & Anti-Spoofing (`im_v2_handlers.go`, `rbac_guard.go`)**: Enforced bound/active `dept_admin`/`super_admin` verification before processing HITL card approvals over IM webhooks (blocking unbound guests, offboarded staff, and non-admin self-approvals with `403` + audit `im_card_approval_denied`), bound `POST /card-callback` reviewer strictly to the authenticated JWT principal, and locked `GET /api/v1/channels/bridge-status` to `dept_admin`/`super_admin` to prevent colleague external-ID scraping.
- **Cross-Channel Async Reply Isolation & Bounded Queues (`gov/im_outbound.go`, `im_v2_handlers.go`, `drivers/im_manager.go`)**: Added `DeliverIMNotificationToPlatform` so `?async=1` replies deliver strictly to the originating IM platform instead of broadcasting across all platforms, bounded async worker concurrency to 16 in-flight runs (`429` backpressure), and enforced a hard `4096`-entry cap on the IM event deduplication cache. Expanded `make smoke` to 42 live assertions.

## [0.1.69] - 2026-12-10
### Polished — Complete 17-Tab Settings Modal A11y Zero-Issue Sweep & Deep-Emerald Harmony
- **Zero-Issue Settings & Modals Accessibility (`EnterprisePage.tsx`, `TracesPage.tsx`, `StorageCenterPage.tsx`, `WebSearchSettingsPanel.tsx`, `SecurityCenterPage.tsx`, `PolicyManagerPanel.tsx`, `ModelsPage.tsx`, `CommandsMemoryPage.tsx`, `AssetsPage.tsx`, `BillingPage.tsx`, `SettingsModal.tsx`)**: Added semantic `id`/`name`/`htmlFor`/`aria-label` across 100% of Settings tabs, filter bars, and nested creation/editing modals, eliminated unlabeled icon-only delete/close buttons, and replaced non-control `<label>` wrappers with semantic `<div>` labels.
- **Visual Brand Consistency (`StorageCenterPage.tsx`, `EnterprisePage.tsx`)**: Harmonized the one-click cloud migration panel and Web Embed hero icon badge from indigo accents to CorpDock's deep forest-emerald palette (`#047857`/`#065F46`).

## [0.1.68] - 2026-12-10
### Hardened & Tested — Super-Admin Self-Lockout Guard, Billing Finite/Range Bounds & Cost Calculation Unit Tests
- **Super-Admin Self-Lockout Prevention (`enterprise_handlers.go`, `scripts/smoke-e2e.sh`)**: Blocked disabling (`status: "disabled"`) or demoting the authenticated caller's own account or default `user-admin` inside `PATCH /api/v1/users/{id}` (`400 Bad Request`), preventing accidental admin lockout; expanded `make smoke` to 39 live assertions.
- **Billing Math Extraction & Finite Bounds (`gov/billing.go`, `gov/billing_calc_test.go`, `v3_handlers.go`)**: Extracted pure `CalculateTokenCost` with negative/cache-overflow clamping and race-clean unit tests, and enforced finite range validation on credit recharge (`0 < amount <= 100M`), exchange rate (`1..100,000`), and non-negative low-balance alert thresholds.
- **Billing Modals A11y (`BillingPage.tsx`)**: Added semantic `id`/`name`/`htmlFor`/`aria-label` on Recharge and Settings dialogs and close buttons.

## [0.1.67] - 2026-12-10
### Hardened — Living Wiki Space RustFS GC, Editor Anti-Spoofing, Plugin SSRF Guard & Duplicate Slug 409
- **Zero-Orphan Wiki RustFS GC (`wiki_v11_handlers.go`)**: Deleting a Wiki space now recursively garbage-collects uploaded private codebase ZIPs (`wiki/code-repos/{spaceID}/`) and archived export bundles (`wiki/exports/{spaceID}/`) in RustFS, returning `object_gc_count`.
- **Revision Editor Anti-Spoofing & Safe Exports (`wiki_v11_handlers.go`)**: Bound `SavePageEdit` and `RestorePageRevision` editor identity strictly to the authenticated JWT principal (preventing client-supplied editor spoofing) and sanitized `handleExportWikiZip` `Content-Disposition` filenames.
- **Wiki Plugin SSRF Guard & Clean 409 Handling (`wiki_v11_handlers.go`)**: Enforced `security.ValidateServiceEndpointURL` on `deepwiki_base_url` inside `PUT /api/v1/wiki/plugins` and returned clean `409 Conflict` instead of raw `500` on duplicate page slugs.

## [0.1.66] - 2026-12-10
### Hardened & Fixed — Exact-Match Trace Privacy, Colleague Directory Redaction, Eval Read RBAC & General-Agent Automation Run Fix
- **Trace Ownership & Substring Leak Closure (`wma_v2_handlers.go`)**: Replaced `ILIKE '%user_id%'` with strict `t.user_id=$N` equality for non-super-admins on `GET /api/v1/traces` (closing prefix-collision leaks like `user-fin1` matching `user-fin10`), tightened `GET /api/v1/traces/{id}` to reject empty-owner system traces for non-super-admins, and unified default fallback `agent_color` from `#2563EB` to `#047857`.
- **Employee Directory Privacy & Eval Read RBAC (`enterprise_handlers.go`, `rbac_guard.go`, `privacy_rbac_test.go`, `scripts/smoke-e2e.sh`)**: Redacted colleagues' `email`, `monthly_budget_usd`, `used_budget_usd`, `has_password`, and external IM bindings for regular `member` callers on `GET /api/v1/users` (preserving full self-row visibility); locked `GET /api/v1/evals/*` to `dept_admin`/`super_admin` and expanded `make smoke` to 38 live assertions.
- **General-Agent Automation Run Fix (`wma_v2_handlers.go`)**: Fixed `handleRunAutomationNow` falling back to nonexistent `"agent-analyst"` when `automation_tasks.agent_id IS NULL` (now routes cleanly to CorpDock's General Agent `""`).

## [0.1.65] - 2026-12-10
### Hardened & Polished — Agent Versioning/Traffic Anti-IDOR, Runtime Listing RBAC & Settings Modal A11y Polish
- **Agent Versioning & Publishing Full Anti-IDOR (`wma_v2_handlers.go`, `agent_versions_security_test.go`)**: Enforced `canAccessAgent` (`404`/`403`) across all 10 agent lifecycle handlers (clone, access config, publish scope, A2A card, list/create/delete/rollback versions, traffic weights, metrics); added `validateTrafficWeights` rejecting negative or out-of-range (`0..100`) weights, scoped version deletion strictly to `WHERE id=$1 AND agent_id=$2`, and recorded authenticated JWT `published_by`.
- **Docker Runtimes RBAC (`rbac_guard.go`, `scripts/smoke-e2e.sh`)**: Locked `GET /api/v1/runtimes` to `dept_admin`/`super_admin` (preventing container ID/workspace enumeration by regular members) and expanded `make smoke` to 37 live checks.
- **Settings Center Accessibility (`SettingsModal.tsx`, `ModelsPage.tsx`, `CommandsMemoryPage.tsx`)**: Added semantic `id`/`name`/`htmlFor`/`aria-label` across Settings module toggles, GraphRAG/Sandbox/Wiki panels, Model search input (clearing Chrome DevTools `[issue]` warning), and Memory row icon buttons.

## [0.1.64] - 2026-12-10
### Hardened — SQL DataSource Anti-IDOR & DSN Guard, Agent Binding Isolation, Connector Secret Masking & Approval Anti-Spoofing
- **SQL DataSource Cross-Dept Anti-IDOR & Internal DB Guard (`datasource_handlers.go`, `enterprise_rbac_deep_test.go`)**: Enforced `canAccessDataSource` across update, delete, connectivity test, schema inspect, and SQL query endpoints (`403` cross-dept) and added `validateDataSourceDSN` blocking cloud metadata IPs and restricting internal `postgres`/`corpdock-postgres` DSNs to `super_admin` only.
- **Agent Binding & Cross-Dept Anti-IDOR (`wma_handlers.go`)**: Validated `canAccessKB` on `kb_ids` and `canAccessSkill` on `skill_ids` during Agent create/update and enforced `canAccessAgent` on Agent update/delete (`403`).
- **MCP Connector Secret Masking, Anti-IDOR & Approval Anti-Spoofing (`workbuddy_v7_handlers.go`, `v3_handlers.go`, `rbac_guard.go`, `scripts/smoke-e2e.sh`)**: Filtered connector listings by department/user visibility, masked `auth_config` and `custom_headers` for non-super-admins, enforced `canAccessConnector` on update/delete/sync/call, locked `GET /api/v1/connectors/stats` to `dept_admin`/`super_admin`, bound HITL approval reviewer identity strictly to the authenticated JWT principal, and expanded `make smoke` to 36 live assertions.

## [0.1.63] - 2026-12-10
### Hardened — Public Share Snapshot DLP Redaction, Slash Command RBAC & Session Chat-Image GC
- **Public Share Snapshot Automatic DLP Redaction (`share_handlers.go`, `share_commands_security_test.go`)**: Integrated `gov.RedactSensitiveText` inside `SanitizeShareSnapshot` so public `/share/{token}` read-only links automatically redact OpenAI/CorpDock/GitHub/AWS/Alibaba/Tencent API keys, PEM blocks, Chinese ID numbers, and mobile phone numbers before snapshot persistence.
- **Slash Commands RBAC & Cross-Dept KB Binding Guard (`rbac_guard.go`, `workbuddy_v7_handlers.go`)**: Locked `POST`/`PUT`/`DELETE /api/v1/commands` to `dept_admin`/`super_admin` (preventing regular members from modifying company-wide prompt templates) and enforced `canAccessKB` on every `kb_ids` entry bound to a slash command.
- **Session Chat-Image RustFS GC, General-Agent Fork Fix & Safe Export Headers (`chat_v9_handlers.go`, `export_diag_handlers.go`, `scripts/smoke-e2e.sh`)**: Fixed `500` PostgreSQL `sessions_agent_id_fkey` crash when forking a General Agent session (`agent_id IS NULL`), added automatic RustFS `chat-images/{sessionID}/` garbage collection on session deletion (`chat_image_gc`), sanitized session export `Content-Disposition` filenames, and expanded `make smoke` to 33 live checks.

## [0.1.62] - 2026-12-10
### Hardened & Tested — SSRF FQDN/IPv6 Bypass Closure, Upload Magic-Byte Hardening, OTLP/Langfuse Path Fix & Coverage Sprint #2
- **SSRF Trailing-Dot FQDN & IPv4-Mapped IPv6 Closure (`url_guard.go`, `url_guard_deep_test.go`)**: Stripped trailing DNS dots (`.`) in `ValidateExternalURL` and `ValidateServiceEndpointURL` (blocking `corpdock-rustfs.` and `metadata.google.internal.` FQDN bypasses) and explicitly blocked IPv4-mapped IPv6 cloud metadata addresses (`[::ffff:169.254.169.254]`, `[::ffff:100.100.100.200]`).
- **Upload Magic-Byte Hardening (`upload_guard.go`)**: Added detection for truncated Windows DOS/PE headers (`MZ\x90\x00`) and enforced `%PDF-` signature validation on `.pdf` uploads while preserving plain-text files containing `"MZ"`.
- **OTLP & Langfuse Endpoint Path Normalization (`tracer.go`, `exporter_test.go`, `webhook_policy_deep_test.go`)**: Prevented double `/v1/traces/v1/traces` and `/api/public/ingestion` suffix duplication when admins paste full collector URLs; boosted `internal/observability` test coverage from `41.4%` → `76.0%` and `internal/security` from `69.8%` → `78%+` under `go test -race`.

## [0.1.61] - 2026-12-10
### Performance & Polish — On-Demand Code Splitting (`SettingsModal` & `KnowledgePage`), Nginx Security Headers & Emerald Favicon
- **Deep Code Splitting (`SettingsModal.tsx`, `KnowledgePage.tsx`)**: Converted all 11 Settings sub-panels and 4 heavy Knowledge Base modules (`KBGraphPanel`/Cytoscape, `KBFAQWorkbench`, `DocumentPreviewDrawer`, `KnowledgeBaseWizardModal`) to `React.lazy` on-demand chunks with conditional mounting, drastically shrinking `SettingsModal` and `KnowledgePage` shells and deferring `vendor-charts` (`514 kB`) and `cytoscape` (`452 kB`) until explicitly opened.
- **Nginx Defensive Security Headers (`web/nginx.conf`)**: Added `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` across HTML and static assets while preserving iframe compatibility for `/embed`.
- **100% Deep Forest-Emerald Entry Polish (`web/index.html`)**: Replaced final legacy `#165DFF` blue in the browser tab SVG favicon and text selection highlight with `#047857` / `#065F46`.

## [0.1.60] - 2026-12-10
### Hardened & Verified — KB Update/Delete Cross-Dept Anti-IDOR, Full RustFS Document/Image GC & Live Multimodal/Sandbox E2E
- **Critical KB ACL Takeover & Cross-Dept Delete Fix (`rbac_guard.go`, `rag_v4_handlers.go`, `kb_rbac_test.go`)**: Locked `PUT /api/v1/knowledge-bases/{id}` to `dept_admin`/`super_admin` in route RBAC and enforced `canAccessKB` inside both `handleUpdateKB` and `handleDeleteKB`, closing cross-department ACL rewrite and deletion vectors (`403`).
- **Zero-Orphan RustFS Object GC (`rag_v4_handlers.go`, `rag_v8_handlers.go`)**: Added recursive prefix garbage collection (`gcKBDocumentObjects` & `gcStoragePrefix`) across whole-KB deletion (`kb-docs/{kbID}/` + `kb-images/{kbID}/`), single-document deletion, and batch document deletion, returning `object_gc_count` in responses.
- **Unicode Character Count Consistency & 31-Point Smoke Suite (`v3_handlers.go`, `scripts/smoke-e2e.sh`)**: Unified `handleUploadKBFile` `chars` reporting from raw UTF-8 byte length to `len([]rune(md))` (matching `/reparse`); expanded `make smoke` to 31 live assertions and verified real DocReader gRPC (`.docx` + `.xlsx`) + real Docker Sandbox (`.xlsx` + `.png` chart + native table preview + session GC) end-to-end.

## [0.1.59] - 2026-12-10
### Hardened — Enterprise Skills 2.0 RBAC Isolation, `override-risk` Super-Admin Lock & RustFS Bundle GC
- **Privilege Escalation Prevention (`rbac_guard.go`, `skills_v6_handlers.go`)**: Locked `POST /api/v1/skills/{id}/override-risk` strictly to `super_admin` (preventing `dept_admin` bypass of blocked high-risk skills), locked `GET /api/v1/skills/stats` to `dept_admin`/`super_admin`, and replaced hardcoded `'Leo (企业超管)'` / `'enterprise-admin'` strings with authenticated JWT principal identity.
- **Cross-Department Skill Anti-IDOR (`skills_v6_handlers.go`, `skills_security_test.go`)**: Enforced `canAccessSkillPrincipal` (`allowed_dept_ids` & `allowed_user_ids`) across skill listing, detail inspection, batch operations, update/delete, file IDE upsert/delete, ZIP export, rescan, and scan-report download; capped individual skill text files at `2 MiB` (`413`) and sanitized `Content-Disposition` filenames against header injection.
- **Zero-Orphan RustFS Bundle GC & 29-Point Smoke Suite (`skills_v6_handlers.go`, `scripts/smoke-e2e.sh`)**: Deleting a ZIP-imported skill now automatically garbage-collects its archived `.zip` object in RustFS (`object_gc: true`); expanded `make smoke` from 27 to 29 live security assertions.

## [0.1.58] - 2026-12-10
### Fixed & Polished — Mobile `390×844` Responsive Overflow Fix & Accessibility (`a11y`) Polish
- **Zero Mobile Horizontal Overflow (`KnowledgePage.tsx`, `EmployeePortalPage.tsx`)**: Eliminated `90px` mobile overflow on Knowledge Base (fixed CSS Grid `min-width: auto`, unwrapped department pill, and `shrink-0` top action bar) and `447px` mobile overflow on Employee Portal (added `grid-cols-1`, `min-w-0` on featured skills/commands sections, and mobile-fluid search bar).
- **Accessibility (`a11y`) & Native Chrome Form Compliance (`AgentChatPanel.tsx`, `AgentsWorkbench.tsx`, `WikiPage.tsx`, `SkillsPage.tsx`, `EmployeePortalPage.tsx`, `AssetsPage.tsx`)**: Added semantic `id`, `name`, and `aria-label` attributes to main chat composer, portal/asset/agent/skills filters, wiki space/granularity/overwrite controls, and skill enablement/selection checkboxes; achieved `0` unlabeled buttons, `0` missing `id/name` form controls, and `0` Chrome DevTools `[issue]`/`error`/`warn` entries across all 8 primary views.

## [0.1.57] - 2026-12-10
### Verified & Docs Sync — Full Open-Source Docs Sync, Backup/Restore Dry-Run & 60-Concurrency Soak
- **Open-Source Documentation Sync (`README.md`, `docs/API.md`, `docs/DEPLOYMENT.md`)**: Updated capability matrix, API reference (Section 20 covering `v0.1.38`–`v0.1.57` endpoints), and production ops runbook (`make smoke`, `corpdock_llm_retries_total`, 60-concurrency benchmark).
- **Seed Brand Unification (`db.go`)**: Unified remaining seed chart style reference and demo embed channel color from legacy `#165DFF` to deep forest-emerald `#047857`.
- **Verified Disaster Recovery & 60-Concurrency Load Soak**: Executed live `make backup` + `scripts/restore.sh --dry-run` (SHA-256 verified, 247 database objects intact) and 60-concurrency 1,800-request mixed soak (`2,027.5 req/s`, `0` errors, `p50 12.0ms`, `p99 142.6ms`, `12→12` goroutines, zero memory/connection leaks).

## [0.1.56] - 2026-12-10
### Fixed & Hardened — Embed Channel Nullable Agent FK Fix, Origin Whitelist Enforcement, Token Masking & Tri-IM Outbound SSRF Guard
- **Fixed Embed Channel FK 500 & Default Palette (`workbuddy_v7_handlers.go`, `EnterprisePage.tsx`)**: Replaced hardcoded nonexistent `"agent-hr-policy"` default with nullable `agent_id` (routing cleanly to CorpDock's General Agent when 0 custom agents exist), added「通用全能企业助手（默认）」dropdown option, and unified default widget `primary_color` from legacy `#165DFF` to `#047857`.
- **Enforced `allowed_origins` & Token Masking (`workbuddy_v7_handlers.go`, `embed_origin_test.go`)**: Activated real `Origin` header whitelist enforcement on `POST /api/v1/embed/{id}/chat` and masked `em_` publish tokens on `GET /api/v1/embed-channels` for non-admin callers.
- **Tri-IM Outbound Webhook SSRF Guard (`enterprise_handlers.go`, `im_v2_handlers.go`)**: Enforced `security.ValidateServiceEndpointURL` on `outbound_webhook_url` across `PUT /api/v1/channels/{platform}` and `POST /api/v1/channels/{platform}/send-test`.

## [0.1.55] - 2026-12-10
### Fixed & Hardened — Automations Cron/Webhook SSRF Validation, Secret Masking, Webhook Test Fix & HITL Notes
- **Fixed Automations Webhook Test Contract (`workbuddy_v7_handlers.go`)**: `POST /api/v1/automations/{id}/webhook-test` now loads saved `webhook_targets` from DB when invoked with an empty body (fixing the 400 error on the UI「测 Webhook」button) and returns both `results` and `details`, while enforcing `security.ValidateServiceEndpointURL` against cloud metadata & internal containers.
- **Server-Side Cron & Webhook Validation + Secret Masking (`workbuddy_v7_handlers.go`, `automation_validation_test.go`)**: Enforced standard 5-field Cron validation (`robfig/cron/v3`) and Webhook target SSRF checks on create/update, masked `webhook_targets[*].secret` for non-admin callers on list, and wrapped `AutomationsPage.tsx` save errors in user-visible toasts.
- **HITL Approval Notes & Memory Export IDOR Fix (`v3_handlers.go`, `workbuddy_v7_handlers.go`, `ApprovalsInboxDrawer.tsx`)**: Added optional `review_note` input on pending high-risk tool approvals (recorded in audit logs and Tri-IM broadcast cards) and locked `GET /api/v1/memories/export` to `p.UserID` for non-super-admins (preventing cross-user memory export).

## [0.1.54] - 2026-12-10
### Added & Hardened — Trace-to-Eval Regression Flywheel, Trace CSV Export & OTLP/Langfuse SSRF Guard
- **Trace → Eval Regression Flywheel (`TracesPage.tsx`)**: Added 1-click「沉淀为评测用例」button and modal inside Trace Waterfall Detail view, enabling admins to promote real production traces (including `👎` feedback traces) directly into any persistent Eval Suite with customizable `must_contain` / `must_not_contain` assertions.
- **Trace Search, Feedback Filter & CSV Export (`TracesPage.tsx`)**: Added instant full-text keyword search, `👍/👎` employee feedback filter, and UTF-8 BOM CSV export of filtered traces.
- **Observability Endpoint SSRF Guard (`v3_handlers.go`)**: Enforced `security.ValidateServiceEndpointURL` on `otlp_endpoint` and `langfuse_host` across both `PUT /api/v1/observability/settings` and `POST /api/v1/observability/test`.

## [0.1.53] - 2026-12-10
### Added — Pre-Save Model Probe, Keyless Ollama Support, Parallel Batch Testing & 10 Enterprise Presets
- **Pre-Save Connectivity Probe (`POST /api/v1/models/probe`) & Keyless Ollama Support (`enterprise_handlers.go`, `model_probe_test.go`)**: Extracted shared `probeModelEndpoint` supporting Chat, Embedding, Rerank, VLM, and Audio probes, allowing keyless probes for local Ollama/vLLM endpoints (`localhost`, `host.docker.internal`, `:11434`), falling back to saved encrypted keys on edit, and enforcing SSRF protection (`400` on cloud metadata / internal CorpDock containers).
- **Parallel Batch Model Benchmark & Presets (`ModelsPage.tsx`)**: Upgraded「一键并发全部测试」to parallel `Promise.all` with average latency summary, added inline「保存前探测连通」button inside the Add/Edit Model Modal, and expanded 1-click presets to 10 models (DeepSeek V4.1 / Official Chat, Qwen3-Max, GLM-4-Flash, BGE-M3 Embedding/Reranker, Whisper-1, Local Ollama Qwen3).

## [0.1.52] - 2026-12-10
### Added — Security Center Live DLP & Dual-Layer SSRF Self-Test Workbench + Cloud Key Patterns
- **Expanded Enterprise DLP Engine (`policy_engine.go`)**: Added Alibaba Cloud AccessKey (`LTAI...`) and Tencent Cloud SecretId (`AKID...`) redaction patterns alongside OpenAI/CorpDock/GitHub/AWS keys, PEM private keys, Chinese ID cards, and mobile numbers, plus `RedactSensitiveTextDetailed` returning per-category match breakdown.
- **Security Self-Test API (`POST /api/v1/security/self-test`)**: Added `super_admin`-only live dry-run endpoint verifying DLP redaction output and dual-layer SSRF checks (external web-crawl guard vs internal MCP/plugin service endpoint guard), covered by race-clean `security_selftest_test.go`.
- **Interactive Security Center Workbench (`SecurityCenterPage.tsx` & `PolicyManagerPanel.tsx`)**: Added live DLP redaction tester and SSRF URL tester with 1-click preset probes (AWS metadata, internal `corpdock-rustfs`, enterprise LAN ERP); harmonized `PolicyManagerPanel.tsx` alert tint to `#F2FAF6`.

## [0.1.51] - 2026-12-10
### Fixed & Improved — OpenAI Gateway Standard Rate-Limit Headers, Agent RBAC, Metrics SQL Fix & SDK DX
- **Standard Rate-Limit Headers & OpenAI Error Types (`openai_gateway_handlers.go`)**: Added `AllowWithInfo` returning exact remaining quota & window reset seconds, emitting `X-RateLimit-Limit-Requests`, `X-RateLimit-Remaining-Requests`, `X-RateLimit-Reset-Requests`, and `Retry-After` (on `429 rate_limit_error`) across `/v1/models` and `/v1/chat/completions`.
- **Fixed `/v1/models` Agent Query & Cross-Dept Agent RBAC**: Replaced invalid `agents.status='active'` column filter with `enabled=TRUE` plus department `allowed_dept_ids` filtering; enforced department RBAC when `/v1/chat/completions` targets a specific `agent:<id>`.
- **Fixed Prometheus Entity & Wallet Balance SQL (`metrics_handlers.go`)**: Corrected `api_keys.revoked_at IS NULL` to `revoked = FALSE` so `corpdock_entities_total` and `corpdock_wallet_balance_credits` report accurate live PostgreSQL 17 counts.
- **API Gateway DX Upgrade (`ApiGatewayPanel.tsx`)**: Added active keys / total invocations / revoked KPI bar, **Node.js / TypeScript** & **Cursor / Dify / LangChain** code snippet tabs, existing-key paste input in Live Playground, and live rate-limit remaining quota display.

## [0.1.50] - 2026-12-10
### Added & Security Fix — One-Command Live E2E Smoke Suite (`make smoke`) & Internal Container SSRF Guard
- **One-Command Live E2E & Security Smoke Harness (`scripts/smoke-e2e.sh` + `make smoke`)**: Added a 27-point zero-residue automated live stack verifier covering health/PG17/HNSW/RustFS, Nginx frontend, 3-role JWT auth, Prometheus `/metrics`, RBAC policy firewall, cross-department KB/Graph/FAQ/Wiki IDOR guards, SSRF guards, Feishu webhook challenge handshake, and OpenAI Gateway `cd_sk_...` create/verify/revoke/delete lifecycle. Wired `bash -n scripts/smoke-e2e.sh` into GitHub Actions CI.
- **Security Fix (`ValidateServiceEndpointURL`)**: Blocked internal platform infrastructure containers (`postgres`, `corpdock-postgres`, `rustfs`, `corpdock-rustfs`, `docreader`, `corpdock-docreader`, `corpdock-server`, `corpdock-web`) from being targeted by MCP Connector probes or admin plugin URLs while preserving legitimate enterprise LAN ERP, Ollama, and self-hosted SearXNG endpoints.

## [0.1.49] - 2026-12-10
### Security Hardening — Full Backend IDOR & RBAC Audit (Storage, Graph, Wiki, FAQ, Traces)
- **Strict Object Storage Download Prefix Guard & Bucket Listing Lockdown**: Removed blanket public auth exemption on `/api/v1/storage/download`; unauthenticated inline access now permits ONLY sanitized `kb-images/` and `chat-images/` prefixes with `?inline=1` (rejecting `..`/`\` traversal). All private keys (`artifacts/`, `wiki/code-repos/`, `wiki/exports/`, `kb-docs/`, `uploads/`) and `GET /api/v1/storage/objects` now strictly enforce `super_admin` authentication (`auth_rbac.go`, `rbac_guard.go`, `storage_v11_handlers.go`). Upgraded `StorageCenterPage.tsx` object downloads to JWT-authenticated `downloadWithAuth`.
- **Knowledge Graph & 2-Hop Query Anti-Spoofing**: Enforced `canAccessKB` across all 7 Graph read/write/extract endpoints (`graph_v11_handlers.go` & `rag_v8_handlers.go`) and clamped `user_dept_ids` inside `POST /api/v1/knowledge-bases/{id}/graph/query` via `enforceSearchRBAC` with `rbac_denied` audit logging.
- **Living Wiki & Cross-Department KB Binding Guard**: Enforced `canAccessWikiSpace` on code ZIP uploads and Wiki generation (`wiki_v11_handlers.go`), and enforced `canAccessKB` on `handleCreateWikiSpace` (preventing binding a restricted KB to an unauthorized Wiki space) and `handleSyncWikiToKB`.
- **FAQ, Document Upload & Trace Feedback Ownership**: Enforced `canAccessKB` across FAQ CRUD/batch/export/URL-import and `handleUploadKBDoc` (`rag_v8_handlers.go`, `rag_v4_handlers.go`, `wma_handlers.go`), and enforced trace ownership on `POST /api/v1/traces/{id}/feedback` (`chat_v9_handlers.go`). Added race-clean unit tests in `idor_security_test.go`.

## [0.1.48] - 2026-12-10
### Security Fix & Polished — KB Search Server-Side RBAC Anti-Spoofing & Retrieval Playground Visual Breakdown
- **P1 Security Fix: KB Search Department Spoofing Protection (`wma_handlers.go`, `kb_search_rbac_test.go`)**: Hardened `POST /api/v1/knowledge-bases/search` with `enforceSearchRBAC` + `canAccessKB` filtering so non-`super_admin` callers can NEVER spoof arbitrary `user_dept_ids` or query unauthorized `kb_ids` (spoofing attempts are clamped to `p.DeptChain` and audited as `rbac_denied`), while `super_admin` retains multi-department RBAC simulation.
- **Retrieval Playground 2.0 (`web/src/components/KnowledgePage.tsx`)**: Added visual 3-channel score breakdown bars (**向量语义**, **关键词 pg_trgm**, **Rerank 精排 / RRF 融合**) and a direct **阅读原文** button on every search hit opening `DocumentPreviewDrawer` (cross-KB aware via `previewDoc?.kb_id`).

## [0.1.47] - 2026-12-10
### Fixed & Added — Embed Rate-Limit Port-Bypass Fix & Eval Workbench Case Editor + JSON Import/Export
- **Security Fix: Public Embed Rate Limiter & Audit Client IP (`workbuddy_v7_handlers.go`, `router.go`, `embed_rate_test.go`)**: Replaced raw `r.RemoteAddr` (which included ephemeral TCP ports and allowed bypassing per-minute limits on new connections!) with `extractClientIP(r)` (honoring `X-Forwarded-For` / `X-Real-IP` and stripping port) in both `handleEmbedPublicChat` and `s.audit(...)`.
- **Eval Suite Update API & Workbench 2.0 (`eval_handlers.go`, `router.go`, `EvalWorkbench.tsx`)**: Added `PUT /api/v1/evals/suites/{id}` (`dept_admin`+); added inline **追加用例** form, per-case delete, **导出评测集 JSON**, and **导入 JSON** benchmark file loader in `EvalWorkbench.tsx`.

## [0.1.46] - 2026-12-10
### Added — Enterprise Organization & Employee Onboarding 2.0 + Bilingual CSV HR Roster Batch Import
- **HR Roster Batch Import & Org Lifecycle APIs (`server/internal/api/org_roster.go`, `org_roster_test.go`, `enterprise_handlers.go`, `router.go`)**:
  - Added `POST /api/v1/users/import-csv` (`super_admin` only) supporting UTF-8/BOM CSV with bilingual Chinese/English headers (`用户名/username`, `姓名/display_name`, `邮箱`, `部门`, `角色`, `月度预算`, `飞书ID`, `钉钉ID`, `企微ID`) — auto-creating missing departments, idempotently upserting users, and binding Tri-IM identities in one call.
  - Added `DELETE /api/v1/departments/{id}` (guards `dept-root` and non-empty departments) and `DELETE /api/v1/users/{id}` (guards `user-admin` and self-deletion).
  - Upgraded `POST /api/v1/users` (role normalization, optional PBKDF2 initial password, `409 Conflict` duplicate guard) and `PATCH /api/v1/users/{id}` (supports department, display name, email, role, budget, and active/disabled status).
- **Organization & Tri-IM Management UI (`web/src/components/EnterprisePage.tsx`)**: Added inline **新建部门** & custom dept deletion, **新增员工** modal, **花名册 CSV 批量导入** modal (with 1-click template download + file/paste import summary), employee keyword search, inline row **编辑** (dept/role/budget), and 1-click IM binding unlink (`×`).

## [0.1.45] - 2026-12-10
### Added & Hardened — Context-Aware LLM Exponential Backoff Retry & Prometheus Retry Telemetry
- **Transient LLM Retry Engine (`server/internal/drivers/agent_resilience.go`, `agent_resilience_retry_test.go`)**: Implemented `IsRetryableLLMError` (retries `429/500/502/503/504/EOF/connection reset`, fails fast with 0 retries on permanent `400/401/403/404/invalid_api_key/insufficient_quota`) and generic `RetryWithBackoff[T]` with context-cancelable exponential backoff (`800ms → 1.6s → 3.2s`, max `6s`).
- **Eino ReAct Loop & Final Synthesis Resilience (`server/internal/drivers/eino_agent.go`)**: Replaced raw `time.Sleep(1500ms)` with `RetryWithBackoff` across both main streaming inference and final synthesis turns, emitting visible `thinking` backoff notices during retries.
- **Prometheus Telemetry (`server/internal/api/metrics_handlers.go`)**: Exported lock-free `corpdock_llm_retries_total{outcome="attempted|succeeded|exhausted"}` counters on `/metrics`.

## [0.1.44] - 2026-12-10
### Added — Read-Only SQL Explorer Workbench, Live Schema Tree & Excel-Safe CSV Export
- **Backend Read-Only SQL Endpoints (`server/internal/api/datasource_handlers.go`, `router.go`, `datasource_query_test.go`)**: Added `GET /api/v1/datasources/{id}/schema` (authorized table/column discovery inside `BEGIN TRANSACTION READ ONLY`) and `POST /api/v1/datasources/{id}/query` (`dept_admin`+, enforcing single-statement read-only validation, table whitelist, row cap, timeout, kernel `READ ONLY` tx, and full audit logging).
- **Interactive SQL Workbench UI (`web/src/components/DataSourcesPanel.tsx`)**: Added **SQL 试查** modal featuring a searchable live schema tree (click any table to prefill `SELECT *`), sample query chips, `⌘Enter` execution with latency & truncation badges, striped result table, write-SQL security shield alerts, and 1-click UTF-8 BOM **导出 CSV (Excel)**.

## [0.1.43] - 2026-12-10
### Fixed & Polished — Zero-403 3-Role RBAC Sweep, Full Forest-Emerald Palette Unification & Main Canvas Overflow Guard
- **Zero-403 Role-Aware Connectors Fetch (`App.tsx`, `ToolboxPage.tsx`, `ConnectorsPage.tsx`)**: Passed `currentUserRole` into `ToolboxPage` → `ConnectorsPage` so `dept_admin` and `member` users skip `super_admin`-only `/api/v1/credentials` calls completely (eliminating red `403` browser console errors).
- **100% Deep Forest-Emerald Design System (`EnterprisePage.tsx`, `TracesPage.tsx`, `AgentsWorkbench.tsx`, `SkillsPage.tsx`, `EmbedWidgetView.tsx`, `CommandsMemoryPage.tsx`)**: Eliminated the final 6 legacy `#165DFF` / `#EDF2FE` fallback accents across Embed widgets, Traces, Agents, Skills charts, and Commands cards; added `overflow-x-hidden` on the main workspace canvas.
- **Automated 3-Role Verification**: Swept `super_admin`, `dept_admin`, and `member` across all 8 workspace views and 5 Toolbox subtabs in Chrome DevTools isolated context — **0 failed requests (`>= 400`)**, **0 console errors**, **0 console warnings**.

## [0.1.42] - 2026-12-10
### Hardened & Tested — Backend Coverage Sprint, SSRF Internal-Host Blocklist, MCP Session Handshake & SKILL.md Frontmatter
- **Security & Boundary Hardening (`url_guard.go`, `mcp_client.go`, `chunker_v2.go`, `policy_engine.go`, `skill_scanner.go`)**:
  - Added all CorpDock Docker compose service names (`corpdock-rustfs`, `corpdock-docreader`, `corpdock-searxng`, `corpdock-web`, `redis`) to the fast-fail SSRF external URL blocklist.
  - Prevented duplicate `initialize` handshakes in `MCPClient.ListTools` / `CallTool` so stateful Streamable HTTP MCP sessions preserve `Mcp-Session-Id` and halve sync round-trips.
  - Guarded `sliceFixedRunes` against zero/negative `maxChars` infinite-loop edge cases.
  - Added CorpDock Gateway `cd_sk_...` API keys to `RedactSensitiveText` PII/secret masking.
  - Enhanced `ParseSkillZip` to extract fallback metadata from standard `SKILL.md` YAML frontmatter when `manifest.yaml` is absent.
- **Test Suite Expansion (`url_guard_extra_test.go`, `mcp_client_test.go`, `chunker_web_rag_test.go`, `policy_extra_test.go`)**: Lifted `internal/security` coverage `51.9% → 69.2%`, `internal/gov` `51.1% → 53.9%`, `internal/drivers` `29.7% → 33.3%`, and overall statement coverage `22.4% → 24.4%` with 100% `-race` pass.

## [0.1.41] - 2026-12-10
### Added & Polished — Knowledge Graph Explorer Export & Living Wiki Markdown Toolbar + Split Preview
- **Knowledge Graph Explorer (`web/src/components/KBGraphPanel.tsx`)**: Added inline canvas node search input, 1-click view/filter/position reset, 1-click **Mermaid** (`flowchart LR`) clipboard export, and **JSON** subgraph export; harmonized edge highlight colors from legacy blue (`#165DFF`) to deep forest-emerald (`#047857`).
- **Living Wiki Editor Upgrade (`web/src/components/WikiPage.tsx`)**: Added cursor-aware Markdown quick-formatting toolbar (`H2`, bold, code block, 3-column table, Mermaid flowchart), interactive **`[[插入双链]]`** page picker dropdown, live **分屏实时预览** split-pane toggle (with live Mermaid & wiki-link rendering), and `⌘S / Ctrl+S` save shortcut.

## [0.1.40] - 2026-12-10
### Added & Polished — Inline Session Rename, Citation Full-Doc Reader & Keyboard Shortcuts Popover
- **Inline Session Rename (`web/src/App.tsx`, `ChatWorkbench.tsx`)**: Added click-pencil and double-click inline title editing on recent conversations in both the main sidebar and workbench sidebar, persisting directly via `PATCH /api/v1/sessions/{id}` on `Enter` / blur with `Esc` cancel.
- **Citation Drawer → Full-Text Document Reader (`web/src/components/AgentChatPanel.tsx`)**: Wired `DocumentPreviewDrawer` directly into the right-side RAG citation drawer with a **阅读原文** button on each cited chunk, plus global `Esc` dismissal for drawers and artifact previews.
- **Keyboard Shortcuts & Commands Cheat-Sheet (`web/src/components/ChatWorkbench.tsx`)**: Added a quick-reference popover in the chat header summarizing `⌘K`, `⌘,`, `@`, `/`, `⌘V`, `Enter/Shift+Enter`, double-click rename, and `Esc`.

## [0.1.39] - 2026-12-10
### Added & Hardened — Enterprise MCP Connector Presets, Live Pre-Save Endpoint Health Probe & SSRF Enforcement
- **Pre-Save MCP Probe Endpoint & SSRF Guard (`server/internal/api/v3_handlers.go`, `router.go`, `connector_probe_test.go`)**: Added `POST /api/v1/connectors/probe` (`dept_admin`+, SSRF-validated via `security.ValidateServiceEndpointURL`, Vault credential injection, bounded timeout) returning live MCP server metadata, discovered tools, and `latency_ms`; hardened `handleSyncConnector` & `handleCallConnectorTool` with runtime SSRF re-validation and latency telemetry.
- **Curated SMB MCP Connector Templates (`web/src/lib/connectorTemplates.ts` + `ConnectorsPage.tsx`)**: Added 5 one-click Chinese SMB presets (飞书开放平台、钉钉宜搭/审批流、企业 ERP/CRM 网关、GitHub/GitLab 研发协作、内部工单/Jira) with pre-filled read allowlists and HITL write approval guardrails; integrated live **探测端点连通** probe inside Step 2 of the 3-step creation wizard; fixed `offline` status badge and surfaced inline `last_error` diagnostics.

## [0.1.38] - 2026-12-10
### Added & Hardened — Native Excel Multi-Sheet Preview, Authenticated Image Thumbnails, Artifact IDOR Fix & RustFS GC
- **Zero-Dependency Native `.xlsx` Table Preview (`server/internal/api/xlsx_preview.go` + `xlsx_preview_test.go`)**: Added pure-Go stdlib `archive/zip` + `encoding/xml` Excel workbook parser (`GET /api/v1/artifacts/{id}/preview` returns `language: "xlsx_table"` with bounded multi-sheet `sheets[]` rows, sharedStrings, and inlineStr).
- **Artifact RBAC IDOR Security Fix (`server/internal/api/auth_rbac.go`, `router.go`, `auth_rbac_test.go`)**: Closed a cross-user artifact download IDOR by removing `/api/v1/artifacts/{id}/download` from `isPublicAuthExemptPath` and enforcing `canAccessSession` across `/preview`, `/download`, and `DELETE /api/v1/artifacts/{id}`; migrated all frontend artifact previews and downloads to JWT-authenticated `fetchBlobUrlWithAuth` / `downloadWithAuth`.
- **Single-Artifact & Session Cascade RustFS GC (`server/internal/api/chat_v9_handlers.go`)**: Added `DELETE /api/v1/artifacts/{id}` with session ownership verification and RustFS/S3 object reclamation, plus cascade artifact object GC inside `DELETE /api/v1/sessions/{id}`.
- **Interactive Preview UI (`web/src/components/AgentChatPanel.tsx`, `AssetsPage.tsx`, `web/src/lib/api.ts`)**: Added inline authenticated chart/image thumbnails (`AuthImageThumb`) with click-to-zoom lightbox and `.xlsx` multi-sheet table preview modal in both Chat and Artifacts Center, plus 1-click artifact deletion.

## [0.1.37] - 2026-12-10
### Added & Hardened — Server-Side Audit Log Explorer, Security Alerts Filter & Role-Gated Settings Navigation
- **Unified Parameterized Audit Filtering & Security Alerts (`enterprise_handlers.go` + `export_diag_handlers.go` + `audit_filter_test.go`)**: Added shared `buildAuditQueryFilters` supporting `?q=`, `?action=`, `?days=1|7|30`, and `?security_only=1` (14 security/governance critical actions) across both `GET /api/v1/audit/logs` (with live 7-day `security_alert_count`) and `GET /api/v1/audit/export` (`csv` & `json`).
- **Audit Logs UI Explorer (`EnterprisePage.tsx`)**: Added **仅看安全告警 (N)** rose toggle chip, time-window selector (`全部 / 24h / 7d / 30d`), dual **CSV + JSON** authenticated exports, rose highlighting on security alerts, and a **上下文摘要** JSON detail column.
- **Role-Aware Settings Menu (`SettingsModal.tsx` + `App.tsx`)**: Filtered all 17 Settings sections by `minRole` (`member` sees 3 personal/status items with zero `403` diagnostics calls; `dept_admin` adds governance & IM; `super_admin` sees full platform infrastructure).

## [0.1.36] - 2026-12-10
### Fixed & Polished — Non-Admin RBAC 403 Fix in Assets/Connectors, Employee Portal Quick-Launch & Parity Matrix Sync
- **P1 RBAC Fix (`AssetsPage.tsx` & `ConnectorsPage.tsx`)**: Replaced unconditional 6-API `Promise.all` (which fetched `super_admin`-only `/api/v1/credentials` and failed with `403` for `member`/`dept_admin` users opening Artifacts or Connectors!) with section-scoped loading (-83% redundant network requests) and graceful `.catch(...)` guards; upgraded Artifact downloads to JWT-safe `downloadWithAuth` and added `overflow-x-auto` table wrappers.
- **Employee Portal Empty-State & Palette (`EmployeePortalPage.tsx`)**: Harmonized Hero banner from legacy blue gradient to deep forest-emerald (`#E6F4EE` → `#F2FAF6`) and added an actionable 0-custom-agent 33-tool universal quick-launch card with 3 clickable enterprise starter prompts.
- **Documentation (`docs/WMA_PARITY.md`)**: Synced the complete WorkBuddy Enterprise + WeKnora parity matrix to `v0.1.36`.

## [0.1.35] - 2026-12-10
### Added & Updated — GitHub Actions CI Pipeline & Full Open-Source Documentation Overhaul
- **GitHub Actions CI (`.github/workflows/ci.yml`)**: Automated CI on push & PR running Go 1.26 (`go vet`, `go test -race -count=1`, static binary build), Node 22 React/TS production build (`tsc -b && vite build`), zero-secret scanning, upstream MIT attribution verification, and `bash -n` syntax validation on backup/restore scripts.
- **Documentation Sync (`README.md`, `ARCHITECTURE.md`, `docs/PLUGINS.md`, `docs/DEPLOYMENT.md`, `docs/API.md`, `.env.example`)**: Fully updated all open-source docs to `v0.1.35` covering 33 built-in Right-Path tools, 10 pluggable Go interfaces, OpenAI-compatible API Gateway (`/v1/*`), Prometheus `/metrics`, Tri-IM webhook dedup & `?async=1`, mobile webviews, `make backup` / `--dry-run` restore, and 50-concurrency verified benchmarks (`2,631 req/s`).

## [0.1.34] - 2026-12-10
### Added — Mobile & Tablet Responsive Webview Support (Feishu / DingTalk / WeCom Mobile Ready)
- **Off-Canvas Mobile Drawer Sidebar & Adaptive Header (`App.tsx`)**: Converted the fixed `240px` sidebar into a smooth slide-over mobile drawer (`< 768px`) with backdrop + hamburger trigger so mobile webviews gain 100% full-width canvas (`150px → 390px` on iPhone) while preserving the desktop/tablet layout untouched.
- **Mobile-Adaptive Settings Modal & Scrollable Tables (`SettingsModal.tsx` + `KnowledgePage.tsx`)**: Replaced the fixed `224px` settings left rail on `< 768px` with a horizontal scrollable section pill strip (expanding settings content width `~140px → 308px`) and wrapped KB document tables in horizontal scroll containers (`overflow-x-auto`).

## [0.1.33] - 2026-12-10
### Added & Polished — Cron Next-5-Runs Previewer, Traces Channel/Status Filters & Command Palette Shortcuts
- **5-Field Cron Explainer & Next-5-Runs Preview (`web/src/lib/cronPreview.ts` + `AutomationsPage.tsx`)**: Zero-dependency Cron parser rendering plain-Chinese schedule descriptions (`每天 09:00 执行`, `每周一至周五 09:00 执行`, etc.), real-time syntax validation, and exact next 5 local execution timestamps inside the Automation modal and on every task card.
- **Traces Waterfall & List Upgrades (`TracesPage.tsx`)**: Added instant **Channel** (`web`/`feishu`/`dingtalk`/`wecom`/`openai_api`/`cron`/`eval`) and **Status** (`success`/`error`) filters, 1-click **复制诊断包** full JSON export inside Trace Waterfall Detail, and harmonized `AGENT` span bar color to deep forest emerald `#047857`.
- **Global `⌘K` Command Palette (`CommandPaletteModal.tsx`)**: Added direct jumps to **API 集成 (OpenAI)**, **对话追踪与审计瀑布流**, **我的长期记忆**, **凭据保险库**, and **版本 / 安全体检 / Prometheus `/metrics`**, plus automatic keyboard `scrollIntoView` tracking.

## [0.1.32] - 2026-12-10
### Added & Optimized — Zero-Dependency Prometheus `/metrics`, Auto-Embedded Migrations, PG17 Hot Indexes & 50-Concurrency Tuning
- **Prometheus / OpenMetrics Exposition (`GET /metrics` & `GET /api/v1/system/metrics`)**: Added lock-free `sync/atomic` HTTP request telemetry middleware (`http.Flusher`-safe for SSE) and Prometheus 0.0.4 metrics exporting Go runtime (`goroutines`, `mem_alloc`, `gc`), PG17 `pgxpool` states, HTTP latency/status counters, active Agent runs, Tri-IM dedup/signature counters, entity totals, and master wallet balance; RBAC-protected to `dept_admin`/`super_admin` and proxied cleanly via Nginx (`web/nginx.conf`), with 1-click Prometheus YAML copy in `SettingsModal.tsx`.
- **Automatic `embed.FS` Migration Discovery & 6 New PG17 Indexes (`db.go` + `014_hot_query_indexes.sql`)**: Replaced manual per-file `//go:embed` list with sorted `migrations/*.sql` auto-discovery (impossible to forget registering future migrations), raised `pgxpool` `MaxConns` `15 → 25`, and added 6 verified hot indexes (`idx_traces_created`, `idx_traces_status_created`, `idx_runtimes_status_active`, `idx_runtimes_session`, `idx_users_dept_status`, `idx_kb_documents_tags_gin`, bringing total PG17 public indexes to **118**).
- **Bugfix (`router.go`)**: Guarded `s.audit(...)` against `nil` `*http.Request` for background async webhook goroutines.
- **Verified Load & Soak Benchmark**: 50 concurrent workers × 600 mixed requests achieved **2,631.1 req/s**, **0 errors**, **p50 14.4ms / p95 33.3ms / p99 46.5ms**, and **0 goroutine delta (12 → 12)**.

## [0.1.31] - 2026-12-10
### Added & Hardened — Tri-IM Webhook Idempotency Dedup, Replay Protection, Multi-Turn Sessions & Async Fast-Ack
- **5-Minute TTL Webhook Event Deduplication (`im_manager.go` + `im_v2_handlers.go`)**: Deduplicates retried Feishu / DingTalk / WeCom webhook events by `(platform, message_id/event_id)` in O(1), preventing duplicate Agent executions and double token billing (`dedup_dropped` exposed in live bridge telemetry).
- **Replay-Window Timestamp & Signature Verification (`im_bridge.go` + `im_v2_handlers.go`)**: Enforces `±5 min` Unix seconds/milliseconds timestamp skew validation alongside cryptographic HMAC/SHA256/SHA1 verification across Feishu, DingTalk, and WeCom (including `GET` WeCom `echostr` verification), tracking `signature_rejected` counters + audit trails.
- **Persistent Multi-Turn IM Conversations & `/new` Reset (`im_manager.go` + `im_v2_handlers.go`)**: Replaced per-message random UUIDs with deterministic per-`(platform, chat_id, user_id)` session keys (`sess-im-<plat>-<hash>`) so employees retain conversation context in Feishu/DingTalk/WeCom, plus zero-token `/new`, `/reset`, `新对话` epoch rotation commands.
- **Production Fast-Ack Async Webhook Mode (`?async=1`)**: Returns `200 OK {accepted: true}` in ~2ms to avoid Feishu/DingTalk 3-second webhook timeouts, executes the Agent asynchronously, and pushes final reply cards via configured outbound webhooks.

## [0.1.30] - 2026-12-10
### Added & Fixed — Agent Version LCS Diff & 1-Click Rollback, SMB Skill Starter Templates & Nil-Slice SQL Fix
- **1-Click Agent Version Rollback & Traffic Cutover (`POST /api/v1/agents/{id}/versions/{vid}/rollback`)**: Restores an immutable `agent_versions` snapshot (`model_provider_id`, `system_prompt`, `welcome_message`, `starter_prompts`, `skill_ids`, `connector_ids`, `kb_ids`) onto the live Agent and shifts 100% traffic cleanly with full audit trail.
- **Shared LCS Line-Level Diff (`web/src/lib/textDiff.ts` + `AgentsWorkbench.tsx` + `WikiRevisionDiffModal.tsx`)**: Upgraded the Agent Version Diff Modal from static side-by-side text to an interactive unified LCS diff comparing any snapshot against either the current draft or any sibling version across both **System Prompt** and **Manifest v2.0 JSON** (with `+N/-M` stats, changes-only filter, and inline 1-click rollback).
- **Chinese SMB 1-Click Skill Starter Library (`web/src/lib/skillTemplates.ts` + `SkillsPage.tsx`)**: Added 4 curated multi-file enterprise starter bundles (**合同条款风控审查**, **管理层周报与经营复盘**, **招投标文件合规体检**, **销售与财务表格自动透视**) with `SKILL.md` + `references/*.md` installed in one click through CorpDock's static security scanner.
- **Bugfix (`wma_handlers.go`)**: Fixed `SQLSTATE 23502` NOT-NULL crash when `POST /api/v1/agents` or `PUT /api/v1/agents/{id}` omitted `skill_ids`, `connector_ids`, `kb_ids`, or `starter_prompts`.

## [0.1.29] - 2026-12-10
### Added & Hardened — Enterprise Knowledge Base Document Lifecycle (Drag-Drop, Original-File Re-Parse, Batch Ops & Upload Security)
- **Original-File One-Click Re-Parse (`POST /api/v1/knowledge-bases/{id}/documents/{docId}/reparse`)**: Fetches archived original binaries directly from Object Storage (RustFS / S3 / OSS) and re-runs the KB's latest DocParser / VLM Vision / Audio ASR + chunking + embedding pipeline in place without re-uploading.
- **Batch Document Governance & Object-Storage GC (`batch-delete`, `batch-tags`, `handleDeleteKBDoc`)**: Added multi-document batch tagging (`append` / `replace` with `#` normalization & dedup) and `dept_admin`-gated batch deletion with automatic RustFS/S3 object garbage collection (`object_gc_count`) on both single and batch deletes.
- **KB Upload Security & RBAC Closure (`v3_handlers.go` + `rag_v8_handlers.go` + `rbac_guard.go`)**: Enforced `security.ValidateUploadedFile` (ELF/PE/Mach-O magic-byte & executable extension blocking) and department-level `canAccessKB` guards across KB upload, tag, rechunk, reparse, and delete handlers; fixed `chunk_count`/`images_count` upload queue response parity.
- **KnowledgePage UX Upgrades (`KnowledgePage.tsx`)**: Added full-area Drag-and-Drop multi-file upload overlay, instant keyword/type/tag-chip filter bar, multi-select batch toolbar (**批量打标 / 批量删除**), and per-document **重解析** action button.

## [0.1.28] - 2026-12-10
### Added — Production Operations, Zero-Downtime Backup/Restore & Live Security Readiness Scorecard
- **Verifiable Backup & Restore Scripts (`scripts/backup.sh`, `scripts/restore.sh`, `Makefile`)**: One-command compressed PostgreSQL 17 dump + manifest + `SHA256SUMS` + 14-day retention pruning (`make backup`), verifiable `--dry-run` archive inspection before restore, and full developer/ops `Makefile` (`up`, `down`, `rebuild`, `test`, `backup`, `doctor`).
- **Live Production Readiness Scorecard (`export_diag_handlers.go` + `SettingsModal.tsx`)**: Enriched `GET /api/v1/system/diagnostics` with 6 automated security & reliability checks (PG17 HNSW/indexes, Object Storage health, `CORPDOCK_MASTER_KEY` entropy, Auth mode & admin PBKDF2 password coverage, Eval quality gate, and Tri-IM outbound webhook status) rendered cleanly under `系统设置 → 版本与系统状态`.

## [0.1.27] - 2026-12-10
### Added — Production Auth & Upload Security Hardening (PBKDF2 Passwords, Brute-Force Guard, OWASP Headers & Binary Magic-Byte Filter)
- **Salted PBKDF2-HMAC-SHA256 User Passwords (`crypto/password.go` + `013_user_passwords.sql` + `POST /api/v1/auth/password`)**: Zero-dependency 120,000-iteration salted password hashing with constant-time verification; accounts with a configured password strictly enforce verification on `POST /api/v1/auth/login` while preserving frictionless local dev login when unset. Added password inputs to `LoginModal.tsx` and inline **设密码 / 重置** controls in `EnterprisePage.tsx`.
- **Login Brute-Force Protection & OWASP Security Headers**: Added per-IP sliding-window login throttling (`15 attempts / 5 min`, returning `429 rate_limited` + audit trail) and standard `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `X-Frame-Options: SAMEORIGIN` headers.
- **Upload Magic-Byte Executable Guard (`security/upload_guard.go`)**: Blocks dangerous executable extensions and disguised Windows PE / Linux ELF / macOS Mach-O binaries on `handleSessionUpload` with `upload_blocked_executable` audit events.

## [0.1.26] - 2026-12-10
### Added — Eval Workbench Multi-Model A/B Comparison, Token/Cost Telemetry & CSV Export
- **Per-Case Token & Credit Accounting (`eval_scorer.go` + `eval_handlers.go`)**: Captures real `total_tokens`, `credits_used`, and resolved `model` from `EventDone` on every Eval case so admins can compare accuracy, latency, and cost across BYOK models.
- **Model A/B Selector, CSV Report Export & Security/Wiki Template (`EvalWorkbench.tsx`)**: Added an inline Model Override picker before running any Eval Suite, UTF-8 BOM Excel-ready **CSV** + **JSON** report downloads, and a curated 3-case **安全防注入 · Wiki 检索 · 财务隔离** preset template.

## [0.1.25] - 2026-12-10
### Added — Revocable Read-Only Session Share Snapshots (`/share/{token}`)
- **Sanitized Snapshot Engine (`server/internal/api/share_handlers.go` + `012_session_shares.sql` + `share_handlers_test.go`)**: Employees can share any of their own completed sessions (`canAccessSession`) as a cryptographically random, revocable, time-bounded read-only snapshot (`/share/sh_...`) — stripping internal chain-of-thought, raw tool arguments/stdout, and private credentials while preserving rich Markdown, Mermaid diagrams, citations, and optional tool badges.
- **Public Report View & Share Manager (`ShareSnapshotView.tsx` + `SessionShareModal.tsx`)**: Added **分享** trigger in `ChatWorkbench.tsx` header (with 1-click copy, view count, and instant revoke) and a clean standalone `/share/{token}` route in `App.tsx` featuring `RichMarkdown`, **复制 Markdown**, and **打印 / 另存 PDF**.

## [0.1.24] - 2026-12-10
### Added — Enterprise Cost & Budget Governance Dashboard (Department Spend, 14-Day Trend, Inline Quota Edit & Tri-IM Budget Alerts)
- **Automated Tri-IM Budget & Low-Balance Alerts (`server/internal/gov/billing.go`)**: Wired `BillingEngine.WithVault(vault)` with 6-hour deduplication cooldown (`billing_test.go`) to push real-time Feishu / DingTalk / WeCom warning cards when the enterprise wallet drops below `low_balance_alert` or when an employee reaches 80% / 100% of their monthly API quota.
- **Department Spend Analytics & Monthly Reset (`v3_handlers.go` + `router.go`)**: Enriched `GET /api/v1/billing/summary` with `by_department` and 14-day `daily_trend`, fixed recharge actor attribution to `p.UserID`, and added `POST /api/v1/billing/reset-monthly-budgets` (`super_admin`).
- **Billing Dashboard Controls (`BillingPage.tsx`)**: Added department cost bars, 14-day daily token bar chart, inline per-employee **调额** budget editing, and 1-click **月初重置已用** cycle rollover.

## [0.1.23] - 2026-12-10
### Added & Fixed — Real-Time HITL Approval Push to Tri-IM & Admin Approval Inbox Drawer
- **Tri-IM Real-Time Approval Broadcast (`gov.BroadcastIMNotification`)**: Whenever an employee triggers a high-risk MCP tool gate in `EinoAgentEngine`, CorpDock now asynchronously broadcasts formatted warning cards to all configured Feishu, DingTalk, and WeCom group robots; resolving the approval (from Web or IM callback) broadcasts a resolution card so managers never double-review.
- **Admin HITL Approvals Inbox Drawer (`ApprovalsInboxDrawer.tsx` + `App.tsx`)**: Added a top-right **高危审批** badge button (for `super_admin` / `dept_admin`) opening a lazy-loaded slide-over inbox with requester name/department, formatted JSON arguments, and 1-click **批准执行 / 拒绝拦截** actions.
- **SQL & RBAC Bug Fix**: Fixed `im_v2_handlers.go` referencing non-existent `decided_at` column (`→ resolved_at`), enriched `GET /api/v1/approvals` with requester/department joins + `?status=pending` + `pending_count`, and scoped non-admin `member` queries strictly to their own approval requests.

## [0.1.22] - 2026-12-10
### Fixed & Polished — Full-Site Audit Closure (JWT-Safe Downloads, Zero Bright-Green Residue, Section-Scoped Settings Fetch)
- **100% JWT-Safe Authenticated Downloads**: Converted all 7 remaining raw `<a href="/api/v1/...">` links across `SkillsPage.tsx` (ZIP export, CSV stats, MD scan report), `KBFAQWorkbench.tsx` (FAQ CSV/JSON), and `CommandsMemoryPage.tsx` (memory JSON export) to `downloadWithAuth(...)` so every download sends `Authorization: Bearer` cleanly in strict JWT mode.
- **Zero Bright-Green Visual Residue**: Replaced all 11 remaining legacy `#00B42A` / `#B7EB8F` / `#E8FFEA` classes in `AgentsWorkbench.tsx` with the enterprise forest-emerald palette (`#047857` / `#065F46` / `#A7D7C0` / `#E6F4EE`), and synced stale `29 工具` copy to `33 内置工具` in `AgentsWorkbench.tsx` and `SettingsModal.tsx`.
- **Section-Scoped Data Fetching (`EnterprisePage.tsx`)**: Scoped `loadEnterpriseData()` by active section (`org`, `channels`, `audit`, `modules`), eliminating redundant API calls (~60% fewer Settings network requests) and preventing spurious `403` console warnings for non-admin users.

## [0.1.21] - 2026-12-10
### Added — Living Wiki Visual Backlink Graph & Revision Line-Diff Viewer
- **Interactive Wiki Backlink Graph (`web/src/components/WikiBacklinkGraph.tsx`)**: Zero-dependency SVG radial knowledge network visualizing all `[[outbound_links]]` across a Wiki space, distinguishing hub pages, connected nodes, orphan pages (amber), and broken links (dashed rose — clickable for 1-click page creation), with live hover telemetry and 1-click page navigation.
- **Revision Line-Diff Modal (`web/src/components/WikiRevisionDiffModal.tsx`)**: Pure LCS line-level diff viewer (`+N / -M` stats, highlighted additions/deletions) comparing any historical `wiki_revisions` snapshot against the current page before confirming rollback.
- **Wiki Workbench Enhancements (`WikiPage.tsx`)**: Added instant directory tree filter search (`筛选目录页...`) and switched **导出 ZIP** to authenticated `downloadWithAuth` so exports work reliably in strict JWT mode.

## [0.1.20] - 2026-12-10
### Fixed & Improved — Chat Workbench Pro UX Polish & Parallel Tool Card Mapping
- **Parallel Tool Result Ordering Fix (`AgentChatPanel.tsx`)**: Fixed `buildDisplayBlocks` to match `tool_result` events by exact tool name in FIFO order (instead of reverse-walking unresolved blocks), preventing swapped outputs during parallel read-only multi-tool turns, and surfaced a live **`⚡ 并发 ×N`** pill on `ToolInspectorCard`.
- **Live Context Window Meter & Dual MD/JSON Export (`ChatWorkbench.tsx`)**: Added an inline session context meter (`上下文 12.4K/128K` with forest-emerald / amber / rose thresholds for 2-stage compaction), upgraded the header export control to authenticated server-side **MD + JSON** export with local fallback, updated fallback tool count to `33`, harmonized Artifact Card colors to deep forest-emerald (`#047857`), and added `id`/`name`/`aria-label` accessibility attributes.

## [0.1.19] - 2026-12-10
### Added — Enterprise OpenAI-Compatible API Gateway & Scoped API Keys (`cd_sk_...`)
- **OpenAI-Compatible Gateway (`server/internal/api/openai_gateway_handlers.go`)**: Full `GET /v1/models` and `POST /v1/chat/completions` (both standard JSON `stream: false` and OpenAI SSE `stream: true` with `stream_options.include_usage` + `[DONE]`), proxied via Nginx `location /v1/` (`gzip off`, `proxy_buffering off`), allowing Cursor, Dify, n8n, Python `openai` SDK, and internal ERP/OA scripts to invoke CorpDock Agents, department-isolated RAG, and all 33 tools.
- **Scoped Enterprise API Key Lifecycle (`cd_sk_...`)**: High-entropy 192-bit keys stored strictly as SHA-256 hashes (plaintext shown once at creation), bound to an enterprise employee (inheriting exact department RBAC, instant offboarding kill-switch, and credit billing), optional pinned Agent, expiration date, and in-memory sliding-window RPM rate limiting; management routes (`/api/v1/api-keys`) locked to `super_admin`.
- **API Integration Workbench (`web/src/components/ApiGatewayPanel.tsx`)**: Added under `系统设置 → 发布与集成 → API 集成 (OpenAI)` with 1-click key creation/revocation, ready-to-copy `cURL` / SSE / Python `openai` snippets, and an in-panel live `/v1/chat/completions` verifier.

## [0.1.18] - 2026-12-10
### Added — Tri-IM Outbound Group Robot Push Engine & Automation Delivery Closure
- **Real-Time Tri-IM Outbound Delivery (`server/internal/gov/im_outbound.go`)**: Native card & markdown push engine for Feishu Interactive Cards (HMAC-SHA256 `timestamp+sign`), DingTalk Group Robots (`timestamp+sign` query signing), and WeCom Group Robots, enforcing SSRF validation (`security.ValidateExternalURL`) and strict platform business `errcode`/`StatusCode` verification.
- **Automation Scheduler Push Closure (`server/internal/gov/scheduler.go`)**: Scheduled & manual automation runs now automatically dispatch formatted summary cards to all configured `feishu` / `dingtalk` / `wecom` channels in `push_channels`, recording delivery statuses in `automation_runs.webhook_detail`.
- **Encrypted Channel Webhook Vault & Live Test Endpoint**: Migration `011_im_outbound_apikeys.sql` adds AES-256-GCM `outbound_webhook_enc`/`outbound_sign_enc` columns (plus `api_keys` table schema), `POST /api/v1/channels/{platform}/send-test` endpoint, outbound telemetry counters in `IMManager`, and inline **群机器人主动推送 Webhook + 推送测试** controls in `EnterprisePage.tsx`.

## [0.1.17] - 2026-12-10

### Security & Hardening
- **Declarative Route-Level Enterprise RBAC Firewall (`rbac_guard.go`, `rbac_guard_test.go`, `router.go`)**:
  - Added `withRBACPolicyGuard` middleware immediately after `withAuthPrincipal`, closing privilege-escalation vectors across all governance/mutation routes:
    - Strict `super_admin` ONLY: employee/role mutations & offboarding (`/api/v1/users*`), departments, BYOK models, AES Vault credentials (`GET` + mutations), security/policy settings, billing recharge/rates, storage settings/migration, IM channel secret updates, and global RAG/Graph/Wiki/Parser/WebSearch/Observability plugins
    - `dept_admin` or `super_admin`: Agent/Connector/Skill/Automation/EmbedChannel/DataSource/Eval mutations, HITL approval decisions (stops employees self-approving!), runtime sweeps, KB deletion/reindex, and audit/billing/diagnostics viewing
    - Emits structured HTTP `403 rbac_forbidden` with `required_role` and persists a security audit event (`rbac_denied`)
- **Cross-User & Cross-Department Resource IDOR Protection (`chat_v9_handlers.go`, `router.go`, `wma_v2_handlers.go`, `workbuddy_v7_handlers.go`, `wiki_v11_handlers.go`)**:
  - Enforced `canAccessSession` across session patch, delete, fork, rewind, run status, SSE resume, file upload, and artifact preview; scoped `handleListArtifacts`, `handleListTraces`, and `handleGetTraceDetail` to `user_id = principal.UserID` for non-admins
  - Enforced `canAccessWikiSpace` across all single-space Living Wiki reads, edits, revisions, restores, lint, sync, export, and deletion (and replaced hardcoded `'Leo (企业超管)'` editor with actual `principal.DisplayName`)
  - Enforced user ownership on `PUT/DELETE /api/v1/memories/{id}`

### Verified (`v0.1.17`)
- Go `-race` tests (6/6 packages, including 36-case 3-role RBAC matrix in `rbac_guard_test.go`), live Docker deploy, and live 14-vector penetration check verifying `member` (`user-fin1`) & `dept_admin` (`user-sales1`) privilege escalations & IDOR attempts all return strict HTTP `403` with `rbac_denied` audit logs while legitimate employee workflows stay 100% green

## [0.1.16] - 2026-12-10

### Performance & Quality
- **Parallel Read-Only Tool Execution in CloudWeGo Eino ReAct Loop (`agent_resilience.go`, `eino_agent.go`)**:
  - Added `IsParallelSafeTool` and `CanExecuteTurnInParallel` allowing pure read-only multi-tool turns (`kb_search`, `kb_grep_chunks`, `kb_read_doc`, `wiki_search`, `database_query`, `web_search`, etc.) to execute concurrently (bounded semaphore = 4) while preserving deterministic `call_id` ordering, thread-safe `RunRecorder` spans, and strictly sequential execution for mutating/sandbox/HITL tools
- **Evidence-Sufficiency Early-Stop Grounding Discipline (`agent_grounding_compaction.go`)**:
  - Refined `FormatGroundingGuidance` so once `kb_search`/`kb_read_doc` retrieves the authoritative policy document (even when a sub-detail is unspecified), the Agent immediately stops chaining 4–6 redundant lookups and answers with `[1][2]` citations
- **Historical Eval Run Comparison & Speedup Delta (`EvalWorkbench.tsx`)**:
  - Added clickable historical benchmark comparison strip displaying per-run pass rate, average latency, and automatic speedup delta vs the previous run

### Verified (`v0.1.16`)
- Go `-race` tests (6/6 packages, incl. `TestParallelSafeToolClassification`), Vite build (0 errors), live Docker deploy
- Live Before-vs-After Eval Suite (`evals-778d106c`, 3/3 = 100% pass): Case 1 dropped **41.8s (6 tools) → 21.7s (3 tools)** (**-48%**), Case 3 dropped **27.3s → 12.0s** (**-56%** via parallel `kb_list_docs` + `wiki_list_spaces`), suite average **28.0s → 21.2s** (**-6.9s / -24.5%**)

## [0.1.15] - 2026-12-10

### Added
- **Enterprise Agent Regression Evaluation & Pre-Rollout Quality Gate (`eval_scorer.go`, `eval_scorer_test.go`, `eval_handlers.go`, `EvalWorkbench.tsx`)**:
  - Built deterministic multi-assertion eval grader (`ScoreEvalCase`) checking required facts (`must_contain`), anti-hallucination/anti-leakage guardrails (`must_not_contain`), expected tool invocations (`expected_tools`), citation grounding (`require_citations`), and per-case latency
  - Added `GET/POST/DELETE /api/v1/evals/suites`, `POST /api/v1/evals/suites/{id}/run`, and `GET /api/v1/evals/suites/{id}/runs` executing golden cases through the live CloudWeGo Eino Agent engine with per-case `test_user_id` persona switching (e.g. `user-sales1` for automated cross-department RBAC regression checks)
  - Excluded `channel = 'eval'` runs from employee chat sidebars (`handleListSessions`) so automated benchmarks never pollute users' recent conversations
  - Built `EvalWorkbench.tsx` (5th tab **质量评测 Evals** inside **工具箱**) with a 1-click **「一键生成企坞标准基准集」** starter, live runner, per-case score/tool/reply breakdown, and JSON report download

### Verified (`v0.1.15`)
- Go `-race` tests (6/6 packages, incl. `eval_scorer_test.go`), Vite build (0 errors), live Docker deploy, real 3-case Eino + DeepSeek-V4.1-Flash benchmark run achieving **100% pass rate (3/3)** across compliance RAG + anti-hallucination + cross-department RBAC isolation, and Chrome DevTools visual audit (0 console errors)

## [0.1.14] - 2026-12-10

### Added
- **Enterprise Read-Only External SQL Data Source Center & Tool #33 `database_query` (`010_datasources_evals.sql`, `sql_datasource.go`, `datasource_handlers.go`, `DataSourcesPanel.tsx`)**:
  - Added PostgreSQL migration `010_datasources_evals.sql` introducing `sql_datasources` (with GIN department index) and `eval_suites`/`eval_runs` tables
  - Built string-literal-aware `ValidateReadOnlySQL` (strips `--`/`/* */` comments, blocks stacked multi-statements, blocks all DDL/DML & dangerous PG functions like `pg_read_file`/`pg_sleep`/`dblink`/`COPY`, enforces table allowlist excluding CTE aliases) + PG kernel-level `BEGIN TRANSACTION READ ONLY` + `SET LOCAL statement_timeout` + row cap execution engine (`sql_datasource.go`)
  - Registered Tool #33 **`database_query`** (`list_sources` | `schema` | `query`) into CloudWeGo Eino & expanded `RightPathToolsCatalog` to **33 tools** (zero DB passwords enter LLM prompts or Docker sandboxes)
  - Added `GET/POST/PUT/DELETE /api/v1/datasources` & `POST /api/v1/datasources/{id}/test` (AES-256-GCM DSN encryption, masked display only) and created `DataSourcesPanel.tsx` as the 4th tab (**只读数据库 (SQL)**) inside **工具箱**

### Verified (`v0.1.14`)
- Go `-race` tests (6/6 packages, including `sql_datasource_test.go` covering stacked-query, CTE-delete, `pg_read_file`, and table-whitelist attacks), Vite build (0 errors), live Docker deployment, real Eino + DeepSeek-V4.1-Flash `database_query` E2E against a live PostgreSQL read-only datasource (plus verified table-whitelist & department RBAC rejection), and Chrome DevTools visual audit (0 console errors)

## [0.1.13] - 2026-12-10

### Performance & UI Polish
- **Frontend Code-Splitting & On-Demand Lazy Loading (`App.tsx`, `MermaidDiagram.tsx`, `vite.config.ts`, `workspacePrefs.ts`)**:
  - Converted `MermaidDiagram.tsx` from static `import mermaid` to dynamic `await import('mermaid')` (deferring 656 kB `mermaid.core` + 1.5 MB ELK + 452 kB Cytoscape until an actual diagram renders) and aligned Mermaid default palette to forest emerald (`#047857`)
  - Extracted `workspacePrefs.ts` and converted 11 non-initial views/modals (`KnowledgePage`, `WikiPage`, `AgentsWorkbench`, `SettingsModal`, `ToolboxPage`, `AssetsPage`, `AutomationsPage`, `EmployeePortalPage`, `EmbedWidgetView`, `CommandPaletteModal`, `LoginModal`) to `React.lazy` + `Suspense`
  - Configured Rollup `manualChunks` (`vendor-react`, `vendor-markdown`, `vendor-icons`, `vendor-charts`) and enabled Nginx static asset `gzip on` (while keeping `/api/` SSE strictly `gzip off`), slashing real homepage wire JS transfer from **2.26 MB** down to **~155 kB gzip** (`index.js` only **25.2 kB** gzip!) (**-93% wire transfer**)
- **Knowledge Workbench Micro-Polish (`KnowledgePage.tsx`)**:
  - Added `whitespace-nowrap` on document table headers, `truncate` on KB card doc/chunk/vector summaries, and unified card hover shadow to forest emerald `rgba(4,120,87,0.10)`

### Verified (`v0.1.13`)
- Vite production build (0 errors, verified 89 kB `index.js` + clean split vendor/page chunks), live Docker deploy, and Chrome DevTools network + route-switching verification across Chat, Knowledge, Wiki, Agents, and Settings (0 console errors)

## [0.1.12] - 2026-12-10

### Added & Hardened
- **One-Click Knowledge Base Archive ZIP Export & Bulk Markdown ZIP Import (`kb_archive_handlers.go`, `KnowledgePage.tsx`)**:
  - Added `GET /api/v1/knowledge-bases/{id}/export` generating portable ZIP archives (`manifest.json` + `documents/*.md` + `faq/faq_entries.json` + `graph/knowledge_graph.json`) for SMB backup and cross-instance migration
  - Added `POST /api/v1/knowledge-bases/{id}/import-zip` with strict Zip-Slip traversal protection, `__MACOSX`/hidden-file filtering, and 16 MB / 40-file limits for 1-click Obsidian/Notion/CorpDock folder ingestion
  - Added **「导入 ZIP」** and **「导出 ZIP」** buttons directly in `KnowledgePage.tsx` detail workbench header
- **Direct-ID Single-KB Department RBAC Hardening (`kb_archive_handlers.go`, `rag_v4_handlers.go`, `rag_v8_handlers.go`, `graph_v11_handlers.go`)**:
  - Added `canAccessKB(ctx, kbID)` SQL department ancestry check across `handleListKBDocs`, `handleGetKBDocument`, `handleListDocChunks`, `handleListFAQEntries`, `handleGetKBGraphV11`, `handleExportKBZip`, and `handleImportKBZip` (closing direct-ID guessing across departments with HTTP `403`)
- **WeKnora FAQ Negative-Question & HTML Sanitization Regression Suite (`rag_faq_archive_test.go`)**:
  - Verified negative-question exclusion from embedding vectors, punctuation/containment anti-match suppression, order-invariant SHA-256 deduplication, and XSS `<script>`/`<style>` stripping

### Verified (`v0.1.12`)
- Go `-race` tests (6/6 packages), Vite build (0 errors), live Docker deployment, live ZIP export/import roundtrip + cross-department HTTP `403` isolation on `kb-finance`, and Chrome DevTools visual audit of `KnowledgePage.tsx` (0 console errors)

## [0.1.11] - 2026-12-10

### Added & Improved
- **Enterprise Self-Service HS256 JWT Login Gate (`LoginModal.tsx`, `api.ts`, `App.tsx`)**:
  - Added typed `ApiError` (`status`, `code`) and `logoutSession()` helper in `web/src/lib/api.ts`
  - Created `LoginModal.tsx`: automatically renders a clean full-screen enterprise login screen when `CORPDOCK_AUTH_MODE=required` returns HTTP `401`, and also allows on-demand HS256 JWT sign-in/sign-out directly from the bottom-left workspace identity menu (with `JWT` indicator badge and live `403 user_disabled` offboarding block message)
- **Managed Tri-IM Official Credential Verifier & Live Telemetry (`im_manager.go`, `im_manager_test.go`, `im_v2_handlers.go`, `EnterprisePage.tsx`)**:
  - Added `IMManager` tracking live per-platform inbound, blocked, and HITL card-callback counters (`GET /api/v1/channels/bridge-status` `runtime` field)
  - Added admin-only `POST /api/v1/channels/{platform}/test-connection` probing official Feishu (`tenant_access_token/internal`), DingTalk (`v1.0/oauth2/accessToken`), and WeCom (`cgi-bin/gettoken`) APIs with latency timing and structured missing-credential / error-code diagnostics (zero secret/token leakage)
  - Added **「连通真测」** buttons and live telemetry counters onto each Feishu/DingTalk/WeCom card in `EnterprisePage.tsx`

### Verified (`v0.1.11`)
- Go `-race` tests (6/6 packages, including `im_manager_test.go` mock OpenAPI & 12-goroutine telemetry tests), Vite build (0 errors), live Docker deployment, live `/test-connection` + JWT login/logout API & Chrome DevTools visual audit (0 console errors)

## [0.1.10] - 2026-12-10

### Added & Improved
- **Mid-Run Live User Steering (`RunHub.PushSteer`/`DrainSteers`, `POST /api/v1/sessions/{id}/steer`, `eino_agent.go`, `AgentChatPanel.tsx`)**:
  - Added thread-safe per-session steer queue in `RunHub` (capped cleanly at 12 pending instructions) + RBAC-checked `POST /api/v1/sessions/{id}/steer` and RBAC ownership check on `cancel`
  - Wired `EinoAgentEngine.WithRunHub(s.runHub)` in `NewServer`: drains pending steers at step boundaries (`step >= 2`) AND right before final text completion (preventing late steers from being lost), persists each steer as a `user` event (`metadata.steered=true`), and injects `<user_steer>` into the active ReAct context
  - Upgraded `AgentChatPanel.tsx` so employees can type & press Enter (or click **「⚡ 插话纠偏」**) while an Agent is actively running, displaying a live pending-steer bar and amber `⚡ 运行中插话纠偏` user bubbles
- **32-Tool Enterprise Right-Path Suite (`agent_tools_v2.go`, `docs/TOOLS.md`, `steer_tools_test.go`)**:
  - Added `data_schema`: fast zero-SQL schema, encoding (UTF-8/GBK), sheet, null-rate %, distinct count, numeric min/max, and 3-row sample profiler for CSV/Excel/Parquet/JSON files in `/workspace/uploads/`
  - Added `read_artifact`: RBAC-scoped persisted artifact lister & line-paginated reader directly from RustFS/S3 (works across container lifecycle even after sandbox auto-reap; safely rejects binary `.xlsx`/`.pdf`/`.png` with guidance)
  - Added `wiki_rename_page`: renames authorized Wiki page title/slug, enforces per-space slug uniqueness, automatically rewrites `[[old_slug]]` / `[[old_title]]` bidirectional links across sibling pages, and saves immutable `wiki_revisions` snapshots

### Verified (`v0.1.10`)
- Go `-race` tests (6/6 packages, including new `steer_tools_test.go` catching & fixing OpenXML `.xlsx` MIME detection edge case), Vite build, live Docker deployment, and live E2E verification across `data_schema`, `read_artifact`, `wiki_rename_page`, and mid-run `steer`

## [0.1.9] - 2026-12-10

### Added & Improved
- **Department-Scoped Global `⌘K` Live Enterprise Search (`export_diag_handlers.go`, `router.go`, `CommandPaletteModal.tsx`)**:
  - Added `GET /api/v1/search/global?q=...` searching across 6 enterprise entities in parallel (`sessions`, `kb_documents`, `wiki_pages`, `agents`, `skills`, `artifacts`) powered by the new `009` `pg_trgm` GIN indexes while strictly enforcing user/department RBAC
  - Upgraded `⌘K` Command Palette with debounced live backend search, hit count & millisecond latency pill (`13 命中 · 14ms`), direct cross-workspace navigation, and global `Escape` close listener
- **Production Operations Handbook & Compose Sync (`docs/DEPLOYMENT.md`, `.env.example`, `docker-compose.yml`)**:
  - Authored complete SMB self-hosting & production ops guide (`docs/DEPLOYMENT.md`) covering hardware sizing, `CORPDOCK_AUTH_MODE=required` hardening, zero-buffering Nginx SSE proxy config, Feishu/DingTalk/WeCom webhook setup, PG17 + RustFS backup/restore scripts, and zero-downtime `v0.1.x` upgrades
  - Updated `.env.example` and `docker-compose.yml` to reflect the full 6-container stack (`CORPDOCK_AUTH_MODE`, `CORPDOCK_MASTER_KEY`, DocReader, RustFS, SearXNG)

### Verified (`v0.1.9`)
- Go `-race` tests (6/6 packages), Vite production build (0 errors), live global search API (`13 hits in 10ms` for `差旅`, zero `kb-finance` leakage to `user-sales1`), and Chrome DevTools visual verification of both `⌘K` live hits and PG17/Go runtime diagnostics (0 console errors)

## [0.1.8] - 2026-12-10

### Added & Fixed
- **PostgreSQL 17 Production Performance Indexes (`009_perf_indexes.sql`, `db.go`)**:
  - Added 19 idempotent online performance indexes (total 99 active PG17 indexes), including **HNSW vector ANN index** (`kb_chunks.embedding vector_cosine_ops`, `m=16, ef_construction=64`), 4 **GIN array indexes** for department RBAC (`allowed_dept_ids`), 4 **`pg_trgm` GIN full-text indexes** (`session_events.content`, `wiki_pages`, `kb_documents.filename`), and 10 hot composite B-Tree indexes (`sessions`, `artifacts`, `kb_documents`, `traces`, `audit_logs`, `user_im_bindings`)
- **Enterprise CSV/JSON/Markdown Exports & Live System Diagnostics (`export_diag_handlers.go`, `router.go`, `api.ts`, `BillingPage.tsx`, `EnterprisePage.tsx`, `SettingsModal.tsx`)**:
  - Added `GET /api/v1/audit/export?format=csv|json` (UTF-8 BOM Excel-safe CSV + RBAC), `GET /api/v1/billing/export?format=csv|json` (admin-only finance ledger export), `GET /api/v1/sessions/{id}/export?format=md|json`, and `GET /api/v1/system/diagnostics` (PG17 index/HNSW/pool telemetry + Go heap/goroutine/RunHub active runs)
  - Added auth-aware `downloadWithAuth` helper, CSV export buttons in Billing & Audit views, and the live PG17 & Go Runtime Diagnostics card in `设置 → 版本与系统状态`
- **High-Concurrency `-race` Stress Suite & `RunHub` Cursor Fix (`stress_concurrency_test.go`, `run_hub.go`)**:
  - Added 24-session × 6-subscriber concurrent `RunHub` stress test + 16-goroutine grounding/compaction/IM stress test
  - Caught and fixed a subtle `RunHub` boundary bug where a subscriber joining with `afterSeq > currentSeq` could receive earlier frames; added per-subscriber `afterSeq` cursor filtering and `RunHub.ActiveCount()`

### Verified (`v0.1.8`)
- Go `-race` tests (6/6 packages, including 24×6 `RunHub` & 16-goroutine concurrency stress): 0 data races, 0 deadlocks
- Live PG17 diagnostics: 99 active indexes, `hnsw_vector_idx=true`, 2.0 MB Go heap, 12 goroutines
- Live 20-worker mixed multi-tenant HTTP stress benchmark (200 reqs): **1,509.7 QPS**, **0 errors**, **P50 6.3 ms / P95 32.1 ms / P99 53.9 ms**

## [0.1.7] - 2026-12-10

### Added & Optimized
- **WeKnora-Grade Dynamic Grounding, Anti-Injection & Anti-Over-Search Guardrails (`agent_grounding_compaction.go`, `eino_agent.go`)**:
  - Added `FormatGroundingGuidance(registeredToolNames)` dynamically adapting to each Agent's enabled tools: evidence-first grounding, untrusted-content prompt-injection firewall, public-search privacy redline (never leak internal docs to `web_search`), and bounded 1–2 lookup anti-over-search discipline
  - Added **Department-Scoped Knowledge & Wiki Profile Injection** (`buildAuthorizedKnowledgeProfile`): injects a compact `<authorized_enterprise_knowledge>` routing directory (KB types, doc counts, sample titles, Wiki spaces) filtered by full multi-level department ancestry (`loadUserDepartments` recursive chain) so Step 1 routes accurately without wasted discovery turns
- **Token-Aware Two-Stage Context Compaction & Overflow Auto-Recovery (`agent_grounding_compaction.go`, `eino_agent.go`)**:
  - Added CJK+Latin+Vision token estimator (`EstimateMessagesTokens`) and `CompactInLoopMessages` (Stage 1 micro-prunes bulky old `tool` outputs while preserving recent tail; Stage 2 safely folds oldest turns on clean user boundaries without breaking tool-call pairs)
  - Added `IsContextOverflowError` emergency 50%-budget auto-compaction + 1-shot retry before failing
- **Tool-Free Final Synthesis & Hallucinated Citation Sanitizer (`eino_agent.go`, `agent_grounding_compaction.go`)**:
  - Added `synthesizeFinalAnswer` (WeKnora `finalize.go` pattern) so reaching `maxSteps` or receiving an empty completion triggers a tool-free streaming synthesis of all gathered evidence instead of dropping results
  - Added `SanitizeCitationMarkers` removing out-of-range hallucinated `[N]` indices while preserving valid citations, Markdown links, and fenced code blocks

### Verified (`v0.1.7`)
- Go `-race` tests (6/6 packages, including `agent_grounding_compaction_test.go` covering dynamic grounding, 2-stage compaction, overflow detection, and citation sanitization)
- Live E2E under `user-sales1`: 0-tool KB profile routing accurately listed 3 authorized KBs + 1 Wiki while strictly hiding `kb-finance`; grounding benchmark after anti-over-search tuning dropped from **10 tools (~105s)** down to **3 tools (27.7s, 3.8x faster)** with zero hallucination on nonexistent policies

## [0.1.6] - 2026-12-10

### Added & Changed
- **Unified Tri-IM Fusion Bridge Engine — Feishu + DingTalk + WeCom (`im_bridge.go`, `im_bridge_test.go`, `im_v2_handlers.go`, `router.go`)**:
  - Implemented unified `ParsePlatformWebhook` supporting **Feishu** (`url_verification`, `im.message.receive_v1` with `@_user_N` mention stripping, `card.action.trigger`), **DingTalk** (`Stream`/Outgoing Robot JSON + ActionCard callbacks), and **WeCom** (JSON AIBot + classic XML + `template_card_event`)
  - Implemented cryptographic platform signature verifiers for all 3 IM ecosystems (`VerifyFeishuSignature` SHA-256, `VerifyDingTalkSignature` HMAC-SHA256 Base64, `VerifyWeComSignature` SHA-1)
  - Implemented native platform card builders (`Feishu Card Schema 2.0`, `DingTalk ActionCard`, `WeCom TemplateCard text_notice / button_interaction`) and `TriIMAdapter` (`core.ChannelAdapter`) for live outbound delivery
  - Added 5 production & simulation endpoints: `GET /api/v1/channels/bridge-status`, `GET/POST /api/v1/channels/{platform}/webhook`, `POST /api/v1/channels/{platform}/simulate`, and `POST /api/v1/channels/{platform}/card-callback` — enforcing `user_im_bindings` lookup, instant offboarding `disabled` blocking, department SQL RBAC, and HITL approval callbacks with full audit logging
- **Interactive Tri-IM Fusion Simulator & Channel Cards (`EnterprisePage.tsx`)**:
  - Upgraded Feishu / DingTalk / WeCom cards with AES-256-GCM App Secret input, default general-agent fallback, bound user & IM session counters, and one-click copyable Webhook URLs
  - Added the interactive **"三端 IM 融合实时联调台"** with 3-platform switching, one-click RAG / HITL Approval Card / unbound-guest security scenarios, live visual native card previews with clickable Approve/Reject callback buttons, and expandable raw platform JSON payloads

### Verified (`v0.1.6`)
- Go `-race` tests (6/6 packages, including `im_bridge_test.go` covering all 3 webhook parsers, signature verifiers, and card builders)
- Live Tri-IM E2E: verified Feishu `url_verification`, WeCom `echostr`, DingTalk unbound-account `actionCard` security block, real Feishu `im.message.receive_v1` -> Eino Agent + `kb_search` (`550 元/晚`, `100 元/天`) -> Feishu Card Schema 2.0 output, and WeCom `button_interaction` HITL approval callback
- Chrome DevTools visual audit on `设置 → IM 与网页嵌入`: 0 console errors

## [0.1.5] - 2026-12-10

### Added & Fixed
- **Enterprise Multi-Role Auth, Department SQL RBAC & Instant Offboarding Enforcement (`auth_rbac.go`, `config.go`, `router.go`, `wma_handlers.go`, `wiki_v11_handlers.go`, `chat_v9_handlers.go`, `workbuddy_v7_handlers.go`)**:
  - Added pure-Go stdlib HS256 JWT authentication & request principal middleware supporting `CORPDOCK_AUTH_MODE=optional|required` (`GET /api/v1/auth/me`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `Authorization: Bearer <jwt>`, and `X-CorpDock-User-ID` workspace switcher header)
  - Enforced **real instant offboarding** (`status='disabled'` -> immediate HTTP `403 user_disabled` across all business, KB, and SSE chat endpoints)
  - Wired department ancestry chain RBAC across `GET /api/v1/knowledge-bases`, `GET /api/v1/wikis`, `GET /api/v1/agents`, `GET /api/v1/portal/overview`, `GET /api/v1/sessions` / `search` / `events` (403 on cross-user private chats), `GET/POST /api/v1/memories`, and `s.audit(...)` (recording real actor IDs instead of hardcoded `user-admin`)
  - Added explicit admin-only on-demand template restore (`POST /api/v1/system/seed-demo` & `Store.SeedDemoTemplates`) so deleted demo agents never auto-resurrect on restart yet can be restored with 1 click
- **Interactive Enterprise Identity Switcher & Live Chrome DevTools Audit Fixes (`App.tsx`, `api.ts`, `ChatWorkbench.tsx`, `AgentsWorkbench.tsx`, `AgentChatPanel.tsx`, `SettingsModal.tsx`, `CommandsMemoryPage.tsx`)**:
  - Upgraded bottom-left user anchor into a live **"切换体验身份 · 实时验证部门隔离"** popover + top department-isolation preview banner; wired `apiHeaders()` across every JSON and multipart upload `fetch`
  - Fixed blank Agent `<select>` when 0 custom agents exist, corrected top-right badge (`自主 Agent · 沙箱就绪 · 29 工具`), clarified default model label, added rich empty-state onboarding CTA in `AgentsWorkbench.tsx`, fixed `6 容器全栈在线` status label, eliminated duplicate initial `/api/v1/sessions` fetch, and fixed the `SettingsModal.tsx` `[open, section]` redundant API storm (~80% fewer settings requests)

### Verified (`v0.1.5`)
- Go `-race` tests (6/6 packages, including `auth_rbac_test.go` covering HS256 JWT signing/tamper/expiry, `required` 401 enforcement, and `optional` header switching)
- Live multi-role E2E: verified `user-sales1` sees 3 KBs (hiding `kb-finance`) while `user-fin1` sees 4 KBs, cross-user session read blocked (`403`), JWT login (`auth_source=jwt`), and live offboarding (`status=disabled` -> immediate `403` on KB & chat, then restored)
- Chrome DevTools visual walkthrough: verified homepage selectors, Agents empty state, live Sales Dept RBAC isolation banner & sidebar session filtering, Settings network deduplication, and 0 console errors

## [0.1.4] - 2026-12-10

### Added & Changed
- **Direct Chat Image Paste/Upload & Native Multimodal Vision (`router.go`, `eino_agent.go`, `AgentChatPanel.tsx`)**:
  - Added `Cmd+V` clipboard screenshot paste and image upload preview chips in the Chat Workbench; uploaded images archive automatically to RustFS/S3 (`chat-images/{session_id}/...`) while remaining available inside `/workspace/uploads/`
  - Wired native CloudWeGo Eino `schema.UserInputMultiContent` (`ChatMessagePartTypeImageURL` base64 data URI) directly to vision-capable models (`supports_vision: true`, e.g., `deepseek-v4.1-flash`), with automatic VLM caption/OCR fallback when chatting with text-only models
  - Persisted attached image URLs into `session_events.metadata.images` so pasted/uploaded images render inline inside user bubbles both live and upon session reload
- **Complete Enterprise Living Wiki Tool Suite (`agent_tools_v2.go`, `WikiPage.tsx`)**:
  - Added **`wiki_list_spaces`** and **`wiki_replace_text`** (exact partial patch + unified diff + automatic `wiki_revisions` snapshot), expanding the built-in right-path catalog to **29 tools**
  - Updated `wiki_write_page` and `wiki_replace_text` to automatically extract and persist `[[双向链接]]` (`outbound_links`) and initial `v1` snapshots into `wiki_revisions`
  - Hardened Markdown `urlTransform` in `WikiPage.tsx` against non-allowlisted protocols and enabled one-click title prefill when clicking an uncreated `[[Wiki 双链]]`

### Verified (`v0.1.4`)
- Go `-race` tests (6/6 packages, including new `multimodal_wiki_test.go` covering native `UserInputMultiContent` construction & Wiki partial replacement + link extraction)
- Live E2E multimodal vision test: uploaded real PNG bar chart (`q4_revenue_chart.png`) to RustFS -> `deepseek-v4.1-flash` natively read all 4 regional revenues (`4,820k`, `3,190k`, `2,640k`, `1,580k`), `+64.2% YoY`, and `128.6%` target attainment directly from the pasted image
- Live E2E 3-tool Wiki loop: Agent sequentially executed `wiki_list_spaces` -> `wiki_write_page` -> `wiki_replace_text`, verified `revision=2`, `outbound_links=['财务合规指南','审批流程']`, and 2 immutable `wiki_revisions` snapshots

## [0.1.3] - 2026-12-10

### Added & Changed
- **True DuckDB Vectorized `data_analysis` + Chinese CJK Font Sandbox (`sandbox/Dockerfile`, `agent_tools_v2.go`)**:
  - Upgraded `corpdock/sandbox:latest` with **DuckDB** (2026 release) and **`fonts-wqy-zenhei`** (pre-configured Matplotlib `matplotlibrc` Chinese font, eliminating Chinese tofu boxes in sandbox-generated charts)
  - Upgraded `data_analysis` to DuckDB read-only analytical SQL (`SELECT / WITH / DESCRIBE / SUMMARIZE` with write-statement guard), supporting GBK/GB18030/UTF-8-sig Chinese CSV auto-encoding, multi-sheet Excel merging, Parquet, and JSON/JSONL
- **Precision Sandbox & Controlled Browser Tools (`browser_tool.go`, `docker-compose.browser.yml`, `agent_tools_v2.go`)**:
  - Added **`sandbox_edit_file`** (Cursor/WeKnora-style exact search/replace with ambiguity guard, unified diff preview, and read-only `uploads/` protection), **`sandbox_ls`** (workspace directory tree inspector), and **`browser_browse`** (SSRF-hardened web browsing with structured DOM/links/tables extraction + optional `docker-compose.browser.yml` headless Chromium CDP sidecar), expanding the built-in catalog to **27 tools** (dynamically displayed in `AgentsWorkbench.tsx`)
- **Critical Production Bug Fixes Caught in Live Testing (`db.go`, `eino_agent.go`)**:
  - **One-Time Initial Seed (`db.go`)**: Recorded `initial_seed_completed` in `system_settings` so server restarts never resurrect demo agents, models, skills, or automations intentionally deleted by the admin
  - **Nullable `agent_id` FK Resilience (`eino_agent.go`)**: Added `loadedAgent.FromDB` / `dbID()` so chatting when all custom agents have been deleted falls back cleanly to SQL `NULL` without silently breaking `sessions`, `session_events`, `traces`, `runtimes`, or `artifacts` inserts
  - **Draft Answer Retention**: Preserved substantial multi-step conclusions if the final step only triggers an auxiliary tool like `memory_save`

### Verified (`v0.1.3`)
- Go `-race` tests (6/6 packages, including `TestApplyExactSandboxEdit` & `TestBrowseWebPageBlocksSSRF`), zero zombie resurrection after server restart, and live E2E against GBK Chinese CSV + DuckDB SQL + `sandbox_edit_file` + Chinese Matplotlib PNG artifact synced to RustFS & Postgres (verified even with 0 custom agents)

## [0.1.2] - 2026-12-10

### Added & Fixed
- **Streaming Timeout Root-Cause Fix & Resilient LLM Guardrails (`agent_resilience.go`, `eino_agent.go`)**:
  - Replaced total-duration `Timeout: 90s` on `openai.NewChatModel` with `NewStreamingHTTPClient()` (`Timeout: 0`, `ResponseHeaderTimeout: 90s`, `DialContext: 15s`) + 1-shot transient stream-start auto-retry so long reasoning & multi-step sandbox turns never abort mid-stream
  - Added WeKnora-inspired `RepairToolJSONDetail` & `ParseToolArgsResilient` (auto-fixes invalid regex backslashes, trailing commas, and concatenated objects while refusing truncated payloads), `TruncateToolOutput` (60% head / 40% tail smart budgeter at 16,000 runes), `StripOrphanThinkTags`, string-to-int `intFromAny` coercion, and `ToolFailureTracker` infinite-loop breaker
- **Detached Background `RunHub` & Seamless SSE Disconnect-Resume (`run_hub.go`, `router.go`, `AgentChatPanel.tsx`)**:
  - Detached Agent runs onto background contexts coordinated by `RunHub` with strictly monotonic SSE `id:` sequencing, bounded replay buffers, and 3 new lifecycle APIs: `GET /api/v1/sessions/{id}/status`, `GET /api/v1/sessions/{id}/stream?after_seq=N`, and `POST /api/v1/sessions/{id}/cancel`
  - Frontend automatically detects and re-attaches to running background sessions on open/refresh, and Stop genuinely cancels the backend Go Agent run
- **Interactive `ask_user` Clarification Tool (`agent_tools_v2.go`, `AgentChatPanel.tsx`)**:
  - Expanded built-in catalog to **24 tools** with `ask_user`, rendering clickable quick-reply option chips inside assistant bubbles when user requirements are ambiguous

### Verified (`v0.1.2`)
- Go `-race` tests (including `agent_resilience_test.go` and `run_hub_test.go`): 6/6 packages PASS
- Live E2E against `deepseek-v4.1-flash`: verified mid-stream TCP disconnect + `after_seq=2` seamless 206-frame resume, real background `cancel`, and structured `ask_user` clickable clarification options

## [0.1.1] - 2026-12-10

### Added & Changed
- **Pure Right-Path Agentic RAG Architecture + Full 23-Tool Enterprise Toolset (`eino_agent.go`, `agent_tools_v2.go`, `web_search_v2.go`, `docs/TOOLS.md`)**:
  - Standardized strictly on the autonomous ReAct right-hand path (CloudWeGo Eino) with true token-by-token SSE streaming (`thinking_delta` + `message_delta`, race-free stream callbacks, Nginx `proxy_buffering off; gzip off` + Docker dynamic DNS zero-502 resilience)
  - Shipped all 23 fine-grained enterprise tools (`kb_search`, `kb_graph_query`, `kb_list_docs`, `kb_read_doc`, `kb_grep_chunks`, `kb_chunk_snippet`, `memory_search`, `memory_save`, `search_conversations`, `wiki_search`, `wiki_read_page`, `wiki_write_page`, `web_search`, `web_fetch`, `data_analysis`, `sandbox_*`, `sandbox_code_search`, `sandbox_find_related`, `todo_write`, `skill_read_file`) with per-Agent tool whitelist enforcement (`enabled_tools`, `max_iterations`, `rag_top_k`, `rerank_mode`, `enable_hyde`) and consistent `ScopedKBIDs` scoping across all 5 KB tools
- **10 Pluggable Go Core Interfaces & Multimodal SOTA RAG (`004`–`008` migrations, `chunker_v2.go`, `rag_v2_pipeline.go`, `multimodal_v2.go`, `weknora_docreader.go`)**:
  - Expanded Go `core.Registry` to **10 pluggable interfaces** (`AgentEngine`, `SandboxRuntime`, `KnowledgeEngine`, `DocParser`, `EmbeddingProvider`, `ChannelAdapter`, `ObjectStore`, `ChunkingStrategy`, `Reranker`, `MultimodalProcessor`)
  - Integrated standalone official MIT **Tencent WeKnora DocReader** (`wechatopenai/weknora-docreader:latest`, hardened gRPC `:50051`) with 8-engine parser matrix (`内置 / Simple / MarkItDown / OpenDataLoader / MinerU / MinerU Cloud / PaddleOCR-VL / PaddleOCR-VL Cloud`)
  - Implemented adaptive Parent-Child (Small-to-Big) & table-safe chunking, `pgvector(1024)` + `pg_trgm` RRF/MMR hybrid retrieval, 3-mode Composite Reranker (`remote` Cross-Encoder / `llm` listwise / `local` Chinese bigram), HyDE, structured FAQ workbench (anti-match negative questions), customizable LLM Knowledge Graph + PG17 2-Hop GraphRAG + pluggable `HKUDS/LightRAG` / `RAGFlow` adapters
  - Implemented end-to-end multimodal VLM image understanding (`smart_vlm_ocr`) + Whisper/SenseVoice audio ASR, automatically archiving PDF/DOCX-extracted chart images into RustFS/S3 (`kb-images/`, MIME fallback + 24h inline cache) and propagating `image_url` to Chunk Inspector, Document Reader Gallery, and Chat Citation Drawer
- **Self-Hosted Intranet SearXNG & Local S3 Object Storage Center (`docker-compose.yml`, `searxng/settings.yml`, `object_store.go`)**:
  - Upgraded the default single-host stack to **6 lightweight containers** (~396 MiB total RAM): PostgreSQL 17 (`pgvector`), **RustFS** (Apache-2.0 S3 `:9000/:9001` + one-click cloud migration to Aliyun OSS / Tencent COS / AWS S3 / R2 / MinIO), **WeKnora DocReader**, **SearXNG** (self-hosted intranet JSON meta-search, zero API key), Go Eino Server, and React 19 Web Console
- **WorkBuddy Enterprise Parity, Dual-Source Living Wiki & Deep-Emerald Studio UI**:
  - Added Managed Agents multi-version Manifest v2.0 + traffic weight routing + A2A Agent Card + metrics, Skills 2.0 (multi-file packages + ZIP + 10-rule security scanner), Streamable HTTP MCP + HITL approvals, Enterprise Credits & Token Billing, Unified Resource Policy Engine (`block > restrict > scope`), DLP & SSRF guards, OTLP/Langfuse tracing, HMAC-signed automation webhooks, Web Embed Widget (`/embed/{id}`), and Dual-Source Living Wiki (KB Wiki + private code-repo offline Semble DeepWiki)
  - Redesigned the entire React 19 frontend in a clean WeKnora-grade pure-white + deep enterprise forest-emerald palette (`#047857` / `#065F46`, WCAG AA+ contrast), featuring minimalist daily sidebar, centered Settings modal, 6-tab Model Hub, 10-tab Create/Edit KB Wizard, Document Online Reader Drawer, live Stop/Regenerate, and session-switch SSE stream isolation

### Verified (`v0.1.1` Live 6-Container E2E)
- **Go `go vet ./... && go test -race -count=1 ./...`**: 6/6 packages PASS with 0 data races; **Frontend `tsc -b && vite build`**: 3,953 modules, 0 errors; **Secret scan**: 0 leaks
- **Live Multimodal & SearXNG End-to-End**: Verified `deepseek-v4.1-flash` (Chat `1536ms` & Vision VLM `2089ms`), `text-embedding-3-small` (1024d `492ms`), `whisper-1` (`269ms`), real chart-embedded `.docx` + `.pdf` VLM extraction & RustFS inline citation previews, live `corpdock-searxng` Agent `web_search`, and Chrome DevTools visual audits (0 console errors)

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
