<div align="center">

# CorpDock（企坞）

**面向 100 人以下中小企业的开源企业级 AI Agent 工作台**

*纯自主 Agent · 大脑在外/沙盒在内 · 原生融合飞书 / 钉钉 / 企业微信 · 独立 Web 工作台 · 全链路可插拔*

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.26+-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)

</div>

---

## 为什么做 CorpDock？

个人电脑上用个人 AI 助手（WorkBuddy 个人版、OpenClaw 等）很爽，但一进公司就面临四大死穴：

1. **公私不分、数据失控**：员工用私人助手连公司业务数据，离职即带走提示词、上下文与凭证。
2. **大厂企业版贵且生态割裂**：动辄 198～316 元/人/月（50 人团队年费超 12 万），且飞书、钉钉、企业微信各自圈地，多 IM 混用公司完全打不通。
3. **重型平台运维门槛高**：开源企业控制台往往强依赖 Kubernetes，10～100 人小公司根本玩不转。
4. **只会“聊”不会“干活”**：传统问答机器人只能给文字建议，无法在安全隔离环境里真正读写附件、跑脚本并交付可直接验收的 Excel / Word / PPT / HTML 报告。

**CorpDock（企坞）** 专为 100 人以下团队打造：单机 Docker Compose 3 分钟跑起，员工在飞书/钉钉/企微里**无感使用**（也可脱离 IM 使用独立 Web 工作台），老板在后台一站式管住**部门权限、月度 API 预算、MCP 凭据保险库、高危审批卡片与操作审计**。

---

## 核心特性

- **纯自主 Agent（拒绝繁琐拖拉拽工作流）**：基于 **CloudWeGo Eino** 的自主规划循环、长对话自动摘要压缩、多轮指代改写、跨会话长期记忆（`memory_save`）、断点持久化与人工审批中断（HITL）。
- **「大脑在外，沙盒在内」安全架构**：API Key、MCP 凭据、会话状态与权限审批留在受信任的 Go 控制面；代码执行、**离线 Semble 语义代码检索（`sandbox_code_search` / `sandbox_find_related`）**与文件交付在断网隔离的 Docker 沙箱（`/workspace/uploads` → `/workspace/outputs`，含 15 分钟闲置回收、防软链接逃逸、10 规则静态恶意技能拦截与 SSRF/DLP 脱敏防线）中完成，密钥零入箱。
- **全面对标 WorkBuddy 企业版 + WeKnora + DeepWiki（v1.3.0 · 4C16G 主流企业版）**：
  - **5 容器轻量企业底座**：单机 `corpdock-postgres` (PG17+pgvector) + **`corpdock-rustfs` (Apache-2.0 本地 S3)** + **`corpdock-docreader` (腾讯开源 WeKnora DocReader MIT 独立 gRPC 镜像)** + `corpdock-server` + `corpdock-web`，3 分钟 `docker compose up -d` 跑通。
  - **真·逐字流式 SSE 对话 + 零缓冲代理**：基于 CloudWeGo Eino `chatModel.Stream()` 实时推送 `thinking_delta` / `message_delta` 逐字打字机输出，配合流式回调无竞态 Token/积分精确核算与 Nginx `proxy_buffering off; gzip off`。
  - **全量独立官方 WeKnora DocReader（MIT 协议 · gRPC :50051）**：告别自维护 Python 解析脚本，直接拉取官方多架构独立镜像解析 PDF / Word / Excel / PPT / XMind / EPUB / 图片 OCR，抽取的图片自动归档至 RustFS / 阿里云 OSS / S3 并重写内联链接，上游更新只需一行 `docker compose pull docreader`。
  - **企业对象存储中心（RustFS 本地 S3 + 一键无痛切云）**：默认内置 2026 主流开源 Rust 对象存储 **RustFS**（Apache-2.0，S3 API `:9000` + Web 控制台 `:9001`，完美替代已归档的 MinIO 社区版），自动归档知识库原文件、沙箱交付产物、技能包与私有代码仓 ZIP；后台支持 **一键热切换与跨云全量数据迁移** 至 **阿里云 OSS / 腾讯云 COS / 火山 TOS / 华为 OBS / AWS S3 / Cloudflare R2 / MinIO / 本地盘**。
  - **WeKnora 级 LLM 深度知识图谱 + 2-Hop GraphRAG + 可插拔 HKUDS/LightRAG**：支持 15 类企业实体与同义别名大模型深度抽取、PG17 `WITH RECURSIVE` 2-Hop 多跳推理（自动融合进混合检索 RRF + 内置 `kb_graph_query` 智能体工具）、交互式力导向 SVG 可视化图谱画布与手动增删改；同时内置真实 **HKUDS/LightRAG REST 适配器** 与 `docker-compose.lightrag.yml` 一键挂载。
  - **双源企业 Living Wiki 中心（知识库活文档 + 私有代码仓 Semble DeepWiki）**：
    - **知识库 → Living Wiki**（对标腾讯 WeKnora Wiki）：多阶段自动规划目录树与合成页面，内置 **Mermaid.js 实时架构/流程图渲染**、`[[双向链接]]` 与反向链接面板、`[1][2]` 原文溯源、**Wiki Lint 健康诊断**（断链/孤立页/过期源检测）、人工编辑保护锁与版本历史回滚、一键同步回知识库 RAG 及 ZIP 导出归档 RustFS。
    - **私有代码仓 `.zip` → 私有 DeepWiki**（对标 DeepWiki-Open + 离线 MinishLab Semble）：上传私有源码包归档到 RustFS，在断网沙箱内用离线 Semble 语义定位核心模块与行号，并行生成带 Mermaid 架构/时序图与 `file:line` 溯源的私有 DeepWiki，源码零出内网；同时提供 `wiki_search` / `wiki_read_page` 智能体工具。
  - **企业技能 2.0**：标准多文件技能包（`SKILL.md`/`manifest.yaml`/`scripts/`/`references/`/`assets/`）、安全 ZIP 导入导出（Zip-Slip 防护）、10 规则静态扫描与风险特批审计、二级分类、精选技能、统一策略引擎（`屏蔽 > 限定交集 > 可见范围` + 权限查询）、调用统计与真实沙箱 `/workspace/skills/<slug>/` 挂载执行。
  - **WeKnora 级精装混合 RAG**：原生 `pgvector` + `pg_trgm` 中文混合检索、标题重叠/自定义分隔符一键重切、RRF+MMR+GraphRAG 融合、专用 FAQ 工作台（标准问/相似问/**反例问精准防误召回** + SHA-256 去重干跑导入 + CSV/JSON 导出）、SSRF 安全 Web URL 导入、文档标签筛选、邻域上下文扩展 (`#k±1`)；大客户可一键热切 **BGE-Reranker / RAGFlow**。
  - **旗舰对话与企业门户**：员工 AI 应用广场、对话 `@知识库/@文档/@技能` 提及、`/` 企业自定义指令、聊天内 **Mermaid 架构图实时渲染**、可点击 `[1][2]` 引用溯源抽屉、会话分叉/回滚/置顶/跨会话搜索/导出 Markdown、回答一键存入知识库、👍/👎 Trace 反馈、HMAC-SHA256 签名自动化 Webhook、以及免登录 Token+限流保护的 **Web 网页嵌入渠道（`/embed/{id}`）**。
- **三端无感融合 + 独立 Web 工作台**：同时支持 **飞书（长连接） / 钉钉（Stream） / 企业微信（AIBot 长连接）** 免公网 IP 接入，以及独立现代 React Web 工作台与网页嵌入挂件。
- **全链路 7 大可插拔接口**：`AgentEngine`、`SandboxRuntime`、`KnowledgeEngine`、`ObjectStore`、`DocParser`、`EmbeddingProvider`、`ChannelAdapter` 全部面向 Go Interface 设计，随时热替换 RustFS / 阿里云 OSS / AWS S3 / LightRAG / RAGFlow / OpenSandbox / E2B / MinerU。
- **四类模型中心与企业治理**：统一托管 `Chat / Embedding / Rerank / VLM` 四类模型 + 排序 + 部门策略管控、部门树 RBAC、离职秒停、企业主积分池与按人月度额度熔断、Streamable HTTP MCP 网关、安全中心（DLP 脱敏/高危技能拦截）、OpenTelemetry OTLP / Langfuse 追踪与全链路审计日志。

---

## 技术架构（大脑在外 · 沙盒在内 · 全链路可插拔）

CorpDock 借鉴企业级云端智能体「**Harness 在外，Compute 在内（Brain Outside Sandbox）**」设计哲学：大模型 API Key、MCP 凭据、部门 RBAC 权限、月度额度与审批状态全部留在受信任的 Go 控制面；代码执行、附件解析与 Office 报表生成运行在断网/白名单隔离的沙箱容器中，**容器内零密钥**。

```mermaid
flowchart TD
    subgraph Ingress["多端入口层（无感嵌入 + 独立使用）"]
        Web["React 独立 Web 工作台 / 企业管理后台"]
        IM["飞书 (larkws) / 钉钉 (Stream) / 企业微信 (AIBot) 长连接"]
    end

    subgraph ControlPlane["CorpDock 企业治理中枢 (Go 1.26)"]
        Gov["部门树 RBAC / 离职秒停 / BYOK 额度熔断 / 审批与审计"]
        AE["AgentEngine 接口 (默认: CloudWeGo Eino ADK)"]
        MCP["MCP 凭据网关 (AES-256-GCM 托管 + 工具白名单)"]
    end

    subgraph DataPlane["可插拔执行与知识底座（配置一键切换）"]
        SB["SandboxRuntime 接口<br/>默认: Docker SDK | 进阶: OpenSandbox / E2B"]
        RAG["KnowledgeEngine 接口<br/>默认: PG pgvector | 进阶: LightRAG / RAGFlow"]
        Parser["DocParser 接口<br/>默认: WeKnora DocReader (MIT gRPC) | 进阶: MinerU / Docling"]
    end

    Web --> Gov
    IM --> Gov
    Gov --> AE
    AE --> MCP
    AE --> SB
    AE --> RAG
    Parser --> RAG
```

### 7 大可插拔核心层

| 可插拔层（Go 接口） | 默认内置（4C16G 开箱即跑） | 进阶可替换插件 | 核心解决什么问题 |
| --- | --- | --- | --- |
| `AgentEngine` | **CloudWeGo Eino** | Google ADK-Go / ACP | 多轮思考、断点持久化与审批暂停 |
| `SandboxRuntime` | **Docker SDK + 离线 Semble** | OpenSandbox / E2B | 隔离跑脚本、语义查代码与交付 Office/图表 |
| `KnowledgeEngine` | **PG17 pgvector + pg_trgm + 2-Hop GraphRAG** | **HKUDS/LightRAG & RAGFlow（已内置适配器）** | 部门 SQL 硬隔离 + LLM 图谱多跳 + 外部精排 |
| `ObjectStore` | **RustFS（Apache-2.0 本地 S3）** | **阿里云 OSS / 腾讯云 COS / AWS S3 / R2 / MinIO** | 原始文档、产物与代码包归档，一键跨云迁移 |
| `DocParser` | **WeKnora DocReader（MIT 官方独立镜像 gRPC）** | MinerU / Docling | 解析 PDF/Office/XMind/OCR + 图片归档 S3 |
| `EmbeddingProvider` | **OpenAI 兼容（BGE-M3 / Qwen）** | Ollama / vLLM 本地模型 | 文档与查询文本向量化，按库可换 |
| `ChannelAdapter` | **飞书 + 钉钉 + 企微** | Slack / Telegram / Web | 员工聊天窗零安装无感干活 |

> 更多接口定义、数据模型、模块拆分与 WorkBuddy 企业版功能逐项核对请查看 [ARCHITECTURE.md](./ARCHITECTURE.md)、[WMA 功能对齐矩阵](./docs/WMA_PARITY.md)、[API 文档](./docs/API.md) 与 [可插拔驱动开发指南](./docs/PLUGINS.md)。

---

## 仓库结构（Monorepo · 前后端分离）

```text
corpdock/
├── server/               # Go 1.26 企业控制面 & 5 大可插拔驱动
│   ├── cmd/corpdock/     # 主服务入口
│   ├── internal/
│   │   ├── core/         # 核心领域接口（Agent / Sandbox / Knowledge / Channel / MCP）
│   │   ├── drivers/      # 可插拔驱动实现（Eino / Docker / PG pgvector / IM）
│   │   ├── gov/          # 企业治理（组织 RBAC / 额度限流 / 审批 / 审计）
│   │   ├── api/          # REST & SSE 流式 HTTP 接口
│   │   └── config/       # 统一配置加载
│   └── Dockerfile
├── web/                  # React 19 + TypeScript + Vite + Tailwind 独立前端
│   ├── src/
│   ├── nginx.conf        # 生产静态托管 + /api 与 SSE 无缓冲反代
│   └── Dockerfile
├── sandbox/              # 预置办公执行沙箱镜像（Python + Office + MarkItDown）
├── docker-compose.yml    # 一键启动 PostgreSQL(pgvector) + Server + Web
├── ARCHITECTURE.md       # 完整架构设计与接口规范
└── Makefile              # 本地开发与构建快捷命令
```

---

## 快速启动

### 方式一：Docker Compose 一键运行

```bash
cp .env.example .env
docker compose up -d --build
```

启动后访问：
- Web 工作台与管理后台：`http://localhost:3000`
- Go 后端健康检查：`http://localhost:8080/api/v1/health`

### 方式二：本地前后端分离开发

```bash
# 1. 启动 PostgreSQL (pgvector)
docker compose up -d postgres

# 2. 启动 Go 后端（默认监听 :8080）
make dev-server

# 3. 新开终端启动 React 前端（默认监听 :5173，自动代理 /api -> :8080）
make dev-web
```

---

## 路线图（Roadmap）

- [x] **M0**：确定架构与 6 大可插拔核心接口，落地前后端分离 Monorepo 与 Docker Compose 编排
- [x] **M1（v0.1.0）**：独立 Web 对话工作台（可点击 Tool 详情 & 产物在线预览）+ CloudWeGo Eino Agent Loop + Docker 持久化沙箱文件交付（Excel/PPT/HTML）+ PG17 部门隔离 RAG + 企业控制台
- [ ] **M2（v0.2.0）**：飞书 / 钉钉 / 企业微信三端长连接无感接入 + 跨 IM 统一账号实时同步与离职秒停
- [ ] **M3（v0.3）**：企业知识库（PG `pgvector` 部门隔离）+ 私有 `SKILL.md` / Playbook 下发 + MCP 凭据网关 + IM 高危审批卡片
- [ ] **M4（v0.4）**：定时任务三端推送 + OpenSandbox / E2B / MinerU 可插拔进阶驱动

---

## 开源协议

本项目基于 [Apache License 2.0](LICENSE) 开源。
