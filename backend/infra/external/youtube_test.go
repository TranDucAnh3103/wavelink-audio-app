package external_test

import (
	"strings"
	"testing"

	"audio-app-backend/infra/external"
)

func TestFetchYouTubeMetadata_RealVideo(t *testing.T) {
	// Video Rick Astley: 212 hoặc 213 giây (~3m33s)
	meta, err := external.FetchYouTubeMetadata("dQw4w9WgXcQ")
	if err != nil {
		t.Fatalf("FetchYouTubeMetadata failed: %v", err)
	}

	t.Logf("VideoID: %s, Title: %s, Author: %s, Duration: %d (%s), DescLen: %d, Thumb: %s",
		meta.VideoID, meta.Title, meta.Author, meta.DurationSeconds, meta.FormattedDuration, len(meta.Description), meta.ThumbnailURL)

	if meta.DurationSeconds == 57600 {
		t.Errorf("DurationSeconds should NOT be 57600 (16h)! It should be actual video duration (~213s)")
	}
	if meta.DurationSeconds < 200 || meta.DurationSeconds > 220 {
		t.Errorf("Expected duration ~213s, got %d", meta.DurationSeconds)
	}
	if strings.TrimSpace(meta.Description) == "" {
		t.Errorf("Expected non-empty Description for real public YouTube video")
	}
}

func TestParseWatchPageMetadataHTML_ExtractsFullVietnameseDescriptionAndKeywords(t *testing.T) {
	// 1. Primary path: ytInitialPlayerResponse embedded JSON with multi-line Vietnamese description + escaped quotes + keywords
	htmlPlayerResp := `<!doctype html><html><head><title>YouTube</title></head><body>
<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"vidTest1234","title":"Hành Trình Tu Tiên","lengthSeconds":"18000","author":"Audio Hay","shortDescription":"Dòng 1: Trần Gia xuyên không tới \"Dị Giới\".\nDòng 2: Tu tiên cùng Hệ Thống.\nThể loại: Tiên Hiệp, Xuyên Không","keywords":["tu tiên","xuyên không","dị giới"]}};</script>
</body></html>`

	meta := external.ParseWatchPageMetadataHTML("vidTest1234", htmlPlayerResp)
	if meta == nil {
		t.Fatalf("expected non-nil WatchPage metadata")
	}
	if meta.Title != "Hành Trình Tu Tiên" || meta.Author != "Audio Hay" || meta.DurationSeconds != 18000 {
		t.Fatalf("unexpected basic metadata: %+v", meta)
	}
	if !strings.Contains(meta.Description, `Trần Gia xuyên không tới "Dị Giới".`) ||
		!strings.Contains(meta.Description, "Tu tiên cùng Hệ Thống.") ||
		!strings.Contains(meta.Description, "Thể loại: Tiên Hiệp, Xuyên Không") {
		t.Fatalf("expected full multi-line unescaped Vietnamese description, got: %q", meta.Description)
	}
	if len(meta.Keywords) != 3 || meta.Keywords[0] != "tu tiên" {
		t.Fatalf("expected 3 keywords, got: %v", meta.Keywords)
	}

	// 2. Fallback path: microformat.playerMicroformatRenderer.description.simpleText inside ytInitialPlayerResponse
	htmlMicro := `<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"vidMicro123","title":"Truyện Ma"},"microformat":{"playerMicroformatRenderer":{"lengthSeconds":"3600","description":{"simpleText":"Mô tả từ microformat:\nLinh dị trừ tà."}}}};</script>`
	metaMicro := external.ParseWatchPageMetadataHTML("vidMicro123", htmlMicro)
	if metaMicro == nil || !strings.Contains(metaMicro.Description, "Linh dị trừ tà.") {
		t.Fatalf("expected microformat description fallback, got: %+v", metaMicro)
	}

	// 3. Fallback path: <meta name="description"> HTML entities when no ytInitialPlayerResponse present
	htmlMetaTag := `<html><head><meta name="description" content="Giới thiệu: Truyện &amp; hệ thống &quot;cực phẩm&quot;"><meta itemprop="duration" content="PT2H30M0S"></head></html>`
	metaTag := external.ParseWatchPageMetadataHTML("vidMeta1234", htmlMetaTag)
	if metaTag == nil || metaTag.Description != `Giới thiệu: Truyện & hệ thống "cực phẩm"` || metaTag.DurationSeconds != 9000 {
		t.Fatalf("expected meta description + ISO duration fallback, got: %+v", metaTag)
	}
}

func TestExtractInnertubeDescription_PrefersShortDescAndFallsBackToMicroformat(t *testing.T) {
	withShort := []byte(`{"videoDetails":{"shortDescription":"Short desc\nLine 2"},"microformat":{"playerMicroformatRenderer":{"description":{"simpleText":"Micro desc"}}}}`)
	if got := external.ExtractInnertubeDescriptionFromJSON(withShort); got != "Short desc\nLine 2" {
		t.Fatalf("expected shortDescription priority, got %q", got)
	}

	withMicroSimple := []byte(`{"videoDetails":{},"microformat":{"playerMicroformatRenderer":{"description":{"simpleText":"Micro simple\nLine B"}}}}`)
	if got := external.ExtractInnertubeDescriptionFromJSON(withMicroSimple); got != "Micro simple\nLine B" {
		t.Fatalf("expected microformat simpleText fallback, got %q", got)
	}

	withMicroRuns := []byte(`{"videoDetails":{},"microformat":{"playerMicroformatRenderer":{"description":{"runs":[{"text":"Run 1 "},{"text":"Run 2"}]}}}}`)
	if got := external.ExtractInnertubeDescriptionFromJSON(withMicroRuns); got != "Run 1 Run 2" {
		t.Fatalf("expected microformat runs fallback, got %q", got)
	}
}

func TestFetchYouTubeMetadata_InvalidVideo(t *testing.T) {
	// Video ID không tồn tại
	meta, err := external.FetchYouTubeMetadata("11111111111")
	if err == nil {
		t.Fatalf("Expected error for non-existent video ID, but got metadata: %+v", meta)
	}
	t.Logf("Successfully rejected invalid video: %v", err)
}

func TestInferDurationFromMetadata(t *testing.T) {
	meta := &external.YouTubeMetadata{
		VideoID:         "dQw4w9WgXcQ",
		DurationSeconds: 213,
		Title:           "Rick Astley",
	}

	// 1. Nếu client gửi 57600 (fallback cũ), hệ thống PHẢI ưu tiên thời lượng thực tế từ YouTube
	dur := external.InferDurationFromMetadata(meta, 57600)
	if dur != 213 {
		t.Errorf("Expected duration 213, got %d", dur)
	}

	// 2. Nếu client gửi 0, hệ thống dùng thời lượng từ YouTube
	dur = external.InferDurationFromMetadata(meta, 0)
	if dur != 213 {
		t.Errorf("Expected duration 213, got %d", dur)
	}

	// 3. Nếu YouTube không lấy được thời lượng (meta.DurationSeconds = 0), nhưng client gửi thời lượng tùy chỉnh (ví dụ 7200s)
	metaNoDur := &external.YouTubeMetadata{
		VideoID:         "someId",
		DurationSeconds: 0,
		Title:           "Truyện không rõ thời lượng",
	}
	dur = external.InferDurationFromMetadata(metaNoDur, 7200)
	if dur != 7200 {
		t.Errorf("Expected custom duration 7200, got %d", dur)
	}

	// 4. Nếu YouTube không có và client không gửi, nhưng title có ghi "3 Giờ"
	metaWithTitle := &external.YouTubeMetadata{
		VideoID:         "someId",
		DurationSeconds: 0,
		Title:           "Truyện Ma 3 Giờ Trọn Bộ",
	}
	dur = external.InferDurationFromMetadata(metaWithTitle, 0)
	if dur != 10800 {
		t.Errorf("Expected inferred 10800 (3h), got %d", dur)
	}
}
