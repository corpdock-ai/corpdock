# CorpDock 可插拔驱动开发指南（v0.1.200 · 10 Pluggable Interfaces）

CorpDock 的核心设计理念是 **「企业治理、安全隔离与三端融合自研做透；10 大底层 AI 与基建能力全部面向 Go Interface 开放可插拔」**。当开源社区出现更强的 Agent 框架、文档解析器、向量/图谱引擎或对象存储时，无需改写任何业务控制面与前端代码即可热替换。

---

## 一、 10 大核心接口清单

所有接口统一定义于 [server/internal/core/interfaces.go](../server/internal/core/interfaces.go)，并通过 [server/internal/core/registry.go](../server/internal/core/registry.go) 装配注入控制面。

| # | 接口名 | 默认内置驱动 | 典型替换目标 | 切换方式 |
| --- | --- | --- | --- | --- |
| 1 | `AgentEngine` | `drivers.EinoAgentEngine` | Google ADK-Go / ACP | 实现 `Run / Resume`，在 `main.go` 按 `CORPDOCK_AGENT_DRIVER` 装配 |
| 2 | `SandboxRuntime` | `drivers.DockerSandbox` | OpenSandbox / E2B / Firecracker | 实现 `Create / Exec / UploadFile / DownloadFile / ListOutputs / Destroy` |
| 3 | `KnowledgeEngine` | `drivers.PGKnowledgeEngine` | **RAGFlow / HKUDS LightRAG** | Web 设置页「检索与图谱引擎」一键配置外部端点即可生效 |
| 4 | `DocParser` | `docreader-grpc`（内置多格式文档解析服务） | **MinerU / PaddleOCR-VL / Docling** | Web 设置页「解析引擎」8 卡矩阵直接配置自部署或云 API |
| 5 | `EmbeddingProvider` | `drivers.OpenAICompatEmbedding`（内置 512 条 15m TTL Singleflight 缓存） | Ollama / vLLM / SiliconFlow / 百炼 | Web 设置页「模型管理 → Embedding」动态添加并绑定知识库（80 并发 4,000 混合压测实测 `3,364 req/s` · 零误差） |
| 6 | `ChannelAdapter` | `drivers.IMManager` + 飞书 WS / 钉钉 Stream 原生长连接 + Webhook Bridge | 飞书 / 钉钉 / 企微 / Slack / Telegram | 实现 `Start / SendText / SendFile / SendApprovalCard` 或使用内置免公网 IP 长连接与三端桥 |
| 7 | `ObjectStore` | `drivers.DynamicObjectStore` (RustFS，128 MiB 单对象保护 + SSRF/LocalRoot 边界 + Stored-XSS 沙盒 CSP) | **阿里云 OSS / 腾讯云 COS / AWS S3 / R2** | Web 设置页「存储引擎」9 大预设一键热切换 + 跨云全量迁移 |
| 8 | `ChunkingStrategy` | `drivers.AdaptiveChunker` | 自定义语义/版面分块器 | 实现 `Split(markdown, ChunkingOptions) []ChunkUnit` |
| 9 | `Reranker` | `drivers.CompositeReranker` | BGE-Reranker / Jina / Cohere / 百炼 | Web 知识库「Rerank 插件」填入端点即可启用 `Remote → LLM → Local` 级联 |
| 10 | `MultimodalProcessor` | `drivers.OpenAIMultimodalProcessor` | Qwen-VL / GPT-4o / Whisper / SenseVoice | Web 设置页「模型管理 → 视觉 / 语音」动态配置 |

---

## 二、 免改代码的热切换实战

### 1. RustFS 本地 S3 一键平滑迁移至阿里云 OSS / 腾讯云 COS / AWS S3
1. 进入 **「系统设置 → 存储引擎」**，选择目标云厂商预设（如阿里云 OSS），填入 Endpoint、Bucket、AccessKey、SecretKey。
2. 点击 **「连通探针测试」** 验证 `Put → Stat → Get → Delete` 读写闭环。
3. 点击 **「跨云全量迁移」**，后台自动将历史文档原件、多模态图片与沙箱产物同步至目标云桶，并在校验通过后零重启热切换 `DynamicObjectStore`。

### 2. 切换扫描件高精度解析（MinerU / PaddleOCR-VL）
1. 进入 **「系统设置 → 解析引擎」**，在 8 引擎矩阵中填写自部署 MinerU 或 PaddleOCR-VL 地址（云服务填入加密 API Key）。
2. 在目标知识库 10 标签向导的 **「解析引擎」** 中按文件后缀绑定规则（例如 `.pdf → mineru`）。
3. 对已入库的旧 PDF 文档，无需重新上传，直接在文档列表点击 **「重解析」**（`POST .../reparse`），系统自动从对象存储拉取原件按新引擎重新解析切片。

### 3. 接入本地私有化 Ollama（对话 + Embedding + 视觉）
在 **「系统设置 → 模型管理」** 添加自定义 OpenAI 兼容模型即可（无需修改 `.env` 重启）：
- **Base URL**：`http://host.docker.internal:11434/v1`（Linux 宿主机可用宿主机内网 IP）
- **API Key**：`ollama`
- **Model ID**：如 `qwen2.5:14b`、`bge-m3`、`qwen2.5vl:7b`

---

## 三、 编写自定义 Go 驱动示例（以 `SandboxRuntime` 为例）

```go
package drivers

import (
    "context"
    "io"
    "github.com/corpdock-ai/corpdock/server/internal/core"
)

type MyCustomSandbox struct{ endpoint string }

func (s *MyCustomSandbox) Name() string { return "my-custom-sandbox" }
func (s *MyCustomSandbox) Create(ctx context.Context, sessionID, image string) (string, error) { /* ... */ return "", nil }
func (s *MyCustomSandbox) Exec(ctx context.Context, runtimeID string, cmd []string) (core.ExecResult, error) { /* ... */ return core.ExecResult{}, nil }
func (s *MyCustomSandbox) UploadFile(ctx context.Context, runtimeID, remotePath string, content io.Reader) error { return nil }
func (s *MyCustomSandbox) DownloadFile(ctx context.Context, runtimeID, remotePath string) (io.ReadCloser, error) { return nil, nil }
func (s *MyCustomSandbox) ListOutputs(ctx context.Context, runtimeID string) ([]string, error) { return nil, nil }
func (s *MyCustomSandbox) Destroy(ctx context.Context, runtimeID string) error { return nil }
```

在 `server/cmd/corpdock/main.go` 中根据 `cfg.SandboxDriver` 注册实例化并赋值给 `reg.Sandbox`，即可自动获得全套 33 工具沙箱调用、审计日志、超时保护与前端产物下载能力。
