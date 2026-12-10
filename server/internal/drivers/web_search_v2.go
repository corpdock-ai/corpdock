package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// WebSearchSettings configures CorpDock's pluggable enterprise Web Search providers
// (DuckDuckGo zero-key default, SearXNG self-hosted, Tavily, Bocha 博查中文, Brave).
type WebSearchSettings struct {
	Enabled             bool   `json:"enabled"`
	Provider            string `json:"provider"` // duckduckgo | searxng | tavily | bocha | brave
	MaxResults          int    `json:"max_results"`
	SearXNGURL          string `json:"searxng_url"`
	TavilyAPIKeyEnc     string `json:"tavily_api_key_encrypted,omitempty"`
	BochaAPIKeyEnc      string `json:"bocha_api_key_encrypted,omitempty"`
	BraveAPIKeyEnc      string `json:"brave_api_key_encrypted,omitempty"`
	BlockedDomains      string `json:"blocked_domains,omitempty"`
}

type WebSearchResultItem struct {
	Title       string `json:"title"`
	URL         string `json:"url"`
	Snippet     string `json:"snippet"`
	Domain      string `json:"domain,omitempty"`
	PublishedAt string `json:"published_at,omitempty"`
}

// WebSearchEngine implements pluggable public web search with SSRF protection.
type WebSearchEngine struct {
	Store *db.Store
	Vault *crypto.Vault
}

func NewWebSearchEngine(store *db.Store, vault *crypto.Vault) *WebSearchEngine {
	return &WebSearchEngine{Store: store, Vault: vault}
}

func (w *WebSearchEngine) LoadSettings(ctx context.Context) WebSearchSettings {
	envSearXNG := strings.TrimSpace(os.Getenv("SEARXNG_URL"))
	def := WebSearchSettings{
		Enabled:    true,
		Provider:   "duckduckgo",
		MaxResults: 5,
		SearXNGURL: "http://searxng:8080",
	}
	if envSearXNG != "" {
		def.SearXNGURL = envSearXNG
		def.Provider = "searxng"
	}
	if w == nil || w.Store == nil {
		return def
	}
	var raw json.RawMessage
	if err := w.Store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='web_search_settings'`).Scan(&raw); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &def)
	}
	if def.Provider == "" {
		if envSearXNG != "" {
			def.Provider = "searxng"
		} else {
			def.Provider = "duckduckgo"
		}
	}
	if strings.TrimSpace(def.SearXNGURL) == "" && envSearXNG != "" {
		def.SearXNGURL = envSearXNG
	}
	if def.MaxResults <= 0 || def.MaxResults > 15 {
		def.MaxResults = 5
	}
	return def
}

// Search dispatches a web search to the active pluggable provider (Tavily / Bocha / Brave / SearXNG / DuckDuckGo).
func (w *WebSearchEngine) Search(ctx context.Context, query string, maxResults int, providerOverride string) ([]WebSearchResultItem, string, error) {
	cfg := w.LoadSettings(ctx)
	if !cfg.Enabled && providerOverride == "" {
		return nil, "disabled", fmt.Errorf("企业管理员已在安全/网络搜索设置中关闭联网搜索")
	}
	prov := strings.ToLower(strings.TrimSpace(providerOverride))
	if prov == "" {
		prov = strings.ToLower(strings.TrimSpace(cfg.Provider))
	}
	if maxResults <= 0 || maxResults > 10 {
		maxResults = cfg.MaxResults
	}

	decrypt := func(enc string) string {
		if w == nil || w.Vault == nil || enc == "" {
			return ""
		}
		d, _ := w.Vault.Decrypt(enc)
		return strings.TrimSpace(d)
	}

	var items []WebSearchResultItem
	var err error
	switch prov {
	case "tavily":
		key := decrypt(cfg.TavilyAPIKeyEnc)
		if key == "" {
			return nil, prov, fmt.Errorf("未配置 Tavily API Key")
		}
		items, err = searchTavily(ctx, "https://api.tavily.com/search", key, query, maxResults)
	case "bocha":
		key := decrypt(cfg.BochaAPIKeyEnc)
		if key == "" {
			return nil, prov, fmt.Errorf("未配置博查 Bocha API Key")
		}
		items, err = searchBocha(ctx, "https://api.bochaai.com/v1/web-search", key, query, maxResults)
	case "brave":
		key := decrypt(cfg.BraveAPIKeyEnc)
		if key == "" {
			return nil, prov, fmt.Errorf("未配置 Brave Search API Key")
		}
		items, err = searchBrave(ctx, "https://api.search.brave.com/res/v1/web/search", key, query, maxResults)
	case "searxng":
		if strings.TrimSpace(cfg.SearXNGURL) == "" {
			return nil, prov, fmt.Errorf("未配置 SearXNG 服务地址")
		}
		items, err = searchSearXNG(ctx, cfg.SearXNGURL, query, maxResults)
	default:
		prov = "duckduckgo"
		items, err = searchDuckDuckGoHTML(ctx, query, maxResults)
	}
	if err != nil {
		return nil, prov, err
	}
	// Filter blocked domains if configured
	if strings.TrimSpace(cfg.BlockedDomains) != "" {
		var blocked []string
		for _, d := range strings.Split(cfg.BlockedDomains, ",") {
			if dd := strings.ToLower(strings.TrimSpace(d)); dd != "" {
				blocked = append(blocked, dd)
			}
		}
		if len(blocked) > 0 {
			filtered := items[:0]
			for _, it := range items {
				skip := false
				low := strings.ToLower(it.URL)
				for _, b := range blocked {
					if strings.Contains(low, b) {
						skip = true
						break
					}
				}
				if !skip {
					filtered = append(filtered, it)
				}
			}
			items = filtered
		}
	}
	for i := range items {
		if items[i].Domain == "" {
			if u, e := url.Parse(items[i].URL); e == nil {
				items[i].Domain = u.Hostname()
			}
		}
	}
	return items, prov, nil
}

func searchTavily(ctx context.Context, endpoint, apiKey, query string, maxResults int) ([]WebSearchResultItem, error) {
	body, _ := json.Marshal(map[string]any{
		"api_key":     apiKey,
		"query":       query,
		"max_results": maxResults,
		"search_depth": "basic",
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 18 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Tavily HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var parsed struct {
		Results []struct {
			Title   string `json:"title"`
			URL     string `json:"url"`
			Content string `json:"content"`
		} `json:"results"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	out := make([]WebSearchResultItem, 0, len(parsed.Results))
	for _, r := range parsed.Results {
		out = append(out, WebSearchResultItem{Title: r.Title, URL: r.URL, Snippet: truncateRuneStr(r.Content, 320)})
	}
	return out, nil
}

func searchBocha(ctx context.Context, endpoint, apiKey, query string, maxResults int) ([]WebSearchResultItem, error) {
	body, _ := json.Marshal(map[string]any{
		"query":   query,
		"summary": true,
		"count":   maxResults,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := (&http.Client{Timeout: 18 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Bocha HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var parsed struct {
		Data struct {
			WebPages struct {
				Value []struct {
					Name          string `json:"name"`
					URL           string `json:"url"`
					Snippet       string `json:"snippet"`
					Summary       string `json:"summary"`
					DatePublished string `json:"datePublished"`
				} `json:"value"`
			} `json:"webPages"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	out := make([]WebSearchResultItem, 0, len(parsed.Data.WebPages.Value))
	for _, r := range parsed.Data.WebPages.Value {
		out = append(out, WebSearchResultItem{
			Title:       r.Name,
			URL:         r.URL,
			Snippet:     truncateRuneStr(firstNonEmpty(r.Summary, r.Snippet), 320),
			PublishedAt: r.DatePublished,
		})
	}
	return out, nil
}

func searchBrave(ctx context.Context, endpoint, apiKey, query string, maxResults int) ([]WebSearchResultItem, error) {
	u := fmt.Sprintf("%s?q=%s&count=%d", endpoint, url.QueryEscape(query), maxResults)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-Subscription-Token", apiKey)
	req.Header.Set("Accept", "application/json")
	resp, err := (&http.Client{Timeout: 18 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Brave HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Web struct {
			Results []struct {
				Title       string `json:"title"`
				URL         string `json:"url"`
				Description string `json:"description"`
				Age         string `json:"age"`
			} `json:"results"`
		} `json:"web"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	out := make([]WebSearchResultItem, 0, len(parsed.Web.Results))
	for _, r := range parsed.Web.Results {
		out = append(out, WebSearchResultItem{Title: r.Title, URL: r.URL, Snippet: truncateRuneStr(r.Description, 320), PublishedAt: r.Age})
	}
	return out, nil
}

func searchSearXNG(ctx context.Context, baseURL, query string, maxResults int) ([]WebSearchResultItem, error) {
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return nil, err
	}
	doReq := func(lang string) ([]WebSearchResultItem, error) {
		u := fmt.Sprintf("%s/search?q=%s&format=json", strings.TrimRight(baseURL, "/"), url.QueryEscape(query))
		if lang != "" {
			u += "&language=" + url.QueryEscape(lang)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; CorpDock-Agent/2.1)")
		req.Header.Set("X-Forwarded-For", "127.0.0.1")
		req.Header.Set("X-Real-IP", "127.0.0.1")
		resp, err := (&http.Client{Timeout: 18 * time.Second}).Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		if resp.StatusCode >= 300 {
			return nil, fmt.Errorf("SearXNG HTTP %d: %s", resp.StatusCode, truncateRuneStr(strings.TrimSpace(string(raw)), 180))
		}
		var parsed struct {
			Results []struct {
				Title         string `json:"title"`
				URL           string `json:"url"`
				Content       string `json:"content"`
				PublishedDate string `json:"publishedDate"`
			} `json:"results"`
		}
		if err := json.Unmarshal(raw, &parsed); err != nil {
			return nil, err
		}
		out := make([]WebSearchResultItem, 0, min(maxResults, len(parsed.Results)))
		for i, r := range parsed.Results {
			if i >= maxResults {
				break
			}
			out = append(out, WebSearchResultItem{
				Title:       r.Title,
				URL:         r.URL,
				Snippet:     truncateRuneStr(r.Content, 320),
				PublishedAt: r.PublishedDate,
			})
		}
		return out, nil
	}
	items, err := doReq("zh-CN")
	if err == nil && len(items) == 0 {
		// Retry without language restriction for English/technical queries
		items, err = doReq("")
	}
	return items, err
}

var (
	ddgLinkRe    = regexp.MustCompile(`(?is)<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>`)
	ddgSnippetRe = regexp.MustCompile(`(?is)<(?:a|div)[^>]+class="result__snippet"[^>]*>(.*?)</(?:a|div)>`)
	htmlTagStrip = regexp.MustCompile(`<[^>]+>`)
)

func searchDuckDuckGoHTML(ctx context.Context, query string, maxResults int) ([]WebSearchResultItem, error) {
	u := "https://html.duckduckgo.com/html/?q=" + url.QueryEscape(query)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; CorpDock-Agent/2.0)")
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("DuckDuckGo HTTP %d", resp.StatusCode)
	}
	page := string(raw)
	links := ddgLinkRe.FindAllStringSubmatch(page, maxResults*2)
	snippets := ddgSnippetRe.FindAllStringSubmatch(page, maxResults*2)

	out := make([]WebSearchResultItem, 0, maxResults)
	for i, m := range links {
		if len(out) >= maxResults {
			break
		}
		rawURL := html.UnescapeString(m[1])
		if parsed, err := url.Parse(rawURL); err == nil {
			if uddg := parsed.Query().Get("uddg"); uddg != "" {
				rawURL = uddg
			}
		}
		title := strings.TrimSpace(html.UnescapeString(htmlTagStrip.ReplaceAllString(m[2], "")))
		snip := ""
		if i < len(snippets) {
			snip = strings.TrimSpace(html.UnescapeString(htmlTagStrip.ReplaceAllString(snippets[i][1], "")))
		}
		if title != "" && strings.HasPrefix(rawURL, "http") {
			out = append(out, WebSearchResultItem{Title: title, URL: rawURL, Snippet: truncateRuneStr(snip, 300)})
		}
	}
	return out, nil
}

// FetchWebPageMarkdown safely fetches a public HTTP(S) page (strict SSRF protection),
// converts HTML to clean Markdown, and supports offset pagination.
func FetchWebPageMarkdown(ctx context.Context, rawURL string, offset, maxChars int) (title string, markdown string, totalChars int, statusCode int, err error) {
	if err := security.ValidateExternalURL(ctx, rawURL, false); err != nil {
		return "", "", 0, 0, err
	}
	if maxChars <= 0 || maxChars > 16000 {
		maxChars = 8000
	}
	if offset < 0 {
		offset = 0
	}
	hReq, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", "", 0, 0, err
	}
	hReq.Header.Set("User-Agent", "Mozilla/5.0 (compatible; CorpDock-Agent/2.0)")
	hReq.Header.Set("Accept", "text/html,application/json,text/plain,*/*")

	safeClient := security.NewSafeHTTPClient(18*time.Second, false)
	resp, err := safeClient.Do(hReq)
	if err != nil {
		return "", "", 0, 0, err
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	content := string(bodyBytes)
	if strings.Contains(ct, "html") || strings.Contains(strings.ToLower(content[:min(512, len(content))]), "<html") {
		title, content = CleanHTMLToMarkdown(content)
	}
	runes := []rune(strings.TrimSpace(content))
	totalChars = len(runes)
	if offset >= totalChars {
		return title, "", totalChars, resp.StatusCode, nil
	}
	end := min(totalChars, offset+maxChars)
	return title, string(runes[offset:end]), totalChars, resp.StatusCode, nil
}
