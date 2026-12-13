package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
)

var allowedBroadcastPlatforms = map[string]string{
	"feishu":   "飞书群机器人",
	"dingtalk": "钉钉群机器人",
	"wecom":    "企业微信群机器人",
}

func (s *Server) handleBroadcastIMAnnouncement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可执行三端办公群全员公告广播"})
		return
	}
	var body struct {
		Title        string   `json:"title"`
		MarkdownBody string   `json:"markdown_body"`
		Platforms    []string `json:"platforms"`
		Level        string   `json:"level"` // info | success | warning
		DryRun       bool     `json:"dry_run"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的公告广播请求参数"})
		return
	}
	title := strings.TrimSpace(body.Title)
	md := strings.TrimSpace(body.MarkdownBody)
	if len([]rune(title)) < 2 || len([]rune(title)) > 80 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "公告标题长度需在 2～80 字之间"})
		return
	}
	if len([]rune(md)) < 2 || len([]rune(md)) > 2000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "公告正文长度需在 2～2000 字之间"})
		return
	}

	rawPlats := body.Platforms
	if len(rawPlats) == 0 {
		rawPlats = []string{"feishu", "dingtalk", "wecom"}
	}
	plats := make([]string, 0, 3)
	seen := map[string]bool{}
	for _, rp := range rawPlats {
		np := strings.ToLower(strings.TrimSpace(rp))
		if _, ok := allowedBroadcastPlatforms[np]; !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不支持的推送渠道：" + rp})
			return
		}
		if !seen[np] {
			seen[np] = true
			plats = append(plats, np)
		}
	}

	level := strings.ToLower(strings.TrimSpace(body.Level))
	if level != "success" && level != "warning" && level != "info" {
		level = "info"
	}

	// Query which platforms have outbound webhooks configured
	configured := map[string]bool{}
	if s.store != nil && s.store.Pool != nil {
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT platform FROM channel_configs WHERE COALESCE(outbound_webhook_enc,'') <> ''
		`); err == nil {
			for rows.Next() {
				var pl string
				if rows.Scan(&pl) == nil {
					configured[strings.ToLower(strings.TrimSpace(pl))] = true
				}
			}
			rows.Close()
		}
	}

	if body.DryRun {
		preview := make([]map[string]any, 0, len(plats))
		readyCount := 0
		for _, pl := range plats {
			isReady := configured[pl]
			if isReady {
				readyCount++
			}
			preview = append(preview, map[string]any{
				"platform": pl,
				"label":    allowedBroadcastPlatforms[pl],
				"ready":    isReady,
				"status":   map[bool]string{true: "ready", false: "not_configured"}[isReady],
			})
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"dry_run":       true,
			"title":         title,
			"markdown_body": md,
			"level":         level,
			"ready_count":   readyCount,
			"total_count":   len(plats),
			"platforms":     preview,
		})
		return
	}

	msg := gov.IMOutboundMessage{
		Title:        title,
		MarkdownBody: md,
		Status:       level,
		Source:       "broadcast",
		MetaLines:    []string{"发送人：" + p.DisplayName, "企坞 CorpDock 企业公告广播"},
	}

	results := make([]gov.IMOutboundResult, len(plats))
	var wg sync.WaitGroup
	for i, pl := range plats {
		wg.Add(1)
		go func(idx int, platform string) {
			defer wg.Done()
			if !configured[platform] {
				results[idx] = gov.IMOutboundResult{
					Platform: platform,
					OK:       false,
					Status:   "skipped",
					Message:  allowedBroadcastPlatforms[platform] + "未配置出站群机器人 Webhook",
				}
				return
			}
			res := gov.DeliverIMNotificationToPlatform(ctx, s.store, s.vault, platform, msg)
			if res == nil {
				results[idx] = gov.IMOutboundResult{
					Platform: platform,
					OK:       false,
					Status:   "skipped",
					Message:  "未找到有效的出站 Webhook 配置",
				}
				return
			}
			results[idx] = *res
		}(i, pl)
	}
	wg.Wait()

	sentCnt, skippedCnt, failedCnt := 0, 0, 0
	for _, r := range results {
		switch r.Status {
		case "success":
			sentCnt++
		case "skipped":
			skippedCnt++
		default:
			failedCnt++
		}
	}

	s.audit(ctx, r, "broadcast_im_announcement", "channels", strings.Join(plats, ","), map[string]any{
		"title":         title,
		"sent_count":    sentCnt,
		"skipped_count": skippedCnt,
		"failed_count":  failedCnt,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"dry_run":       false,
		"sent_count":    sentCnt,
		"skipped_count": skippedCnt,
		"failed_count":  failedCnt,
		"results":       results,
	})
}
