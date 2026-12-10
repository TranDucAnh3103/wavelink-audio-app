package domain

import (
	"encoding/json"
	"strings"
)

// VIP RBAC Feature Keys (executable entitlements)
const (
	FeatureVipAudio        = "vip_audio"
	FeatureUnlimitedImport = "unlimited_import"
	FeatureYtSync          = "yt_sync"
	FeatureVipBadge        = "vip_badge"
	FeaturePrioritySupport = "priority_support"

	QuotaKeyYtSync = "yt_sync"
)

// VIPFeatureMeta describes an executable VIP feature tag configurable by admins.
type VIPFeatureMeta struct {
	Key         string `json:"key"`
	Label       string `json:"label"`
	Description string `json:"description"`
}

// AllVIPFeatures returns the canonical list of executable VIP feature tags.
func AllVIPFeatures() []VIPFeatureMeta {
	return []VIPFeatureMeta{
		{
			Key:         FeatureVipAudio,
			Label:       "Nghe truyện VIP",
			Description: "Mở khóa toàn bộ tập và truyện độc quyền VIP",
		},
		{
			Key:         FeatureUnlimitedImport,
			Label:       "Import không giới hạn",
			Description: "Không giới hạn số lượt nhập link YouTube mỗi ngày",
		},
		{
			Key:         FeatureYtSync,
			Label:       "Đồng bộ YouTube 2 chiều",
			Description: "Đồng bộ mốc giờ nghe giữa YouTube & WaveLink và mở YouTube đúng giây đang nghe",
		},
		{
			Key:         FeatureVipBadge,
			Label:       "Huy hiệu VIP",
			Description: "Hiển thị huy hiệu hội viên VIP trên hồ sơ, cộng đồng và bảng xếp hạng",
		},
		{
			Key:         FeaturePrioritySupport,
			Label:       "Hỗ trợ ưu tiên",
			Description: "Ưu tiên xử lý phiếu hỗ trợ và phản hồi kỹ thuật",
		},
	}
}

var validFeatureKeySet = map[string]bool{
	FeatureVipAudio:        true,
	FeatureUnlimitedImport: true,
	FeatureYtSync:          true,
	FeatureVipBadge:        true,
	FeaturePrioritySupport: true,
}

// IsValidVIPFeatureKey reports whether key is a recognized VIP RBAC feature key.
func IsValidVIPFeatureKey(key string) bool {
	return validFeatureKeySet[strings.TrimSpace(strings.ToLower(key))]
}

// SanitizeFeatureKeys normalizes, deduplicates, and filters feature keys to valid RBAC keys.
func SanitizeFeatureKeys(keys []string) []string {
	if len(keys) == 0 {
		return []string{}
	}
	seen := make(map[string]bool, len(keys))
	out := make([]string, 0, len(keys))
	for _, raw := range keys {
		k := strings.TrimSpace(strings.ToLower(raw))
		if !validFeatureKeySet[k] || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, k)
	}
	return out
}

// QuotaBucket represents a single countable quota stored inside UserEntitlement.QuotasJSON.
// Limit == -1 means unlimited; Limit == 0 means locked/none; Limit > 0 is a hard cap.
type QuotaBucket struct {
	Limit int `json:"limit"`
	Used  int `json:"used"`
}

// UserQuotas maps quota keys (e.g. "yt_sync") to their bucket.
type UserQuotas map[string]QuotaBucket

// ParseQuotasJSON decodes quotas_json safely.
func ParseQuotasJSON(raw string) UserQuotas {
	out := make(UserQuotas)
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return out
	}
	_ = json.Unmarshal([]byte(trimmed), &out)
	if out == nil {
		return make(UserQuotas)
	}
	return out
}

// MarshalQuotasJSON encodes UserQuotas cleanly.
func MarshalQuotasJSON(q UserQuotas) string {
	if len(q) == 0 {
		return "{}"
	}
	b, err := json.Marshal(q)
	if err != nil {
		return "{}"
	}
	return string(b)
}

// ParseFeaturesJSON decodes custom_features JSON array safely.
func ParseFeaturesJSON(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	var list []string
	if err := json.Unmarshal([]byte(trimmed), &list); err != nil {
		return nil
	}
	return SanitizeFeatureKeys(list)
}

// MarshalFeaturesJSON encodes a sanitized feature key list.
func MarshalFeaturesJSON(keys []string) string {
	clean := SanitizeFeatureKeys(keys)
	if len(clean) == 0 {
		return ""
	}
	b, err := json.Marshal(clean)
	if err != nil {
		return ""
	}
	return string(b)
}
