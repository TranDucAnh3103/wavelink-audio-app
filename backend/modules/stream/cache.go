package stream

import (
	"context"
	"strings"
	"sync"
	"time"

	"audio-app-backend/infra/external"
)

type inflightCall struct {
	wg   sync.WaitGroup
	info *external.AudioStreamInfo
	err  error
}

// URLCache caches resolved direct YouTube audio URLs in RAM with singleflight deduplication.
type URLCache struct {
	extractor  external.StreamExtractor
	defaultTTL time.Duration
	maxEntries int

	mu       sync.Mutex
	entries  map[string]*external.AudioStreamInfo
	inflight map[string]*inflightCall
}

func NewURLCache(extractor external.StreamExtractor, defaultTTL time.Duration, maxEntries int) *URLCache {
	if defaultTTL <= 0 {
		defaultTTL = 210 * time.Minute
	}
	if maxEntries <= 0 {
		maxEntries = 500
	}
	return &URLCache{
		extractor:  extractor,
		defaultTTL: defaultTTL,
		maxEntries: maxEntries,
		entries:    make(map[string]*external.AudioStreamInfo),
		inflight:   make(map[string]*inflightCall),
	}
}

func buildCacheKey(videoID string, opts external.ExtractOptions) string {
	return videoID + "|" + opts.CacheVariantKey()
}

// Get returns a valid cached AudioStreamInfo or extracts one using singleflight coalescing.
func (c *URLCache) Get(ctx context.Context, videoID string) (*external.AudioStreamInfo, bool, error) {
	return c.GetWithOptions(ctx, videoID, external.ExtractOptions{Quality: external.StreamQualitySaver})
}

// GetWithOptions isolates cached URLs by <videoID>|<variant> so saver/standard/m4a variants never overwrite one another.
func (c *URLCache) GetWithOptions(ctx context.Context, videoID string, opts external.ExtractOptions) (*external.AudioStreamInfo, bool, error) {
	now := time.Now().UTC()
	normalizedOpts := opts.Normalized()
	cacheKey := buildCacheKey(videoID, normalizedOpts)

	c.mu.Lock()
	if cached, ok := c.entries[cacheKey]; ok && cached != nil && now.Before(cached.ExpiresAt) {
		c.mu.Unlock()
		return cached, true, nil
	}

	if call, waiting := c.inflight[cacheKey]; waiting {
		c.mu.Unlock()
		call.wg.Wait()
		if call.err != nil {
			return nil, false, call.err
		}
		return call.info, true, nil
	}

	call := &inflightCall{}
	call.wg.Add(1)
	c.inflight[cacheKey] = call
	c.mu.Unlock()

	// Run extraction on a detached timeout context so one cancelled seek request doesn't abort shared work.
	extractCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	var info *external.AudioStreamInfo
	var err error
	if optEx, ok := c.extractor.(external.StreamOptionExtractor); ok {
		info, err = optEx.ExtractWithOptions(extractCtx, videoID, normalizedOpts)
	} else {
		info, err = c.extractor.Extract(extractCtx, videoID)
	}
	cancel()

	if err == nil && info != nil {
		if info.ExpiresAt.IsZero() {
			info.ExpiresAt = time.Now().UTC().Add(c.defaultTTL)
		}
		if info.MIME == "" {
			info.MIME = "audio/mp4"
		}
	}

	c.mu.Lock()
	delete(c.inflight, cacheKey)
	if err == nil && info != nil {
		c.evictIfNeededLocked()
		c.entries[cacheKey] = info
	}
	c.mu.Unlock()

	call.info = info
	call.err = err
	call.wg.Done()

	if err != nil {
		return nil, false, err
	}
	return info, false, nil
}

// Invalidate removes all cached quality variants matching videoID (e.g. after upstream 403/410).
func (c *URLCache) Invalidate(videoID string) {
	prefix := videoID + "|"
	c.mu.Lock()
	for k := range c.entries {
		if k == videoID || strings.HasPrefix(k, prefix) {
			delete(c.entries, k)
		}
	}
	c.mu.Unlock()
}

// Warm triggers a non-blocking background extraction with default saver options.
func (c *URLCache) Warm(videoID string) {
	c.WarmWithOptions(videoID, external.ExtractOptions{Quality: external.StreamQualitySaver})
}

// WarmWithOptions triggers a non-blocking background extraction for the exact quality/container variant.
func (c *URLCache) WarmWithOptions(videoID string, opts external.ExtractOptions) {
	if c.extractor == nil || !external.ValidateVideoID(videoID) {
		return
	}
	normalizedOpts := opts.Normalized()
	cacheKey := buildCacheKey(videoID, normalizedOpts)
	now := time.Now().UTC()
	c.mu.Lock()
	if cached, ok := c.entries[cacheKey]; ok && cached != nil && now.Before(cached.ExpiresAt) {
		c.mu.Unlock()
		return
	}
	if _, waiting := c.inflight[cacheKey]; waiting {
		c.mu.Unlock()
		return
	}
	c.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		_, _, _ = c.GetWithOptions(ctx, videoID, normalizedOpts)
	}()
}

func (c *URLCache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.entries)
}

// ClearAll removes all cached stream entries.
func (c *URLCache) ClearAll() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := len(c.entries)
	c.entries = make(map[string]*external.AudioStreamInfo)
	return n
}

func (c *URLCache) evictIfNeededLocked() {
	now := time.Now().UTC()
	for k, v := range c.entries {
		if v == nil || !now.Before(v.ExpiresAt) {
			delete(c.entries, k)
		}
	}
	if len(c.entries) < c.maxEntries {
		return
	}
	var oldestKey string
	var oldestExp time.Time
	for k, v := range c.entries {
		if oldestKey == "" || v.ExpiresAt.Before(oldestExp) {
			oldestKey = k
			oldestExp = v.ExpiresAt
		}
	}
	if oldestKey != "" {
		delete(c.entries, oldestKey)
	}
}
