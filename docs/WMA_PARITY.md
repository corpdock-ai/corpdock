# WorkBuddy Enterprise + WeKnora v0.9 vs CorpDock v0.1.81 全量功能对齐核对矩阵

> 基于 WorkBuddy Enterprise 官方全部非 OpenAPI 章节（36 份文档）与 WeKnora v0.9.x 核心特性逐项核对，同时坚守 CorpDock「**100 人以下中小企业 · 单机 6 容器全 `(healthy)` ~620 MiB 内存 · 80 并发含混合 RAG 1,728 req/s · 427/427 全站无障碍 · 10 大接口全链路可插拔**」定位。

| 模块分组 | 对标功能点（WorkBuddy Enterprise / WeKnora） | CorpDock v0.1.81 落地实现 | 对齐状态 |
| --- | --- | --- | --- |
| **员工门户 · 应用广场** | 企业已发布数字员工广场、按部门视角过滤、精选技能推荐、零智能体一键通用对话 | `EmployeePortalPage.tsx` + `/api/v1/portal/overview` + 33 工具通用工作台直达 | ✅ 超越对齐 |
| **智能体构建 · Agents** | Agents 列表、双栏配置与实时测试、Manifest v2.0 多版本灰度路由、LCS 行级 Diff 与一键回滚切流、A2A/渠道接入、Recharts 监控大盘 | `AgentsWorkbench.tsx` + `POST .../rollback` + `textDiff.ts` + `agent-card.json` | ✅ 超越对齐 |
| **智能体构建 · 技能 2.0** | 多文件技能包、ZIP 导入导出、10 规则静态扫描与特批、二级分类、精选技能、限定/屏蔽策略、调用统计 + 4 套中小企业一键场景模板库 | 6-Tab `SkillsPage.tsx` + `skillTemplates.ts` + Zip-Slip 防护 + `/workspace/skills/` 沙箱挂载 | ✅ 超越对齐 |
| **智能体构建 · 连接器 2.0** | 三步向导接入 MCP、凭据保险库、工具发现试调、高危写入 HITL 审批收件箱与三端双向卡片推送 | `ConnectorsPage.tsx` + `ApprovalsInboxDrawer.tsx` + Streamable HTTP MCP + `im_outbound.go` | ✅ 超越对齐 |
| **智能体构建 · 凭证与指令/记忆** | AES-256-GCM 凭据保险库、`/` 企业斜杠指令、跨会话长期记忆导入导出 | `credentials` 保险库 + `CommandsMemoryPage.tsx` + `memory_search` / `memory_save` | ✅ 已对齐 |
| **智能体运行 · 三端 IM 与网页嵌入** | 飞书/钉钉/企微三端融合 + 5 分钟 TTL 幂等去重 + `±5m` 防重放验签 + 多轮上下文（`/new`）+ `?async=1` 2ms 极速应答 + 网页嵌入（`/embed/{id}`） | `EnterprisePage.tsx` + `im_manager.go` + `im_bridge.go` + `EmbedWidgetView.tsx` | ✅ 超越对齐 |
| **智能体运行 · OpenAI 兼容网关** | 对接 Dify / Cursor / n8n / 内部系统的标准 `/v1/models` & `/v1/chat/completions`（SSE）+ 作用域 `cd_sk_` 密钥 | `openai_gateway_handlers.go` + `ApiGatewayPanel.tsx`（SHA-256 存库 + RPM 限流 + 继承部门隔离） | ✅ 超越对齐 |
| **智能体运行 · 自动化与追踪** | 可视化定时策略 + 5 段 Cron 语义与未来 5 次预览、HMAC-SHA256 签名 Webhook、`Trace` 瀑布图（渠道/状态筛选 + 诊断包导出）、OTLP/Langfuse、Prometheus `/metrics` | `AutomationsPage.tsx` + `cronPreview.ts` + `TracesPage.tsx` + `metrics_handlers.go` | ✅ 超越对齐 |
| **旗舰对话与移动响应式工作台** | 33 工具只读真并发（`⚡ 并发 ×N`）、上下文窗口监控、脱敏只读分享页（`/share/{token}`）、`Cmd+V` 贴图识图、运行中实时纠偏、手机/平板抽屉适配 | `ChatWorkbench.tsx` + `AgentChatPanel.tsx` + `ShareSnapshotView.tsx` + 移动端适配 | ✅ 超越对齐 |
| **智能体管理 · 五类模型中心与评测** | `对话 / Embedding / ReRank / 视觉 / 语音` 五类模型中心 + 回归评测台（多模型 A/B 对比、逐用例 Token/积分与 CSV 导出） | `ModelsPage.tsx` + `EvalWorkbench.tsx` + `eval_handlers.go` | ✅ 超越对齐 |
| **智能体管理 · 多模态 RAG & Living Wiki** | 8 引擎 DocReader 矩阵、全区拖拽批量上传、从 RustFS 原件一键重解析（`/reparse`）、批量打标/删除（S3 自动回收）、父子分块、3 模复合 Rerank + HyDE、2-Hop 图谱、双源 Living Wiki（SVG 双链图谱 + LCS 版本 Diff） | `KnowledgePage.tsx` + `WikiPage.tsx` + `WikiBacklinkGraph.tsx` + `rag_v2_pipeline.go` | ✅ 超越对齐 |
| **企业治理 · 安全、计费与灾备运维** | 声明式路由 RBAC 防火墙 + IDOR 防护、PBKDF2 密码 + 防暴力限流、PE/ELF/Mach-O 上传拦截、部门核算与 14 日趋势图、一键 SHA-256 灾备与 `--dry-run` 预检、6 项生产就绪度体检 | `rbac_guard.go` + `crypto/password.go` + `upload_guard.go` + `BillingPage.tsx` + `scripts/backup.sh` | ✅ 超越对齐 |
