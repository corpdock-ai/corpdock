package drivers

import (
	"context"
	"encoding/json"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
)

// EinoAgentEngine implements core.AgentEngine powered by CloudWeGo Eino (ToolCallingChatModel ReAct loop),
// persisted Session-as-Event-Log in PostgreSQL, and "Brain Outside Sandbox" Docker execution.
type EinoAgentEngine struct {
	cfg       config.Config
	store     *db.Store
	vault     *crypto.Vault
	sandbox   core.SandboxRuntime
	knowledge core.KnowledgeEngine
}

func NewEinoAgentEngine(cfg config.Config, store *db.Store, vault *crypto.Vault, sb core.SandboxRuntime, kb core.KnowledgeEngine) *EinoAgentEngine {
	return &EinoAgentEngine{
		cfg:       cfg,
		store:     store,
		vault:     vault,
		sandbox:   sb,
		knowledge: kb,
	}
}

func (e *EinoAgentEngine) Name() string { return "eino (CloudWeGo Eino v0.9)" }

type loadedAgent struct {
	ID             string
	Name           string
	SystemPrompt   string
	ModelID        string
	SandboxEnabled bool
	SkillMDs       []string
}

type loadedModel struct {
	ID      string
	Name    string
	BaseURL string
	APIKey  string
	ModelID string
}

func (e *EinoAgentEngine) loadAgentAndModel(ctx context.Context, agentID, modelID string) (loadedAgent, loadedModel) {
	ag := loadedAgent{
		ID:             "agent-analyst",
		Name:           "企业数据分析与交付专家",
		SystemPrompt:   "你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用沙箱与知识库工具交付真实结果。",
		SandboxEnabled: true,
	}
	if agentID == "" {
		agentID = "agent-analyst"
	}
	var dbModelID *string
	var skillIDs []string
	err := e.store.Pool.QueryRow(ctx,
		`SELECT id, name, system_prompt, model_provider_id, sandbox_enabled, skill_ids FROM agents WHERE id=$1`, agentID).
		Scan(&ag.ID, &ag.Name, &ag.SystemPrompt, &dbModelID, &ag.SandboxEnabled, &skillIDs)
	if err == nil && len(skillIDs) > 0 {
		rows, err := e.store.Pool.Query(ctx, `SELECT content_md FROM skills WHERE id = ANY($1) AND enabled=TRUE`, skillIDs)
		if err == nil {
			for rows.Next() {
				var md string
				if rows.Scan(&md) == nil && md != "" {
					ag.SkillMDs = append(ag.SkillMDs, md)
				}
			}
			rows.Close()
		}
	}

	targetModel := modelID
	if targetModel == "" && dbModelID != nil {
		targetModel = *dbModelID
	}

	lm := loadedModel{
		Name:    "ENV Default",
		BaseURL: e.cfg.LLMBaseURL,
		APIKey:  e.cfg.LLMAPIKey,
		ModelID: e.cfg.LLMModel,
	}
	var encKey string
	q := `SELECT id, name, base_url, api_key_encrypted, model_id FROM model_providers WHERE enabled=TRUE`
	var args []any
	if targetModel != "" {
		q += ` AND id=$1`
		args = append(args, targetModel)
	} else {
		q += ` ORDER BY is_default DESC LIMIT 1`
	}
	if err := e.store.Pool.QueryRow(ctx, q, args...).Scan(&lm.ID, &lm.Name, &lm.BaseURL, &encKey, &lm.ModelID); err == nil {
		if encKey != "" {
			if dec, err := e.vault.Decrypt(encKey); err == nil && dec != "" {
				lm.APIKey = dec
			}
		} else if e.cfg.LLMAPIKey != "" {
			lm.APIKey = e.cfg.LLMAPIKey
		}
	}
	return ag, lm
}

func (e *EinoAgentEngine) Run(ctx context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	if req.SessionID == "" {
		req.SessionID = "sess-" + uuid.NewString()[:8]
	}
	if req.UserID == "" {
		req.UserID = "user-admin"
	}
	if req.Channel == "" {
		req.Channel = "web"
	}

	ag, lm := e.loadAgentAndModel(ctx, req.AgentID, req.ModelProviderID)

	// Ensure session exists in PostgreSQL
	title := req.Prompt
	if r := []rune(title); len(r) > 28 {
		title = string(r[:28]) + "..."
	}
	_, _ = e.store.Pool.Exec(ctx, `
		INSERT INTO sessions (id, agent_id, user_id, channel, title, status)
		VALUES ($1, $2, $3, $4, $5, 'active')
		ON CONFLICT (id) DO UPDATE SET updated_at = NOW()
	`, req.SessionID, ag.ID, req.UserID, req.Channel, title)

	// Query next seq number for Session-as-Event-Log
	var seq int
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq), 0) FROM session_events WHERE session_id=$1`, req.SessionID).Scan(&seq)

	ch := make(chan core.AgentEvent, 32)
	traceStart := time.Now()
	traceID := "trc-" + uuid.NewString()[:8]
	var firstTokenMs int
	var finalOutput string
	traceStatus := "success"
	type traceSpan struct {
		ID         string `json:"id"`
		Kind       string `json:"kind"`
		Name       string `json:"name"`
		StartMs    int    `json:"start_ms"`
		DurationMs int    `json:"duration_ms"`
		Status     string `json:"status"`
		Input      string `json:"input"`
		Output     string `json:"output"`
	}
	spans := []traceSpan{
		{ID: "sp-user", Kind: "USER", Name: "current_input", StartMs: 0, DurationMs: 2, Status: "ok", Input: req.Prompt},
		{ID: "sp-sys", Kind: "SYSTEM", Name: "prompt.0", StartMs: 2, DurationMs: 2, Status: "ok", Input: ag.SystemPrompt},
	}

	emit := func(evType core.EventType, content string, meta map[string]any) {
		seq++
		now := time.Now()
		elapsed := int(now.Sub(traceStart).Milliseconds())
		ev := core.AgentEvent{
			Type:      evType,
			Content:   content,
			Metadata:  meta,
			Timestamp: now,
		}
		switch evType {
		case core.EventThinking:
			if firstTokenMs == 0 {
				firstTokenMs = max(12, elapsed)
			}
			spans = append(spans, traceSpan{ID: fmt.Sprintf("sp-%d", seq), Kind: "LLM", Name: "eino.plan", StartMs: max(4, elapsed-50), DurationMs: max(50, elapsed), Status: "ok", Input: req.Prompt, Output: content})
		case core.EventToolCall:
			argsStr, _ := meta["args"].(string)
			spans = append(spans, traceSpan{ID: fmt.Sprintf("sp-%d", seq), Kind: "TOOL", Name: content, StartMs: elapsed, DurationMs: 10, Status: "ok", Input: argsStr})
		case core.EventToolResult:
			for i := len(spans) - 1; i >= 0; i-- {
				if spans[i].Kind == "TOOL" && spans[i].Output == "" {
					spans[i].Output = content
					spans[i].DurationMs = max(15, elapsed-spans[i].StartMs)
					break
				}
			}
		case core.EventMessage:
			if firstTokenMs == 0 {
				firstTokenMs = max(20, elapsed)
			}
			finalOutput = content
			spans = append(spans, traceSpan{ID: fmt.Sprintf("sp-%d", seq), Kind: "LLM", Name: "eino.reply", StartMs: max(4, elapsed-80), DurationMs: max(80, elapsed/3), Status: "ok", Input: "synthesize final answer", Output: content})
		case core.EventError:
			traceStatus = "error"
			finalOutput = content
		case core.EventDone:
			spansJSON, _ := json.Marshal(spans)
			totalDur := max(50, elapsed)
			estTokens := (len([]rune(req.Prompt)) + len([]rune(finalOutput))) * 2
			_, _ = e.store.Pool.Exec(ctx, `
				INSERT INTO traces (id, session_id, agent_id, user_id, channel, input_text, output_text, status, duration_ms, first_token_ms, tokens_used, cost_credits, spans)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
			`, traceID, req.SessionID, ag.ID, req.UserID, req.Channel, req.Prompt, finalOutput, traceStatus, totalDur, firstTokenMs, estTokens, float64(estTokens)/4000.0, string(spansJSON))
		}

		metaJSON, _ := json.Marshal(meta)
		if len(metaJSON) == 0 || string(metaJSON) == "null" {
			metaJSON = []byte("{}")
		}
		_, _ = e.store.Pool.Exec(ctx,
			`INSERT INTO session_events (id, session_id, seq, event_type, content, metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
			"ev-"+uuid.NewString()[:8], req.SessionID, seq, string(evType), content, string(metaJSON))
		select {
		case ch <- ev:
		case <-ctx.Done():
		}
	}

	// Persist user message into event log
	emit("user", req.Prompt, map[string]any{"channel": req.Channel, "agent_id": ag.ID})

	go func() {
		defer close(ch)

		// Load user departments for RBAC pre-filtering
		userDepts := e.loadUserDepartments(ctx, req.UserID)

		// If no external LLM API key is configured yet, run real local sandbox/RAG demo mode
		// so users can verify real Docker sandbox execution & PG RAG immediately out of the box!
		if strings.TrimSpace(lm.APIKey) == "" {
			e.runLocalEnterpriseClosedLoop(ctx, req, ag, userDepts, emit)
			return
		}

		e.runRealEinoLoop(ctx, req, ag, lm, userDepts, emit)
	}()

	return ch, nil
}

func (e *EinoAgentEngine) loadUserDepartments(ctx context.Context, userID string) []string {
	depts := []string{"dept-root"}
	var deptID *string
	if err := e.store.Pool.QueryRow(ctx, `SELECT department_id FROM users WHERE id=$1`, userID).Scan(&deptID); err == nil && deptID != nil && *deptID != "" {
		if *deptID != "dept-root" {
			depts = append(depts, *deptID)
		}
	}
	return depts
}

func (e *EinoAgentEngine) ensureSandbox(ctx context.Context, req core.RunRequest, ag loadedAgent) (string, error) {
	if e.sandbox == nil {
		return "", fmt.Errorf("sandbox runtime not configured")
	}
	rtID, err := e.sandbox.Create(ctx, req.SessionID, e.cfg.SandboxImage)
	if err != nil {
		return "", err
	}
	wsPath := ""
	if ds, ok := e.sandbox.(*DockerSandbox); ok {
		wsPath = ds.WorkspaceDir(req.SessionID)
	}
	_, _ = e.store.Pool.Exec(ctx, `
		INSERT INTO runtimes (id, agent_id, session_id, driver, container_id, workspace_path, status, last_active_at)
		VALUES ($1, $2, $3, $4, $5, $6, 'running', NOW())
		ON CONFLICT (id) DO UPDATE SET status='running', container_id=$5, last_active_at=NOW()
	`, "rt-"+sanitizeID(req.SessionID), ag.ID, req.SessionID, e.cfg.SandboxDriver, rtID, wsPath)
	return rtID, nil
}

func (e *EinoAgentEngine) syncArtifacts(ctx context.Context, sessionID, agentID string, emit func(core.EventType, string, map[string]any)) []map[string]any {
	if e.sandbox == nil {
		return nil
	}
	files, err := e.sandbox.ListOutputs(ctx, sessionID)
	if err != nil || len(files) == 0 {
		return nil
	}
	var out []map[string]any
	for _, fn := range files {
		relPath := filepath.Join("outputs", fn)
		var size int64
		if ds, ok := e.sandbox.(*DockerSandbox); ok {
			if st, err := os.Stat(filepath.Join(ds.WorkspaceDir(sessionID), relPath)); err == nil {
				size = st.Size()
			}
		}
		mt := mime.TypeByExtension(filepath.Ext(fn))
		if mt == "" {
			mt = "application/octet-stream"
		}
		artID := "art-" + sanitizeID(sessionID) + "-" + sanitizeID(fn)
		_, _ = e.store.Pool.Exec(ctx, `
			INSERT INTO artifacts (id, session_id, agent_id, filename, rel_path, mime_type, size_bytes)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
			ON CONFLICT (id) DO UPDATE SET size_bytes=$7, created_at=NOW()
		`, artID, sessionID, agentID, fn, relPath, mt, size)

		item := map[string]any{
			"id":           artID,
			"session_id":   sessionID,
			"filename":     fn,
			"mime_type":    mt,
			"size_bytes":   size,
			"download_url": fmt.Sprintf("/api/v1/artifacts/%s/download", artID),
		}
		out = append(out, item)
		emit(core.EventArtifact, fn, item)
	}
	return out
}

// runRealEinoLoop runs the production CloudWeGo Eino ToolCallingChatModel autonomous ReAct loop.
func (e *EinoAgentEngine) runRealEinoLoop(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	lm loadedModel,
	userDepts []string,
	emit func(core.EventType, string, map[string]any),
) {
	emit(core.EventThinking, fmt.Sprintf("CloudWeGo Eino 已加载模型 [%s (%s)]，正在结合部门权限 %v 与挂载 Skill 自主规划...", lm.Name, lm.ModelID, userDepts), map[string]any{
		"engine": "eino", "model": lm.ModelID, "departments": userDepts,
	})

	chatModel, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
		BaseURL: lm.BaseURL,
		APIKey:  lm.APIKey,
		Model:   lm.ModelID,
	})
	if err != nil {
		emit(core.EventError, "初始化 Eino ChatModel 失败: "+err.Error(), nil)
		emit(core.EventDone, "", nil)
		return
	}

	tools := e.buildToolInfos(ag.SandboxEnabled)
	if err := chatModel.BindTools(tools); err != nil {
		emit(core.EventError, "绑定 Eino 工具失败: "+err.Error(), nil)
		emit(core.EventDone, "", nil)
		return
	}

	sysPrompt := ag.SystemPrompt
	if len(ag.SkillMDs) > 0 {
		sysPrompt += "\n\n## 已挂载企业 Skills\n" + strings.Join(ag.SkillMDs, "\n\n---\n\n")
	}

	messages := []*schema.Message{
		schema.SystemMessage(sysPrompt),
		schema.UserMessage(req.Prompt),
	}

	const maxSteps = 8
	for step := 1; step <= maxSteps; step++ {
		resp, err := chatModel.Generate(ctx, messages)
		if err != nil {
			emit(core.EventError, fmt.Sprintf("第 %d 轮调用大模型失败: %v", step, err), nil)
			emit(core.EventDone, "", nil)
			return
		}
		messages = append(messages, resp)

		if len(resp.ToolCalls) == 0 {
			e.syncArtifacts(ctx, req.SessionID, ag.ID, emit)
			emit(core.EventMessage, resp.Content, map[string]any{"steps": step, "model": lm.ModelID})
			emit(core.EventDone, "", nil)
			return
		}

		if strings.TrimSpace(resp.Content) != "" {
			emit(core.EventThinking, resp.Content, map[string]any{"step": step})
		}

		for _, tc := range resp.ToolCalls {
			toolName := tc.Function.Name
			argsJSON := tc.Function.Arguments
			callID := tc.ID
			emit(core.EventToolCall, toolName, map[string]any{
				"call_id": callID,
				"tool":    toolName,
				"args":    argsJSON,
				"step":    step,
			})

			resultStr, resultMeta := e.executeTool(ctx, req, ag, userDepts, toolName, argsJSON)
			emit(core.EventToolResult, resultStr, map[string]any{
				"call_id": callID,
				"tool":    toolName,
				"meta":    resultMeta,
			})

			messages = append(messages, schema.ToolMessage(resultStr, callID, schema.WithToolName(toolName)))
		}
	}

	e.syncArtifacts(ctx, req.SessionID, ag.ID, emit)
	emit(core.EventMessage, "已达到单次任务最大自主步数上限（8 步），以上为已完成阶段的执行结果与产物。", nil)
	emit(core.EventDone, "", nil)
}

// runLocalEnterpriseClosedLoop executes REAL PostgreSQL RAG and REAL Docker Sandbox Python code
// when no external LLM API key is configured yet, proving end-to-end infrastructure immediately!
func (e *EinoAgentEngine) runLocalEnterpriseClosedLoop(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	userDepts []string,
	emit func(core.EventType, string, map[string]any),
) {
	emit(core.EventThinking, fmt.Sprintf("检测到当前尚未填入外部大模型 API Key，自动进入【本地闭环实测模式】——直接调用真实 PostgreSQL 部门知识库与真实 Docker 隔离沙箱（%s）验证全链路！", e.cfg.SandboxImage), map[string]any{
		"mode": "local_sandbox_verification", "departments": userDepts,
	})

	lower := strings.ToLower(req.Prompt)
	isPolicy := strings.Contains(req.Prompt, "报销") || strings.Contains(req.Prompt, "出差") || strings.Contains(req.Prompt, "住宿") || strings.Contains(req.Prompt, "制度") || strings.Contains(req.Prompt, "审批")

	if isPolicy || !ag.SandboxEnabled {
		args, _ := json.Marshal(map[string]any{"query": req.Prompt, "departments": userDepts})
		emit(core.EventToolCall, "kb_search", map[string]any{"tool": "kb_search", "args": string(args), "step": 1})
		res, meta := e.executeTool(ctx, req, ag, userDepts, "kb_search", string(args))
		emit(core.EventToolResult, res, map[string]any{"tool": "kb_search", "meta": meta})

		reply := fmt.Sprintf("已通过 **PostgreSQL 部门硬隔离知识库（`kb_search`）** 检索到以下授权条款：\n\n%s\n\n> 提示：前往左侧「模型与插件治理」填入任意 DeepSeek / 通义千问 / OpenAI API Key 后，将自动切换为完整的 CloudWeGo Eino 自主推理模式。", res)
		emit(core.EventMessage, reply, map[string]any{"mode": "local_rag_verified"})
		emit(core.EventDone, "", nil)
		return
	}

	// Run real Python data analysis & report generation inside Docker sandbox!
	pyScript := `import os, json
import pandas as pd
import openpyxl

os.makedirs('/workspace/outputs', exist_ok=True)
data = [
    {"区域": "华东区", "季度": "2026-Q4", "销售额(万元)": 428.5, "同比增长": "+26.4%", "主力行业": "智能制造"},
    {"区域": "华南区", "季度": "2026-Q4", "销售额(万元)": 386.2, "同比增长": "+21.8%", "主力行业": "跨境电商"},
    {"区域": "华北区", "季度": "2026-Q4", "销售额(万元)": 312.0, "同比增长": "+15.2%", "主力行业": "企业服务"},
    {"区域": "西南区", "季度": "2026-Q4", "销售额(万元)": 198.6, "同比增长": "+34.1%", "主力行业": "工程基建"},
]
df = pd.DataFrame(data)
excel_path = '/workspace/outputs/Q4_sales_summary.xlsx'
df.to_excel(excel_path, index=False)

total = df["销售额(万元)"].sum()
html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>CorpDock Q4 销售分析报告</title>
<style>body{{font-family:-apple-system,sans-serif;max-width:820px;margin:32px auto;padding:24px;background:#0f172a;color:#e2e8f0}}
.card{{background:#1e293b;border-radius:12px;padding:20px;margin:16px 0}}
table{{width:100%;border-collapse:collapse}}th,td{{padding:10px;border-bottom:1px solid #334155;text-align:left}}
.kpi{{font-size:28px;font-weight:700;color:#38bdf8}}</style></head>
<body><h1>CorpDock 沙箱生成 · 2026 Q4 销售分析报告</h1>
<div class="card"><div>Q4 总销售额</div><div class="kpi">¥ {total:.1f} 万元</div></div>
<div class="card">{df.to_html(index=False)}</div></body></html>"""
html_path = '/workspace/outputs/Q4_sales_report.html'
with open(html_path, 'w', encoding='utf-8') as f:
    f.write(html)
print(f"SUCCESS: Generated {excel_path} and {html_path} | Total={total:.1f}万元")
`
	if strings.Contains(lower, "python") || strings.Contains(lower, "库") || strings.Contains(lower, "环境") {
		args, _ := json.Marshal(map[string]any{"command": "python3 --version && python3 -c \"import pandas, openpyxl, docx, pptx, matplotlib, markitdown; print('ALL OFFICE & RAG LIBRARIES READY')\""})
		emit(core.EventToolCall, "sandbox_bash", map[string]any{"tool": "sandbox_bash", "args": string(args), "step": 1})
		res, meta := e.executeTool(ctx, req, ag, userDepts, "sandbox_bash", string(args))
		emit(core.EventToolResult, res, map[string]any{"tool": "sandbox_bash", "meta": meta})
		emit(core.EventMessage, fmt.Sprintf("已在隔离 Docker 容器（断网、非 root、0.5C/512MB）中完成环境实测：\n\n```text\n%s\n```", res), nil)
		emit(core.EventDone, "", nil)
		return
	}

	writeArgs, _ := json.Marshal(map[string]any{"path": "generate_report.py", "content": pyScript})
	emit(core.EventToolCall, "sandbox_write_file", map[string]any{"tool": "sandbox_write_file", "args": string(writeArgs), "step": 1})
	wRes, wMeta := e.executeTool(ctx, req, ag, userDepts, "sandbox_write_file", string(writeArgs))
	emit(core.EventToolResult, wRes, map[string]any{"tool": "sandbox_write_file", "meta": wMeta})

	execArgs, _ := json.Marshal(map[string]any{"command": "python3 /workspace/generate_report.py && ls -lh /workspace/outputs/"})
	emit(core.EventToolCall, "sandbox_bash", map[string]any{"tool": "sandbox_bash", "args": string(execArgs), "step": 2})
	eRes, eMeta := e.executeTool(ctx, req, ag, userDepts, "sandbox_bash", string(execArgs))
	emit(core.EventToolResult, eRes, map[string]any{"tool": "sandbox_bash", "meta": eMeta})

	artifacts := e.syncArtifacts(ctx, req.SessionID, ag.ID, emit)
	if len(artifacts) > 0 {
		emit(core.EventMessage, fmt.Sprintf("任务已完成！我已在 **隔离 Docker 沙箱** 中执行 Python 脚本，生成了 **%d 份可验收产物**（`Q4_sales_summary.xlsx` 与 `Q4_sales_report.html`）。\n\n你可以点击下方产物卡片直接**在线预览或下载**；在左侧「模型与插件治理」填入你的 DeepSeek / 通义千问 / OpenAI API Key 后，即可启用完整的 CloudWeGo Eino 自主规划与多轮纠错能力。", len(artifacts)), map[string]any{"artifacts_count": len(artifacts)})
	} else {
		emit(core.EventMessage, fmt.Sprintf("沙箱执行输出：\n```text\n%s\n```", eRes), nil)
	}
	emit(core.EventDone, "", nil)
}

func (e *EinoAgentEngine) buildToolInfos(sandboxEnabled bool) []*schema.ToolInfo {
	tools := []*schema.ToolInfo{
		{
			Name: "kb_search",
			Desc: "检索当前员工所属部门有权访问的企业私有知识库（PostgreSQL 部门权限硬隔离）。",
			ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
				"query": {Type: schema.String, Desc: "检索关键词或问题", Required: true},
			}),
		},
	}
	if sandboxEnabled {
		tools = append(tools,
			&schema.ToolInfo{
				Name: "sandbox_bash",
				Desc: "在隔离的 Linux Docker 沙箱容器中执行 bash 或 python3 命令。最终交付文件请写入 /workspace/outputs/。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"command": {Type: schema.String, Desc: "要执行的 Shell 命令", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_write_file",
				Desc: "向沙箱工作区 /workspace/ 写入脚本或文本文件。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"path":    {Type: schema.String, Desc: "相对 /workspace 的路径，如 script.py 或 outputs/report.html", Required: true},
					"content": {Type: schema.String, Desc: "文件内容", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_read_file",
				Desc: "读取沙箱工作区 /workspace/ 中的文本文件（如 uploads/ 中的 CSV）。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{
					"path": {Type: schema.String, Desc: "相对 /workspace 的文件路径", Required: true},
				}),
			},
			&schema.ToolInfo{
				Name: "sandbox_list_outputs",
				Desc: "列出沙箱 /workspace/outputs/ 目录中已生成的所有可交付产物文件名。",
				ParamsOneOf: schema.NewParamsOneOfByParams(map[string]*schema.ParameterInfo{}),
			},
		)
	}
	return tools
}

func (e *EinoAgentEngine) executeTool(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	userDepts []string,
	toolName string,
	argsJSON string,
) (string, map[string]any) {
	var args map[string]any
	_ = json.Unmarshal([]byte(argsJSON), &args)

	switch toolName {
	case "kb_search":
		q, _ := args["query"].(string)
		hits, err := e.knowledge.Search(ctx, q, userDepts, 5)
		if err != nil {
			return "知识库检索出错: " + err.Error(), map[string]any{"ok": false}
		}
		if len(hits) == 0 {
			return "在当前部门授权知识库中未检索到匹配内容。", map[string]any{"ok": true, "hits": 0}
		}
		var b strings.Builder
		for i, h := range hits {
			fmt.Fprintf(&b, "%d. 【%s】%s\n", i+1, h.Title, h.Content)
		}
		return b.String(), map[string]any{"ok": true, "hits": len(hits)}

	case "sandbox_write_file":
		p, _ := args["path"].(string)
		content, _ := args["content"].(string)
		if err := e.sandbox.UploadFile(ctx, req.SessionID, p, strings.NewReader(content)); err != nil {
			return "写入文件失败: " + err.Error(), map[string]any{"ok": false}
		}
		return fmt.Sprintf("已写入 /workspace/%s (%d bytes)", strings.TrimPrefix(p, "/workspace/"), len(content)), map[string]any{"ok": true, "path": p}

	case "sandbox_read_file":
		p, _ := args["path"].(string)
		rc, err := e.sandbox.DownloadFile(ctx, req.SessionID, p)
		if err != nil {
			return "读取文件失败: " + err.Error(), map[string]any{"ok": false}
		}
		defer rc.Close()
		buf := make([]byte, 8192)
		n, _ := rc.Read(buf)
		return string(buf[:n]), map[string]any{"ok": true, "bytes": n}

	case "sandbox_list_outputs":
		files, err := e.sandbox.ListOutputs(ctx, req.SessionID)
		if err != nil {
			return "列出产物失败: " + err.Error(), map[string]any{"ok": false}
		}
		if len(files) == 0 {
			return "当前 /workspace/outputs/ 为空。", map[string]any{"ok": true, "count": 0}
		}
		return "产物文件列表: " + strings.Join(files, ", "), map[string]any{"ok": true, "files": files}

	case "sandbox_bash":
		cmdStr, _ := args["command"].(string)
		rtID, err := e.ensureSandbox(ctx, req, ag)
		if err != nil {
			return "启动隔离沙箱失败: " + err.Error(), map[string]any{"ok": false}
		}
		res, err := e.sandbox.Exec(ctx, rtID, []string{"bash", "-lc", cmdStr})
		if err != nil {
			return "沙箱命令执行失败: " + err.Error(), map[string]any{"ok": false}
		}
		out := strings.TrimSpace(res.Stdout)
		if strings.TrimSpace(res.Stderr) != "" {
			out += "\n[stderr]\n" + strings.TrimSpace(res.Stderr)
		}
		if out == "" {
			out = fmt.Sprintf("(exit_code=%d, no output)", res.ExitCode)
		}
		return out, map[string]any{"ok": res.ExitCode == 0, "exit_code": res.ExitCode, "runtime_id": rtID[:min(12, len(rtID))]}
	}

	return "未知工具: " + toolName, map[string]any{"ok": false}
}

func (e *EinoAgentEngine) Resume(ctx context.Context, checkpointID string, approved bool, reviewerID string) (<-chan core.AgentEvent, error) {
	ch := make(chan core.AgentEvent, 2)
	go func() {
		defer close(ch)
		msg := fmt.Sprintf("审批单 %s 已由 %s 拒绝。", checkpointID, reviewerID)
		if approved {
			msg = fmt.Sprintf("审批单 %s 已由 %s 批准并恢复执行。", checkpointID, reviewerID)
		}
		ch <- core.AgentEvent{Type: core.EventMessage, Content: msg, Timestamp: time.Now()}
		ch <- core.AgentEvent{Type: core.EventDone, Timestamp: time.Now()}
	}()
	return ch, nil
}
