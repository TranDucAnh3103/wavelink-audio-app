package external

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

const (
	PlayabilityOK            = "OK"
	PlayabilityMembersOnly   = "MEMBERS_ONLY"
	PlayabilityDeletedOrLost = "DELETED_OR_LOST"
	PlayabilityPrivate       = "PRIVATE"
	PlayabilityRestricted    = "RESTRICTED"
	PlayabilityStreamFailed  = "STREAM_FAILED"
	PlayabilityBotCheck      = "BOT_CHECK"
)

// PlayabilityError represents a definitive reason a YouTube video cannot be played publicly on WaveLink.
type PlayabilityError struct {
	Code      string
	Message   string
	RawReason string
}

func (e *PlayabilityError) Error() string {
	if e == nil {
		return ""
	}
	if e.Message != "" {
		return e.Message
	}
	return FormatPlayabilityMessage(e.Code)
}

// PlayabilityCheckResult summarizes a playability probe for import/preview/admin audit.
type PlayabilityCheckResult struct {
	Playable     bool   `json:"playable"`
	Code         string `json:"code"`
	Message      string `json:"message"`
	RawReason    string `json:"rawReason,omitempty"`
	Inconclusive bool   `json:"inconclusive,omitempty"`
	Title        string `json:"title,omitempty"`
	Author       string `json:"author,omitempty"`
}

// FormatPlayabilityMessage returns a clear Vietnamese explanation for each block reason code.
func FormatPlayabilityMessage(code string) string {
	switch code {
	case PlayabilityMembersOnly:
		return "Video chỉ dành cho hội viên của kênh YouTube, không thể phát công khai trên WaveLink."
	case PlayabilityDeletedOrLost:
		return "Video đã bị xóa, không tồn tại hoặc kênh YouTube đã bị xóa/chấm dứt."
	case PlayabilityPrivate:
		return "Video đang ở chế độ riêng tư, không thể phát công khai trên WaveLink."
	case PlayabilityRestricted:
		return "Video bị giới hạn (độ tuổi, khu vực, bản quyền hoặc chưa phát sóng), không thể phát công khai trên WaveLink."
	case PlayabilityStreamFailed:
		return "Không thể trích xuất luồng âm thanh công khai để phát trên WaveLink."
	case PlayabilityBotCheck:
		return "YouTube yêu cầu xác minh máy chủ tạm thời, chưa xác nhận được luồng phát."
	default:
		return "Video YouTube không khả dụng để phát công khai trên WaveLink."
	}
}

// ExtractInnertubeErrorSubreason parses Innertube errorScreen JSON for subreason text and channel-membership offer markers.
func ExtractInnertubeErrorSubreason(rawErrorScreen json.RawMessage) (subreason string, hasMembershipOffer bool) {
	if len(rawErrorScreen) == 0 {
		return "", false
	}

	rawLower := strings.ToLower(string(rawErrorScreen))
	if strings.Contains(rawLower, "playerlegacydesktopypcofferrenderer") ||
		strings.Contains(rawLower, "ypctrailerrenderer") ||
		strings.Contains(rawLower, "sponsorships") ||
		strings.Contains(rawLower, "members-only") ||
		strings.Contains(rawLower, "members only") ||
		strings.Contains(rawLower, "hội viên") ||
		strings.Contains(rawLower, "thành viên của kênh") {
		hasMembershipOffer = true
	}

	var parsed struct {
		PlayerErrorMessageRenderer struct {
			Reason struct {
				SimpleText string `json:"simpleText"`
				Runs       []struct {
					Text string `json:"text"`
				} `json:"runs"`
			} `json:"reason"`
			Subreason struct {
				SimpleText string `json:"simpleText"`
				Runs       []struct {
					Text string `json:"text"`
				} `json:"runs"`
			} `json:"subreason"`
		} `json:"playerErrorMessageRenderer"`
	}
	var parts []string
	var unmarshalErr error
	if err := json.Unmarshal(rawErrorScreen, &parsed); err != nil {
		unmarshalErr = err
	} else {
		if s := strings.TrimSpace(parsed.PlayerErrorMessageRenderer.Reason.SimpleText); s != "" {
			parts = append(parts, s)
		}
		for _, r := range parsed.PlayerErrorMessageRenderer.Reason.Runs {
			if t := strings.TrimSpace(r.Text); t != "" {
				parts = append(parts, t)
			}
		}
		if s := strings.TrimSpace(parsed.PlayerErrorMessageRenderer.Subreason.SimpleText); s != "" {
			parts = append(parts, s)
		}
		for _, r := range parsed.PlayerErrorMessageRenderer.Subreason.Runs {
			if t := strings.TrimSpace(r.Text); t != "" {
				parts = append(parts, t)
			}
		}
	}

	joined := strings.TrimSpace(strings.Join(parts, " "))
	if strings.Contains(rawLower, "reload_page") && !strings.Contains(strings.ToLower(joined), "reload_page") {
		if joined == "" {
			joined = "RELOAD_PAGE"
		} else {
			joined = joined + " RELOAD_PAGE"
		}
	}
	if unmarshalErr != nil && joined == "" {
		return "", hasMembershipOffer
	}

	return joined, hasMembershipOffer
}

func containsAny(haystack string, needles ...string) bool {
	for _, n := range needles {
		if n != "" && strings.Contains(haystack, n) {
			return true
		}
	}
	return false
}

// ClassifyInnertubePlayability classifies Innertube playabilityStatus into public OK vs exact failure/inconclusive codes.
func ClassifyInnertubePlayability(
	status string,
	reason string,
	subreason string,
	hasMembershipOffer bool,
	isLiveContent bool,
	durationSec int,
) PlayabilityCheckResult {
	st := strings.ToUpper(strings.TrimSpace(status))
	rawReason := strings.TrimSpace(reason)
	if sub := strings.TrimSpace(subreason); sub != "" {
		if rawReason == "" {
			rawReason = sub
		} else if !strings.Contains(strings.ToLower(rawReason), strings.ToLower(sub)) {
			rawReason = rawReason + " - " + sub
		}
	}
	combined := strings.ToLower(rawReason)

	// 1. Channel Members-Only / Paywalled content
	if st == "MEMBERS_ONLY" || hasMembershipOffer || containsAny(combined,
		"members-only",
		"members only",
		"join this channel",
		"channel member",
		"hội viên",
		"thành viên của kênh",
		"tham gia kênh",
		"đặc quyền",
		"sponsorships",
		"exclusive perks",
		"paid content",
		"buy or rent",
		"mua hoặc thuê",
		"requires payment",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityMembersOnly,
			Message:   FormatPlayabilityMessage(PlayabilityMembersOnly),
			RawReason: rawReason,
		}
	}

	// 2. Private video
	if containsAny(combined,
		"private video",
		"this video is private",
		"video is private",
		"riêng tư",
		"granted access",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityPrivate,
			Message:   FormatPlayabilityMessage(PlayabilityPrivate),
			RawReason: rawReason,
		}
	}

	// 2b. Transient Innertube client-challenge / deprecated-client responses (must check BEFORE ERROR/RESTRICTED)
	if containsAny(combined,
		"reload_page",
		"cần tải lại trang",
		"page needs to be reloaded",
		"reload the page",
		"không còn được hỗ trợ trong ứng dụng",
		"not available on this app",
		"không có sẵn trên ứng dụng này",
		"phiên bản youtube mới nhất",
		"latest version of youtube",
	) {
		return PlayabilityCheckResult{
			Playable:     false,
			Code:         PlayabilityBotCheck,
			Message:      FormatPlayabilityMessage(PlayabilityBotCheck),
			RawReason:    rawReason,
			Inconclusive: true,
		}
	}

	// 3. Deleted video, copyright takedown, or terminated/deleted channel
	if st == "ERROR" || containsAny(combined,
		"video unavailable",
		"this video is unavailable",
		"no longer available",
		"has been removed",
		"removed by the uploader",
		"uploader has closed",
		"terminated",
		"account associated",
		"chấm dứt",
		"đã bị xóa",
		"không có sẵn",
		"không tồn tại",
		"copyright",
		"bản quyền",
		"deleted",
		"doesn't exist",
		"does not exist",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityDeletedOrLost,
			Message:   FormatPlayabilityMessage(PlayabilityDeletedOrLost),
			RawReason: rawReason,
		}
	}

	// 4. Temporary datacenter bot-check (inconclusive — do NOT treat as private/deleted)
	if st == "LOGIN_REQUIRED" && (containsAny(combined,
		"not a bot",
		"confirm you're not a bot",
		"confirm you’re not a bot",
		"rô-bốt",
		"robot",
	) || (containsAny(combined, "sign in to confirm", "đăng nhập để xác nhận") &&
		!containsAny(combined, "age", "độ tuổi", "tuổi", "private", "riêng tư", "member", "hội viên"))) {
		return PlayabilityCheckResult{
			Playable:     false,
			Code:         PlayabilityBotCheck,
			Message:      FormatPlayabilityMessage(PlayabilityBotCheck),
			RawReason:    rawReason,
			Inconclusive: true,
		}
	}

	// 5. Age, geo, premiere, or offline restrictions
	if st == "LIVE_STREAM_OFFLINE" || st == "AGE_CHECK_REQUIRED" || st == "CONTENT_CHECK_REQUIRED" ||
		containsAny(combined,
			"confirm your age",
			"age-restricted",
			"age restricted",
			"giới hạn độ tuổi",
			"not available in your country",
			"blocked it in your country",
			"blocked in your country",
			"premiere",
			"premieres in",
			"upcoming",
		) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityRestricted,
			Message:   FormatPlayabilityMessage(PlayabilityRestricted),
			RawReason: rawReason,
		}
	}

	// 6. Publicly playable
	if st == "OK" {
		if isLiveContent && durationSec <= 0 {
			return PlayabilityCheckResult{
				Playable:  false,
				Code:      PlayabilityRestricted,
				Message:   FormatPlayabilityMessage(PlayabilityRestricted),
				RawReason: "live stream has no VOD duration",
			}
		}
		return PlayabilityCheckResult{
			Playable: true,
			Code:     PlayabilityOK,
		}
	}

	// Any other UNPLAYABLE / LOGIN_REQUIRED / unknown non-OK status
	if st != "" {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityRestricted,
			Message:   FormatPlayabilityMessage(PlayabilityRestricted),
			RawReason: rawReason,
		}
	}

	return PlayabilityCheckResult{
		Playable:     false,
		Code:         PlayabilityStreamFailed,
		Message:      FormatPlayabilityMessage(PlayabilityStreamFailed),
		Inconclusive: true,
	}
}

// ClassifyExtractorError maps yt-dlp or stream extractor errors into structured playability codes.
func ClassifyExtractorError(err error) PlayabilityCheckResult {
	if err == nil {
		return PlayabilityCheckResult{Playable: true, Code: PlayabilityOK}
	}
	raw := strings.TrimSpace(err.Error())
	lower := strings.ToLower(raw)

	if containsAny(lower,
		"members-only",
		"members only",
		"join this channel",
		"channel member",
		"hội viên",
		"thành viên của kênh",
		"sponsorships",
		"available to this channel's members",
		"requires payment",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityMembersOnly,
			Message:   FormatPlayabilityMessage(PlayabilityMembersOnly),
			RawReason: raw,
		}
	}

	if containsAny(lower,
		"private video",
		"this video is private",
		"video is private",
		"riêng tư",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityPrivate,
			Message:   FormatPlayabilityMessage(PlayabilityPrivate),
			RawReason: raw,
		}
	}

	if containsAny(lower,
		"video unavailable",
		"no longer available",
		"has been removed",
		"removed by the uploader",
		"account associated",
		"terminated",
		"copyright",
		"does not exist",
		"doesn't exist",
		"not found",
		"404",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityDeletedOrLost,
			Message:   FormatPlayabilityMessage(PlayabilityDeletedOrLost),
			RawReason: raw,
		}
	}

	if containsAny(lower,
		"confirm your age",
		"age-restricted",
		"age restricted",
		"not available in your country",
		"blocked it in your country",
		"premiere",
		"live event will begin",
	) {
		return PlayabilityCheckResult{
			Playable:  false,
			Code:      PlayabilityRestricted,
			Message:   FormatPlayabilityMessage(PlayabilityRestricted),
			RawReason: raw,
		}
	}

	return PlayabilityCheckResult{
		Playable:  false,
		Code:      PlayabilityStreamFailed,
		Message:   FormatPlayabilityMessage(PlayabilityStreamFailed),
		RawReason: raw,
	}
}

// CheckYouTubePlayability probes Innertube profiles (and direct YouTube oEmbed fallback)
// to verify whether a YouTube video can be played publicly on WaveLink.
func CheckYouTubePlayability(ctx context.Context, videoID string) PlayabilityCheckResult {
	trimmedID := strings.TrimSpace(videoID)
	if !ValidateVideoID(trimmedID) {
		return PlayabilityCheckResult{
			Playable: false,
			Code:     PlayabilityDeletedOrLost,
			Message:  FormatPlayabilityMessage(PlayabilityDeletedOrLost),
		}
	}

	client := &http.Client{Timeout: 6 * time.Second}
	var lastResult PlayabilityCheckResult
	hasInconclusive := false

	for _, p := range innertubeProfiles {
		if ctx.Err() != nil {
			break
		}
		payload := innertubeClientPayload{VideoID: trimmedID}
		payload.Context.Client.ClientName = p.clientName
		payload.Context.Client.ClientVersion = p.clientVersion
		payload.Context.Client.AndroidSdkVersion = p.androidSDKVer
		payload.Context.Client.Hl = "vi"
		payload.Context.Client.Gl = "VN"

		bodyBytes, err := json.Marshal(payload)
		if err != nil {
			continue
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://www.youtube.com/youtubei/v1/player", bytes.NewReader(bodyBytes))
		if err != nil {
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", p.userAgent)

		resp, err := client.Do(req)
		if err != nil {
			continue
		}
		if resp.StatusCode != http.StatusOK {
			_ = resp.Body.Close()
			continue
		}

		var ir innertubePlayerResponse
		decErr := json.NewDecoder(resp.Body).Decode(&ir)
		_ = resp.Body.Close()
		if decErr != nil {
			continue
		}

		subreason, hasOffer := ExtractInnertubeErrorSubreason(ir.PlayabilityStatus.ErrorScreen)
		if len(ir.PlayabilityStatus.PaygatedQualitiesMetadata) > 0 {
			hasOffer = true
		}
		lengthSec := parseInnertubeLengthSeconds(ir)
		res := ClassifyInnertubePlayability(
			ir.PlayabilityStatus.Status,
			ir.PlayabilityStatus.Reason,
			subreason,
			hasOffer,
			ir.VideoDetails.IsLiveContent,
			lengthSec,
		)
		res.Title = strings.TrimSpace(ir.VideoDetails.Title)
		if res.Title == "" {
			res.Title = strings.TrimSpace(ir.Microformat.PlayerMicroformatRenderer.Title.SimpleText)
		}
		res.Author = strings.TrimSpace(ir.VideoDetails.Author)
		if res.Author == "" {
			res.Author = strings.TrimSpace(ir.Microformat.PlayerMicroformatRenderer.OwnerChannelName)
		}

		if res.Playable {
			return res
		}
		if !res.Inconclusive {
			return res
		}
		hasInconclusive = true
		lastResult = res
	}

	// Fallback check via direct YouTube oEmbed (accurately catches 404 deleted / 401-403 private without noembed stale cache)
	directURL := fmt.Sprintf("https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=%s&format=json", trimmedID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, directURL, nil)
	if err == nil {
		resp, doErr := client.Do(req)
		if doErr == nil {
			statusCode := resp.StatusCode
			var oe oEmbedResponse
			if statusCode == http.StatusOK {
				_ = json.NewDecoder(resp.Body).Decode(&oe)
			}
			_ = resp.Body.Close()

			if statusCode == http.StatusNotFound {
				return PlayabilityCheckResult{
					Playable:  false,
					Code:      PlayabilityDeletedOrLost,
					Message:   FormatPlayabilityMessage(PlayabilityDeletedOrLost),
					RawReason: "oembed 404",
				}
			}
			if statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden {
				return PlayabilityCheckResult{
					Playable:  false,
					Code:      PlayabilityPrivate,
					Message:   FormatPlayabilityMessage(PlayabilityPrivate),
					RawReason: fmt.Sprintf("oembed %d", statusCode),
				}
			}
			if statusCode == http.StatusOK && strings.TrimSpace(oe.Title) != "" {
				return PlayabilityCheckResult{
					Playable:     false,
					Code:         PlayabilityBotCheck,
					Message:      FormatPlayabilityMessage(PlayabilityBotCheck),
					Inconclusive: true,
					Title:        strings.TrimSpace(oe.Title),
					Author:       strings.TrimSpace(oe.AuthorName),
				}
			}
		}
	}

	if hasInconclusive {
		return lastResult
	}
	return PlayabilityCheckResult{
		Playable:     false,
		Code:         PlayabilityStreamFailed,
		Message:      FormatPlayabilityMessage(PlayabilityStreamFailed),
		Inconclusive: true,
	}
}
