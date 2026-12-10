package logic_test

import (
	"encoding/json"
	"testing"
	"time"

	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupLogicTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&domain.User{}, &domain.UserEntitlement{}, &domain.SystemSetting{}, &domain.MembershipOrder{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	logic.InvalidateVIPPlanPolicyCache()
	t.Cleanup(func() { logic.InvalidateVIPPlanPolicyCache() })
	return db
}

func TestVIPPlanEntitlements_StackingDynamicFeaturesAndConsume(t *testing.T) {
	db := setupLogicTestDB(t)
	now := time.Now().UTC()

	user := domain.User{
		Username:     "vip_v2_user",
		Email:        "vipv2@test.local",
		Role:         domain.RoleVIP,
		Membership:   domain.MembershipVIP,
		VipExpiresAt: func() *time.Time { exp := now.Add(30 * 24 * time.Hour); return &exp }(),
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}

	// 1. Activate VIP_1M -> 1000 YT sync quota
	p1m := logic.DefaultPolicyForPlan("VIP_1M", 30)
	if err := logic.ActivateUserEntitlement(db, user.ID, p1m, nil, nil, *user.VipExpiresAt); err != nil {
		t.Fatalf("activate VIP_1M: %v", err)
	}

	acc := logic.ResolveUserVIPAccess(db, user)
	if !acc.IsActive || acc.PlanID != "VIP_1M" || acc.YTSyncQuota != 1000 || acc.YTSyncRemaining != 1000 {
		t.Fatalf("unexpected VIP_1M access: %+v", acc)
	}
	if !acc.HasFeature(domain.FeatureYtSync) || !acc.HasFeature(domain.FeatureVipAudio) {
		t.Fatalf("expected VIP_1M to have yt_sync and vip_audio")
	}

	// 2. Consume 1 credit and test 15s idempotency cooldown for same bucket
	acc2, allowed, code, _ := logic.ConsumeYouTubeSync(db, user, 101, 120)
	if !allowed || code != "" || acc2.YTSyncUsed != 1 || acc2.YTSyncRemaining != 999 {
		t.Fatalf("expected 1 consumed, got allowed=%v code=%s used=%d rem=%d", allowed, code, acc2.YTSyncUsed, acc2.YTSyncRemaining)
	}
	accIdem, allowedIdem, _, _ := logic.ConsumeYouTubeSync(db, user, 101, 122) // same 5s bucket
	if !allowedIdem || accIdem.YTSyncUsed != 1 {
		t.Fatalf("expected idempotent repeat within 5s bucket not to double-charge, got used=%d", accIdem.YTSyncUsed)
	}

	// 3. Upgrade to VIP_3M -> remaining (999) + 5000 = 5999
	p3m := logic.DefaultPolicyForPlan("VIP_3M", 90)
	newExp := now.Add(120 * 24 * time.Hour)
	if err := logic.ActivateUserEntitlement(db, user.ID, p3m, nil, nil, newExp); err != nil {
		t.Fatalf("upgrade VIP_3M: %v", err)
	}
	acc3 := logic.ResolveUserVIPAccess(db, user)
	if acc3.PlanID != "VIP_3M" || acc3.YTSyncQuota != 5999 || acc3.YTSyncUsed != 0 {
		t.Fatalf("expected stacked quota 5999, got %+v", acc3)
	}

	// 4. Dynamic plan tag update by admin immediately removes yt_sync from VIP_3M users
	rawPkgs, _ := json.Marshal([]logic.VIPPlanPolicy{
		{
			ID:           "VIP_3M",
			Name:         "Gói 3 Tháng",
			DurationDays: 90,
			Features:     []string{domain.FeatureVipAudio, domain.FeatureVipBadge},
			YTSyncLimit:  5000,
		},
	})
	db.Create(&domain.SystemSetting{Key: "vip_packages", Value: string(rawPkgs), UpdatedAt: now})
	logic.InvalidateVIPPlanPolicyCache()

	acc4 := logic.ResolveUserVIPAccess(db, user)
	if acc4.HasFeature(domain.FeatureYtSync) {
		t.Fatalf("expected dynamic removal of yt_sync tag to apply immediately")
	}
	if ok, denyCode, _ := acc4.CanUseYouTubeSync(); ok || denyCode != "FEATURE_DISABLED" {
		t.Fatalf("expected FEATURE_DISABLED, got ok=%v code=%s", ok, denyCode)
	}

	// 5. Upgrade to VIP_1Y -> unlimited (-1)
	logic.InvalidateVIPPlanPolicyCache()
	db.Where("`key` = ?", "vip_packages").Delete(&domain.SystemSetting{})
	p1y := logic.DefaultPolicyForPlan("VIP_1Y", 365)
	if err := logic.ActivateUserEntitlement(db, user.ID, p1y, nil, nil, now.Add(485*24*time.Hour)); err != nil {
		t.Fatalf("upgrade VIP_1Y: %v", err)
	}
	acc5 := logic.ResolveUserVIPAccess(db, user)
	if !acc5.YTSyncUnlimited || acc5.YTSyncQuota != -1 {
		t.Fatalf("expected VIP_1Y unlimited, got %+v", acc5)
	}

	// 6. Quota exhaustion check
	zero := 0
	pLimit1 := logic.VIPPlanPolicy{ID: "VIP_1M", Name: "Gói 1 Tháng", DurationDays: 30, Features: []string{domain.FeatureYtSync}, YTSyncLimit: 1}
	// Clear entitlement first so unlimited doesn't stick
	_ = logic.ClearUserEntitlement(db, user.ID)
	one := 1
	_ = logic.ActivateUserEntitlement(db, user.ID, pLimit1, nil, &one, newExp)
	_, okFirst, _, _ := logic.ConsumeYouTubeSync(db, user, 202, 10)
	if !okFirst {
		t.Fatalf("expected first sync with quota=1 to succeed")
	}
	_, okSecond, errCode, _ := logic.ConsumeYouTubeSync(db, user, 203, 50)
	if okSecond || errCode != "YT_SYNC_QUOTA_EXCEEDED" {
		t.Fatalf("expected YT_SYNC_QUOTA_EXCEEDED on second sync, got ok=%v code=%s (zero=%d)", okSecond, errCode, zero)
	}
}

func TestEvaluateEpisodeAccess_FreeLimits(t *testing.T) {
	freeUser := domain.User{ID: 10, Role: domain.RoleUser, Membership: domain.MembershipFree}
	freeAccess := logic.ResolvedVIPAccess{IsActive: false}
	vipAccess := logic.ResolvedVIPAccess{
		IsActive:   true,
		FeatureSet: map[string]bool{domain.FeatureVipAudio: true},
	}

	// Case A: freeEpisodesCount = 0 -> even Ep 1 is VIP & locked (not free preview!)
	zero := 0
	audio0 := domain.Audio{IsVIPOnly: true, FreeEpisodesCount: &zero}
	ep1 := domain.Episode{EpisodeNumber: 1, IsVIP: true}
	ev0 := logic.EvaluateEpisodeAccess(freeUser, freeAccess, audio0, ep1)
	if !ev0.IsVip || ev0.IsFreePreview || !ev0.IsLocked {
		t.Fatalf("expected ep1 with free=0 to be VIP+Locked+notFreePreview, got %+v", ev0)
	}

	// Case B: freeEpisodesCount = 3 -> Ep 1, 2, 3 are free preview, Ep 4 is VIP+locked
	three := 3
	audio3 := domain.Audio{IsVIPOnly: true, FreeEpisodesCount: &three}
	ep2 := domain.Episode{EpisodeNumber: 2, IsVIP: false}
	ep3 := domain.Episode{EpisodeNumber: 3, IsVIP: false}
	ep4 := domain.Episode{EpisodeNumber: 4, IsVIP: true}
	for _, ep := range []domain.Episode{ep2, ep3} {
		ev := logic.EvaluateEpisodeAccess(freeUser, freeAccess, audio3, ep)
		if ev.IsVip || !ev.IsFreePreview || ev.IsLocked {
			t.Fatalf("expected ep%d with free=3 to be FreePreview+Unlocked, got %+v", ep.EpisodeNumber, ev)
		}
	}
	ev4Free := logic.EvaluateEpisodeAccess(freeUser, freeAccess, audio3, ep4)
	if !ev4Free.IsVip || ev4Free.IsFreePreview || !ev4Free.IsLocked {
		t.Fatalf("expected ep4 for free user to be VIP+Locked, got %+v", ev4Free)
	}
	ev4Vip := logic.EvaluateEpisodeAccess(freeUser, vipAccess, audio3, ep4)
	if !ev4Vip.IsVip || ev4Vip.IsLocked {
		t.Fatalf("expected ep4 for VIP user with vip_audio to be VIP+Unlocked, got %+v", ev4Vip)
	}
}
