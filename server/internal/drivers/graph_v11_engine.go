package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== 1. GRAPH PLUGIN SETTINGS & ENHANCED TYPES ====================

type GraphPluginSettings struct {
	DefaultMode       string `json:"default_mode"` // llm | rule | lightrag
	GraphRAGAutoFuse  bool   `json:"graphrag_auto_fuse"`
	MaxHops           int    `json:"max_hops"`
	LightRAGEnabled   bool   `json:"lightrag_enabled"`
	LightRAGBaseURL   string `json:"lightrag_base_url"`
	LightRAGAPIKeyEnc string `json:"lightrag_api_key_encrypted,omitempty"`
	LightRAGQueryMode string `json:"lightrag_query_mode"` // hybrid | local | global | naive
}

type KGEntityV11 struct {
	ID             string   `json:"id"`
	KBID           string   `json:"kb_id"`
	DocID          string   `json:"doc_id"`
	Name           string   `json:"name"`
	EntityType     string   `json:"entity_type"`
	Description    string   `json:"description"`
	Aliases        []string `json:"aliases"`
	Weight         float64  `json:"weight"`
	SourceChunkIDs []string `json:"source_chunk_ids"`
	ExtractionMode string   `json:"extraction_mode"`
	Degree         int      `json:"degree,omitempty"`
}

type KGRelationV11 struct {
	ID             string   `json:"id"`
	KBID           string   `json:"kb_id"`
	DocID          string   `json:"doc_id"`
	SourceEntity   string   `json:"source_entity"`
	Relation       string   `json:"relation"`
	TargetEntity   string   `json:"target_entity"`
	Evidence       string   `json:"evidence"`
	Weight         float64  `json:"weight"`
	SourceChunkIDs []string `json:"source_chunk_ids"`
	ExtractionMode string   `json:"extraction_mode"`
}

type GraphPathEdge struct {
	Hop          int     `json:"hop"`
	SourceEntity string  `json:"source_entity"`
	Relation     string  `json:"relation"`
	TargetEntity string  `json:"target_entity"`
	Evidence     string  `json:"evidence"`
	Weight       float64 `json:"weight"`
}

type GraphQueryResult struct {
	Query        string          `json:"query"`
	SeedEntities []KGEntityV11   `json:"seed_entities"`
	ReachedNodes []KGEntityV11   `json:"reached_nodes"`
	Paths        []GraphPathEdge `json:"paths"`
	LinkedChunks []RankedHit     `json:"linked_chunks"`
	SummaryText  string          `json:"summary_text"`
	EngineUsed   string          `json:"engine_used"`
	LatencyMs    int64           `json:"latency_ms"`
}

type GraphExtractResult struct {
	KBID           string `json:"kb_id"`
	ModeRequested  string `json:"mode_requested"`
	ModeUsed       string `json:"mode_used"`
	DocsProcessed  int    `json:"docs_processed"`
	EntitiesCount  int    `json:"entities_count"`
	RelationsCount int    `json:"relations_count"`
	DurationMs     int64  `json:"duration_ms"`
	Note           string `json:"note,omitempty"`
}

func (p *PGKnowledgeEngine) LoadGraphPluginSettings(ctx context.Context) GraphPluginSettings {
	def := GraphPluginSettings{
		DefaultMode:       "llm",
		GraphRAGAutoFuse:  true,
		MaxHops:           2,
		LightRAGBaseURL:   "http://lightrag:9621",
		LightRAGQueryMode: "hybrid",
	}
	if p == nil || p.store == nil {
		return def
	}
	var raw json.RawMessage
	if err := p.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='graph_plugins'`).Scan(&raw); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &def)
	}
	if def.MaxHops <= 0 || def.MaxHops > 3 {
		def.MaxHops = 2
	}
	if def.LightRAGQueryMode == "" {
		def.LightRAGQueryMode = "hybrid"
	}
	return def
}

// resolveActiveChatModel loads the configured enterprise Chat LLM (same BYOK model used by Eino Agents).
func (p *PGKnowledgeEngine) resolveActiveChatModel(ctx context.Context) (baseURL, apiKey, modelID string, ok bool) {
	if p == nil || p.store == nil || p.vault == nil {
		return "", "", "", false
	}
	var encKey string
	err := p.store.Pool.QueryRow(ctx, `
		SELECT base_url, api_key_encrypted, model_id
		FROM model_providers
		WHERE enabled=TRUE AND model_type='chat' AND api_key_encrypted <> ''
		ORDER BY is_default DESC, sort_order ASC, created_at ASC
		LIMIT 1
	`).Scan(&baseURL, &encKey, &modelID)
	if err != nil || encKey == "" {
		return "", "", "", false
	}
	dec, err := p.vault.Decrypt(encKey)
	if err != nil || strings.TrimSpace(dec) == "" {
		return "", "", "", false
	}
	return strings.TrimSpace(baseURL), strings.TrimSpace(dec), strings.TrimSpace(modelID), true
}

// ==================== 2. WEKNORA-SPEC LLM DEEP KNOWLEDGE GRAPH EXTRACTOR ====================

type llmGraphPayload struct {
	Entities []struct {
		Name        string   `json:"name"`
		EntityType  string   `json:"entity_type"`
		Description string   `json:"description"`
		Aliases     []string `json:"aliases"`
	} `json:"entities"`
	Relations []struct {
		Source   string  `json:"source"`
		Relation string  `json:"relation"`
		Target   string  `json:"target"`
		Evidence string  `json:"evidence"`
		Weight   float64 `json:"weight"`
	} `json:"relations"`
}

// ExtractJSONFromLLM strips markdown code fences and locates the outermost JSON object or array.
func ExtractJSONFromLLM(raw string) string {
	s := strings.TrimSpace(raw)
	if idx := strings.Index(s, "```json"); idx >= 0 {
		s = s[idx+len("```json"):]
		if end := strings.Index(s, "```"); end >= 0 {
			s = s[:end]
		}
	} else if idx := strings.Index(s, "```"); idx >= 0 {
		s = s[idx+3:]
		if end := strings.Index(s, "```"); end >= 0 {
			s = s[:end]
		}
	}
	s = strings.TrimSpace(s)
	objStart := strings.Index(s, "{")
	arrStart := strings.Index(s, "[")
	if objStart >= 0 && (arrStart < 0 || objStart < arrStart) {
		if end := strings.LastIndex(s, "}"); end > objStart {
			return s[objStart : end+1]
		}
	}
	if arrStart >= 0 {
		if end := strings.LastIndex(s, "]"); end > arrStart {
			return s[arrStart : end+1]
		}
	}
	return s
}

func normalizeKGEntityType(t string) string {
	t = strings.ToLower(strings.TrimSpace(t))
	allowed := map[string]string{
		"person": "person", "人物": "person", "角色": "person",
		"organization": "organization", "组织": "organization", "公司": "organization",
		"department": "department", "部门": "department",
		"location": "location", "地点": "location", "城市": "location",
		"product": "product", "产品": "product", "服务": "product",
		"policy": "policy", "制度": "policy", "规范": "policy",
		"rule": "rule", "规则": "rule", "条款": "rule",
		"quota": "quota", "额度": "quota", "标准": "quota", "金额": "quota",
		"process": "process", "流程": "process", "审批": "process",
		"system": "system", "系统": "system", "工具": "system", "模块": "system",
		"event": "event", "事件": "event",
		"date": "date", "日期": "date", "时间": "date",
		"resource": "resource", "资源": "resource",
		"document": "document", "文档": "document",
		"concept": "concept", "概念": "concept",
	}
	if v, ok := allowed[t]; ok {
		return v
	}
	return "concept"
}

// ParseLLMGraphJSON parses structured LLM entity/relation extraction output into normalized entities and relations.
func ParseLLMGraphJSON(kbID, docID, raw string, chunkIDs []string) ([]KGEntityV11, []KGRelationV11, error) {
	cleaned := ExtractJSONFromLLM(raw)
	var payload llmGraphPayload
	if err := json.Unmarshal([]byte(cleaned), &payload); err != nil {
		return nil, nil, fmt.Errorf("parse llm graph json: %w", err)
	}
	entMap := make(map[string]KGEntityV11)
	for _, e := range payload.Entities {
		name := strings.TrimSpace(e.Name)
		if name == "" || len([]rune(name)) > 64 {
			continue
		}
		key := strings.ToLower(name)
		aliases := cleanNonEmpty(e.Aliases)
		if existing, ok := entMap[key]; ok {
			if len(e.Description) > len(existing.Description) {
				existing.Description = strings.TrimSpace(e.Description)
			}
			existing.Aliases = mergeUniqueStrings(existing.Aliases, aliases)
			existing.Weight += 0.5
			entMap[key] = existing
			continue
		}
		entMap[key] = KGEntityV11{
			ID:             "ent-" + uuid.NewString()[:8],
			KBID:           kbID,
			DocID:          docID,
			Name:           name,
			EntityType:     normalizeKGEntityType(e.EntityType),
			Description:    strings.TrimSpace(e.Description),
			Aliases:        nonNilStrings(aliases),
			Weight:         1.0,
			SourceChunkIDs: nonNilStrings(chunkIDs),
			ExtractionMode: "llm",
		}
	}

	var rels []KGRelationV11
	seenRel := map[string]bool{}
	for _, r := range payload.Relations {
		src := strings.TrimSpace(r.Source)
		dst := strings.TrimSpace(r.Target)
		rel := strings.TrimSpace(r.Relation)
		if src == "" || dst == "" || rel == "" || strings.EqualFold(src, dst) {
			continue
		}
		// Ensure referenced endpoints exist as entities
		if _, ok := entMap[strings.ToLower(src)]; !ok {
			entMap[strings.ToLower(src)] = KGEntityV11{
				ID: "ent-" + uuid.NewString()[:8], KBID: kbID, DocID: docID,
				Name: src, EntityType: "concept", Aliases: []string{}, Weight: 1.0,
				SourceChunkIDs: nonNilStrings(chunkIDs), ExtractionMode: "llm",
			}
		}
		if _, ok := entMap[strings.ToLower(dst)]; !ok {
			entMap[strings.ToLower(dst)] = KGEntityV11{
				ID: "ent-" + uuid.NewString()[:8], KBID: kbID, DocID: docID,
				Name: dst, EntityType: "concept", Aliases: []string{}, Weight: 1.0,
				SourceChunkIDs: nonNilStrings(chunkIDs), ExtractionMode: "llm",
			}
		}
		rk := strings.ToLower(src) + "|" + strings.ToLower(rel) + "|" + strings.ToLower(dst)
		if seenRel[rk] {
			continue
		}
		seenRel[rk] = true
		w := r.Weight
		if w <= 0 || w > 5 {
			w = 1.0
		}
		ev := strings.TrimSpace(r.Evidence)
		if len([]rune(ev)) > 180 {
			ev = string([]rune(ev)[:180]) + "..."
		}
		rels = append(rels, KGRelationV11{
			ID:             "rel-" + uuid.NewString()[:8],
			KBID:           kbID,
			DocID:          docID,
			SourceEntity:   src,
			Relation:       rel,
			TargetEntity:   dst,
			Evidence:       ev,
			Weight:         w,
			SourceChunkIDs: nonNilStrings(chunkIDs),
			ExtractionMode: "llm",
		})
	}
	ents := make([]KGEntityV11, 0, len(entMap))
	for _, e := range entMap {
		ents = append(ents, e)
	}
	return ents, rels, nil
}

// ExtractKBGraphV11 extracts a knowledge graph using the chosen mode:
//   - "llm": WeKnora-grade 15-type LLM deep entity/relation extraction + cross-chunk entity deduplication
//   - "rule": fast deterministic zero-token Markdown/rule extractor
//   - "lightrag": external HKUDS/LightRAG server ingest + graph sync
func (p *PGKnowledgeEngine) ExtractKBGraphV11(ctx context.Context, kbID, mode, customInstructions string) (*GraphExtractResult, error) {
	return p.ExtractKBGraphV11WithProgress(ctx, kbID, mode, customInstructions, nil)
}

// ExtractKBGraphV11WithProgress runs knowledge graph extraction while reporting structured progress updates.
func (p *PGKnowledgeEngine) ExtractKBGraphV11WithProgress(ctx context.Context, kbID, mode, customInstructions string, onProgress func(pct int, stage, msg string)) (*GraphExtractResult, error) {
	report := func(pct int, stage, msg string) {
		if onProgress != nil {
			onProgress(pct, stage, msg)
		}
	}
	report(8, "loading_docs", "正在读取知识库文档与切片...")
	start := time.Now()
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "" {
		cfg := p.LoadGraphPluginSettings(ctx)
		mode = strings.ToLower(strings.TrimSpace(cfg.DefaultMode))
		if mode == "" {
			mode = "llm"
		}
	}
	switch mode {
	case "llm", "rule", "lightrag":
	case "deterministic", "fast", "local":
		mode = "rule"
	default:
		mode = "rule"
	}

	type docRec struct {
		ID       string
		Filename string
		MD       string
		ChunkIDs []string
	}
	rows, err := p.store.Pool.Query(ctx, `
		SELECT d.id, d.filename, d.raw_markdown,
		       COALESCE((SELECT array_agg(c.id ORDER BY c.chunk_index) FROM kb_chunks c WHERE c.doc_id = d.id), '{}')
		FROM kb_documents d
		WHERE d.kb_id=$1 AND COALESCE(d.doc_type,'document') <> 'wiki_sync'
		ORDER BY d.created_at ASC
	`, kbID)
	if err != nil {
		return nil, err
	}
	var docs []docRec
	for rows.Next() {
		var d docRec
		if rows.Scan(&d.ID, &d.Filename, &d.MD, &d.ChunkIDs) == nil && strings.TrimSpace(d.MD) != "" {
			docs = append(docs, d)
		}
	}
	rows.Close()

	if len(docs) == 0 {
		return &GraphExtractResult{
			KBID: kbID, ModeRequested: mode, ModeUsed: mode,
			DurationMs: time.Since(start).Milliseconds(),
			Note:       "当前知识库暂无可抽取正文的文档",
		}, nil
	}

	// Mode 3: External HKUDS/LightRAG pluggable backend
	if mode == "lightrag" {
		cfg := p.LoadGraphPluginSettings(ctx)
		apiKey := ""
		if cfg.LightRAGAPIKeyEnc != "" && p.vault != nil {
			apiKey, _ = p.vault.Decrypt(cfg.LightRAGAPIKeyEnc)
		}
		lr := NewLightRAGClient(cfg.LightRAGBaseURL, apiKey)
		for _, d := range docs {
			if err := lr.InsertText(ctx, d.MD, fmt.Sprintf("[%s] %s", kbID, d.Filename)); err != nil {
				return nil, fmt.Errorf("LightRAG 推送文档 %s 失败: %w", d.Filename, err)
			}
		}
		ents, rels, err := lr.FetchGraphSnapshot(ctx, kbID, "*", 2, 250)
		if err != nil {
			return nil, fmt.Errorf("LightRAG 拉取图谱快照失败: %w", err)
		}
		eCnt, rCnt, err := p.replaceKBGraph(ctx, kbID, ents, rels)
		if err != nil {
			return nil, err
		}
		return &GraphExtractResult{
			KBID: kbID, ModeRequested: "lightrag", ModeUsed: "lightrag",
			DocsProcessed: len(docs), EntitiesCount: eCnt, RelationsCount: rCnt,
			DurationMs: time.Since(start).Milliseconds(),
			Note:       fmt.Sprintf("已通过外接 HKUDS/LightRAG (%s) 同步图谱", cfg.LightRAGBaseURL),
		}, nil
	}

	// Mode 1: WeKnora-grade LLM deep extraction (falls back gracefully to rule if no LLM key)
	modeUsed := mode
	note := ""
	var allEnts []KGEntityV11
	var allRels []KGRelationV11

	if mode == "llm" {
		baseURL, apiKey, modelID, ok := p.resolveActiveChatModel(ctx)
		if !ok {
			modeUsed = "rule_fallback"
			note = "未检测到已配置 API Key 的主力对话模型，已自动降级为规则极速抽取"
		} else {
			chatModel, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
				BaseURL: baseURL,
				APIKey:  apiKey,
				Model:   modelID,
			})
			if err != nil {
				modeUsed = "rule_fallback"
				note = "初始化大模型失败，已降级为规则抽取: " + err.Error()
			} else {
				// Concurrent worker pool (3 workers fits 4C16G cleanly without hitting rate limits)
				type batchItem struct {
					docID    string
					filename string
					text     string
					chunkIDs []string
				}
				var batches []batchItem
				for _, d := range docs {
					runes := []rune(d.MD)
					const maxBatchRunes = 2400
					for off := 0; off < len(runes); off += maxBatchRunes {
						end := off + maxBatchRunes
						if end > len(runes) {
							end = len(runes)
						}
						batches = append(batches, batchItem{
							docID:    d.ID,
							filename: d.Filename,
							text:     string(runes[off:end]),
							chunkIDs: d.ChunkIDs,
						})
						if len(batches) >= 24 { // Bound single-click extraction latency on huge KBs while doubling prior 12-batch coverage
							break
						}
					}
				}

				report(18, "extracting_llm", fmt.Sprintf("正在并发抽取实体与关系（共 %d 个文档批次，模型 %s）...", len(batches), modelID))
				var mu sync.Mutex
				sem := make(chan struct{}, 4)
				var wg sync.WaitGroup
				var llmSuccess int
				var completedBatches int
				for _, b := range batches {
					wg.Add(1)
					sem <- struct{}{}
					go func(bi batchItem) {
						defer wg.Done()
						defer func() { <-sem }()
						defer func() {
							mu.Lock()
							completedBatches++
							done := completedBatches
							curEnts := len(allEnts)
							curRels := len(allRels)
							mu.Unlock()
							pct := 20 + int(float64(done)/float64(max(1, len(batches)))*65)
							report(pct, "extracting_llm", fmt.Sprintf("已完成 %d/%d 批次抽取（暂获 %d 实体 · %d 关系）", done, len(batches), curEnts, curRels))
						}()
						sysPrompt := `你是企业级知识图谱构建专家（参考 WeKnora 标准）。请从给定的企业文档片段中抽取高价值的实体（Entities）和明确的关系三元组（Relations）。
严格规则：
1. entity_type 必须从以下枚举中挑选：person, organization, department, location, product, policy, rule, quota, process, system, event, date, resource, document, concept。
2. 实体名称要规范、去冗余（例如“一线城市住宿标准”“财务主管”“2000元审批阈值”），尽量补充常见同义别名到 aliases 数组。
3. 每条关系必须有清晰的方向（source -> relation -> target）和忠于原文的简短 evidence（不超过 80 字）。
4. 只返回严格合法的 JSON，不要输出任何额外说明文字：
{"entities":[{"name":"...","entity_type":"...","description":"...","aliases":["..."]}],"relations":[{"source":"...","relation":"...","target":"...","evidence":"...","weight":1.0}]}`
						if strings.TrimSpace(customInstructions) != "" {
							sysPrompt += "\n\n领域补充指令：" + strings.TrimSpace(customInstructions)
						}
						userPrompt := fmt.Sprintf("文档名：%s\n\n原文内容：\n%s", bi.filename, bi.text)
						callCtx, cancel := context.WithTimeout(ctx, 120*time.Second)
						defer cancel()
						resp, err := chatModel.Generate(callCtx, []*schema.Message{
							schema.SystemMessage(sysPrompt),
							schema.UserMessage(userPrompt),
						})
						if err != nil || resp == nil {
							return
						}
						es, rs, err := ParseLLMGraphJSON(kbID, bi.docID, resp.Content, bi.chunkIDs)
						if err != nil || (len(es) == 0 && len(rs) == 0) {
							return
						}
						mu.Lock()
						llmSuccess++
						allEnts = append(allEnts, es...)
						allRels = append(allRels, rs...)
						mu.Unlock()
					}(b)
				}
				wg.Wait()
				if llmSuccess == 0 {
					modeUsed = "rule_fallback"
					note = "大模型抽取未能返回有效 JSON，已自动降级为规则抽取"
				} else {
					note = fmt.Sprintf("已由主力模型 [%s] 完成 %d 个文档片段的深度实体与关系抽取并完成跨文档实体消歧合并", modelID, llmSuccess)
				}
			}
		}
	}

	if modeUsed == "rule" || modeUsed == "rule_fallback" {
		for _, d := range docs {
			es, rs := ExtractKnowledgeGraphDeterministic(kbID, d.ID, d.Filename, d.MD)
			for _, e := range es {
				allEnts = append(allEnts, KGEntityV11{
					ID: e.ID, KBID: kbID, DocID: d.ID, Name: e.Name, EntityType: e.EntityType,
					Description: e.Description, Aliases: []string{}, Weight: 1.0,
					SourceChunkIDs: nonNilStrings(d.ChunkIDs), ExtractionMode: modeUsed,
				})
			}
			for _, r := range rs {
				allRels = append(allRels, KGRelationV11{
					ID: r.ID, KBID: kbID, DocID: d.ID, SourceEntity: r.SourceEntity,
					Relation: r.Relation, TargetEntity: r.TargetEntity, Evidence: r.Evidence,
					Weight: 1.0, SourceChunkIDs: nonNilStrings(d.ChunkIDs), ExtractionMode: modeUsed,
				})
			}
		}
	}

	// Merge & deduplicate entities across documents/batches by normalized name
	report(90, "fusing_graph", fmt.Sprintf("正在对 %d 实体与 %d 关系执行跨文档消歧融合并写入图谱...", len(allEnts), len(allRels)))
	mergedEnts, mergedRels := deduplicateGraph(allEnts, allRels)
	eCnt, rCnt, err := p.replaceKBGraph(ctx, kbID, mergedEnts, mergedRels)
	if err != nil {
		return nil, err
	}
	return &GraphExtractResult{
		KBID:           kbID,
		ModeRequested:  mode,
		ModeUsed:       modeUsed,
		DocsProcessed:  len(docs),
		EntitiesCount:  eCnt,
		RelationsCount: rCnt,
		DurationMs:     time.Since(start).Milliseconds(),
		Note:           note,
	}, nil
}

func deduplicateGraph(ents []KGEntityV11, rels []KGRelationV11) ([]KGEntityV11, []KGRelationV11) {
	entByKey := make(map[string]KGEntityV11)
	aliasToCanon := make(map[string]string)

	// Deterministic Pass 1: register canonical alias mappings before merging so Go map iteration order
	// never leaves duplicate alias/canonical nodes unmerged.
	ordered := append([]KGEntityV11(nil), ents...)
	sort.SliceStable(ordered, func(i, j int) bool {
		if len(ordered[i].Aliases) != len(ordered[j].Aliases) {
			return len(ordered[i].Aliases) > len(ordered[j].Aliases)
		}
		return strings.ToLower(strings.TrimSpace(ordered[i].Name)) < strings.ToLower(strings.TrimSpace(ordered[j].Name))
	})
	for _, e := range ordered {
		name := strings.TrimSpace(e.Name)
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if canon, ok := aliasToCanon[key]; ok {
			key = canon
		}
		for _, al := range e.Aliases {
			alKey := strings.ToLower(strings.TrimSpace(al))
			if alKey != "" && alKey != key {
				if _, exists := aliasToCanon[alKey]; !exists {
					aliasToCanon[alKey] = key
				}
			}
		}
	}

	// Pass 2: merge all entities (and aliases) into their canonical key
	for _, e := range ordered {
		name := strings.TrimSpace(e.Name)
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if canon, ok := aliasToCanon[key]; ok {
			key = canon
		}
		if cur, ok := entByKey[key]; ok {
			if len(e.Description) > len(cur.Description) {
				cur.Description = e.Description
			}
			cur.Aliases = mergeUniqueStrings(cur.Aliases, e.Aliases)
			if !strings.EqualFold(name, cur.Name) {
				cur.Aliases = mergeUniqueStrings(cur.Aliases, []string{name})
			}
			cur.SourceChunkIDs = mergeUniqueStrings(cur.SourceChunkIDs, e.SourceChunkIDs)
			cur.Weight += 0.5
			entByKey[key] = cur
		} else {
			e.Aliases = nonNilStrings(e.Aliases)
			e.SourceChunkIDs = nonNilStrings(e.SourceChunkIDs)
			if e.Weight <= 0 {
				e.Weight = 1.0
			}
			entByKey[key] = e
		}
	}

	outEnts := make([]KGEntityV11, 0, len(entByKey))
	for _, e := range entByKey {
		outEnts = append(outEnts, e)
	}
	sort.Slice(outEnts, func(i, j int) bool {
		if outEnts[i].Weight != outEnts[j].Weight {
			return outEnts[i].Weight > outEnts[j].Weight
		}
		return outEnts[i].Name < outEnts[j].Name
	})

	relByKey := make(map[string]KGRelationV11)
	for _, r := range rels {
		sk := strings.ToLower(strings.TrimSpace(r.SourceEntity))
		dk := strings.ToLower(strings.TrimSpace(r.TargetEntity))
		if c, ok := aliasToCanon[sk]; ok {
			r.SourceEntity = entByKey[c].Name
			sk = c
		} else if c, ok := entByKey[sk]; ok {
			r.SourceEntity = c.Name
		}
		if c, ok := aliasToCanon[dk]; ok {
			r.TargetEntity = entByKey[c].Name
			dk = c
		} else if c, ok := entByKey[dk]; ok {
			r.TargetEntity = c.Name
		}
		if sk == "" || dk == "" || sk == dk {
			continue
		}
		rk := sk + "|" + strings.ToLower(strings.TrimSpace(r.Relation)) + "|" + dk
		if cur, ok := relByKey[rk]; ok {
			cur.Weight += 0.5
			if len(r.Evidence) > len(cur.Evidence) {
				cur.Evidence = r.Evidence
			}
			cur.SourceChunkIDs = mergeUniqueStrings(cur.SourceChunkIDs, r.SourceChunkIDs)
			relByKey[rk] = cur
		} else {
			r.SourceChunkIDs = nonNilStrings(r.SourceChunkIDs)
			if r.Weight <= 0 {
				r.Weight = 1.0
			}
			relByKey[rk] = r
		}
	}
	outRels := make([]KGRelationV11, 0, len(relByKey))
	for _, r := range relByKey {
		outRels = append(outRels, r)
	}
	return outEnts, outRels
}

func (p *PGKnowledgeEngine) replaceKBGraph(ctx context.Context, kbID string, ents []KGEntityV11, rels []KGRelationV11) (int, int, error) {
	tx, err := p.store.Pool.Begin(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `DELETE FROM kb_relations WHERE kb_id=$1`, kbID); err != nil {
		return 0, 0, fmt.Errorf("clear kb_relations: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM kb_entities WHERE kb_id=$1`, kbID); err != nil {
		return 0, 0, fmt.Errorf("clear kb_entities: %w", err)
	}

	for _, e := range ents {
		var docPtr any = e.DocID
		if strings.TrimSpace(e.DocID) == "" {
			docPtr = nil
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO kb_entities (id, kb_id, doc_id, name, entity_type, description, aliases, weight, source_chunk_ids, extraction_mode)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		`, e.ID, kbID, docPtr, e.Name, e.EntityType, e.Description, nonNilStrings(e.Aliases), e.Weight, nonNilStrings(e.SourceChunkIDs), e.ExtractionMode); err != nil {
			return 0, 0, err
		}
	}
	for _, r := range rels {
		var docPtr any = r.DocID
		if strings.TrimSpace(r.DocID) == "" {
			docPtr = nil
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO kb_relations (id, kb_id, doc_id, source_entity, relation, target_entity, evidence, weight, source_chunk_ids, extraction_mode)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		`, r.ID, kbID, docPtr, r.SourceEntity, r.Relation, r.TargetEntity, r.Evidence, r.Weight, nonNilStrings(r.SourceChunkIDs), r.ExtractionMode); err != nil {
			return 0, 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, 0, err
	}
	return len(ents), len(rels), nil
}

// ==================== 3. PG17 2-HOP GRAPHRAG MULTI-HOP TRAVERSAL (WITH RECURSIVE) ====================

// extractQueryTerms splits Chinese/English questions into searchable sub-terms for entity seed discovery.
func extractQueryTerms(query string) []string {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil
	}
	terms := []string{q}
	// Split on punctuation/whitespace
	cur := strings.Builder{}
	for _, r := range q {
		if unicode.IsSpace(r) || unicode.IsPunct(r) || unicode.IsSymbol(r) {
			if s := strings.TrimSpace(cur.String()); len([]rune(s)) >= 2 {
				terms = append(terms, s)
			}
			cur.Reset()
		} else {
			cur.WriteRune(r)
		}
	}
	if s := strings.TrimSpace(cur.String()); len([]rune(s)) >= 2 {
		terms = append(terms, s)
	}
	// Add sliding 2-4 rune CJK phrases for Chinese compound questions without spaces.
	// Lift length cap from 40 -> 200 runes (sampling the first 100 runes, up to 36 terms)
	// so multi-clause enterprise questions don't lose GraphRAG seed entity recall.
	runes := []rune(q)
	if len(runes) >= 4 && len(runes) <= 200 {
		scanRunes := runes
		if len(scanRunes) > 100 {
			scanRunes = scanRunes[:100]
		}
		for _, w := range []int{4, 3, 2} {
			for i := 0; i+w <= len(scanRunes) && len(terms) < 36; i += 2 {
				seg := strings.TrimSpace(string(scanRunes[i : i+w]))
				if len([]rune(seg)) >= 2 && !strings.ContainsAny(seg, "？?，,。！!的了是在有和与请问如果如何怎么") {
					terms = append(terms, seg)
				}
			}
		}
	}
	return mergeUniqueStrings(nil, terms)
}

// QueryGraph2Hop performs genuine PG17 WITH RECURSIVE multi-hop Knowledge Graph traversal
// with strict department RBAC isolation, returning reasoning paths + linked source chunks.
func (p *PGKnowledgeEngine) QueryGraph2Hop(ctx context.Context, query string, userDeptIDs, kbIDs []string, maxHops int) (*GraphQueryResult, error) {
	start := time.Now()
	if maxHops <= 0 || maxHops > 3 {
		maxHops = 2
	}
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}
	res := &GraphQueryResult{
		Query:        query,
		SeedEntities: make([]KGEntityV11, 0),
		ReachedNodes: make([]KGEntityV11, 0),
		Paths:        make([]GraphPathEdge, 0),
		LinkedChunks: make([]RankedHit, 0),
		EngineUsed:   "pg17-graphrag-2hop",
	}

	// Optional external LightRAG delegation when active in Module Space & enabled
	gcfg := p.LoadGraphPluginSettings(ctx)
	if gcfg.LightRAGEnabled && p.isLightRAGModuleActive(ctx) {
		apiKey := ""
		if gcfg.LightRAGAPIKeyEnc != "" && p.vault != nil {
			apiKey, _ = p.vault.Decrypt(gcfg.LightRAGAPIKeyEnc)
		}
		if answer, err := NewLightRAGClient(gcfg.LightRAGBaseURL, apiKey).Query(ctx, query, gcfg.LightRAGQueryMode); err == nil && strings.TrimSpace(answer) != "" {
			res.EngineUsed = "lightrag-" + gcfg.LightRAGQueryMode
			res.SummaryText = answer
			res.LatencyMs = time.Since(start).Milliseconds()
			return res, nil
		}
	}

	terms := extractQueryTerms(query)
	if len(terms) == 0 {
		res.LatencyMs = time.Since(start).Milliseconds()
		return res, nil
	}

	// Step 1: Discover matching seed entities within department-authorized KBs (using LIKE-escaped sub-terms)
	escapedTerms := make([]string, len(terms))
	for i, t := range terms {
		escapedTerms[i] = escapeLikePattern(t)
	}
	seedSQL := `
		SELECT e.id, e.kb_id, COALESCE(e.doc_id,''), e.name, e.entity_type, e.description,
		       COALESCE(e.aliases,'{}'), COALESCE(e.weight,1.0), COALESCE(e.source_chunk_ids,'{}'), COALESCE(e.extraction_mode,'rule')
		FROM kb_entities e
		JOIN knowledge_bases kb ON kb.id = e.kb_id
		WHERE kb.allowed_dept_ids && $1::text[]
		  AND (
		    strpos(lower($2), lower(e.name)) > 0
		    OR EXISTS (SELECT 1 FROM unnest($3::text[]) t WHERE e.name ILIKE '%' || t || '%' ESCAPE '\' OR e.description ILIKE '%' || t || '%' ESCAPE '\')
		    OR EXISTS (SELECT 1 FROM unnest(COALESCE(e.aliases,'{}')) al WHERE al <> '' AND strpos(lower($2), lower(al)) > 0)
		    OR COALESCE(word_similarity($2, e.name), 0) > 0.25
		  )
	`
	args := []any{userDeptIDs, query, escapedTerms}
	if len(kbIDs) > 0 {
		args = append(args, kbIDs)
		seedSQL += fmt.Sprintf(` AND e.kb_id = ANY($%d::text[])`, len(args))
	}
	seedSQL += ` ORDER BY COALESCE(word_similarity($2, e.name), 0) DESC, e.weight DESC LIMIT 8`

	seedNames := make([]string, 0)
	seedKBIDs := make([]string, 0)
	seenSeed := map[string]bool{}
	if rows, err := p.store.Pool.Query(ctx, seedSQL, args...); err == nil {
		for rows.Next() {
			var e KGEntityV11
			if rows.Scan(&e.ID, &e.KBID, &e.DocID, &e.Name, &e.EntityType, &e.Description, &e.Aliases, &e.Weight, &e.SourceChunkIDs, &e.ExtractionMode) == nil {
				res.SeedEntities = append(res.SeedEntities, e)
				if !seenSeed[strings.ToLower(e.Name)] {
					seenSeed[strings.ToLower(e.Name)] = true
					seedNames = append(seedNames, e.Name)
					seedKBIDs = append(seedKBIDs, e.KBID)
				}
			}
		}
		rows.Close()
	}

	if len(seedNames) == 0 {
		res.LatencyMs = time.Since(start).Milliseconds()
		return res, nil
	}

	// Step 2: PG17 WITH RECURSIVE 2-hop bidirectional traversal
	walkSQL := `
		WITH RECURSIVE graph_walk(hop, kb_id, cur_entity, source_entity, relation, target_entity, evidence, weight, chunk_ids, visited) AS (
			SELECT 1, r.kb_id,
			       CASE WHEN lower(r.source_entity) = ANY($1::text[]) THEN r.target_entity ELSE r.source_entity END,
			       r.source_entity, r.relation, r.target_entity, r.evidence, COALESCE(r.weight,1.0),
			       COALESCE(r.source_chunk_ids,'{}'),
			       ARRAY[lower(r.source_entity), lower(r.target_entity)]
			FROM kb_relations r
			JOIN knowledge_bases kb ON kb.id = r.kb_id
			WHERE kb.allowed_dept_ids && $2::text[]
			  AND (lower(r.source_entity) = ANY($1::text[]) OR lower(r.target_entity) = ANY($1::text[]))
			  AND ($3::text[] = '{}'::text[] OR r.kb_id = ANY($3::text[]))
			UNION ALL
			SELECT gw.hop + 1, r.kb_id,
			       CASE WHEN lower(r.source_entity) = lower(gw.cur_entity) THEN r.target_entity ELSE r.source_entity END,
			       r.source_entity, r.relation, r.target_entity, r.evidence, COALESCE(r.weight,1.0),
			       COALESCE(r.source_chunk_ids,'{}'),
			       gw.visited || CASE WHEN lower(r.source_entity) = lower(gw.cur_entity) THEN lower(r.target_entity) ELSE lower(r.source_entity) END
			FROM graph_walk gw
			JOIN kb_relations r ON r.kb_id = gw.kb_id
			WHERE gw.hop < $4
			  AND (lower(r.source_entity) = lower(gw.cur_entity) OR lower(r.target_entity) = lower(gw.cur_entity))
			  AND NOT (
			    CASE WHEN lower(r.source_entity) = lower(gw.cur_entity) THEN lower(r.target_entity) ELSE lower(r.source_entity) END
			    = ANY(gw.visited)
			  )
		)
		SELECT DISTINCT hop, source_entity, relation, target_entity, evidence, weight, chunk_ids
		FROM graph_walk
		ORDER BY hop ASC, weight DESC
		LIMIT 28
	`
	lowerSeeds := make([]string, len(seedNames))
	for i, s := range seedNames {
		lowerSeeds[i] = strings.ToLower(s)
	}
	kbFilter := kbIDs
	if kbFilter == nil {
		kbFilter = []string{}
	}

	reachedNames := make(map[string]bool)
	for _, s := range seedNames {
		reachedNames[strings.ToLower(s)] = true
	}
	linkedChunkIDs := make([]string, 0)
	for _, se := range res.SeedEntities {
		linkedChunkIDs = append(linkedChunkIDs, se.SourceChunkIDs...)
	}

	if rows, err := p.store.Pool.Query(ctx, walkSQL, lowerSeeds, userDeptIDs, kbFilter, maxHops); err == nil {
		seenEdge := map[string]bool{}
		for rows.Next() {
			var pe GraphPathEdge
			var cids []string
			if rows.Scan(&pe.Hop, &pe.SourceEntity, &pe.Relation, &pe.TargetEntity, &pe.Evidence, &pe.Weight, &cids) == nil {
				ek := strings.ToLower(pe.SourceEntity + "|" + pe.Relation + "|" + pe.TargetEntity)
				if !seenEdge[ek] {
					seenEdge[ek] = true
					res.Paths = append(res.Paths, pe)
					reachedNames[strings.ToLower(pe.SourceEntity)] = true
					reachedNames[strings.ToLower(pe.TargetEntity)] = true
					linkedChunkIDs = append(linkedChunkIDs, cids...)
				}
			}
		}
		rows.Close()
	}

	// Step 3: Fetch reached entity node metadata (strictly preserving kbFilter scope)
	lowerReached := make([]string, 0, len(reachedNames))
	for k := range reachedNames {
		lowerReached = append(lowerReached, k)
	}
	if len(lowerReached) > 0 {
		if rows, err := p.store.Pool.Query(ctx, `
			SELECT e.id, e.kb_id, COALESCE(e.doc_id,''), e.name, e.entity_type, e.description,
			       COALESCE(e.aliases,'{}'), COALESCE(e.weight,1.0), COALESCE(e.source_chunk_ids,'{}'), COALESCE(e.extraction_mode,'rule')
			FROM kb_entities e
			JOIN knowledge_bases kb ON kb.id = e.kb_id
			WHERE kb.allowed_dept_ids && $1::text[]
			  AND lower(e.name) = ANY($2::text[])
			  AND ($3::text[] = '{}'::text[] OR e.kb_id = ANY($3::text[]))
			LIMIT 24
		`, userDeptIDs, lowerReached, kbFilter); err == nil {
			for rows.Next() {
				var e KGEntityV11
				if rows.Scan(&e.ID, &e.KBID, &e.DocID, &e.Name, &e.EntityType, &e.Description, &e.Aliases, &e.Weight, &e.SourceChunkIDs, &e.ExtractionMode) == nil {
					res.ReachedNodes = append(res.ReachedNodes, e)
				}
			}
			rows.Close()
		}
	}

	// Step 4: Retrieve linked source chunks for verifiable GraphRAG citations (strictly preserving kbFilter scope)
	linkedChunkIDs = mergeUniqueStrings(nil, linkedChunkIDs)
	if len(linkedChunkIDs) > 0 {
		if rows, err := p.store.Pool.Query(ctx, `
			SELECT c.id, d.id, kb.id, kb.name, d.filename, COALESCE(c.heading_path,''), c.content, COALESCE(d.doc_type,'document')
			FROM kb_chunks c
			JOIN kb_documents d ON d.id = c.doc_id
			JOIN knowledge_bases kb ON kb.id = c.kb_id
			WHERE c.enabled = TRUE
			  AND c.id = ANY($1::text[])
			  AND kb.allowed_dept_ids && $2::text[]
			  AND ($3::text[] = '{}'::text[] OR c.kb_id = ANY($3::text[]))
			LIMIT 8
		`, linkedChunkIDs, userDeptIDs, kbFilter); err == nil {
			for rows.Next() {
				var h RankedHit
				if rows.Scan(&h.ChunkID, &h.DocumentID, &h.KBID, &h.KBName, &h.Title, &h.HeadingPath, &h.Content, &h.DocType) == nil {
					h.Score = 0.72
					h.MatchType = "graph_2hop"
					res.LinkedChunks = append(res.LinkedChunks, h)
				}
			}
			rows.Close()
		}
	}

	// Format concise reasoning chain summary for Eino Agent & UI
	var sb strings.Builder
	fmt.Fprintf(&sb, "命中 %d 个图谱种子实体，完成 %d-Hop 推理发现 %d 条关联关系：\n", len(res.SeedEntities), maxHops, len(res.Paths))
	for i, pe := range res.Paths {
		if i >= 12 {
			break
		}
		fmt.Fprintf(&sb, "- [Hop %d] %s --(%s)--> %s", pe.Hop, pe.SourceEntity, pe.Relation, pe.TargetEntity)
		if pe.Evidence != "" {
			fmt.Fprintf(&sb, "｜依据：%s", pe.Evidence)
		}
		sb.WriteString("\n")
	}
	res.SummaryText = strings.TrimSpace(sb.String())
	res.LatencyMs = time.Since(start).Milliseconds()
	_ = seedKBIDs
	return res, nil
}

func (p *PGKnowledgeEngine) isLightRAGModuleActive(ctx context.Context) bool {
	if p == nil || p.store == nil {
		return false
	}
	var active string
	_ = p.store.Pool.QueryRow(ctx, `SELECT COALESCE(value->'knowledge_engine'->>'active','pgvector') FROM system_settings WHERE key='pluggable_modules'`).Scan(&active)
	return active == "lightrag"
}

// ==================== 4. REAL PLUGGABLE HKUDS/LIGHTRAG REST CLIENT ====================

// LightRAGClient talks to a standard HKUDS/LightRAG HTTP Server (default port 9621).
type LightRAGClient struct {
	BaseURL string
	APIKey  string
	Client  *http.Client
}

func NewLightRAGClient(baseURL, apiKey string) *LightRAGClient {
	return &LightRAGClient{
		BaseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		APIKey:  strings.TrimSpace(apiKey),
		Client:  &http.Client{Timeout: 30 * time.Second},
	}
}

func (c *LightRAGClient) doJSON(ctx context.Context, method, path string, payload any) ([]byte, int, error) {
	if c.BaseURL == "" {
		return nil, 0, fmt.Errorf("LightRAG base_url is empty")
	}
	if err := security.ValidateServiceEndpointURL(c.BaseURL); err != nil {
		return nil, 0, fmt.Errorf("LightRAG endpoint blocked by SSRF policy: %w", err)
	}
	var body io.Reader
	if payload != nil {
		b, _ := json.Marshal(payload)
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, body)
	if err != nil {
		return nil, 0, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.APIKey != "" {
		req.Header.Set("X-API-Key", c.APIKey)
		req.Header.Set("Authorization", "Bearer "+c.APIKey)
	}
	resp, err := c.Client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return raw, resp.StatusCode, nil
}

func (c *LightRAGClient) HealthCheck(ctx context.Context) (string, error) {
	raw, code, err := c.doJSON(ctx, http.MethodGet, "/health", nil)
	if err != nil {
		return "", err
	}
	if code >= 200 && code < 300 {
		return string(raw), nil
	}
	// Some LightRAG builds expose /graph/label/list instead of /health
	raw2, code2, err2 := c.doJSON(ctx, http.MethodGet, "/graph/label/list", nil)
	if err2 == nil && code2 >= 200 && code2 < 300 {
		return string(raw2), nil
	}
	return "", fmt.Errorf("LightRAG HTTP %d: %s", code, string(raw))
}

func (c *LightRAGClient) InsertText(ctx context.Context, text, description string) error {
	raw, code, err := c.doJSON(ctx, http.MethodPost, "/documents/text", map[string]any{
		"text":        text,
		"description": description,
	})
	if err != nil {
		return err
	}
	if code >= 400 {
		return fmt.Errorf("LightRAG /documents/text HTTP %d: %s", code, string(raw))
	}
	return nil
}

func (c *LightRAGClient) Query(ctx context.Context, query, mode string) (string, error) {
	if mode == "" {
		mode = "hybrid"
	}
	raw, code, err := c.doJSON(ctx, http.MethodPost, "/query", map[string]any{
		"query": query,
		"mode":  mode,
	})
	if err != nil {
		return "", err
	}
	if code >= 400 {
		return "", fmt.Errorf("LightRAG /query HTTP %d: %s", code, string(raw))
	}
	var out struct {
		Response string `json:"response"`
		Result   string `json:"result"`
	}
	if json.Unmarshal(raw, &out) == nil {
		if out.Response != "" {
			return out.Response, nil
		}
		if out.Result != "" {
			return out.Result, nil
		}
	}
	return string(raw), nil
}

func (c *LightRAGClient) FetchGraphSnapshot(ctx context.Context, kbID, label string, maxDepth, maxNodes int) ([]KGEntityV11, []KGRelationV11, error) {
	if label == "" {
		label = "*"
	}
	if maxDepth <= 0 {
		maxDepth = 2
	}
	if maxNodes <= 0 {
		maxNodes = 200
	}
	qPath := fmt.Sprintf("/graphs?label=%s&max_depth=%d&max_nodes=%d", url.QueryEscape(label), maxDepth, maxNodes)
	raw, code, err := c.doJSON(ctx, http.MethodGet, qPath, nil)
	if err != nil {
		return nil, nil, err
	}
	if code >= 400 {
		return nil, nil, fmt.Errorf("LightRAG /graphs HTTP %d: %s", code, string(raw))
	}
	var payload struct {
		Nodes []struct {
			ID         string         `json:"id"`
			Labels     []string       `json:"labels"`
			Properties map[string]any `json:"properties"`
		} `json:"nodes"`
		Edges []struct {
			ID         string         `json:"id"`
			Source     string         `json:"source"`
			Target     string         `json:"target"`
			Type       string         `json:"type"`
			Properties map[string]any `json:"properties"`
		} `json:"edges"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, nil, fmt.Errorf("parse LightRAG /graphs: %w", err)
	}
	ents := make([]KGEntityV11, 0, len(payload.Nodes))
	for _, n := range payload.Nodes {
		name := n.ID
		if v, ok := n.Properties["entity_id"].(string); ok && v != "" {
			name = v
		}
		etype := "concept"
		if v, ok := n.Properties["entity_type"].(string); ok && v != "" {
			etype = normalizeKGEntityType(v)
		} else if len(n.Labels) > 0 {
			etype = normalizeKGEntityType(n.Labels[0])
		}
		desc, _ := n.Properties["description"].(string)
		ents = append(ents, KGEntityV11{
			ID: "ent-" + uuid.NewString()[:8], KBID: kbID, Name: name, EntityType: etype,
			Description: desc, Aliases: []string{}, Weight: 1.0, SourceChunkIDs: []string{}, ExtractionMode: "lightrag",
		})
	}
	rels := make([]KGRelationV11, 0, len(payload.Edges))
	for _, e := range payload.Edges {
		relName := e.Type
		if relName == "" {
			if kw, ok := e.Properties["keywords"].(string); ok && kw != "" {
				relName = kw
			} else {
				relName = "关联"
			}
		}
		ev, _ := e.Properties["description"].(string)
		rels = append(rels, KGRelationV11{
			ID: "rel-" + uuid.NewString()[:8], KBID: kbID, SourceEntity: e.Source,
			Relation: relName, TargetEntity: e.Target, Evidence: ev,
			Weight: 1.0, SourceChunkIDs: []string{}, ExtractionMode: "lightrag",
		})
	}
	return ents, rels, nil
}

func mergeUniqueStrings(a, b []string) []string {
	seen := make(map[string]bool)
	out := make([]string, 0, len(a)+len(b))
	for _, s := range append(a, b...) {
		s = strings.TrimSpace(s)
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

func nonNilStrings(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
