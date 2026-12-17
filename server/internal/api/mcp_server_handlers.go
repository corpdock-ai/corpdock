package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// Built-in CorpDock MCP Server (Streamable HTTP JSON-RPC 2.0)
// Allows external AI clients (Cursor, Claude Desktop, Claude Code, WorkBuddy, Antigravity)
// to connect directly to CorpDock's Hybrid RAG, Document Reader, Living Wiki, and Knowledge Graph
// using scoped Enterprise API Keys (cd_sk_...) or user JWTs with strict department RBAC enforcement.

type mcpJSONRPCRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      any             `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type mcpToolDef struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

func builtInMCPToolCatalog() []mcpToolDef {
	return []mcpToolDef{
		{
			Name:        "corpdock_list_knowledge_bases",
			Description: "列出当前账号/部门有权访问的企业知识库清单（含知识库 ID、文档数、切片数与默认向量模型）。",
			InputSchema: map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			},
		},
		{
			Name:        "corpdock_kb_search",
			Description: "在企业授权知识库中执行混合检索（pgvector HNSW 语义 + BM25 关键词 + 远端 Cross-Encoder 精排 + GraphRAG 融合），支持按 kb_ids、doc_ids 或标签精准限定范围并返回原文出处。",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "检索问题或关键词（必填）",
					},
					"kb_ids": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "可选：限定检索的知识库 ID 列表",
					},
					"doc_ids": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "可选：限定检索的具体文档 ID 列表",
					},
					"tags": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "可选：按文档标签过滤",
					},
					"top_k": map[string]any{
						"type":        "integer",
						"description": "返回切片数量上限（默认 6，最大 20）",
					},
					"retrieval_mode": map[string]any{
						"type":        "string",
						"enum":        []string{"hybrid", "vector", "fulltext"},
						"description": "检索模式（默认 hybrid）",
					},
				},
				"required": []string{"query"},
			},
		},
		{
			Name:        "corpdock_kb_read_document",
			Description: "按文档 ID 顺序精读指定知识库文档的连续切片窗口（适合查阅完整条款、财务报表或技术规范原文）。",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"doc_id": map[string]any{
						"type":        "string",
						"description": "目标文档 ID（可从 corpdock_kb_search 结果获取）",
					},
					"start_chunk": map[string]any{
						"type":        "integer",
						"description": "起始切片索引（默认 0）",
					},
					"limit": map[string]any{
						"type":        "integer",
						"description": "读取切片条数（默认 8，最大 25）",
					},
				},
				"required": []string{"doc_id"},
			},
		},
		{
			Name:        "corpdock_wiki_search",
			Description: "在当前部门有权访问的企业 Living Wiki（团队文档与代码 DeepWiki）中检索相关词条与正文摘要。",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "检索关键词或词条名称",
					},
					"limit": map[string]any{
						"type":        "integer",
						"description": "返回词条数量（默认 6，最大 15）",
					},
				},
				"required": []string{"query"},
			},
		},
		{
			Name:        "corpdock_graph_query",
			Description: "在授权知识库的知识图谱中执行 1~2 跳实体与关系路径查询，适合跨文档人物/系统/合规依赖关联分析。",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "要查询的实体名称或关联问题",
					},
					"kb_ids": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "可选：限定图谱查询的知识库 ID 列表",
					},
					"max_hops": map[string]any{
						"type":        "integer",
						"description": "图谱跳数（1 或 2，默认 2）",
					},
				},
				"required": []string{"query"},
			},
		},
	}
}

func (s *Server) authenticateMCPRequest(w http.ResponseWriter, r *http.Request) (RequestPrincipal, string, int, string) {
	rawBearer := ""
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		rawBearer = strings.TrimSpace(auth[7:])
	}
	apiKeyHdr := strings.TrimSpace(r.Header.Get("X-API-Key"))

	// 1. Enterprise scoped API Key (cd_sk_...)
	if strings.HasPrefix(rawBearer, "cd_sk_") || strings.HasPrefix(apiKeyHdr, "cd_sk_") {
		authKey, status, msg, _, _ := s.authenticateAPIKey(w, r)
		if authKey == nil {
			return RequestPrincipal{}, "", status, msg
		}
		return authKey.Principal, "api_key:" + authKey.KeyPrefix, http.StatusOK, ""
	}

	// 2. Standard signed-in User JWT (for Web UI live MCP test & internal sessions)
	if rawBearer != "" {
		claims, err := VerifyPrincipalToken(s.cfg.MasterKey, rawBearer)
		if err != nil {
			return RequestPrincipal{}, "", http.StatusUnauthorized, "Invalid or expired Bearer token"
		}
		p, ok := s.loadPrincipalFromDB(r.Context(), claims.Sub, "jwt")
		if !ok {
			return RequestPrincipal{}, "", http.StatusUnauthorized, "User account not found"
		}
		if p.Status == "disabled" {
			return RequestPrincipal{}, "", http.StatusForbidden, "User account disabled"
		}
		if !IsTokenVersionValid(claims.Tv, p.TokenVersion) {
			return RequestPrincipal{}, "", http.StatusUnauthorized, "Token revoked"
		}
		return p, "jwt:" + p.UserID, http.StatusOK, ""
	}

	return RequestPrincipal{}, "", http.StatusUnauthorized, "Missing credentials (pass Authorization: Bearer cd_sk_... or user JWT)"
}

func writeMCPRPCResult(w http.ResponseWriter, id any, result any) {
	writeJSON(w, http.StatusOK, map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"result":  result,
	})
}

func writeMCPRPCError(w http.ResponseWriter, id any, code int, msg string) {
	writeJSON(w, http.StatusOK, map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"error": map[string]any{
			"code":    code,
			"message": msg,
		},
	})
}

func (s *Server) handleBuiltInMCPInfo(w http.ResponseWriter, r *http.Request) {
	p, _, status, errMsg := s.authenticateMCPRequest(w, r)
	if status != http.StatusOK {
		writeJSON(w, status, map[string]string{"error": errMsg})
		return
	}
	tools := builtInMCPToolCatalog()
	names := make([]string, 0, len(tools))
	for _, t := range tools {
		names = append(names, t.Name)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"server":            "corpdock-mcp-server",
		"version":           "0.1.215",
		"transport":         "streamable-http",
		"endpoint":          "/api/v1/mcp",
		"protocol_versions": []string{"2026-07-28", "2025-11-25"},
		"principal":         p.Username,
		"department":        p.DepartmentName,
		"tools":             names,
	})
}

func (s *Server) handleBuiltInMCPPost(w http.ResponseWriter, r *http.Request) {
	p, authTag, status, errMsg := s.authenticateMCPRequest(w, r)
	if status != http.StatusOK {
		writeJSON(w, status, map[string]string{"error": errMsg})
		return
	}
	ctx := context.WithValue(r.Context(), principalCtxKey{}, p)
	r = r.WithContext(ctx)

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		writeMCPRPCError(w, nil, -32700, "Failed to read request body")
		return
	}
	var rpc mcpJSONRPCRequest
	if err := json.Unmarshal(rawBody, &rpc); err != nil || strings.TrimSpace(rpc.Method) == "" {
		writeMCPRPCError(w, nil, -32700, "Invalid JSON-RPC 2.0 request")
		return
	}

	switch rpc.Method {
	case "initialize":
		protoVer := "2025-11-25"
		var initParams struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		if len(rpc.Params) > 0 && json.Unmarshal(rpc.Params, &initParams) == nil {
			if initParams.ProtocolVersion == "2026-07-28" || initParams.ProtocolVersion == "2025-11-25" || initParams.ProtocolVersion == "2024-11-05" {
				protoVer = initParams.ProtocolVersion
			}
		}
		writeMCPRPCResult(w, rpc.ID, map[string]any{
			"protocolVersion": protoVer,
			"capabilities": map[string]any{
				"tools": map[string]any{"listChanged": false},
			},
			"serverInfo": map[string]any{
				"name":    "corpdock-mcp-server",
				"version": "0.1.215",
			},
			"instructions": "CorpDock Enterprise Knowledge MCP Server (RBAC-enforced). Call corpdock_list_knowledge_bases first to discover authorized knowledge bases, then corpdock_kb_search / corpdock_kb_read_document / corpdock_wiki_search / corpdock_graph_query.",
		})
	case "notifications/initialized":
		w.WriteHeader(http.StatusAccepted)
	case "ping":
		writeMCPRPCResult(w, rpc.ID, map[string]any{})
	case "tools/list":
		writeMCPRPCResult(w, rpc.ID, map[string]any{
			"tools": builtInMCPToolCatalog(),
		})
	case "tools/call":
		var callParams struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(rpc.Params, &callParams); err != nil || strings.TrimSpace(callParams.Name) == "" {
			writeMCPRPCError(w, rpc.ID, -32602, "Invalid tools/call params")
			return
		}
		outText, isErr := s.executeBuiltInMCPTool(ctx, p, strings.TrimSpace(callParams.Name), callParams.Arguments)
		s.audit(ctx, r, "mcp_server_tool_call", "mcp_tool", callParams.Name, map[string]any{
			"auth": authTag, "is_error": isErr,
		})
		writeMCPRPCResult(w, rpc.ID, map[string]any{
			"content": []map[string]any{
				{"type": "text", "text": outText},
			},
			"isError": isErr,
		})
	default:
		writeMCPRPCError(w, rpc.ID, -32601, "Method not found: "+rpc.Method)
	}
}

func (s *Server) executeBuiltInMCPTool(ctx context.Context, p RequestPrincipal, name string, rawArgs json.RawMessage) (string, bool) {
	if s.store == nil || s.store.Pool == nil {
		return "CorpDock database is unavailable", true
	}
	switch name {
	case "corpdock_list_knowledge_bases":
		q := `
			SELECT kb.id, kb.name, COALESCE(kb.description,''), COALESCE(kb.embedding_model,''),
			       (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id) AS doc_cnt,
			       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id AND c.enabled = TRUE) AS chunk_cnt
			FROM knowledge_bases kb
		`
		var qArgs []any
		if !p.IsSuperAdmin() {
			q += ` WHERE kb.allowed_dept_ids && $1::text[]`
			qArgs = append(qArgs, p.DeptChain)
		}
		q += ` ORDER BY kb.updated_at DESC LIMIT 100`
		rows, err := s.store.Pool.Query(ctx, q, qArgs...)
		if err != nil {
			return "Failed to list knowledge bases: " + err.Error(), true
		}
		defer rows.Close()
		items := make([]map[string]any, 0)
		for rows.Next() {
			var id, kbName, desc, emb string
			var docs, chunks int
			if rows.Scan(&id, &kbName, &desc, &emb, &docs, &chunks) == nil {
				items = append(items, map[string]any{
					"id": id, "name": kbName, "description": desc,
					"embedding_model": emb, "doc_count": docs, "chunk_count": chunks,
				})
			}
		}
		b, _ := json.MarshalIndent(map[string]any{"count": len(items), "knowledge_bases": items}, "", "  ")
		return string(b), false

	case "corpdock_kb_search":
		var args struct {
			Query         string   `json:"query"`
			KBIDs         []string `json:"kb_ids"`
			DocIDs        []string `json:"doc_ids"`
			Tags          []string `json:"tags"`
			TopK          int      `json:"top_k"`
			RetrievalMode string   `json:"retrieval_mode"`
		}
		_ = json.Unmarshal(rawArgs, &args)
		if strings.TrimSpace(args.Query) == "" {
			return "Parameter 'query' is required", true
		}
		if args.TopK <= 0 {
			args.TopK = 6
		}
		if args.TopK > 20 {
			args.TopK = 20
		}
		if args.RetrievalMode == "" {
			args.RetrievalMode = "hybrid"
		}
		req := drivers.AdvancedSearchRequest{
			Query:         strings.TrimSpace(args.Query),
			KBIDs:         args.KBIDs,
			DocIDs:        args.DocIDs,
			Tags:          args.Tags,
			TopK:          args.TopK,
			RetrievalMode: args.RetrievalMode,
		}
		req, _ = enforceSearchRBAC(p, req)
		if p.IsSuperAdmin() && len(req.UserDeptIDs) == 0 {
			req.UserDeptIDs = s.loadAllDepartmentIDs(ctx)
		}
		if !p.IsSuperAdmin() && len(req.KBIDs) > 0 {
			safeKBs := make([]string, 0, len(req.KBIDs))
			for _, kid := range req.KBIDs {
				if s.canAccessKB(ctx, kid) {
					safeKBs = append(safeKBs, kid)
				}
			}
			if len(safeKBs) == 0 {
				return `{"items":[],"note":"No authorized knowledge bases matched kb_ids"}`, false
			}
			req.KBIDs = safeKBs
		}
		pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
		if !ok {
			return "PGKnowledgeEngine unavailable", true
		}
		resp, err := pgk.AdvancedSearch(ctx, req)
		if err != nil {
			return "Search failed: " + err.Error(), true
		}
		b, _ := json.MarshalIndent(resp, "", "  ")
		return string(b), false

	case "corpdock_kb_read_document":
		var args struct {
			DocID      string `json:"doc_id"`
			StartChunk int    `json:"start_chunk"`
			Limit      int    `json:"limit"`
		}
		_ = json.Unmarshal(rawArgs, &args)
		docID := strings.TrimSpace(args.DocID)
		if docID == "" {
			return "Parameter 'doc_id' is required", true
		}
		var kbID, filename string
		if err := s.store.Pool.QueryRow(ctx, `SELECT kb_id, filename FROM kb_documents WHERE id=$1`, docID).Scan(&kbID, &filename); err != nil {
			return "Document not found: " + docID, true
		}
		if !s.canAccessKB(ctx, kbID) {
			return "Permission denied: your department cannot access this document", true
		}
		if args.StartChunk < 0 {
			args.StartChunk = 0
		}
		if args.Limit <= 0 {
			args.Limit = 8
		}
		if args.Limit > 25 {
			args.Limit = 25
		}
		rows, err := s.store.Pool.Query(ctx, `
			SELECT chunk_index, COALESCE(heading_path,''), content
			FROM kb_chunks
			WHERE doc_id=$1 AND enabled=TRUE AND chunk_index >= $2
			ORDER BY chunk_index ASC LIMIT $3
		`, docID, args.StartChunk, args.Limit)
		if err != nil {
			return "Failed to read chunks: " + err.Error(), true
		}
		defer rows.Close()
		chunks := make([]map[string]any, 0)
		for rows.Next() {
			var idx int
			var hp, content string
			if rows.Scan(&idx, &hp, &content) == nil {
				chunks = append(chunks, map[string]any{
					"chunk_index": idx, "heading_path": hp, "content": content,
				})
			}
		}
		b, _ := json.MarshalIndent(map[string]any{
			"doc_id": docID, "kb_id": kbID, "filename": filename,
			"start_chunk": args.StartChunk, "returned": len(chunks), "chunks": chunks,
		}, "", "  ")
		return string(b), false

	case "corpdock_wiki_search":
		var args struct {
			Query string `json:"query"`
			Limit int    `json:"limit"`
		}
		_ = json.Unmarshal(rawArgs, &args)
		q := strings.TrimSpace(args.Query)
		if q == "" {
			return "Parameter 'query' is required", true
		}
		if args.Limit <= 0 {
			args.Limit = 6
		}
		if args.Limit > 15 {
			args.Limit = 15
		}
		qLike := escapeLikeLiteral(q)
		sqlStr := `
			SELECT wp.id, wp.space_id, ws.name, wp.slug, wp.title, left(wp.content_md, 1500)
			FROM wiki_pages wp
			JOIN wiki_spaces ws ON ws.id = wp.space_id
			WHERE (wp.title ILIKE '%' || $1 || '%' ESCAPE '\' OR wp.content_md ILIKE '%' || $1 || '%' ESCAPE '\' OR wp.slug ILIKE '%' || $1 || '%' ESCAPE '\')
		`
		sqlArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			sqlStr += ` AND ws.allowed_dept_ids && $2::text[]`
			sqlArgs = append(sqlArgs, p.DeptChain)
		}
		sqlStr += fmt.Sprintf(` ORDER BY wp.updated_at DESC LIMIT %d`, args.Limit)
		rows, err := s.store.Pool.Query(ctx, sqlStr, sqlArgs...)
		if err != nil {
			return "Wiki search failed: " + err.Error(), true
		}
		defer rows.Close()
		pages := make([]map[string]any, 0)
		for rows.Next() {
			var pid, sid, sname, slug, title, body string
			if rows.Scan(&pid, &sid, &sname, &slug, &title, &body) == nil {
				pages = append(pages, map[string]any{
					"page_id": pid, "space_id": sid, "space_name": sname,
					"slug": slug, "title": title, "excerpt": body,
				})
			}
		}
		b, _ := json.MarshalIndent(map[string]any{"count": len(pages), "pages": pages}, "", "  ")
		return string(b), false

	case "corpdock_graph_query":
		var args struct {
			Query   string   `json:"query"`
			KBIDs   []string `json:"kb_ids"`
			MaxHops int      `json:"max_hops"`
		}
		_ = json.Unmarshal(rawArgs, &args)
		if strings.TrimSpace(args.Query) == "" {
			return "Parameter 'query' is required", true
		}
		if args.MaxHops <= 0 || args.MaxHops > 2 {
			args.MaxHops = 2
		}
		deptIDs := p.DeptChain
		if p.IsSuperAdmin() {
			deptIDs = s.loadAllDepartmentIDs(ctx)
		}
		kbIDs := args.KBIDs
		if !p.IsSuperAdmin() && len(kbIDs) > 0 {
			safe := make([]string, 0, len(kbIDs))
			for _, kid := range kbIDs {
				if s.canAccessKB(ctx, kid) {
					safe = append(safe, kid)
				}
			}
			kbIDs = safe
		}
		pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
		if !ok {
			return "PGKnowledgeEngine unavailable", true
		}
		gres, err := pgk.QueryGraph2Hop(ctx, strings.TrimSpace(args.Query), deptIDs, kbIDs, args.MaxHops)
		if err != nil {
			return "Graph query failed: " + err.Error(), true
		}
		b, _ := json.MarshalIndent(gres, "", "  ")
		return string(b), false

	default:
		return "Unknown MCP tool: " + name, true
	}
}
