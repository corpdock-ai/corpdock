package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type readinessPillar struct {
	Key    string         `json:"key"`
	Label  string         `json:"label"`
	Score  int            `json:"score"`
	Max    int            `json:"max"`
	Status string         `json:"status"` // ready | attention
	Detail map[string]any `json:"detail"`
}

type readinessInputs struct {
	ActiveUsers      int
	Departments      int
	ChatModels       int
	EmbedModels      int
	KBs              int
	TotalChunks      int
	EmbeddedChunks   int
	ConfiguredIMs    int
	DLPEnabled       bool
	CustomDLPTerms   int
	CredentialsCount int
	AuditLogs30d     int
	EnabledTasks     int
}

func computeEnterpriseReadinessBrief(in readinessInputs) (int, string, []readinessPillar, []string) {
	recs := make([]string, 0)

	// 1. Identity & RBAC (15 pts)
	idScore := 5
	if in.Departments >= 2 {
		idScore += 5
	} else {
		recs = append(recs, "建议至少建立 2 个业务部门以启用跨部门知识隔离")
	}
	if in.ActiveUsers >= 2 {
		idScore += 5
	}
	idSt := "ready"
	if idScore < 15 {
		idSt = "attention"
	}

	// 2. Model Failover & Vector Readiness (25 pts)
	modScore := 0
	if in.ChatModels >= 1 {
		modScore += 10
	} else {
		recs = append(recs, "尚未启用可用对话大模型，请在模型管理中配置 API Key")
	}
	if in.ChatModels >= 2 {
		modScore += 5
	} else {
		recs = append(recs, "建议增配 1 个备用对话模型，实现上游限流或故障自动兜底")
	}
	if in.EmbedModels >= 1 {
		modScore += 10
	} else {
		recs = append(recs, "建议配置向量 Embedding 模型以开启高精度语义混合检索")
	}
	modSt := "ready"
	if modScore < 20 {
		modSt = "attention"
	}

	// 3. Knowledge Governance (20 pts)
	kbScore := 0
	if in.KBs >= 1 {
		kbScore += 10
	}
	vecPct := computePercent(in.EmbeddedChunks, in.TotalChunks)
	if in.TotalChunks > 0 && vecPct >= 80 {
		kbScore += 10
	} else if in.TotalChunks > 0 {
		kbScore += 5
		recs = append(recs, "部分知识库切片尚未完成向量化，建议执行「全库重索引」")
	}
	kbSt := "ready"
	if kbScore < 15 {
		kbSt = "attention"
	}

	// 4. Tri-IM Enterprise Channels (10 pts)
	imScore := 5
	if in.ConfiguredIMs >= 1 {
		imScore = 10
	} else {
		recs = append(recs, "尚未配置飞书/钉钉/企业微信机器人，建议接入办公群实现免安装使用")
	}
	imSt := "ready"
	if imScore < 10 {
		imSt = "attention"
	}

	// 5. Security, DLP & Vault (15 pts)
	secScore := 5
	if in.DLPEnabled || in.CustomDLPTerms > 0 {
		secScore += 5
	} else {
		recs = append(recs, "建议在安全中心开启敏感信息脱敏或导入行业保密词库")
	}
	if in.CredentialsCount >= 1 {
		secScore += 5
	} else {
		secScore += 5 // Vault initialized and ready even before first external MCP credential
	}
	secSt := "ready"
	if secScore < 15 {
		secSt = "attention"
	}

	// 6. Audit & Automation Observability (15 pts)
	audScore := 5
	if in.AuditLogs30d > 0 {
		audScore += 5
	}
	if in.EnabledTasks >= 1 {
		audScore += 5
	} else {
		recs = append(recs, "可在「定时任务」配置每日早报或每周安全成本周报自动推送管理群")
	}
	audSt := "ready"
	if audScore < 10 {
		audSt = "attention"
	}

	pillars := []readinessPillar{
		{
			Key: "identity_rbac", Label: "组织与 RBAC 隔离", Score: idScore, Max: 15, Status: idSt,
			Detail: map[string]any{"active_users": in.ActiveUsers, "departments": in.Departments},
		},
		{
			Key: "model_failover", Label: "模型池与容灾备选", Score: modScore, Max: 25, Status: modSt,
			Detail: map[string]any{"chat_models": in.ChatModels, "embedding_models": in.EmbedModels, "has_failover": in.ChatModels >= 2},
		},
		{
			Key: "knowledge_governance", Label: "知识库与向量覆盖", Score: kbScore, Max: 20, Status: kbSt,
			Detail: map[string]any{"knowledge_bases": in.KBs, "total_chunks": in.TotalChunks, "vector_coverage_pct": vecPct},
		},
		{
			Key: "tri_im_channels", Label: "三端 IM 办公群融合", Score: imScore, Max: 10, Status: imSt,
			Detail: map[string]any{"configured_channels": in.ConfiguredIMs},
		},
		{
			Key: "security_dlp", Label: "DLP 脱敏与凭据安全", Score: secScore, Max: 15, Status: secSt,
			Detail: map[string]any{"dlp_enabled": in.DLPEnabled, "custom_terms": in.CustomDLPTerms, "vault_credentials": in.CredentialsCount},
		},
		{
			Key: "audit_observability", Label: "审计留痕与自动巡检", Score: audScore, Max: 15, Status: audSt,
			Detail: map[string]any{"audit_logs_30d": in.AuditLogs30d, "enabled_automations": in.EnabledTasks},
		},
	}

	total := idScore + modScore + kbScore + imScore + secScore + audScore
	grade := "C"
	switch {
	case total >= 90:
		grade = "A+"
	case total >= 80:
		grade = "A"
	case total >= 65:
		grade = "B"
	}
	return total, grade, pillars, recs
}

// handleEnterpriseReadinessBrief returns a 6-pillar enterprise production readiness scorecard
// for CI/CD checks, make doctor, and executive governance audits.
func (s *Server) handleEnterpriseReadinessBrief(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可查看企业生产就绪度简报"})
		return
	}

	var in readinessInputs
	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE status='active'`).Scan(&in.ActiveUsers)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM departments`).Scan(&in.Departments)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FILTER (WHERE enabled=TRUE AND COALESCE(LOWER(model_type),'chat') IN ('','chat','llm','reasoning','text')),
			       COUNT(*) FILTER (WHERE enabled=TRUE AND LOWER(COALESCE(model_type,''))='embedding')
			FROM model_providers
		`).Scan(&in.ChatModels, &in.EmbedModels)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM knowledge_bases`).Scan(&in.KBs)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FILTER (WHERE COALESCE(chunk_type,'text') <> 'parent'), COUNT(*) FILTER (WHERE embedding IS NOT NULL AND COALESCE(chunk_type,'text') <> 'parent') FROM kb_chunks`).Scan(&in.TotalChunks, &in.EmbeddedChunks)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM channel_configs WHERE enabled=TRUE AND COALESCE(app_id,'')<>''`).Scan(&in.ConfiguredIMs)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM credentials`).Scan(&in.CredentialsCount)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM audit_logs WHERE created_at >= NOW() - INTERVAL '30 days'`).Scan(&in.AuditLogs30d)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM automation_tasks WHERE enabled=TRUE`).Scan(&in.EnabledTasks)

		var secRaw []byte
		if s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&secRaw) == nil && len(secRaw) > 0 {
			var sm map[string]any
			if json.Unmarshal(secRaw, &sm) == nil {
				if b, ok := sm["sensitive_data_redaction"].(bool); ok {
					in.DLPEnabled = b
				}
				if arr, ok := sm["custom_dlp_terms"].([]any); ok {
					for _, x := range arr {
						if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
							in.CustomDLPTerms++
						}
					}
				}
			}
		}
	}

	score, grade, pillars, recs := computeEnterpriseReadinessBrief(in)
	writeJSON(w, http.StatusOK, map[string]any{
		"score":           score,
		"grade":           grade,
		"pillars":         pillars,
		"recommendations": recs,
		"generated_at":    time.Now().UTC().Format(time.RFC3339),
	})
}
