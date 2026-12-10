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
- **全面对标 WorkBuddy 企业版 + WeKnora 纯右路 Agentic RAG（v0.1.1 · 4C16G 主流企业版）**：
  - **纯右路自主 Agentic RAG + 23 个内置企业工具箱**：坚持大模型 ReAct 自主规划主干，把 RAG 检索、图谱、Wiki、记忆、联网、沙箱 SQL 与 Semble 代码检索全部拆为细粒度工具（`kb_search` / `kb_graph_query` / `kb_list_docs` / `kb_read_doc` / `kb_grep_chunks` / `kb_chunk_snippet` / `memory_search` / `memory_save` / `search_conversations` / `wiki_search` / `wiki_read_page` / `wiki_write_page` / `web_search` / `web_fetch` / `data_analysis` / `sandbox_*` / `todo_write` / `skill_read_file`），并支持**按智能体粒度配置 23 工具白名单、最大自主步数与专属 RAG 参数**（详解见 [docs/TOOLS.md](./docs/TOOLS.md)）。
  - **10 大全链路可插拔 Go 接口**：在原有 7 大接口之上新增 `ChunkingStrategy`、`Reranker`、`MultimodalProcessor`，任何一环（解析、分块、识图/ASR、向量检索、精排、联网搜索、沙箱、对象存储）均可按企业规模热切换。
  - **多模态 RAG v2（VLM 识图 + 音频 ASR + 父子分块 + 3 模复合精排 + HyDE）**：
    - **8 引擎文档解析矩阵**：内置官方 MIT 独立镜像 `WeKnora DocReader`（`内置 / Simple / MarkItDown / OpenDataLoader` 开箱即用）+ 一键配置 `MinerU / MinerU Cloud / PaddleOCR-VL / PaddleOCR-VL Cloud`；支持单次批量多文件上传，抽取的图片自动归档至 RustFS/S3 并由 VLM 生成语义描述，音频经 Whisper/SenseVoice 转写入库。
    - **SOTA 自适应与父子分层分块（Small-to-Big）**：支持 `auto / heading / heuristic / fixed`、Markdown 表格/代码块原子防断、Contextual Retrieval 上下文面包屑前缀、小块精准召回→自动还原完整大父块，并提供实时试切调试器与文档在线阅读抽屉（含目录 TOC + 归档图集 + Mermaid）。
    - **3 模复合 Reranker + HyDE**：支持 `remote`（BGE/Jina/百炼 Cross-Encoder）→ `llm`（零边车大模型 Listwise 精排）→ `local`（零延迟中文双字复合精排）自动择优降级，叠加 HyDE 假设答案增强、MMR 去重、FAQ 1.25x 与 Living Wiki 1.3x 加权。
  - **5 引擎可插拔企业联网搜索（默认内置自部署 SearXNG）**：`docker-compose.yml` 开箱即带 **`corpdock-searxng`**（`searxng/settings.yml` 已开启 JSON API + 中英文元搜索，免 API Key、零数据出境），同时支持一键切换 `DuckDuckGo` / `博查中文搜索 (Bocha)` / `Tavily` / `Brave`，配合强制 SSRF 拦截的 `web_fetch` HTML→Markdown 抓取代理。
  - **WeKnora 级清爽纯白 UI 与 10 标签知识库向导**：全站统一纯白卡片 + `#EAECEF` 柔边 + `#07C160` 翠绿交互体系，提供「6 标签模型配置中心（对话 / Embedding / ReRank / 视觉 / 语音）」「8 卡解析引擎面板」「10 标签新建/编辑知识库向导」「对话实时停止/重新生成与 23 工具能力抽屉」。
  - **6 容器轻量企业底座**：单机 `corpdock-postgres` (PG17+pgvector) + **`corpdock-rustfs` (Apache-2.0 本地 S3)** + **`corpdock-docreader` (腾讯开源 WeKnora DocReader MIT 独立 gRPC 镜像)** + **`corpdock-searxng` (内网自部署元搜索引擎)** + `corpdock-server` + `corpdock-web`，3 分钟 `docker compose up -d` 跑通（Nginx 内置 Docker 动态 DNS 解析，热更新后端零 502）。
  - **真·逐字流式 SSE 对话 + 零缓冲代理**：基于 CloudWeGo Eino `chatModel.Stream()` 实时推送 `thinking_delta` / `message_delta` 逐字打字机输出，配合流式回调无竞态 Token/积分精确核算与 Nginx `proxy_buffering off; gzip off`。
  - **企业对象存储中心（RustFS 本地 S3 + 一键无痛切云）**：默认内置 2026 主流开源 Rust 对象存储 **RustFS**（Apache-2.0，S3 API `:9000` + Web 控制台 `:9001`），支持 **一键热切换与跨云全量数据迁移** 至 **阿里云 OSS / 腾讯云 COS / 火山 TOS / 华为 OBS / AWS S3 / Cloudflare R2 / MinIO / 本地盘**。
  - **可定制 LLM 知识图谱 v2 + 2-Hop GraphRAG + 可插拔 HKUDS/LightRAG**：支持按知识库自定义实体/关系标签 + AI 一键推荐领域标签、PG17 `WITH RECURSIVE` 2-Hop 多跳推理（自动融合 RRF + `kb_graph_query`）、力导向 SVG 画布与 `HKUDS/LightRAG` 适配器。
  - **双源企业 Living Wiki 中心（知识库活文档 + 私有代码仓 Semble DeepWiki）**：支持知识库一键同步创建互链 Wiki、私有源码 `.zip` 离线 Semble DeepWiki、Mermaid 架构图、`[[双向链接]]`、Wiki Lint 诊断、人工锁与 `wiki_write_page` 智能体自主写作。
  - **企业技能 2.0 & 旗舰治理**：多文件 `SKILL.md` 技能包 + 10 规则静态安全扫描、统一资源策略引擎（`屏蔽 > 限定交集 > 可见范围`）、企业积分池与月度额度熔断、DLP 脱敏、OTLP/Langfuse 追踪、HMAC 签名自动化 Webhook 与 Web 网页嵌入挂件（`/embed/{id}`）。
- **三端无感融合 + 独立 Web 工作台**：同时支持 **飞书（长连接） / 钉钉（Stream） / 企业微信（AIBot 长连接）** 免公网 IP 接入，以及独立现代 React Web 工作台与网页嵌入挂件。
- **五类模型中心与企业治理**：统一托管 `对话 / Embedding / ReRank / 视觉 (VLM) / 语音 (ASR)` 五类模型 + 连通实测抽屉 + 部门策略管控、部门树 RBAC、离职秒停、Streamable HTTP MCP 网关与全链路审计日志。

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

### 10 大可插拔核心层（`server/internal/core/interfaces.go`）

| 可插拔层（Go 接口） | 默认内置（4C16G 开箱即跑） | 进阶可替换插件 | 核心解决什么问题 |
| --- | --- | --- | --- |
| `AgentEngine` | **CloudWeGo Eino（纯右路 23 工具）** | Google ADK-Go / ACP | 多轮思考、工具白名单、断点与 HITL 审批 |
| `SandboxRuntime` | **Docker SDK + 离线 Semble + SQLite** | OpenSandbox / E2B | 隔离跑脚本、SQL 查表、语义搜代码与出文件 |
| `KnowledgeEngine` | **PG17 pgvector + pg_trgm + 2-Hop GraphRAG** | **HKUDS/LightRAG & RAGFlow** | 部门 SQL 硬隔离 + HyDE + 父子溯源 + 图谱 |
| `ChunkingStrategy` | **AdaptiveChunker（父子 + 表格防断）** | 自定义语义分块器 | Small-to-Big 父子分块与上下文前缀增强 |
| `Reranker` | **CompositeReranker（Remote/LLM/Local）** | BGE-Reranker / Jina / 百炼 | 三模自动降级精排与自适应阈值过滤 |
| `MultimodalProcessor` | **OpenAI 兼容 VLM 识图 + Whisper ASR** | Qwen-VL / SenseVoice 本地 | 图片语义理解 OCR 与音视频语音转写 |
| `DocParser` | **WeKnora DocReader（8 引擎 gRPC 矩阵）** | OpenDataLoader / MinerU / PaddleOCR-VL | 全格式文档解析与内嵌图自动归档 S3 |
| `ObjectStore` | **RustFS（Apache-2.0 本地 S3）** | **阿里云 OSS / 腾讯云 COS / AWS S3 / R2** | 原始文档、图片、产物归档与一键跨云迁移 |
| `EmbeddingProvider` | **OpenAI 兼容（1024d BGE-M3 / Qwen）** | Ollama / vLLM 本地模型 | 文档与查询文本向量化，按知识库独立指定 |
| `ChannelAdapter` | **Web 工作台 + 网页嵌入（M2 接三端 IM）** | 飞书 / 钉钉 / 企业微信 / Slack | 员工聊天窗零安装无感干活与统一账号管控 |

> 更多接口定义、23 工具手册与接口规范请查看 [ARCHITECTURE.md](./ARCHITECTURE.md)、[23 个右路 Agent 工具全清单](./docs/TOOLS.md)、[WMA 功能对齐矩阵](./docs/WMA_PARITY.md)、[API 文档](./docs/API.md) 与 [可插拔驱动开发指南](./docs/PLUGINS.md)。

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
- [x] **M1（v0.1.x · 当前 v0.1.1）**：独立 Web 对话工作台（可点击 Tool 详情 & 产物在线预览）+ CloudWeGo Eino 23 工具右路 Agent + Docker 持久化沙箱文件交付 + 多模态 VLM/ASR 知识库与 2-Hop 图谱 + Living Wiki + RustFS 本地 S3 + 自部署 SearXNG + 企业治理控制台
- [ ] **M2（v0.2.0）**：飞书 / 钉钉 / 企业微信三端长连接无感接入 + 跨 IM 统一账号实时同步与离职秒停
- [ ] **M3（v0.3）**：企业知识库（PG `pgvector` 部门隔离）+ 私有 `SKILL.md` / Playbook 下发 + MCP 凭据网关 + IM 高危审批卡片
- [ ] **M4（v0.4）**：定时任务三端推送 + OpenSandbox / E2B / MinerU 可插拔进阶驱动

---

## 开源协议

本项目基于 [Apache License 2.0](LICENSE) 开源。
