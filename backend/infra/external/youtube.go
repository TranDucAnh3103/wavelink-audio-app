package external

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"audio-app-backend/core/logic"
)

type YouTubeMetadata struct {
	VideoID             string   `json:"videoId"`
	Title               string   `json:"title"`
	Author              string   `json:"author"`
	ThumbnailURL        string   `json:"thumbnailUrl"`
	DurationSeconds     int      `json:"durationSeconds"`
	FormattedDuration   string   `json:"formattedDuration"`
	Description         string   `json:"description"`
	Keywords            []string `json:"keywords,omitempty"`
	PlayabilityVerified bool     `json:"playabilityVerified,omitempty"`
}

type innertubeProfile struct {
	clientName    string
	clientVersion string
	androidSDKVer int
	userAgent     string
}

var innertubeProfiles = []innertubeProfile{
	{
		clientName:    "ANDROID_VR",
		clientVersion: "1.60.19",
		userAgent:     "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
	},
	{
		clientName:    "ANDROID_VR",
		clientVersion: "1.62.27",
		userAgent:     "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
	},
	{
		clientName:    "TVHTML5",
		clientVersion: "7.20250101.01.00",
		userAgent:     "Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/5.0 TV Safari/538.1",
	},
	{
		clientName:    "MWEB",
		clientVersion: "2.20260101.01.00",
		userAgent:     "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
	},
	{
		clientName:    "WEB",
		clientVersion: "2.20260101.01.00",
		userAgent:     "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	},
}

type oEmbedResponse struct {
	Title        string `json:"title"`
	AuthorName   string `json:"author_name"`
	ThumbnailURL string `json:"thumbnail_url"`
}

type innertubeClientPayload struct {
	VideoID string `json:"videoId"`
	Context struct {
		Client struct {
			ClientName        string `json:"clientName"`
			ClientVersion     string `json:"clientVersion"`
			AndroidSdkVersion int    `json:"androidSdkVersion,omitempty"`
			Hl                string `json:"hl"`
			Gl                string `json:"gl"`
		} `json:"client"`
	} `json:"context"`
}

type innertubePlayerResponse struct {
	PlayabilityStatus struct {
		Status                    string          `json:"status"`
		Reason                    string          `json:"reason"`
		ErrorScreen               json.RawMessage `json:"errorScreen"`
		PaygatedQualitiesMetadata json.RawMessage `json:"paygatedQualitiesMetadata"`
	} `json:"playabilityStatus"`
	VideoDetails struct {
		VideoID          string   `json:"videoId"`
		Title            string   `json:"title"`
		LengthSeconds    string   `json:"lengthSeconds"`
		Author           string   `json:"author"`
		ShortDescription string   `json:"shortDescription"`
		Keywords         []string `json:"keywords"`
		IsLiveContent    bool     `json:"isLiveContent"`
		Thumbnail        struct {
			Thumbnails []struct {
				URL string `json:"url"`
			} `json:"thumbnails"`
		} `json:"thumbnail"`
	} `json:"videoDetails"`
	Microformat struct {
		PlayerMicroformatRenderer struct {
			LengthSeconds string `json:"lengthSeconds"`
			Title         struct {
				SimpleText string `json:"simpleText"`
			} `json:"title"`
			OwnerChannelName string `json:"ownerChannelName"`
		} `json:"playerMicroformatRenderer"`
	} `json:"microformat"`
}

func parseInnertubeLengthSeconds(ir innertubePlayerResponse) int {
	lengthSec, _ := strconv.Atoi(ir.VideoDetails.LengthSeconds)
	if lengthSec <= 0 {
		lengthSec, _ = strconv.Atoi(ir.Microformat.PlayerMicroformatRenderer.LengthSeconds)
	}
	return lengthSec
}

// FetchYouTubeMetadata lấy metadata, thời lượng và kiểm tra khả năng phát công khai từ YouTube.
func FetchYouTubeMetadata(videoID string) (*YouTubeMetadata, error) {
	trimmedID := strings.TrimSpace(videoID)
	if trimmedID == "" {
		return nil, fmt.Errorf("video ID rỗng")
	}

	var title, author, thumb, description string
	var keywords []string
	var duration int
	var playabilityVerified bool

	// Chiến lược 1: Thử gọi YouTube Data API v3 nếu có YOUTUBE_API_KEY
	if apiKey := os.Getenv("YOUTUBE_API_KEY"); apiKey != "" {
		meta, err := fetchYouTubeDataAPI(trimmedID, apiKey)
		if err != nil {
			if pErr, ok := err.(*PlayabilityError); ok {
				return nil, pErr
			}
		} else if meta != nil {
			title = meta.Title
			author = meta.Author
			thumb = meta.ThumbnailURL
			description = meta.Description
			keywords = append(keywords, meta.Keywords...)
			if meta.DurationSeconds > 0 {
				duration = meta.DurationSeconds
			}
		}
	}

	// Chiến lược 2: Luôn chạy YouTube Innertube Player API để kiểm tra quyền phát công khai (chặn hội viên/xóa/riêng tư)
	meta, pErr := fetchInnertubeWithPlayability(trimmedID)
	if pErr != nil {
		return nil, pErr
	}
	if meta != nil {
		if title == "" && meta.Title != "" {
			title = meta.Title
		}
		if author == "" && meta.Author != "" {
			author = meta.Author
		}
		if thumb == "" && meta.ThumbnailURL != "" {
			thumb = meta.ThumbnailURL
		}
		if description == "" && meta.Description != "" {
			description = meta.Description
		}
		if len(keywords) == 0 && len(meta.Keywords) > 0 {
			keywords = append(keywords, meta.Keywords...)
		}
		if duration <= 0 && meta.DurationSeconds > 0 {
			duration = meta.DurationSeconds
		}
		playabilityVerified = meta.PlayabilityVerified
	}

	// Chiến lược 3: Nếu title/author/thumb chưa có, dùng direct oEmbed trước (chặn 404/401/403 trước khi dùng noembed)
	if title == "" || author == "" || thumb == "" {
		oembedMeta, oembedErr := fetchOEmbedMetadata(trimmedID)
		if oembedErr != nil {
			return nil, oembedErr
		}
		if oembedMeta != nil {
			if title == "" && oembedMeta.Title != "" {
				title = oembedMeta.Title
			}
			if author == "" && oembedMeta.Author != "" {
				author = oembedMeta.Author
			}
			if thumb == "" && oembedMeta.ThumbnailURL != "" {
				thumb = oembedMeta.ThumbnailURL
			}
		}
	}

	// Chiến lược 4: Nếu duration vẫn chưa có, thử cào Watch HTML page
	if duration <= 0 {
		duration = fetchWatchPageDuration(trimmedID)
	}

	// Chiến lược 5: Thử bóc tách thời lượng ghi trong tiêu đề (ví dụ: "10 Tiếng", "2 Giờ")
	if duration <= 0 && title != "" {
		duration = logic.InferDuration(title, 0)
	}

	// NẾU TẤT CẢ CHIẾN LƯỢC ĐỀU KHÔNG LẤY ĐƯỢC TIÊU ĐỀ THẬT TỪ YOUTUBE:
	// Video không tồn tại, link bậy bạ hoặc video bị xóa -> BẮT BUỘC BÁO LỖI, KHÔNG TẠO METADATA GIẢ!
	if title == "" {
		return nil, &PlayabilityError{
			Code:    PlayabilityDeletedOrLost,
			Message: FormatPlayabilityMessage(PlayabilityDeletedOrLost),
		}
	}

	if author == "" {
		author = "YouTube Creator"
	}
	if thumb == "" {
		thumb = fmt.Sprintf("https://img.youtube.com/vi/%s/hqdefault.jpg", trimmedID)
	}

	formattedDur := ""
	if duration > 0 {
		formattedDur = logic.FormatDuration(duration)
	}

	return &YouTubeMetadata{
		VideoID:             trimmedID,
		Title:               title,
		Author:              author,
		ThumbnailURL:        thumb,
		DurationSeconds:     duration,
		FormattedDuration:   formattedDur,
		Description:         description,
		Keywords:            keywords,
		PlayabilityVerified: playabilityVerified,
	}, nil
}

// fetchInnertubeWithPlayability kiểm tra Innertube PlayabilityStatus & errorScreen và trả metadata nếu hợp lệ.
func fetchInnertubeWithPlayability(videoID string) (*YouTubeMetadata, *PlayabilityError) {
	client := &http.Client{Timeout: 5 * time.Second}

	for _, p := range innertubeProfiles {
		payload := innertubeClientPayload{
			VideoID: videoID,
		}
		payload.Context.Client.ClientName = p.clientName
		payload.Context.Client.ClientVersion = p.clientVersion
		payload.Context.Client.AndroidSdkVersion = p.androidSDKVer
		payload.Context.Client.Hl = "vi"
		payload.Context.Client.Gl = "VN"

		bodyBytes, err := json.Marshal(payload)
		if err != nil {
			continue
		}

		req, err := http.NewRequest(http.MethodPost, "https://www.youtube.com/youtubei/v1/player", bytes.NewReader(bodyBytes))
		if err != nil {
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", p.userAgent)

		resp, err := client.Do(req)
		if err != nil || resp.StatusCode != http.StatusOK {
			if resp != nil {
				_ = resp.Body.Close()
			}
			continue
		}

		var innertubeResp innertubePlayerResponse
		err = json.NewDecoder(resp.Body).Decode(&innertubeResp)
		_ = resp.Body.Close()
		if err != nil {
			continue
		}

		lengthSec := parseInnertubeLengthSeconds(innertubeResp)
		subreason, hasOffer := ExtractInnertubeErrorSubreason(innertubeResp.PlayabilityStatus.ErrorScreen)
		if len(innertubeResp.PlayabilityStatus.PaygatedQualitiesMetadata) > 0 {
			hasOffer = true
		}

		check := ClassifyInnertubePlayability(
			innertubeResp.PlayabilityStatus.Status,
			innertubeResp.PlayabilityStatus.Reason,
			subreason,
			hasOffer,
			innertubeResp.VideoDetails.IsLiveContent,
			lengthSec,
		)

		// Nếu xác định chắc chắn là video khóa hội viên / bị xóa / mất kênh / riêng tư / giới hạn -> chặn ngay
		if !check.Playable && !check.Inconclusive {
			return nil, &PlayabilityError{
				Code:      check.Code,
				Message:   check.Message,
				RawReason: check.RawReason,
			}
		}

		if !check.Playable {
			// Inconclusive (bot-check tạm thời), thử profile tiếp theo
			continue
		}

		title := strings.TrimSpace(innertubeResp.VideoDetails.Title)
		if title == "" {
			title = strings.TrimSpace(innertubeResp.Microformat.PlayerMicroformatRenderer.Title.SimpleText)
		}

		author := strings.TrimSpace(innertubeResp.VideoDetails.Author)
		if author == "" {
			author = strings.TrimSpace(innertubeResp.Microformat.PlayerMicroformatRenderer.OwnerChannelName)
		}

		thumb := ""
		if len(innertubeResp.VideoDetails.Thumbnail.Thumbnails) > 0 {
			thumb = innertubeResp.VideoDetails.Thumbnail.Thumbnails[len(innertubeResp.VideoDetails.Thumbnail.Thumbnails)-1].URL
		}
		if thumb == "" {
			thumb = fmt.Sprintf("https://img.youtube.com/vi/%s/hqdefault.jpg", videoID)
		}

		if lengthSec > 0 || title != "" {
			return &YouTubeMetadata{
				VideoID:             videoID,
				Title:               title,
				Author:              author,
				ThumbnailURL:        thumb,
				DurationSeconds:     lengthSec,
				FormattedDuration:   logic.FormatDuration(lengthSec),
				Description:         strings.TrimSpace(innertubeResp.VideoDetails.ShortDescription),
				Keywords:            innertubeResp.VideoDetails.Keywords,
				PlayabilityVerified: true,
			}, nil
		}
	}

	return nil, nil
}

// fetchYouTubeDataAPI gọi Google YouTube Data API v3 nếu có API key (kèm status để chặn video riêng tư/bị xóa)
func fetchYouTubeDataAPI(videoID, apiKey string) (*YouTubeMetadata, error) {
	client := &http.Client{Timeout: 5 * time.Second}
	apiURL := fmt.Sprintf("https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=%s&key=%s", videoID, apiKey)

	resp, err := client.Get(apiURL)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return nil, fmt.Errorf("YouTube API error")
	}
	defer resp.Body.Close()

	var data struct {
		Items []struct {
			Snippet struct {
				Title        string   `json:"title"`
				Description  string   `json:"description"`
				ChannelTitle string   `json:"channelTitle"`
				Tags         []string `json:"tags"`
				Thumbnails   struct {
					High struct {
						URL string `json:"url"`
					} `json:"high"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				Duration string `json:"duration"`
			} `json:"contentDetails"`
			Status struct {
				UploadStatus  string `json:"uploadStatus"`
				PrivacyStatus string `json:"privacyStatus"`
			} `json:"status"`
		} `json:"items"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil || len(data.Items) == 0 {
		return nil, fmt.Errorf("no item found in YouTube Data API")
	}

	item := data.Items[0]
	privacy := strings.ToLower(strings.TrimSpace(item.Status.PrivacyStatus))
	if privacy == "private" {
		return nil, &PlayabilityError{
			Code:      PlayabilityPrivate,
			Message:   FormatPlayabilityMessage(PlayabilityPrivate),
			RawReason: "data api privacyStatus=private",
		}
	}
	uploadStatus := strings.ToLower(strings.TrimSpace(item.Status.UploadStatus))
	if uploadStatus == "deleted" || uploadStatus == "rejected" || uploadStatus == "failed" {
		return nil, &PlayabilityError{
			Code:      PlayabilityDeletedOrLost,
			Message:   FormatPlayabilityMessage(PlayabilityDeletedOrLost),
			RawReason: "data api uploadStatus=" + uploadStatus,
		}
	}

	duration := logic.ParseISO8601Duration(item.ContentDetails.Duration)
	thumb := item.Snippet.Thumbnails.High.URL
	if thumb == "" {
		thumb = fmt.Sprintf("https://img.youtube.com/vi/%s/hqdefault.jpg", videoID)
	}

	return &YouTubeMetadata{
		VideoID:           videoID,
		Title:             item.Snippet.Title,
		Author:            item.Snippet.ChannelTitle,
		ThumbnailURL:      thumb,
		DurationSeconds:   duration,
		FormattedDuration: logic.FormatDuration(duration),
		Description:       strings.TrimSpace(item.Snippet.Description),
		Keywords:          item.Snippet.Tags,
	}, nil
}

// fetchOEmbedMetadata ưu tiên direct YouTube oEmbed để bắt 404/401/403 trước khi fallback noembed
func fetchOEmbedMetadata(videoID string) (*YouTubeMetadata, *PlayabilityError) {
	client := &http.Client{Timeout: 4 * time.Second}

	// 1. Direct YouTube oEmbed (không bị cache cũ như noembed)
	directURL := fmt.Sprintf("https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=%s&format=json", videoID)
	resp, err := client.Get(directURL)
	if err == nil {
		statusCode := resp.StatusCode
		var data oEmbedResponse
		if statusCode == http.StatusOK {
			_ = json.NewDecoder(resp.Body).Decode(&data)
		}
		_ = resp.Body.Close()

		if statusCode == http.StatusNotFound {
			return nil, &PlayabilityError{
				Code:      PlayabilityDeletedOrLost,
				Message:   FormatPlayabilityMessage(PlayabilityDeletedOrLost),
				RawReason: "oembed 404",
			}
		}
		if statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden {
			return nil, &PlayabilityError{
				Code:      PlayabilityPrivate,
				Message:   FormatPlayabilityMessage(PlayabilityPrivate),
				RawReason: fmt.Sprintf("oembed %d", statusCode),
			}
		}
		if statusCode == http.StatusOK && data.Title != "" {
			return &YouTubeMetadata{
				VideoID:      videoID,
				Title:        data.Title,
				Author:       data.AuthorName,
				ThumbnailURL: fmt.Sprintf("https://img.youtube.com/vi/%s/hqdefault.jpg", videoID),
			}, nil
		}
	}

	// 2. Fallback noembed nếu direct oEmbed gặp lỗi mạng tạm thời
	targetURL := fmt.Sprintf("https://www.youtube.com/watch?v=%s", videoID)
	apiURL := fmt.Sprintf("https://noembed.com/embed?url=%s", targetURL)
	req, err := http.NewRequest(http.MethodGet, apiURL, nil)
	if err == nil {
		req.Header.Set("User-Agent", "WaveLinkAudio/2.0")
		resp, err := client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				var data oEmbedResponse
				if err := json.NewDecoder(resp.Body).Decode(&data); err == nil && data.Title != "" {
					return &YouTubeMetadata{
						VideoID:      videoID,
						Title:        data.Title,
						Author:       data.AuthorName,
						ThumbnailURL: data.ThumbnailURL,
					}, nil
				}
			}
		}
	}

	return nil, nil
}

func fetchWatchPageDuration(videoID string) int {
	client := &http.Client{Timeout: 5 * time.Second}
	url := fmt.Sprintf("https://www.youtube.com/watch?v=%s", videoID)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return 0
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "vi,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		return 0
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return 0
	}
	return logic.ExtractDurationFromHTML(string(bodyBytes))
}

func defaultMetadata(videoID string) *YouTubeMetadata {
	return &YouTubeMetadata{
		VideoID:           videoID,
		Title:             fmt.Sprintf("Audio YouTube - %s", videoID),
		Author:            "YouTube Creator",
		ThumbnailURL:      fmt.Sprintf("https://img.youtube.com/vi/%s/hqdefault.jpg", videoID),
		DurationSeconds:   0,
		FormattedDuration: "",
	}
}

// InferDurationFromMetadata suy luận thời lượng chuẩn xác, tôn trọng thời lượng thực tế từ YouTube
func InferDurationFromMetadata(meta *YouTubeMetadata, customDuration int) int {
	// 1. Nếu YouTube trả về thời lượng thực tế > 0
	if meta != nil && meta.DurationSeconds > 0 {
		// Nếu client gửi số quá nhỏ (< 5s) hoặc client gửi đúng fallback 57600 cũ: ưu tiên thời lượng thực tế từ YouTube
		if customDuration < 5 || customDuration == 57600 {
			return meta.DurationSeconds
		}
		// Nếu client gửi thời lượng xấp xỉ thời lượng thực tế (chênh lệch dưới 60s do làm tròn phút khi parse), ưu tiên số giây chính xác của video
		diff := customDuration - meta.DurationSeconds
		if diff < 0 {
			diff = -diff
		}
		if diff < 60 {
			return meta.DurationSeconds
		}
		return customDuration
	}

	// 2. Nếu YouTube không trả về thời lượng, nhưng client gửi customDuration hợp lệ (> 0 và khác 57600)
	if customDuration > 0 && customDuration != 57600 {
		return customDuration
	}

	// 3. Thử suy luận từ tiêu đề video
	if meta != nil {
		if inferred := logic.InferDuration(meta.Title, 0); inferred > 0 {
			return inferred
		}
	}

	// 4. Nếu client gửi customDuration bất kỳ > 0
	if customDuration > 0 {
		return customDuration
	}

	return 0
}
