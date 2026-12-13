# CorpDock（企坞）企业级全功能能力矩阵（v0.1.200）

> 面向 **100 人以下中小企业与成长型团队** 的全栈自托管企业 AI 工作台能力总览：单机 6 容器全 `(healthy)`（常驻总内存 `707–855 MiB`）、80 并发 4,000 混合请求 `2,740–3,364 req/s` 零误差零泄漏、**215 项**零残留 E2E 冒烟、**86 项**前端原生单测、**123 项**三角色 RBAC 断言、**10 大 Go 接口全链路可插拔**。

| 模块分组 | 企业级核心能力清单 | CorpDock v0.1.200 落地实现 | 状态 |
| --- | --- | --- | --- |
| **员工门户 · 应用广场** | 已发布数字员工广场、按部门视角过滤、个人星标置顶、4 套部门开箱包、个人月度额度自助申请与进度条 | `EmployeePortalPage.tsx` + `/api/v1/portal/overview` + `/api/v1/me/usage-summary` + `/api/v1/me/quota-request` | ✅ 已落地 |
| **智能体构建 · Agents** | 双栏配置与实时试调、Manifest v2.0 多版本灰度流量可视化、LCS 行级 Diff 与一键回滚、4 维时间窗监控大盘（流量/成本/延迟/质量 + CSV）、A2A Card、Prompt 护栏预设、零密钥蓝图导入导出 | `AgentsWorkbench.tsx` + `GET /api/v1/agents/{id}/metrics?range=` + `agentBlueprint.ts` + `textDiff.ts` | ✅ 已落地 |
| **智能体构建 · 技能 2.0** | 多文件 `SKILL.md` 技能包、ZIP 导入导出（防 Zip-Slip）、10 规则静态安全扫描与全量安全复扫、二级分类、限定/屏蔽策略、中小企业一键场景模板与技能手册导出 | 6-Tab `SkillsPage.tsx` + `POST /api/v1/skills/rescan-all` + `skillTemplates.ts` + `/workspace/skills/` 沙箱挂载 | ✅ 已落地 |
| **智能体构建 · 连接器与审批** | 三步向导接入 Streamable HTTP MCP、并发全量连接器健康巡检、高危写入 HITL 审批策略矩阵、批量审批、SLA 逾期升级横幅与服务端审计导出（CSV/JSON） | `ConnectorsPage.tsx` + `POST /api/v1/connectors/health-sweep` + `ApprovalsInboxDrawer.tsx` + `GET /api/v1/approvals/export` | ✅ 已落地 |
| **智能体构建 · 凭证与指令/记忆** | AES-256-GCM 凭据保险库 + 90 天轮换雷达、`/` 企业斜杠指令 JSON 套件导入、跨会话长期记忆搜索与分组 Markdown 导出、部门共享提示词模板库 | `credentials` 保险库 + `CommandsMemoryPage.tsx` + `commandPack.ts` + `prompt_presets` | ✅ 已落地 |
| **智能体运行 · 三端 IM 与网页嵌入** | 飞书 WebSocket & 钉钉 Stream 免公网 IP 原生长连接管理器、飞书/钉钉/企微三端 Webhook 验签防重、三端群统一广播台、离职秒停与网站嵌入挂件（`/embed/{id}`） | `EnterprisePage.tsx` + `im_longconn.go` + `im_manager.go` + `POST /api/v1/channels/broadcast` + `EmbedWidgetView.tsx` | ✅ 已落地 |
| **智能体运行 · OpenAI 兼容网关** | 标准 `/v1/models` & `/v1/chat/completions`（SSE 含用量尾包）+ 作用域 `cd_sk_` 密钥（SHA-256 存库、RPM 限流、14 天到期预警、继承部门隔离） | `openai_gateway_handlers.go` + `ApiGatewayPanel.tsx` + 通知中心到期预警联动 | ✅ 已落地 |
| **智能体运行 · 自动化与追踪** | 5 段 Cron 语义与下次执行预览、调度器健康遥测、任务一键克隆与运行 CSV、HMAC-SHA256 Webhook、`Trace` Span 瀑布图（一键固化 FAQ）、OTLP/Langfuse、Prometheus `/metrics` | `AutomationsPage.tsx` + `GET /api/v1/automations/health` + `TracesPage.tsx` + `metrics_handlers.go` | ✅ 已落地 |
| **旗舰对话与分屏工作台** | 33 工具只读真并发、分屏产物画布（Split-Screen Canvas）、原地编辑重发与换模型重生成、会话内多词检索、实时 Token/人民币消耗条、一键归档会话入知识库、脱敏只读分享与移动端响应式适配 | `ChatWorkbench.tsx` + `AgentChatPanel.tsx` + `sessionEventFilter.ts` + `ShareSnapshotView.tsx` | ✅ 已落地 |
| **模型中心与质量评测** | `对话 / Embedding / ReRank / 视觉 / 语音` 五类模型池、主备容灾与 7 日可靠性雷达、5～100 人团队成本估算器、多模型同题擂台、双次回归评测差异对比 | `ModelsPage.tsx` + `GET /api/v1/models/health-summary` + `teamCostEstimator.ts` + `EvalWorkbench.tsx` | ✅ 已落地 |
| **多模态 RAG & Living Wiki** | 8 引擎解析矩阵、原件重解析、URL 文档一键刷新、制度历史版本 Diff 回滚、到期复核雷达、30 天引用统计、**KB × 部门 RBAC 权限矩阵 CSV**、父子分块、3 模 Rerank + 2-Hop 图谱、双源 Living Wiki 与质量巡检 CSV | `KnowledgePage.tsx` + `GET /api/v1/knowledge-bases/permission-matrix` + `WikiPage.tsx` + `rag_v2_pipeline.go` | ✅ 已落地 |
| **企业治理 · 安全、计费与遥测运维** | 零信任 JWT `token_version` 全端吊销、123 项 RBAC 路由守卫、7 维合规报告 & 防篡改举证 ZIP、7 天安全异常雷达、审计保留期核验、SMB DLP 预设包、经营驾驶舱 ROI、月度预算降级与预测简报、零 Grafana 遥测 + 零密钥配置快照、6 维生产就绪度体检 & SHA-256 一键灾备 | `rbac_guard.go` + `SystemTelemetryPanel.tsx` + `readiness_brief_handlers.go` + `billingForecast.ts` + `scripts/backup.sh` | ✅ 已落地 |
