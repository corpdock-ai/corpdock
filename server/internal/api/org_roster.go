package api

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/google/uuid"
)

type rosterImportRow struct {
	Line             int
	Username         string
	DisplayName      string
	Email            string
	DepartmentName   string
	Role             string
	MonthlyBudgetUSD float64
	FeishuID         string
	DingTalkID       string
	WeComID          string
}

func normalizeEnterpriseRole(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	switch s {
	case "super_admin", "admin", "超管", "企业超管", "超级管理员":
		return "super_admin"
	case "dept_admin", "manager", "部门主管", "主管", "经理":
		return "dept_admin"
	default:
		return "member"
	}
}

func parseRosterCSV(src string) ([]rosterImportRow, []string) {
	cleaned := strings.TrimPrefix(strings.TrimSpace(src), "\uFEFF")
	if cleaned == "" {
		return nil, []string{"CSV 内容为空"}
	}
	r := csv.NewReader(strings.NewReader(cleaned))
	r.FieldsPerRecord = -1
	r.TrimLeadingSpace = true

	header, err := r.Read()
	if err != nil {
		return nil, []string{"无法解析 CSV 表头: " + err.Error()}
	}
	colIdx := map[string]int{}
	for i, h := range header {
		key := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\uFEFF")))
		switch key {
		case "username", "账号", "用户名", "登录名":
			colIdx["username"] = i
		case "display_name", "name", "姓名", "昵称", "员工姓名":
			colIdx["display_name"] = i
		case "email", "邮箱", "企业邮箱":
			colIdx["email"] = i
		case "department", "department_name", "dept", "部门", "所属部门":
			colIdx["department"] = i
		case "role", "角色", "权限角色":
			colIdx["role"] = i
		case "monthly_budget_usd", "budget", "月度预算", "月度额度", "月度预算(usd)":
			colIdx["budget"] = i
		case "monthly_budget_credits", "月度额度(积分)", "月度积分", "月度积分额度":
			colIdx["budget_credits"] = i
		case "feishu_id", "feishu", "飞书id", "飞书open_id", "飞书":
			colIdx["feishu"] = i
		case "dingtalk_id", "dingtalk", "钉钉id", "钉钉staff_id", "钉钉":
			colIdx["dingtalk"] = i
		case "wecom_id", "wecom", "企微id", "企业微信id", "企微":
			colIdx["wecom"] = i
		}
	}
	if _, ok := colIdx["username"]; !ok {
		return nil, []string{"CSV 表头缺少必填列：username（或 用户名/账号）"}
	}
	if _, ok := colIdx["display_name"]; !ok {
		return nil, []string{"CSV 表头缺少必填列：display_name（或 姓名）"}
	}

	cell := func(rec []string, key string) string {
		idx, ok := colIdx[key]
		if !ok || idx < 0 || idx >= len(rec) {
			return ""
		}
		return strings.TrimSpace(rec[idx])
	}

	var rows []rosterImportRow
	var errs []string
	line := 1
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		line++
		if err != nil {
			errs = append(errs, fmt.Sprintf("第 %d 行解析错误: %v", line, err))
			continue
		}
		uname := cell(rec, "username")
		dname := cell(rec, "display_name")
		if uname == "" && dname == "" {
			continue
		}
		if uname == "" || dname == "" {
			errs = append(errs, fmt.Sprintf("第 %d 行缺少用户名或姓名，已跳过", line))
			continue
		}
		budget := 30.0
		if bcStr := cell(rec, "budget_credits"); bcStr != "" {
			if v, pErr := strconv.ParseFloat(bcStr, 64); pErr == nil && v >= 0 {
				budget = math.Round((v/1000.0)*10000) / 10000
			}
		} else if bStr := cell(rec, "budget"); bStr != "" {
			if v, pErr := strconv.ParseFloat(bStr, 64); pErr == nil && v >= 0 {
				budget = v
			}
		}
		rows = append(rows, rosterImportRow{
			Line:             line,
			Username:         uname,
			DisplayName:      dname,
			Email:            cell(rec, "email"),
			DepartmentName:   cell(rec, "department"),
			Role:             normalizeEnterpriseRole(cell(rec, "role")),
			MonthlyBudgetUSD: budget,
			FeishuID:         cell(rec, "feishu"),
			DingTalkID:       cell(rec, "dingtalk"),
			WeComID:          cell(rec, "wecom"),
		})
	}
	return rows, errs
}

func (s *Server) handleImportUsersCSV(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CSV string `json:"csv"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	rows, parseErrs := parseRosterCSV(body.CSV)
	if len(rows) == 0 {
		msg := "没有可导入的有效员工记录"
		if len(parseErrs) > 0 {
			msg = parseErrs[0]
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": msg, "errors": parseErrs})
		return
	}

	// Load existing departments by name for auto-matching
	deptByName := map[string]string{}
	if dRows, err := s.store.Pool.Query(r.Context(), `SELECT id, name FROM departments`); err == nil {
		for dRows.Next() {
			var id, name string
			if dRows.Scan(&id, &name) == nil {
				deptByName[strings.ToLower(strings.TrimSpace(name))] = id
			}
		}
		dRows.Close()
	}

	created, updated, deptsCreated, bindingsCreated, skipped := 0, 0, 0, 0, 0
	errs := append([]string{}, parseErrs...)

	for _, row := range rows {
		deptID := "dept-root"
		if row.DepartmentName != "" {
			k := strings.ToLower(row.DepartmentName)
			if existing, ok := deptByName[k]; ok {
				deptID = existing
			} else {
				newDeptID := "dept-" + uuid.NewString()[:8]
				if _, err := s.store.Pool.Exec(r.Context(),
					`INSERT INTO departments (id, name, parent_id) VALUES ($1,$2,'dept-root')`,
					newDeptID, row.DepartmentName,
				); err == nil {
					deptByName[k] = newDeptID
					deptID = newDeptID
					deptsCreated++
				}
			}
		}

		var userID string
		err := s.store.Pool.QueryRow(r.Context(), `SELECT id FROM users WHERE username=$1`, row.Username).Scan(&userID)
		if err != nil {
			userID = "user-" + uuid.NewString()[:8]
			initPass := s.cfg.DefaultAdminPassword
			if crypto.ValidatePasswordPolicy(initPass) != nil {
				initPass = "CorpDock2026"
			}
			pwHash, _ := crypto.HashPassword(initPass)
			if _, insErr := s.store.Pool.Exec(r.Context(), `
				INSERT INTO users (id, username, display_name, email, department_id, role, monthly_budget_usd, password_hash, must_change_password, password_updated_at)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,NOW())
			`, userID, row.Username, row.DisplayName, row.Email, deptID, row.Role, row.MonthlyBudgetUSD, pwHash); insErr != nil {
				skipped++
				errs = append(errs, fmt.Sprintf("第 %d 行(%s)写入失败: %v", row.Line, row.Username, insErr))
				continue
			}
			created++
		} else {
			_, _ = s.store.Pool.Exec(r.Context(), `
				UPDATE users SET display_name=$2, email=COALESCE(NULLIF($3,''), email), department_id=$4, role=$5, monthly_budget_usd=$6, updated_at=NOW()
				WHERE id=$1
			`, userID, row.DisplayName, row.Email, deptID, row.Role, row.MonthlyBudgetUSD)
			updated++
		}

		for _, bind := range []struct {
			plat string
			ext  string
		}{
			{"feishu", row.FeishuID},
			{"dingtalk", row.DingTalkID},
			{"wecom", row.WeComID},
		} {
			if bind.ext == "" {
				continue
			}
			tag, bErr := s.store.Pool.Exec(r.Context(), `
				INSERT INTO user_im_bindings (id, user_id, platform, external_user_id, external_tenant_id)
				VALUES ($1,$2,$3,$4,'')
				ON CONFLICT DO NOTHING
			`, "bind-"+uuid.NewString()[:8], userID, bind.plat, bind.ext)
			if bErr == nil && tag.RowsAffected() > 0 {
				bindingsCreated++
			}
		}
	}

	s.audit(r.Context(), r, "import_users_csv", "user", "batch", map[string]any{
		"created": created, "updated": updated, "departments_created": deptsCreated, "bindings_created": bindingsCreated, "skipped": skipped,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"created":             created,
		"updated":             updated,
		"departments_created": deptsCreated,
		"bindings_created":    bindingsCreated,
		"skipped":             skipped,
		"errors":              errs,
	})
}

func (s *Server) handleDeleteDepartment(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" || id == "dept-root" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不可删除企业根部门 (dept-root)"})
		return
	}
	if s.store == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	var userCount int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users WHERE department_id=$1`, id).Scan(&userCount)
	if userCount > 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": fmt.Sprintf("该部门下仍有 %d 名员工，请先调整员工所属部门后再删除", userCount),
		})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE departments SET parent_id='dept-root' WHERE parent_id=$1`, id)
	tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM departments WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "department not found"})
		return
	}
	s.audit(r.Context(), r, "delete_department", "department", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	p := PrincipalFromContext(r.Context())
	if id == "" || id == "user-admin" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不可删除内置企业超管账号 (user-admin)"})
		return
	}
	if p.UserID == id {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不可删除当前正在登录的管理员账号"})
		return
	}
	if s.store == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM user_im_bindings WHERE user_id=$1`, id)
	tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM users WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "user not found"})
		return
	}
	s.audit(r.Context(), r, "delete_user", "user", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}
