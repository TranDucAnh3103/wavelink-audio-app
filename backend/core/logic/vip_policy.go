package logic

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"audio-app-backend/core/domain"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// VIPPlanPolicy defines executable RBAC features and quotas for a VIP package.
type VIPPlanPolicy struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	DurationDays int      `json:"durationDays"`
	Features     []string `json:"features"`
	YTSyncLimit  int      `json:"ytSyncLimit"` // -1 = unlimited, 0 = none, >0 = quota
}

// DefaultVIPPlanPolicies returns the canonical 3-tier VIP RBAC policies.
func DefaultVIPPlanPolicies() []VIPPlanPolicy {
	return []VIPPlanPolicy{
		{
			ID:           "VIP_1M",
			Name:         "Gói 1 Tháng",
			DurationDays: 30,
			Features: []string{
				domain.FeatureVipAudio,
				domain.FeatureUnlimitedImport,
				domain.FeatureYtSync,
				domain.FeatureVipBadge,
			},
			YTSyncLimit: 1000,
		},
		{
			ID:           "VIP_3M",
			Name:         "Gói 3 Tháng",
			DurationDays: 90,
			Features: []string{
				domain.FeatureVipAudio,
				domain.FeatureUnlimitedImport,
				domain.FeatureYtSync,
				domain.FeatureVipBadge,
				domain.FeaturePrioritySupport,
			},
			YTSyncLimit: 5000,
		},
		{
			ID:           "VIP_1Y",
			Name:         "Gói 1 Năm",
			DurationDays: 365,
			Features: []string{
				domain.FeatureVipAudio,
				domain.FeatureUnlimitedImport,
				domain.FeatureYtSync,
				domain.FeatureVipBadge,
				domain.FeaturePrioritySupport,
			},
			YTSyncLimit: -1,
		},
	}
}

// DefaultPolicyForPlan returns the default policy for a given plan ID or duration.
func DefaultPolicyForPlan(planID string, durationDays int) VIPPlanPolicy {
	upper := strings.ToUpper(strings.TrimSpace(planID))
	for _, p := range DefaultVIPPlanPolicies() {
		if p.ID == upper {
			return p
		}
	}
	switch {
	case durationDays >= 360:
		p := DefaultVIPPlanPolicies()[2]
		if upper != "" {
			p.ID = upper
		}
		p.DurationDays = durationDays
		return p
	case durationDays >= 85:
		p := DefaultVIPPlanPolicies()[1]
		if upper != "" {
			p.ID = upper
		}
		p.DurationDays = durationDays
		return p
	default:
		p := DefaultVIPPlanPolicies()[0]
		if upper != "" {
			p.ID = upper
		}
		if durationDays > 0 {
			p.DurationDays = durationDays
		}
		return p
	}
}

// NormalizeVIPPlanPolicy fills missing RBAC fields on legacy/partial stored packages.
func NormalizeVIPPlanPolicy(p VIPPlanPolicy) VIPPlanPolicy {
	def := DefaultPolicyForPlan(p.ID, p.DurationDays)
	p.ID = strings.ToUpper(strings.TrimSpace(p.ID))
	if p.ID == "" {
		p.ID = def.ID
	}
	if strings.TrimSpace(p.Name) == "" {
		p.Name = def.Name
	}
	if p.DurationDays <= 0 {
		p.DurationDays = def.DurationDays
	}
	if p.Features == nil {
		p.Features = append([]string(nil), def.Features...)
	} else {
		p.Features = domain.SanitizeFeatureKeys(p.Features)
	}
	// If legacy JSON had no ytSyncLimit field, json.Unmarshal leaves 0.
	// Only keep 0 if yt_sync feature is explicitly disabled; otherwise apply tier default when yt_sync is enabled.
	hasYtSync := false
	for _, f := range p.Features {
		if f == domain.FeatureYtSync {
			hasYtSync = true
			break
		}
	}
	if !hasYtSync {
		p.YTSyncLimit = 0
	} else if p.YTSyncLimit < -1 {
		p.YTSyncLimit = def.YTSyncLimit
	}
	return p
}

const vipPlanPolicyCacheTTL = 30 * time.Second

var (
	vipPlanMu        sync.RWMutex
	vipPlanCachedAt  time.Time
	vipPlanCachedDB  *gorm.DB
	vipPlanCachedMap map[string]VIPPlanPolicy

	ytSyncIdemMu    sync.Mutex
	ytSyncIdemCache = make(map[string]time.Time)
)

// InvalidateVIPPlanPolicyCache clears the cached VIP plan policies immediately after admin edits.
func InvalidateVIPPlanPolicyCache() {
	vipPlanMu.Lock()
	vipPlanCachedAt = time.Time{}
	vipPlanCachedDB = nil
	vipPlanCachedMap = nil
	vipPlanMu.Unlock()
}

type storedVIPPackageRaw struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	DurationDays int      `json:"durationDays"`
	Features     []string `json:"features"`
	YTSyncLimit  *int     `json:"ytSyncLimit"`
}

// GetVIPPlanPolicyMap returns cached plan policies keyed by uppercase plan ID.
func GetVIPPlanPolicyMap(db *gorm.DB) map[string]VIPPlanPolicy {
	vipPlanMu.RLock()
	if db != nil && vipPlanCachedDB == db && vipPlanCachedMap != nil && time.Since(vipPlanCachedAt) < vipPlanPolicyCacheTTL {
		out := make(map[string]VIPPlanPolicy, len(vipPlanCachedMap))
		for k, v := range vipPlanCachedMap {
			out[k] = v
		}
		vipPlanMu.RUnlock()
		return out
	}
	vipPlanMu.RUnlock()

	result := make(map[string]VIPPlanPolicy)
	for _, def := range DefaultVIPPlanPolicies() {
		result[def.ID] = def
	}

	if db != nil {
		var s domain.SystemSetting
		if err := db.Session(&gorm.Session{}).Where("`key` = ?", "vip_packages").Take(&s).Error; err == nil && strings.TrimSpace(s.Value) != "" {
			var rawList []storedVIPPackageRaw
			if err := json.Unmarshal([]byte(s.Value), &rawList); err == nil && len(rawList) > 0 {
				customMap := make(map[string]VIPPlanPolicy, len(rawList))
				for _, r := range rawList {
					def := DefaultPolicyForPlan(r.ID, r.DurationDays)
					limit := def.YTSyncLimit
					if r.YTSyncLimit != nil {
						limit = *r.YTSyncLimit
					}
					norm := NormalizeVIPPlanPolicy(VIPPlanPolicy{
						ID:           r.ID,
						Name:         r.Name,
						DurationDays: r.DurationDays,
						Features:     r.Features,
						YTSyncLimit:  limit,
					})
					customMap[norm.ID] = norm
				}
				result = customMap
			}
		}
	}

	vipPlanMu.Lock()
	vipPlanCachedDB = db
	vipPlanCachedMap = result
	vipPlanCachedAt = time.Now()
	vipPlanMu.Unlock()

	copyOut := make(map[string]VIPPlanPolicy, len(result))
	for k, v := range result {
		copyOut[k] = v
	}
	return copyOut
}

// ResolvedVIPAccess represents a user's effective RBAC VIP permissions and quota counters.
type ResolvedVIPAccess struct {
	IsActive        bool
	IsAdmin         bool
	PlanID          string
	PlanName        string
	Features        []string
	FeatureSet      map[string]bool
	YTSyncQuota     int
	YTSyncUsed      int
	YTSyncRemaining int
	YTSyncUnlimited bool
	ActivatedAt     *time.Time
	ExpiresAt       *time.Time
}

// HasFeature checks if the user currently holds the executable RBAC feature key.
func (r ResolvedVIPAccess) HasFeature(key string) bool {
	if r.IsAdmin {
		return true
	}
	if !r.IsActive || r.FeatureSet == nil {
		return false
	}
	return r.FeatureSet[key]
}

// CanUseYouTubeSync checks RBAC feature tag + remaining YouTube sync quota.
func (r ResolvedVIPAccess) CanUseYouTubeSync() (bool, string, string) {
	if r.IsAdmin {
		return true, "", ""
	}
	if !r.IsActive {
		return false, "VIP_REQUIRED", "Tính năng đồng bộ YouTube 2 chiều chỉ dành cho thành viên VIP."
	}
	if !r.HasFeature(domain.FeatureYtSync) {
		return false, "FEATURE_DISABLED", "Gói VIP hiện tại của bạn chưa bao gồm quyền đồng bộ YouTube."
	}
	if r.YTSyncUnlimited || r.YTSyncQuota == -1 {
		return true, "", ""
	}
	if r.YTSyncQuota <= 0 || r.YTSyncUsed >= r.YTSyncQuota {
		return false, "YT_SYNC_QUOTA_EXCEEDED", fmt.Sprintf("Bạn đã sử dụng hết %d/%d lượt đồng bộ YouTube của gói hiện tại. Hãy nâng cấp gói cao hơn để tiếp tục.", r.YTSyncUsed, r.YTSyncQuota)
	}
	return true, "", ""
}

// ResolveUserVIPAccess resolves dynamic plan features + per-user entitlement quotas.
func ResolveUserVIPAccess(db *gorm.DB, user domain.User) ResolvedVIPAccess {
	allFeatures := make([]string, 0, 5)
	for _, f := range domain.AllVIPFeatures() {
		allFeatures = append(allFeatures, f.Key)
	}

	if user.Role == domain.RoleAdmin {
		fset := make(map[string]bool, len(allFeatures))
		for _, k := range allFeatures {
			fset[k] = true
		}
		return ResolvedVIPAccess{
			IsActive:        true,
			IsAdmin:         true,
			PlanID:          "ADMIN",
			PlanName:        "Quản trị viên",
			Features:        allFeatures,
			FeatureSet:      fset,
			YTSyncQuota:     -1,
			YTSyncUsed:      0,
			YTSyncRemaining: -1,
			YTSyncUnlimited: true,
		}
	}

	if !IsActiveVIPOrAdmin(user) || user.ID == 0 {
		return ResolvedVIPAccess{
			IsActive:   false,
			PlanID:     "FREE",
			PlanName:   "Miễn phí",
			Features:   []string{},
			FeatureSet: map[string]bool{},
		}
	}

	planMap := GetVIPPlanPolicyMap(db)
	var ent domain.UserEntitlement
	hasEnt := false
	if db != nil {
		if err := db.Where("user_id = ?", user.ID).Take(&ent).Error; err == nil {
			hasEnt = true
		}
	}

	planID := ""
	if hasEnt {
		planID = strings.ToUpper(strings.TrimSpace(ent.PlanID))
	}

	// Legacy VIP user without entitlement row yet: infer from latest PAID order or default VIP_1M.
	if !hasEnt && db != nil {
		var latestOrder domain.MembershipOrder
		if err := db.Where("user_id = ? AND status = 'PAID'", user.ID).Order("paid_at DESC, created_at DESC").First(&latestOrder).Error; err == nil {
			planID = strings.ToUpper(strings.TrimSpace(latestOrder.PackageID))
		}
	}
	if planID == "" {
		planID = "VIP_1M"
	}

	policy, ok := planMap[planID]
	if !ok && planID != "CUSTOM" {
		policy = DefaultPolicyForPlan(planID, 30)
	}

	var features []string
	if hasEnt && strings.TrimSpace(ent.CustomFeatures) != "" {
		features = domain.ParseFeaturesJSON(ent.CustomFeatures)
	} else {
		features = append([]string(nil), policy.Features...)
	}
	features = domain.SanitizeFeatureKeys(features)

	fset := make(map[string]bool, len(features))
	for _, k := range features {
		fset[k] = true
	}

	planName := policy.Name
	if planID == "CUSTOM" || strings.TrimSpace(planName) == "" {
		if planID == "CUSTOM" {
			planName = "VIP Tùy chỉnh"
		} else {
			planName = DefaultPolicyForPlan(planID, 30).Name
		}
	}

	ytQuota := policy.YTSyncLimit
	ytUsed := 0
	if hasEnt {
		quotas := domain.ParseQuotasJSON(ent.QuotasJSON)
		if b, exists := quotas[domain.QuotaKeyYtSync]; exists {
			ytQuota = b.Limit
			ytUsed = b.Used
		}
	}
	if !fset[domain.FeatureYtSync] {
		ytQuota = 0
	}

	unlimited := ytQuota == -1
	remaining := 0
	if unlimited {
		remaining = -1
	} else if ytQuota > 0 {
		remaining = ytQuota - ytUsed
		if remaining < 0 {
			remaining = 0
		}
	}

	expiresAt := user.VipExpiresAt
	if expiresAt == nil && hasEnt {
		expiresAt = ent.ExpiresAt
	}

	return ResolvedVIPAccess{
		IsActive:        true,
		IsAdmin:         false,
		PlanID:          planID,
		PlanName:        planName,
		Features:        features,
		FeatureSet:      fset,
		YTSyncQuota:     ytQuota,
		YTSyncUsed:      ytUsed,
		YTSyncRemaining: remaining,
		YTSyncUnlimited: unlimited,
		ActivatedAt:     ent.ActivatedAt,
		ExpiresAt:       expiresAt,
	}
}

// ActivateUserEntitlement writes or upgrades a user's compact VIP entitlement record inside tx.
func ActivateUserEntitlement(
	tx *gorm.DB,
	userID uint,
	plan VIPPlanPolicy,
	customFeatures []string,
	overrideYTSyncLimit *int,
	newExpiry time.Time,
) error {
	if tx == nil || userID == 0 {
		return nil
	}

	now := time.Now().UTC()
	norm := NormalizeVIPPlanPolicy(plan)
	planID := norm.ID
	if planID == "" {
		planID = "CUSTOM"
	}

	var existing domain.UserEntitlement
	hasExisting := tx.Where("user_id = ?", userID).Take(&existing).Error == nil
	stillActive := hasExisting && existing.ExpiresAt != nil && existing.ExpiresAt.After(now)

	prevQuotas := domain.ParseQuotasJSON(existing.QuotasJSON)
	prevYt := prevQuotas[domain.QuotaKeyYtSync]

	targetLimit := norm.YTSyncLimit
	if overrideYTSyncLimit != nil {
		targetLimit = *overrideYTSyncLimit
	}

	finalLimit := targetLimit
	if targetLimit == -1 {
		finalLimit = -1
	} else if stillActive {
		if prevYt.Limit == -1 && overrideYTSyncLimit == nil {
			finalLimit = -1
		} else if prevYt.Limit > 0 {
			rem := prevYt.Limit - prevYt.Used
			if rem < 0 {
				rem = 0
			}
			finalLimit = rem + targetLimit
		}
	}

	prevQuotas[domain.QuotaKeyYtSync] = domain.QuotaBucket{
		Limit: finalLimit,
		Used:  0,
	}

	customFeaturesJSON := ""
	if len(customFeatures) > 0 {
		customFeaturesJSON = domain.MarshalFeaturesJSON(customFeatures)
	}

	activatedAt := now
	if stillActive && existing.ActivatedAt != nil {
		activatedAt = *existing.ActivatedAt
	}

	ent := domain.UserEntitlement{
		UserID:         userID,
		PlanID:         planID,
		CustomFeatures: customFeaturesJSON,
		QuotasJSON:     domain.MarshalQuotasJSON(prevQuotas),
		ActivatedAt:    &activatedAt,
		ExpiresAt:      &newExpiry,
		UpdatedAt:      now,
	}

	return tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "user_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"plan_id",
			"custom_features",
			"quotas_json",
			"activated_at",
			"expires_at",
			"updated_at",
		}),
	}).Create(&ent).Error
}

// ClearUserEntitlement removes the entitlement row when VIP expires or is revoked.
func ClearUserEntitlement(tx *gorm.DB, userID uint) error {
	if tx == nil || userID == 0 {
		return nil
	}
	return tx.Where("user_id = ?", userID).Delete(&domain.UserEntitlement{}).Error
}

// ConsumeYouTubeSync verifies VIP RBAC + quota and atomically increments yt_sync.used.
// A 15-second idempotency window keyed by (userID, audioID, 5s-bucket) prevents double-charging on F5/double-clicks.
func ConsumeYouTubeSync(db *gorm.DB, user domain.User, audioID uint, targetSeconds int) (ResolvedVIPAccess, bool, string, string) {
	access := ResolveUserVIPAccess(db, user)
	allowed, code, msg := access.CanUseYouTubeSync()
	if !allowed {
		return access, false, code, msg
	}

	if targetSeconds < 0 {
		targetSeconds = 0
	}
	idemKey := fmt.Sprintf("%d:%d:%d", user.ID, audioID, targetSeconds/5)
	now := time.Now().UTC()

	ytSyncIdemMu.Lock()
	if exp, ok := ytSyncIdemCache[idemKey]; ok && now.Before(exp) {
		ytSyncIdemMu.Unlock()
		return access, true, "", ""
	}
	// Lazy sweep if map grows
	if len(ytSyncIdemCache) > 512 {
		for k, exp := range ytSyncIdemCache {
			if now.After(exp) {
				delete(ytSyncIdemCache, k)
			}
		}
	}
	ytSyncIdemMu.Unlock()

	if access.IsAdmin || db == nil {
		ytSyncIdemMu.Lock()
		ytSyncIdemCache[idemKey] = now.Add(15 * time.Second)
		ytSyncIdemMu.Unlock()
		return access, true, "", ""
	}

	var deniedCode, deniedMsg string
	err := db.Transaction(func(tx *gorm.DB) error {
		var ent domain.UserEntitlement
		if err := tx.Where("user_id = ?", user.ID).Take(&ent).Error; err != nil {
			// Legacy VIP user without entitlement row: initialize lazily from resolved access
			exp := user.VipExpiresAt
			act := now
			quotas := domain.UserQuotas{
				domain.QuotaKeyYtSync: {Limit: access.YTSyncQuota, Used: 0},
			}
			ent = domain.UserEntitlement{
				UserID:      user.ID,
				PlanID:      access.PlanID,
				QuotasJSON:  domain.MarshalQuotasJSON(quotas),
				ActivatedAt: &act,
				ExpiresAt:   exp,
				UpdatedAt:   now,
			}
			if err := tx.Create(&ent).Error; err != nil {
				return err
			}
		}

		quotas := domain.ParseQuotasJSON(ent.QuotasJSON)
		bucket, exists := quotas[domain.QuotaKeyYtSync]
		if !exists {
			bucket = domain.QuotaBucket{Limit: access.YTSyncQuota, Used: 0}
		}

		if bucket.Limit != -1 {
			if bucket.Limit <= 0 || bucket.Used >= bucket.Limit {
				deniedCode = "YT_SYNC_QUOTA_EXCEEDED"
				deniedMsg = fmt.Sprintf("Bạn đã sử dụng hết %d/%d lượt đồng bộ YouTube của gói hiện tại. Hãy nâng cấp gói cao hơn để tiếp tục.", bucket.Used, bucket.Limit)
				return nil
			}
		}

		bucket.Used++
		quotas[domain.QuotaKeyYtSync] = bucket
		return tx.Model(&domain.UserEntitlement{}).
			Where("user_id = ?", user.ID).
			Updates(map[string]interface{}{
				"quotas_json": domain.MarshalQuotasJSON(quotas),
				"updated_at":  now,
			}).Error
	})
	if err != nil {
		return access, false, "INTERNAL_ERROR", "Không thể ghi nhận lượt đồng bộ YouTube lúc này."
	}
	if deniedCode != "" {
		refreshed := ResolveUserVIPAccess(db, user)
		return refreshed, false, deniedCode, deniedMsg
	}

	ytSyncIdemMu.Lock()
	ytSyncIdemCache[idemKey] = now.Add(15 * time.Second)
	ytSyncIdemMu.Unlock()

	refreshed := ResolveUserVIPAccess(db, user)
	return refreshed, true, "", ""
}
