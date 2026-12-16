package drivers

import (
	"context"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	embeddingCacheMaxEntries = 512
	embeddingCacheTTL        = 15 * time.Minute
	queryEmbeddingAttemptTTL = 10 * time.Second
)

var embeddingHTTPClient = &http.Client{
	Timeout: 25 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       45 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 20 * time.Second,
	},
}

// rerankHTTPClient is shared across external cross-encoder rerank calls to reuse TLS/HTTP2
// sockets and bound worst-case fallback latency (healthy SiliconFlow rerank is ~400ms).
var rerankHTTPClient = &http.Client{
	Timeout: 10 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   4 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       45 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 8 * time.Second,
	},
}

// ragAuxHTTPClient is shared by auxiliary RAG LLM helpers (HyDE, LLM listwise rerank) to reuse
// TLS/HTTP2 sockets instead of leaking per-call http.Client transports under load.
var ragAuxHTTPClient = &http.Client{
	Timeout: 25 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       45 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 20 * time.Second,
	},
}

// webSearchHTTPClient is shared across web search & CDP browser calls to prevent per-request socket leaks.
var webSearchHTTPClient = &http.Client{
	Timeout: 18 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       45 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	},
}

// multimodalHTTPClient is shared across VLM/ASR/question-gen requests with longer generation timeouts.
var multimodalHTTPClient = &http.Client{
	Timeout: 180 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   8 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          24,
		MaxIdleConnsPerHost:   8,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   8 * time.Second,
		ResponseHeaderTimeout: 160 * time.Second,
	},
}

type embedCacheEntry struct {
	vec       []float32
	expiresAt time.Time
	lastUsed  time.Time
}

type embedInflightCall struct {
	done chan struct{}
	vec  []float32
	err  error
}

// queryEmbeddingCache provides a bounded TTL cache with singleflight deduplication for single-text query embeddings.
// Under concurrent burst traffic (e.g. 80 employees searching hot company policies), concurrent identical queries
// coalesce into a single upstream embedding API call, cutting p95 latency and eliminating rate-limit timeouts.
type queryEmbeddingCache struct {
	mu        sync.Mutex
	entries   map[string]embedCacheEntry
	inflight  map[string]*embedInflightCall
	maxSize   int
	ttl       time.Duration
	hits      atomic.Int64
	coalesced atomic.Int64
	misses    atomic.Int64
}

// QueryEmbeddingCacheStats reports lock-free telemetry for Prometheus /metrics observability.
type QueryEmbeddingCacheStats struct {
	Hits      int64
	Coalesced int64
	Misses    int64
	Entries   int
}

// SnapshotQueryEmbeddingCacheStats returns current hit/coalesce/miss/entry counts of the global query embedding cache.
func SnapshotQueryEmbeddingCacheStats() QueryEmbeddingCacheStats {
	defaultQueryEmbeddingCache.mu.Lock()
	n := len(defaultQueryEmbeddingCache.entries)
	defaultQueryEmbeddingCache.mu.Unlock()
	return QueryEmbeddingCacheStats{
		Hits:      defaultQueryEmbeddingCache.hits.Load(),
		Coalesced: defaultQueryEmbeddingCache.coalesced.Load(),
		Misses:    defaultQueryEmbeddingCache.misses.Load(),
		Entries:   n,
	}
}

func newQueryEmbeddingCache(maxSize int, ttl time.Duration) *queryEmbeddingCache {
	if maxSize <= 0 {
		maxSize = embeddingCacheMaxEntries
	}
	if ttl <= 0 {
		ttl = embeddingCacheTTL
	}
	return &queryEmbeddingCache{
		entries:  make(map[string]embedCacheEntry),
		inflight: make(map[string]*embedInflightCall),
		maxSize:  maxSize,
		ttl:      ttl,
	}
}

var defaultQueryEmbeddingCache = newQueryEmbeddingCache(embeddingCacheMaxEntries, embeddingCacheTTL)

func buildEmbedCacheKey(baseURL, model string, dims int, text string) string {
	return strings.TrimRight(strings.TrimSpace(baseURL), "/") + "|" + model + "|" + strconv.Itoa(dims) + "|" + text
}

func cloneFloat32Slice(src []float32) []float32 {
	if src == nil {
		return nil
	}
	dst := make([]float32, len(src))
	copy(dst, src)
	return dst
}

// GetOrCompute returns a cached embedding vector if fresh, coalesces concurrent identical misses via singleflight,
// or invokes compute(ctx) once and caches successful non-empty results.
func (c *queryEmbeddingCache) GetOrCompute(ctx context.Context, key string, compute func(context.Context) ([]float32, error)) ([]float32, error) {
	now := time.Now()
	c.mu.Lock()
	if ent, ok := c.entries[key]; ok {
		if now.Before(ent.expiresAt) {
			ent.lastUsed = now
			c.entries[key] = ent
			vec := cloneFloat32Slice(ent.vec)
			c.mu.Unlock()
			c.hits.Add(1)
			return vec, nil
		}
		delete(c.entries, key)
	}
	if call, waiting := c.inflight[key]; waiting {
		c.mu.Unlock()
		c.coalesced.Add(1)
		select {
		case <-call.done:
			if call.err != nil {
				return nil, call.err
			}
			return cloneFloat32Slice(call.vec), nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	call := &embedInflightCall{done: make(chan struct{})}
	c.inflight[key] = call
	c.mu.Unlock()
	c.misses.Add(1)

	// Use a detached timeout context bounded by 30s so a single canceled caller doesn't abort shared waiters.
	computeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	vec, err := compute(computeCtx)
	cancel()

	call.vec = vec
	call.err = err
	close(call.done)

	c.mu.Lock()
	delete(c.inflight, key)
	if err == nil && len(vec) > 0 {
		c.putLocked(key, vec, time.Now())
	}
	c.mu.Unlock()

	if err != nil {
		return nil, err
	}
	return cloneFloat32Slice(vec), nil
}

// Get returns a cached vector if present and unexpired.
func (c *queryEmbeddingCache) Get(key string) ([]float32, bool) {
	now := time.Now()
	c.mu.Lock()
	if ent, ok := c.entries[key]; ok {
		if now.Before(ent.expiresAt) {
			ent.lastUsed = now
			c.entries[key] = ent
			vec := cloneFloat32Slice(ent.vec)
			c.mu.Unlock()
			c.hits.Add(1)
			return vec, true
		}
		delete(c.entries, key)
	}
	c.mu.Unlock()
	return nil, false
}

// Put stores a non-empty vector in the bounded TTL cache.
func (c *queryEmbeddingCache) Put(key string, vec []float32) {
	if len(vec) == 0 {
		return
	}
	c.mu.Lock()
	c.putLocked(key, vec, time.Now())
	c.mu.Unlock()
}

func (c *queryEmbeddingCache) putLocked(key string, vec []float32, now time.Time) {
	if len(c.entries) >= c.maxSize {
		for k, ent := range c.entries {
			if !now.Before(ent.expiresAt) {
				delete(c.entries, k)
			}
		}
		for len(c.entries) >= c.maxSize {
			var oldestKey string
			var oldestUsed time.Time
			for k, ent := range c.entries {
				if oldestKey == "" || ent.lastUsed.Before(oldestUsed) {
					oldestKey = k
					oldestUsed = ent.lastUsed
				}
			}
			if oldestKey == "" {
				break
			}
			delete(c.entries, oldestKey)
		}
	}
	c.entries[key] = embedCacheEntry{
		vec:       cloneFloat32Slice(vec),
		expiresAt: now.Add(c.ttl),
		lastUsed:  now,
	}
}
