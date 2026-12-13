package core

import (
	"context"
	"io"
	"time"
)

// EventType identifies streaming events emitted during an autonomous Agent run.
type EventType string

const (
	EventThinking         EventType = "thinking"
	EventThinkingDelta    EventType = "thinking_delta"
	EventToolCall         EventType = "tool_call"
	EventToolResult       EventType = "tool_result"
	EventApprovalRequired EventType = "approval_required"
	EventArtifact         EventType = "artifact"
	EventMessage          EventType = "message"
	EventMessageDelta     EventType = "message_delta"
	EventDone             EventType = "done"
	EventError            EventType = "error"
)

// AgentEvent is the unified event envelope streamed to Web SSE and IM channels.
type AgentEvent struct {
	Type      EventType      `json:"type"`
	Content   string         `json:"content,omitempty"`
	Metadata  map[string]any `json:"metadata,omitempty"`
	Timestamp time.Time      `json:"timestamp"`
}

// RunRequest represents a user task submitted from Web or Feishu/DingTalk/WeCom.
type RunRequest struct {
	SessionID           string
	AgentID             string
	ModelProviderID     string
	UserID              string
	DepartmentID        string
	Channel             string // web | feishu | dingtalk | wecom
	Prompt              string
	Attachments         []string
	ImageKeys           []string
	ImageURLs           []string
	ScopedKBIDs         []string
	ScopedDocIDs        []string
	PreferredSkillSlugs []string
	PermissionMode      string // default_safe | confirm_writes | plan_only | full_access
	ThinkingEffort      string // auto | low | high
	EnableWebSearch     *bool
	MaxStepsOverride    int // optional per-run iteration ceiling override (e.g. "continue +5 steps", clamped 2..30)
}

// 1. AgentEngine abstracts the autonomous Agent Loop (default: CloudWeGo Eino; swappable: ADK-Go, ACP).
type AgentEngine interface {
	Name() string
	Run(ctx context.Context, req RunRequest) (<-chan AgentEvent, error)
	Resume(ctx context.Context, checkpointID string, approved bool, reviewerID string) (<-chan AgentEvent, error)
}

// ExecResult captures command output inside an isolated sandbox.
type ExecResult struct {
	ExitCode int
	Stdout   string
	Stderr   string
}

// 2. SandboxRuntime abstracts isolated execution (default: Docker SDK; swappable: OpenSandbox, E2B).
type SandboxRuntime interface {
	Name() string
	Create(ctx context.Context, sessionID string, image string) (runtimeID string, err error)
	Exec(ctx context.Context, runtimeID string, cmd []string) (ExecResult, error)
	UploadFile(ctx context.Context, runtimeID string, remotePath string, content io.Reader) error
	DownloadFile(ctx context.Context, runtimeID string, remotePath string) (io.ReadCloser, error)
	ListOutputs(ctx context.Context, runtimeID string) ([]string, error)
	Destroy(ctx context.Context, runtimeID string) error
}

// KnowledgeHit is a permission-scoped retrieval chunk.
type KnowledgeHit struct {
	DocumentID string
	Title      string
	Content    string
	Score      float64
}

// 3. KnowledgeEngine abstracts enterprise RAG with department RBAC (default: PG pgvector; swappable: LightRAG, RAGFlow).
type KnowledgeEngine interface {
	Name() string
	IndexMarkdown(ctx context.Context, kbID string, docID string, markdown string, deptIDs []string) error
	Search(ctx context.Context, query string, userDeptIDs []string, topK int) ([]KnowledgeHit, error)
}

// 4. DocParser abstracts office/PDF to Markdown parsing (default: WeKnora DocReader MIT gRPC; swappable: MinerU, Docling).
type DocParser interface {
	Name() string
	ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error)
}

// 5. EmbeddingProvider abstracts text vectorization (default: OpenAI-compatible API; swappable: BGE-M3, Qwen, Ollama).
type EmbeddingProvider interface {
	Name() string
	Dimensions() int
	Embed(ctx context.Context, texts []string) ([][]float32, error)
}

// ApprovalCard defines an interactive human-in-the-loop approval prompt sent to IM or Web.
type ApprovalCard struct {
	ApprovalID  string
	Title       string
	Description string
	ActionName  string
	RequesterID string
}

// 6. ChannelAdapter abstracts Feishu / DingTalk / WeCom long-connection channels.
type ChannelAdapter interface {
	Name() string
	Start(ctx context.Context) error
	SendText(ctx context.Context, chatID string, text string) error
	SendFile(ctx context.Context, chatID string, filename string, content io.Reader) error
	SendApprovalCard(ctx context.Context, approverID string, card ApprovalCard) error
}

// ObjectMeta describes a stored binary object in local S3 (RustFS/MinIO) or cloud OSS/COS/S3/R2.
type ObjectMeta struct {
	Key          string    `json:"key"`
	Size         int64     `json:"size"`
	ContentType  string    `json:"content_type"`
	ETag         string    `json:"etag,omitempty"`
	LastModified time.Time `json:"last_modified"`
	Provider     string    `json:"provider,omitempty"`
}

// 7. ObjectStore abstracts S3-compatible object storage (default: RustFS Apache-2.0; swappable: AWS S3, Aliyun OSS, Tencent COS, MinIO, R2, Local).
type ObjectStore interface {
	Name() string
	Provider() string
	Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (ObjectMeta, error)
	Get(ctx context.Context, key string) (io.ReadCloser, ObjectMeta, error)
	Delete(ctx context.Context, key string) error
	List(ctx context.Context, prefix string, maxKeys int) ([]ObjectMeta, error)
	Stat(ctx context.Context, key string) (ObjectMeta, error)
	HealthCheck(ctx context.Context) error
}

// ChunkUnit represents a single flat, parent, or child chunk emitted by a pluggable ChunkingStrategy.
type ChunkUnit struct {
	Index         int            `json:"index"`
	ParentIndex   int            `json:"parent_index"` // -1 when flat or itself a parent chunk
	ChunkType     string         `json:"chunk_type"`   // text | parent | child | image | question
	HeadingPath   string         `json:"heading_path"`
	ContextHeader string         `json:"context_header,omitempty"`
	Content       string         `json:"content"`
	Metadata      map[string]any `json:"metadata,omitempty"`
}

// ChunkingOptions configures WeKnora-grade multi-strategy + parent-child + contextual chunking.
type ChunkingOptions struct {
	Strategy            string   `json:"strategy"` // auto | heading | heuristic | fixed
	ChunkSize           int      `json:"chunk_size"`
	ChunkOverlap        int      `json:"chunk_overlap"`
	Separators          []string `json:"separators,omitempty"`
	EnableParentChild   bool     `json:"enable_parent_child"`
	ParentChunkSize     int      `json:"parent_chunk_size"`
	ChildChunkSize      int      `json:"child_chunk_size"`
	PreserveTables      bool     `json:"preserve_tables"`
	EnableContextPrefix bool     `json:"enable_context_prefix"`
	DocTitle            string   `json:"doc_title,omitempty"`
	DocSummary          string   `json:"doc_summary,omitempty"`
}

// 8. ChunkingStrategy abstracts pluggable document segmentation (auto / heading / heuristic / fixed / parent-child).
type ChunkingStrategy interface {
	Name() string
	Split(markdown string, opts ChunkingOptions) []ChunkUnit
}

// RerankCandidate is a retrieval passage passed to a pluggable Reranker.
type RerankCandidate struct {
	ID             string  `json:"id"`
	Text           string  `json:"text"`
	RetrievalScore float64 `json:"retrieval_score"`
	ChunkType      string  `json:"chunk_type,omitempty"`
	IsFAQ          bool    `json:"is_faq,omitempty"`
}

// RerankScore represents a single scored candidate returned by a pluggable Reranker.
type RerankScore struct {
	Index          int     `json:"index"`
	ModelScore     float64 `json:"model_score"`
	CompositeScore float64 `json:"composite_score"`
}

// 9. Reranker abstracts cross-encoder, LLM listwise, and composite heuristic reranking.
type Reranker interface {
	Name() string
	Rerank(ctx context.Context, query string, candidates []RerankCandidate) ([]RerankScore, error)
}

// ParsedImageAsset represents an image extracted during parsing or uploaded directly.
type ParsedImageAsset struct {
	Filename    string `json:"filename"`
	MimeType    string `json:"mime_type"`
	ObjectKey   string `json:"object_key"`
	PublicURL   string `json:"public_url"`
	OriginalRef string `json:"original_ref,omitempty"`
	Caption     string `json:"caption,omitempty"`
	OCRText     string `json:"ocr_text,omitempty"`
	Data        []byte `json:"-"`
}

// 10. MultimodalProcessor abstracts pluggable VLM image understanding (caption+OCR) and Audio ASR transcription.
type MultimodalProcessor interface {
	Name() string
	DescribeImage(ctx context.Context, vlmModelID string, mimeType string, imgBytes []byte, pipeline string, customPrompt string) (caption string, ocrText string, err error)
	TranscribeAudio(ctx context.Context, asrModelID string, filename string, audioBytes []byte, language string, prompt string) (transcript string, err error)
}
