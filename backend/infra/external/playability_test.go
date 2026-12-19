package external_test

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"audio-app-backend/infra/external"
)

func TestClassifyInnertubePlayability_CoversPublicAndBlockedCases(t *testing.T) {
	cases := []struct {
		name         string
		status       string
		reason       string
		subreason    string
		hasOffer     bool
		isLive       bool
		durationSec  int
		wantPlayable bool
		wantCode     string
		wantInconc   bool
	}{
		{
			name:         "public vod OK",
			status:       "OK",
			durationSec:  3600,
			wantPlayable: true,
			wantCode:     external.PlayabilityOK,
		},
		{
			name:         "members only English",
			status:       "UNPLAYABLE",
			reason:       "Join this channel to get access to members-only content like this video, and other exclusive perks.",
			wantPlayable: false,
			wantCode:     external.PlayabilityMembersOnly,
		},
		{
			name:         "members only Vietnamese",
			status:       "UNPLAYABLE",
			reason:       "Video này chỉ dành cho hội viên của kênh.",
			wantPlayable: false,
			wantCode:     external.PlayabilityMembersOnly,
		},
		{
			name:         "members only via YPC offer errorScreen",
			status:       "UNPLAYABLE",
			reason:       "Không thể phát",
			hasOffer:     true,
			wantPlayable: false,
			wantCode:     external.PlayabilityMembersOnly,
		},
		{
			name:         "generic unavailable video needs confirmation",
			status:       "ERROR",
			reason:       "Video unavailable",
			wantPlayable: false,
			wantCode:     external.PlayabilityStreamFailed,
			wantInconc:   true,
		},
		{
			name:         "public video with a paid quality offer",
			status:       "OK",
			hasOffer:     true,
			wantPlayable: true,
			wantCode:     external.PlayabilityOK,
		},
		{
			name:         "terminated channel",
			status:       "ERROR",
			reason:       "This video is no longer available because the YouTube account associated with this video has been terminated.",
			wantPlayable: false,
			wantCode:     external.PlayabilityDeletedOrLost,
		},
		{
			name:         "copyright takedown",
			status:       "UNPLAYABLE",
			reason:       "This video is no longer available due to a copyright claim.",
			wantPlayable: false,
			wantCode:     external.PlayabilityDeletedOrLost,
		},
		{
			name:         "private video",
			status:       "LOGIN_REQUIRED",
			reason:       "This video is private.",
			wantPlayable: false,
			wantCode:     external.PlayabilityPrivate,
		},
		{
			name:         "age restricted",
			status:       "LOGIN_REQUIRED",
			reason:       "Sign in to confirm your age",
			wantPlayable: false,
			wantCode:     external.PlayabilityRestricted,
		},
		{
			name:         "geo blocked",
			status:       "UNPLAYABLE",
			reason:       "The uploader has not made this video available in your country.",
			wantPlayable: false,
			wantCode:     external.PlayabilityRestricted,
		},
		{
			name:         "live stream offline",
			status:       "LIVE_STREAM_OFFLINE",
			reason:       "Premieres in 2 hours",
			wantPlayable: false,
			wantCode:     external.PlayabilityRestricted,
			wantInconc:   true,
		},
		{
			name:         "datacenter bot check inconclusive",
			status:       "LOGIN_REQUIRED",
			reason:       "Sign in to confirm you’re not a bot",
			wantPlayable: false,
			wantCode:     external.PlayabilityBotCheck,
			wantInconc:   true,
		},
		{
			name:         "reload page client challenge inconclusive",
			status:       "UNPLAYABLE",
			reason:       "Cần tải lại trang này.",
			subreason:    "RELOAD_PAGE",
			wantPlayable: false,
			wantCode:     external.PlayabilityBotCheck,
			wantInconc:   true,
		},
		{
			name:         "unsupported client app error inconclusive",
			status:       "ERROR",
			reason:       "YouTube không còn được hỗ trợ trong ứng dụng hoặc thiết bị này.",
			wantPlayable: false,
			wantCode:     external.PlayabilityBotCheck,
			wantInconc:   true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := external.ClassifyInnertubePlayability(tc.status, tc.reason, tc.subreason, tc.hasOffer, tc.isLive, tc.durationSec)
			if got.Playable != tc.wantPlayable {
				t.Fatalf("Playable = %v, want %v (got=%+v)", got.Playable, tc.wantPlayable, got)
			}
			if got.Code != tc.wantCode {
				t.Fatalf("Code = %q, want %q (got=%+v)", got.Code, tc.wantCode, got)
			}
			if got.Inconclusive != tc.wantInconc {
				t.Fatalf("Inconclusive = %v, want %v", got.Inconclusive, tc.wantInconc)
			}
		})
	}
}

func TestExtractInnertubeErrorSubreason_DetectsMembershipOffer(t *testing.T) {
	raw := json.RawMessage(`{
		"playerLegacyDesktopYpcOfferRenderer": {"itemTitle": "Hội viên"},
		"playerErrorMessageRenderer": {
			"subreason": {"runs": [{"text": "Tham gia kênh để xem nội dung dành cho hội viên."}]}
		}
	}`)
	sub, hasOffer := external.ExtractInnertubeErrorSubreason(raw)
	if !hasOffer {
		t.Fatalf("expected hasMembershipOffer=true")
	}
	if sub == "" {
		t.Fatalf("expected extracted subreason text")
	}
}

func TestExtractInnertubeErrorSubreason_DetectsReloadSignal(t *testing.T) {
	raw := json.RawMessage(`{
		"playerErrorMessageRenderer": {
			"reason": {"simpleText": "Cần tải lại trang này."},
			"proceedButton": {
				"buttonRenderer": {
					"command": {
						"signalAction": {"signal": "RELOAD_PAGE"}
					}
				}
			}
		}
	}`)
	sub, hasOffer := external.ExtractInnertubeErrorSubreason(raw)
	if hasOffer {
		t.Fatalf("expected hasMembershipOffer=false")
	}
	if sub == "" || !strings.Contains(sub, "RELOAD_PAGE") {
		t.Fatalf("expected subreason to include RELOAD_PAGE, got %q", sub)
	}
}

func TestClassifyExtractorError_MapsStderrReasons(t *testing.T) {
	if r := external.ClassifyExtractorError(errors.New("ERROR: [youtube] xyz: Join this channel to get access to members-only content")); r.Code != external.PlayabilityMembersOnly {
		t.Fatalf("expected MEMBERS_ONLY, got %s", r.Code)
	}
	if r := external.ClassifyExtractorError(errors.New("ERROR: [youtube] xyz: Video unavailable. This video has been removed by the uploader")); r.Code != external.PlayabilityDeletedOrLost {
		t.Fatalf("expected DELETED_OR_LOST, got %s", r.Code)
	}
	if r := external.ClassifyExtractorError(errors.New("ERROR: [youtube] xyz: Private video. Sign in if you've been granted access")); r.Code != external.PlayabilityPrivate {
		t.Fatalf("expected PRIVATE, got %s", r.Code)
	}
	if r := external.ClassifyExtractorError(errors.New("ERROR: [youtube] xyz: This video is not available in your country")); r.Code != external.PlayabilityRestricted {
		t.Fatalf("expected RESTRICTED, got %s", r.Code)
	}
	for _, reason := range []string{"yt-dlp timeout", "yt-dlp binary not found", "unable to download player API: HTTP Error 404"} {
		if r := external.ClassifyExtractorError(errors.New(reason)); r.Code != external.PlayabilityStreamFailed || !r.Inconclusive {
			t.Fatalf("expected inconclusive STREAM_FAILED for %q, got %+v", reason, r)
		}
	}
}
