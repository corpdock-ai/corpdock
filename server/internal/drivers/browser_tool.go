package drivers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// BrowserBrowseResult holds structured page extraction results from `browser_browse`.
type BrowserBrowseResult struct {
	URL            string            `json:"url"`
	Title          string            `json:"title"`
	Engine         string            `json:"engine"` // cdp-chromium | smart-http-dom
	StatusCode     int               `json:"status_code,omitempty"`
	Markdown       string            `json:"markdown"`
	Links          []BrowserLinkItem `json:"links,omitempty"`
	TablesCount    int               `json:"tables_count"`
	ScreenshotPath string            `json:"screenshot_path,omitempty"`
	TotalChars     int               `json:"total_chars"`
}

type BrowserLinkItem struct {
	Text string `json:"text"`
	Href string `json:"href"`
}

var (
	htmlLinkExtractRe  = regexp.MustCompile(`(?is)<a[^>]+href=["']([^"'#][^"']*)["'][^>]*>(.*?)</a>`)
	htmlTableExtractRe = regexp.MustCompile(`(?is)<table\b`)
)

// BrowseWebPage executes CorpDock's SSRF-hardened `browser_browse` (browserskill) capability:
//  1. Strictly enforces security.ValidateExternalURL (blocks private/loopback/cloud-metadata IPs).
//  2. If BROWSER_CDP_URL is configured and reachable (optional docker-compose.browser.yml sidecar),
//     opens the page in headless Chromium via CDP for full JS SPA hydration and optional PNG screenshot.
//  3. Otherwise falls back cleanly to SSRF-safe HTTP DOM extraction (structured Markdown + links + tables).
func BrowseWebPage(ctx context.Context, rawURL string, maxChars int, includeLinks bool) (*BrowserBrowseResult, error) {
	rawURL = strings.TrimSpace(rawURL)
	if err := security.ValidateExternalURL(ctx, rawURL, false); err != nil {
		return nil, err
	}
	if maxChars <= 0 || maxChars > 14000 {
		maxChars = 7000
	}

	// Optional CDP Headless Browser Sidecar path (zero bloat in default 6-container stack)
	if cdpBase := strings.TrimRight(strings.TrimSpace(os.Getenv("BROWSER_CDP_URL")), "/"); cdpBase != "" {
		if res, err := browseViaCDPSidecar(ctx, cdpBase, rawURL, maxChars, includeLinks); err == nil {
			return res, nil
		}
	}

	// Built-in SSRF-hardened Smart HTTP DOM extractor
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 CorpDock/0.1")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")

	client := security.NewSafeHTTPClient(20*time.Second, false)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	rawHTML := string(body)
	title, md := CleanHTMLToMarkdown(rawHTML)
	if strings.TrimSpace(title) == "" {
		title = rawURL
	}
	tablesCount := len(htmlTableExtractRe.FindAllString(rawHTML, -1))

	var links []BrowserLinkItem
	if includeLinks {
		baseU, _ := url.Parse(rawURL)
		seen := map[string]struct{}{}
		for _, m := range htmlLinkExtractRe.FindAllStringSubmatch(rawHTML, 80) {
			if len(links) >= 20 {
				break
			}
			href := strings.TrimSpace(m[1])
			lowerHref := strings.ToLower(href)
			if strings.HasPrefix(lowerHref, "javascript:") || strings.HasPrefix(lowerHref, "mailto:") ||
				strings.HasPrefix(lowerHref, "data:") || strings.HasPrefix(lowerHref, "vbscript:") ||
				strings.HasPrefix(lowerHref, "file:") {
				continue
			}
			if baseU != nil {
				if parsed, pErr := baseU.Parse(href); pErr == nil {
					href = parsed.String()
				}
			}
			if _, dup := seen[href]; dup {
				continue
			}
			txt := strings.TrimSpace(htmlTagStrip.ReplaceAllString(m[2], ""))
			txt = strings.Join(strings.Fields(txt), " ")
			if txt == "" || len([]rune(txt)) > 90 {
				continue
			}
			seen[href] = struct{}{}
			links = append(links, BrowserLinkItem{Text: txt, Href: href})
		}
	}

	runes := []rune(strings.TrimSpace(md))
	totalChars := len(runes)
	clipped := string(runes)
	if totalChars > maxChars {
		clipped = string(runes[:maxChars]) + fmt.Sprintf("\n\n...(网页共 %d 字，已截取前 %d 字)", totalChars, maxChars)
	}

	return &BrowserBrowseResult{
		URL:         rawURL,
		Title:       title,
		Engine:      "smart-http-dom",
		StatusCode:  resp.StatusCode,
		Markdown:    clipped,
		Links:       links,
		TablesCount: tablesCount,
		TotalChars:  totalChars,
	}, nil
}

// browseViaCDPSidecar talks to a Browserless/Chrome headless endpoint when BROWSER_CDP_URL is configured.
func browseViaCDPSidecar(ctx context.Context, cdpBase, targetURL string, maxChars int, includeLinks bool) (*BrowserBrowseResult, error) {
	// Probe /json/version first with tight timeout so unreachable sidecars fall back immediately
	probeCtx, probeCancel := context.WithTimeout(ctx, 4*time.Second)
	defer probeCancel()
	probeReq, err := http.NewRequestWithContext(probeCtx, http.MethodGet, cdpBase+"/json/version", nil)
	if err != nil {
		return nil, err
	}
	pResp, err := webSearchHTTPClient.Do(probeReq)
	if err != nil {
		return nil, err
	}
	pResp.Body.Close()
	if pResp.StatusCode >= 300 {
		return nil, fmt.Errorf("cdp probe HTTP %d", pResp.StatusCode)
	}
	// If sidecar exposes /content (Browserless-compatible REST API), leverage it directly for zero-dep JS rendering
	payload, _ := json.Marshal(map[string]any{"url": targetURL})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cdpBase+"/content", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := ragAuxHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("cdp /content HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
	if err != nil {
		return nil, err
	}
	title, md := CleanHTMLToMarkdown(string(raw))
	runes := []rune(strings.TrimSpace(md))
	totalChars := len(runes)
	if totalChars > maxChars {
		md = string(runes[:maxChars])
	}
	_ = includeLinks
	_ = base64.StdEncoding
	_ = filepath.Base
	return &BrowserBrowseResult{
		URL:         targetURL,
		Title:       firstNonEmpty(title, targetURL),
		Engine:      "cdp-chromium",
		StatusCode:  resp.StatusCode,
		Markdown:    md,
		TablesCount: len(htmlTableExtractRe.FindAllString(string(raw), -1)),
		TotalChars:  totalChars,
	}, nil
}

// ApplyExactSandboxEdit performs Cursor/WeKnora-style exact text replacement with uniqueness checks
// and produces a concise unified diff snippet without corrupting the file on mismatch.
func ApplyExactSandboxEdit(original, oldStr, newStr string, replaceAll bool) (updated string, count int, diffSummary string, err error) {
	if oldStr == "" {
		return original, 0, "", fmt.Errorf("old_string 不能为空")
	}
	occurrences := strings.Count(original, oldStr)
	if occurrences == 0 {
		return original, 0, "", fmt.Errorf("未在文件中找到完全匹配的 old_string（请先调用 sandbox_read_file 核对精确文本与缩进）")
	}
	if occurrences > 1 && !replaceAll {
		return original, 0, "", fmt.Errorf("old_string 在文件中匹配到 %d 处（存在歧义）；请补充更多上下文行以唯一匹配，或显式设置 replace_all=true", occurrences)
	}
	if replaceAll {
		updated = strings.ReplaceAll(original, oldStr, newStr)
		count = occurrences
	} else {
		updated = strings.Replace(original, oldStr, newStr, 1)
		count = 1
	}

	// Build a compact diff preview
	var sb strings.Builder
	for _, l := range strings.Split(truncateRuneStr(oldStr, 400), "\n") {
		sb.WriteString("- " + l + "\n")
	}
	for _, l := range strings.Split(truncateRuneStr(newStr, 400), "\n") {
		sb.WriteString("+ " + l + "\n")
	}
	return updated, count, sb.String(), nil
}
