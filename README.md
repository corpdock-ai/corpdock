<div align="center">

# CorpDock（企坞）

**面向 100 人以下中小企业的开源企业级 AI Agent 工作台**

*纯右路自主 Agent · 大脑在外/沙盒在内 · 飞书 / 钉钉 / 企业微信三端融合 · OpenAI 兼容网关 · 10 大接口全链路可插拔*

[![CI](https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml/badge.svg)](https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache%202.0-047857.svg)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.26+-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)

</div>

---

## 为什么做 CorpDock？

个人电脑上用 AI 助手很爽，但一进公司就面临四大痛点：

1. **公私不分、离职泄密**：员工用私人助手连公司业务数据，离职带走上下文、知识与凭证。
2. **大厂企业版昂贵且生态割裂**：动辄 198～316 元/人/月（50 人团队年费超 12 万），且飞书、钉钉、企业微信互不打通，多 IM 混用公司数据完全割裂。
3. **重型平台运维门槛高**：开源企业控制台动辄依赖 Kubernetes + 独立向量库 + 图数据库，10～100 人小公司根本玩不转。
4. **只会“聊”不会“干活”**：传统问答机器人只会泛泛而谈，无法在隔离环境里读 Excel/PDF、查企业数据库、跑脚本画中文图表并直接交付可下载产物。

**CorpDock（企坞）** 专为 10～100 人团队打造：单机 6 容器 `docker compose up -d` 3 分钟跑起（全部 6 容器自带原生 `(healthy)` 健康探针，常驻总内存 ~620 MB；80 并发 2,400 混合请求含 300 次真实 PG17 混合 RAG 检索压测实测 **1,728 req/s · p95=79ms · 0 错误 · 12→13 协程零泄漏**，冷启动首屏 `LCP = 224ms` / `CLS = 0.00`），员工在飞书/钉钉/企微或手机/PC Web 工作台里开箱即用，老板在一站式后台牢牢管住**部门硬隔离、月度预算熔断、高危 HITL 审批、回归质量评测与全链路审计**。

---

## 核心能力全景（`v0.1.81`）

- **纯右路自主 Agent + 33 个内置企业工具（拒绝繁琐拖拉拽工作流）**：
  - 基于 **CloudWeGo Eino** 的 ReAct 自主规划循环，支持**同轮只读多工具真并发执行（`⚡ 并发 ×N`）**、流式逐字打字机 SSE、运行中实时纠偏（Mid-run Steering）、**上游 LLM 瞬时故障指数退避自动重试**（附 Prometheus `corpdock_llm_retries_total` 遥测）、两阶段长对话上下文压缩与快捷键速查。
  - 将 RAG、2-Hop 知识图谱、Living Wiki、长期记忆、联网搜索、**只读企业 SQL 数据库（`database_query` + 在线 Schema 树/SQL 试查/CSV 导出）**、离线 Semble 代码语义检索与 Docker 数据分析沙箱（支持**纯 Go 原生 `.xlsx` 多 Sheet 在线表格预览** + RustFS 级联回收）拆解为 **33 个细粒度工具**（详见 [docs/TOOLS.md](./docs/TOOLS.md)），支持按智能体精细配置工具白名单与版本回滚（含 LCS 行级 Prompt/Manifest Diff）。
- **「大脑在外，沙盒在内」零信任安全架构**：
  - API Key、MCP 凭据（AES-256-GCM）、PBKDF2-HMAC-SHA256 用户密码、部门树 RBAC 防火墙与审批状态留在受信任 Go 控制面；代码执行与图表/Excel 交付运行在断网隔离 Docker 沙箱（DuckDB + pandas + 文泉驿中文字体 + 离线 Semble，15 分钟空闲自动回收 + 2 MiB 防 OOM 输出截断 + 50 MiB 上传限流 + 软链接逃逸拦截），**容器内零密钥**。
  - 内置声明式路由级 RBAC 防火墙 + 全链路对象级 IDOR 防护（会话、产物、对象存储前缀白名单、知识库检索防伪造 `user_dept_ids`、2-Hop 图谱跨库隔离、Living Wiki、FAQ 导出、OpenAI 网关会话鉴权、`dept_admin` 审计/计费本部门隔离与超管防自锁保护）、登录防暴力破解限流（`429` + 有界内存驱逐）、双层 SSRF 防护（云元数据 + 平台内部容器 + 存储端点/LocalRoot 边界）、**全站 CSV 公式注入防护（OWASP Excel DDE）**、**内联下载 SVG/HTML Stored-XSS 自动降级附件**、**安全中心 DLP/SSRF 实弹演练台**与脱敏只读分享页（`/share/{token}`）。
- **多模态企业知识库 + 2-Hop GraphRAG + 双源 Living Wiki**：
  - **8 引擎文档解析矩阵**：官方 MIT 独立镜像 **WeKnora DocReader**（`内置 / Simple / MarkItDown / OpenDataLoader` 开箱即用）+ 一键配置 `MinerU / PaddleOCR-VL`；支持全区域拖拽批量上传、**从 RustFS 原件一键重解析（`/reparse`）**、批量打标/删除（自动回收对象存储）、VLM 视觉识图与 Whisper 音频转写。
  - **SOTA 检索引擎**：父子分层分块（Small-to-Big）、PG17 `pgvector` HNSW + `pg_trgm` 混合检索（`ILIKE` 通配符严格转义 + 热点查询向量 **TTL 缓存与 Singleflight 并发合并**）+ RRF/MMR + 3 模复合精排（Remote Cross-Encoder → LLM Listwise → Local）+ HyDE + 结构化 FAQ 反例问隔离 + 2-Hop 知识图谱（确定性别名去重 + 部门 SQL 硬隔离）+ **召回演练场三路分数可视化与文档预览目录锚点跳转**。
  - **双源 Living Wiki**：知识库活文档与私有代码仓离线 Semble DeepWiki，内置交互式 **SVG 双链图谱（支持 Mermaid/JSON 导出）**、**分屏 Markdown 编辑器 + `[[插入双链]]` 速选器**、**LCS 版本行级 Diff 与一键回滚**、Wiki Lint 健康诊断与 ZIP 备份迁移。
- **三端 IM 融合 + 企业 OpenAI 兼容 API 网关 + 组织批量入职**：
  - **飞书 / 钉钉 / 企业微信三端融合**：支持 5 分钟 TTL 有界幂等防重（杜绝飞书 3 秒超时重试重复扣费）、**强制 Webhook 验签（配密即 fail-closed 拦截漏签与 `±5 min` 重放）**、按群/人保持多轮上下文（支持 `/new` / `新对话` 重置）、`?async=1` 2ms 原平台隔离异步应答、高危 HITL 审批卡片（校验已绑定管理员 RBAC + 防伪造审批人 + 审批备注）实时双向推送、**HR 花名册中英文 CSV 一键批量导入与三端账号绑定**及离职秒停。
  - **OpenAI 兼容 API 网关（`/v1/models`、`/v1/chat/completions` SSE）**：签发 `cd_sk_...` 作用域密钥（SHA-256 存库 + 标准 `X-RateLimit-*` / `Retry-After` 限流头 + `stream_options.include_usage` 标准尾包 + 跨用户会话防劫持 + 继承员工部门隔离与计费），内置 cURL / SSE / Python / Node.js(TS) / Cursor·Dify·LangChain 5 端代码模板与在线实弹测试。
  - **手机与平板响应式工作台**：深邃森林绿（`#047857` / `#065F46`）纯白企业视觉，路由/弹窗级代码分割（`LCP = 224ms` / `CLS = 0.00`）、**全站 40 组件 / 427 个表单控件 100% 语义无障碍**，`< 768px` 自动切换滑出抽屉与横向设置条，完美适配企微/飞书手机端与内网网页挂件（支持 `allowed_origins` 域名白名单）。
- **生产可观测、Trace→Eval 回归闭环与一键灾备**：
  - **Trace → Eval 质量闭环**：对话追踪（Traces）支持全文检索、👍/👎 反馈筛选、CSV 导出与**一键将生产 Trace 沉淀为回归评测用例**；企业回归评测台（Eval Workbench）支持在线增删用例、JSON 导入导出、多模型 A/B 对比与 UTF-8 CSV 导出（实测 2 套核心评测集 6/6 全满分通过）。
  - **零依赖 Prometheus `/metrics` + 一键自检与灾备**：内置 `/metrics` 导出 Go 协程/堆内存、PG17 连接池、HTTP 延迟、上游 LLM 重试、IM 指标与积分余额；配套 **`make smoke`（48 项零残留全栈与安全冒烟，0.16s 完成）**、`make backup`（支持自定义目录/保留天数 + SHA-256 校验）与 `scripts/restore.sh --dry-run` 灾备预检（247 库对象校验）。

---

## 技术架构与 10 大可插拔接口

CorpDock 通过 `server/internal/core/interfaces.go` 将所有底层重型 AI 能力抽象为 **10 个极简 Go 接口**，任何一环均可在不影响企业治理与前端体验的前提下热替换：

```mermaid
flowchart TD
    subgraph Ingress["多端入口与集成层"]
        Web["React 19 响应式 Web 工作台 / 移动端 / 只读分享页"]
        IM["飞书 / 钉钉 / 企业微信 Webhook (幂等防重 + 双向卡片)"]
        OAI["OpenAI 兼容 API 网关 (/v1/chat/completions + cd_sk_)"]
    end

    subgraph ControlPlane["CorpDock 企业治理中枢 (Go 1.26)"]
        Sec["HS256 JWT + PBKDF2 + RBAC 防火墙 + 凭据保险库 + 计费熔断"]
        AE["AgentEngine (默认: CloudWeGo Eino · 33 工具并发执行)"]
        Ops["RunHub 流式纠偏 / Eval 评测门禁 / Prometheus /metrics"]
    end

    subgraph DataPlane["6 容器轻量底座与可插拔插件"]
        PG["PostgreSQL 17 + pgvector HNSW (118 索引 · 14 自动迁移)"]
        SB["Docker 断网沙箱 (DuckDB + 中文字体 + 离线 Semble)"]
        S3["RustFS 本地 S3 (一键迁移 阿里云 OSS / 腾讯云 COS / AWS S3)"]
        DR["WeKnora DocReader gRPC + 自部署 SearXNG"]
    end

    Web --> Sec
    IM --> Sec
    OAI --> Sec
    Sec --> AE
    AE --> Ops
    AE --> PG
    AE --> SB
    AE --> DR
    DR --> S3
```

| 可插拔接口 | 默认开箱实现 | 进阶可替换插件 | 核心职责 |
| --- | --- | --- | --- |
| `AgentEngine` | **CloudWeGo Eino（33 工具并发）** | Google ADK-Go / ACP | ReAct 规划、流式 SSE、HITL 中断恢复 |
| `SandboxRuntime` | **Docker SDK（DuckDB + Semble）** | OpenSandbox / E2B | 断网跑脚本、图表/Office 交付、空闲回收 |
| `KnowledgeEngine` | **PG17 pgvector + pg_trgm + GraphRAG** | **HKUDS/LightRAG / RAGFlow** | 部门 SQL 硬隔离、RRF/MMR、2-Hop 图谱 |
| `ChunkingStrategy` | **AdaptiveChunker（父子 + 表格防断）** | 自定义语义分块器 | Small-to-Big 分块与上下文前缀增强 |
| `Reranker` | **CompositeReranker（Remote/LLM/Local）** | BGE-Reranker / Jina / 百炼 | 3 模自动降级精排与自适应阈值过滤 |
| `MultimodalProcessor` | **OpenAI 兼容 VLM + Whisper ASR** | Qwen-VL / SenseVoice 本地 | 文档插图语义理解与音频转写 |
| `DocParser` | **WeKnora DocReader（8 引擎矩阵）** | MinerU / PaddleOCR-VL | 全格式文档解析与插图归档对象存储 |
| `ObjectStore` | **RustFS（Apache-2.0 本地 S3）** | **阿里云 OSS / 腾讯云 COS / S3 / R2** | 原件归档、产物托管与跨云一键迁移 |
| `EmbeddingProvider` | **OpenAI 兼容（1024d BGE-M3 / Qwen）** | Ollama / vLLM 本地向量 | 按知识库独立配置语义向量模型 |
| `ChannelAdapter` | **Web + 飞书 / 钉钉 / 企微融合桥** | Slack / Telegram / 网页挂件 | 统一身份映射、多轮上下文与审批卡片 |

> 深入阅读：[架构设计](./ARCHITECTURE.md) · [33 工具全手册](./docs/TOOLS.md) · [API 参考](./docs/API.md) · [可插拔驱动开发](./docs/PLUGINS.md) · [生产部署与灾备](./docs/DEPLOYMENT.md) · [更新日志](./CHANGELOG.md)

---

## 3 分钟快速启动

```bash
# 1. 克隆项目并初始化配置
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env

# 2. 构建内置数据分析沙箱镜像（DuckDB + pandas + 中文字体 + Semble）
docker build -t corpdock/sandbox:latest ./sandbox

# 3. 启动 6 容器完整企业底座（PG17 + RustFS + DocReader + SearXNG + Server + Web）
make up
# 或：docker compose up -d --build

# 4. 一键健康体检、48 项全栈安全冒烟与日常灾备
make doctor
make smoke
make backup
```

启动后访问：
- **Web 工作台与管理后台**：`http://localhost:3000`
- **OpenAI 兼容 API 网关**：`http://localhost:3000/v1`（在「系统设置 → API 集成」签发 `cd_sk_...` 密钥）
- **Prometheus 监控端点**：`http://localhost:3000/metrics`
- **RustFS 对象存储控制台**：`http://localhost:9001`

---

## 开源协议与致谢

- 本项目基于 [Apache License 2.0](LICENSE) 开源。
- 文档解析微服务复用了腾讯开源的 [WeKnora DocReader](https://github.com/Tencent/WeKnora)（MIT License，归属声明保留于 `server/internal/docreaderpb/LICENSE.WeKnora.MIT`）。
