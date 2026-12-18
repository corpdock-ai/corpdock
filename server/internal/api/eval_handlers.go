package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

// canAccessEvalSuite verifies a principal can view/mutate/run an eval suite.
// Super admins can access all suites; dept admins can only access suites created by their own department
// (or themselves) whose bound agent is accessible to their department.
func (s *Server) canAccessEvalSuite(ctx context.Context, suiteID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		return false, false
	}
	var creator, aid, creatorDept string
	err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(es.created_by,''), COALESCE(es.agent_id,''), COALESCE(u.department_id,'')
		FROM eval_suites es
		LEFT JOIN users u ON u.id = es.created_by
		WHERE es.id = $1
	`, suiteID).Scan(&creator, &aid, &creatorDept)
	if err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	if !p.IsDeptOrSuperAdmin() {
		return true, false
	}
	if creator != p.UserID && (creatorDept == "" || creatorDept != p.DepartmentID) {
		return true, false
	}
	if aid != "" {
		if agExists, agAllowed := s.canAccessAgent(ctx, aid); agExists && !agAllowed {
			return true, false
		}
	}
	return true, true
}

func (s *Server) handleListEvalSuites(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT es.id, es.name, es.description, COALESCE(es.agent_id,''), COALESCE(es.model_provider_id,''),
		       es.cases, es.created_by, COALESCE(u.department_id,''), es.created_at, es.updated_at,
		       (SELECT pass_rate FROM eval_runs er WHERE er.suite_id = es.id ORDER BY er.created_at DESC LIMIT 1),
		       (SELECT avg_latency_ms FROM eval_runs er WHERE er.suite_id = es.id ORDER BY er.created_at DESC LIMIT 1),
		       (SELECT COUNT(*) FROM eval_runs er WHERE er.suite_id = es.id)
		FROM eval_suites es
		LEFT JOIN users u ON u.id = es.created_by
		ORDER BY es.updated_at DESC LIMIT 50
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, desc, aid, mid, creator, creatorDept string
		var casesRaw json.RawMessage
		var created, updated time.Time
		var lastPass *float64
		var lastLat *int64
		var runCnt int
		if rows.Scan(&id, &name, &desc, &aid, &mid, &casesRaw, &creator, &creatorDept, &created, &updated, &lastPass, &lastLat, &runCnt) == nil {
			if !p.IsSuperAdmin() {
				if creator != p.UserID && (creatorDept == "" || creatorDept != p.DepartmentID) {
					continue
				}
				if aid != "" {
					if agExists, agAllowed := s.canAccessAgent(r.Context(), aid); agExists && !agAllowed {
						continue
					}
				}
			}
			var cases []drivers.EvalCase
			_ = json.Unmarshal(casesRaw, &cases)
			items = append(items, map[string]any{
				"id":                id,
				"name":              name,
				"description":       desc,
				"agent_id":          aid,
				"model_provider_id": mid,
				"cases":             cases,
				"case_count":        len(cases),
				"created_by":        creator,
				"created_at":        created,
				"updated_at":        updated,
				"last_pass_rate":    lastPass,
				"last_latency_ms":   lastLat,
				"run_count":         runCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateEvalSuite(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可创建回归评测集"})
		return
	}
	var body struct {
		Name            string             `json:"name"`
		Description     string             `json:"description"`
		AgentID         string             `json:"agent_id"`
		ModelProviderID string             `json:"model_provider_id"`
		Cases           []drivers.EvalCase `json:"cases"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	if body.Name == "" || len(body.Cases) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "评测集名称与至少 1 条用例为必填项"})
		return
	}
	if len(body.Cases) > 20 {
		body.Cases = body.Cases[:20]
	}
	for i := range body.Cases {
		if strings.TrimSpace(body.Cases[i].ID) == "" {
			body.Cases[i].ID = fmt.Sprintf("case-%d", i+1)
		}
		if strings.TrimSpace(body.Cases[i].Name) == "" {
			body.Cases[i].Name = fmt.Sprintf("用例 #%d", i+1)
		}
		// Only super_admin may simulate another employee's identity in eval cases.
		if !p.IsSuperAdmin() {
			body.Cases[i].TestUserID = ""
		}
	}
	casesB, _ := json.Marshal(body.Cases)
	var agentPtr *string
	if strings.TrimSpace(body.AgentID) != "" && s.store != nil {
		a := strings.TrimSpace(body.AgentID)
		agExists, agAllowed := s.canAccessAgent(r.Context(), a)
		if !agExists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指定的智能体不存在，请重新选择"})
			return
		}
		if !p.IsSuperAdmin() && !agAllowed {
			s.audit(r.Context(), r, "rbac_denied", "eval_suite", a, map[string]any{"action": "create_eval_suite"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属智能体绑定到回归评测集"})
			return
		}
		agentPtr = &a
	}
	id := "evals-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO eval_suites (id, name, description, agent_id, model_provider_id, cases, created_by)
		VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)
	`, id, body.Name, strings.TrimSpace(body.Description), agentPtr, strings.TrimSpace(body.ModelProviderID), string(casesB), p.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_eval_suite", "eval_suite", id, map[string]any{"name": body.Name, "cases": len(body.Cases)})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name, "case_count": len(body.Cases)})
}

func (s *Server) handleUpdateEvalSuite(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可编辑评测集"})
		return
	}
	id := r.PathValue("id")
	var body struct {
		Name        string             `json:"name"`
		Description string             `json:"description"`
		Cases       []drivers.EvalCase `json:"cases"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if len(body.Cases) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "评测集至少保留 1 条用例"})
		return
	}
	if exists, allowed := s.canAccessEvalSuite(r.Context(), id); !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "eval suite not found"})
		return
	} else if !allowed {
		s.audit(r.Context(), r, "rbac_denied", "eval_suite", id, map[string]any{"action": "update_eval_suite"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门创建的评测集"})
		return
	}
	if len(body.Cases) > 20 {
		body.Cases = body.Cases[:20]
	}
	for i := range body.Cases {
		if strings.TrimSpace(body.Cases[i].ID) == "" {
			body.Cases[i].ID = fmt.Sprintf("case-%d", i+1)
		}
		if strings.TrimSpace(body.Cases[i].Name) == "" {
			body.Cases[i].Name = fmt.Sprintf("用例 #%d", i+1)
		}
		if !p.IsSuperAdmin() {
			body.Cases[i].TestUserID = ""
		}
	}
	casesB, _ := json.Marshal(body.Cases)
	tag, err := s.store.Pool.Exec(r.Context(), `
		UPDATE eval_suites
		SET name=COALESCE(NULLIF($2,''), name),
		    description=COALESCE(NULLIF($3,''), description),
		    cases=$4::jsonb
		WHERE id=$1
	`, id, strings.TrimSpace(body.Name), strings.TrimSpace(body.Description), string(casesB))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "eval suite not found"})
		return
	}
	s.audit(r.Context(), r, "update_eval_suite", "eval_suite", id, map[string]any{"cases": len(body.Cases)})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "case_count": len(body.Cases), "status": "updated"})
}

func (s *Server) handleDeleteEvalSuite(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可删除评测集"})
		return
	}
	id := r.PathValue("id")
	if exists, allowed := s.canAccessEvalSuite(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "eval_suite", id, map[string]any{"action": "delete_eval_suite"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门创建的评测集"})
		return
	}
	if _, err := s.store.Pool.Exec(r.Context(), `DELETE FROM eval_suites WHERE id=$1`, id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_eval_suite", "eval_suite", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleListEvalRuns(w http.ResponseWriter, r *http.Request) {
	suiteID := r.PathValue("id")
	if exists, allowed := s.canAccessEvalSuite(r.Context(), suiteID); exists && !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他部门评测集的运行记录"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, suite_id, COALESCE(agent_id,''), model_id, status, total_cases, passed_cases,
		       pass_rate, avg_latency_ms, results, triggered_by, created_at, finished_at
		FROM eval_runs
		WHERE suite_id=$1
		ORDER BY created_at DESC LIMIT 20
	`, suiteID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, sid, aid, mid, st, trig string
		var tot, pass int
		var rate float64
		var avgLat int64
		var resRaw json.RawMessage
		var created time.Time
		var finished *time.Time
		if rows.Scan(&id, &sid, &aid, &mid, &st, &tot, &pass, &rate, &avgLat, &resRaw, &trig, &created, &finished) == nil {
			items = append(items, map[string]any{
				"id": id, "suite_id": sid, "agent_id": aid, "model_id": mid, "status": st,
				"total_cases": tot, "passed_cases": pass, "pass_rate": rate, "avg_latency_ms": avgLat,
				"results": resRaw, "triggered_by": trig, "created_at": created, "finished_at": finished,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleRunEvalSuite(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可执行回归评测"})
		return
	}
	suiteID := r.PathValue("id")
	if exists, allowed := s.canAccessEvalSuite(r.Context(), suiteID); !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "eval suite not found"})
		return
	} else if !allowed {
		s.audit(r.Context(), r, "rbac_denied", "eval_suite", suiteID, map[string]any{"action": "run_eval_suite"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权执行其他部门的评测集"})
		return
	}
	var override struct {
		AgentID         string `json:"agent_id"`
		ModelProviderID string `json:"model_provider_id"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&override)
	}

	var suiteName, suiteAgentID, suiteModelID string
	var casesRaw json.RawMessage
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT name, COALESCE(agent_id,''), COALESCE(model_provider_id,''), cases
		FROM eval_suites WHERE id=$1
	`, suiteID).Scan(&suiteName, &suiteAgentID, &suiteModelID, &casesRaw)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "eval suite not found"})
		return
	}
	var cases []drivers.EvalCase
	if err := json.Unmarshal(casesRaw, &cases); err != nil || len(cases) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "评测集内无有效用例"})
		return
	}
	targetAgent := firstNonEmptyLocal(override.AgentID, suiteAgentID)
	targetModel := firstNonEmptyLocal(override.ModelProviderID, suiteModelID)
	if targetAgent != "" && !p.IsSuperAdmin() {
		if agExists, agAllowed := s.canAccessAgent(r.Context(), targetAgent); agExists && !agAllowed {
			s.audit(r.Context(), r, "rbac_denied", "eval_suite", suiteID, map[string]any{"action": "run_eval_suite_agent", "agent_id": targetAgent})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权使用其他部门专属智能体执行评测"})
			return
		}
	}

	runID := "evalr-" + uuid.NewString()[:8]
	var agentPtr *string
	if targetAgent != "" {
		agentPtr = &targetAgent
	}
	_, _ = s.store.Pool.Exec(r.Context(), `
		INSERT INTO eval_runs (id, suite_id, agent_id, model_id, status, total_cases, triggered_by)
		VALUES ($1,$2,$3,$4,'running',$5,$6)
	`, runID, suiteID, agentPtr, targetModel, len(cases), p.UserID)

	results := make([]drivers.EvalCaseResult, 0, len(cases))
	passedCnt := 0
	var sumLatency int64
	resolvedModel := targetModel

	for _, c := range cases {
		// Prevent privilege escalation: only super_admin can impersonate c.TestUserID;
		// dept_admin always runs under their own principal identity.
		uid := p.UserID
		if p.IsSuperAdmin() {
			uid = firstNonEmptyLocal(c.TestUserID, p.UserID)
		}
		sid := fmt.Sprintf("eval-%s-%s", runID[6:], uuid.NewString()[:5])
		start := time.Now()
		caseCtx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		evCh, runErr := s.registry.Agent.Run(caseCtx, core.RunRequest{
			SessionID:       sid,
			AgentID:         targetAgent,
			ModelProviderID: targetModel,
			UserID:          uid,
			Channel:         "eval",
			Prompt:          c.Prompt,
		})
		var collected evalEventCollection
		if runErr != nil {
			collected.ErrStr = runErr.Error()
		} else {
			collected = collectEvalEvents(evCh)
		}
		cancel()
		if collected.ResolvedModel != "" {
			resolvedModel = collected.ResolvedModel
		}
		// Auto-archive synthetic approval cards created during offline evals so the live inbox stays spotless.
		for _, apID := range collected.ApprovalIDs {
			_, _ = s.store.Pool.Exec(context.Background(), `
				UPDATE approval_requests
				   SET status = 'expired',
				       tool_output = '离线评测用例触发人工确认暂停后自动归档',
				       resolved_at = NOW()
				 WHERE id = $1 AND status = 'pending'
			`, apID)
		}
		durMs := time.Since(start).Milliseconds()
		sumLatency += durMs
		graded := drivers.ScoreEvalCase(c, collected.Reply, collected.ToolsUsed, collected.CitationsCount, durMs, collected.ErrStr)
		graded.TestUserID = uid
		graded.SessionID = sid
		graded.TotalTokens = collected.TotalTokens
		graded.CreditsUsed = collected.CreditsUsed
		if graded.Passed {
			passedCnt++
		}
		results = append(results, graded)
	}

	avgLat := int64(0)
	if len(cases) > 0 {
		avgLat = sumLatency / int64(len(cases))
	}
	passRate := float64(passedCnt) / float64(len(cases)) * 100.0
	resB, _ := json.Marshal(results)
	now := time.Now()
	_, _ = s.store.Pool.Exec(context.Background(), `
		UPDATE eval_runs
		SET model_id=$2, status='completed', passed_cases=$3, pass_rate=$4, avg_latency_ms=$5, results=$6::jsonb, finished_at=$7
		WHERE id=$1
	`, runID, resolvedModel, passedCnt, passRate, avgLat, string(resB), now)

	s.audit(r.Context(), r, "run_eval_suite", "eval_suite", suiteID, map[string]any{
		"run_id": runID, "suite_name": suiteName, "passed": passedCnt, "total": len(cases), "pass_rate": passRate,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"id":             runID,
		"suite_id":       suiteID,
		"suite_name":     suiteName,
		"model_id":       resolvedModel,
		"status":         "completed",
		"total_cases":    len(cases),
		"passed_cases":   passedCnt,
		"pass_rate":      passRate,
		"avg_latency_ms": avgLat,
		"results":        results,
		"finished_at":    now,
	})
}

type evalEventCollection struct {
	Reply          string
	ErrStr         string
	ResolvedModel  string
	ToolsUsed      []string
	CitationsCount int
	TotalTokens    int
	CreditsUsed    float64
	ApprovalIDs    []string
}

func collectEvalEvents(evCh <-chan core.AgentEvent) evalEventCollection {
	out := evalEventCollection{
		ToolsUsed: make([]string, 0),
	}
	seenTools := map[string]bool{}
	seenApprovals := map[string]bool{}

	for ev := range evCh {
		switch ev.Type {
		case core.EventToolCall:
			if ev.Content != "" && !seenTools[ev.Content] {
				seenTools[ev.Content] = true
				out.ToolsUsed = append(out.ToolsUsed, ev.Content)
			}
		case core.EventApprovalRequired:
			toolName, _ := ev.Metadata["tool_name"].(string)
			kind, _ := ev.Metadata["approval_kind"].(string)
			apID, _ := ev.Metadata["approval_id"].(string)
			if toolName != "" && !seenTools[toolName] {
				seenTools[toolName] = true
				out.ToolsUsed = append(out.ToolsUsed, toolName)
			}
			if apID != "" && !seenApprovals[apID] {
				seenApprovals[apID] = true
				out.ApprovalIDs = append(out.ApprovalIDs, apID)
			}
			if strings.TrimSpace(out.Reply) == "" {
				label := strings.TrimSpace(kind)
				if label == "" {
					label = "hitl"
				}
				target := strings.TrimSpace(toolName)
				if target == "" {
					target = "action"
				}
				out.Reply = fmt.Sprintf("[AWAITING_APPROVAL:%s:%s] 触发人工确认暂停：%s", label, target, strings.TrimSpace(ev.Content))
			}
		case core.EventMessage:
			out.Reply = ev.Content
			if m, ok := ev.Metadata["model"].(string); ok && m != "" {
				out.ResolvedModel = m
			}
			if cits, ok := ev.Metadata["citations"].([]map[string]any); ok {
				out.CitationsCount = len(cits)
			} else if citsAny, ok := ev.Metadata["citations"].([]any); ok {
				out.CitationsCount = len(citsAny)
			}
		case core.EventDone:
			if m, ok := ev.Metadata["model"].(string); ok && m != "" {
				out.ResolvedModel = m
			}
			if t, ok := ev.Metadata["total_tokens"].(int); ok {
				out.TotalTokens = t
			} else if t, ok := ev.Metadata["total_tokens"].(float64); ok {
				out.TotalTokens = int(t)
			}
			if cr, ok := ev.Metadata["cost_credits"].(float64); ok {
				out.CreditsUsed = cr
			}
		case core.EventError:
			if out.ErrStr == "" {
				out.ErrStr = ev.Content
			}
		}
	}
	return out
}
