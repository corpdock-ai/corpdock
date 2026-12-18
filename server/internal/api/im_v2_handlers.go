package api

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type resolvedIMUser struct {
	Found          bool     `json:"found"`
	UserID         string   `json:"user_id,omitempty"`
	DisplayName    string   `json:"display_name,omitempty"`
	Role           string   `json:"role,omitempty"`
	DepartmentID   string   `json:"department_id,omitempty"`
	DepartmentName string   `json:"department_name,omitempty"`
	DeptChain      []string `json:"dept_chain,omitempty"`
	Status         string   `json:"status,omitempty"`
	ExternalUserID string   `json:"external_user_id"`
}

func (s *Server) resolveIMUserBinding(ctx context.Context, platform, externalUserID string) resolvedIMUser {
	res := resolvedIMUser{ExternalUserID: externalUserID}
	if s.store == nil || strings.TrimSpace(externalUserID) == "" {
		return res
	}
	var uid string
	err := s.store.Pool.QueryRow(ctx, `
		SELECT user_id FROM user_im_bindings
		WHERE platform=$1 AND external_user_id=$2 LIMIT 1
	`, strings.ToLower(platform), strings.TrimSpace(externalUserID)).Scan(&uid)
	if err != nil || uid == "" {
		return res
	}
	p, ok := s.loadPrincipalFromDB(ctx, uid, "im:"+platform)
	if !ok {
		return res
	}
	return resolvedIMUser{
		Found:          true,
		UserID:         p.UserID,
		DisplayName:    p.DisplayName,
		Role:           p.Role,
		DepartmentID:   p.DepartmentID,
		DepartmentName: p.DepartmentName,
		DeptChain:      p.DeptChain,
		Status:         p.Status,
		ExternalUserID: externalUserID,
	}
}

func (s *Server) executeIMBridgeMessage(
	ctx context.Context,
	r *http.Request,
	platform string,
	extUID string,
	chatID string,
	text string,
	runRealAgent bool,
) map[string]any {
	plat := strings.ToLower(strings.TrimSpace(platform))
	resolved := s.resolveIMUserBinding(ctx, plat, extUID)

	if !resolved.Found {
		s.imManager.RecordInbound(plat, true)
		msg := fmt.Sprintf("您的 %s 账号（`%s`）尚未绑定企坞企业账号，无法访问企业知识库或沙箱。请联系管理员在「系统设置 → 组织与三端账号」完成绑定。", platDisplayName(plat), extUID)
		s.audit(ctx, r, "im_blocked_unbound", "channel", plat, map[string]any{"external_user_id": extUID})
		return map[string]any{
			"ok":                  false,
			"blocked":             true,
			"block_reason":        "unbound_im_account",
			"platform":            plat,
			"resolved_user":       resolved,
			"reply_text":          msg,
			"native_card_payload": drivers.BuildPlatformReplyCard(plat, "账号未绑定 · 企坞安全拦截", msg, nil, nil, "未绑定"),
		}
	}

	if resolved.Status == "disabled" {
		s.imManager.RecordInbound(plat, true)
		msg := fmt.Sprintf("企业安全策略拦截：员工「%s」已离职停权，飞书 / 钉钉 / 企业微信三端 AI 访问权限已同步吊销。", resolved.DisplayName)
		s.audit(ctx, r, "im_blocked_offboarded", "user", resolved.UserID, map[string]any{"platform": plat, "external_user_id": extUID})
		return map[string]any{
			"ok":                  false,
			"blocked":             true,
			"block_reason":        "user_disabled",
			"platform":            plat,
			"resolved_user":       resolved,
			"reply_text":          msg,
			"native_card_payload": drivers.BuildPlatformReplyCard(plat, "账号已离职停权 · 三端同步拦截", msg, nil, nil, resolved.DepartmentName),
		}
	}

	// Handle explicit multi-turn IM context reset commands without burning LLM tokens
	if drivers.IsResetSessionCommand(text) {
		nextSess := s.imManager.RotateChatSession(plat, firstNonEmptyLocal(chatID, extUID), resolved.UserID)
		s.imManager.RecordInbound(plat, false)
		msg := fmt.Sprintf("已为您开启全新 %s 对话上下文（新会话 ID: `%s`）。请直接发送您的下一个问题。", platDisplayName(plat), nextSess)
		return map[string]any{
			"ok":                  true,
			"blocked":             false,
			"session_reset":       true,
			"platform":            plat,
			"session_id":          nextSess,
			"resolved_user":       resolved,
			"reply_text":          msg,
			"tools_used":          []string{},
			"citations":           []any{},
			"artifacts":           []map[string]any{},
			"native_card_payload": drivers.BuildPlatformReplyCard(plat, "已开启全新对话", msg, nil, nil, resolved.DepartmentName),
		}
	}

	// Lookup configured default agent for this IM channel
	var defaultAgentID string
	if s.store != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(default_agent_id,'') FROM channel_configs WHERE platform=$1`, plat).Scan(&defaultAgentID)
	}

	// Deterministic per-(platform, chatID, userID) session ID so multi-turn IM conversations keep context!
	sessionID := s.imManager.ResolveChatSessionID(plat, firstNonEmptyLocal(chatID, extUID), resolved.UserID)

	// Handle lightweight context-management commands (/compact, /pin) natively across Feishu / DingTalk / WeCom
	if rtCmd, rtArg := drivers.ParseIMRuntimeCommand(text); rtCmd != "" {
		s.imManager.RecordInbound(plat, false)
		switch rtCmd {
		case "compact":
			msg := "当前对话历史较短，无需压缩。"
			if eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine); ok {
				if compRes, cErr := eino.CompactSessionNow(ctx, sessionID, defaultAgentID, "", resolved.UserID, rtArg); cErr == nil {
					if compRes.Compacted {
						msg = fmt.Sprintf("已为您压缩 %d 轮较早 %s 对话历史，释放约 %d Tokens 上下文空间，近期原文与固定规则已完整保留。", compRes.CompactedTurns, platDisplayName(plat), compRes.SavedTokens)
					} else if compRes.Message != "" {
						msg = compRes.Message
					}
				} else {
					msg = "上下文压缩失败：" + cErr.Error()
				}
			}
			return map[string]any{
				"ok":                  true,
				"blocked":             false,
				"runtime_command":     "compact",
				"platform":            plat,
				"session_id":          sessionID,
				"resolved_user":       resolved,
				"reply_text":          msg,
				"tools_used":          []string{},
				"citations":           []any{},
				"artifacts":           []map[string]any{},
				"native_card_payload": drivers.BuildPlatformReplyCard(plat, "上下文整理完成", msg, nil, nil, resolved.DepartmentName),
			}
		case "uncompact":
			msg := "当前会话尚未执行过上下文压缩，无需撤销。"
			if eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine); ok {
				if uRes, uErr := eino.UncompactSessionLast(ctx, sessionID); uErr == nil {
					if m, _ := uRes["message"].(string); strings.TrimSpace(m) != "" {
						msg = m
					}
				} else {
					msg = "撤销上下文压缩失败：" + uErr.Error()
				}
			}
			return map[string]any{
				"ok":                  true,
				"blocked":             false,
				"runtime_command":     "uncompact",
				"platform":            plat,
				"session_id":          sessionID,
				"resolved_user":       resolved,
				"reply_text":          msg,
				"tools_used":          []string{},
				"citations":           []any{},
				"artifacts":           []map[string]any{},
				"native_card_payload": drivers.BuildPlatformReplyCard(plat, "上下文恢复原文", msg, nil, nil, resolved.DepartmentName),
			}
		case "pin_set", "pin_clear":
			pinVal := rtArg
			if rtCmd == "pin_clear" {
				pinVal = ""
			}
			if s.store != nil {
				_, _ = s.store.Pool.Exec(ctx, `
					INSERT INTO sessions (id, agent_id, user_id, channel, title, pinned_instructions, status)
					VALUES ($1, NULLIF($2,''), $3, $4, $5, $6, 'active')
					ON CONFLICT (id) DO UPDATE SET pinned_instructions = EXCLUDED.pinned_instructions, updated_at = NOW()
				`, sessionID, defaultAgentID, resolved.UserID, plat, platDisplayName(plat)+" 会话", pinVal)
			}
			msg := "已清空本会话固定工作规则。"
			cardTitle := "已清空固定规则"
			if pinVal != "" {
				msg = fmt.Sprintf("已为本 %s 会话固定工作规则（触发上下文压缩永不丢失）：\n> %s", platDisplayName(plat), pinVal)
				cardTitle = "已固定本会话工作规则"
			}
			return map[string]any{
				"ok":                  true,
				"blocked":             false,
				"runtime_command":     rtCmd,
				"platform":            plat,
				"session_id":          sessionID,
				"resolved_user":       resolved,
				"reply_text":          msg,
				"tools_used":          []string{},
				"citations":           []any{},
				"artifacts":           []map[string]any{},
				"native_card_payload": drivers.BuildPlatformReplyCard(plat, cardTitle, msg, nil, nil, resolved.DepartmentName),
			}
		}
	}

	replyText := ""
	toolsUsed := make([]string, 0)
	artifacts := make([]map[string]any, 0)
	citations := make([]any, 0)
	var approvalCard map[string]any
	var approvalID string

	if runRealAgent && s.registry != nil && s.registry.Agent != nil {
		runCtx, cancel := context.WithTimeout(ctx, 120*time.Second)
		defer cancel()
		evCh, err := s.registry.Agent.Run(runCtx, core.RunRequest{
			SessionID: sessionID,
			AgentID:   defaultAgentID,
			UserID:    resolved.UserID,
			Channel:   plat,
			Prompt:    text,
		})
		if err != nil {
			replyText = "调用企业 Agent 失败: " + err.Error()
		} else {
			seenTools := map[string]bool{}
			for ev := range evCh {
				switch ev.Type {
				case core.EventToolCall:
					if ev.Content != "" && !seenTools[ev.Content] {
						seenTools[ev.Content] = true
						toolsUsed = append(toolsUsed, ev.Content)
					}
				case core.EventArtifact:
					if ev.Metadata != nil {
						artifacts = append(artifacts, ev.Metadata)
					}
				case core.EventApprovalRequired:
					aid, _ := ev.Metadata["approval_id"].(string)
					tname, _ := ev.Metadata["tool_name"].(string)
					if tname == "" {
						tname, _ = ev.Metadata["tool"].(string)
					}
					apprKind, _ := ev.Metadata["approval_kind"].(string)
					skillName, _ := ev.Metadata["skill_name"].(string)
					cardTitle := tname
					switch apprKind {
					case "skill":
						cardTitle = "技能确认 · " + firstNonEmptyLocal(skillName, tname)
					case "builtin_tool":
						cardTitle = "写入操作确认 · " + tname
					}
					approvalID = aid
					approvalCard = drivers.BuildPlatformApprovalCard(plat, core.ApprovalCard{
						ApprovalID:  aid,
						Title:       cardTitle,
						ActionName:  tname,
						RequesterID: resolved.DisplayName,
						Description: ev.Content,
					})
				case core.EventMessage:
					replyText = ev.Content
					if cits, ok := ev.Metadata["citations"].([]map[string]any); ok {
						for _, c := range cits {
							citations = append(citations, c)
						}
					} else if citsAny, ok := ev.Metadata["citations"].([]any); ok {
						citations = append(citations, citsAny...)
					}
				case core.EventError:
					if replyText == "" {
						replyText = "执行出错：" + ev.Content
					}
				}
			}
		}
	} else {
		replyText = fmt.Sprintf("【%s 联调干跑通过】已成功将外部账号 `%s` 映射为企业员工 **%s**（部门：`%s`，权限链 `%v`），即将路由至统一 Eino Agent 引擎处理问题：「%s」。",
			platDisplayName(plat), extUID, resolved.DisplayName, resolved.DepartmentName, resolved.DeptChain, text)
	}

	if replyText == "" && approvalCard != nil {
		replyText = "当前操作已触发人工确认门控（HITL），请在审批卡片中点击「批准执行」或「拒绝拦截」后继续。"
	}

	title := fmt.Sprintf("CorpDock · %s 数字员工回复", platDisplayName(plat))
	nativeCard := drivers.BuildPlatformReplyCard(plat, title, replyText, toolsUsed, artifacts, resolved.DepartmentName)
	s.imManager.RecordInbound(plat, false)
	s.audit(ctx, r, "im_bridge_message", "channel", plat, map[string]any{
		"user_id": resolved.UserID, "external_user_id": extUID, "chat_id": chatID,
		"session_id": sessionID, "tools_used": toolsUsed, "real_agent": runRealAgent,
	})

	out := map[string]any{
		"ok":                  true,
		"blocked":             false,
		"platform":            plat,
		"session_id":          sessionID,
		"resolved_user":       resolved,
		"reply_text":          replyText,
		"tools_used":          toolsUsed,
		"citations":           citations,
		"artifacts":           artifacts,
		"native_card_payload": nativeCard,
	}
	if approvalCard != nil {
		out["approval_id"] = approvalID
		out["approval_card_payload"] = approvalCard
	}
	return out
}

func (s *Server) handleChannelBridgeStatus(w http.ResponseWriter, r *http.Request) {
	platforms := []string{"feishu", "dingtalk", "wecom"}
	byPlat := make([]map[string]any, 0, 3)

	var pendingApprovals int
	if s.store != nil {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM approval_requests WHERE status='pending'`).Scan(&pendingApprovals)
	}

	for _, plat := range platforms {
		bindings := make([]map[string]any, 0)
		var sessCnt int
		if s.store != nil {
			rows, err := s.store.Pool.Query(r.Context(), `
				SELECT b.id, b.user_id, b.external_user_id, b.external_tenant_id,
				       u.display_name, COALESCE(d.name,'总公司（全员）'), u.status
				FROM user_im_bindings b
				JOIN users u ON u.id = b.user_id
				LEFT JOIN departments d ON d.id = u.department_id
				WHERE b.platform=$1
				ORDER BY b.created_at ASC
			`, plat)
			if err == nil {
				for rows.Next() {
					var bid, uid, extID, tid, dname, deptName, st string
					if rows.Scan(&bid, &uid, &extID, &tid, &dname, &deptName, &st) == nil {
						bindings = append(bindings, map[string]any{
							"id": bid, "user_id": uid, "external_user_id": extID, "external_tenant_id": tid,
							"display_name": dname, "department_name": deptName, "status": st,
						})
					}
				}
				rows.Close()
			}
			_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM sessions WHERE channel=$1`, plat).Scan(&sessCnt)
		}
		item := map[string]any{
			"platform":      plat,
			"display_name":  platDisplayName(plat),
			"webhook_path":  fmt.Sprintf("/api/v1/channels/%s/webhook", plat),
			"callback_path": fmt.Sprintf("/api/v1/channels/%s/card-callback", plat),
			"bound_count":   len(bindings),
			"bindings":      bindings,
			"session_count": sessCnt,
			"runtime":       s.imManager.Snapshot(plat),
		}
		if s.longConn != nil && drivers.SupportsLongConn(plat) {
			item["longconn"] = s.longConn.Snapshot(plat)
		}
		byPlat = append(byPlat, item)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"platforms":         byPlat,
		"pending_approvals": pendingApprovals,
	})
}

func isValidIMPlatform(plat string) bool {
	switch strings.ToLower(strings.TrimSpace(plat)) {
	case "feishu", "dingtalk", "wecom":
		return true
	default:
		return false
	}
}

// canApproveIMCardUser enforces that only active, bound dept_admin or super_admin users
// may approve/reject high-risk HITL cards via IM webhooks.
func canApproveIMCardUser(ru resolvedIMUser) (bool, string) {
	if !ru.Found {
		return false, "未绑定企业账号，禁止通过 IM 卡片执行高危工具审批"
	}
	if ru.Status == "disabled" {
		return false, "该员工已离职停权，IM 审批权限已同步吊销"
	}
	if ru.Role != "super_admin" && ru.Role != "dept_admin" {
		return false, "仅部门主管或企业超级管理员可通过 IM 卡片批准/拒绝高危操作"
	}
	return true, ""
}

// verifyIMWebhookSignature enforces mandatory cryptographic signature + ±5m replay verification
// whenever a channel secret is configured (blocking header-omission bypasses).
// Only Feishu's stateless url_verification challenge ping is exempted from requiring a signature header.
func verifyIMWebhookSignature(plat, secret string, r *http.Request, raw []byte) (bool, string) {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return true, ""
	}
	switch plat {
	case "feishu":
		sig := strings.TrimSpace(r.Header.Get("X-Lark-Signature"))
		if sig == "" {
			var probe struct {
				Type      string `json:"type"`
				Challenge string `json:"challenge"`
			}
			if json.Unmarshal(raw, &probe) == nil && probe.Type == "url_verification" && probe.Challenge != "" {
				return true, ""
			}
			return false, "missing X-Lark-Signature header"
		}
		ts := r.Header.Get("X-Lark-Request-Timestamp")
		if !drivers.VerifyTimestampSkew(ts, 5*time.Minute) ||
			!drivers.VerifyFeishuSignature(ts, r.Header.Get("X-Lark-Request-Nonce"), secret, raw, sig) {
			return false, "invalid or expired feishu signature"
		}
		return true, ""
	case "dingtalk":
		sig := strings.TrimSpace(r.Header.Get("sign"))
		if sig == "" {
			return false, "missing dingtalk sign header"
		}
		ts := r.Header.Get("timestamp")
		if !drivers.VerifyTimestampSkew(ts, 5*time.Minute) ||
			!drivers.VerifyDingTalkSignature(ts, secret, sig) {
			return false, "invalid or expired dingtalk signature"
		}
		return true, ""
	case "wecom":
		sig := strings.TrimSpace(r.URL.Query().Get("msg_signature"))
		if sig == "" {
			return false, "missing wecom msg_signature query parameter"
		}
		ts := r.URL.Query().Get("timestamp")
		if !drivers.VerifyTimestampSkew(ts, 5*time.Minute) {
			return false, "invalid or expired wecom timestamp"
		}
		msgEncrypt := extractWeComMsgEncrypt(raw)
		if !drivers.VerifyWeComSignature(secret, ts, r.URL.Query().Get("nonce"), msgEncrypt, sig) {
			return false, "invalid wecom signature"
		}
		return true, ""
	default:
		return false, "unsupported platform"
	}
}

// extractWeComMsgEncrypt extracts the encrypted envelope from WeCom XML (<Encrypt>) or JSON ("encrypt"/"Encrypt").
// If the POST payload is unencrypted plaintext, it binds the signature to the exact raw POST body so a valid
// timestamp/nonce signature can never be replayed with a forged payload or approval action.
func extractWeComMsgEncrypt(raw []byte) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return ""
	}
	if bytes.HasPrefix(trimmed, []byte("<")) {
		var env struct {
			Encrypt string `xml:"Encrypt"`
		}
		if xml.Unmarshal(trimmed, &env) == nil && strings.TrimSpace(env.Encrypt) != "" {
			return strings.TrimSpace(env.Encrypt)
		}
		return string(raw)
	}
	var obj struct {
		EncryptLower string `json:"encrypt"`
		EncryptUpper string `json:"Encrypt"`
	}
	if json.Unmarshal(trimmed, &obj) == nil {
		if s := strings.TrimSpace(obj.EncryptLower); s != "" {
			return s
		}
		if s := strings.TrimSpace(obj.EncryptUpper); s != "" {
			return s
		}
	}
	return string(raw)
}

// loadChannelWebhookSecret loads and decrypts the configured webhook secret in strict fail-closed mode.
// Returns (secret, configured, err). Any DB error (other than ErrNoRows) or Vault decryption error on a
// configured secret returns a non-nil error so callers MUST reject the webhook instead of failing open.
func (s *Server) loadChannelWebhookSecret(ctx context.Context, plat string) (string, bool, error) {
	if s.store == nil || s.vault == nil {
		return "", false, nil
	}
	var encSecret string
	err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(encrypted_secret,'') FROM channel_configs WHERE platform=$1`, plat).Scan(&encSecret)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", false, nil
		}
		return "", true, fmt.Errorf("channel secret lookup failed: %w", err)
	}
	if strings.TrimSpace(encSecret) == "" {
		return "", false, nil
	}
	secret, err := s.vault.Decrypt(encSecret)
	if err != nil || strings.TrimSpace(secret) == "" {
		return "", true, fmt.Errorf("channel secret vault decrypt failed")
	}
	return strings.TrimSpace(secret), true, nil
}

func (s *Server) handleChannelWebhookGet(w http.ResponseWriter, r *http.Request) {
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	if !isValidIMPlatform(plat) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform must be feishu, dingtalk, or wecom"})
		return
	}
	// WeCom URL verification echostr (mandatory fail-closed msg_signature check whenever channel secret is configured)
	if echostr := r.URL.Query().Get("echostr"); echostr != "" {
		secret, configured, secErr := s.loadChannelWebhookSecret(r.Context(), plat)
		if secErr != nil {
			s.imManager.RecordSignatureRejected(plat)
			s.audit(r.Context(), r, "im_webhook_secret_unavailable", "channel", plat, map[string]any{"stage": "url_verify", "error": secErr.Error()})
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "channel signature verification unavailable"})
			return
		}
		if configured {
			sig := strings.TrimSpace(r.URL.Query().Get("msg_signature"))
			if sig == "" || !drivers.VerifyWeComSignature(secret, r.URL.Query().Get("timestamp"), r.URL.Query().Get("nonce"), echostr, sig) {
				s.imManager.RecordSignatureRejected(plat)
				s.audit(r.Context(), r, "im_webhook_invalid_signature", "channel", plat, map[string]any{"stage": "url_verify"})
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid or missing wecom echostr signature"})
				return
			}
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(echostr))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"platform": plat,
		"status":   "webhook_ready",
		"message":  fmt.Sprintf("CorpDock %s 事件与卡片回调端点已就绪", platDisplayName(plat)),
	})
}

func (s *Server) handleChannelWebhookPost(w http.ResponseWriter, r *http.Request) {
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	if !isValidIMPlatform(plat) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform must be feishu, dingtalk, or wecom"})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil || len(raw) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "empty payload"})
		return
	}

	// Mandatory fail-closed cryptographic signature & replay-window verification whenever channel secret is configured
	secret, configured, secErr := s.loadChannelWebhookSecret(r.Context(), plat)
	if secErr != nil {
		s.imManager.RecordSignatureRejected(plat)
		s.audit(r.Context(), r, "im_webhook_secret_unavailable", "channel", plat, map[string]any{"error": secErr.Error()})
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "channel signature verification unavailable"})
		return
	}
	if configured {
		if ok, reason := verifyIMWebhookSignature(plat, secret, r, raw); !ok {
			s.imManager.RecordSignatureRejected(plat)
			s.audit(r.Context(), r, "im_webhook_invalid_signature", "channel", plat, map[string]any{"reason": reason})
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": reason})
			return
		}
	}

	msg, err := drivers.ParsePlatformWebhook(plat, raw)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if msg.Challenge != "" {
		writeJSON(w, http.StatusOK, map[string]string{"challenge": msg.Challenge})
		return
	}
	// Idempotency dedup: prevent Feishu/DingTalk/WeCom webhook retries from double-executing Agent & double-charging credits!
	if msg.MessageID != "" && s.imManager.CheckAndMarkEvent(plat, msg.MessageID) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"duplicate":  true,
			"platform":   plat,
			"message_id": msg.MessageID,
		})
		return
	}
	if msg.IsCardAction && msg.ApprovalID != "" {
		ru := s.resolveIMUserBinding(r.Context(), plat, msg.ExternalUserID)
		if allowed, denyMsg := canApproveIMCardUser(ru); !allowed {
			s.imManager.RecordInbound(plat, true)
			s.audit(r.Context(), r, "im_card_approval_denied", "approval", msg.ApprovalID, map[string]any{
				"platform": plat, "external_user_id": msg.ExternalUserID, "user_id": ru.UserID, "role": ru.Role, "status": ru.Status, "reason": denyMsg,
			})
			writeJSON(w, http.StatusForbidden, map[string]any{
				"ok":                  false,
				"blocked":             true,
				"error":               denyMsg,
				"native_card_payload": drivers.BuildPlatformReplyCard(plat, "审批权限不足 · 已拦截", denyMsg, nil, nil, firstNonEmptyLocal(ru.DepartmentName, "未授权")),
			})
			return
		}
		res := s.resolveIMCardApproval(r.Context(), r, plat, msg.ApprovalID, msg.Approved, ru.DisplayName)
		writeJSON(w, http.StatusOK, res)
		return
	}
	if strings.TrimSpace(msg.Text) == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "ignored": true, "reason": "empty_text"})
		return
	}

	// Production fast-ack mode (?async=1): ack within <10ms to avoid Feishu/DingTalk 3s webhook timeouts,
	// enforce bounded concurrency (max 16 in-flight), and deliver reply ONLY back to the originating platform.
	if r.URL.Query().Get("async") == "1" {
		if s.imAsyncSem != nil {
			select {
			case s.imAsyncSem <- struct{}{}:
			default:
				writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "IM async worker pool saturated, please retry shortly"})
				return
			}
		}
		go func(m *drivers.IMIncomingMessage) {
			if s.imAsyncSem != nil {
				defer func() { <-s.imAsyncSem }()
			}
			defer func() {
				if rec := recover(); rec != nil {
					log.Printf("[im-async:%s] recovered panic (msg=%s): %v", plat, m.MessageID, rec)
				}
			}()
			bgCtx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
			defer cancel()
			res := s.executeIMBridgeMessage(bgCtx, nil, plat, m.ExternalUserID, m.ChatID, m.Text, true)
			reply, _ := res["reply_text"].(string)
			if strings.TrimSpace(reply) != "" {
				out := gov.DeliverIMNotificationToPlatform(bgCtx, s.store, s.vault, plat, gov.IMOutboundMessage{
					Title:        fmt.Sprintf("CorpDock · %s 异步回复", platDisplayName(plat)),
					Status:       "success",
					Source:       "im_async_reply",
					MarkdownBody: reply,
					MetaLines:    []string{"渠道: " + platDisplayName(plat), "消息 ID: " + m.MessageID},
				})
				if out != nil {
					s.imManager.RecordOutbound(plat, out.OK)
				}
			}
		}(msg)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"accepted":   true,
			"async":      true,
			"platform":   plat,
			"message_id": msg.MessageID,
		})
		return
	}

	res := s.executeIMBridgeMessage(r.Context(), r, plat, msg.ExternalUserID, msg.ChatID, msg.Text, true)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleChannelSimulate(w http.ResponseWriter, r *http.Request) {
	plat := strings.ToLower(r.PathValue("platform"))
	if plat != "feishu" && plat != "dingtalk" && plat != "wecom" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform must be feishu, dingtalk, or wecom"})
		return
	}
	var body struct {
		ExternalUserID   string `json:"external_user_id"`
		UserID           string `json:"user_id"`
		ChatID           string `json:"chat_id"`
		Text             string `json:"text"`
		RunRealAgent     *bool  `json:"run_real_agent"`
		TestApprovalCard bool   `json:"test_approval_card"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}

	extUID := strings.TrimSpace(body.ExternalUserID)
	// If caller picked a user_id from UI dropdown without typing external_user_id, look up their platform binding!
	if extUID == "" && strings.TrimSpace(body.UserID) != "" && s.store != nil {
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT external_user_id FROM user_im_bindings WHERE user_id=$1 AND platform=$2 LIMIT 1
		`, strings.TrimSpace(body.UserID), plat).Scan(&extUID)
		if extUID == "" {
			extUID = "unbound_" + strings.TrimSpace(body.UserID)
		}
	}

	// Optional: generate a live interactive HITL Approval Card demo for this platform
	if body.TestApprovalCard {
		resolved := s.resolveIMUserBinding(r.Context(), plat, extUID)
		reqName := extUID
		if resolved.Found {
			reqName = fmt.Sprintf("%s (%s)", resolved.DisplayName, resolved.DepartmentName)
		}
		apprID := "appr-im-" + uuid.NewString()[:8]
		if s.store != nil {
			_, _ = s.store.Pool.Exec(r.Context(), `
				INSERT INTO approval_requests (id, session_id, user_id, connector_id, tool_name, tool_args, status)
				VALUES ($1, $2, $3, 'conn-erp-demo', 'update_price', $4, 'pending')
				ON CONFLICT (id) DO NOTHING
			`, apprID, "sess-im-appr-"+uuid.NewString()[:6], firstNonEmptyLocal(resolved.UserID, "user-admin"),
				fmt.Sprintf(`{"sku":"SKU-2026-PRO","discount":0.88,"reason":%q}`, firstNonEmptyLocal(body.Text, "大客户 Q4 阶梯改价申请")))
		}
		card := core.ApprovalCard{
			ApprovalID:  apprID,
			Title:       "ERP 订单改价写入审批",
			ActionName:  "enterprise_erp_mcp.update_price",
			RequesterID: reqName,
			Description: firstNonEmptyLocal(body.Text, "申请将大客户 SKU-2026-PRO 折扣由 9.5 折调整为 8.8 折（高危写入 MCP 已自动拦截，待主管在 IM 卡片审批）"),
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":                    true,
			"platform":              plat,
			"resolved_user":         resolved,
			"approval_id":           apprID,
			"approval_card":         card,
			"approval_card_payload": drivers.BuildPlatformApprovalCard(plat, card),
			"reply_text":            "高危 MCP 工具 `update_price` 已被安全策略拦截，请主管在下方原生 IM 卡片点击「批准执行」或「拒绝拦截」。",
		})
		return
	}

	if strings.TrimSpace(body.Text) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "text is required"})
		return
	}
	runReal := true
	if body.RunRealAgent != nil {
		runReal = *body.RunRealAgent
	}
	res := s.executeIMBridgeMessage(r.Context(), r, plat, extUID, firstNonEmptyLocal(body.ChatID, "im_sim_chat"), body.Text, runReal)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleChannelCardCallback(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可执行 IM 审批卡片回调"})
		return
	}
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	if !isValidIMPlatform(plat) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform must be feishu, dingtalk, or wecom"})
		return
	}
	var body struct {
		ApprovalID string `json:"approval_id"`
		Approved   bool   `json:"approved"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	if body.ApprovalID == "" {
		body.ApprovalID = strings.TrimSpace(r.URL.Query().Get("approval_id"))
		body.Approved = r.URL.Query().Get("approved") == "true"
	}
	if body.ApprovalID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "approval_id is required"})
		return
	}
	// Always bind reviewer identity strictly to authenticated JWT principal (prevent spoofing)
	reviewer := firstNonEmptyLocal(p.DisplayName, p.UserID)
	res := s.resolveIMCardApproval(r.Context(), r, plat, body.ApprovalID, body.Approved, reviewer)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) resolveIMCardApproval(ctx context.Context, r *http.Request, plat, approvalID string, approved bool, reviewer string) map[string]any {
	s.imManager.RecordCardCallback(plat)
	status := "rejected"
	msg := fmt.Sprintf("已在 %s 卡片中拒绝审批单 `%s`，高危操作已拦截并写入审计日志。", platDisplayName(plat), approvalID)
	if approved {
		status = "approved"
		msg = fmt.Sprintf("已在 %s 卡片中批准审批单 `%s`，审批人：%s，操作已放行并写入审计日志。", platDisplayName(plat), approvalID, reviewer)
	}
	var out string
	if eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine); ok {
		if res, err := eino.ResolveApprovalWithOptions(ctx, approvalID, drivers.ApprovalDecisionOptions{
			Approved:   approved,
			ReviewerID: reviewer,
		}); err == nil {
			if sOut, ok := res["output"].(string); ok && sOut != "" {
				out = sOut
			}
			if already, _ := res["already_handled"].(bool); already {
				msg = fmt.Sprintf("审批单 `%s` 此前已处理完毕（幂等拦截，未重复执行）。", approvalID)
			} else if approved && out != "" {
				preview := out
				if r := []rune(preview); len(r) > 240 {
					preview = string(r[:240]) + "..."
				}
				msg += "\n\n**执行结果摘要**：\n```\n" + preview + "\n```"
			}
		} else if s.store != nil {
			_, _ = s.store.Pool.Exec(ctx, `UPDATE approval_requests SET status=$2, reviewer_id=$3, resolved_at=NOW() WHERE id=$1 AND status='pending'`, approvalID, status, reviewer)
		}
	}
	go gov.BroadcastIMNotification(context.Background(), s.store, s.vault, gov.IMOutboundMessage{
		Title:        fmt.Sprintf("HITL 审批已处理 (%s) · %s", status, approvalID),
		Status:       map[bool]string{true: "success", false: "failed"}[approved],
		Source:       "approval",
		MarkdownBody: msg,
		MetaLines:    []string{"审批人: " + reviewer, "渠道: " + platDisplayName(plat)},
	})
	s.audit(ctx, r, "im_card_approval_"+status, "approval", approvalID, map[string]any{
		"platform": plat, "approved": approved, "reviewer": reviewer,
	})
	return map[string]any{
		"ok":                  true,
		"platform":            plat,
		"approval_id":         approvalID,
		"status":              status,
		"reviewer":            reviewer,
		"message":             msg,
		"output":              out,
		"native_card_payload": drivers.BuildPlatformReplyCard(plat, "HITL 审批已处理 ("+status+")", msg, nil, nil, "安全审批"),
	}
}

func (s *Server) handleChannelTestConnection(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可执行 IM 通道连通真测"})
		return
	}
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	var body struct {
		AppID     string `json:"app_id"`
		AppSecret string `json:"app_secret"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	appID := strings.TrimSpace(body.AppID)
	appSecret := strings.TrimSpace(body.AppSecret)

	// Fall back to saved encrypted channel_configs if unsaved fields were omitted
	if s.store != nil && (appID == "" || appSecret == "") {
		var dbAppID, encSecret string
		if s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(app_id,''), COALESCE(encrypted_secret,'') FROM channel_configs WHERE platform=$1
		`, plat).Scan(&dbAppID, &encSecret) == nil {
			if appID == "" {
				appID = strings.TrimSpace(dbAppID)
			}
			if appSecret == "" && encSecret != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encSecret); err == nil {
					appSecret = strings.TrimSpace(dec)
				}
			}
		}
	}

	res := s.imManager.TestPlatformCredentials(r.Context(), plat, appID, appSecret)
	s.audit(r.Context(), r, "test_im_connection", "channel", plat, map[string]any{
		"configured": res.Configured, "ok": res.OK, "latency_ms": res.LatencyMs, "error_code": res.ErrorCode,
	})
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleLongConnStatus(w http.ResponseWriter, r *http.Request) {
	if s.longConn == nil {
		writeJSON(w, http.StatusOK, map[string]any{"items": []any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": s.longConn.SnapshotAll()})
}

func (s *Server) handleLongConnStart(w http.ResponseWriter, r *http.Request) {
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	if !drivers.SupportsLongConn(plat) {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": "仅飞书（WebSocket）与钉钉（Stream）支持免公网 IP 长连接；企业微信请配置自建应用回调或轻量中继",
		})
		return
	}
	var body struct {
		AppID     string `json:"app_id"`
		AppSecret string `json:"app_secret"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	appID := strings.TrimSpace(body.AppID)
	appSecret := strings.TrimSpace(body.AppSecret)
	if s.store != nil && (appID == "" || appSecret == "") {
		var dbAppID, encSecret string
		if s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(app_id,''), COALESCE(encrypted_secret,'') FROM channel_configs WHERE platform=$1
		`, plat).Scan(&dbAppID, &encSecret) == nil {
			if appID == "" {
				appID = strings.TrimSpace(dbAppID)
			}
			if appSecret == "" && encSecret != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encSecret); err == nil {
					appSecret = strings.TrimSpace(dec)
				}
			}
		}
	}
	if s.longConn == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "long-connection manager unavailable"})
		return
	}
	snap, err := s.longConn.Start(plat, appID, appSecret)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "status": snap})
		return
	}
	s.audit(r.Context(), r, "start_im_longconn", "channel", plat, map[string]any{"protocol": snap.Protocol})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": snap})
}

func (s *Server) handleLongConnStop(w http.ResponseWriter, r *http.Request) {
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	if !drivers.SupportsLongConn(plat) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不支持该平台的长连接控制"})
		return
	}
	if s.longConn == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	snap := s.longConn.Stop(plat)
	s.audit(r.Context(), r, "stop_im_longconn", "channel", plat, map[string]any{"protocol": snap.Protocol})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": snap})
}

func (s *Server) handleChannelSendTest(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可执行 IM 主动推送测试"})
		return
	}
	plat := strings.ToLower(strings.TrimSpace(r.PathValue("platform")))
	var body struct {
		OutboundWebhookURL string `json:"outbound_webhook_url"`
		OutboundSignSecret string `json:"outbound_sign_secret"`
		Title              string `json:"title"`
		Message            string `json:"message"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	webhookURL := strings.TrimSpace(body.OutboundWebhookURL)
	signSecret := strings.TrimSpace(body.OutboundSignSecret)

	// Fallback to encrypted channel_configs if unsaved fields were left empty
	if s.store != nil && (webhookURL == "" || signSecret == "") {
		var encURL, encSign string
		if s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
			FROM channel_configs WHERE platform=$1
		`, plat).Scan(&encURL, &encSign) == nil {
			if webhookURL == "" && encURL != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encURL); err == nil {
					webhookURL = strings.TrimSpace(dec)
				}
			}
			if signSecret == "" && encSign != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encSign); err == nil {
					signSecret = strings.TrimSpace(dec)
				}
			}
		}
	}

	if webhookURL != "" {
		if err := security.ValidateServiceEndpointURL(webhookURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "IM 主动推送 Webhook 地址不安全：" + err.Error()})
			return
		}
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = fmt.Sprintf("CorpDock 企坞 · %s 主动推送连通验证", platDisplayName(plat))
	}
	msgBody := strings.TrimSpace(body.Message)
	if msgBody == "" {
		msgBody = fmt.Sprintf("**三端融合主动推送已就绪**！\n\n- 触发管理员：%s（%s）\n- 推送平台：%s 自定义群机器人\n- 典型用途：定时自动化日报、高危工具 HITL 审批卡片、部门知识库告警", p.DisplayName, p.DepartmentName, platDisplayName(plat))
	}

	res := gov.DeliverIMWebhook(r.Context(), plat, webhookURL, signSecret, gov.IMOutboundMessage{
		Title:        title,
		MarkdownBody: msgBody,
		Status:       "success",
		Source:       "test",
		MetaLines:    []string{"CorpDock Enterprise 三端融合", "SSRF + HMAC-SHA256 防护已启用"},
	}, false)
	s.imManager.RecordOutbound(plat, res.OK)
	s.audit(r.Context(), r, "test_im_outbound", "channel", plat, map[string]any{
		"ok": res.OK, "status": res.Status, "latency_ms": res.LatencyMs, "error_code": res.ErrorCode,
		"masked_url": gov.MaskWebhookURL(webhookURL),
	})
	writeJSON(w, http.StatusOK, res)
}

func platDisplayName(plat string) string {
	switch strings.ToLower(plat) {
	case "feishu":
		return "飞书"
	case "dingtalk":
		return "钉钉"
	case "wecom":
		return "企业微信"
	default:
		return plat
	}
}

func firstNonEmptyLocal(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
