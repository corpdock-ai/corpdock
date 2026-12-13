# CorpDock REST & SSE API 参考（v0.1.205）

所有接口均以 `/api/v1` 为前缀；生产环境通过 Nginx 无缓冲转发（`proxy_buffering off; gzip off`），保障 SSE 思考、逐字流式回复与工具调用推送实时到达。

## 1. 认证鉴权、系统健康与可插拔模块空间
- `GET /api/v1/auth/me`：读取当前请求解析出的企业员工身份（含部门祖先链 `dept_chain`、角色、配额与离职状态）；`CORPDOCK_AUTH_MODE=optional` 时附带可体验切换员工列表
- `POST /api/v1/auth/login`：签发 HS256 Bearer JWT（7 天有效期；离职 `disabled` 账号直接返回 `403 user_disabled`）
- `POST /api/v1/auth/logout`：退出登录态
- `POST /api/v1/system/seed-demo`：超管按需显式恢复示例智能体与自动化模板（绝不在重启时自动复活已删示例）
- `GET /api/v1/system/diagnostics`：实时输出 PG17 数据库体积、索引总数、HNSW 向量索引状态、连接池水位、Go Heap/Goroutines 与 `RunHub` 活跃任务数
- `GET /api/v1/search/global?q=...`：毫秒级全局跨 6 维企业资产实时搜索（历史会话 / 知识库文档 / Living Wiki / 智能体 / 企业技能 / 沙箱产物），严格遵循用户与部门 SQL RBAC 隔离
- `GET /api/v1/audit/export?format=csv|json`：管理员导出企业审计日志（UTF-8 BOM CSV，中文 Excel 直开无乱码）
- `GET /api/v1/billing/export?format=csv|json`：管理员导出企业财务计费与积分流水（含 Token/USD/积分明细）
- `GET /api/v1/sessions/{id}/export?format=md|json`：导出单会话完整对话与工具轨迹（遵循员工私密会话隔离）
- `GET /api/v1/health`：服务与 PostgreSQL / RustFS / DocReader 连通性健康检查
- `GET /api/v1/system/drivers`：查看当前已挂载的 10 大可插拔核心 Go Driver（Registry）
- `GET /api/v1/system/modules`：读取数据库中的模块空间热插拔配置
- `PUT /api/v1/system/modules`：更新 `agent_engine` / `sandbox_runtime` / `knowledge_engine` / `doc_parser` / `embedding_provider` 策略

## 2. 独立对话工作台、多模态粘贴识图、后台断线续传与产物交付
- `POST /api/v1/chat/stream`：SSE 流式发起自主 Agent 任务（后台 `RunHub` 托管，页面刷新不中断）
  - 请求体：`{ "session_id", "agent_id", "model_provider_id", "user_id", "prompt", "channel", "permission_mode": "default_safe|confirm_writes|plan_only|full_access", "max_steps_override": 12, "image_keys": [], "image_urls": [], "scoped_kb_ids": [], "scoped_doc_ids": [], "preferred_skill_slugs": [], "thinking_effort": "normal|high", "enable_web_search": true }`
  - 事件流（均携带递增 `id:` 序号支持断点续传）：`session` → `thinking_delta` / `thinking` → `tool_call` → `tool_result` → `approval_required` → `compaction` → `artifact` → `message_delta` → `message` → `done`（含 `cached_tokens`、`max_steps_reached` 与 `suggested_extra_steps`）
- `GET /api/v1/sessions/{id}/status`：查询该会话后台 Agent 任务是否仍在运行及最新事件 `seq`
- `GET /api/v1/sessions/{id}/stream?after_seq=N`：断线/刷新后无缝重连并从第 `N` 帧后继续接收实时 SSE 流
- `POST /api/v1/sessions/{id}/cancel`：真正中止正在后台运行的 Go Eino Agent 任务（校验会话所有权 RBAC）
- `POST /api/v1/sessions/{id}/steer`：在 Agent 运行中途无损注入实时插话纠偏指令（`{"content": "..."}`），由 `RunHub` 排队并在下一轮推理/收尾前动态生效并持久化为 `steered: true` 事件
- `POST /api/v1/sessions/{id}/upload`：上传附件或 `Cmd+V` 粘贴截图（`multipart/form-data`, field=`file`）；同时写入沙箱 `/workspace/uploads/`，图片自动归档至 RustFS/S3 `chat-images/` 并返回 `is_image`/`object_key`/`image_url` 供视觉大模型直读
- `GET /api/v1/sessions`：列出最近会话历史
- `GET /api/v1/sessions/{id}/events`：按序回放 `Session-as-Event-Log` 全量事件
- `GET /api/v1/artifacts`：集中查询沙箱交付产物列表（支持 `?session_id=` 过滤）
- `GET /api/v1/artifacts/{id}/download`：下载产物文件（追加 `?inline=1` 可用于浏览器在线预览 HTML/图片）

## 3. Managed Agents（WMA）与企业 AI 资产
- `GET / POST /api/v1/agents`、`PUT / DELETE /api/v1/agents/{id}`：企业智能体全生命周期管理
- `POST /api/v1/agents/{id}/clone`：一键复制 Agent 副本
- `PUT /api/v1/agents/{id}/publish-scope`：配置企业下发可见范围（全员 / 指定部门 / 仅自测）
- `PUT /api/v1/agents/{id}/access`：配置公网 API、VPC 私有访问地址与 A2A 开关
- `GET /api/v1/agents/{id}/agent-card.json`：动态输出标准 A2A Protocol Agent Card 发现文档
- `GET / POST /api/v1/agents/{id}/versions`、`DELETE /api/v1/agents/{id}/versions/{vid}`：多版本快照（Manifest v2.0）管理
- `PUT /api/v1/agents/{id}/traffic`：多版本灰度流量路由权重分配（权重总和强制校验 = 100%）
- `GET /api/v1/agents/{id}/metrics`：实时监控聚合（会话数、DAU、Token/积分消耗、TTFT & 耗时 P50/P90/P99、24 小时趋势与 Top10 工具分布）
- `GET /api/v1/traces`、`GET /api/v1/traces/{id}`：对话记录全链路追踪（支持多维筛选与 OpenTelemetry 风格 Span Waterfall 详情下钻）
- `GET /api/v1/runtimes`、`POST /api/v1/runtimes/sweep`、`DELETE /api/v1/runtimes/{id}`：查看活跃 Docker 沙箱容器、手动清理闲置沙箱或一键销毁
- `GET / POST /api/v1/skills`：企业私有 `SKILL.md` 与下发策略管理
- `GET / POST / DELETE /api/v1/evals/suites`、`POST /api/v1/evals/suites/{id}/run`、`GET /api/v1/evals/suites/{id}/runs`：企业级智能体自动化回归评测集（支持指定测试员工身份验证多部门隔离、必含事实/反幻觉禁词/工具调用/引用溯源确定性打分，评测会话自动隐藏不污染员工聊天列表）
- `GET / POST / PUT / DELETE /api/v1/datasources`、`POST /api/v1/datasources/{id}/test`：企业只读外部 PostgreSQL 数据源管理（AES-256-GCM 加密托管 DSN、部门 SQL 隔离、表白名单、内核级 `READ ONLY` 事务连通探测与表发现）
- `GET / POST /api/v1/connectors`、`POST /api/v1/connectors/{id}/sync`、`POST /api/v1/connectors/{id}/call`：MCP 连接器管理、实时 `tools/list` 同步与在线 `tools/call` 试调
- `GET /api/v1/approvals`、`POST /api/v1/approvals/{id}/decision`：高危 MCP 工具 HITL 人工审批队列与批准/拒绝执行恢复
- `GET / POST /api/v1/credentials`、`POST /api/v1/credentials/{id}/rotate`：AES-256-GCM 加密凭据保险库与一键密钥轮换（接口永远仅返回脱敏掩码）
- `GET / POST /api/v1/automations`、`POST /api/v1/automations/{id}/run`：定时自动化任务（`robfig/cron` 后台真调度）与一键「立即试跑」

## 4. 企业部门硬隔离知识库（Agentic RAG + 插件扩展）
- `GET / POST /api/v1/knowledge-bases`、`PUT / DELETE /api/v1/knowledge-bases/{id}`：知识库全生命周期管理（含类型 `document/faq`、部门 SQL 硬隔离、切片大小/重叠窗口、混合权重、MMR、Rerank、FAQ 加权与外接 `external_dataset_id`）
- `GET /api/v1/knowledge-bases/{id}/documents`、`DELETE /api/v1/knowledge-bases/{id}/documents/{docId}`：查询文档列表（含自动目录 TOC、摘要与向量覆盖）或删除文档
- `POST /api/v1/knowledge-bases/{id}/documents`：写入纯文本/Markdown，按标题层级重叠切块并 1024 维向量化入库
- `POST /api/v1/knowledge-bases/{id}/upload`：上传真实 `.pdf`/`.doc`/`.docx`/`.xls`/`.xlsx`/`.ppt`/`.pptx`/`.xmind`/`.epub`/`.png`/`.jpg`/`.md` 文件，通过独立多格式文档解析服务（`docreader-grpc :50051`）流式解析（图片自动归档至 RustFS/OSS/S3）并 1024 维 `pgvector` 入库
- `GET /api/v1/knowledge-bases/{id}/export`：按部门 RBAC 校验一键导出便携知识库 ZIP 备份（含 `manifest.json` + Markdown 原文 + FAQ JSON + 2-Hop 图谱三元组）
- `POST /api/v1/knowledge-bases/{id}/import-zip`：带 Zip-Slip 防护批量导入 Markdown/TXT ZIP 文档包（单次上限 40 篇 / 16 MB，适配 Obsidian / Notion / 企坞迁移）
- `POST /api/v1/knowledge-bases/{id}/faq/import`：批量导入标准 FAQ 问答对（支持 `Q:/A:` Markdown 与 CSV），自动享有 `1.25x` 精准优先加权
- `GET /api/v1/knowledge-bases/{id}/documents/{docId}/chunks`、`PUT / DELETE /api/v1/knowledge-bases/{id}/chunks/{chunkId}`：切片浏览器查询、在线编辑正文（自动重算 1024 维向量）、启用/停用或删除单条切片
- `POST /api/v1/knowledge-bases/reindex`：对缺失向量的知识切片批量生成 1024 维 `pgvector` 向量
- `POST /api/v1/knowledge-bases/search`：PostgreSQL 17 `pgvector` + `pg_trgm` 中文混合检索（支持 `user_dept_ids`/`dept_id` SQL 部门硬隔离、RRF 融合、FAQ 加权、MMR 去重、阈值自动降级、外接 Rerank 与 RAGFlow 热切路由）
- `POST /api/v1/rag/chunk-preview`：实时切片预览调试器（输入示例 Markdown 与滑块参数，即时返回目录 TOC 与带 `# 章节面包屑` 的预览切片）
- `GET / PUT /api/v1/rag/plugins`、`POST /api/v1/rag/rerank/test`、`POST /api/v1/rag/ragflow/test`：全局外部 Rerank 精排与 RAGFlow REST 适配器配置（AES-256-GCM 加密存库 + 云元数据 SSRF 拦截 + 连通与 Dataset 探测）

## 5. 企业计费、积分池与外部可观测性
- `GET /api/v1/billing/summary`：企业主积分池余额、真实 Token 统计、按员工/模型成本分解与不可篡改计费流水
- `POST /api/v1/billing/recharge`：企业积分池充值并记录流水
- `PUT /api/v1/billing/settings`：调整 USD→积分折算汇率（默认 `1000 积分 = $1`）与余额告警水位
- `GET / PUT /api/v1/observability/settings`、`POST /api/v1/observability/test`：配置并连通测试 OpenTelemetry OTLP（本地 Jaeger / Arize Phoenix）与私有化 Langfuse 异步导出

## 6. 企业治理（BYOK 模型、组织三端绑定、通道与审计）
- `GET / POST /api/v1/models`、`PUT / DELETE /api/v1/models/{id}`、`POST /api/v1/models/{id}/test`：模型管理与真实连通耗时测试
- `GET / POST /api/v1/departments`：部门树管理
- `GET / POST /api/v1/users`、`PATCH /api/v1/users/{id}`：员工、角色、月度预算上限及**离职一键停权**
- `POST / DELETE /api/v1/users/{id}/im-bindings`：**飞书 / 钉钉 / 企业微信三端外部账号统一绑定**
- `GET /api/v1/channels`、`PUT /api/v1/channels/{platform}`：三端 IM 凭证配置（App Secret AES-256-GCM 加密存库）与默认智能体路由
- `GET /api/v1/channels/bridge-status`：查询飞书/钉钉/企业微信三端桥接就绪度、Webhook 地址、已绑定员工清单、待审批队列数与 `IMManager` 实时入站/拦截/审批回调遥测
- `POST /api/v1/channels/{platform}/test-connection`：管理员真测飞书（`tenant_access_token`）/ 钉钉（`oauth2/accessToken`）/ 企微（`cgi-bin/gettoken`）官方凭证鉴权与耗时（绝不回传原始 Token/Secret）
- `GET / POST /api/v1/channels/{platform}/webhook`：生产级三端统一事件与卡片回调接收器（支持飞书 `url_verification`、企微 `echostr`、三端签名验签、账号映射、离职秒停拦截与 Eino Agent 原生卡片回复）
- `POST /api/v1/channels/{platform}/simulate`：三端 IM 融合实弹联调接口（支持真实调用 Eino + RAG、模拟高危 HITL 审批卡片与未绑定/离职拦截验证）
- `POST /api/v1/channels/{platform}/card-callback`：飞书 / 钉钉 / 企业微信交互式审批卡片回调处理与审计落盘
- `GET /api/v1/audit/logs`：企业操作审计追踪（精确到秒）


## 6. 企业治理、技能 2.0、连接器、网页嵌入与员工门户

### 统一资源策略引擎与安全中心
- `GET/POST/PUT/DELETE /api/v1/policies`：统一管理模型/技能/连接器/智能体的 `restrict`（限定）与 `block`（屏蔽）策略
- `GET /api/v1/policies/evaluate?resource_type=skill&user_id=...`：实时按 `屏蔽 > 限定交集 > 可见范围` 验算单员工有效权限
- `PUT /api/v1/models/reorder`：调整模型列表展示与优先排序
- `GET/PUT /api/v1/security/settings`：安全中心开关（高危技能拦截、默认权限模式、DLP 敏感数据脱敏、长期记忆总开关）

### 企业技能 2.0
- `GET/POST/PUT/DELETE /api/v1/skills`、`GET /api/v1/skills/{id}`：多文件技能包 CRUD 与详情
- `PUT/DELETE /api/v1/skills/{id}/files`：技能包内文件（`SKILL.md`/`manifest.yaml`/`scripts/`/`references/`）在线编辑与自动复扫
- `POST /api/v1/skills/import-zip`、`GET /api/v1/skills/{id}/export-zip`：带 Zip-Slip 防护的 ZIP 技能包导入导出
- `POST /api/v1/skills/{id}/scan`、`POST /api/v1/skills/{id}/override-risk`、`GET /api/v1/skills/{id}/scan-report`：10 规则静态安全扫描、风险特批审计与 `.md/.json` 报告下载
- `POST /api/v1/skills/batch`、`GET /api/v1/skills/stats`（支持 `?export=csv`）、`GET/POST/PUT/DELETE /api/v1/skill-categories`

### 连接器 2.0、自动化签名 Webhook、自定义指令、长期记忆与网页嵌入
- `GET/POST/PUT/DELETE /api/v1/connectors`、`GET /api/v1/connectors/stats`、`DELETE /api/v1/credentials/{id}`
- `GET/POST/PUT/DELETE /api/v1/automations`、`GET /api/v1/automations/{id}/runs`、`POST /api/v1/automations/{id}/webhook-test`
- `GET/POST/PUT/DELETE /api/v1/commands`：企业 `/` 自定义斜杠指令管理
- `GET/POST/PUT/DELETE /api/v1/memories`、`POST /api/v1/memories/import`、`GET /api/v1/memories/export`
- `GET/POST/PUT/DELETE /api/v1/embed-channels`、`POST /api/v1/embed-channels/{id}/rotate-token`
- `GET /api/v1/embed/{id}/config`、`POST /api/v1/embed/{id}/chat`（需 `Authorization: Embed em_...`，服务端锁定 Agent 并限流）

### 企业级精装 RAG 与轻量 PG17 知识图谱
- `GET/POST/PUT/DELETE /api/v1/knowledge-bases/{id}/faq/entries`：结构化 FAQ（相似问 + 反例问隔离 + SHA-256 去重）
- `POST /api/v1/knowledge-bases/{id}/faq/batch`（支持 `append|replace` + `dry_run`）、`GET /api/v1/knowledge-bases/{id}/faq/export?format=csv|json`
- `POST /api/v1/knowledge-bases/{id}/import-url`：SSRF 安全校验网页抓取转 Markdown 入库
- `PUT /api/v1/knowledge-bases/{id}/documents/{docId}/tags`、`POST /api/v1/knowledge-bases/{id}/documents/{docId}/rechunk`
- `POST /api/v1/knowledge-bases/{id}/graph/extract`、`GET /api/v1/knowledge-bases/{id}/graph`

### 旗舰对话、引用溯源、分叉回滚、反馈与员工门户
- `GET /api/v1/portal/overview`：员工门户与 `@` 提及自动补全数据源
- `GET /api/v1/sessions/search?q=...`、`PATCH/DELETE /api/v1/sessions/{id}`、`POST /api/v1/sessions/{id}/fork`、`POST /api/v1/sessions/{id}/rewind`
- `POST /api/v1/traces/{id}/feedback`（`rating: up|down`）
- `GET /api/v1/artifacts/{id}/preview`：代码/Markdown/CSV/JSON 语法高亮在线预览


## 10. 企业对象存储中心（RustFS 本地 S3 与一键切云）

- `GET /api/v1/storage/settings`：读取当前对象存储配置（密钥脱敏）、在线健康状态、分前缀对象统计及 9 大存储提供商一键预设（RustFS / MinIO / 阿里云 OSS / 腾讯云 COS / 火山 TOS / 华为 OBS / AWS S3 / Cloudflare R2 / 本地盘）
- `PUT /api/v1/storage/settings`：保存配置（Secret Key AES-256-GCM 加密）并零重启热切换 `DynamicObjectStore`
- `POST /api/v1/storage/test`：实时执行 Put → Stat → Get → Delete 读写一致性探针并返回毫秒延迟
- `GET /api/v1/storage/objects?prefix=kb-docs/`：按前缀浏览当前存储桶对象清单与字节统计
- `POST /api/v1/storage/upload` / `GET /api/v1/storage/download?key=...` / `DELETE /api/v1/storage/objects?key=...`：对象上传、下载与删除
- `POST /api/v1/storage/migrate`：一键跨存储全量数据迁移（`RustFS ⇄ 阿里云 OSS / 腾讯云 COS / AWS S3`），支持校验通过后自动热切换

## 11. 知识图谱、2-Hop GraphRAG 与可插拔 HKUDS/LightRAG

- `POST /api/v1/knowledge-bases/{id}/graph/extract`：支持 `mode: "llm" | "rule" | "lightrag"` 与 `custom_instructions`，执行 15 类企业实体/别名消歧抽取或 LightRAG 同步
- `GET /api/v1/knowledge-bases/{id}/graph`：返回含 `aliases`、`weight`、`degree`、`extraction_mode`、`type_counts` 的完整实体与关系图谱
- `POST/PUT/DELETE /api/v1/knowledge-bases/{id}/graph/entities[/{entId}]`、`POST/DELETE .../graph/relations[/{relId}]`：图谱实体与三元组手动增删改
- `POST /api/v1/knowledge-bases/{id}/graph/query`：PG17 `WITH RECURSIVE` 2-Hop 多跳推理与关联原文切片召回（也支持 `POST /api/v1/knowledge-bases/search` 中传 `use_graph: true` 融合 RRF）
- `GET/PUT /api/v1/graph/plugins` & `POST /api/v1/graph/lightrag/test`：外接 `HKUDS/LightRAG` 配置与连通性探针

## 12. 双源企业 Living Wiki 中心（知识库 Wiki + 私有代码仓 Semble DeepWiki）

- `GET/POST /api/v1/wikis`、`DELETE /api/v1/wikis/{id}`：管理双源 Wiki 空间（`source_type: "kb" | "code"`）
- `POST /api/v1/wikis/{id}/upload-code`：上传私有代码仓 `.zip` 并自动归档到 RustFS/S3（`wiki/code-repos/...`）
- `POST /api/v1/wikis/{id}/generate`：3 并发合成知识库活文档 Wiki 或基于离线 Semble 的私有代码仓 DeepWiki（自动生成 Mermaid 架构图、`[[双向链接]]` 与 `[1][2]`/`file:line` 溯源，默认跳过人工编辑锁保护页）
- `GET/POST /api/v1/wikis/{id}/pages`、`GET/PUT/DELETE .../pages/{pageId}`：页面树（含自动计算的 `backlinks`）、在线修订（自动快照历史并加人工锁）
- `GET /api/v1/wikis/{id}/pages/{pageId}/revisions` & `POST .../restore`：团队文档历史版本快照列表与一键回滚
- `GET /api/v1/wikis/{id}/lint`：Wiki 健康体检（评分 0–100、断链、孤立页、缺图与源知识库过期告警）
- `POST /api/v1/wikis/{id}/sync-to-kb`：一键将 Wiki 全部页面同步写入知识库 RAG
- `GET /api/v1/wikis/{id}/export`：导出完整 Markdown ZIP 并自动归档快照至 RustFS/S3（`wiki/exports/...`）
- `GET/PUT /api/v1/wiki/plugins`：Wiki 引擎与外部 DeepWiki 插件配置

## 13. 独立多格式文档解析服务（DocReader gRPC）与 8 引擎矩阵

- `GET /api/v1/parser/info`：调用 DocReader gRPC `GetInfo` + `ListEngines`，返回实时在线状态、版本、延迟及全部可用引擎与支持的文件后缀列表
- `POST /api/v1/parser/test`：支持传入自定义 `endpoint` 与 `auth_token`，实时探测目标 DocReader gRPC 节点连通性与能力
- `GET /api/v1/parser/engines`：返回 8 大解析引擎状态矩阵（`内置 / Simple / MarkItDown / OpenDataLoader / MinerU / MinerU Cloud / PaddleOCR-VL / PaddleOCR-VL Cloud`）与当前脱敏覆盖配置
- `PUT /api/v1/parser/engines`：持久化解析引擎端点与云 API Key（AES-256-GCM 加密 + SSRF 校验），在解析调用时优先透传给 DocReader

## 14. 纯右路 Agent 工具目录、多模态 RAG、文档阅读与企业联网搜索

- `GET /api/v1/tools/catalog`：返回 34 个内置右路 Agent 工具的分组目录、风险级别与能力说明，供智能体配置页「工具白名单」与对话页能力抽屉消费
- `GET /api/v1/knowledge-bases/{id}/documents/{docId}`：获取单篇文档的完整解析 Markdown、自动摘要、目录 TOC、标签、切片统计与 RustFS 多模态归档图片列表（用于前端「文档在线阅读抽屉」）
- `POST /api/v1/knowledge-bases/recommend-graph-tags`：基于知识库名称与领域描述，由大模型一键推荐专属知识图谱实体标签与关系类型
- `POST /api/v1/knowledge-bases/search`（多模态增强字段）：新增 `rerank_mode`（`auto | remote | llm | local | off`）与 `use_hyde`（布尔），响应新增 `rerank_driver`、`hyde_used` 与每条命中的 `parent_resolved`、`image_url`、`chunk_type`
- `GET / PUT /api/v1/web-search/settings`、`POST /api/v1/web-search/test`：配置 5 大可插拔企业联网搜索引擎（`searxng / duckduckgo / bocha / tavily / brave`）、域名黑名单与总开关，并支持在线试搜验证


## 15. OpenAI 兼容企业 API 网关与作用域密钥（`v0.1.19`）

- `GET /v1/models`：返回当前作用域密钥可见的企业模型与智能体列表（OpenAI 标准格式，需 `Authorization: Bearer cd_sk_...`）
- `POST /v1/chat/completions`：完全兼容 OpenAI Chat Completions 协议（支持 `stream: false` 含 `corpdock_meta` 扩展元信息，以及 `stream: true` 逐字 SSE 含 `stream_options.include_usage` 与 `[DONE]`），自动继承密钥所属员工的部门 RBAC、离职秒停与企业积分核算
- `GET/POST /api/v1/api-keys`、`DELETE /api/v1/api-keys/{id}`（`super_admin`）：签发 192-bit `cd_sk_...` 密钥（仅明文展示一次，数据库仅存 SHA-256 哈希）、配置 RPM 限流与绑定智能体/模型、一键即时吊销（吊销后立即返回 `401 api_key_revoked`）

## 16. 知识库原件重解析、批量治理与安全上传（`v0.1.29`）

- `POST /api/v1/knowledge-bases/{id}/documents/{docId}/reparse`：从对象存储（RustFS / S3 / OSS）读取文档原始二进制文件，按知识库当前最新解析引擎与 VLM/ASR 策略原地重新解析与切片索引
- `POST /api/v1/knowledge-bases/{id}/documents/batch-tags`：单次最多 200 篇文档批量追加（`append`）或覆写（`replace`）标签（自动去 `#` 与去重）
- `POST /api/v1/knowledge-bases/{id}/documents/batch-delete`（`dept_admin`+）：批量删除文档、级联清理切片并自动回收对象存储原始文件（返回 `object_gc_count`）
- `POST /api/v1/knowledge-bases/{id}/upload` 与 `POST /api/v1/sessions/{id}/upload`：强制执行可执行后缀与 PE / ELF / Mach-O 魔数头拦截，拒绝伪装二进制文件上传

## 17. 智能体版本回滚、只读分享快照、只读 SQL 数据源与回归评测（`v0.1.14`–`v0.1.30`）

- `POST /api/v1/agents/{id}/versions/{vid}/rollback`（`dept_admin`+）：一键恢复历史版本快照（提示词、模型、技能、连接器、知识库）并自动切换 100% 流量路由
- `POST /api/v1/sessions/{id}/shares`、`GET /api/v1/sessions/{id}/shares`、`DELETE /api/v1/shares/{token}`、`GET /api/v1/public/shares/{token}`：生成限时、可撤销、已剥离思维链与工具敏感入参的脱敏只读会话分享页（`/share/{token}`，吊销后返回 `410 Gone`）
- `GET/POST/PUT/DELETE /api/v1/datasources`、`POST /api/v1/datasources/{id}/test`、`GET /api/v1/datasources/{id}/schema`：管理企业只读 PostgreSQL / MySQL / SQLite 数据源，供内置 `database_query` 工具安全只读查数
- `GET/POST/DELETE /api/v1/evals/suites`、`POST /api/v1/evals/suites/{id}/run`（支持 `model_provider_id` 多模型 A/B 覆盖）、`GET /api/v1/evals/suites/{id}/runs`：执行企业合规/防注入/RBAC 回归评测，记录每用例 Token 与积分消耗

## 18. 三端 IM 主动推送、幂等防重与高危审批收件箱（`v0.1.18`–`v0.1.31`）

- `POST /api/v1/channels/{platform}/webhook?async=1`：支持 2ms 生产异步应答、5 分钟 TTL 按 `(platform, message_id)` 幂等去重、`±5 min` 防重放时间戳与 HMAC/SHA256/SHA1 验签、按 `(platform, chat_id, user_id)` 保持多轮上下文（支持 `/new` / `新对话` 重置）
- `POST /api/v1/channels/{platform}/send-test`（`dept_admin`+）：测试飞书交互卡片 / 钉钉加签机器人 / 企微群机器人主动推送
- `GET /api/v1/approvals?status=pending`、`POST /api/v1/approvals/{id}/resolve`：统一审批收件箱（支持飞书/钉钉/企微卡片双向联动实时通知）

## 19. 生产认证密码、系统诊断与 Prometheus 指标（`v0.1.27`–`v0.1.32`）

- `POST /api/v1/auth/password`：自助修改或超管重置用户 PBKDF2-HMAC-SHA256 密码（120,000 次迭代 + 16 字节随机盐）
- `POST /api/v1/billing/reset-monthly-budgets`（`super_admin`）：月初一键清零全员月度已用积分
- `GET /api/v1/system/diagnostics`（`dept_admin`+）：返回数据库体积、118 索引状态、对象存储连通性与 6 项 **生产就绪度体检评分（`readiness_checks`）**
- `GET /metrics` 与 `GET /api/v1/system/metrics`（`dept_admin`+）：标准 Prometheus 0.0.4 文本监控指标端点（含 `corpdock_llm_retries_total` 上游重试计数、`corpdock_entities_total` 与钱包余额）

## 20. 纵深安全、开发体验与运维增强（`v0.1.38`–`v0.1.57`）

- `GET /api/v1/artifacts/{id}/preview` & `DELETE /api/v1/artifacts/{id}`：支持纯 Go 原生 `.xlsx` 多 Sheet 表格在线预览；删除产物或会话自动级联回收 RustFS/S3 对象；产物下载与预览严格校验会话所有权（防跨用户 IDOR）
- `POST /api/v1/connectors/probe`（`dept_admin`+）：保存前实时探测 MCP 端点连通性、延迟与 `tools/list` 发现（强制 SSRF 阻断云元数据与平台内部容器）
- `POST /api/v1/models/probe`（`super_admin`）：保存前实时探测 Chat / Embedding / Rerank / VLM / Audio 模型延迟（支持本地 Ollama 免 Key 探测与 1x 上游 5xx 短退避重试）
- `GET /api/v1/datasources/{id}/schema` & `POST /api/v1/datasources/{id}/query`（`dept_admin`+）：在线只读 SQL 试查工作台（只读事务 + AST/关键字校验 + 表白名单 + 审计留痕）
- `POST /api/v1/users/import-csv`、`DELETE /api/v1/departments/{id}`、`DELETE /api/v1/users/{id}`（`super_admin`）：支持中英文表头 HR 花名册批量导入（自动建部门 + 幂等更新 + 三端 IM 账号绑定）
- `PUT /api/v1/evals/suites/{id}`（`dept_admin`+）：在线增删改评测用例、JSON 导入导出，并与 Traces 瀑布图「沉淀为评测用例」闭环联动
- `POST /api/v1/security/self-test`（`super_admin`）：安全中心实时 DLP 脱敏（手机号/身份证/OpenAI/企坞/阿里云 `LTAI`/腾讯云 `AKID`/PEM 私钥）与双层 SSRF 拦截演练端点
- `GET /api/v1/storage/download` & `GET /api/v1/storage/objects`：对象列表与私有对象下载严格锁定 `super_admin`，仅对无路径穿越的 `kb-images/`、`chat-images/` 附 `?inline=1` 放行内联图片访问
- OpenAI 兼容网关标准限流头：`/v1/models` 与 `/v1/chat/completions` 统一返回 `X-RateLimit-Limit-Requests`、`X-RateLimit-Remaining-Requests`、`X-RateLimit-Reset-Requests` 与 `429 Retry-After` (`rate_limit_error`)

## 21. 生产安全闭环、部门治理隔离与性能缓存（`v0.1.58`–`v0.1.85`）

- **全链路 Stored-XSS 中和**：`GET /api/v1/storage/download` 与 `GET /api/v1/artifacts/{id}/download` 统一附加 `X-Content-Type-Options: nosniff` + `Content-Security-Policy: default-src 'none'; sandbox`；遇到可执行 Web 类型（`.svg` / `.html` / `.htm` / `.xhtml` / `.js` / `.xml`）强制降级为 `application/octet-stream` + `Content-Disposition: attachment`（即使携带 `?inline=1`）
- **OWASP CSV 公式注入防护（全 4 处导出接口）**：`GET /api/v1/audit/export`、`GET /api/v1/billing/export`、`GET /api/v1/skills/export`、`GET /api/v1/knowledge-bases/{id}/faq/export` 统一转义以 `=`/`+`/`-`/`@`/`\t`/`\r` 开头的危险单元格（保留合法财务负数如 `-0.1560`），并附带 UTF-8 BOM 与 `nosniff`
- **部门主管跨部门硬隔离**：`dept_admin` 调用 `GET /api/v1/audit/logs`、`/audit/export`、`GET /api/v1/billing/summary`、`/billing/export` 严格锁定本部门数据；新建/编辑 Agent、KB、MCP Connector 或发布范围时通过 `resolveManagedDeptScope` 禁止跨部门授权或越权广播至 `dept-root` / `publish_scope: "all"`
- **对话与嵌入渠道防劫持**：`POST /api/v1/chat/stream` 强制校验 `canAccessSession` / `canAccessAgent` / `canAccessKB`；普通 `member` 无法通过 `PATCH /api/v1/sessions/{id}` 或 `/chat/stream` 私自切入 `full_access` 免审批模式；公开 `POST /api/v1/embed/{id}/chat` 锁定渠道专属 `sess-emb-<id>-` 会话前缀并限制单次输入 8,000 字；`POST /api/v1/memories/import` 限制单次 128 KiB / 200 条
- **对象存储与沙箱资源边界**：存储配置保存/探测/迁移拦截云元数据 SSRF（`169.254.169.254` / `100.100.100.200` / `metadata.google.internal`）、平台内网容器与越界 `local_root`（如 `/etc`），上传/删除校验 `SanitizeObjectKey` 且单对象上限 128 MiB；KB ZIP 导入防跨平台反斜杠 Zip-Slip 并设 32 MiB 解压上限；Docker 沙箱单流输出 2 MiB 截断防 OOM + 50 MiB 上传上限
- **查询向量 Singleflight 缓存与 236 项自动化烟测**：`drivers/embedding_cache.go` 提供 512 条 15m TTL LRU + Singleflight 合并；`make smoke` 一键覆盖 236 项活体权限、SSRF、CSV、防篡改举证包、跨部门隔离、HITL 审批与企业治理验收

## 22. 中小企业专属企业治理、合规举证与效率飞轮（`v0.1.91`–`v0.1.150`）

- **经营驾驶舱与管理群推送**：
  - `GET /api/v1/enterprise/executive-summary`（`dept_admin`+）：单 CTE 聚合 + 10s 部门隔离微缓存，返回 API 实耗 vs 商业席位省钱 ROI、近 30 天团队采用率、满意度、越权拦截数、部门活跃度与 14 天使用曲线
  - `POST /api/v1/enterprise/executive-report/push`（`dept_admin`+）：一键生成 Markdown 经营简报（`dry_run: true`）或推送至飞书/钉钉/企业微信管理群
- **组织全生命周期与零密钥容灾**：
  - `POST /api/v1/users/onboard`（`super_admin`）：新员工一键入职包（事务建号 + 12 位随机强密码 + 部门/额度 + 三端 IM 绑定 + 自动生成《入职欢迎包》Markdown，推送群欢迎卡片时严格剥离密码）
  - `GET /api/v1/users/{id}/offboard-preview` & `POST /api/v1/users/{id}/offboard`（`super_admin`）：离职原子秒停与 AI 资产交接（含防自我锁死守卫，自动停权账号、吊销 API 密钥与分享链接、移交历史会话与沙箱产物给指定同事）
  - `GET /api/v1/enterprise/backup/export`、`POST /api/v1/enterprise/backup/validate`、`POST /api/v1/enterprise/backup/import`（`super_admin`）：导出严格不含密码与密钥的企坞配置备份 JSON，支持上传干跑差异预览、零密钥安全检查与事务级幂等合并导入（`ON CONFLICT DO NOTHING`）
- **AI 安全合规自检、防篡改举证包与企业外链管控**：
  - `GET /api/v1/security/compliance-report`（`dept_admin`+）：7 维量化合规打分（0–100 / A+～C）+ 近 30 天审计与拦截汇总 + Markdown/A4 可打印 PDF 合规证明
  - `GET /api/v1/security/compliance-pack`（`super_admin`）：一键流式打包 6 文件企业合规举证 ZIP（7 维合规报告 + 30 天审计 CSV + 计费台账 CSV + 外链台账 CSV + 零密钥配置备份 JSON + 防篡改 `SHA256SUMS.txt`）
  - `GET /api/v1/shares` & `POST /api/v1/shares/revoke-all`：按三级角色隔离审计企业对外分享只读外链，超管支持紧急一键作废全公司全部生效外链
  - `PUT /api/v1/security/settings`（`custom_dlp_terms`）：配置企业专属机密词库，外发大模型前自动执行敏感词脱敏
- **省钱不断工、部门批量调额与员工自助工作简报**：
  - `POST /api/v1/billing/departments/{id}/budget`（`super_admin`）：按部门一键统一调整该部门全体在职员工月度 AI 额度
  - `GET / PUT /api/v1/billing/policy`（`super_admin` 写）：配置个人月度额度达 70%/80%/90% 预警线时自动平滑切换至指定经济模型，保障工作不中断
  - `GET /api/v1/me/summary`（全员本人隔离）：返回个人月度额度进度、近 30 天提问量、历史会话/记忆/生效外链计数与三端 IM 绑定状态
- **知识资产飞轮与多模型擂台**：
  - `GET /api/v1/knowledge-bases/{id}/documents/export-csv`：导出含制度责任人、复核到期状态与切片统计的 UTF-8 BOM 台账 CSV（已中和公式注入）
  - `GET /api/v1/knowledge-bases/gaps`（`dept_admin`+）：知识盲区雷达（自动聚合同事点踩、报错与未命中问题，支持 1 键沉淀为 FAQ）
  - `GET /api/v1/knowledge-bases/{id}/health` & `GET /api/v1/knowledge-bases/{id}/images`：知识库健康体检（重复版本与空洞检测）与多模态归档图集
  - `PUT /api/v1/knowledge-bases/{id}/documents/{docId}/content`、`PUT .../governance`、`POST .../auto-tag`、`POST /api/v1/knowledge-bases/{id}/documents/move`：制度文档在线编辑重索引、制度责任人与到期复核提醒、零成本智能打标摘要、零重嵌入跨库事务移动/复制
  - `POST /api/v1/artifacts/{id}/archive-to-kb` & `POST /api/v1/artifacts/batch-zip`：双重 RBAC 校验一键归档沙箱文件入知识库，以及多选批量安全打包下载 ZIP（64 MB 上限 + 逐文件会话权鉴）
  - `POST /api/v1/models/compare`（`super_admin`）：多模型同题并发横向对比（可选实时注入知识库 RAG 与 DLP 脱敏，自动标出最快 ⚡ 与最省 💰 模型）
- **三端 IM、部门开箱包与全员协作**：
  - `GET /api/v1/portal/starter-packs` & `POST /api/v1/portal/starter-packs/{id}/install`（`dept_admin`+）：4 套中小企业部门开箱包（人事行政 / 财务报销 / 销售拓客 / 研发效能）幂等一键安装
  - `POST /api/v1/agents/{id}/dispatch`（`dept_admin`+）：一键向飞书/钉钉/企业微信群广播新上线助手通知卡片
  - `POST /api/v1/channels/health-check`（`dept_admin`+）：一次性巡检飞书、钉钉、企业微信配置就绪度、密文密钥与已绑定员工数
  - `GET /api/v1/notifications` & `GET / PUT /api/v1/workspace/announcement`：统一 7 信号优先级待办铃铛（审批/额度/密钥到期/制度复核/失败定时任务/单点对话模型容灾）与全员工作台公告横幅

## 23. 企业级治理深化、零信任与全栈遥测（`v0.1.151`–`v0.1.200`）

- **零信任鉴权、合规雷达与审厂导出**：
  - `POST /api/v1/users/{id}/revoke-sessions`（`super_admin`）：递增 `token_version` 瞬时吊销指定员工全端已签发 JWT
  - `GET /api/v1/audit/anomalies` & `GET /api/v1/audit/retention-summary`（`dept_admin`+）：近 7 天异常行为雷达、审计日志留存跨度与完整性核验摘要
  - `GET /api/v1/approvals/policy` / `PUT /api/v1/approvals/policy` / `POST /api/v1/approvals/batch-decide` / `GET /api/v1/approvals/export?format=csv|json`：高危操作审批策略矩阵、批量同意/拒绝与带 SLA 逾期统计的服务端合规导出
  - `GET /api/v1/knowledge-bases/permission-matrix?format=json|csv`（`dept_admin`+）：全公司知识库 × 部门 RBAC 只读/读写权限审计矩阵及 CSV 导出
- **零 Grafana 运行态遥测、6 维生产就绪度与车队巡检**：
  - `GET /api/v1/system/telemetry` & `GET /api/v1/system/config-snapshot`（`super_admin`）：实时 Go 运行态/PG17 连接池遥测与递归脱敏的零密钥企业工作区配置快照
  - `GET /api/v1/enterprise/readiness-brief`（`dept_admin`+）：6 维企业生产就绪度打分（安全/模型容灾/知识库/审批/审计/备份），同步接入 `make doctor`
  - `GET /api/v1/models/health-summary`：模型池对话主备容灾状态（自动排除音频/ASR 模型）与近 7 天可靠性汇总
  - `POST /api/v1/connectors/health-sweep`（`dept_admin`+）：有界并发（concurrency=4 + SSRF 防护 + 4s 超时）全量 MCP 连接器连通巡检
  - `POST /api/v1/skills/rescan-all`（`super_admin`）：企业技能库全量 10 规则静态安全复扫
  - `GET /api/v1/automations/health`：定时任务调度器健康统计与下次触发预览
- **知识治理、Wiki 质检与三端原生连接**：
  - `GET /api/v1/knowledge-bases/{id}/documents/{docId}/revisions` & `POST .../rollback`：制度文档历史版本快照、LCS 差异对比与一键回滚
  - `POST /api/v1/knowledge-bases/{id}/documents/{docId}/refresh-url`：URL 导入文档一键拉取更新重索引
  - `GET /api/v1/knowledge-bases/review-radar` & `GET /api/v1/knowledge-bases/analytics`：跨库制度到期复核雷达与近 30 天知识引用分析
  - `GET /api/v1/wikis/{id}/lint?format=json|csv`：Wiki 空间断链/孤岛质量巡检及 UTF-8 BOM CSV 导出（已中和公式注入）
  - `GET/PUT /api/v1/channels/longconn` & `POST /api/v1/channels/broadcast`：飞书 WebSocket / 钉钉 Stream 原生长连接状态管控与三端办公群统一广播
- **全员自助与智能体深度监控**：
  - `GET /api/v1/me/usage-summary` & `POST /api/v1/me/quota-request`：个人月度额度进度条与自助申请加额（审批同意后自动叠加 PG17 额度）
  - `GET /api/v1/agents/{id}/metrics?range=24h|7d|30d`：单智能体 4 维趋势（流量/成本/延迟/质量）与人民币估算
  - `GET/POST/DELETE /api/v1/prompt-presets`、`POST /api/v1/sessions/{id}/archive-to-kb`、`POST /api/v1/sessions/batch-delete`、`POST /api/v1/artifacts/batch-delete`、`GET/DELETE /api/v1/sandbox/files`、`POST /api/v1/users/batch-transfer`、`GET/PUT /api/v1/workspace/branding`、`GET /api/v1/search/global`（7 维全资产检索）

## 24. 智能体运行引擎、通用人工确认 (HITL)、循环控制与三层上下文引擎（`v0.1.205`）

- **上下文透明检视、压缩、无损撤销与固定规则（均校验会话归属 RBAC）**：
  - `GET /api/v1/sessions/{id}/context-stats?agent_id=...&model_provider_id=...`：返回实时上下文窗口构成（系统提示词 / 技能 / 压缩摘要 / 对话历史 / 工具结果估算 Token 与占比）、已压缩次数与节省 Token、会话级 KV 缓存命中率（`kv_cache_hit_pct` / `kv_cache_hit_tokens`）、固定规则（`pinned_instructions`）、已信任工具列表（`trusted_tools`）与当前生效运行守卫
  - `POST /api/v1/sessions/{id}/compact`：手动触发结构化 4 段式上下文压缩（请求体可选 `focus` 保留重点），保留最近 `keep_recent_turns` 轮原文并将摘要持久化至 PostgreSQL
  - `POST /api/v1/sessions/{id}/uncompact`：无损撤销最近一次上下文压缩，把较早对话原文重新恢复到模型活动窗口（幂等安全）
  - `PUT /api/v1/sessions/{id}/pinned-instructions`：保存或清空（`""`）本会话专属固定工作规则（上限 2,000 字符），每轮自动注入系统提示词且触发上下文压缩永不丢失
  - `GET /api/v1/sessions/{id}/debug-bundle`：导出严格零密钥的会话运行诊断包 JSON（含上下文构成、工具调用耗时轨迹、循环守卫介入次数、子专家委派统计、压缩检查点与人工确认记录）
- **通用人工确认门控 (Universal HITL) 与原子 CAS 执行**：
  - `POST /api/v1/sessions/{id}/confirm-action`：会话归属员工在对话内确认/拒绝 `builtin_tool` 与 `skill` 类确认卡片（支持 `approved`、`trust_session` 本会话免确认、`edited_args` 批准前在线修改工具 JSON 参数、`guidance` 拒绝并附调整建议）；高危外部 `mcp` 写入与提额审批仍强制由部门主管/超管经 `/api/v1/approvals/{id}/decision` 审批；底层采用 PostgreSQL 原子 CAS 状态机防止并发双击重复执行
  - `DELETE /api/v1/sessions/{id}/trusted-tools`：一键清空当前会话已授予的「本会话免确认」工具与技能白名单
  - `POST /api/v1/skills` & `PUT /api/v1/skills/{id}`：新增 `require_approval`（布尔）与 `approval_prompt`（自定义确认提示）字段；开启后无论是否静态绑定在助手上，调用或 `@` 提及该技能前均强制暂停确认
- **智能体运行策略配置、运行态健康度、KV 缓存与三端指令**：
  - `POST /api/v1/agents` / `PUT /api/v1/agents/{id}` / `POST /api/v1/agents/{id}/clone`：全面支持并保留 `max_iterations`（2–30）、`approval_policy`（`auto_safe|confirm_writes|auto_all`）、`require_approval_tools`、`compaction_threshold_pct`（50–95）、`keep_recent_turns`（2–12）、`tool_output_max_chars`、`tool_timeout_sec`、`enable_loop_guard`、`temperature`、`max_output_tokens`
  - `GET /api/v1/agents/{id}/metrics?range=24h|7d|30d`：新增 `runtime_health`（平均步数、人工确认次数、上下文压缩次数、子专家委派次数）
  - `GET /api/v1/traces` & `GET /api/v1/traces/{id}`：聚合返回 `has_approval`、`has_subagent`、`has_compaction` 与 `cached_tokens`，瀑布图原生呈现 `APPROVAL`、`SUBAGENT` 与 `COMPACTION` Span
  - `GET /api/v1/billing/summary` & `GET /api/v1/enterprise/executive-summary`：汇总展示企业累计 KV 缓存命中 Token 与命中率（`cached_tokens` / `cache_hit_pct`）
  - `POST /v1/chat/completions`（OpenAI 兼容网关）：流式与非流式响应均返回 `usage.prompt_tokens_details.cached_tokens`，遇人工确认门控时优雅返回提示文本与 `corpdock_meta.pending_approval_id`
  - 飞书 / 钉钉 / 企业微信三端 IM 桥原生支持 `/compact [重点]`、`/uncompact`、`/pin <规则>`、`/pin clear` 快捷指令，并统一通过原子 CAS 处理三端审批卡片回调
