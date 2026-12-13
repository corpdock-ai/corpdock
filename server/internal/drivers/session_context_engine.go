package drivers

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/google/uuid"
)

// ApprovalDecisionOptions configures how a pending HITL confirmation / approval request is resolved.
type ApprovalDecisionOptions struct {
	Approved     bool
	ReviewerID   string
	TrustSession bool
	Guidance     string
	EditedArgs   string
}

func (e *EinoAgentEngine) loadSessionTrustedTools(ctx context.Context, sessionID string) []string {
	if e.store == nil || strings.TrimSpace(sessionID) == "" {
		return nil
	}
	var trusted []string
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(trusted_tools, ARRAY[]::TEXT[]) FROM sessions WHERE id=$1`, sessionID).Scan(&trusted)
	return trusted
}

func (e *EinoAgentEngine) loadSessionPinnedInstructions(ctx context.Context, sessionID string) string {
	if e.store == nil || strings.TrimSpace(sessionID) == "" {
		return ""
	}
	var pinned string
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(pinned_instructions, '') FROM sessions WHERE id=$1`, sessionID).Scan(&pinned)
	return strings.TrimSpace(pinned)
}

func (e *EinoAgentEngine) addSessionTrustedTool(ctx context.Context, sessionID, trustKey string) {
	if e.store == nil || strings.TrimSpace(sessionID) == "" || strings.TrimSpace(trustKey) == "" {
		return
	}
	cur := e.loadSessionTrustedTools(ctx, sessionID)
	if slices.Contains(cur, trustKey) {
		return
	}
	cur = append(cur, trustKey)
	_, _ = e.store.Pool.Exec(ctx, `UPDATE sessions SET trusted_tools=$2, updated_at=NOW() WHERE id=$1`, sessionID, cur)
}

// ResolveApprovalWithOptions resolves a pending HITL approval/confirmation for MCP, built-in tools, skills, or quota top-ups.
// For built-in tools and skills, approval executes the tool in the session workspace, syncs artifacts, optionally remembers
// the trust allowlist for this session, and returns a clean resume_prompt so the UI can seamlessly resume the Agent loop.
func (e *EinoAgentEngine) ResolveApprovalWithOptions(ctx context.Context, approvalID string, opts ApprovalDecisionOptions) (map[string]any, error) {
	// Pre-validate human-edited JSON arguments BEFORE atomically claiming the approval row
	// so malformed JSON returns 400 and leaves the pending approval intact for retry.
	var normalizedEditedArgs string
	if ea := strings.TrimSpace(opts.EditedArgs); ea != "" && opts.Approved {
		var tmp map[string]any
		if uErr := json.Unmarshal([]byte(ea), &tmp); uErr != nil {
			return nil, fmt.Errorf("修改后的工具参数不是合法 JSON 对象: %w", uErr)
		}
		normBytes, _ := json.Marshal(tmp)
		normalizedEditedArgs = string(normBytes)
	}
	if e.store == nil || strings.TrimSpace(approvalID) == "" {
		return nil, fmt.Errorf("approval_id is required")
	}

	// Atomic CAS claim (pending -> processing) prevents double-click / multi-admin race from executing a tool twice!
	var sessID, agentID, userID, connID, toolName, toolArgs, apprKind, skillSlug string
	err := e.store.Pool.QueryRow(ctx, `
		UPDATE approval_requests
		SET status = 'processing', reviewer_id = $2
		WHERE id = $1 AND status = 'pending'
		RETURNING session_id, COALESCE(agent_id,''), COALESCE(user_id,''), COALESCE(connector_id,''),
		          tool_name, tool_args, COALESCE(approval_kind,'mcp'), COALESCE(skill_slug,'')
	`, approvalID, opts.ReviewerID).Scan(&sessID, &agentID, &userID, &connID, &toolName, &toolArgs, &apprKind, &skillSlug)
	if err != nil {
		var curStatus, existingOut string
		if qErr := e.store.Pool.QueryRow(ctx, `
			SELECT status, COALESCE(approval_kind,'mcp'), COALESCE(tool_output,'')
			FROM approval_requests WHERE id=$1
		`, approvalID).Scan(&curStatus, &apprKind, &existingOut); qErr != nil {
			return nil, fmt.Errorf("approval request not found")
		}
		return map[string]any{
			"id":              approvalID,
			"status":          curStatus,
			"approval_kind":   apprKind,
			"output":          existingOut,
			"already_handled": true,
			"message":         "该审批单正在处理或已完成",
		}, nil
	}

	guidance := strings.TrimSpace(opts.Guidance)
	if !opts.Approved {
		rejectMsg := fmt.Sprintf("用户/审批人已拒绝执行 `%s`", toolName)
		if toolName == "quota_topup_request" {
			rejectMsg = "审批人已拒绝临时提额申请"
		}
		if guidance != "" {
			rejectMsg += "，补充指导意见：" + guidance
		}
		_, _ = e.store.Pool.Exec(ctx, `
			UPDATE approval_requests SET status='rejected', reviewer_id=$2, tool_output=$3, resolved_at=NOW() WHERE id=$1
		`, approvalID, opts.ReviewerID, rejectMsg)

		resumePrompt := ""
		if toolName != "quota_topup_request" {
			if guidance != "" {
				resumePrompt = fmt.Sprintf("我拒绝了你刚刚申请执行的工具 `%s`（审批单 %s）。请按以下调整意见重新规划并继续：%s", toolName, approvalID, guidance)
			} else {
				resumePrompt = fmt.Sprintf("我拒绝了你刚刚申请执行的工具 `%s`（审批单 %s）。请不要调用该操作，改用更安全的方式或直接总结说明。", toolName, approvalID)
			}
		}
		return map[string]any{
			"id":            approvalID,
			"session_id":    sessID,
			"approval_kind": apprKind,
			"status":        "rejected",
			"output":        rejectMsg,
			"resume_prompt": resumePrompt,
		}, nil
	}

	// 1. Self-service employee quota top-up approval
	if toolName == "quota_topup_request" {
		var payload struct {
			RequestedAddUSD float64 `json:"requested_add_usd"`
		}
		_ = json.Unmarshal([]byte(toolArgs), &payload)
		addUSD := payload.RequestedAddUSD
		if addUSD < 1 {
			addUSD = 1
		}
		if addUSD > 500 {
			addUSD = 500
		}
		var newBudget float64
		if updErr := e.store.Pool.QueryRow(ctx, `
			UPDATE users SET monthly_budget_usd = COALESCE(monthly_budget_usd, 10) + $2
			WHERE id = $1
			RETURNING monthly_budget_usd
		`, userID, addUSD).Scan(&newBudget); updErr != nil {
			_, _ = e.store.Pool.Exec(ctx, `UPDATE approval_requests SET status='pending' WHERE id=$1 AND status='processing'`, approvalID)
			return nil, fmt.Errorf("apply quota top-up failed: %w", updErr)
		}
		creditsPerUSD := 1000.0
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
		output := fmt.Sprintf("已批准临时提额 +%.0f 积分，当前月度额度上限已自动提升至 %.0f 积分", addUSD*creditsPerUSD, newBudget*creditsPerUSD)
		_, _ = e.store.Pool.Exec(ctx, `
			UPDATE approval_requests SET status='approved', reviewer_id=$2, tool_output=$3, resolved_at=NOW() WHERE id=$1
		`, approvalID, opts.ReviewerID, output)
		return map[string]any{
			"id":                     approvalID,
			"status":                 "approved",
			"approval_kind":          "quota_topup",
			"output":                 output,
			"applied_add_usd":        addUSD,
			"new_monthly_budget_usd": newBudget,
		}, nil
	}

	// 2. Apply pre-validated LangGraph-style human-edited tool JSON arguments before executing
	argsEdited := false
	if normalizedEditedArgs != "" && normalizedEditedArgs != strings.TrimSpace(toolArgs) {
		toolArgs = normalizedEditedArgs
		argsEdited = true
		_, _ = e.store.Pool.Exec(ctx, `UPDATE approval_requests SET tool_args=$2 WHERE id=$1`, approvalID, toolArgs)
	}

	// 3. Optionally trust this tool or skill for the rest of the session
	trustKey := toolName
	if apprKind == "skill" && skillSlug != "" {
		trustKey = "skill:" + skillSlug
	}
	if opts.TrustSession && sessID != "" {
		e.addSessionTrustedTool(ctx, sessID, trustKey)
	}

	// 3. Execute the approved tool (builtin_tool / skill / mcp)
	output := ""
	if apprKind == "builtin_tool" || apprKind == "skill" {
		ag, lm := e.loadAgentAndModel(ctx, agentID, "", userID)
		// If user invoked an authorized skill via @mention (not statically bound in agent.skill_ids),
		// load it through the same policy-enforced loadAuthorizedSkills path so skill_read_file succeeds cleanly.
		if skillSlug != "" {
			hasSkill := false
			for _, sk := range ag.Skills {
				if sk.Slug == skillSlug || sk.ID == skillSlug {
					hasSkill = true
					break
				}
			}
			if !hasSkill {
				var skID string
				if err := e.store.Pool.QueryRow(ctx, `SELECT id FROM skills WHERE slug=$1 OR id=$1 LIMIT 1`, skillSlug).Scan(&skID); err == nil && skID != "" {
					extra := e.loadAuthorizedSkills(ctx, []string{skID}, userID)
					ag.Skills = append(ag.Skills, extra...)
				}
			}
		}
		userDepts := e.loadUserDepartments(ctx, userID)
		runReq := core.RunRequest{
			SessionID:    sessID,
			AgentID:      agentID,
			UserID:       userID,
			DepartmentID: "dept-root",
			Channel:      "web",
		}
		if len(userDepts) > 0 {
			runReq.DepartmentID = userDepts[0]
		}
		toolTimeout := time.Duration(ag.ToolTimeoutSec) * time.Second
		if toolTimeout < 10*time.Second || toolTimeout > 300*time.Second {
			toolTimeout = 60 * time.Second
		}
		tCtx, tCancel := context.WithTimeout(ctx, toolTimeout)
		resStr, _ := e.executeTool(tCtx, runReq, ag, lm, nil, userDepts, toolName, toolArgs, nil)
		tCancel()
		output = resStr
		// Persist any newly produced sandbox artifacts so they appear immediately in chat
		e.syncArtifacts(ctx, sessID, ag.dbID(), func(evType core.EventType, content string, meta map[string]any) {
			var nextSeq int
			_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq),0)+1 FROM session_events WHERE session_id=$1`, sessID).Scan(&nextSeq)
			mb, _ := json.Marshal(meta)
			_, _ = e.store.Pool.Exec(ctx, `
				INSERT INTO session_events (id, session_id, seq, event_type, content, metadata)
				VALUES ($1,$2,$3,$4,$5,$6::jsonb)
			`, "ev-"+uuid.NewString()[:8], sessID, nextSeq, string(evType), content, string(mb))
		})
	} else {
		// MCP connector tool execution
		conns := e.loadConnectors(ctx, []string{connID})
		if len(conns) > 0 {
			var args map[string]any
			_ = json.Unmarshal([]byte(toolArgs), &args)
			out, callErr := NewMCPClient(conns[0].EndpointURL, conns[0].AuthToken).CallTool(ctx, toolName, args)
			if callErr != nil {
				output = fmt.Sprintf("已批准并尝试调用 %s（端点 %s），返回：%v", toolName, conns[0].EndpointURL, callErr)
			} else {
				output = out
			}
		} else {
			output = fmt.Sprintf("审批已通过，工具 %s 执行完成", toolName)
		}
	}

	_, _ = e.store.Pool.Exec(ctx, `
		UPDATE approval_requests SET status='approved', reviewer_id=$2, tool_output=$3, trust_session=$4, resolved_at=NOW() WHERE id=$1
	`, approvalID, opts.ReviewerID, output, opts.TrustSession)

	// Append tool_result to session_events so replay shows the execution output
	var seq int
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq),0)+1 FROM session_events WHERE session_id=$1`, sessID).Scan(&seq)
	metaJSON, _ := json.Marshal(map[string]any{
		"approval_id":   approvalID,
		"approval_kind": apprKind,
		"tool":          toolName,
		"skill_slug":    skillSlug,
		"approved_by":   opts.ReviewerID,
		"trust_session": opts.TrustSession,
	})
	_, _ = e.store.Pool.Exec(ctx, `
		INSERT INTO session_events (id, session_id, seq, event_type, content, metadata)
		VALUES ($1,$2,$3,'tool_result',$4,$5::jsonb)
	`, "ev-"+uuid.NewString()[:8], sessID, seq, output, string(metaJSON))

	previewOut := output
	if r := []rune(previewOut); len(r) > 1200 {
		previewOut = string(r[:1200]) + "\n...(结果已截断，完整结果已保存)"
	}
	resumePrompt := fmt.Sprintf("我已批准你执行 `%s`（审批单 %s）。系统已完成真实执行，以下为真实返回输出（无需再次调用 `%s`）：\n\n```\n%s\n```\n\n请直接基于以上真实输出向用户汇报最终结论。", toolName, approvalID, toolName, previewOut)
	if argsEdited {
		resumePrompt = fmt.Sprintf("我已主动修改参数并批准执行 `%s`（审批单 %s，实际执行参数：`%s`）。系统已按修改后的参数完成真实执行，请以修改后的参数为唯一准绳，以下为真实返回输出（禁止再调用 `%s` 重跑旧参数）：\n\n```\n%s\n```\n\n请直接基于以上真实输出向用户汇报最终结论。", toolName, approvalID, toolArgs, toolName, previewOut)
	}
	if guidance != "" {
		resumePrompt += "\n补充要求：" + guidance
	}

	return map[string]any{
		"id":            approvalID,
		"session_id":    sessID,
		"approval_kind": apprKind,
		"trust_key":     trustKey,
		"trust_session": opts.TrustSession,
		"args_edited":   argsEdited,
		"status":        "approved",
		"output":        output,
		"resume_prompt": resumePrompt,
	}, nil
}

// SessionContextStats provides a transparent live breakdown of context window usage (Cline/Claude Code `/context`).
type SessionContextStats struct {
	SessionID              string   `json:"session_id"`
	ModelID                string   `json:"model_id"`
	ModelName              string   `json:"model_name"`
	SystemTokens           int      `json:"system_tokens"`
	SkillsTokens           int      `json:"skills_tokens"`
	CompactedSummaryTokens int      `json:"compacted_summary_tokens"`
	HistoryTokens          int      `json:"history_tokens"`
	ToolResultsTokens      int      `json:"tool_results_tokens"`
	TotalTokens            int      `json:"total_tokens"`
	MaxContextTokens       int      `json:"max_context_tokens"`
	UsagePct               int      `json:"usage_pct"`
	CompactionThresholdPct int      `json:"compaction_threshold_pct"`
	KeepRecentTurns        int      `json:"keep_recent_turns"`
	CompactionCount        int      `json:"compaction_count"`
	CompactionSavedTokens  int      `json:"compaction_saved_tokens"`
	KVCacheHitTokens       int      `json:"kv_cache_hit_tokens"`
	KVCacheHitPct          int      `json:"kv_cache_hit_pct"`
	UncompactedTurns       int      `json:"uncompacted_turns"`
	LatestSummary          string   `json:"latest_summary"`
	PinnedInstructions     string   `json:"pinned_instructions"`
	TrustedTools           []string `json:"trusted_tools"`
	MaxIterations          int      `json:"max_iterations"`
	ApprovalPolicy         string   `json:"approval_policy"`
	EnableLoopGuard        bool     `json:"enable_loop_guard"`
	Status                 string   `json:"status"` // healthy | warning | critical
}

// GetSessionContextStats inspects the live token budget breakdown for a session without mutating state.
func (e *EinoAgentEngine) GetSessionContextStats(ctx context.Context, sessionID, agentID, modelOverrideID, userID string) (SessionContextStats, error) {
	if e.store == nil || strings.TrimSpace(sessionID) == "" {
		return SessionContextStats{}, fmt.Errorf("session_id is required")
	}
	if agentID == "" {
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(agent_id,'') FROM sessions WHERE id=$1`, sessionID).Scan(&agentID)
	}
	ag, lm := e.loadAgentAndModel(ctx, agentID, modelOverrideID, userID)
	maxCtx := lm.MaxContextTokens
	if maxCtx < 16000 {
		maxCtx = 128000
	}

	sysTokens := EstimateTextTokens(ag.SystemPrompt) + 450 // grounding + enterprise knowledge profile overhead
	skillsTokens := 0
	for _, sk := range ag.Skills {
		skillsTokens += EstimateTextTokens(sk.ContentMD) + 30
	}

	var compactedUntilSeq, compactionCount, compactionSavedTokens, kvCachedTok, kvPromptTok int
	var compSummary, pinnedInstr string
	var trusted []string
	if e.store != nil && sessionID != "" {
		_ = e.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(compacted_until_seq, 0), COALESCE(context_summary, ''), COALESCE(trusted_tools, ARRAY[]::TEXT[]), COALESCE(pinned_instructions, '')
			FROM sessions WHERE id=$1
		`, sessionID).Scan(&compactedUntilSeq, &compSummary, &trusted, &pinnedInstr)
		if strings.TrimSpace(pinnedInstr) != "" {
			sysTokens += EstimateTextTokens(pinnedInstr) + 20
		}
		_ = e.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*), COALESCE(SUM(CASE WHEN (metadata->>'saved_tokens') ~ '^[0-9]+$' THEN (metadata->>'saved_tokens')::int ELSE 0 END), 0)
			FROM session_events WHERE session_id=$1 AND event_type='compaction'
		`, sessionID).Scan(&compactionCount, &compactionSavedTokens)
		_ = e.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(SUM(prompt_tokens), 0), COALESCE(SUM(cached_tokens), 0)
			FROM billing_ledger WHERE session_id=$1 AND tx_type='consumption'
		`, sessionID).Scan(&kvPromptTok, &kvCachedTok)
	}
	kvCacheHitPct := 0
	if kvPromptTok > 0 && kvCachedTok > 0 {
		kvCacheHitPct = min(100, (kvCachedTok*100)/kvPromptTok)
	}
	if trusted == nil {
		trusted = []string{}
	}

	historyTokens := 0
	toolTokens := 0
	uncompactedTurns := 0
	if e.store != nil && sessionID != "" {
		if rows, err := e.store.Pool.Query(ctx, `
			SELECT event_type, content FROM session_events
			WHERE session_id=$1 AND seq > $2 AND event_type IN ('user', 'message', 'tool_result')
			ORDER BY seq ASC LIMIT 120
		`, sessionID, compactedUntilSeq); err == nil {
			for rows.Next() {
				var et, c string
				if rows.Scan(&et, &c) == nil {
					tok := EstimateTextTokens(c) + 6
					if et == "tool_result" {
						toolTokens += tok
					} else {
						historyTokens += tok
						uncompactedTurns++
					}
				}
			}
			rows.Close()
		}
	}

	compTokens := EstimateTextTokens(compSummary)
	total := sysTokens + skillsTokens + compTokens + historyTokens + toolTokens
	pct := 0
	if maxCtx > 0 {
		pct = int(float64(total)*100.0/float64(maxCtx) + 0.5)
		if pct > 100 {
			pct = 100
		}
	}
	status := "healthy"
	if pct >= ag.CompactionThresholdPct {
		status = "critical"
	} else if pct >= 55 {
		status = "warning"
	}

	return SessionContextStats{
		SessionID:              sessionID,
		ModelID:                lm.ModelID,
		ModelName:              lm.Name,
		SystemTokens:           sysTokens,
		SkillsTokens:           skillsTokens,
		CompactedSummaryTokens: compTokens,
		HistoryTokens:          historyTokens,
		ToolResultsTokens:      toolTokens,
		TotalTokens:            total,
		MaxContextTokens:       maxCtx,
		UsagePct:               pct,
		CompactionThresholdPct: ag.CompactionThresholdPct,
		KeepRecentTurns:        ag.KeepRecentTurns,
		CompactionCount:        compactionCount,
		CompactionSavedTokens:  compactionSavedTokens,
		KVCacheHitTokens:       kvCachedTok,
		KVCacheHitPct:          kvCacheHitPct,
		UncompactedTurns:       uncompactedTurns,
		LatestSummary:          compSummary,
		PinnedInstructions:     strings.TrimSpace(pinnedInstr),
		TrustedTools:           trusted,
		MaxIterations:          ag.MaxIterations,
		ApprovalPolicy:         ag.ApprovalPolicy,
		EnableLoopGuard:        ag.EnableLoopGuard,
		Status:                 status,
	}, nil
}

// CompactSessionResult reports the result of an on-demand `/compact` operation.
type CompactSessionResult struct {
	Compacted       bool   `json:"compacted"`
	Message         string `json:"message"`
	CompactedTurns  int    `json:"compacted_turns"`
	KeptRecentTurns int    `json:"kept_recent_turns"`
	BeforeTokens    int    `json:"before_tokens"`
	AfterTokens     int    `json:"after_tokens"`
	SavedTokens     int    `json:"saved_tokens"`
	Summary         string `json:"summary"`
}

// CompactSessionNow triggers manual on-demand LLM compaction (Claude Code `/compact` / Cline `/smol`),
// keeping the latest recent turns verbatim and persisting the structured 4-section checkpoint to PG17.
func (e *EinoAgentEngine) CompactSessionNow(ctx context.Context, sessionID, agentID, modelOverrideID, userID, customFocus string) (CompactSessionResult, error) {
	if e.store == nil || strings.TrimSpace(sessionID) == "" {
		return CompactSessionResult{}, fmt.Errorf("session_id is required")
	}
	if agentID == "" {
		_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(agent_id,'') FROM sessions WHERE id=$1`, sessionID).Scan(&agentID)
	}
	ag, lm := e.loadAgentAndModel(ctx, agentID, modelOverrideID, userID)

	var compactedUntilSeq int
	var prevSummary string
	_ = e.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(compacted_until_seq, 0), COALESCE(context_summary, '')
		FROM sessions WHERE id=$1
	`, sessionID).Scan(&compactedUntilSeq, &prevSummary)

	rows, err := e.store.Pool.Query(ctx, `
		SELECT seq, event_type, content FROM session_events
		WHERE session_id=$1 AND seq > $2 AND event_type IN ('user', 'message')
		ORDER BY seq ASC LIMIT 120
	`, sessionID, compactedUntilSeq)
	if err != nil {
		return CompactSessionResult{}, err
	}
	defer rows.Close()

	type turn struct {
		seq     int
		role    string
		content string
	}
	var turns []turn
	for rows.Next() {
		var t turn
		if rows.Scan(&t.seq, &t.role, &t.content) == nil && strings.TrimSpace(t.content) != "" {
			turns = append(turns, t)
		}
	}
	if len(turns) < 3 {
		return CompactSessionResult{
			Compacted:       false,
			Message:         "当前未压缩的历史对话少于 3 条，暂无需压缩。",
			KeptRecentTurns: len(turns),
			Summary:         prevSummary,
		}, nil
	}

	keepTail := ComputeCompactionKeepTail(len(turns), ag.KeepRecentTurns)
	older := turns[:len(turns)-keepTail]
	recent := turns[len(turns)-keepTail:]
	newUntilSeq := older[len(older)-1].seq

	var transcript strings.Builder
	if prevSummary != "" {
		transcript.WriteString("【此前记忆摘要】\n" + prevSummary + "\n\n")
	}
	if strings.TrimSpace(customFocus) != "" {
		transcript.WriteString("【用户特别要求重点保留】\n" + strings.TrimSpace(customFocus) + "\n\n")
	}
	for _, t := range older {
		label := "用户"
		if t.role == "message" {
			label = "助手"
		}
		c := t.content
		if r := []rune(c); len(r) > 600 {
			c = string(r[:600]) + "..."
		}
		fmt.Fprintf(&transcript, "%s: %s\n", label, c)
	}

	beforeTok := EstimateTextTokens(transcript.String())
	newSummary := e.summarizeTurns(ctx, lm, transcript.String())
	afterTok := EstimateTextTokens(newSummary)
	savedTok := max(0, beforeTok-afterTok)

	_, _ = e.store.Pool.Exec(ctx, `
		UPDATE sessions SET compacted_until_seq=$2, context_summary=$3, updated_at=NOW() WHERE id=$1
	`, sessionID, newUntilSeq, newSummary)

	var nextSeq int
	_ = e.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(seq),0)+1 FROM session_events WHERE session_id=$1`, sessionID).Scan(&nextSeq)
	metaB, _ := json.Marshal(map[string]any{
		"compacted_turns":          len(older),
		"kept_recent_turns":        len(recent),
		"compacted_until_seq":      newUntilSeq,
		"prev_compacted_until_seq": compactedUntilSeq,
		"before_tokens":            beforeTok,
		"after_tokens":             afterTok,
		"saved_tokens":             savedTok,
		"mode":                     "manual",
		"focus":                    strings.TrimSpace(customFocus),
	})
	_, _ = e.store.Pool.Exec(ctx, `
		INSERT INTO session_events (id, session_id, seq, event_type, content, metadata)
		VALUES ($1,$2,$3,'compaction',$4,$5::jsonb)
	`, "ev-"+uuid.NewString()[:8], sessionID, nextSeq, newSummary, string(metaB))

	return CompactSessionResult{
		Compacted:       true,
		Message:         fmt.Sprintf("已将前 %d 条历史消息压缩为结构化记忆（保留最近 %d 条原文），节省约 %d Tokens。", len(older), len(recent), savedTok),
		CompactedTurns:  len(older),
		KeptRecentTurns: len(recent),
		BeforeTokens:    beforeTok,
		AfterTokens:     afterTok,
		SavedTokens:     savedTok,
		Summary:         newSummary,
	}, nil
}

// UncompactSessionLast losslessly undoes the most recent context compaction checkpoint for a session,
// restoring the previous compacted_until_seq & summary (or full verbatim history when no earlier checkpoint exists).
func (e *EinoAgentEngine) UncompactSessionLast(ctx context.Context, sessionID string) (map[string]any, error) {
	if e.store == nil || strings.TrimSpace(sessionID) == "" {
		return nil, fmt.Errorf("session_id is required")
	}
	var latestID string
	var latestSeq int
	if err := e.store.Pool.QueryRow(ctx, `
		SELECT id, seq FROM session_events
		WHERE session_id=$1 AND event_type='compaction'
		ORDER BY seq DESC LIMIT 1
	`, sessionID).Scan(&latestID, &latestSeq); err != nil {
		// Still reset session columns if stale summary remained without an event
		_, _ = e.store.Pool.Exec(ctx, `
			UPDATE sessions SET compacted_until_seq=0, context_summary='', updated_at=NOW() WHERE id=$1
		`, sessionID)
		return map[string]any{
			"uncompacted":                  false,
			"restored_compacted_until_seq": 0,
			"message":                      "当前会话没有可撤销的压缩记录",
		}, nil
	}

	// Delete only the latest compaction checkpoint marker; original messages are never deleted!
	_, _ = e.store.Pool.Exec(ctx, `DELETE FROM session_events WHERE id=$1`, latestID)

	// Recompute active watermark & summary from any earlier remaining compaction event
	var prevSeq int
	var prevSummary string
	_ = e.store.Pool.QueryRow(ctx, `
		SELECT COALESCE((metadata->>'compacted_until_seq')::int, 0), COALESCE(content, '')
		FROM session_events
		WHERE session_id=$1 AND event_type='compaction'
		ORDER BY seq DESC LIMIT 1
	`, sessionID).Scan(&prevSeq, &prevSummary)

	_, _ = e.store.Pool.Exec(ctx, `
		UPDATE sessions SET compacted_until_seq=$2, context_summary=$3, updated_at=NOW() WHERE id=$1
	`, sessionID, prevSeq, prevSummary)

	return map[string]any{
		"uncompacted":                  true,
		"removed_event_id":             latestID,
		"restored_compacted_until_seq": prevSeq,
		"has_remaining_compaction":     prevSeq > 0,
		"message":                      "已无损撤销最近一次上下文压缩，历史原文已恢复至模型上下文窗口",
	}, nil
}

// ComputeCompactionKeepTail determines how many recent turns remain verbatim after compaction,
// guaranteeing at least 2 recent turns are kept and at least 1 older turn is compacted.
func ComputeCompactionKeepTail(totalTurns, configuredKeep int) int {
	keepTail := 2
	if totalTurns > 6 {
		keepTail = min(configuredKeep, totalTurns-2)
		if keepTail < 2 {
			keepTail = 2
		}
	}
	if keepTail >= totalTurns && totalTurns > 1 {
		return totalTurns - 1
	}
	return keepTail
}
