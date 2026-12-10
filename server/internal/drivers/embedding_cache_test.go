package drivers

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestQueryEmbeddingCacheSingleflightAndTTL(t *testing.T) {
	cache := newQueryEmbeddingCache(8, 200*time.Millisecond)
	var calls atomic.Int32

	const workers = 32
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			vec, err := cache.GetOrCompute(context.Background(), "k1", func(ctx context.Context) ([]float32, error) {
				calls.Add(1)
				time.Sleep(30 * time.Millisecond)
				return []float32{0.1, 0.2, 0.3}, nil
			})
			if err != nil {
				errs <- err
				return
			}
			if len(vec) != 3 || vec[0] != 0.1 {
				errs <- errors.New("unexpected vector value")
				return
			}
			// Mutate returned copy to verify cache isolation
			vec[0] = 999
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("expected singleflight to coalesce 32 workers into 1 call, got %d", got)
	}

	// Subsequent hit returns unmutated cached vector without invoking compute
	vec2, err := cache.GetOrCompute(context.Background(), "k1", func(ctx context.Context) ([]float32, error) {
		calls.Add(1)
		return []float32{0.9}, nil
	})
	if err != nil || len(vec2) != 3 || vec2[0] != 0.1 {
		t.Fatalf("cached hit mismatch: vec=%v err=%v", vec2, err)
	}
	if calls.Load() != 1 {
		t.Fatalf("expected cache hit without compute, calls=%d", calls.Load())
	}

	// After TTL expiry, recomputes cleanly
	time.Sleep(220 * time.Millisecond)
	vec3, err := cache.GetOrCompute(context.Background(), "k1", func(ctx context.Context) ([]float32, error) {
		calls.Add(1)
		return []float32{0.5, 0.6}, nil
	})
	if err != nil || len(vec3) != 2 || vec3[0] != 0.5 || calls.Load() != 2 {
		t.Fatalf("post-TTL recompute mismatch: vec=%v err=%v calls=%d", vec3, err, calls.Load())
	}
}

func TestQueryEmbeddingCacheCapEvictionAndErrorsNotCached(t *testing.T) {
	cache := newQueryEmbeddingCache(4, time.Minute)
	var errCalls atomic.Int32
	for i := 0; i < 2; i++ {
		_, err := cache.GetOrCompute(context.Background(), "bad", func(ctx context.Context) ([]float32, error) {
			errCalls.Add(1)
			return nil, errors.New("upstream 429")
		})
		if err == nil {
			t.Fatalf("expected error")
		}
	}
	if errCalls.Load() != 2 {
		t.Fatalf("errors must not be cached, got calls=%d", errCalls.Load())
	}

	// Fill past maxSize=4 and verify strictly bounded map size
	for i := 0; i < 20; i++ {
		key := "item-" + strconv.Itoa(i)
		_, err := cache.GetOrCompute(context.Background(), key, func(ctx context.Context) ([]float32, error) {
			return []float32{float32(i)}, nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	cache.mu.Lock()
	size := len(cache.entries)
	cache.mu.Unlock()
	if size > 4 {
		t.Fatalf("cache size = %d, exceeds maxSize=4", size)
	}
}
