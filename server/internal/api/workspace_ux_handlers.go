package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// ==================== 1. UNIFIED WORKSPACE NOTIFICATION CENTER ====================

type DocumentNotice struct {
	ID       string `json:"id"`
	Library  string `json:"library"`
	Filename string `json:"filename"`
	Chunks   int    `json:"chunks"`
}

type NotificationItem struct {
	Document  *DocumentNotice `json:"document,omitempty"`
	ID        string          `json:"id"`
	Kind      string          `json:"kind"`  // approval | automation | document
	Level     string          `json:"level"` // warning | success | error | info
	Title     string          `json:"title"`
	Summary   string          `json:"summary"`
	CreatedAt time.Time       `json:"created_at"`
	TargetNav string          `json:"target_nav"` // approvals | automations | knowledge
	TargetID  string          `json:"target_id"`
}

func documentNotification(kbID, status string, doc DocumentNotice, missing bool, ts time.Time) NotificationItem {
	level, title := "success", "文档切片完成"
	summary := fmt.Sprintf("《%s》已入库，共 %d 个切片", doc.Filename, doc.Chunks)
	if status != "indexed" {
		level, title = "error", "文档处理失败"
		summary = fmt.Sprintf("《%s》处理失败，请到知识库查看详情", doc.Filename)
	} else if missing {
		level, title = "warning", "文档向量化未完成"
		summary = fmt.Sprintf("《%s》已切片，请检查向量模型并重建索引", doc.Filename)
	}
	return NotificationItem{
		ID:   fmt.Sprintf("notif-doc-%s-%d", doc.ID, ts.UnixMicro()),
		Kind: "document", Level: level, Title: title + " · " + doc.Library,
		Summary: summary, Document: &doc, CreatedAt: ts, TargetNav: "knowledge", TargetID: kbID,
	}
}

func (s *Server) handleListNotifications(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	items := make([]NotificationItem, 0, 20)
	pendingApprovals := 0

	if s.store != nil && s.store.Pool != nil {
		// 1. Pending high-risk approvals (admins see dept/all pending; members see their own pending)
		var qApp string
		var appArgs []any
		if p.IsSuperAdmin() {
			qApp = `
				SELECT a.id, COALESCE(u.display_name, a.user_id), a.tool_name, a.created_at
				FROM approval_requests a
				LEFT JOIN users u ON u.id = a.user_id
				WHERE a.status = 'pending'
				ORDER BY a.created_at DESC LIMIT 8
			`
		} else if p.IsDeptOrSuperAdmin() {
			qApp = `
				SELECT a.id, COALESCE(u.display_name, a.user_id), a.tool_name, a.created_at
				FROM approval_requests a
				LEFT JOIN users u ON u.id = a.user_id
				WHERE a.status = 'pending'
				  AND (u.department_id = $1 OR a.user_id = $2)
				ORDER BY a.created_at DESC LIMIT 8
			`
			appArgs = []any{p.DepartmentID, p.UserID}
		} else {
			qApp = `
				SELECT a.id, COALESCE(u.display_name, a.user_id), a.tool_name, a.created_at
				FROM approval_requests a
				LEFT JOIN users u ON u.id = a.user_id
				WHERE a.status = 'pending' AND a.user_id = $1
				ORDER BY a.created_at DESC LIMIT 5
			`
			appArgs = []any{p.UserID}
		}
		if rows, err := s.store.Pool.Query(ctx, qApp, appArgs...); err == nil {
			for rows.Next() {
				var id, actor, tool string
				var ts time.Time
				if rows.Scan(&id, &actor, &tool, &ts) == nil {
					pendingApprovals++
					notifTitle := "待确认敏感操作"
					notifSummary := fmt.Sprintf("%s 申请执行 %s，等待审核放行", actor, tool)
					if tool == "quota_topup_request" {
						notifTitle = "员工临时提额申请"
						notifSummary = fmt.Sprintf("%s 提交了临时提额申请，批准后将自动生效", actor)
					}
					items = append(items, NotificationItem{
						ID:        "notif-app-" + id,
						Kind:      "approval",
						Level:     "warning",
						Title:     notifTitle,
						Summary:   notifSummary,
						CreatedAt: ts,
						TargetNav: "approvals",
						TargetID:  id,
					})
				}
			}
			rows.Close()
		}

		// 2. Recent automation runs (dept_admin & super_admin, scoped by agent visibility)
		if p.IsDeptOrSuperAdmin() {
			if rows, err := s.store.Pool.Query(ctx, `
				SELECT r.id, COALESCE(t.name, r.automation_id), COALESCE(t.agent_id,''), r.status, COALESCE(r.result_summary,''), COALESCE(r.error_msg,''), r.created_at
				FROM automation_runs r
				LEFT JOIN automation_tasks t ON t.id = r.automation_id
				ORDER BY r.created_at DESC LIMIT 12
			`); err == nil {
				addedAuto := 0
				for rows.Next() {
					if addedAuto >= 6 {
						break
					}
					var id, name, aid, st, summary, errMsg string
					var ts time.Time
					if rows.Scan(&id, &name, &aid, &st, &summary, &errMsg, &ts) == nil {
						if !p.IsSuperAdmin() {
							if aid == "" {
								continue
							}
							if agExists, agAllowed := s.canAccessAgent(ctx, aid); agExists && !agAllowed {
								continue
							}
						}
						addedAuto++
						lvl := "info"
						title := fmt.Sprintf("定时任务「%s」已完成", name)
						body := strings.TrimSpace(summary)
						if st == "success" {
							lvl = "success"
						} else if st == "failed" || st == "timeout" {
							lvl = "error"
							title = fmt.Sprintf("定时任务「%s」执行异常", name)
							if errMsg != "" {
								body = errMsg
							}
						}
						if len([]rune(body)) > 72 {
							body = string([]rune(body)[:72]) + "…"
						}
						if body == "" {
							body = "点击查看执行明细与推送记录"
						}
						items = append(items, NotificationItem{
							ID:        "notif-auto-" + id,
							Kind:      "automation",
							Level:     lvl,
							Title:     title,
							Summary:   body,
							CreatedAt: ts,
							TargetNav: "automations",
							TargetID:  id,
						})
					}
				}
				rows.Close()
			}
		}

		// 2b. Proactive Department Budget >=80% Soft-Alert (dept_admin & super_admin)
		if p.IsDeptOrSuperAdmin() {
			var bQ string
			var bArgs []any
			if p.IsSuperAdmin() {
				bQ = `
					SELECT d.id, d.name, COALESCE(SUM(u.monthly_budget_usd),0), COALESCE(SUM(u.used_budget_usd),0)
					FROM departments d
					LEFT JOIN users u ON u.department_id = d.id AND u.status='active'
					GROUP BY d.id, d.name
					HAVING COALESCE(SUM(u.monthly_budget_usd),0) > 0
					   AND COALESCE(SUM(u.used_budget_usd),0) / COALESCE(SUM(u.monthly_budget_usd),0) >= 0.80
					LIMIT 4
				`
			} else {
				bQ = `
					SELECT d.id, d.name, COALESCE(SUM(u.monthly_budget_usd),0), COALESCE(SUM(u.used_budget_usd),0)
					FROM departments d
					LEFT JOIN users u ON u.department_id = d.id AND u.status='active'
					WHERE d.id = $1
					GROUP BY d.id, d.name
					HAVING COALESCE(SUM(u.monthly_budget_usd),0) > 0
					   AND COALESCE(SUM(u.used_budget_usd),0) / COALESCE(SUM(u.monthly_budget_usd),0) >= 0.80
					LIMIT 4
				`
				bArgs = []any{p.DepartmentID}
			}
			creditsPerUSD := 1000.0
			_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
			if creditsPerUSD <= 0 {
				creditsPerUSD = 1000.0
			}
			if rows, err := s.store.Pool.Query(ctx, bQ, bArgs...); err == nil {
				for rows.Next() {
					var did, dname string
					var bud, used float64
					if rows.Scan(&did, &dname, &bud, &used) == nil && bud > 0 {
						pct := int(used / bud * 100)
						pendingApprovals++
						items = append(items, NotificationItem{
							ID:        "notif-budget-" + did,
							Kind:      "approval",
							Level:     "warning",
							Title:     fmt.Sprintf("部门积分额度预警 · %s（已用 %d%%）", dname, pct),
							Summary:   fmt.Sprintf("本月已消耗 %.0f / %.0f 积分，请前往经营驾驶舱查看或调整额度", used*creditsPerUSD, bud*creditsPerUSD),
							CreatedAt: time.Now(),
							TargetNav: "executive",
							TargetID:  did,
						})
					}
				}
				rows.Close()
			}
		}

		// 2c. Proactive Policy Document Review Expiry Alerts (due within 14 days or overdue)
		if p.IsDeptOrSuperAdmin() {
			var revQ string
			var revArgs []any
			if p.IsSuperAdmin() {
				revQ = `
					SELECT d.id, d.kb_id, COALESCE(k.name,'知识库'), d.filename, COALESCE(d.owner_name,''), d.review_due_at
					FROM kb_documents d
					JOIN knowledge_bases k ON k.id = d.kb_id
					WHERE d.review_due_at IS NOT NULL AND d.review_due_at <= NOW() + INTERVAL '14 days'
					ORDER BY d.review_due_at ASC LIMIT 4
				`
			} else {
				revQ = `
					SELECT d.id, d.kb_id, COALESCE(k.name,'知识库'), d.filename, COALESCE(d.owner_name,''), d.review_due_at
					FROM kb_documents d
					JOIN knowledge_bases k ON k.id = d.kb_id
					WHERE d.review_due_at IS NOT NULL AND d.review_due_at <= NOW() + INTERVAL '14 days'
					  AND k.allowed_dept_ids && $1::text[]
					ORDER BY d.review_due_at ASC LIMIT 4
				`
				revArgs = []any{p.DeptChain}
			}
			if rows, err := s.store.Pool.Query(ctx, revQ, revArgs...); err == nil {
				for rows.Next() {
					var did, kbid, kname, fn, owner string
					var due time.Time
					if rows.Scan(&did, &kbid, &kname, &fn, &owner, &due) == nil {
						overdue := time.Now().After(due)
						prefix := "制度临期复核"
						if overdue {
							prefix = "制度已过复核期"
						}
						ownerTxt := ""
						if owner != "" {
							ownerTxt = " · 责任人：" + owner
						}
						items = append(items, NotificationItem{
							ID:        "notif-review-" + did,
							Kind:      "knowledge",
							Level:     "warning",
							Title:     fmt.Sprintf("%s · %s", prefix, fn),
							Summary:   fmt.Sprintf("所属「%s」· 复核截止 %s%s", kname, due.Format("2006-01-02"), ownerTxt),
							CreatedAt: due,
							TargetNav: "knowledge",
							TargetID:  kbid,
						})
					}
				}
				rows.Close()
			}
		}

		// 2d. Stale Enterprise Credentials (>90 days without rotation, super_admin only)
		if p.IsSuperAdmin() {
			if rows, err := s.store.Pool.Query(ctx, `
				SELECT id, name, COALESCE(rotated_at, created_at)
				FROM credentials
				WHERE status = 'active'
				  AND COALESCE(rotated_at, created_at) < NOW() - INTERVAL '90 days'
				ORDER BY COALESCE(rotated_at, created_at) ASC LIMIT 4
			`); err == nil {
				for rows.Next() {
					var cid, cname string
					var refAt time.Time
					if rows.Scan(&cid, &cname, &refAt) == nil {
						ageDays := int(time.Since(refAt).Hours() / 24)
						pendingApprovals++
						items = append(items, NotificationItem{
							ID:        "notif-cred-" + cid,
							Kind:      "credential_stale",
							Level:     "warning",
							Title:     fmt.Sprintf("外部密钥超期未轮换 · %s", cname),
							Summary:   fmt.Sprintf("已连续使用 %d 天（超过 90 天安全建议），建议前往密钥管理一键轮换", ageDays),
							CreatedAt: refAt,
							TargetNav: "credentials",
							TargetID:  cid,
						})
					}
				}
				rows.Close()
			}
		}

		// 2e. Expiring Enterprise API Gateway Keys (<=14 days, super_admin only)
		if p.IsSuperAdmin() {
			if rows, err := s.store.Pool.Query(ctx, `
				SELECT id, name, key_prefix, expires_at
				FROM api_keys
				WHERE revoked = FALSE AND expires_at IS NOT NULL
				  AND expires_at >= NOW() AND expires_at <= NOW() + INTERVAL '14 days'
				ORDER BY expires_at ASC LIMIT 4
			`); err == nil {
				for rows.Next() {
					var kid, kname, kprefix string
					var expAt time.Time
					if rows.Scan(&kid, &kname, &kprefix, &expAt) == nil {
						daysLeft := int(time.Until(expAt).Hours() / 24)
						if daysLeft < 0 {
							daysLeft = 0
						}
						pendingApprovals++
						items = append(items, NotificationItem{
							ID:        "notif-apikey-" + kid,
							Kind:      "credential_stale",
							Level:     "warning",
							Title:     fmt.Sprintf("API 密钥即将过期 · %s", kname),
							Summary:   fmt.Sprintf("前缀 %s 将在 %d 天后（%s）失效，请提前续签避免外部系统中断", kprefix, daysLeft, expAt.Format("01-02")),
							CreatedAt: expAt,
							TargetNav: "api_gateway",
							TargetID:  kid,
						})
					}
				}
				rows.Close()
			}

			// 2f. Failing enabled automation tasks alert
			if rows, err := s.store.Pool.Query(ctx, `
				SELECT id, name, COALESCE(last_run_at, created_at)
				FROM automation_tasks
				WHERE enabled = TRUE AND last_status = 'failed'
				ORDER BY last_run_at DESC NULLS LAST
				LIMIT 3
			`); err == nil {
				for rows.Next() {
					var tid, tname string
					var ts time.Time
					if rows.Scan(&tid, &tname, &ts) == nil {
						items = append(items, NotificationItem{
							ID:        "notif-autofail-" + tid,
							Kind:      "automation",
							Level:     "error",
							Title:     fmt.Sprintf("定时任务最近执行失败 · %s", tname),
							Summary:   "该启用中的定时任务上次运行异常，请点击查看执行日志或重新试跑",
							CreatedAt: ts,
							TargetNav: "automations",
							TargetID:  tid,
						})
					}
				}
				rows.Close()
			}

			// 2g. Single-point chat model failover readiness hint (super_admin)
			var enabledChatModels int
			_ = s.store.Pool.QueryRow(ctx, `
				SELECT COUNT(*) FROM model_providers
				WHERE enabled = TRUE AND COALESCE(LOWER(model_type),'chat') IN ('','chat','llm','reasoning','text')
			`).Scan(&enabledChatModels)
			if enabledChatModels == 1 {
				items = append(items, NotificationItem{
					ID:        "notif-model-single-point",
					Kind:      "system",
					Level:     "warning",
					Title:     "模型池当前仅配置 1 个对话模型",
					Summary:   "建议在「模型管理」增配 1 个备用模型，避免上游限流或故障影响全员办公",
					CreatedAt: time.Now(),
					TargetNav: "models",
				})
			}
		}

		// 3. Recently indexed documents visible to this employee
		qDocs := `
			SELECT d.id, d.kb_id, k.name, d.filename, d.chunk_count, d.status,
			       COALESCE(d.processing_finished_at, d.created_at)
			FROM kb_documents d JOIN knowledge_bases k ON k.id = d.kb_id
			WHERE d.status IN ('indexed','failed','error')`
		var docArgs []any
		if !p.IsSuperAdmin() {
			qDocs += ` AND k.allowed_dept_ids && $1::text[]`
			docArgs = []any{p.DeptChain}
		}
		qDocs += ` ORDER BY COALESCE(d.processing_finished_at, d.created_at) DESC, d.id LIMIT 50`
		// Limit the document set before checking for missing vectors on every bell poll.
		qDocs = `SELECT recent.*, EXISTS (
			SELECT 1 FROM kb_chunks c WHERE c.doc_id=recent.id AND c.kb_id=recent.kb_id
			AND c.embedding IS NULL AND ` + drivers.VectorEligibleSQL + `
		) FROM (` + qDocs + `) AS recent`
		if rows, err := s.store.Pool.Query(ctx, qDocs, docArgs...); err == nil {
			for rows.Next() {
				var kbID, status string
				var doc DocumentNotice
				var missing bool
				var ts time.Time
				if rows.Scan(&doc.ID, &kbID, &doc.Library, &doc.Filename, &doc.Chunks, &status, &ts, &missing) == nil {
					items = append(items, documentNotification(kbID, status, doc, missing, ts))
				}
			}
			rows.Close()
		}
	}

	sortNotificationItems(items)

	writeJSON(w, http.StatusOK, map[string]any{
		"pending_approvals": pendingApprovals,
		"unread_count":      pendingApprovals,
		"total":             len(items),
		"items":             items,
	})
}

func notificationPriorityRank(level, kind string) int {
	if kind == "approval" {
		return 0
	}
	switch level {
	case "error":
		return 1
	case "warning":
		return 2
	default:
		return 3
	}
}

func sortNotificationItems(items []NotificationItem) {
	sort.SliceStable(items, func(i, j int) bool {
		ri := notificationPriorityRank(items[i].Level, items[i].Kind)
		rj := notificationPriorityRank(items[j].Level, items[j].Kind)
		if ri != rj {
			return ri < rj
		}
		return items[i].CreatedAt.After(items[j].CreatedAt)
	})
}

// ==================== 2. NATURAL-LANGUAGE AI AGENT BUILDER ====================

type AgentDraftResponse struct {
	Name           string   `json:"name"`
	Description    string   `json:"description"`
	SystemPrompt   string   `json:"system_prompt"`
	WelcomeMessage string   `json:"welcome_message"`
	StarterPrompts []string `json:"starter_prompts"`
	AvatarColor    string   `json:"avatar_color"`
	KBIDs          []string `json:"kb_ids"`
	SkillIDs       []string `json:"skill_ids"`
	EnabledTools   []string `json:"enabled_tools"`
	SandboxEnabled bool     `json:"sandbox_enabled"`
	Source         string   `json:"source"` // llm | heuristic
}

func buildHeuristicAgentDraft(desc string, availKBs []struct{ ID, Name string }, availSkills []struct{ ID, Name string }) AgentDraftResponse {
	low := strings.ToLower(desc)
	draft := AgentDraftResponse{
		Name:           "部门专属办公助手",
		Description:    strings.TrimSpace(desc),
		WelcomeMessage: "你好！告诉我你手头的工作，我会结合公司资料为你整理答案与文件。",
		AvatarColor:    "#0D9468",
		KBIDs:          []string{},
		SkillIDs:       []string{},
		EnabledTools:   []string{"kb_search", "kb_list_docs", "kb_read_doc", "wiki_search", "memory_search"},
		SandboxEnabled: true,
		Source:         "heuristic",
	}

	switch {
	case strings.Contains(low, "财务") || strings.Contains(low, "报销") || strings.Contains(low, "发票") || strings.Contains(low, "税"):
		draft.Name = "财务报销与合规助手"
		draft.AvatarColor = "#0D9468"
		draft.WelcomeMessage = "你好！我可以帮你查询差旅报销标准、核对费用表格与发票合规要求。"
		draft.SystemPrompt = "你是企业财务与报销合规助手。回答必须优先引用公司最新财务与差旅制度原文，遇到金额、税率与审批层级务必核对准确；如用户上传费用明细表，主动帮其汇总核对异常项。"
		draft.StarterPrompts = []string{
			"查询一线城市出差住宿和餐补标准",
			"核对这份部门月度报销明细表并找出超标项",
			"单笔采购超过 5000 元需要走哪些审批节点？",
		}
		draft.EnabledTools = []string{"kb_search", "kb_list_docs", "kb_read_doc", "data_schema", "data_analysis", "sandbox_bash"}
	case strings.Contains(low, "销售") || strings.Contains(low, "合同") || strings.Contains(low, "客户") || strings.Contains(low, "报价"):
		draft.Name = "销售合同与客户助手"
		draft.AvatarColor = "#3B6AA8"
		draft.WelcomeMessage = "你好！发我客户需求或合同条款，我帮你快速核对报价政策与风险点。"
		draft.SystemPrompt = "你是企业销售与合同支持助手。结合公司产品资料、报价规范与合同模板，帮销售团队起草方案、检查合同付款与违约风险，并能整理季度业绩汇总表。"
		draft.StarterPrompts = []string{
			"帮我审查这份客户合同的付款账期与违约条款",
			"起草一份面向制造业客户的产品报价方案",
			"汇总本季度各区域签约额并生成趋势图",
		}
		draft.EnabledTools = []string{"kb_search", "kb_read_doc", "wiki_search", "data_analysis", "sandbox_bash", "web_search"}
	case strings.Contains(low, "人事") || strings.Contains(low, "hr") || strings.Contains(low, "行政") || strings.Contains(low, "考勤") || strings.Contains(low, "入职"):
		draft.Name = "人事行政答疑助手"
		draft.AvatarColor = "#7C5CBF"
		draft.WelcomeMessage = "你好！请假考勤、入职手续、福利制度或办公流程都可以直接问我。"
		draft.SystemPrompt = "你是企业人事与行政服务助手。用亲切、准确、条理清晰的语气回答员工关于考勤、年假、入职引导、IT 支持与行政审批的问题，每次作答优先依据公司知识库原文。"
		draft.StarterPrompts = []string{
			"新员工入职第一周需要办理哪些事项？",
			"年假天数和请假审批流程是怎么规定的？",
			"公司 WiFi、VPN 和报销系统入口在哪里？",
		}
		draft.SandboxEnabled = false
	case strings.Contains(low, "数据") || strings.Contains(low, "报表") || strings.Contains(low, "excel") || strings.Contains(low, "sql") || strings.Contains(low, "经营"):
		draft.Name = "经营数据分析助手"
		draft.AvatarColor = "#C18A4E"
		draft.WelcomeMessage = "你好！上传 Excel/CSV 表格或提出分析需求，我来帮你算清关键指标并出图表。"
		draft.SystemPrompt = "你是企业经营数据分析助手。擅长读取表格与只读业务数据，严谨计算同比/环比、毛利与达成率，并输出可视化图表与可下载的 Excel 汇总文件。"
		draft.StarterPrompts = []string{
			"分析上传表格中各区域营收占比与增长最快产品",
			"生成一份 Q4 经营汇总 Excel 报表和趋势图",
			"对比本月与上月核心业务指标波动原因",
		}
		draft.EnabledTools = []string{"data_schema", "data_analysis", "database_query", "sandbox_bash", "kb_search"}
	case strings.Contains(low, "研发") || strings.Contains(low, "代码") || strings.Contains(low, "技术") || strings.Contains(low, "运维"):
		draft.Name = "研发技术与文档助手"
		draft.AvatarColor = "#475569"
		draft.WelcomeMessage = "你好！我可以帮你查团队技术文档、排查报错日志或起草技术方案。"
		draft.SystemPrompt = "你是企业研发技术助手。结合团队文档与代码库资料，给出可执行、低风险的技术方案与排错步骤，涉及生产环境变更时提醒确认回滚方案。"
		draft.StarterPrompts = []string{
			"梳理核心服务的发布流程与回滚检查清单",
			"帮我把这段报错日志定位一下可能根因",
			"起草一份新需求的技术评审文档大纲",
		}
		draft.EnabledTools = []string{"kb_search", "wiki_search", "wiki_read_page", "sandbox_code_search", "sandbox_bash", "web_search"}
	default:
		draft.SystemPrompt = fmt.Sprintf("你是企业专属办公助手，核心职责：%s。请优先结合公司知识库与团队文档提供准确、简洁、可落地的建议；输出复杂结论时使用清晰的要点或表格。", strings.TrimSpace(desc))
		draft.StarterPrompts = []string{
			"帮我整理一份本周重点工作推进清单",
			"查询公司知识库中相关的制度与参考资料",
			"把这份原始记录总结成可汇报的精简纪要",
		}
	}

	// Auto-match available KBs and Skills by keyword overlap
	for _, kb := range availKBs {
		kbLow := strings.ToLower(kb.Name)
		if strings.Contains(low, "全员") || strings.Contains(kbLow, "通用") ||
			(strings.Contains(low, "财务") && strings.Contains(kbLow, "财务")) ||
			(strings.Contains(low, "报销") && (strings.Contains(kbLow, "财务") || strings.Contains(kbLow, "制度"))) ||
			(strings.Contains(low, "经营") && strings.Contains(kbLow, "经营")) ||
			(strings.Contains(low, "行政") && strings.Contains(kbLow, "行政")) {
			draft.KBIDs = append(draft.KBIDs, kb.ID)
		}
	}
	if len(draft.KBIDs) == 0 && len(availKBs) > 0 {
		draft.KBIDs = append(draft.KBIDs, availKBs[0].ID)
	}
	for _, sk := range availSkills {
		skLow := strings.ToLower(sk.Name)
		if (strings.Contains(low, "财务") && strings.Contains(skLow, "报销")) ||
			(strings.Contains(low, "数据") && strings.Contains(skLow, "数据")) ||
			(strings.Contains(low, "合同") && strings.Contains(skLow, "合同")) {
			draft.SkillIDs = append(draft.SkillIDs, sk.ID)
		}
	}
	return draft
}

func (s *Server) handleDraftAgentFromPrompt(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	var body struct {
		Description string `json:"description"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 32*1024)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求格式不正确"})
		return
	}
	desc := strings.TrimSpace(body.Description)
	if len([]rune(desc)) < 4 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请用一句话简单说明这个助手要负责什么工作"})
		return
	}

	// Gather user-accessible KBs & enabled Skills for grounded auto-binding
	var availKBs []struct{ ID, Name string }
	var availSkills []struct{ ID, Name string }
	if s.store != nil && s.store.Pool != nil {
		var kbQ string
		var kbArgs []any
		if p.IsSuperAdmin() {
			kbQ = `SELECT id, name FROM knowledge_bases ORDER BY created_at ASC LIMIT 20`
		} else {
			kbQ = `SELECT id, name FROM knowledge_bases WHERE allowed_dept_ids && $1::text[] ORDER BY created_at ASC LIMIT 20`
			kbArgs = []any{p.DeptChain}
		}
		if rows, err := s.store.Pool.Query(ctx, kbQ, kbArgs...); err == nil {
			for rows.Next() {
				var id, name string
				if rows.Scan(&id, &name) == nil {
					availKBs = append(availKBs, struct{ ID, Name string }{id, name})
				}
			}
			rows.Close()
		}
		if rows, err := s.store.Pool.Query(ctx, `SELECT id, name FROM skills WHERE enabled = TRUE ORDER BY created_at ASC LIMIT 20`); err == nil {
			for rows.Next() {
				var id, name string
				if rows.Scan(&id, &name) == nil {
					availSkills = append(availSkills, struct{ ID, Name string }{id, name})
				}
			}
			rows.Close()
		}
	}

	draft := buildHeuristicAgentDraft(desc, availKBs, availSkills)

	// Try enriching via default configured chat LLM (short 10s timeout; graceful fallback to heuristic!)
	if s.store != nil && s.store.Pool != nil && s.vault != nil {
		var baseURL, encKey, modelID string
		err := s.store.Pool.QueryRow(ctx, `
			SELECT base_url, COALESCE(api_key_encrypted,''), model_id
			FROM model_providers
			WHERE enabled = TRUE AND COALESCE(model_type,'chat') = 'chat'
			ORDER BY is_default DESC, sort_order ASC LIMIT 1
		`).Scan(&baseURL, &encKey, &modelID)
		if err == nil && baseURL != "" && encKey != "" && modelID != "" {
			if apiKey, derr := s.vault.Decrypt(encKey); derr == nil && apiKey != "" {
				llmCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				kbList := make([]string, 0, len(availKBs))
				for _, k := range availKBs {
					kbList = append(kbList, fmt.Sprintf("%s(%s)", k.Name, k.ID))
				}
				sys := `你是企业办公助手配置设计师。根据用户需求输出严格 JSON（不要 markdown 代码块），字段如下：
{"name":"简短中文名(4-10字)","description":"一句话职责(15-40字)","system_prompt":"清晰专业的中文角色指令(80-180字)","welcome_message":"亲切的员工欢迎语(15-40字)","starter_prompts":["示例提问1","示例提问2","示例提问3"],"avatar_color":"#0D9468或#3B6AA8或#7C5CBF或#C18A4E","sandbox_enabled":true,"kb_ids":["从可选列表挑最相关的ID"]}`
				usr := fmt.Sprintf("用户需求：%s\n可选公司知识库：%s", desc, strings.Join(kbList, "、"))
				if raw, lerr := quickOpenAIJSONCall(llmCtx, baseURL, apiKey, modelID, sys, usr); lerr == nil {
					var parsed AgentDraftResponse
					if json.Unmarshal([]byte(extractJSONObject(raw)), &parsed) == nil && strings.TrimSpace(parsed.Name) != "" {
						if strings.TrimSpace(parsed.Name) != "" {
							draft.Name = strings.TrimSpace(parsed.Name)
						}
						if strings.TrimSpace(parsed.Description) != "" {
							draft.Description = strings.TrimSpace(parsed.Description)
						}
						if strings.TrimSpace(parsed.SystemPrompt) != "" {
							draft.SystemPrompt = strings.TrimSpace(parsed.SystemPrompt)
						}
						if strings.TrimSpace(parsed.WelcomeMessage) != "" {
							draft.WelcomeMessage = strings.TrimSpace(parsed.WelcomeMessage)
						}
						if len(parsed.StarterPrompts) > 0 {
							draft.StarterPrompts = parsed.StarterPrompts
						}
						if strings.HasPrefix(parsed.AvatarColor, "#") && len(parsed.AvatarColor) == 7 {
							draft.AvatarColor = parsed.AvatarColor
						}
						// Validate returned KB IDs strictly against user-accessible KBs
						if len(parsed.KBIDs) > 0 {
							validSet := map[string]bool{}
							for _, k := range availKBs {
								validSet[k.ID] = true
							}
							var cleanKBs []string
							for _, kid := range parsed.KBIDs {
								if validSet[kid] {
									cleanKBs = append(cleanKBs, kid)
								}
							}
							if len(cleanKBs) > 0 {
								draft.KBIDs = cleanKBs
							}
						}
						draft.SandboxEnabled = parsed.SandboxEnabled
						draft.Source = "llm"
					}
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, draft)
}

func quickOpenAIJSONCall(ctx context.Context, baseURL, apiKey, modelID, sysPrompt, userPrompt string) (string, error) {
	endpoint := strings.TrimRight(baseURL, "/")
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}
	payload := map[string]any{
		"model":       modelID,
		"temperature": 0.3,
		"max_tokens":  600,
		"messages": []map[string]string{
			{"role": "system", "content": sysPrompt},
			{"role": "user", "content": userPrompt},
		},
	}
	b, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(b))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("llm status %d", resp.StatusCode)
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&out); err != nil {
		return "", err
	}
	if len(out.Choices) == 0 {
		return "", fmt.Errorf("empty choices")
	}
	return out.Choices[0].Message.Content, nil
}

func extractJSONObject(raw string) string {
	s := strings.TrimSpace(raw)
	start := strings.Index(s, "{")
	end := strings.LastIndex(s, "}")
	if start >= 0 && end > start {
		return s[start : end+1]
	}
	return s
}

// ==================== 3. KNOWLEDGE BASE IMAGE GALLERY ====================

var (
	mdImageRe       = regexp.MustCompile(`!\[([^\]]*)\]\(([^)\s]+)\)`)
	imgPageTokenRe  = regexp.MustCompile(`(?i)(?:^|[/_-])p(?:age)?[_-]?(\d{1,4})(?:[/_.-]|$)`)
	zhPageTokenRe   = regexp.MustCompile(`第\s*(\d{1,4})\s*页`)
	imgHeaderLineRe = regexp.MustCompile(`^(【文档插图[:：][^】]*】)`)
)

func extractPageNumFromImageMeta(metaJSON, imageURL, headingPath string) int {
	if trimmed := strings.TrimSpace(metaJSON); trimmed != "" && trimmed != "{}" {
		var m map[string]any
		if json.Unmarshal([]byte(trimmed), &m) == nil {
			for _, k := range []string{"page_num", "page", "page_index"} {
				switch v := m[k].(type) {
				case float64:
					if int(v) > 0 {
						return int(v)
					}
				case string:
					if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n > 0 {
						return n
					}
				}
			}
		}
	}
	for _, candidate := range []string{headingPath, imageURL} {
		if m := zhPageTokenRe.FindStringSubmatch(candidate); len(m) == 2 {
			if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
				return n
			}
		}
		if m := imgPageTokenRe.FindStringSubmatch(candidate); len(m) == 2 {
			if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
				return n
			}
		}
	}
	return 0
}

func formatUpdatedImageCaption(existingContent, newCaption string) string {
	clean := strings.TrimSpace(newCaption)
	if clean == "" {
		return ""
	}
	if imgHeaderLineRe.MatchString(clean) {
		return clean
	}
	if m := imgHeaderLineRe.FindStringSubmatch(strings.TrimSpace(existingContent)); len(m) == 2 {
		return m[1] + "\n" + clean
	}
	return clean
}

func (s *Server) handleListKBImages(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := r.PathValue("id")
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看该知识库的图片资料"})
		return
	}

	type galleryItem struct {
		ID           string    `json:"id"`
		DocumentID   string    `json:"document_id"`
		Filename     string    `json:"filename"`
		HeadingPath  string    `json:"heading_path"`
		ImageURL     string    `json:"image_url"`
		Caption      string    `json:"caption"`
		PageNum      int       `json:"page_num,omitempty"`
		ChunkIndex   int       `json:"chunk_index,omitempty"`
		Editable     bool      `json:"editable"`
		CreatedAt    time.Time `json:"created_at"`
		docCreatedAt time.Time
	}

	items := make([]galleryItem, 0)
	seen := map[string]bool{}

	if s.store != nil && s.store.Pool != nil {
		// 1. Direct multimodal image_url stored on chunks (sorted by document then PDF page order)
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT c.id, c.doc_id, COALESCE(d.filename,'未命名文档'), COALESCE(c.heading_path,''), c.image_url, c.content,
			       COALESCE(c.metadata::text,'{}'), COALESCE(c.chunk_index,0), c.created_at, d.created_at
			FROM kb_chunks c
			JOIN kb_documents d ON d.id = c.doc_id
			WHERE c.kb_id = $1 AND COALESCE(c.image_url,'') <> ''
			ORDER BY d.created_at DESC, c.chunk_index ASC LIMIT 240
		`, kbID); err == nil {
			for rows.Next() {
				var it galleryItem
				var metaJSON string
				if rows.Scan(&it.ID, &it.DocumentID, &it.Filename, &it.HeadingPath, &it.ImageURL, &it.Caption, &metaJSON, &it.ChunkIndex, &it.CreatedAt, &it.docCreatedAt) == nil {
					if !seen[it.ImageURL] {
						seen[it.ImageURL] = true
						it.Editable = true
						it.PageNum = extractPageNumFromImageMeta(metaJSON, it.ImageURL, it.HeadingPath)
						if len([]rune(it.Caption)) > 2000 {
							it.Caption = string([]rune(it.Caption)[:2000]) + "…"
						}
						items = append(items, it)
					}
				}
			}
			rows.Close()
		}

		// 2. Also scan inline markdown images embedded inside parsed documents (![alt](url))
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT id, filename, raw_markdown, created_at
			FROM kb_documents
			WHERE kb_id = $1 AND raw_markdown LIKE '%![%'
			ORDER BY created_at DESC LIMIT 60
		`, kbID); err == nil {
			for rows.Next() {
				var docID, fn, md string
				var ts time.Time
				if rows.Scan(&docID, &fn, &md, &ts) == nil {
					for idx, m := range mdImageRe.FindAllStringSubmatch(md, 20) {
						if len(m) < 3 {
							continue
						}
						alt, url := strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
						if url == "" || seen[url] {
							continue
						}
						seen[url] = true
						if alt == "" {
							alt = fn
						}
						items = append(items, galleryItem{
							ID:           fmt.Sprintf("mdimg-%s-%d", docID, idx),
							DocumentID:   docID,
							Filename:     fn,
							ImageURL:     url,
							Caption:      alt,
							PageNum:      extractPageNumFromImageMeta("", url, alt),
							ChunkIndex:   idx + 1,
							Editable:     false,
							CreatedAt:    ts,
							docCreatedAt: ts,
						})
					}
				}
			}
			rows.Close()
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].DocumentID != items[j].DocumentID {
			if !items[i].docCreatedAt.Equal(items[j].docCreatedAt) {
				return items[i].docCreatedAt.After(items[j].docCreatedAt)
			}
			return items[i].DocumentID < items[j].DocumentID
		}
		if items[i].PageNum != items[j].PageNum {
			if items[i].PageNum == 0 {
				return false
			}
			if items[j].PageNum == 0 {
				return true
			}
			return items[i].PageNum < items[j].PageNum
		}
		if items[i].ChunkIndex != items[j].ChunkIndex {
			return items[i].ChunkIndex < items[j].ChunkIndex
		}
		return items[i].CreatedAt.Before(items[j].CreatedAt)
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"total": len(items),
		"items": items,
	})
}

// handleUpdateKBImageCaption lets KB admins correct OCR/VLM figure captions right inside the
// Image Gallery and immediately recomputes the chunk's pgvector embedding so search picks it up.
func (s *Server) handleUpdateKBImageCaption(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := r.PathValue("id")
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改该知识库的图片说明"})
		return
	}
	chunkID := strings.TrimSpace(r.PathValue("chunkId"))
	if chunkID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少图片切片 ID"})
		return
	}
	var body struct {
		Caption string `json:"caption"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	caption := strings.TrimSpace(body.Caption)
	if caption == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "图片说明不能为空"})
		return
	}
	if len([]rune(caption)) > 8000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "图片说明不能超过 8000 字"})
		return
	}
	var existingContent, imageURL string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT content, COALESCE(image_url,'')
		FROM kb_chunks
		WHERE id=$1 AND kb_id=$2
	`, chunkID, kbID).Scan(&existingContent, &imageURL); err != nil || strings.TrimSpace(imageURL) == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "图片切片不存在或不支持在线编辑"})
		return
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	nextContent := formatUpdatedImageCaption(existingContent, caption)
	if err := pgk.UpdateChunkContent(ctx, chunkID, nextContent, true); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(ctx, r, "update_kb_image_caption", "kb_chunk", chunkID, map[string]any{
		"kb_id":         kbID,
		"caption_chars": len([]rune(caption)),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"id":      chunkID,
		"caption": nextContent,
	})
}
