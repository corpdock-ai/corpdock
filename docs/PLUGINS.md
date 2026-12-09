# CorpDock 可插拔扩展开发指南（Pluggable Drivers）

CorpDock 的核心原则是 **「企业治理与三端融合自研做透，6 大底层能力全部面向 Go Interface 开放可插拔」**。当市面上出现更强的开源 Agent 引擎、隔离沙箱或文档解析模型时，无需改动任何业务层与前端代码。

## 6 大核心接口位置

全部接口定义位于 [server/internal/core/interfaces.go](../server/internal/core/interfaces.go)，由 [server/internal/core/registry.go](../server/internal/core/registry.go) 统一装配。

| 接口 | 默认内置实现 | 替换步骤（只需 2 步） |
| --- | --- | --- |
| `AgentEngine` | `drivers.EinoAgentEngine` (`CloudWeGo Eino`) | 实现 `Run / Resume` → 在 `main.go` 按 `CORPDOCK_AGENT_DRIVER` 注册（如 `acp` 连 Claude Code/Pi 容器） |
| `SandboxRuntime` | `drivers.DockerSandbox` (`Docker SDK`) | 实现 `Create / Exec / UploadFile / DownloadFile / ListOutputs / Destroy` → 替换为 `OpenSandbox` 或 `E2B` |
| `KnowledgeEngine` | `drivers.PGKnowledgeEngine` (`PG pgvector`) | 实现 `IndexMarkdown / Search` → 替换为 `LightRAG` 或 `RAGFlow` HTTP Adapter |
| `DocParser` | `drivers.PluggableDocParser` (`MarkItDown`) | 实现 `ParseToMarkdown` → 直接配 `CORPDOCK_PARSER_DRIVER=mineru` 与 `DOC_PARSER_ENDPOINT` 即可走 HTTP Sidecar |
| `EmbeddingProvider` | `drivers.OpenAICompatEmbedding` (`BGE-M3`) | 实现 `Dimensions / Embed` → 支持任意 OpenAI 兼容接口（硅基流动 / 百炼 / Ollama / vLLM） |
| `ChannelAdapter` | 预留 `feishu / dingtalk / wecom` 长连接槽位 | 实现 `Start / SendText / SendFile / SendApprovalCard` → 在 `reg.RegisterChannel(...)` 注册即生效 |

## 快速切换示例：把 MarkItDown 切换为 MinerU 扫描件 OCR 解析

1. 独立启动 `MinerU` 或 `Docling` HTTP 解析容器（如监听 `http://mineru:8000/parse`）。
2. 在 `.env` 或前端「企业控制台 → 模块空间」切换：
   ```env
   CORPDOCK_PARSER_DRIVER=mineru
   DOC_PARSER_ENDPOINT=http://mineru:8000/parse
   ```
3. 此后所有新上传的企业 PDF / 财报表格将自动路由至 MinerU 输出高精度 Markdown 表格并入库 PostgreSQL。

## 快速切换示例：对接本地私有化 Ollama Embedding

```env
CORPDOCK_EMBEDDING_DRIVER=ollama
EMBEDDING_BASE_URL=http://host.docker.internal:11434/v1
EMBEDDING_API_KEY=ollama
EMBEDDING_MODEL=bge-m3
EMBEDDING_DIMENSIONS=1024
```
