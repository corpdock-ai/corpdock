# CorpDock（企坞）架构设计文档（v0.1.205）

## 1. 核心设计原则

1. **纯右路自主 Agent（Agentic RAG）**：拒绝僵化的拖拉拽工作流，以大模型 ReAct 自主规划循环 + **34 个细粒度企业工具**（含只读多工具同轮并发执行与第 34 号 `delegate_subagent` 隔离只读子专家委派）+ 多文件 `SKILL.md` 技能包 + 动态 MCP 协议为核心；内置通用人工确认门控（技能 / 内置写入工具 / 外部 MCP）、规范化 JSON 防死循环守卫、优雅超步续跑与三层上下文自愈压缩引擎。
2. **大脑在外，沙盒在内（Brain Outside Sandbox）**：
   - **受信任控制面（Go 1.26 Server）**：托管大模型 API Key、MCP 凭据（AES-256-GCM）、用户 PBKDF2-SHA256 密码、部门树 RBAC 防火墙、预算计费、RunHub 实时流式会话、HITL 审批状态机与审计日志。
   - **断网隔离执行面（Docker Sandbox）**：每会话独立挂载 `/workspace`（`uploads/` 进附件，`outputs/` 交付 Excel/PNG/PDF/HTML），预装 DuckDB + pandas + 文泉驿中文字体 + 离线 Semble 代码检索引擎，**容器内零密钥**，15 分钟空闲自动回收。
3. **10 大全链路可插拔 Go 接口**：所有重型 AI 与存储能力通过 `server/internal/core/interfaces.go` 抽象解耦，单机 6 容器常驻内存约 460 MB（2C4G～4C16G 均可流畅运行），任何一环均可按需热切换到进阶开源或云服务。
4. **单机零运维 + 生产级可观测**：PostgreSQL 17 单库承载业务数据、pgvector HNSW 1024 维向量、`pg_trgm` 全文索引与 2-Hop 知识图谱（**21 份** `embed.FS` 自动幂等迁移、123+ 活跃索引），自带零依赖 Prometheus `/metrics`、静态前缀 KV 缓存命中遥测（`cached_tokens`）、上下文压缩 Span 瀑布图追踪与 SHA-256 校验一键灾备脚本。

---

## 2. 六容器生产拓扑

```mermaid
flowchart LR
    subgraph Client["客户端与集成入口"]
        Web["PC / 手机浏览器 & 企微/飞书内嵌 Webview"]
        IM["飞书 / 钉钉 / 企业微信回调"]
        Ext["Dify / Cursor / n8n (/v1/ OpenAI Gateway)"]
        Prom["Prometheus / Grafana (/metrics)"]
    end

    subgraph Edge["corpdock-web (Nginx 1.27)"]
        SPA["React 19 静态资源 (gzip + immutable cache)"]
        Proxy["/api/ & /v1/ 无缓冲 SSE 反代 + /metrics 转发"]
    end

    subgraph Core["corpdock-server (Go 1.26)"]
        MW["Metrics → CORS → OWASP Headers → HS256 JWT → RBAC 防火墙"]
        Hub["RunHub 后台流式引擎 + IM 幂等去重/多轮会话管理器"]
        Agent["EinoAgentEngine (34 内置工具并发 · 通用 HITL · 循环守卫 · 三层上下文引擎)"]
    end

    subgraph Backing["数据与执行底座"]
        PG["corpdock-postgres (PG17 + pgvector + pg_trgm)"]
        S3["corpdock-rustfs (Apache-2.0 S3 :9000/:9001)"]
        DR["corpdock-docreader (独立文档解析服务 gRPC :50051)"]
        SX["corpdock-searxng (内网元搜索 :8080)"]
        SB["按需拉起 Docker 断网沙箱 (corpdock/sandbox:latest)"]
    end

    Web --> SPA
    Web --> Proxy
    IM --> Proxy
    Ext --> Proxy
    Prom --> Proxy
    Proxy --> MW --> Hub --> Agent
    Agent --> PG
    Agent --> S3
    Agent --> DR
    Agent --> SX
    Agent --> SB
```

---

## 3. 10 大可插拔接口规范（`server/internal/core/interfaces.go`）

| 序号 | Go 接口 | 默认驱动 | 进阶可替换插件 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | `AgentEngine` | `drivers.EinoAgentEngine` | Google ADK-Go / ACP | 多轮自主规划、只读多工具并发、`delegate_subagent` 隔离调研、通用 HITL（含改参/原子 CAS）、循环守卫与三层上下文压缩/无损撤销 |
| 2 | `SandboxRuntime` | `drivers.DockerSandbox` | OpenSandbox / E2B | 断网持久化工作区容器、2 MiB 防 OOM 输出截断、50 MiB 上传上限、软链接逃逸阻断、空闲自动回收 |
| 3 | `KnowledgeEngine` | `drivers.PGKnowledgeEngine` | LightRAG / RAGFlow | 部门 SQL 硬隔离混合检索、SQL 通配符转义、2-Hop GraphRAG 跨库隔离、HyDE、FAQ 反例问过滤 |
| 4 | `DocParser` | `docreader-grpc`（内置独立文档解析驱动） | MinerU / PaddleOCR-VL | 8 引擎解析矩阵，提取 Markdown + 内嵌插图自动归档 S3 |
| 5 | `EmbeddingProvider` | `drivers.OpenAICompatEmbedding` | Ollama / vLLM / 百炼 | 1024d 向量化 + 512 条 15m TTL 缓存与 Singleflight 并发合并 + 池化 HTTP 客户端 |
| 6 | `ChannelAdapter` | `drivers.IMManager` + Webhook Bridge | 飞书 / 钉钉 / 企微 / Slack | 统一身份映射、有界幂等去重、强制防重放验签、审批人 RBAC 校验与原平台异步回推 |
| 7 | `ObjectStore` | `drivers.DynamicObjectStore` (RustFS) | 阿里云 OSS / 腾讯云 COS / AWS S3 / R2 | S3 兼容原件归档、端点 SSRF/LocalRoot 边界校验、SVG/HTML 内联 Stored-XSS 降级与一键迁移 |
| 8 | `ChunkingStrategy` | `drivers.AdaptiveChunker` | 自定义语义分块器 | `auto / heading / heuristic / fixed` + Small-to-Big 父子分块 + 表格防断 |
| 9 | `Reranker` | `drivers.CompositeReranker` | BGE / Jina / 百炼 API | `Remote → LLM Listwise → Local` 三级自动择优降级精排 |
| 10 | `MultimodalProcessor` | `drivers.OpenAIMultimodalProcessor` | Qwen-VL / SenseVoice | 文档/对话图片视觉理解（VLM）与音视频语音转写（ASR） |

---

## 4. 安全纵深防线

1. **认证与密码**：HS256 JWT（支持 `CORPDOCK_AUTH_MODE=required` 强制模式）+ 零信任 `token_version` 强制全端吊销、PBKDF2-HMAC-SHA256 加盐密码（120,000 次迭代）、单 IP 滑动窗口防暴力破解限流（`15 次 / 5 分钟 → 429`）。
2. **声明式 RBAC 与对象级防越权**：`EvaluateRouteRBAC` 统一拦截所有企业治理写操作与敏感只读路由（自动化矩阵测试覆盖 **41 条关键路由 × 三级角色 = 123 项断言**）；`canAccessKB` / `canAccessSession` / `canAccessWikiSpace` 严格校验部门权限链与会话归属，支持知识库 × 部门权限审计矩阵一键导出，离职 `disabled` 账号全端瞬时阻断。
3. **凭据与密钥隔离**：主密钥 `CORPDOCK_MASTER_KEY` 驱动 AES-256-GCM 加密保险库（附 90 天凭据轮换雷达）；OpenAI 网关 `cd_sk_...` 密钥仅存 SHA-256 哈希（附 14 天到期预警）；DLP（含财务/人事/研发快捷预设包）自动脱敏响应中的敏感数据；零密钥配置快照与只读分享页 `/share/{token}` 彻底剥离密钥、思维链与工具原始入参。
4. **输入、导出与外联防护**：SSRF 外联校验拦截私网/回环/元数据地址与内部容器（覆盖连接器、Webhook、模型/Rerank/Embedding、LightRAG 与对象存储）；上传文件魔数校验拦截伪装 PE/ELF/Mach-O；内联对象下载对 `.svg`/`.html`/`.js` 强制降级 `application/octet-stream` + `attachment` + `CSP sandbox`；全站 4 处 CSV 导出中和 OWASP Excel 公式注入；KB/Wiki/Skill ZIP 统一防跨平台 Zip-Slip 与解压炸弹；SQL 数据源严格限制单条只读 `SELECT` + 超时与行数上限。

---

## 5. 数据层与性能基准（实测数据）

- **自动迁移与健康检查**：`server/internal/db/db.go` 通过 `//go:embed migrations/*.sql` 按序自动执行全部幂等 SQL 迁移（含 PG17 HNSW 向量索引、GIN 权限数组索引、`pg_trgm` 全文索引与热点复合 B-Tree 索引）；6 个 Docker 容器全部配置原生 `healthcheck` 与 `no-new-privileges` 加固；内置零 Grafana 实时遥测大盘、`GET /api/v1/system/config-snapshot` 零密钥配置快照、6 维企业生产就绪度体检与飞书 WebSocket / 钉钉 Stream 原生长连接管理器。
- **80 并发 4,000 请求持续混合耐力压测与全栈验证基线（`v0.1.205`）**：涵盖混合 RAG、权限矩阵、6 维就绪度、合规报告与实时遥测等 10 类企业端点，80 并发 4,000 混合请求稳定达到 **`2,740 – 3,364 req/s`**、**`0 / 4,000` 错误（100% 成功）**、**P50 14.1–17.1ms / P95 49.7–60.6ms**、**Go 协程 `13 → 13`（零泄漏）**、PG17 连接池 `0 → 0`；静态前缀优先提示词编排在真实工作区实现 **79%** 跨轮 KV 缓存命中率（单会话最高 95%–98%）；常规待机 `corpdock-server` 仅 **`26.2 MiB`**（6 容器总内存 **`707–855 MiB`**）；全栈自动化验证升级至 **236 项**零残留 E2E 冒烟与 **108 项**前端原生单测 + Go 全包 `-race` 竞态单测。
