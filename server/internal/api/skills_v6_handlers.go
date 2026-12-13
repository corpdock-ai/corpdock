package api

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/google/uuid"
)

const maxSkillFileBytes = 2 << 20 // 2 MiB per individual text file inside a skill bundle

func canAccessSkillPrincipal(p RequestPrincipal, allowedDeptIDs, allowedUserIDs []string) bool {
	if p.IsSuperAdmin() {
		return true
	}
	if len(allowedDeptIDs) == 0 && len(allowedUserIDs) == 0 {
		return true
	}
	for _, d := range allowedDeptIDs {
		if d == "dept-root" || d == "" {
			return true
		}
		if p.DepartmentID != "" && d == p.DepartmentID {
			return true
		}
		if len(p.DeptChain) > 0 && slices.Contains(p.DeptChain, d) {
			return true
		}
	}
	if p.UserID != "" && slices.Contains(allowedUserIDs, p.UserID) {
		return true
	}
	return false
}

func (s *Server) canAccessSkill(ctx context.Context, p RequestPrincipal, skillID string) (exists bool, allowed bool) {
	var depts, users []string
	err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(allowed_dept_ids, '{}'), COALESCE(allowed_user_ids, '{}') FROM skills WHERE id=$1`, skillID).Scan(&depts, &users)
	if err != nil {
		return false, false
	}
	return true, canAccessSkillPrincipal(p, depts, users)
}

func sanitizeDownloadFilename(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	out := strings.Trim(b.String(), ".-")
	if out == "" {
		return "skill"
	}
	return out
}

// ==================== ENTERPRISE SKILLS 2.0 (WorkBuddy + WeKnora Parity) ====================

func (s *Server) loadSkillFiles(ctx context.Context, skillID string) []gov.SkillFileEntry {
	rows, err := s.store.Pool.Query(ctx, `
		SELECT path, content, size_bytes FROM skill_files WHERE skill_id=$1 ORDER BY path ASC
	`, skillID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := make([]gov.SkillFileEntry, 0)
	for rows.Next() {
		var f gov.SkillFileEntry
		if rows.Scan(&f.Path, &f.Content, &f.SizeBytes) == nil {
			out = append(out, f)
		}
	}
	return out
}

func (s *Server) runAndPersistSkillScan(ctx context.Context, skillID, source string) gov.ScanReport {
	files := s.loadSkillFiles(ctx, skillID)
	if source == "builtin" {
		rep := gov.ScanReport{
			Status:    "passed",
			RiskLevel: "low",
			ScannedAt: time.Now().UTC().Format(time.RFC3339),
			FileCount: len(files),
			Findings:  []gov.ScanFinding{},
			Summary:   "平台官方内置技能，内置免扫。",
		}
		b, _ := json.Marshal(rep)
		_, _ = s.store.Pool.Exec(ctx, `
			UPDATE skills SET scan_status='builtin_exempt', scan_risk_level='low', scan_report=$2::jsonb, scanned_at=NOW(), updated_at=NOW()
			WHERE id=$1
		`, skillID, string(b))
		return rep
	}
	rep := gov.ScanSkillFiles(files)
	b, _ := json.Marshal(rep)
	// If scan finds high risk, force enabled=FALSE and clear previous override
	if rep.Status == "blocked" {
		_, _ = s.store.Pool.Exec(ctx, `
			UPDATE skills SET scan_status='blocked', scan_risk_level=$2, scan_report=$3::jsonb,
			                  scanned_at=NOW(), enabled=FALSE, scan_override_by='', scan_override_at=NULL, updated_at=NOW()
			WHERE id=$1
		`, skillID, rep.RiskLevel, string(b))
	} else {
		_, _ = s.store.Pool.Exec(ctx, `
			UPDATE skills SET scan_status='passed', scan_risk_level=$2, scan_report=$3::jsonb,
			                  scanned_at=NOW(), updated_at=NOW()
			WHERE id=$1
		`, skillID, rep.RiskLevel, string(b))
	}
	return rep
}

func (s *Server) handleListSkillsV6(w http.ResponseWriter, r *http.Request) {
	sourceFilter := strings.TrimSpace(r.URL.Query().Get("source"))
	scanFilter := strings.TrimSpace(r.URL.Query().Get("scan_status"))

	q := `
		SELECT sk.id, sk.slug, sk.name, sk.category, COALESCE(sk.category_id,''), COALESCE(c.name, sk.category),
		       COALESCE(sk.source,'custom'), sk.version, COALESCE(sk.author,'enterprise-admin'), sk.description,
		       sk.content_md, COALESCE(sk.manifest_yaml,''), sk.policy_mode, sk.allowed_dept_ids, COALESCE(sk.allowed_user_ids,'{}'),
		       COALESCE(sk.scan_status,'passed'), COALESCE(sk.scan_risk_level,'low'), COALESCE(sk.scan_report,'{}'::jsonb),
		       COALESCE(sk.scan_override_by,''), sk.scanned_at, COALESCE(sk.is_featured,FALSE), COALESCE(sk.featured_order,100),
		       COALESCE(sk.package_sha256,''), COALESCE(sk.status,'published'), sk.enabled, sk.updated_at,
		       (SELECT COUNT(*) FROM skill_files f WHERE f.skill_id = sk.id) AS file_count,
		       (SELECT COUNT(*) FROM agents a WHERE sk.id = ANY(a.skill_ids)) AS bound_agent_count,
		       (SELECT COUNT(*) FROM skill_usage_logs u WHERE u.skill_id = sk.id) AS invoke_count,
		       COALESCE(sk.require_approval, FALSE), COALESCE(sk.approval_prompt, '')
		FROM skills sk
		LEFT JOIN skill_categories c ON c.id = sk.category_id
		WHERE 1=1
	`
	var args []any
	argN := 1
	if sourceFilter != "" && sourceFilter != "all" {
		q += fmt.Sprintf(" AND COALESCE(sk.source,'custom')=$%d", argN)
		args = append(args, sourceFilter)
		argN++
	}
	if scanFilter != "" && scanFilter != "all" {
		q += fmt.Sprintf(" AND COALESCE(sk.scan_status,'passed')=$%d", argN)
		args = append(args, scanFilter)
		argN++
	}
	q += ` ORDER BY sk.is_featured DESC, sk.featured_order ASC, sk.updated_at DESC`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	p := PrincipalFromContext(r.Context())
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, cat, catID, catName, src, ver, author, desc, md, manYAML, pmode, scanSt, scanRisk, overrideBy, sha, status, apprPrompt string
		var depts, users []string
		var scanRep json.RawMessage
		var scannedAt *time.Time
		var featured, enabled, reqAppr bool
		var fOrder, fileCnt, agentCnt, invCnt int
		var ts time.Time
		if rows.Scan(&id, &slug, &name, &cat, &catID, &catName, &src, &ver, &author, &desc, &md, &manYAML, &pmode, &depts, &users,
			&scanSt, &scanRisk, &scanRep, &overrideBy, &scannedAt, &featured, &fOrder, &sha, &status, &enabled, &ts,
			&fileCnt, &agentCnt, &invCnt, &reqAppr, &apprPrompt) == nil {
			if depts == nil {
				depts = []string{"dept-root"}
			}
			if users == nil {
				users = []string{}
			}
			if !canAccessSkillPrincipal(p, depts, users) {
				continue
			}
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "category": catName, "category_id": catID,
				"source": src, "version": ver, "author": author, "description": desc,
				"content_md": md, "manifest_yaml": manYAML, "policy_mode": pmode,
				"allowed_dept_ids": depts, "allowed_user_ids": users,
				"scan_status": scanSt, "scan_risk_level": scanRisk, "scan_report": scanRep,
				"scan_override_by": overrideBy, "scanned_at": scannedAt,
				"is_featured": featured, "featured_order": fOrder,
				"package_sha256": sha, "status": status, "enabled": enabled, "updated_at": ts,
				"file_count": fileCnt, "bound_agent_count": agentCnt, "invoke_count": invCnt,
				"require_approval": reqAppr, "approval_prompt": apprPrompt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleGetSkillDetail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var slug, name, cat, catID, src, ver, author, desc, md, manYAML, pmode, scanSt, scanRisk, overrideBy, sha, status, apprPrompt string
	var depts, users []string
	var scanRep, envEnc json.RawMessage
	var scannedAt, overrideAt *time.Time
	var featured, enabled, reqAppr bool
	var ts time.Time
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT slug, name, category, COALESCE(category_id,''), COALESCE(source,'custom'), version, COALESCE(author,'enterprise-admin'),
		       description, content_md, COALESCE(manifest_yaml,''), policy_mode, allowed_dept_ids, COALESCE(allowed_user_ids,'{}'),
		       COALESCE(scan_status,'passed'), COALESCE(scan_risk_level,'low'), COALESCE(scan_report,'{}'::jsonb),
		       COALESCE(scan_override_by,''), scan_override_at, scanned_at, COALESCE(is_featured,FALSE),
		       COALESCE(env_vars_encrypted,'{}'::jsonb), COALESCE(package_sha256,''), COALESCE(status,'published'), enabled, updated_at,
		       COALESCE(require_approval, FALSE), COALESCE(approval_prompt, '')
		FROM skills WHERE id=$1
	`, id).Scan(&slug, &name, &cat, &catID, &src, &ver, &author, &desc, &md, &manYAML, &pmode, &depts, &users,
		&scanSt, &scanRisk, &scanRep, &overrideBy, &overrideAt, &scannedAt, &featured, &envEnc, &sha, &status, &enabled, &ts, &reqAppr, &apprPrompt)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !canAccessSkillPrincipal(PrincipalFromContext(r.Context()), depts, users) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权访问该部门/用户专属技能包"})
		return
	}
	files := s.loadSkillFiles(r.Context(), id)
	// Ensure SKILL.md exists in file list for legacy skills
	if len(files) == 0 && md != "" {
		files = append(files, gov.SkillFileEntry{Path: "SKILL.md", Content: md, SizeBytes: len(md)})
	}
	// Expose declared env var keys (never plaintext secret values!)
	envMap := map[string]string{}
	_ = json.Unmarshal(envEnc, &envMap)
	envKeys := make([]map[string]any, 0, len(envMap))
	for k, v := range envMap {
		envKeys = append(envKeys, map[string]any{"key": k, "is_set": v != ""})
	}

	// Bound agents
	boundAgents := make([]map[string]string, 0)
	if arows, aerr := s.store.Pool.Query(r.Context(), `SELECT id, name FROM agents WHERE $1 = ANY(skill_ids)`, id); aerr == nil {
		for arows.Next() {
			var aid, aname string
			if arows.Scan(&aid, &aname) == nil {
				boundAgents = append(boundAgents, map[string]string{"id": aid, "name": aname})
			}
		}
		arows.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "slug": slug, "name": name, "category": cat, "category_id": catID,
		"require_approval": reqAppr, "approval_prompt": apprPrompt,
		"source": src, "version": ver, "author": author, "description": desc,
		"content_md": md, "manifest_yaml": manYAML, "policy_mode": pmode,
		"allowed_dept_ids": depts, "allowed_user_ids": users,
		"scan_status": scanSt, "scan_risk_level": scanRisk, "scan_report": scanRep,
		"scan_override_by": overrideBy, "scan_override_at": overrideAt, "scanned_at": scannedAt,
		"is_featured": featured, "env_vars": envKeys, "package_sha256": sha,
		"status": status, "enabled": enabled, "updated_at": ts,
		"files": files, "bound_agents": boundAgents,
	})
}

func (s *Server) handleCreateSkillV6(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Slug            string               `json:"slug"`
		Name            string               `json:"name"`
		Category        string               `json:"category"`
		CategoryID      string               `json:"category_id"`
		Version         string               `json:"version"`
		Description     string               `json:"description"`
		ContentMD       string               `json:"content_md"`
		SkillMD         string               `json:"skill_md"`
		ManifestYAML    string               `json:"manifest_yaml"`
		AllowedDeptIDs  []string             `json:"allowed_dept_ids"`
		AllowedUserIDs  []string             `json:"allowed_user_ids"`
		Enabled         *bool                `json:"enabled"`
		SaveAndEnable   bool                 `json:"save_and_enable"`
		RequireApproval bool                 `json:"require_approval"`
		ApprovalPrompt  string               `json:"approval_prompt"`
		Files           []gov.SkillFileEntry `json:"files"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	if strings.TrimSpace(body.ContentMD) == "" && strings.TrimSpace(body.SkillMD) != "" {
		body.ContentMD = body.SkillMD
	}
	enabledVal := body.SaveAndEnable
	if body.Enabled != nil {
		enabledVal = *body.Enabled
	}
	approvalPrompt := strings.TrimSpace(body.ApprovalPrompt)
	if r := []rune(approvalPrompt); len(r) > 300 {
		approvalPrompt = string(r[:300])
	}
	id := "skill-" + uuid.NewString()[:8]
	slug := strings.TrimSpace(body.Slug)
	if slug == "" {
		slug = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(body.Name), " ", "-")) + "-" + id[6:10]
	}
	if body.Version == "" {
		body.Version = "v1.0.0"
	}
	if body.Category == "" {
		body.Category = "数据分析"
	}
	if body.CategoryID != "" {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT name FROM skill_categories WHERE id=$1`, body.CategoryID).Scan(&body.Category)
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	if body.AllowedUserIDs == nil {
		body.AllowedUserIDs = []string{}
	}
	if strings.TrimSpace(body.ContentMD) == "" {
		body.ContentMD = fmt.Sprintf("# Skill: %s\n\n## 适用场景\n%s\n\n## 执行步骤\n1. 按企业规范处理输入并交付结果到 `/workspace/outputs/`。\n", body.Name, body.Description)
	}
	if strings.TrimSpace(body.ManifestYAML) == "" {
		body.ManifestYAML = fmt.Sprintf("name: %s\nversion: %s\ncategory: %s\nauthor: enterprise-admin\ndescription: %q\n", slug, body.Version, body.Category, body.Description)
	}

	p := PrincipalFromContext(r.Context())
	author := strings.TrimSpace(p.DisplayName)
	if author == "" {
		author = "enterprise-admin"
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO skills (id, slug, name, category, category_id, source, version, author, description, content_md, manifest_yaml, allowed_dept_ids, allowed_user_ids, status, enabled, require_approval, approval_prompt)
		VALUES ($1,$2,$3,$4,$5,'custom',$6,$7,$8,$9,$10,$11,$12,'published',$13,$14,$15)
	`, id, slug, body.Name, body.Category, body.CategoryID, body.Version, author, body.Description, body.ContentMD, body.ManifestYAML, body.AllowedDeptIDs, body.AllowedUserIDs, enabledVal, body.RequireApproval, approvalPrompt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	// Write files into skill_files
	files := body.Files
	if len(files) == 0 {
		files = []gov.SkillFileEntry{
			{Path: "SKILL.md", Content: body.ContentMD},
			{Path: "manifest.yaml", Content: body.ManifestYAML},
		}
	}
	for _, f := range files {
		if len(f.Content) > maxSkillFileBytes {
			continue
		}
		clean, err := gov.SanitizeSkillFilePath(f.Path)
		if err != nil {
			continue
		}
		_, _ = s.store.Pool.Exec(r.Context(), `
			INSERT INTO skill_files (id, skill_id, path, content, size_bytes)
			VALUES ($1,$2,$3,$4,$5)
			ON CONFLICT (skill_id, path) DO UPDATE SET content=$4, size_bytes=$5, updated_at=NOW()
		`, "sf-"+uuid.NewString()[:8], id, clean, f.Content, len(f.Content))
	}

	rep := s.runAndPersistSkillScan(r.Context(), id, "custom")
	s.audit(r.Context(), r, "create_skill", "skill", id, map[string]any{"name": body.Name, "slug": slug, "scan_status": rep.Status, "high_findings": rep.HighCount})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "slug": slug, "name": body.Name, "scan_report": rep,
	})
}

func (s *Server) handleUpdateSkillV6(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessSkill(r.Context(), PrincipalFromContext(r.Context()), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属技能"})
		return
	}
	var body struct {
		Name            string            `json:"name"`
		CategoryID      *string           `json:"category_id"`
		Category        string            `json:"category"`
		Version         string            `json:"version"`
		Description     *string           `json:"description"`
		AllowedDeptIDs  []string          `json:"allowed_dept_ids"`
		AllowedUserIDs  []string          `json:"allowed_user_ids"`
		IsFeatured      *bool             `json:"is_featured"`
		FeaturedOrder   *int              `json:"featured_order"`
		Enabled         *bool             `json:"enabled"`
		EnvVars         map[string]string `json:"env_vars"`
		RequireApproval *bool             `json:"require_approval"`
		ApprovalPrompt  *string           `json:"approval_prompt"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}

	// Enforce WorkBuddy scan-block guard: cannot enable a blocked skill unless overridden!
	if body.Enabled != nil && *body.Enabled {
		var scanSt, overrideBy string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(scan_status,'passed'), COALESCE(scan_override_by,'') FROM skills WHERE id=$1`, id).Scan(&scanSt, &overrideBy)
		if scanSt == "blocked" && overrideBy == "" {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "该技能命中高危安全扫描项已被阻断，无法直接启用；请先修复脚本重新扫描，或由超管在扫描报告中点击「确认风险并仍要下发」。",
			})
			return
		}
	}

	if body.CategoryID != nil && *body.CategoryID != "" {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT name FROM skill_categories WHERE id=$1`, *body.CategoryID).Scan(&body.Category)
	}

	var envJSONPtr *string
	if len(body.EnvVars) > 0 {
		existing := map[string]string{}
		var raw json.RawMessage
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(env_vars_encrypted,'{}'::jsonb) FROM skills WHERE id=$1`, id).Scan(&raw); err == nil {
			_ = json.Unmarshal(raw, &existing)
		}
		for k, v := range body.EnvVars {
			k = strings.TrimSpace(k)
			if k == "" {
				continue
			}
			if v == "" {
				delete(existing, k)
			} else if enc, err := s.vault.Encrypt(v); err == nil {
				existing[k] = enc
			}
		}
		b, _ := json.Marshal(existing)
		str := string(b)
		envJSONPtr = &str
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE skills
		SET name=COALESCE(NULLIF($2,''), name),
		    category_id=COALESCE($3, category_id),
		    category=COALESCE(NULLIF($4,''), category),
		    version=COALESCE(NULLIF($5,''), version),
		    description=COALESCE($6, description),
		    allowed_dept_ids=COALESCE($7, allowed_dept_ids),
		    allowed_user_ids=COALESCE($8, allowed_user_ids),
		    is_featured=COALESCE($9, is_featured),
		    featured_order=COALESCE($10, featured_order),
		    enabled=COALESCE($11, enabled),
		    env_vars_encrypted=COALESCE($12::jsonb, env_vars_encrypted),
		    require_approval=COALESCE($13, require_approval),
		    approval_prompt=COALESCE($14, approval_prompt),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.CategoryID, body.Category, body.Version, body.Description, body.AllowedDeptIDs, body.AllowedUserIDs, body.IsFeatured, body.FeaturedOrder, body.Enabled, envJSONPtr, body.RequireApproval, body.ApprovalPrompt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_skill", "skill", id, map[string]any{"enabled": body.Enabled, "is_featured": body.IsFeatured})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteSkillV6(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var src, bundleKey string
	var depts, users []string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(source,'custom'), COALESCE(bundle_object_key,''), COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}') FROM skills WHERE id=$1`, id).Scan(&src, &bundleKey, &depts, &users); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !canAccessSkillPrincipal(PrincipalFromContext(r.Context()), depts, users) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属技能"})
		return
	}
	if src == "builtin" {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "官方内置技能不支持删除，可通过启用开关或屏蔽策略停用"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM skills WHERE id=$1`, id)
	objectGC := false
	if bundleKey != "" && s.registry != nil && s.registry.Storage != nil {
		if err := s.registry.Storage.Delete(r.Context(), bundleKey); err == nil {
			objectGC = true
		}
	}
	s.audit(r.Context(), r, "delete_skill", "skill", id, map[string]any{"object_gc": objectGC})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id, "object_gc": objectGC})
}

func (s *Server) handleBatchSkills(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action         string   `json:"action"` // enable | disable | scope
		SkillIDs       []string `json:"skill_ids"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
		AllowedUserIDs []string `json:"allowed_user_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.SkillIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "action and skill_ids are required"})
		return
	}
	succeeded := make([]string, 0)
	failed := make([]map[string]string, 0)

	p := PrincipalFromContext(r.Context())
	for _, sid := range body.SkillIDs {
		exists, allowed := s.canAccessSkill(r.Context(), p, sid)
		if !exists {
			failed = append(failed, map[string]string{"id": sid, "reason": "技能不存在"})
			continue
		}
		if !allowed {
			failed = append(failed, map[string]string{"id": sid, "reason": "无权批量操作其他部门专属技能"})
			continue
		}
		switch body.Action {
		case "enable":
			var scanSt, overrideBy, name string
			if err := s.store.Pool.QueryRow(r.Context(), `SELECT name, COALESCE(scan_status,'passed'), COALESCE(scan_override_by,'') FROM skills WHERE id=$1`, sid).Scan(&name, &scanSt, &overrideBy); err != nil {
				failed = append(failed, map[string]string{"id": sid, "reason": "技能不存在"})
				continue
			}
			if scanSt == "blocked" && overrideBy == "" {
				failed = append(failed, map[string]string{"id": sid, "name": name, "reason": "命中高危安全扫描已被阻断"})
				continue
			}
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE skills SET enabled=TRUE, updated_at=NOW() WHERE id=$1`, sid)
			succeeded = append(succeeded, sid)
		case "disable":
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE skills SET enabled=FALSE, updated_at=NOW() WHERE id=$1`, sid)
			succeeded = append(succeeded, sid)
		case "scope":
			depts := body.AllowedDeptIDs
			if len(depts) == 0 {
				depts = []string{"dept-root"}
			}
			users := body.AllowedUserIDs
			if users == nil {
				users = []string{}
			}
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE skills SET allowed_dept_ids=$2, allowed_user_ids=$3, updated_at=NOW() WHERE id=$1`, sid, depts, users)
			succeeded = append(succeeded, sid)
		}
	}
	s.audit(r.Context(), r, "batch_skills_"+body.Action, "skill", "batch", map[string]any{"succeeded": len(succeeded), "failed": len(failed)})
	writeJSON(w, http.StatusOK, map[string]any{"succeeded": succeeded, "failed": failed})
}

// ==================== MULTI-FILE SKILL BUNDLE IDE + ZIP IMPORT/EXPORT ====================

func (s *Server) handleUpsertSkillFile(w http.ResponseWriter, r *http.Request) {
	skillID := r.PathValue("id")
	exists, allowed := s.canAccessSkill(r.Context(), PrincipalFromContext(r.Context()), skillID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权编辑其他部门专属技能文件"})
		return
	}
	var body struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if len(body.Content) > maxSkillFileBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "单个技能文件大小超过 2 MiB 上限"})
		return
	}
	clean, err := gov.SanitizeSkillFilePath(body.Path)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO skill_files (id, skill_id, path, content, size_bytes, updated_at)
		VALUES ($1,$2,$3,$4,$5,NOW())
		ON CONFLICT (skill_id, path) DO UPDATE SET content=$4, size_bytes=$5, updated_at=NOW()
	`, "sf-"+uuid.NewString()[:8], skillID, clean, body.Content, len(body.Content))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Sync SKILL.md / manifest.yaml back to skills summary columns
	if strings.EqualFold(clean, "SKILL.md") {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE skills SET content_md=$2, updated_at=NOW() WHERE id=$1`, skillID, body.Content)
	} else if strings.EqualFold(clean, "manifest.yaml") || strings.EqualFold(clean, "manifest.yml") {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE skills SET manifest_yaml=$2, updated_at=NOW() WHERE id=$1`, skillID, body.Content)
	}
	var src string
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(source,'custom') FROM skills WHERE id=$1`, skillID).Scan(&src)
	rep := s.runAndPersistSkillScan(r.Context(), skillID, src)
	s.audit(r.Context(), r, "edit_skill_file", "skill", skillID, map[string]any{"path": clean, "scan_status": rep.Status})
	writeJSON(w, http.StatusOK, map[string]any{"path": clean, "scan_report": rep})
}

func (s *Server) handleDeleteSkillFile(w http.ResponseWriter, r *http.Request) {
	skillID := r.PathValue("id")
	exists, allowed := s.canAccessSkill(r.Context(), PrincipalFromContext(r.Context()), skillID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属技能文件"})
		return
	}
	filePath := strings.TrimSpace(r.URL.Query().Get("path"))
	if strings.EqualFold(filePath, "SKILL.md") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SKILL.md 为技能包必填入口文件，不允许删除"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM skill_files WHERE skill_id=$1 AND path=$2`, skillID, filePath)
	var src string
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(source,'custom') FROM skills WHERE id=$1`, skillID).Scan(&src)
	rep := s.runAndPersistSkillScan(r.Context(), skillID, src)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": filePath, "scan_report": rep})
}

func (s *Server) handleImportSkillZip(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(25 << 20); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请使用 multipart/form-data 上传 .zip 技能包"})
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少 file 字段"})
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, 25<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取上传文件失败"})
		return
	}
	parsed, err := gov.ParseSkillZip(data)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	slug := strings.TrimSpace(r.FormValue("slug"))
	if slug == "" {
		slug = parsed.Meta["name"]
	}
	if slug == "" {
		slug = strings.TrimSuffix(header.Filename, ".zip")
	}
	slug = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(slug), " ", "-"))
	name := strings.TrimSpace(r.FormValue("name"))
	if name == "" {
		name = slug
	}
	version := strings.TrimSpace(r.FormValue("version"))
	if version == "" {
		version = parsed.Meta["version"]
	}
	if version == "" {
		version = "v1.0.0"
	}
	desc := strings.TrimSpace(r.FormValue("description"))
	if desc == "" {
		desc = parsed.Meta["description"]
	}
	catID := strings.TrimSpace(r.FormValue("category_id"))
	catName := parsed.Meta["category"]
	if catID != "" {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT name FROM skill_categories WHERE id=$1`, catID).Scan(&catName)
	}
	if catName == "" {
		catName = "数据分析"
	}
	saveAndEnable := r.FormValue("save_and_enable") == "true"
	reqApprRaw := strings.ToLower(strings.TrimSpace(r.FormValue("require_approval")))
	if reqApprRaw == "" {
		reqApprRaw = strings.ToLower(strings.TrimSpace(parsed.Meta["require_approval"]))
	}
	reqApproval := reqApprRaw == "true" || reqApprRaw == "1" || reqApprRaw == "yes"
	apprPrompt := strings.TrimSpace(r.FormValue("approval_prompt"))
	if apprPrompt == "" {
		apprPrompt = strings.TrimSpace(parsed.Meta["approval_prompt"])
	}

	// Ensure unique slug if importing a duplicate name
	var exists int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM skills WHERE slug=$1`, slug).Scan(&exists)
	if exists > 0 {
		slug = slug + "-" + uuid.NewString()[:4]
	}

	id := "skill-" + uuid.NewString()[:8]
	bundleKey := ""
	if s.registry.Storage != nil {
		key := fmt.Sprintf("skills/%s/%s.zip", id, slug)
		if meta, err := s.registry.Storage.Put(r.Context(), key, bytes.NewReader(data), int64(len(data)), "application/zip"); err == nil {
			bundleKey = meta.Key
		}
	}
	p := PrincipalFromContext(r.Context())
	author := strings.TrimSpace(p.DisplayName)
	if author == "" {
		author = "enterprise-admin"
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO skills (id, slug, name, category, category_id, source, version, author, description, content_md, manifest_yaml, allowed_dept_ids, package_sha256, bundle_object_key, status, enabled, require_approval, approval_prompt)
		VALUES ($1,$2,$3,$4,$5,'custom',$6,$7,$8,$9,$10,ARRAY['dept-root'],$11,$12,'published',$13,$14,$15)
	`, id, slug, name, catName, catID, version, author, desc, parsed.SkillMD, parsed.ManifestYAML, parsed.SHA256, bundleKey, saveAndEnable, reqApproval, apprPrompt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	for _, f := range parsed.Files {
		_, _ = s.store.Pool.Exec(r.Context(), `
			INSERT INTO skill_files (id, skill_id, path, content, size_bytes)
			VALUES ($1,$2,$3,$4,$5)
		`, "sf-"+uuid.NewString()[:8], id, f.Path, f.Content, f.SizeBytes)
	}

	rep := s.runAndPersistSkillScan(r.Context(), id, "custom")
	s.audit(r.Context(), r, "import_skill_zip", "skill", id, map[string]any{
		"slug": slug, "file_count": len(parsed.Files), "sha256": parsed.SHA256[:16], "scan_status": rep.Status, "require_approval": reqApproval,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "slug": slug, "name": name, "file_count": len(parsed.Files),
		"sha256": parsed.SHA256, "scan_status": rep.Status, "scan_risk_level": rep.RiskLevel,
		"require_approval": reqApproval, "approval_prompt": apprPrompt,
		"scan_report": rep,
	})
}

func (s *Server) handleExportSkillZip(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var slug, ver, md string
	var depts, users []string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT slug, version, content_md, COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}') FROM skills WHERE id=$1`, id).Scan(&slug, &ver, &md, &depts, &users); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !canAccessSkillPrincipal(PrincipalFromContext(r.Context()), depts, users) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权导出其他部门专属技能包"})
		return
	}
	files := s.loadSkillFiles(r.Context(), id)
	if len(files) == 0 && md != "" {
		files = append(files, gov.SkillFileEntry{Path: "SKILL.md", Content: md, SizeBytes: len(md)})
	}
	zipBytes, err := gov.BuildSkillZip(slug, files)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	safeName := sanitizeDownloadFilename(slug + "-" + ver)
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, safeName))
	_, _ = w.Write(zipBytes)
}

func (s *Server) handleRescanSkill(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var src string
	var depts, users []string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(source,'custom'), COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}') FROM skills WHERE id=$1`, id).Scan(&src, &depts, &users); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !canAccessSkillPrincipal(PrincipalFromContext(r.Context()), depts, users) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权触发其他部门专属技能扫描"})
		return
	}
	rep := s.runAndPersistSkillScan(r.Context(), id, src)
	writeJSON(w, http.StatusOK, rep)
}

// handleOverrideSkillRisk implements WorkBuddy's「确认风险并仍要下发」with mandatory audit log & Security Center check.
func (s *Server) handleOverrideSkillRisk(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "高危技能特批放行仅限企业超级管理员执行"})
		return
	}
	var body struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if strings.TrimSpace(body.Reason) == "" {
		body.Reason = "管理员人工复核确认属业务必需，特批放行"
	}

	var name string
	var scanRep json.RawMessage
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT name, COALESCE(scan_report,'{}'::jsonb) FROM skills WHERE id=$1`, id).Scan(&name, &scanRep); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	actorLabel := strings.TrimSpace(p.DisplayName)
	if actorLabel == "" {
		actorLabel = p.UserID
	} else if p.UserID != "" {
		actorLabel = fmt.Sprintf("%s (%s)", actorLabel, p.UserID)
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE skills SET scan_override_by=$2, scan_override_at=NOW(), enabled=TRUE, updated_at=NOW()
		WHERE id=$1
	`, id, actorLabel)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "override_skill_risk_allow", "skill", id, map[string]any{
		"skill_name": name, "actor": actorLabel, "reason": body.Reason, "scan_report": scanRep,
	})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "overridden_and_enabled", "override_by": actorLabel})
}

func (s *Server) handleDownloadSkillScanReport(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var slug, name, scanSt, scanRisk string
	var depts, users []string
	var scanRep json.RawMessage
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT slug, name, COALESCE(scan_status,'passed'), COALESCE(scan_risk_level,'low'), COALESCE(scan_report,'{}'::jsonb), COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}') FROM skills WHERE id=$1`, id).
		Scan(&slug, &name, &scanSt, &scanRisk, &scanRep, &depts, &users); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "skill not found"})
		return
	}
	if !canAccessSkillPrincipal(PrincipalFromContext(r.Context()), depts, users) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权下载其他部门专属技能扫描报告"})
		return
	}
	safeSlug := sanitizeDownloadFilename(slug)
	if r.URL.Query().Get("format") == "json" {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-scan-report.json"`, safeSlug))
		_, _ = w.Write(scanRep)
		return
	}
	var rep gov.ScanReport
	_ = json.Unmarshal(scanRep, &rep)
	var b strings.Builder
	fmt.Fprintf(&b, "# CorpDock 技能包静态安全扫描报告\n\n- **技能名称**：%s (`%s`)\n- **扫描状态**：%s\n- **风险等级**：%s\n- **扫描时间**：%s\n- **扫描文件数**：%d\n- **结论**：%s\n\n## 命中风险明细（%d 项）\n\n",
		name, slug, scanSt, scanRisk, rep.ScannedAt, rep.FileCount, rep.Summary, len(rep.Findings))
	for i, f := range rep.Findings {
		fmt.Fprintf(&b, "%d. **[%s] %s** (`%s`)\n   - 文件：`%s` 第 %d 行\n   - 命中片段：`%s`\n   - 修复建议：%s\n\n",
			i+1, strings.ToUpper(f.Severity), f.Title, f.RuleID, f.FilePath, f.Line, f.Snippet, f.Remediation)
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-scan-report.md"`, safeSlug))
	_, _ = w.Write([]byte(b.String()))
}

// ==================== 2-LEVEL SKILL CATEGORY MANAGEMENT ====================

func (s *Server) handleListSkillCategories(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT c.id, c.level, c.parent_source, c.name, c.name_en, c.description, c.sort_order, c.visible,
		       c.allowed_dept_ids, c.allowed_user_ids,
		       (SELECT COUNT(*) FROM skills s WHERE s.category_id = c.id) AS skill_count
		FROM skill_categories c
		ORDER BY c.level ASC, c.sort_order ASC, c.created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, psrc, name, nameEn, desc string
		var lvl, sortOrd, skCnt int
		var vis bool
		var depts, users []string
		if rows.Scan(&id, &lvl, &psrc, &name, &nameEn, &desc, &sortOrd, &vis, &depts, &users, &skCnt) == nil {
			items = append(items, map[string]any{
				"id": id, "level": lvl, "parent_source": psrc, "name": name, "name_en": nameEn,
				"description": desc, "sort_order": sortOrd, "visible": vis,
				"allowed_dept_ids": depts, "allowed_user_ids": users, "skill_count": skCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateSkillCategory(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ParentSource   string   `json:"parent_source"`
		Name           string   `json:"name"`
		NameEn         string   `json:"name_en"`
		Description    string   `json:"description"`
		Position       string   `json:"position"` // top | bottom
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "分类名称必填"})
		return
	}
	if body.ParentSource == "" {
		body.ParentSource = "custom"
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	sortOrd := 100
	if body.Position == "top" {
		sortOrd = 1
	} else {
		var maxOrd int
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(sort_order),0) FROM skill_categories WHERE level=2`).Scan(&maxOrd)
		sortOrd = maxOrd + 10
	}
	id := "cat-l2-" + uuid.NewString()[:6]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO skill_categories (id, level, parent_source, name, name_en, description, sort_order, visible, allowed_dept_ids)
		VALUES ($1, 2, $2, $3, $4, $5, $6, TRUE, $7)
	`, id, body.ParentSource, strings.TrimSpace(body.Name), body.NameEn, body.Description, sortOrd, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_skill_category", "skill_category", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdateSkillCategory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name           string   `json:"name"`
		NameEn         *string  `json:"name_en"`
		Description    *string  `json:"description"`
		SortOrder      *int     `json:"sort_order"`
		Visible        *bool    `json:"visible"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE skill_categories
		SET name=COALESCE(NULLIF($2,''), name),
		    name_en=COALESCE($3, name_en),
		    description=COALESCE($4, description),
		    sort_order=COALESCE($5, sort_order),
		    visible=COALESCE($6, visible),
		    allowed_dept_ids=COALESCE($7, allowed_dept_ids),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.NameEn, body.Description, body.SortOrder, body.Visible, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteSkillCategory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var lvl int
	var psrc string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT level, parent_source FROM skill_categories WHERE id=$1`, id).Scan(&lvl, &psrc); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "分类不存在"})
		return
	}
	if lvl == 1 || psrc == "builtin" {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "一级固定分类及内置分类不允许删除"})
		return
	}
	var cnt int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM skills WHERE category_id=$1`, id).Scan(&cnt)
	if cnt > 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": fmt.Sprintf("该分类下仍有 %d 个关联技能，请先将技能移至其他分类后再删除", cnt)})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM skill_categories WHERE id=$1`, id)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// ==================== SKILL USAGE ANALYTICS & CSV EXPORT ====================

func (s *Server) handleSkillStats(w http.ResponseWriter, r *http.Request) {
	days := 30
	if r.URL.Query().Get("days") == "7" {
		days = 7
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT sk.id, sk.name, COALESCE(sk.source,'custom'), sk.category,
		       COUNT(u.id) AS invoke_count,
		       COUNT(DISTINCT u.user_id) AS unique_users,
		       (SELECT COUNT(*) FROM agents a WHERE sk.id = ANY(a.skill_ids)) AS bound_agents
		FROM skills sk
		LEFT JOIN skill_usage_logs u ON u.skill_id = sk.id AND u.created_at >= NOW() - ($1 || ' days')::interval
		GROUP BY sk.id, sk.name, sk.source, sk.category
		ORDER BY invoke_count DESC, bound_agents DESC
	`, fmt.Sprintf("%d", days))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	totalInvokes, totalBindings := 0, 0
	for rows.Next() {
		var id, name, src, cat string
		var inv, uniq, bound int
		if rows.Scan(&id, &name, &src, &cat, &inv, &uniq, &bound) == nil {
			totalInvokes += inv
			totalBindings += bound
			items = append(items, map[string]any{
				"skill_id": id, "skill_name": name, "source": src, "category": cat,
				"invoke_count": inv, "unique_users": uniq, "bound_agents": bound,
			})
		}
	}

	if r.URL.Query().Get("export") == "csv" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="corpdock-skill-stats.csv"`)
		_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF}) // UTF-8 BOM for Excel
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"技能ID", "技能名称", "来源", "分类", "调用次数", "调用人数", "绑定Agent数"})
		for _, it := range items {
			_ = cw.Write(sanitizeCSVRow([]string{
				fmt.Sprint(it["skill_id"]), fmt.Sprint(it["skill_name"]), fmt.Sprint(it["source"]),
				fmt.Sprint(it["category"]), fmt.Sprint(it["invoke_count"]), fmt.Sprint(it["unique_users"]), fmt.Sprint(it["bound_agents"]),
			}))
		}
		cw.Flush()
		return
	}

	// Daily trend
	trend := make([]map[string]any, 0)
	if trows, terr := s.store.Pool.Query(r.Context(), `
		SELECT to_char(date_trunc('day', created_at), 'MM-DD') AS day, COUNT(*) AS cnt
		FROM skill_usage_logs
		WHERE created_at >= NOW() - ($1 || ' days')::interval
		GROUP BY 1 ORDER BY 1 ASC
	`, fmt.Sprintf("%d", days)); terr == nil {
		for trows.Next() {
			var day string
			var cnt int
			if trows.Scan(&day, &cnt) == nil {
				trend = append(trend, map[string]any{"day": day, "invokes": cnt})
			}
		}
		trows.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"days":           days,
		"total_invokes":  totalInvokes,
		"total_bindings": totalBindings,
		"trend":          trend,
		"items":          items,
	})
}
