# WorkBuddy Enterprise + WeKnora v0.9 vs CorpDock v0.1.1 全量功能对齐核对矩阵

> 基于 WorkBuddy Enterprise 官方全部非 OpenAPI 章节（36 份文档）与 WeKnora v0.9.1 核心特性逐项核对，同时坚守 CorpDock「**100 人以下中小企业 · 单机 6 容器 ~396 MiB 内存 · 全链路可插拔**」定位。

| 模块分组 | 对标功能点（WorkBuddy Enterprise / WeKnora） | CorpDock v0.1.1 落地实现 | 对齐状态 |
| --- | --- | --- | --- |
| **员工门户 · 应用广场** | 企业已发布数字员工广场、按部门视角过滤、精选技能推荐、快捷指令直达 | `EmployeePortalPage.tsx` + `/api/v1/portal/overview` 一键带 Agent/Skill/KB 直达对话 | ✅ 已对齐 |
| **智能体构建 · Agents** | Agents 列表、双栏配置与实时测试、Manifest v2.0 多版本流量路由与 Diff、渠道与 VPC/A2A 接入、Recharts 监控大盘 | `AgentsWorkbench.tsx` + `agent_versions` + `agent-card.json` + 真实指标聚合 | ✅ 已对齐 |
| **智能体构建 · 技能 2.0** | 多文件技能包（`SKILL.md`/`manifest.yaml`/`scripts/`/`references/`）、ZIP 导入导出、高危扫描与特批、二级分类、精选技能、限定/屏蔽下发策略、调用统计与沙箱挂载 | 6-Tab `SkillsPage.tsx` + 10 规则静态扫描器（Zip-Slip 防护）+ `/workspace/skills/<slug>/` 真实挂载 + `skill_read_file` | ✅ 已对齐 |
| **智能体构建 · 连接器 2.0** | 三步向导接入 MCP、认证与凭据保险库、企业网关路由预览、工具发现与试调、高危写操作 HITL 审批队列、部门下发策略与调用统计 | 4-Tab `ConnectorsPage.tsx` + Streamable HTTP MCP 客户端 + 实时策略评估与调用统计 | ✅ 已对齐 |
| **智能体构建 · 凭证管理 2.0** | AES 加密托管 API Key / OAuth / Bearer、掩码展示、一键轮换与删除、沙箱零明文 | `credentials` AES-256-GCM 保险库 + 轮换/删除与审计留痕 | ✅ 已对齐 |
| **智能体构建 · 指令与记忆** | 企业 `/` 自定义斜杠指令模板（可绑定知识库）、跨会话员工长期记忆（增删改/采纳/从其他 AI 迁移导入/导出） | `CommandsMemoryPage.tsx` + Eino 自动注入记忆 + `memory_save` 工具 | ✅ 已对齐 |
| **智能体运行 · 渠道与网页嵌入** | 飞书/钉钉/企微三端长连接配置 + WeKnora 免登录网页嵌入渠道（`em_` 凭证轮换、服务端锁定 Agent、限流、`<iframe>` 代码与独立窗口） | `EnterprisePage.tsx` + `EmbedWidgetView.tsx` (`/embed/{id}`) | ✅ 已对齐 |
| **智能体运行 · 自动化与 Webhook** | 可视化定时策略、立即试跑、完整 `automation_runs` 运行流水、WorkBuddy 标准 HMAC-SHA256 签名 Webhook（含 SSRF 拦截） | `AutomationsPage.tsx` + `gov/scheduler.go` + `gov/webhook.go` | ✅ 已对齐 |
| **智能体运行 · 对话与追踪** | `Trace`/`Session` 追踪瀑布图、OTLP/Langfuse 导出、👍/👎 员工反馈闭环 | `TracesPage.tsx` + Eino Callbacks + `/api/v1/traces/{id}/feedback` | ✅ 已对齐 |
| **旗舰对话工作台** | `@知识库/@文档/@技能` 提及、`/` 指令浮层、默认/完全访问权限切换、可点击 `[1][2]` 引用溯源抽屉、分叉/回滚/置顶/跨会话搜索/导出 MD、回答存入知识库 | `AgentChatPanel.tsx` + `ChatWorkbench.tsx` + `chat_v9_handlers.go` | ✅ 超越对齐 |
| **智能体管理 · 四类模型中心** | `Chat / Embedding / Rerank / VLM` 四类模型独立托管、拖拽/按钮排序、连通测试、统一可见/限定/屏蔽策略与权限查询 | `ModelsPage.tsx` + `PolicyManagerPanel.tsx` + 专用 Embedding 自动路由 | ✅ 已对齐 |
| **智能体管理 · WeKnora 精装 RAG** | `pgvector`+`pg_trgm` 中文混合、标题/自定义分隔符一键重切、RRF+MMR、专用 FAQ 工作台（相似问 + **反例问精准防误召回** + SHA-256 去重 + CSV/JSON 导出）、Web URL 安全导入、文档标签、邻域上下文扩展 (`#k±1`)、多轮指代改写、**纯 PG17 轻量知识图谱**、外接 Rerank / RAGFlow | 6-Tab `KnowledgePage.tsx` + `KBFAQWorkbench.tsx` + `KBGraphPanel.tsx`（零 Neo4j / 零 ES） | ✅ 超越对齐 |
| **智能体管理 · 产物与模块空间** | 产物多维筛选、HTML/代码语法在线预览与 Trace 溯源；6 大底层接口热插拔 | `AssetsPage.tsx` + `/api/v1/artifacts/{id}/preview` + 模块空间 | ✅ 超越对齐 |
| **企业治理 · 安全中心与计费** | 统一权限策略引擎（`屏蔽 > 限定交集 > 可见范围`）、高危技能禁装、DLP 敏感数据脱敏、企业积分池与月度额度熔断、离职三端秒停、全链路审计 | `SecurityCenterPage.tsx` + `BillingPage.tsx` + `gov/policy_engine.go` | ✅ 已对齐 |
