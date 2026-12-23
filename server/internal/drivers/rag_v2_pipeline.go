package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ==================== 1. KB V2.0 FULL CONFIGURATION TYPES ====================

type KBChunkingConfig struct {
	Strategy            string   `json:"strategy"` // auto | heading | heuristic | fixed
	ChunkSize           int      `json:"chunk_size"`
	ChunkOverlap        int      `json:"chunk_overlap"`
	Separators          []string `json:"separators"`
	EnableParentChild   bool     `json:"enable_parent_child"`
	ParentChunkSize     int      `json:"parent_chunk_size"`
	ChildChunkSize      int      `json:"child_chunk_size"`
	PreserveTables      bool     `json:"preserve_tables"`
	EnableContextPrefix bool     `json:"enable_context_prefix"`
}

type KBImageConfig struct {
	Enabled         bool   `json:"enabled"`
	Pipeline        string `json:"pipeline"` // smart_vlm_ocr | vlm_caption | ocr_only
	VLMModelID      string `json:"vlm_model_id"`
	CustomPrompt    string `json:"custom_prompt"`
	MaxImagesPerDoc int    `json:"max_images_per_doc"`
}

type KBAudioConfig struct {
	Enabled    bool   `json:"enabled"`
	ASRModelID string `json:"asr_model_id"`
	Language   string `json:"language"`
	Prompt     string `json:"prompt"`
}

type KBGraphConfig struct {
	Enabled             bool     `json:"enabled"`
	AutoExtractOnUpload bool     `json:"auto_extract_on_upload"`
	Mode                string   `json:"mode"` // llm | rule
	EntityTypes         []string `json:"entity_types"`
	RelationTypes       []string `json:"relation_types"`
	CustomInstructions  string   `json:"custom_instructions"`
	MaxHops             int      `json:"max_hops"`
	AutoFuse            bool     `json:"auto_fuse"`
}

type KBAdvancedConfig struct {
	EnableQuestionGen    bool    `json:"enable_question_gen"`
	QuestionCount        int     `json:"question_count"`
	QuestionInstructions string  `json:"question_instructions"`
	EnableHyDE           bool    `json:"enable_hyde"`
	EnableQueryExpansion bool    `json:"enable_query_expansion"`
	EnableParentResolve  bool    `json:"enable_parent_resolve"`
	EnableNeighborExpand bool    `json:"enable_neighbor_expand"`
	RerankMode           string  `json:"rerank_mode"` // auto | remote | llm | local | off
	RerankThreshold      float64 `json:"rerank_threshold"`
	WikiBoostFactor      float64 `json:"wiki_boost_factor"`
}

type KBFullConfig struct {
	ID                string
	Name              string
	KBType            string
	IndexRAG          bool
	IndexWiki         bool
	EmbeddingModelID  string
	LLMModelID        string
	RerankModelID     string
	VLMModelID        string
	ASRModelID        string
	ParserEngineRules []ParserEngineRule
	Chunking          KBChunkingConfig
	ImageProcessing   KBImageConfig
	AudioProcessing   KBAudioConfig
	Graph             KBGraphConfig
	Advanced          KBAdvancedConfig
}

func DefaultKBFullConfig() KBFullConfig {
	return KBFullConfig{
		KBType:   "document",
		IndexRAG: true,
		Chunking: KBChunkingConfig{
			Strategy:            "auto",
			ChunkSize:           600,
			ChunkOverlap:        100,
			Separators:          []string{"\n\n", "\n", "。", "！", "？"},
			EnableParentChild:   false,
			ParentChunkSize:     2400,
			ChildChunkSize:      400,
			PreserveTables:      true,
			EnableContextPrefix: true,
		},
		ImageProcessing: KBImageConfig{
			Enabled:         true,
			Pipeline:        "smart_vlm_ocr",
			MaxImagesPerDoc: 18,
		},
		AudioProcessing: KBAudioConfig{
			Enabled:  false,
			Language: "zh",
		},
		Graph: KBGraphConfig{
			Enabled:       true,
			Mode:          "llm",
			EntityTypes:   []string{"组织/部门", "人物/角色", "制度/规范", "流程/审批", "金额/标准", "系统/工具", "风险条款", "文档"},
			RelationTypes: []string{"属于", "负责", "审批", "适用于", "限制", "触发", "包含", "关联"},
			MaxHops:       2,
			AutoFuse:      true,
		},
		Advanced: KBAdvancedConfig{
			QuestionCount:        3,
			EnableQueryExpansion: true,
			EnableParentResolve:  true,
			EnableNeighborExpand: true,
			RerankMode:           "auto",
			RerankThreshold:      0.2,
			WikiBoostFactor:      1.3,
		},
	}
}

func (p *PGKnowledgeEngine) LoadKBConfig(ctx context.Context, kbID string) KBFullConfig {
	cfg := DefaultKBFullConfig()
	cfg.ID = kbID
	if p == nil || p.store == nil || strings.TrimSpace(kbID) == "" {
		return cfg
	}
	var rulesRaw, chkRaw, imgRaw, audRaw, grpRaw, advRaw json.RawMessage
	var cSize, cOverlap int
	err := p.store.Pool.QueryRow(ctx, `
		SELECT name, COALESCE(kb_type,'document'), COALESCE(index_rag,TRUE), COALESCE(index_wiki,FALSE),
		       COALESCE(embedding_model_id,''), COALESCE(llm_model_id,''), COALESCE(rerank_model_id,''),
		       COALESCE(vlm_model_id,''), COALESCE(asr_model_id,''),
		       chunk_size, chunk_overlap,
		       COALESCE(parser_engine_rules,'[]'::jsonb), COALESCE(chunking_config,'{}'::jsonb),
		       COALESCE(image_processing_config,'{}'::jsonb), COALESCE(audio_processing_config,'{}'::jsonb),
		       COALESCE(graph_config,'{}'::jsonb), COALESCE(advanced_config,'{}'::jsonb)
		FROM knowledge_bases WHERE id=$1
	`, kbID).Scan(&cfg.Name, &cfg.KBType, &cfg.IndexRAG, &cfg.IndexWiki,
		&cfg.EmbeddingModelID, &cfg.LLMModelID, &cfg.RerankModelID, &cfg.VLMModelID, &cfg.ASRModelID,
		&cSize, &cOverlap, &rulesRaw, &chkRaw, &imgRaw, &audRaw, &grpRaw, &advRaw)
	if err != nil {
		return cfg
	}
	if len(rulesRaw) > 2 {
		_ = json.Unmarshal(rulesRaw, &cfg.ParserEngineRules)
	}
	if len(chkRaw) > 2 {
		_ = json.Unmarshal(chkRaw, &cfg.Chunking)
	}
	if cfg.Chunking.ChunkSize < 100 && cSize >= 100 {
		cfg.Chunking.ChunkSize = cSize
	}
	if cfg.Chunking.ChunkOverlap == 0 && cOverlap > 0 {
		cfg.Chunking.ChunkOverlap = cOverlap
	}
	if len(imgRaw) > 2 {
		_ = json.Unmarshal(imgRaw, &cfg.ImageProcessing)
	}
	if cfg.ImageProcessing.VLMModelID == "" {
		cfg.ImageProcessing.VLMModelID = cfg.VLMModelID
	}
	if len(audRaw) > 2 {
		_ = json.Unmarshal(audRaw, &cfg.AudioProcessing)
	}
	if cfg.AudioProcessing.ASRModelID == "" {
		cfg.AudioProcessing.ASRModelID = cfg.ASRModelID
	}
	if len(grpRaw) > 2 {
		_ = json.Unmarshal(grpRaw, &cfg.Graph)
	}
	if len(advRaw) > 2 {
		_ = json.Unmarshal(advRaw, &cfg.Advanced)
	}
	return cfg
}

// ==================== 2. PLUGGABLE COMPOSITE RERANKER (REMOTE + LLM LISTWISE + LOCAL) ====================

// CompositeReranker implements core.Reranker with 3 pluggable backends:
//  1. Remote Cross-Encoder API (BGE-Reranker-v2-M3 / Qwen3-Reranker / Jina / Cohere / SiliconFlow)
//  2. Zero-Sidecar LLM Listwise Reranker (via active fast Chat LLM)
//  3. Zero-Latency Local Composite Reranker (exact-match + Chinese bigram overlap + heading + retrieval fusion)
type CompositeReranker struct {
	Store *db.Store
	Vault *crypto.Vault
}

func NewCompositeReranker(store *db.Store, vault *crypto.Vault) *CompositeReranker {
	return &CompositeReranker{Store: store, Vault: vault}
}

func (r *CompositeReranker) Name() string {
	return "composite-reranker (Remote Cross-Encoder / LLM Listwise / Local Hybrid)"
}

// Rerank satisfies core.Reranker using automatic priority (Remote -> Local Composite).
func (r *CompositeReranker) Rerank(ctx context.Context, query string, candidates []core.RerankCandidate) ([]core.RerankScore, error) {
	scores, _, err := r.RerankWithMode(ctx, query, candidates, "auto", "", "")
	return scores, err
}

// RerankWithMode runs the chosen rerank mode and returns scores plus the actual driver label used.
func (r *CompositeReranker) RerankWithMode(
	ctx context.Context,
	query string,
	candidates []core.RerankCandidate,
	mode string,
	rerankModelID string,
	chatModelID string,
) (scores []core.RerankScore, driverUsed string, err error) {
	if len(candidates) == 0 {
		return nil, "none", nil
	}
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "off" || mode == "none" {
		out := make([]core.RerankScore, len(candidates))
		for i, c := range candidates {
			out[i] = core.RerankScore{Index: i, ModelScore: c.RetrievalScore, CompositeScore: c.RetrievalScore}
		}
		return out, "off", nil
	}

	// 1. Try Remote Cross-Encoder API when mode == "remote", "api", "auto", or empty
	if mode == "remote" || mode == "api" || mode == "auto" || mode == "" {
		if baseURL, apiKey, modelName, ok := r.resolveRemoteRerankModel(ctx, rerankModelID); ok {
			if apiScores, rErr := callRemoteRerankScores(ctx, baseURL, apiKey, modelName, query, candidates); rErr == nil && len(apiScores) > 0 {
				return blendCompositeScores(candidates, apiScores, 0.65), "remote:" + modelName, nil
			} else if rErr != nil {
				log.Printf("[rerank] remote rerank (%s) failed: %v; falling back to local-composite", modelName, rErr)
			}
		}
	}

	// 2. Try Zero-Sidecar LLM Listwise Reranker when explicitly requested (mode == "llm")
	if mode == "llm" {
		if baseURL, apiKey, modelName, ok := r.resolveChatModelForRerank(ctx, chatModelID); ok {
			if llmScores, lErr := callLLMListwiseRerank(ctx, baseURL, apiKey, modelName, query, candidates); lErr == nil && len(llmScores) > 0 {
				return blendCompositeScores(candidates, llmScores, 0.60), "llm-listwise:" + modelName, nil
			}
		}
	}

	// 3. Always-available Zero-Latency Local Composite Reranker (IDF-weighted lexical + Chinese bigram + word-boundary precision)
	localScores := computeLocalRerankScores(query, candidates)
	return blendCompositeScores(candidates, localScores, 0.35), "local-composite", nil
}

func (r *CompositeReranker) resolveRemoteRerankModel(ctx context.Context, explicitID string) (baseURL, apiKey, modelID string, ok bool) {
	if r == nil || r.Store == nil || r.Vault == nil {
		return "", "", "", false
	}
	// Check explicit model_providers ID first
	if strings.TrimSpace(explicitID) != "" {
		var enc string
		if err := r.Store.Pool.QueryRow(ctx,
			`SELECT base_url, api_key_encrypted, model_id FROM model_providers WHERE id=$1 AND enabled=TRUE`,
			strings.TrimSpace(explicitID)).Scan(&baseURL, &enc, &modelID); err == nil {
			if dec, err := r.Vault.Decrypt(enc); err == nil && dec != "" {
				return baseURL, dec, modelID, true
			}
		}
	}
	// Check any enabled rerank model in model_providers with API key
	var enc string
	if err := r.Store.Pool.QueryRow(ctx, `
		SELECT base_url, api_key_encrypted, model_id
		FROM model_providers
		WHERE enabled=TRUE AND model_type='rerank' AND api_key_encrypted <> ''
		ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1
	`).Scan(&baseURL, &enc, &modelID); err == nil {
		if dec, err := r.Vault.Decrypt(enc); err == nil && dec != "" {
			return baseURL, dec, modelID, true
		}
	}
	// Fallback to legacy rag_plugins config
	var raw json.RawMessage
	if err := r.Store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='rag_plugins'`).Scan(&raw); err == nil && len(raw) > 0 {
		var plug RAGPluginSettings
		if json.Unmarshal(raw, &plug) == nil && plug.RerankEnabled && plug.RerankAPIKeyEncrypted != "" {
			if dec, err := r.Vault.Decrypt(plug.RerankAPIKeyEncrypted); err == nil && dec != "" && plug.RerankBaseURL != "" {
				return plug.RerankBaseURL, dec, plug.RerankModel, true
			}
		}
	}
	return "", "", "", false
}

func (r *CompositeReranker) resolveChatModelForRerank(ctx context.Context, explicitID string) (baseURL, apiKey, modelID string, ok bool) {
	if r == nil || r.Store == nil || r.Vault == nil {
		return "", "", "", false
	}
	if strings.TrimSpace(explicitID) != "" {
		var enc string
		if err := r.Store.Pool.QueryRow(ctx,
			`SELECT base_url, api_key_encrypted, model_id FROM model_providers WHERE id=$1 AND enabled=TRUE`,
			strings.TrimSpace(explicitID)).Scan(&baseURL, &enc, &modelID); err == nil {
			if dec, err := r.Vault.Decrypt(enc); err == nil && dec != "" {
				return baseURL, dec, modelID, true
			}
		}
	}
	var enc string
	if err := r.Store.Pool.QueryRow(ctx, `
		SELECT base_url, api_key_encrypted, model_id
		FROM model_providers
		WHERE enabled=TRUE AND model_type='chat' AND api_key_encrypted <> ''
		ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1
	`).Scan(&baseURL, &enc, &modelID); err == nil {
		if dec, err := r.Vault.Decrypt(enc); err == nil && dec != "" {
			return baseURL, dec, modelID, true
		}
	}
	return "", "", "", false
}

var (
	reRerankDataURI     = regexp.MustCompile(`data:image/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+`)
	reRerankMDImg       = regexp.MustCompile(`!\[([^\]]*)\]\([^)]+\)`)
	reRerankMDLink      = regexp.MustCompile(`\[([^\]]+)\]\((?:https?://|/api/v1/storage/)[^)]+\)`)
	reRerankTableBorder = regexp.MustCompile(`(?m)^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$`)
	reRerankMultiSpace  = regexp.MustCompile(`[ \t]{2,}`)
)

// cleanTextForRerank implements WeKnora PluginRerank-style passage cleaning before sending text
// to cross-encoder rerankers (BGE-Reranker-v2-M3 / Qwen3-Reranker): strips base64 URIs, long URLs,
// and Markdown table borders while keeping link labels, headings, and document content.
func cleanTextForRerank(content string) string {
	s := reRerankDataURI.ReplaceAllString(content, "")
	s = reRerankMDImg.ReplaceAllString(s, "$1")
	s = reRerankMDLink.ReplaceAllString(s, "$1")
	s = reRerankTableBorder.ReplaceAllString(s, "")
	s = reRerankMultiSpace.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)
	if s == "" {
		s = strings.TrimSpace(content)
	}
	return truncateRuneStr(s, 1200)
}

var (
	rerankCooldownMu sync.Mutex
	rerankCooldowns  = map[string]time.Time{}
)

func checkRerankCooldown(key string) (time.Duration, bool) {
	rerankCooldownMu.Lock()
	defer rerankCooldownMu.Unlock()
	if until, ok := rerankCooldowns[key]; ok {
		if rem := time.Until(until); rem > 0 {
			return rem, true
		}
		delete(rerankCooldowns, key)
	}
	return 0, false
}

func tripRerankCooldown(key string, d time.Duration) {
	if d <= 0 {
		return
	}
	now := time.Now()
	rerankCooldownMu.Lock()
	defer rerankCooldownMu.Unlock()
	if len(rerankCooldowns) > 64 {
		for k, exp := range rerankCooldowns {
			if now.After(exp) {
				delete(rerankCooldowns, k)
			}
		}
	}
	rerankCooldowns[key] = now.Add(d)
}

func clearRerankCooldown(key string) {
	rerankCooldownMu.Lock()
	delete(rerankCooldowns, key)
	rerankCooldownMu.Unlock()
}

func callRemoteRerankScores(ctx context.Context, baseURL, apiKey, modelID, query string, candidates []core.RerankCandidate) (map[int]float64, error) {
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return nil, err
	}
	safeQuery := truncateRuneStr(strings.TrimSpace(query), 800)
	if safeQuery == "" {
		return nil, nil
	}
	endpoint := strings.TrimRight(baseURL, "/")
	if !strings.HasSuffix(endpoint, "/rerank") {
		endpoint += "/rerank"
	}
	cooldownKey := endpoint + "|" + modelID
	if rem, active := checkRerankCooldown(cooldownKey); active {
		return nil, fmt.Errorf("rerank HTTP 429 cooldown (%ds remaining)", int(rem.Seconds())+1)
	}
	docs := make([]string, len(candidates))
	for i, c := range candidates {
		d := cleanTextForRerank(c.Text)
		if d == "" {
			d = "(empty)"
		}
		docs[i] = d
	}
	payload, _ := json.Marshal(map[string]any{
		"model":            modelID,
		"query":            safeQuery,
		"documents":        docs,
		"top_n":            len(docs),
		"return_documents": false,
	})
	var raw []byte
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+apiKey)

		resp, err := rerankHTTPClient.Do(req)
		if err != nil {
			lastErr = err
			if attempt == 0 && ctx.Err() == nil {
				select {
				case <-time.After(300 * time.Millisecond):
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			return nil, lastErr
		}
		raw, _ = io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		retryAfter := strings.TrimSpace(resp.Header.Get("Retry-After"))
		statusCode := resp.StatusCode
		resp.Body.Close()
		if statusCode < 300 {
			clearRerankCooldown(cooldownKey)
			lastErr = nil
			break
		}
		if bodySnip := truncateRuneStr(strings.TrimSpace(string(raw)), 160); bodySnip != "" {
			lastErr = fmt.Errorf("rerank HTTP %d: %s", statusCode, bodySnip)
		} else {
			lastErr = fmt.Errorf("rerank HTTP %d", statusCode)
		}
		if statusCode == 429 {
			coolDur := 8 * time.Second
			if sec, err := strconv.Atoi(retryAfter); err == nil && sec > 0 {
				if sec > 30 {
					sec = 30
				}
				if time.Duration(sec)*time.Second > coolDur {
					coolDur = time.Duration(sec) * time.Second
				}
			}
			if attempt == 0 && ctx.Err() == nil && (retryAfter == "" || retryAfter == "1") {
				backoff := 400 * time.Millisecond
				if retryAfter == "1" {
					backoff = 1 * time.Second
				}
				select {
				case <-time.After(backoff):
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			tripRerankCooldown(cooldownKey, coolDur)
			return nil, lastErr
		}
		if attempt == 0 && statusCode >= 500 && ctx.Err() == nil {
			select {
			case <-time.After(400 * time.Millisecond):
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		return nil, lastErr
	}
	if lastErr != nil {
		return nil, lastErr
	}
	var parsed struct {
		Results []struct {
			Index          int     `json:"index"`
			RelevanceScore float64 `json:"relevance_score"`
			Score          float64 `json:"score"`
		} `json:"results"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil || len(parsed.Results) == 0 {
		return nil, fmt.Errorf("empty rerank results")
	}
	scores := make(map[int]float64, len(parsed.Results))
	for _, it := range parsed.Results {
		sc := it.RelevanceScore
		if sc == 0 && it.Score > 0 {
			sc = it.Score
		}
		scores[it.Index] = clamp01(sc)
	}
	return scores, nil
}

func callLLMListwiseRerank(ctx context.Context, baseURL, apiKey, modelID, query string, candidates []core.RerankCandidate) (map[int]float64, error) {
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return nil, err
	}
	limit := min(12, len(candidates))
	var sb strings.Builder
	for i := 0; i < limit; i++ {
		fmt.Fprintf(&sb, "[%d] %s\n", i, truncateRuneStr(strings.ReplaceAll(candidates[i].Text, "\n", " "), 260))
	}
	prompt := fmt.Sprintf(`你是企业检索相关性精排裁判。根据用户查询，对每个候选段落给出 0.0~1.0 的相关性打分（1.0=直接完整回答，0.5=部分相关，0.0=无关）。
严格只输出 JSON 数组，例如 [{"i":0,"s":0.92},{"i":1,"s":0.15}]，不要任何多余说明。

查询：%s

候选段落：
%s`, query, sb.String())

	payload, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.0,
		"max_tokens":  350,
		"messages":    []map[string]string{{"role": "user", "content": prompt}},
	})
	endpoint := strings.TrimRight(baseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := ragAuxHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("llm rerank HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &parsed) != nil || len(parsed.Choices) == 0 {
		return nil, fmt.Errorf("invalid llm rerank response")
	}
	txt := strings.TrimSpace(parsed.Choices[0].Message.Content)
	if strings.HasPrefix(txt, "```") {
		txt = strings.TrimPrefix(txt, "```json")
		txt = strings.TrimPrefix(txt, "```")
		txt = strings.TrimSuffix(txt, "```")
		txt = strings.TrimSpace(txt)
	}
	var items []struct {
		I int     `json:"i"`
		S float64 `json:"s"`
	}
	if err := json.Unmarshal([]byte(txt), &items); err != nil || len(items) == 0 {
		return nil, fmt.Errorf("parse llm rerank json failed")
	}
	scores := make(map[int]float64, len(items))
	for _, it := range items {
		if it.I >= 0 && it.I < len(candidates) {
			scores[it.I] = clamp01(it.S)
		}
	}
	return scores, nil
}

// computeLocalRerankScores scores passages locally via Chinese character-bigram Dice + keyword coverage + exact phrase match.
// matchesQueryToken performs boundary-aware matching for short ASCII tokens (<=4 chars like "TET", "DNA", "AMD")
// so short acronyms never falsely match inside unrelated words (e.g. "tet" inside "state" or "strategy"),
// while still matching numbered gene/model/standard families (e.g. "tet" -> "tet1"/"tet2", "gpt" -> "gpt4", "iso" -> "iso9001").
func matchesQueryToken(textLower, tokLower string) bool {
	if tokLower == "" {
		return false
	}
	asciiOnly := true
	allLetters := len(tokLower) >= 2
	for i := 0; i < len(tokLower); i++ {
		b := tokLower[i]
		if b >= 0x80 {
			asciiOnly = false
			break
		}
		if b < 'a' || b > 'z' {
			allLetters = false
		}
	}
	if !asciiOnly || len(tokLower) > 4 {
		return strings.Contains(textLower, tokLower)
	}
	isWordChar := func(b byte) bool {
		return (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9')
	}
	isDigit := func(b byte) bool {
		return b >= '0' && b <= '9'
	}
	start := 0
	for {
		idx := strings.Index(textLower[start:], tokLower)
		if idx < 0 {
			return false
		}
		abs := start + idx
		leftOK := abs == 0 || !isWordChar(textLower[abs-1])
		end := abs + len(tokLower)
		rightOK := end >= len(textLower) || !isWordChar(textLower[end]) || (allLetters && isDigit(textLower[end]))
		if leftOK && rightOK {
			return true
		}
		start = abs + 1
		if start >= len(textLower) {
			return false
		}
	}
}

func computeLocalRerankScores(query string, candidates []core.RerankCandidate) map[int]float64 {
	qLower := strings.ToLower(strings.TrimSpace(query))
	qTokens := extractBigramsAndWords(qLower)
	qTermsRaw := extractKeywords(qLower)
	qTerms := make([]string, 0, len(qTermsRaw))
	for _, t := range qTermsRaw {
		if tl := strings.ToLower(strings.TrimSpace(t)); tl != "" {
			qTerms = append(qTerms, tl)
		}
	}
	scores := make(map[int]float64, len(candidates))
	nDocs := len(candidates)
	if nDocs == 0 {
		return scores
	}

	candLower := make([]string, nDocs)
	for i, c := range candidates {
		candLower[i] = strings.ToLower(c.Text)
	}

	// Compute corpus-local Robertson/Lucene IDF weights across the candidate pool
	// so rare domain entities (e.g. MDA5, colchicine, SLA codes, model numbers) dominate over generic boilerplate words.
	termIDF := make([]float64, len(qTerms))
	totalTermIDF := 0.0
	for ti, term := range qTerms {
		df := 0
		for _, txt := range candLower {
			if matchesQueryToken(txt, term) {
				df++
			}
		}
		idf := math.Log(1.0 + (float64(nDocs-df)+0.5)/(float64(df)+0.5))
		if idf < 0.05 {
			idf = 0.05
		}
		termIDF[ti] = idf
		totalTermIDF += idf
	}

	tokList := make([]string, 0, len(qTokens))
	tokIDF := make([]float64, 0, len(qTokens))
	totalTokIDF := 0.0
	for tok := range qTokens {
		df := 0
		for _, txt := range candLower {
			if matchesQueryToken(txt, tok) {
				df++
			}
		}
		idf := math.Log(1.0 + (float64(nDocs-df)+0.5)/(float64(df)+0.5))
		if idf < 0.05 {
			idf = 0.05
		}
		tokList = append(tokList, tok)
		tokIDF = append(tokIDF, idf)
		totalTokIDF += idf
	}

	for i, c := range candidates {
		tLower := candLower[i]
		if qLower == "" || tLower == "" {
			scores[i] = c.RetrievalScore
			continue
		}
		exactBonus := 0.0
		if strings.Contains(tLower, qLower) {
			exactBonus = 0.35
		}
		termCov := 0.0
		if totalTermIDF > 0 {
			hitW := 0.0
			for ti, term := range qTerms {
				if matchesQueryToken(tLower, term) {
					hitW += termIDF[ti]
				}
			}
			termCov = hitW / totalTermIDF
		}
		bigramSim := 0.0
		if totalTokIDF > 0 {
			hitW := 0.0
			for ti, tok := range tokList {
				if matchesQueryToken(tLower, tok) {
					hitW += tokIDF[ti]
				}
			}
			bigramSim = hitW / totalTokIDF
		}
		sc := clamp01(0.50*termCov + 0.35*bigramSim + exactBonus)
		scores[i] = sc
	}
	return scores
}

func extractBigramsAndWords(s string) map[string]struct{} {
	out := map[string]struct{}{}
	runes := []rune(s)
	var word []rune
	flushWord := func() {
		if len(word) >= 2 {
			out[string(word)] = struct{}{}
		}
		word = nil
	}
	var cjk []rune
	for _, r := range runes {
		if unicode.Is(unicode.Han, r) {
			flushWord()
			cjk = append(cjk, r)
		} else if unicode.IsLetter(r) || unicode.IsDigit(r) {
			if len(cjk) >= 2 {
				for i := 0; i < len(cjk)-1; i++ {
					out[string(cjk[i:i+2])] = struct{}{}
				}
			}
			cjk = nil
			word = append(word, unicode.ToLower(r))
		} else {
			flushWord()
			if len(cjk) >= 2 {
				for i := 0; i < len(cjk)-1; i++ {
					out[string(cjk[i:i+2])] = struct{}{}
				}
			}
			cjk = nil
		}
	}
	flushWord()
	if len(cjk) >= 2 {
		for i := 0; i < len(cjk)-1; i++ {
			out[string(cjk[i:i+2])] = struct{}{}
		}
	}
	return out
}

func blendCompositeScores(candidates []core.RerankCandidate, modelScores map[int]float64, modelWeight float64) []core.RerankScore {
	retWeight := 1.0 - modelWeight
	out := make([]core.RerankScore, 0, len(candidates))
	for i, c := range candidates {
		ms, has := modelScores[i]
		if !has {
			ms = c.RetrievalScore
		}
		comp := clamp01(modelWeight*ms + retWeight*clamp01(c.RetrievalScore))
		out = append(out, core.RerankScore{
			Index:          i,
			ModelScore:     ms,
			CompositeScore: comp,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].CompositeScore > out[j].CompositeScore
	})
	return out
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// ==================== 3. HYDE + PARENT-CHILD RESOLUTION + WIKI BOOST + V2 INDEXING ====================

// GenerateHyDEPassage produces a short hypothetical enterprise document excerpt for vague/short queries.
func (p *PGKnowledgeEngine) GenerateHyDEPassage(ctx context.Context, query string, preferredLLMModelID string) (string, bool) {
	if len([]rune(strings.TrimSpace(query))) == 0 || len([]rune(query)) > 240 {
		return "", false
	}
	var baseURL, apiKey, modelID string
	var ok bool
	if preferredLLMModelID != "" && p.store != nil && p.vault != nil {
		var enc string
		if err := p.store.Pool.QueryRow(ctx, `SELECT base_url, api_key_encrypted, model_id FROM model_providers WHERE id=$1 AND enabled=TRUE`, preferredLLMModelID).
			Scan(&baseURL, &enc, &modelID); err == nil {
			if dec, err := p.vault.Decrypt(enc); err == nil && dec != "" {
				apiKey, ok = dec, true
			}
		}
	}
	if !ok {
		baseURL, apiKey, modelID, ok = p.resolveActiveChatModel(ctx)
	}
	if !ok || security.ValidateServiceEndpointURL(baseURL) != nil {
		return "", false
	}
	payload, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.2,
		"max_tokens":  1600,
		"messages": []map[string]string{
			{"role": "system", "content": "你正在执行 RAG HyDE 查询增强。请直接输出一段 80~120 字的假设性标准回答段落（与用户提问语言一致），仅输出段落本身，不要解释思考过程。"},
			{"role": "user", "content": query},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(baseURL, "/")+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := ragAuxHTTPClient.Do(req)
	if err != nil {
		log.Printf("[hyde] request failed (model=%s): %v", modelID, err)
		return "", false
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	if resp.StatusCode >= 300 {
		log.Printf("[hyde] non-2xx status=%d model=%s body=%s", resp.StatusCode, modelID, truncateRuneStr(string(raw), 160))
		return "", false
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content          string `json:"content"`
				ReasoningContent string `json:"reasoning_content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &out) == nil && len(out.Choices) > 0 {
		if txt := strings.TrimSpace(out.Choices[0].Message.Content); txt != "" {
			return txt, true
		}
		if rc := strings.TrimSpace(out.Choices[0].Message.ReasoningContent); rc != "" {
			r := []rune(rc)
			if len(r) > 240 {
				rc = string(r[len(r)-240:])
			}
			return strings.TrimSpace(rc), true
		}
	}
	log.Printf("[hyde] empty completion content (model=%s)", modelID)
	return "", false
}

var inlineArchivedImageURLRe = regexp.MustCompile(`/api/v1/storage/download\?key=[^)\s"]+&inline=1`)

// ResolveParentAndEnrichHits upgrades child/question/image hits to rich Parent Chunks (Small-to-Big)
// and applies WeKnora's 1.3x Wiki Boost + image metadata propagation.
func (p *PGKnowledgeEngine) ResolveParentAndEnrichHits(ctx context.Context, hits []RankedHit, wikiBoost float64) []RankedHit {
	if len(hits) == 0 || p == nil || p.store == nil {
		return hits
	}
	if wikiBoost <= 0 {
		wikiBoost = 1.3
	}
	chunkIDs := make([]string, 0, len(hits))
	for _, h := range hits {
		if h.ChunkID != "" {
			chunkIDs = append(chunkIDs, h.ChunkID)
		}
	}
	if len(chunkIDs) == 0 {
		return hits
	}

	type parentChunkMeta struct {
		chunkType     string
		parentChunkID string
		imageURL      string
		contextHeader string
	}
	extraMap := map[string]parentChunkMeta{}
	parentIDSet := map[string]struct{}{}
	rows, err := p.store.Pool.Query(ctx, `
		SELECT id, COALESCE(chunk_type,'text'), COALESCE(parent_chunk_id,''), COALESCE(image_url,''), COALESCE(context_header,'')
		FROM kb_chunks WHERE id = ANY($1::text[])
	`, chunkIDs)
	if err == nil {
		for rows.Next() {
			var id, ct, pid, img, ch string
			if rows.Scan(&id, &ct, &pid, &img, &ch) == nil {
				extraMap[id] = parentChunkMeta{chunkType: ct, parentChunkID: pid, imageURL: img, contextHeader: ch}
				if pid != "" {
					parentIDSet[pid] = struct{}{}
				}
			}
		}
		rows.Close()
	}

	parentContents := map[string]string{}
	if len(parentIDSet) > 0 {
		pids := make([]string, 0, len(parentIDSet))
		for pid := range parentIDSet {
			pids = append(pids, pid)
		}
		pRows, pErr := p.store.Pool.Query(ctx, `SELECT id, content FROM kb_chunks WHERE id = ANY($1::text[])`, pids)
		if pErr == nil {
			for pRows.Next() {
				var id, content string
				if pRows.Scan(&id, &content) == nil {
					parentContents[id] = content
				}
			}
			pRows.Close()
		}
	}

	metaMap := make(map[string]chunkResolveMeta, len(extraMap))
	for k, v := range extraMap {
		metaMap[k] = chunkResolveMeta{
			chunkType:     v.chunkType,
			parentChunkID: v.parentChunkID,
			imageURL:      v.imageURL,
			contextHeader: v.contextHeader,
		}
	}
	return resolveParentHitsWithMeta(hits, metaMap, parentContents, wikiBoost)
}

type chunkResolveMeta struct {
	chunkType     string
	parentChunkID string
	imageURL      string
	contextHeader string
}

// resolveParentHitsWithMeta performs Small-to-Big parent context swapping, wiki boost, image attachment,
// and canonical parent deduplication (preventing duplicates when multiple children OR a raw parent+child collide).
func resolveParentHitsWithMeta(hits []RankedHit, extraMap map[string]chunkResolveMeta, parentContents map[string]string, wikiBoost float64) []RankedHit {
	if wikiBoost <= 0 {
		wikiBoost = 1.3
	}
	dedupParent := map[string]int{}
	out := make([]RankedHit, 0, len(hits))
	for _, h := range hits {
		ex := extraMap[h.ChunkID]
		if ex.chunkType == "wiki_page" {
			h.Score = math.Min(1.0, h.Score*wikiBoost)
			if !strings.Contains(h.MatchType, "wiki") {
				h.MatchType += "+wiki"
			}
		}
		if ex.imageURL != "" {
			h.ImageURL = ex.imageURL
		} else if h.ImageURL == "" {
			if m := inlineArchivedImageURLRe.FindString(h.Content); m != "" {
				h.ImageURL = m
			}
		}
		h.ChunkType = firstNonEmpty(ex.chunkType, "text")

		// Small-to-Big Parent Resolution + canonical deduplication across parent & child hits
		canonParentID := ""
		resolvedParent := false
		if ex.parentChunkID != "" {
			if pContent, ok := parentContents[ex.parentChunkID]; ok && strings.TrimSpace(pContent) != "" {
				canonParentID = ex.parentChunkID
				resolvedParent = true
				h.Content = pContent
				h.ParentResolved = true
				if h.ImageURL == "" {
					if m := inlineArchivedImageURLRe.FindString(h.Content); m != "" {
						h.ImageURL = m
					}
				}
				if !strings.Contains(h.MatchType, "parent") {
					h.MatchType += "+parent"
				}
			}
		} else if ex.chunkType == "parent" {
			canonParentID = h.ChunkID
		}

		if canonParentID != "" {
			if existingIdx, dup := dedupParent[canonParentID]; dup {
				if h.Score > out[existingIdx].Score {
					out[existingIdx].Score = h.Score
				}
				if h.ImageURL != "" && out[existingIdx].ImageURL == "" {
					out[existingIdx].ImageURL = h.ImageURL
				}
				if resolvedParent {
					out[existingIdx].ParentResolved = true
					if !strings.Contains(out[existingIdx].MatchType, "parent") {
						out[existingIdx].MatchType += "+parent"
					}
				}
				continue
			}
			dedupParent[canonParentID] = len(out)
		}
		out = append(out, h)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Score > out[j].Score })
	return out
}

// resolveEmbeddingForKB respects the KB's dedicated embedding_model_id before falling back to global default.
func (p *PGKnowledgeEngine) resolveEmbeddingForKB(ctx context.Context, kbCfg KBFullConfig) core.EmbeddingProvider {
	if strings.TrimSpace(kbCfg.EmbeddingModelID) != "" {
		// An explicit model binding must not send private text to a fallback provider.
		if p == nil || p.store == nil || p.vault == nil {
			return nil
		}
		var baseURL, encKey, modelID string
		var dims int
		err := p.store.Pool.QueryRow(ctx, `
			SELECT base_url, api_key_encrypted, model_id, COALESCE(NULLIF(dimensions,0),1024)
			FROM model_providers WHERE id=$1 AND enabled=TRUE AND model_type='embedding'
		`, strings.TrimSpace(kbCfg.EmbeddingModelID)).Scan(&baseURL, &encKey, &modelID, &dims)
		if err == nil && encKey != "" {
			if dec, dErr := p.vault.Decrypt(encKey); dErr == nil && dec != "" {
				return &OpenAICompatEmbedding{BaseURL: baseURL, APIKey: dec, Model: modelID, Dims: dims}
			}
		}
		return nil
	}
	return p.resolveEmbedding(ctx)
}

// IndexDocumentV2 executes the full v2.0 ingestion pipeline:
// Multi-strategy + Parent-Child + Contextual Retrieval + Image Asset Chunks + Optional Question Gen + Auto Graph Extract!
func (p *PGKnowledgeEngine) IndexDocumentV2(ctx context.Context, kbID, docID, filename, markdown string, images []core.ParsedImageAsset) (int, error) {
	kbCfg := p.LoadKBConfig(ctx, kbID)
	headings, summary := extractHeadingsAndSummary(markdown)

	chunker := NewAdaptiveChunker()
	units := chunker.Split(markdown, core.ChunkingOptions{
		Strategy:            kbCfg.Chunking.Strategy,
		ChunkSize:           kbCfg.Chunking.ChunkSize,
		ChunkOverlap:        kbCfg.Chunking.ChunkOverlap,
		Separators:          kbCfg.Chunking.Separators,
		EnableParentChild:   kbCfg.Chunking.EnableParentChild,
		ParentChunkSize:     kbCfg.Chunking.ParentChunkSize,
		ChildChunkSize:      kbCfg.Chunking.ChildChunkSize,
		PreserveTables:      kbCfg.Chunking.PreserveTables,
		EnableContextPrefix: kbCfg.Chunking.EnableContextPrefix,
		DocTitle:            filename,
		DocSummary:          summary,
	})
	if len(units) == 0 {
		return 0, nil
	}

	// Pre-assign IDs so child chunks can reference parent DB IDs cleanly
	ids := make([]string, len(units))
	for i := range units {
		ids[i] = "chk-" + uuid.NewString()[:12]
	}

	// Build embedding inputs (for parent-child mode, embed child chunks + flat text chunks; skip duplicating embeddings on huge parents unless no children)
	embedIndices := make([]int, 0, len(units))
	embedTexts := make([]string, 0, len(units))
	for i, u := range units {
		if kbCfg.Chunking.EnableParentChild && u.ChunkType == "parent" {
			continue
		}
		txt := u.Content
		if u.ContextHeader != "" && !strings.HasPrefix(txt, u.ContextHeader) {
			txt = u.ContextHeader + "\n" + txt
		}
		embedIndices = append(embedIndices, i)
		embedTexts = append(embedTexts, txt)
	}

	vecByUnit := map[int][]float32{}
	emb := p.resolveEmbeddingForKB(ctx, kbCfg)
	if emb != nil && len(embedTexts) > 0 {
		vecsMap, embedErr := embedBatchedSafe(ctx, emb, embedTexts, 32)
		for idx, vec := range vecsMap {
			vecByUnit[embedIndices[idx]] = vec
		}
		if embedErr != nil && len(vecsMap) < len(embedTexts) {
			log.Printf("[rag-v2] IndexDocumentV2 partial embed for %s: %d/%d chunks embedded (lastErr=%v)", filename, len(vecsMap), len(embedTexts), embedErr)
		}
	}

	// Store dedicated Multimodal Image Chunks when images have VLM captions / OCR or archived RustFS URLs.
	// Prepare ALL text, image, and optional synthetic-question embeddings BEFORE opening the write transaction
	// so Zero-Downtime Reparse keeps existing chunks 100% live & searchable during slow embedding calls
	// and preserves old chunks untouched if embedding or commit fails (WeKnora v0.9.1 #5024 pattern).
	type preparedImgChunk struct {
		img        core.ParsedImageAsset
		content    string
		metaJSON   string
		hasMeaning bool
	}
	prepImgs := make([]preparedImgChunk, 0, len(images))
	var meaningfulTexts []string
	var meaningfulIdxs []int
	for _, img := range images {
		if img.Caption == "" && img.OCRText == "" && img.PublicURL == "" {
			continue
		}
		var body []string
		body = append(body, fmt.Sprintf("【文档插图: %s】", img.Filename))
		if img.Caption != "" {
			body = append(body, "视觉语义："+img.Caption)
		}
		if img.OCRText != "" {
			body = append(body, "图内文字："+img.OCRText)
		}
		hasMeaning := img.Caption != "" || img.OCRText != ""
		if !hasMeaning {
			body = append(body, fmt.Sprintf("已从文档《%s》自动抽取并归档至对象存储（开启视觉 VLM 模型后可自动解析图表语义与文字）。", filename))
		}
		imgContent := strings.Join(body, "\n")
		metaJSON, _ := json.Marshal(map[string]any{
			"filename":   img.Filename,
			"mime_type":  img.MimeType,
			"image_url":  img.PublicURL,
			"object_key": img.ObjectKey,
		})
		idx := len(prepImgs)
		prepImgs = append(prepImgs, preparedImgChunk{
			img:        img,
			content:    imgContent,
			metaJSON:   string(metaJSON),
			hasMeaning: hasMeaning,
		})
		if hasMeaning {
			meaningfulTexts = append(meaningfulTexts, imgContent)
			meaningfulIdxs = append(meaningfulIdxs, idx)
		}
	}
	imgVecByIdx := map[int][]float32{}
	if emb != nil && len(meaningfulTexts) > 0 {
		vecsMap, _ := embedBatchedSafe(ctx, emb, meaningfulTexts, 24)
		for k, vec := range vecsMap {
			imgVecByIdx[meaningfulIdxs[k]] = vec
		}
	}

	// Optional Synthetic Question Generation (prepared before transactional swap)
	type preparedQChunk struct {
		headingPath string
		parentID    string
		qText       string
		vec         []float32
	}
	var prepQs []preparedQChunk
	if kbCfg.Advanced.EnableQuestionGen {
		baseURL, apiKey, modelID, ok := p.resolveActiveChatModel(ctx)
		if ok {
			genLimit := 0
			for i, u := range units {
				if genLimit >= 6 {
					break
				}
				if kbCfg.Chunking.EnableParentChild && u.ChunkType == "child" {
					continue
				}
				qs, qErr := GenerateChunkQuestions(ctx, baseURL, apiKey, modelID, u.Content, kbCfg.Advanced.QuestionCount, kbCfg.Advanced.QuestionInstructions)
				if qErr != nil || len(qs) == 0 {
					continue
				}
				genLimit++
				for _, qText := range qs {
					var vec []float32
					if emb != nil {
						if vs, eErr := emb.Embed(ctx, []string{qText}); eErr == nil && len(vs) == 1 && len(vs[0]) == 1024 {
							vec = vs[0]
						}
					}
					prepQs = append(prepQs, preparedQChunk{
						headingPath: u.HeadingPath,
						parentID:    ids[i],
						qText:       qText,
						vec:         vec,
					})
				}
			}
		}
	}

	// Atomic transactional swap: delete any previous chunks of this doc and write all new chunks together.
	tx, err := p.store.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `DELETE FROM kb_chunks WHERE doc_id=$1`, docID); err != nil {
		return 0, err
	}

	inserted := 0
	chunkBatch := &pgx.Batch{}
	for i, u := range units {
		parentID := ""
		if u.ParentIndex >= 0 && u.ParentIndex < len(ids) {
			parentID = ids[u.ParentIndex]
		}
		metaJSON, _ := json.Marshal(u.Metadata)
		if len(metaJSON) == 0 || string(metaJSON) == "null" {
			metaJSON = []byte("{}")
		}
		vec, hasVec := vecByUnit[i]
		if hasVec {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, parent_chunk_id, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::vector,$11::jsonb,TRUE)
			`, ids[i], kbID, docID, i, u.HeadingPath, u.ContextHeader, u.ChunkType, parentID, u.Content, formatVector(vec), string(metaJSON))
		} else {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, parent_chunk_id, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,TRUE)
			`, ids[i], kbID, docID, i, u.HeadingPath, u.ContextHeader, u.ChunkType, parentID, u.Content, string(metaJSON))
		}
	}
	for imgIdx, pi := range prepImgs {
		imgChunkID := "chk-img-" + uuid.NewString()[:12]
		vec := imgVecByIdx[imgIdx]
		if len(vec) == 1024 {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, chunk_type, image_object_key, image_url, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,'image',$6,$7,$8,$9::vector,$10::jsonb,TRUE)
			`, imgChunkID, kbID, docID, len(units)+imgIdx, "插图: "+pi.img.Filename, pi.img.ObjectKey, pi.img.PublicURL, pi.content, formatVector(vec), pi.metaJSON)
		} else {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, chunk_type, image_object_key, image_url, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,'image',$6,$7,$8,$9::jsonb,TRUE)
			`, imgChunkID, kbID, docID, len(units)+imgIdx, "插图: "+pi.img.Filename, pi.img.ObjectKey, pi.img.PublicURL, pi.content, pi.metaJSON)
		}
	}
	for qIdx, pq := range prepQs {
		qChunkID := "chk-q-" + uuid.NewString()[:12]
		if len(pq.vec) == 1024 {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, chunk_type, parent_chunk_id, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,'question',$6,$7,$8::vector,'{"generated":true}'::jsonb,TRUE)
			`, qChunkID, kbID, docID, len(units)+len(prepImgs)+qIdx, pq.headingPath, pq.parentID, pq.qText, formatVector(pq.vec))
		} else {
			chunkBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, chunk_type, parent_chunk_id, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,'question',$6,$7,'{"generated":true}'::jsonb,TRUE)
			`, qChunkID, kbID, docID, len(units)+len(prepImgs)+qIdx, pq.headingPath, pq.parentID, pq.qText)
		}
	}

	totalQueued := len(units) + len(prepImgs) + len(prepQs)
	br := tx.SendBatch(ctx, chunkBatch)
	for i := 0; i < totalQueued; i++ {
		if _, err := br.Exec(); err != nil {
			_ = br.Close()
			return 0, err
		}
		inserted++
	}
	if err := br.Close(); err != nil {
		return 0, err
	}

	headingsJSON, _ := json.Marshal(headings)
	if _, err := tx.Exec(ctx, `
		UPDATE kb_documents SET chunk_count=$2, char_count=$3, summary=$4, headings=$5::jsonb, status='indexed' WHERE id=$1
	`, docID, inserted, len([]rune(markdown)), summary, string(headingsJSON)); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}

	// Auto Knowledge Graph extraction when configured on KB
	if kbCfg.Graph.Enabled && kbCfg.Graph.AutoExtractOnUpload {
		go func(kID string, gCfg KBGraphConfig) {
			defer func() {
				if rec := recover(); rec != nil {
					log.Printf("[rag-v2] recovered panic during auto graph extract (kb=%s): %v", kID, rec)
				}
			}()
			bgCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			instr := gCfg.CustomInstructions
			if len(gCfg.EntityTypes) > 0 {
				instr = fmt.Sprintf("优先抽取以下实体类型：%s。\n优先抽取以下关系类型：%s。\n%s",
					strings.Join(gCfg.EntityTypes, "、"), strings.Join(gCfg.RelationTypes, "、"), instr)
			}
			_, _ = p.ExtractKBGraphV11(bgCtx, kID, firstNonEmpty(gCfg.Mode, "llm"), instr)
		}(kbID, kbCfg.Graph)
	}

	return inserted, nil
}

var (
	mdImageTagRe      = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	mdBrokenImgTailRe = regexp.MustCompile(`!\[[^\]]*\]\([^\s)]*$`)
	mdLinkTagRe       = regexp.MustCompile(`\[([^\]]+)\]\([^)]+\)`)
)

// stripMarkdownNoiseForSummary removes Markdown image embeds (including truncated URLs)
// and unwraps links so auto-summaries and RAG Contextual Headers never contain raw /api/v1/storage URLs.
func stripMarkdownNoiseForSummary(s string) string {
	s = mdImageTagRe.ReplaceAllString(s, " ")
	s = mdBrokenImgTailRe.ReplaceAllString(s, " ")
	s = mdLinkTagRe.ReplaceAllString(s, "$1")
	s = strings.TrimSpace(s)
	// Strip empty bullet markers left behind after removing an image-only list item (e.g., "- ![img](...)")
	for _, prefix := range []string{"- ", "* ", "• "} {
		if s == strings.TrimSpace(prefix) {
			return ""
		}
		if strings.HasPrefix(s, prefix) {
			s = strings.TrimSpace(strings.TrimPrefix(s, prefix))
		}
	}
	return strings.Join(strings.Fields(s), " ")
}

func extractHeadingsAndSummary(markdown string) ([]string, string) {
	var headings []string
	var bodyLines []string
	for _, line := range strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n") {
		trim := strings.TrimSpace(line)
		if trim == "" {
			continue
		}
		if strings.HasPrefix(trim, "#") {
			h := strings.TrimSpace(strings.TrimLeft(trim, "#"))
			if h != "" && len(headings) < 20 {
				headings = append(headings, h)
			}
		} else if !strings.HasPrefix(trim, "|") && !strings.HasPrefix(trim, "```") && len(bodyLines) < 4 {
			cleaned := stripMarkdownNoiseForSummary(trim)
			if cleaned != "" {
				bodyLines = append(bodyLines, cleaned)
			}
		}
	}
	if headings == nil {
		headings = []string{}
	}
	summary := truncateRuneStr(strings.Join(bodyLines, " "), 180)
	return headings, summary
}

// GenerateDomainGraphTags recommends entity & relation tags for a KB using active Chat LLM (WeKnora GraphSettings pattern).
func (p *PGKnowledgeEngine) GenerateDomainGraphTags(ctx context.Context, kbName, kbDesc string) (entityTypes []string, relationTypes []string) {
	defEntities := []string{"组织/部门", "人物/角色", "制度/规范", "流程/审批", "金额/标准", "系统/工具", "风险条款", "文档"}
	defRels := []string{"属于", "负责", "审批", "适用于", "限制", "触发", "包含", "关联"}

	baseURL, apiKey, modelID, ok := p.resolveActiveChatModel(ctx)
	if !ok || security.ValidateServiceEndpointURL(baseURL) != nil {
		return defEntities, defRels
	}
	prompt := fmt.Sprintf(`请为名为「%s」（简介：%s）的企业知识库推荐最适合构建知识图谱的 8 个实体类型和 8 个关系类型。
严格只输出 JSON（不要代码块）：{"entity_types":["..."],"relation_types":["..."]}`, kbName, kbDesc)

	payload, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.3,
		"max_tokens":  320,
		"messages":    []map[string]string{{"role": "user", "content": prompt}},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(baseURL, "/")+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return defEntities, defRels
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := rerankHTTPClient.Do(req)
	if err != nil {
		return defEntities, defRels
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &parsed) != nil || len(parsed.Choices) == 0 {
		return defEntities, defRels
	}
	txt := strings.TrimSpace(parsed.Choices[0].Message.Content)
	if strings.HasPrefix(txt, "```") {
		txt = strings.TrimPrefix(txt, "```json")
		txt = strings.TrimPrefix(txt, "```")
		txt = strings.TrimSuffix(txt, "```")
		txt = strings.TrimSpace(txt)
	}
	var out struct {
		EntityTypes   []string `json:"entity_types"`
		RelationTypes []string `json:"relation_types"`
	}
	if json.Unmarshal([]byte(txt), &out) == nil && len(out.EntityTypes) >= 3 && len(out.RelationTypes) >= 3 {
		return out.EntityTypes, out.RelationTypes
	}
	return defEntities, defRels
}

// Helper ensuring db.Store import is utilized cleanly
var _ *db.Store
