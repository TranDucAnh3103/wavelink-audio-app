package external

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"

	"audio-app-backend/config"
)

var validVideoIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{6,20}$`)

// AudioStreamInfo holds the resolved direct CDN audio stream metadata for a YouTube video.
type AudioStreamInfo struct {
	VideoID          string
	URL              string
	MIME             string
	ContentLength    int64
	ApproxDurationMs int64
	Itag             int
	Bitrate          int
	ExpiresAt        time.Time
	Source           string
	Description      string
	Keywords         []string
}

const (
	StreamQualitySaver    = "saver"
	StreamQualityStandard = "standard"

	DefaultStandardAudioFormat = "bestaudio[protocol^=http][protocol!*=m3u8][ext=m4a]/bestaudio[protocol^=http][protocol!*=m3u8][acodec^=mp4a]/bestaudio[protocol^=http][protocol!*=m3u8]"
	DefaultSaverAudioFormat    = "bestaudio[protocol^=http][protocol!*=m3u8][ext=m4a][abr<=80]/bestaudio[protocol^=http][protocol!*=m3u8][acodec^=mp4a][abr<=80]/bestaudio[protocol^=http][protocol!*=m3u8][abr<=58]/bestaudio[protocol^=http][protocol!*=m3u8][abr<=80]/bestaudio[protocol^=http][protocol!*=m3u8][ext=m4a]/bestaudio[protocol^=http][protocol!*=m3u8][acodec^=mp4a]/bestaudio[protocol^=http][protocol!*=m3u8]"
	DefaultSaverM4AFormat      = "bestaudio[protocol^=http][protocol!*=m3u8][ext=m4a][abr<=80]/bestaudio[protocol^=http][protocol!*=m3u8][acodec^=mp4a][abr<=80]/bestaudio[protocol^=http][protocol!*=m3u8][ext=m4a]/bestaudio[protocol^=http][protocol!*=m3u8][acodec^=mp4a]"
)

// NormalizeStreamQuality canonicalizes quality names into "saver" or "standard".
func NormalizeStreamQuality(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), StreamQualityStandard) {
		return StreamQualityStandard
	}
	return StreamQualitySaver
}

// ExtractOptions selects bandwidth/codec preferences for stream resolution.
type ExtractOptions struct {
	Quality    string
	RequireM4A bool
}

// Normalized returns a canonical ExtractOptions value.
func (o ExtractOptions) Normalized() ExtractOptions {
	q := NormalizeStreamQuality(o.Quality)
	return ExtractOptions{
		Quality:    q,
		RequireM4A: o.RequireM4A,
	}
}

// CacheVariantKey returns an isolated cache key suffix per quality/container variant.
func (o ExtractOptions) CacheVariantKey() string {
	n := o.Normalized()
	if n.Quality == StreamQualityStandard {
		return StreamQualityStandard
	}
	if n.RequireM4A {
		return StreamQualitySaver + ":m4a"
	}
	return StreamQualitySaver
}

// IsHLSManifestStream detects m3u8 / HLS manifest URLs or protocols that cannot be proxied as single byte-range files.
func IsHLSManifestStream(rawURL, protocol string) bool {
	p := strings.ToLower(strings.TrimSpace(protocol))
	if strings.Contains(p, "m3u8") {
		return true
	}
	u := strings.ToLower(strings.TrimSpace(rawURL))
	if u == "" {
		return false
	}
	return strings.Contains(u, ".m3u8") || strings.Contains(u, "manifest.googlevideo.com")
}

// StreamExtractor extracts a playable direct audio stream URL from a YouTube video ID.
type StreamExtractor interface {
	Extract(ctx context.Context, videoID string) (*AudioStreamInfo, error)
}

// StreamOptionExtractor extends StreamExtractor with explicit quality and codec constraints.
type StreamOptionExtractor interface {
	StreamExtractor
	ExtractWithOptions(ctx context.Context, videoID string, opts ExtractOptions) (*AudioStreamInfo, error)
}

// ValidateVideoID ensures the video ID matches YouTube's safe character set to prevent CLI or path injection.
func ValidateVideoID(videoID string) bool {
	return validVideoIDPattern.MatchString(strings.TrimSpace(videoID))
}

// ParseClenFromURL reads the byte content length from googlevideo's `clen` query parameter.
func ParseClenFromURL(rawURL string) int64 {
	u, err := url.Parse(rawURL)
	if err != nil {
		return 0
	}
	clenStr := u.Query().Get("clen")
	if clenStr == "" {
		return 0
	}
	val, err := strconv.ParseInt(clenStr, 10, 64)
	if err != nil || val < 0 {
		return 0
	}
	return val
}

// ParseExpireFromURL reads the expiration unix timestamp from googlevideo's `expire` query parameter.
func ParseExpireFromURL(rawURL string) time.Time {
	u, err := url.Parse(rawURL)
	if err != nil {
		return time.Time{}
	}
	expStr := u.Query().Get("expire")
	if expStr == "" {
		return time.Time{}
	}
	sec, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || sec <= 0 {
		return time.Time{}
	}
	return time.Unix(sec, 0).UTC()
}

// NormalizeAudioMIME maps raw mimeType or file extension into a browser-compatible Content-Type.
func NormalizeAudioMIME(rawMIME, ext string) string {
	lower := strings.ToLower(strings.TrimSpace(rawMIME))
	if idx := strings.Index(lower, ";"); idx != -1 {
		lower = strings.TrimSpace(lower[:idx])
	}
	if strings.HasPrefix(lower, "audio/") {
		if lower == "audio/m4a" || lower == "audio/x-m4a" {
			return "audio/mp4"
		}
		return lower
	}

	switch strings.ToLower(strings.TrimSpace(ext)) {
	case "m4a", "mp4", "aac":
		return "audio/mp4"
	case "webm":
		return "audio/webm"
	case "opus", "ogg":
		return "audio/ogg"
	case "mp3":
		return "audio/mpeg"
	default:
		return "audio/mp4"
	}
}

func computeEffectiveExpiry(rawURL string, ttl time.Duration) time.Time {
	if ttl <= 0 {
		ttl = 210 * time.Minute
	}
	now := time.Now().UTC()
	exp := now.Add(ttl)
	if urlExp := ParseExpireFromURL(rawURL); !urlExp.IsZero() {
		safeURL := urlExp.Add(-15 * time.Minute)
		if safeURL.Before(exp) {
			exp = safeURL
		}
	}
	if !exp.After(now) {
		return now.Add(5 * time.Minute)
	}
	return exp
}

// YtDlpExtractor uses the yt-dlp CLI binary with bounded concurrency to extract direct audio URLs.
type YtDlpExtractor struct {
	Path           string
	CookiesFile    string
	Format         string
	DefaultQuality string
	Timeout        time.Duration
	URLTTL         time.Duration
	sem            chan struct{}
}

// NewYtDlpExtractor builds a YtDlpExtractor with concurrency semaphore.
func NewYtDlpExtractor(path, cookiesFile, format string, maxConcurrent int, urlTTL time.Duration) *YtDlpExtractor {
	if strings.TrimSpace(path) == "" {
		path = "yt-dlp"
	}
	if maxConcurrent <= 0 {
		maxConcurrent = 2
	}
	if urlTTL <= 0 {
		urlTTL = 210 * time.Minute
	}
	return &YtDlpExtractor{
		Path:           path,
		CookiesFile:    strings.TrimSpace(cookiesFile),
		Format:         strings.TrimSpace(format),
		DefaultQuality: StreamQualitySaver,
		Timeout:        25 * time.Second,
		URLTTL:         urlTTL,
		sem:            make(chan struct{}, maxConcurrent),
	}
}

func (e *YtDlpExtractor) IsAvailable() bool {
	_, err := exec.LookPath(e.Path)
	return err == nil
}

func (e *YtDlpExtractor) effectiveJSRuntimes() string {
	if _, err := exec.LookPath("deno"); err == nil {
		return ""
	}
	if _, err := exec.LookPath("node"); err == nil {
		return "node"
	}
	return ""
}

func (e *YtDlpExtractor) formatForOptions(opts ExtractOptions) string {
	n := opts.Normalized()
	if e.Format != "" && n.Quality == StreamQualityStandard && !n.RequireM4A {
		return e.Format
	}
	if n.Quality == StreamQualityStandard {
		return DefaultStandardAudioFormat
	}
	if n.RequireM4A {
		return DefaultSaverM4AFormat
	}
	return DefaultSaverAudioFormat
}

type ytDlpJSON struct {
	URL            string   `json:"url"`
	Ext            string   `json:"ext"`
	Protocol       string   `json:"protocol"`
	Filesize       int64    `json:"filesize"`
	FilesizeApprox int64    `json:"filesize_approx"`
	Duration       float64  `json:"duration"`
	FormatID       string   `json:"format_id"`
	ABR            float64  `json:"abr"`
	Description    string   `json:"description"`
	Tags           []string `json:"tags"`
}

func (e *YtDlpExtractor) Extract(ctx context.Context, videoID string) (*AudioStreamInfo, error) {
	return e.ExtractWithOptions(ctx, videoID, ExtractOptions{Quality: e.DefaultQuality})
}

func (e *YtDlpExtractor) ExtractWithOptions(ctx context.Context, videoID string, opts ExtractOptions) (*AudioStreamInfo, error) {
	trimmed := strings.TrimSpace(videoID)
	if !ValidateVideoID(trimmed) {
		return nil, fmt.Errorf("invalid video ID: %q", videoID)
	}
	if !e.IsAvailable() {
		return nil, fmt.Errorf("yt-dlp binary not found at %q", e.Path)
	}

	select {
	case e.sem <- struct{}{}:
		defer func() { <-e.sem }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	cmdCtx, cancel := context.WithTimeout(ctx, e.Timeout)
	defer cancel()

	formatSelector := e.formatForOptions(opts)
	args := []string{
		"--no-playlist",
		"--no-warnings",
		"--no-check-certificates",
		"-j",
		"-f", formatSelector,
	}
	if jsRuntime := e.effectiveJSRuntimes(); jsRuntime != "" {
		args = append(args, "--js-runtimes", jsRuntime)
	}
	if e.CookiesFile != "" {
		if _, err := os.Stat(e.CookiesFile); err == nil {
			args = append(args, "--cookies", e.CookiesFile)
		}
	}
	args = append(args, "--", "https://www.youtube.com/watch?v="+trimmed)

	cmd := exec.CommandContext(cmdCtx, e.Path, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg == "" {
			errMsg = err.Error()
		}
		return nil, fmt.Errorf("yt-dlp failed: %s", errMsg)
	}

	var parsed ytDlpJSON
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return nil, fmt.Errorf("yt-dlp invalid JSON: %w", err)
	}
	if strings.TrimSpace(parsed.URL) == "" {
		return nil, errors.New("yt-dlp returned empty stream URL")
	}
	if IsHLSManifestStream(parsed.URL, parsed.Protocol) {
		return nil, errors.New("yt-dlp returned unsupported HLS/m3u8 manifest stream")
	}

	contentLen := parsed.Filesize
	if contentLen <= 0 {
		contentLen = parsed.FilesizeApprox
	}
	if contentLen <= 0 {
		contentLen = ParseClenFromURL(parsed.URL)
	}
	itag, _ := strconv.Atoi(parsed.FormatID)

	return &AudioStreamInfo{
		VideoID:          trimmed,
		URL:              parsed.URL,
		MIME:             NormalizeAudioMIME("", parsed.Ext),
		ContentLength:    contentLen,
		ApproxDurationMs: int64(parsed.Duration * 1000),
		Itag:             itag,
		Bitrate:          int(parsed.ABR * 1000),
		ExpiresAt:        computeEffectiveExpiry(parsed.URL, e.URLTTL),
		Source:           "yt-dlp",
		Description:      strings.TrimSpace(parsed.Description),
		Keywords:         parsed.Tags,
	}, nil
}

// InnertubeStreamExtractor extracts direct audio stream URLs via YouTube Innertube player API.
type InnertubeStreamExtractor struct {
	Client         *http.Client
	URLTTL         time.Duration
	Endpoint       string
	DefaultQuality string
}

// NewInnertubeStreamExtractor creates an Innertube fallback extractor.
func NewInnertubeStreamExtractor(urlTTL time.Duration) *InnertubeStreamExtractor {
	if urlTTL <= 0 {
		urlTTL = 210 * time.Minute
	}
	return &InnertubeStreamExtractor{
		Client:         &http.Client{Timeout: 8 * time.Second},
		URLTTL:         urlTTL,
		Endpoint:       "https://www.youtube.com/youtubei/v1/player",
		DefaultQuality: StreamQualitySaver,
	}
}

type innertubeStreamingResp struct {
	PlayabilityStatus struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	} `json:"playabilityStatus"`
	StreamingData struct {
		ExpiresInSeconds string `json:"expiresInSeconds"`
		AdaptiveFormats  []struct {
			Itag             int    `json:"itag"`
			URL              string `json:"url"`
			MimeType         string `json:"mimeType"`
			Bitrate          int    `json:"bitrate"`
			ContentLength    string `json:"contentLength"`
			ApproxDurationMs string `json:"approxDurationMs"`
			AudioQuality     string `json:"audioQuality"`
		} `json:"adaptiveFormats"`
	} `json:"streamingData"`
}

// SelectInnertubeAudioFormat picks the optimal non-HLS audio format matching quality and M4A constraints.
func SelectInnertubeAudioFormat(candidates []*AudioStreamInfo, opts ExtractOptions) *AudioStreamInfo {
	n := opts.Normalized()
	filtered := make([]*AudioStreamInfo, 0, len(candidates))
	for _, c := range candidates {
		if c == nil || strings.TrimSpace(c.URL) == "" || IsHLSManifestStream(c.URL, "") {
			continue
		}
		filtered = append(filtered, c)
	}
	if len(filtered) == 0 {
		return nil
	}

	if n.Quality == StreamQualitySaver {
		// 1. Prefer itag 139 or low-bitrate M4A (<= 85kbps) — works on iOS + Android + Desktop
		var bestSaverMP4 *AudioStreamInfo
		for _, c := range filtered {
			if c.MIME == "audio/mp4" && (c.Itag == 139 || (c.Bitrate > 0 && c.Bitrate <= 85000)) {
				if bestSaverMP4 == nil || c.Itag == 139 || (bestSaverMP4.Itag != 139 && c.Bitrate < bestSaverMP4.Bitrate) {
					bestSaverMP4 = c
				}
			}
		}
		if bestSaverMP4 != nil {
			return bestSaverMP4
		}

		// 2. Non-iOS saver: prefer low-bitrate Opus/WebM (32kbps..85kbps, e.g. itag 249/250)
		if !n.RequireM4A {
			var bestSaverAny *AudioStreamInfo
			for _, c := range filtered {
				if c.Bitrate >= 32000 && c.Bitrate <= 85000 {
					if bestSaverAny == nil || c.Itag == 249 || (bestSaverAny.Itag != 249 && c.Bitrate < bestSaverAny.Bitrate) {
						bestSaverAny = c
					}
				}
			}
			if bestSaverAny != nil {
				return bestSaverAny
			}
		}
	}

	// Standard or M4A fallback: prefer itag 140 (~128kbps AAC) or highest bitrate audio/mp4, then any audio/*
	var bestMP4 *AudioStreamInfo
	var bestAny *AudioStreamInfo
	for _, c := range filtered {
		if c.MIME == "audio/mp4" {
			if bestMP4 == nil || c.Itag == 140 || (bestMP4.Itag != 140 && c.Bitrate > bestMP4.Bitrate) {
				bestMP4 = c
			}
		}
		if bestAny == nil || c.Bitrate > bestAny.Bitrate {
			bestAny = c
		}
	}
	if bestMP4 != nil {
		return bestMP4
	}
	return bestAny
}

func (e *InnertubeStreamExtractor) Extract(ctx context.Context, videoID string) (*AudioStreamInfo, error) {
	return e.ExtractWithOptions(ctx, videoID, ExtractOptions{Quality: e.DefaultQuality})
}

func (e *InnertubeStreamExtractor) ExtractWithOptions(ctx context.Context, videoID string, opts ExtractOptions) (*AudioStreamInfo, error) {
	trimmed := strings.TrimSpace(videoID)
	if !ValidateVideoID(trimmed) {
		return nil, fmt.Errorf("invalid video ID: %q", videoID)
	}

	profiles := []struct {
		clientName    string
		clientVersion string
		androidSDKVer int
		userAgent     string
	}{
		{
			clientName:    "ANDROID",
			clientVersion: "19.29.37",
			androidSDKVer: 34,
			userAgent:     "com.google.android.youtube/19.29.37 (Linux; U; Android 14) gzip",
		},
		{
			clientName:    "IOS",
			clientVersion: "19.29.1",
			userAgent:     "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)",
		},
		{
			clientName:    "TVHTML5",
			clientVersion: "7.20240724.13.00",
			userAgent:     "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/6.0 TV Safari/538.1",
		},
		{
			clientName:    "MWEB",
			clientVersion: "2.20240726.01.00",
			userAgent:     "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
		},
	}

	endpoint := e.Endpoint
	if endpoint == "" {
		endpoint = "https://www.youtube.com/youtubei/v1/player"
	}

	var lastErr error
	for _, p := range profiles {
		payload := innertubeClientPayload{VideoID: trimmed}
		payload.Context.Client.ClientName = p.clientName
		payload.Context.Client.ClientVersion = p.clientVersion
		payload.Context.Client.AndroidSdkVersion = p.androidSDKVer
		payload.Context.Client.Hl = "vi"
		payload.Context.Client.Gl = "VN"

		bodyBytes, err := json.Marshal(payload)
		if err != nil {
			lastErr = err
			continue
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
		if err != nil {
			lastErr = err
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", p.userAgent)

		resp, err := e.Client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode != http.StatusOK {
			lastErr = fmt.Errorf("innertube %s HTTP %d", p.clientName, resp.StatusCode)
			_ = resp.Body.Close()
			continue
		}

		var data innertubeStreamingResp
		err = json.NewDecoder(resp.Body).Decode(&data)
		_ = resp.Body.Close()
		if err != nil {
			lastErr = err
			continue
		}

		if data.PlayabilityStatus.Status != "" && data.PlayabilityStatus.Status != "OK" {
			lastErr = fmt.Errorf("innertube %s playability=%s (%s)", p.clientName, data.PlayabilityStatus.Status, data.PlayabilityStatus.Reason)
			continue
		}

		candidates := make([]*AudioStreamInfo, 0, len(data.StreamingData.AdaptiveFormats))
		for _, f := range data.StreamingData.AdaptiveFormats {
			if strings.TrimSpace(f.URL) == "" || !strings.HasPrefix(strings.ToLower(f.MimeType), "audio/") {
				continue
			}
			if IsHLSManifestStream(f.URL, "") {
				continue
			}
			clen, _ := strconv.ParseInt(f.ContentLength, 10, 64)
			if clen <= 0 {
				clen = ParseClenFromURL(f.URL)
			}
			durMs, _ := strconv.ParseInt(f.ApproxDurationMs, 10, 64)
			mime := NormalizeAudioMIME(f.MimeType, "")

			candidates = append(candidates, &AudioStreamInfo{
				VideoID:          trimmed,
				URL:              f.URL,
				MIME:             mime,
				ContentLength:    clen,
				ApproxDurationMs: durMs,
				Itag:             f.Itag,
				Bitrate:          f.Bitrate,
				ExpiresAt:        computeEffectiveExpiry(f.URL, e.URLTTL),
				Source:           "innertube:" + p.clientName,
			})
		}

		if chosen := SelectInnertubeAudioFormat(candidates, opts); chosen != nil {
			return chosen, nil
		}
		lastErr = fmt.Errorf("innertube %s: no direct audio formats available", p.clientName)
	}

	if lastErr == nil {
		lastErr = errors.New("innertube failed to extract audio stream")
	}
	return nil, lastErr
}

// MultiExtractor tries multiple StreamExtractor implementations in priority order.
type MultiExtractor struct {
	Extractors []StreamExtractor
}

func (m *MultiExtractor) Extract(ctx context.Context, videoID string) (*AudioStreamInfo, error) {
	return m.ExtractWithOptions(ctx, videoID, ExtractOptions{Quality: StreamQualitySaver})
}

func (m *MultiExtractor) ExtractWithOptions(ctx context.Context, videoID string, opts ExtractOptions) (*AudioStreamInfo, error) {
	var errs []string
	for _, ex := range m.Extractors {
		if ex == nil {
			continue
		}
		var info *AudioStreamInfo
		var err error
		if optEx, ok := ex.(StreamOptionExtractor); ok {
			info, err = optEx.ExtractWithOptions(ctx, videoID, opts)
		} else {
			info, err = ex.Extract(ctx, videoID)
		}
		if err == nil && info != nil && info.URL != "" {
			return info, nil
		}
		if err != nil {
			errs = append(errs, err.Error())
		}
	}
	if len(errs) == 0 {
		return nil, errors.New("no stream extractors configured")
	}
	return nil, fmt.Errorf("all extractors failed: %s", strings.Join(errs, "; "))
}

// NewDefaultStreamExtractor builds the standard yt-dlp primary + Innertube fallback extractor from Config.
func NewDefaultStreamExtractor(cfg *config.Config) StreamExtractor {
	ttl := time.Duration(cfg.StreamURLTTLMinutes) * time.Minute
	if ttl <= 0 {
		ttl = 210 * time.Minute
	}
	ytdlp := NewYtDlpExtractor(cfg.YtDlpPath, cfg.YtDlpCookiesFile, cfg.StreamAudioFormat, cfg.StreamMaxConcurrentExtract, ttl)
	ytdlp.DefaultQuality = NormalizeStreamQuality(cfg.StreamDefaultQuality)
	innertube := NewInnertubeStreamExtractor(ttl)
	innertube.DefaultQuality = NormalizeStreamQuality(cfg.StreamDefaultQuality)
	return &MultiExtractor{
		Extractors: []StreamExtractor{
			ytdlp,
			innertube,
		},
	}
}
