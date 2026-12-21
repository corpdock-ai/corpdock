package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// EvaluateRouteRBAC enforces declarative role-based access control across all enterprise governance
// and mutation routes before any handler executes, eliminating privilege escalation by oversight.
func EvaluateRouteRBAC(method, path string, p RequestPrincipal) (allowed bool, requiredRole string, reason string) {
	// Go's ServeMux also dispatches HEAD requests to GET handlers.
	if method == http.MethodHead {
		method = http.MethodGet
	}
	if method == http.MethodOptions || isPublicAuthExemptPath(path) ||
		(method == http.MethodGet && path == "/api/v1/auth/config") {
		return true, "", ""
	}
	if p.IsSuperAdmin() {
		return true, "", ""
	}
	isWrite := method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch || method == http.MethodDelete

	// 1. Strict super_admin-only governance & security controls
	if isWrite {
		for _, prefix := range []string{
			"/api/v1/users",
			"/api/v1/departments",
			"/api/v1/models",
			"/api/v1/credentials",
			"/api/v1/api-keys",
			"/api/v1/policies",
			"/api/v1/security/",
			"/api/v1/billing/",
			"/api/v1/system/",
			"/api/v1/storage/",
			"/api/v1/rag/plugins",
			"/api/v1/rag/rerank/test",
			"/api/v1/rag/ragflow/test",
			"/api/v1/graph/plugins",
			"/api/v1/graph/lightrag/test",
			"/api/v1/wiki/plugins",
			"/api/v1/parser/",
			"/api/v1/web-search/settings",
			"/api/v1/observability/",
			"/api/v1/enterprise/backup/",
		} {
			if strings.HasPrefix(path, prefix) {
				return false, "super_admin", "该企业级系统治理操作仅限企业超级管理员执行"
			}
		}
		if strings.HasPrefix(path, "/api/v1/channels/") && (method == http.MethodPut || strings.Contains(path, "/longconn/") || path == "/api/v1/channels/broadcast") {
			return false, "super_admin", "修改三端 IM 通道密钥、免公网长连接启停与全员公告广播仅限企业超级管理员执行"
		}
		if (strings.HasPrefix(path, "/api/v1/skills/") && strings.HasSuffix(path, "/override-risk")) || path == "/api/v1/skills/rescan-all" {
			return false, "super_admin", "高危安全扫描阻断技能的特批放行与全量技能安全复扫仅限企业超级管理员执行"
		}
		if path == "/api/v1/shares/revoke-all" {
			return false, "super_admin", "一键作废全公司外链分享仅限企业超级管理员执行"
		}
		if path == "/api/v1/approvals/policy" {
			return false, "super_admin", "修改全公司高危审批策略矩阵仅限企业超级管理员执行"
		}
		if path == "/api/v1/workspace/branding" {
			return false, "super_admin", "自定义企业品牌名称、Logo 与外观主题仅限企业超级管理员执行"
		}
		if path == "/api/v1/auth/config" {
			return false, "super_admin", "修改企业认证与自助注册策略仅限企业超级管理员执行"
		}
	}
	if method == http.MethodGet {
		if strings.HasPrefix(path, "/api/v1/credentials") ||
			strings.HasPrefix(path, "/api/v1/api-keys") ||
			path == "/api/v1/storage/settings" ||
			path == "/api/v1/storage/objects" ||
			path == "/api/v1/storage/download" ||
			path == "/api/v1/observability/settings" ||
			path == "/api/v1/enterprise/backup/export" ||
			path == "/api/v1/security/compliance-pack" ||
			path == "/api/v1/system/config-snapshot" {
			return false, "super_admin", "凭据保险库、API 密钥、私有对象存储与底层连接配置仅限企业超级管理员查看"
		}
	}

	// 2. Dept-Admin or Super-Admin operational controls
	if !p.IsDeptOrSuperAdmin() {
		if isWrite {
			for _, prefix := range []string{
				"/api/v1/agents",
				"/api/v1/connectors",
				"/api/v1/skills",
				"/api/v1/skill-categories",
				"/api/v1/commands",
				"/api/v1/automations",
				"/api/v1/embed-channels",
				"/api/v1/approvals/",
				"/api/v1/runtimes",
				"/api/v1/datasources",
				"/api/v1/evals/",
				"/api/v1/benchmarks/",
				"/api/v1/portal/starter-packs/",
				"/api/v1/enterprise/",
				"/api/v1/workspace/",
			} {
				if strings.HasPrefix(path, prefix) {
					return false, "dept_admin", "该运维/审批管理操作仅限部门主管或企业超级管理员执行"
				}
			}
			if path == "/api/v1/knowledge-bases/reindex" ||
				(strings.HasPrefix(path, "/api/v1/knowledge-bases/") && (method == http.MethodDelete ||
					strings.HasSuffix(path, "/documents/batch-delete") ||
					strings.HasSuffix(path, "/documents/batch-review") ||
					strings.HasSuffix(path, "/documents/move") ||
					strings.HasSuffix(path, "/content") ||
					strings.HasSuffix(path, "/governance") ||
					strings.HasSuffix(path, "/auto-tag") ||
					strings.HasSuffix(path, "/rollback") ||
					strings.HasSuffix(path, "/refresh-url") ||
					strings.HasSuffix(path, "/rechunk") ||
					strings.HasSuffix(path, "/reparse") ||
					strings.HasSuffix(path, "/faq/batch") ||
					strings.HasSuffix(path, "/faq/import") ||
					strings.Contains(path, "/graph/extract") ||
					strings.Contains(path, "/graph/entities") ||
					strings.Contains(path, "/graph/relations") ||
					strings.Contains(path, "/images/") ||
					strings.HasSuffix(path, "/chunks") ||
					(method == http.MethodPut && strings.Count(strings.TrimPrefix(path, "/api/v1/knowledge-bases/"), "/") == 0))) {
				return false, "dept_admin", "知识库配置修改、切片/FAQ/图谱写入、正文编辑、版本回滚、重切分、重解析、删除与全库向量重索引仅限部门主管或企业超级管理员执行"
			}
			if path == "/api/v1/wikis" ||
				(strings.HasPrefix(path, "/api/v1/wikis/") && (method == http.MethodDelete ||
					strings.HasSuffix(path, "/upload-code") ||
					strings.HasSuffix(path, "/generate") ||
					strings.HasSuffix(path, "/sync-to-kb"))) {
				return false, "dept_admin", "创建/删除团队文档空间、上传代码库、AI 批量生成与同步至知识库仅限部门主管或企业超级管理员执行"
			}
			if strings.HasPrefix(path, "/api/v1/channels/") &&
				(strings.HasSuffix(path, "/simulate") || strings.HasSuffix(path, "/card-callback") || strings.HasSuffix(path, "/test-connection") || strings.HasSuffix(path, "/send-test") || path == "/api/v1/channels/health-check") {
				return false, "dept_admin", "三端 IM 联调、连通测试与主动推送仅限部门主管或企业超级管理员执行"
			}
		}
		if method == http.MethodGet {
			if strings.HasPrefix(path, "/api/v1/audit/") ||
				strings.HasPrefix(path, "/api/v1/billing/") ||
				strings.HasPrefix(path, "/api/v1/evals/") ||
				strings.HasPrefix(path, "/api/v1/benchmarks/") ||
				path == "/api/v1/skills/stats" ||
				path == "/api/v1/connectors/stats" ||
				path == "/api/v1/channels/bridge-status" ||
				path == "/api/v1/channels/longconn/status" ||
				path == "/api/v1/approvals/policy" ||
				path == "/api/v1/approvals/export" ||
				path == "/api/v1/models/health-summary" ||
				path == "/api/v1/runtimes" ||
				path == "/api/v1/system/diagnostics" ||
				path == "/api/v1/system/metrics" ||
				path == "/api/v1/system/telemetry" ||
				path == "/api/v1/enterprise/executive-summary" ||
				path == "/api/v1/enterprise/readiness-brief" ||
				path == "/api/v1/knowledge-bases/gaps" ||
				path == "/api/v1/knowledge-bases/permission-matrix" ||
				path == "/api/v1/security/compliance-report" ||
				path == "/api/v1/embed-channels" ||
				(strings.HasPrefix(path, "/api/v1/automations/") && strings.HasSuffix(path, "/runs")) ||
				path == "/metrics" {
				return false, "dept_admin", "企业审计、计费明细、技能统计、监控指标与系统诊断仅限部门主管或企业超级管理员查看"
			}
		}
	}

	return true, "", ""
}

func (s *Server) withRBACPolicyGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isPublicStorageDownloadRequest(r) {
			next.ServeHTTP(w, r)
			return
		}
		p := PrincipalFromContext(r.Context())
		if allowed, reqRole, reason := EvaluateRouteRBAC(r.Method, r.URL.Path, p); !allowed {
			s.audit(r.Context(), r, "rbac_denied", "endpoint", r.Method+" "+r.URL.Path, map[string]any{
				"actor_role": p.Role, "required_role": reqRole,
			})
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":         reason,
				"code":          "rbac_forbidden",
				"required_role": reqRole,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// canAccessSession verifies that a non-admin employee owns the session (or the session does not yet exist).
func (s *Server) canAccessSession(ctx context.Context, sessionID string) bool {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() || s.store == nil || strings.TrimSpace(sessionID) == "" {
		return true
	}
	if s.store.Pool == nil {
		return false
	}
	var ownerID string
	err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(user_id,'') FROM sessions WHERE id=$1`, sessionID).Scan(&ownerID)
	if err != nil {
		// An upload may precede the first chat turn, but an unavailable store
		// cannot establish ownership or confirm that the session is new.
		return errors.Is(err, pgx.ErrNoRows)
	}
	return ownerID != "" && ownerID == p.UserID
}

// canAccessExistingSession never treats a missing session as proof of ownership.
func (s *Server) canAccessExistingSession(ctx context.Context, sessionID string) bool {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() {
		return true
	}
	if p.UserID == "" || s.store == nil || s.store.Pool == nil || strings.TrimSpace(sessionID) == "" {
		return false
	}
	var ownerID string
	err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(user_id,'') FROM sessions WHERE id=$1`, sessionID).Scan(&ownerID)
	return err == nil && ownerID == p.UserID
}

// canAccessWikiSpace verifies department-scoped RBAC before any single-space Wiki read/edit/export.
func (s *Server) canAccessWikiSpace(ctx context.Context, spaceID string) bool {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() || s.store == nil {
		return true
	}
	var allowed bool
	err := s.store.Pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM wiki_spaces
			WHERE id=$1 AND allowed_dept_ids && $2::text[]
		)
	`, spaceID, p.DeptChain).Scan(&allowed)
	return err == nil && allowed
}

// resolveManagedDeptScope prevents dept_admin or non-super-admin principals from creating or re-scoping
// Agents, Knowledge Bases, or Connectors into sibling departments or company-wide dept-root scope.
func resolveManagedDeptScope(p RequestPrincipal, requested []string) ([]string, error) {
	cleaned := make([]string, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, raw := range requested {
		d := strings.TrimSpace(raw)
		if d != "" && !seen[d] {
			seen[d] = true
			cleaned = append(cleaned, d)
		}
	}
	if p.IsSuperAdmin() {
		if len(cleaned) == 0 {
			return []string{"dept-root"}, nil
		}
		return cleaned, nil
	}
	ownDept := strings.TrimSpace(p.DepartmentID)
	if ownDept == "" {
		ownDept = "dept-root"
	}
	if len(cleaned) == 0 {
		return []string{ownDept}, nil
	}
	for _, d := range cleaned {
		if d != ownDept {
			return nil, fmt.Errorf("当前部门管理员无权将资源授权给非本部门范围 (%s)，仅限本部门 (%s)", d, ownDept)
		}
	}
	return cleaned, nil
}
