package logic

import (
	"fmt"
	"time"

	"audio-app-backend/core/domain"
)

const (
	MaxFreeImportsPerDay = 5
	DefaultApkArm64URL   = "https://drive.google.com/file/d/1tvU3PUScK7fw4jBoEocfgmWZVlZ7_aFk/view?usp=drive_link"
	DefaultApkAllCpuURL  = "https://drive.google.com/file/d/1CZCrG-hRacRNlmGjr-NwdJirc_AYGnS4/view?usp=drive_link"
)

// DefaultSiteConfig returns fallback runtime operational defaults.
func DefaultSiteConfig() domain.SiteConfig {
	return domain.SiteConfig{
		FreeImportDailyLimit: MaxFreeImportsPerDay,
		AllowUserImport:      true,
		AllowGuestChat:       true,
		MaintenanceMode:      false,
		MaintenanceMessage:   "",
		ApkArm64Url:          DefaultApkArm64URL,
		ApkAllCpuUrl:         DefaultApkAllCpuURL,
	}
}

// IsActiveVIPOrAdmin kiểm tra quyền Admin hoặc VIP đang còn hạn sử dụng
func IsActiveVIPOrAdmin(user domain.User) bool {
	if user.Role == domain.RoleAdmin {
		return true
	}
	if user.Role == domain.RoleVIP || user.Membership == domain.MembershipVIP {
		if user.VipExpiresAt != nil && time.Now().UTC().After(*user.VipExpiresAt) {
			return false
		}
		return true
	}
	return false
}

// CanImportYouTube kiểm tra quyền nhập link YouTube theo cấp bậc người dùng
func CanImportYouTube(user domain.User, todayImportCount int) (bool, string) {
	return CanImportYouTubeWithConfig(user, todayImportCount, DefaultSiteConfig())
}

// CanImportYouTubeWithConfig kiểm tra quyền nhập link YouTube theo cấu hình hệ thống động
func CanImportYouTubeWithConfig(user domain.User, todayImportCount int, cfg domain.SiteConfig) (bool, string) {
	if IsActiveVIPOrAdmin(user) {
		return true, ""
	}
	return canImportNonVIP(user, todayImportCount, cfg)
}

// CanImportYouTubeWithAccess kiểm tra quyền nhập link YouTube có xét thẻ RBAC unlimited_import của gói VIP.
func CanImportYouTubeWithAccess(user domain.User, access ResolvedVIPAccess, todayImportCount int, cfg domain.SiteConfig) (bool, string) {
	if access.IsAdmin || access.HasFeature(domain.FeatureUnlimitedImport) {
		return true, ""
	}
	return canImportNonVIP(user, todayImportCount, cfg)
}

func canImportNonVIP(user domain.User, todayImportCount int, cfg domain.SiteConfig) (bool, string) {
	if user.IsGuest || user.Role == domain.RoleGuest {
		return false, "Khách vãng lai không thể nhập link. Vui lòng đăng nhập hoặc nâng cấp tài khoản."
	}

	if !cfg.AllowUserImport {
		return false, "Tính năng tự nhập link YouTube hiện đang tạm đóng đối với tài khoản thường."
	}

	limit := cfg.FreeImportDailyLimit
	if limit <= 0 {
		limit = MaxFreeImportsPerDay
	}

	// Tài khoản thường (FREE)
	if todayImportCount >= limit {
		return false, fmt.Sprintf("Bạn đã dùng hết lượt nhập link miễn phí hôm nay (%d lượt/ngày). Vui lòng nâng cấp VIP để không giới hạn.", limit)
	}

	return true, ""
}

// CanAccessAudio kiểm tra quyền truy cập truyện (Cho phép tất cả người dùng kể cả khách vãng lai vào xem và nghe thử tập 1)
func CanAccessAudio(user domain.User, audio domain.Audio) (bool, string) {
	return true, ""
}

// EpisodeAccessResult là nguồn sự thật duy nhất (Single Source of Truth) về quyền truy cập từng tập VIP.
type EpisodeAccessResult struct {
	IsVip         bool
	IsFreePreview bool
	IsLocked      bool
	Reason        string
}

// EvaluateEpisodeAccess tính toán đồng nhất trạng thái VIP, Nghe thử miễn phí và Khóa VIP của một tập.
func EvaluateEpisodeAccess(user domain.User, access ResolvedVIPAccess, audio domain.Audio, episode domain.Episode) EpisodeAccessResult {
	if !audio.IsVIPOnly && !episode.IsVIP {
		return EpisodeAccessResult{IsVip: false, IsFreePreview: false, IsLocked: false}
	}

	freeCount := 1
	if audio.FreeEpisodesCount != nil {
		freeCount = *audio.FreeEpisodesCount
	}
	if freeCount < 0 {
		freeCount = 0
	}

	var isFreePreview bool
	var isVipEp bool
	if audio.IsVIPOnly {
		isFreePreview = freeCount > 0 && episode.EpisodeNumber <= freeCount && !episode.IsVIP
		isVipEp = !isFreePreview
	} else {
		isVipEp = episode.IsVIP
		isFreePreview = false
	}

	if !isVipEp {
		return EpisodeAccessResult{IsVip: false, IsFreePreview: isFreePreview, IsLocked: false}
	}

	if access.HasFeature(domain.FeatureVipAudio) {
		return EpisodeAccessResult{IsVip: true, IsFreePreview: false, IsLocked: false}
	}

	reason := "Tập VIP chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để tiếp tục nghe."
	if user.IsGuest || user.Role == domain.RoleGuest || user.ID == 0 {
		reason = "Tập VIP chỉ dành cho thành viên. Vui lòng đăng nhập để tiếp tục nghe."
	}
	return EpisodeAccessResult{
		IsVip:         true,
		IsFreePreview: false,
		IsLocked:      true,
		Reason:        reason,
	}
}

// CanAccessEpisode kiểm tra quyền nghe từng tập audio (tập 1..freeCount miễn phí nghe thử, các tập sau khóa nếu là VIP)
func CanAccessEpisode(user domain.User, audio domain.Audio, episode domain.Episode) (bool, string) {
	if !audio.IsVIPOnly && !episode.IsVIP {
		return true, ""
	}

	if IsActiveVIPOrAdmin(user) {
		return true, ""
	}

	// Số tập miễn phí nghe thử (mặc định là 1 nếu nil, nếu set = 0 thì khóa toàn bộ)
	freeCount := 1
	if audio.FreeEpisodesCount != nil {
		freeCount = *audio.FreeEpisodesCount
	}

	// Nếu tập nằm trong số tập cho phép nghe thử miễn phí
	if freeCount > 0 && episode.EpisodeNumber <= freeCount && !episode.IsVIP {
		return true, ""
	}

	// Các tập VIP yêu cầu tài khoản thành viên
	if user.IsGuest || user.Role == domain.RoleGuest || user.ID == 0 {
		return false, "Tập VIP chỉ dành cho thành viên. Vui lòng đăng nhập để tiếp tục nghe."
	}

	return false, "Tập VIP chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để tiếp tục nghe."
}

// CanManageContent kiểm tra quyền chỉnh sửa audio, tập, phân mục
func CanManageContent(user domain.User) bool {
	return user.Role == domain.RoleAdmin
}

// CanManageUsers kiểm tra quyền phân hạng tài khoản, cấp VIP
func CanManageUsers(user domain.User) bool {
	return user.Role == domain.RoleAdmin
}
