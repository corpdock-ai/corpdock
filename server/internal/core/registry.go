package core

import "fmt"

// Registry manages all active pluggable drivers selected by configuration.
type Registry struct {
	Agent      AgentEngine
	Sandbox    SandboxRuntime
	Knowledge  KnowledgeEngine
	Parser     DocParser
	Embedding  EmbeddingProvider
	Storage    ObjectStore
	Chunker    ChunkingStrategy
	Reranker   Reranker
	Multimodal MultimodalProcessor
	Channels   map[string]ChannelAdapter
}

func NewRegistry() *Registry {
	return &Registry{
		Channels: make(map[string]ChannelAdapter),
	}
}

func (r *Registry) RegisterChannel(ch ChannelAdapter) {
	r.Channels[ch.Name()] = ch
}

// Summary returns active driver names for diagnostics and the Admin UI.
func (r *Registry) Summary() map[string]any {
	channels := make([]string, 0, len(r.Channels))
	for name := range r.Channels {
		channels = append(channels, name)
	}
	return map[string]any{
		"agent_engine":         safeName(r.Agent),
		"sandbox_runtime":      safeName(r.Sandbox),
		"knowledge_engine":     safeName(r.Knowledge),
		"doc_parser":           safeName(r.Parser),
		"chunking_strategy":    safeName(r.Chunker),
		"reranker":             safeName(r.Reranker),
		"multimodal_processor": safeName(r.Multimodal),
		"embedding_provider":   safeName(r.Embedding),
		"object_storage":       safeName(r.Storage),
		"channels":             channels,
	}
}

func safeName(v interface{ Name() string }) string {
	if v == nil {
		return "unconfigured"
	}
	return fmt.Sprintf("%s", v.Name())
}
