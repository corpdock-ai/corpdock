# WorkBuddy Enterprise (WMA) vs CorpDock 功能逐项对齐核对矩阵

> 基于 2026-12-09 实时抓取的 WorkBuddy Managed Agents 官方全部非 OpenAPI 章节与界面截图逐项核对（不含纯外部 OpenAPI 文档，聚焦控制台与企业端完整闭环）。

| 模块分组 | WorkBuddy Enterprise / WMA 功能点 | CorpDock 实现策略 | 对齐状态 |
| --- | --- | --- | --- |
| **智能体构建 · Agents** | Agents 列表（头像、名称/复制ID、模型、状态、Session数、复制/删除） | 完整复刻浅色企业表格 + 创建弹窗（名称/头像色/描述/企业可见范围） | ✅ 已对齐 |
| **Agent 详情 · Agent 配置** | 左栏版本选择 + `基础配置`(模型/提示词/欢迎语/预设问题) + `技能、连接器` + `网络与沙箱` + 右栏 `效果测试` 实时对话调试 | 双栏专业配置工作台，右侧内置实时 SSE 对话、可点击 Tool Inspector 与产物预览下载 | ✅ 已对齐 |
| **Agent 详情 · 版本管理** | 多版本并存（V1.0/V2.0）、创建版本快照、配置流量路由比例、版本对比 Diff、复制/删除 | `agent_versions` 表 + Manifest v2.0 快照 + 流量权重配置与 Diff 对比弹窗 | ✅ 已对齐 |
| **Agent 详情 · 渠道配置** | 单 Agent 维度绑定 飞书 / 钉钉 / 企业微信 / 独立 Web，支持「跟随最新 / 指定版本」路由 | 完整支持三端 IM 绑定与版本路由策略切换 | ✅ 已对齐 |
| **Agent 详情 · 接入配置** | 公网 API 开关、VPC 内网私有访问地址、A2A 开关与 Agent Card 发现文档 | `access_config` 持久化 + 真实 `GET /api/v1/agents/{id}/agent-card.json` | ✅ 已对齐 |
| **Agent 详情 · 实时监控** | 用户流量/成本/耗时/质量标签 + 5大 KPI 卡片 + 会话量/对话量趋势图 + Top10 工具调用分布 | 真实聚合 PostgreSQL `traces` & `session_events` + Recharts 浅色专业图表 | ✅ 已对齐 |
| **智能体构建 · 技能** | 技能列表（名称/分类/绑定Agent数/策略/状态）、新建 `SKILL.md`、双层黑白名单下发 | 完整支持 + 与 Agent 双向绑定展示 | ✅ 已对齐 |
| **智能体构建 · 连接器** | MCP 连接器列表、接入 MCP 服务（无认证/API Key/OAuth 2.0）、凭证绑定、高危审批清单 | 完整支持 + 高危写操作 HITL 拦截标记 | ✅ 已对齐 |
| **智能体构建 · 凭证管理** | 集中托管 API Key / OAuth 2.0 / Bearer、脱敏显示、状态（活跃/过期/停用）、密钥轮换 | AES-256-GCM 加密存库 + 一键轮换接口 + 容器永不见明文 | ✅ 已对齐 |
| **智能体运行 · 渠道接入** | 全局管理飞书长连接 / 钉钉 Stream / 企微 AIBot 通道、换绑 Agent、版本路由策略 | 三端统一通道配置中心（M2 接通实时长连接收发） | ✅ 配置层对齐 |
| **智能体运行 · 自动化任务** | Cron 定时规则、每次执行独立 Session 留痕、多端推送、立即试跑 | 完整 CRUD + 一键「立即试跑」生成真实 Session 与 Trace | ✅ 已对齐 |
| **智能体运行 · 对话记录 / 会话追踪** | `Trace (单轮对话)` 与 `Session (任务会话)` 切换、多维筛选、KPI 概览、点击下钻 **Span 瀑布图轨迹详情**（时间轴 + 树形节点 + 右侧输入输出详情） | `traces` 表 + 专业 OpenTelemetry 风格 Waterfall Trace 详情页 | ✅ 已对齐 |
| **智能体管理 · 模型管理** | BYOK 多模型部署（DeepSeek/Qwen/OpenAI/Claude/Ollama）、AES 加密、一键连通测试 | 完整 CRUD + 真实 `/test` 耗时测试 | ✅ 已对齐 |
| **智能体管理 · 产物文件** | 多维筛选（Agent / 会话 / 文件名）、在线预览（HTML/代码）、下载、一键跳转来源会话 | 集中产物档案中心 + 在线预览弹窗 + 跳来源 Trace | ✅ 已对齐 |
| **智能体管理 · 沙箱与模块空间** | Docker Runtime 实例观测/销毁 + **CorpDock 独有优势：6 大可插拔模块热切换（Eino/Docker/PG/MarkItDown↔MinerU/Embedding）** | 完整实现，超越闭源黑盒底座 | ✅ 超越对齐 |
| **企业治理 · 知识库与企业下发** | 企业部门隔离 RAG（PG `pgvector`）+ Agent 企业可见范围下发（全员/指定部门/不可见）+ 三端 IM 统一账号绑定 + 离职一键停权 + 操作审计 | 专为 100 人以下小公司打造，补齐 WorkBuddy 企业后台全部核心治理 | ✅ 已对齐 |
