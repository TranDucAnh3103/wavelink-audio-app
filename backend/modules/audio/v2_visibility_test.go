package audio_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"audio-app-backend/core/domain"
	infraDB "audio-app-backend/infra/db"
	"audio-app-backend/modules/audio"
	"audio-app-backend/server/middleware"

	"github.com/gin-gonic/gin"
)

func TestAudioVisibilityAndOwnerControls_V2(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := infraDB.InitDatabase("sqlite", ":memory:", false)
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	sqlDB, _ := db.DB()
	if sqlDB != nil {
		sqlDB.SetMaxOpenConns(1)
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := infraDB.AutoMigrate(db); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	owner := domain.User{Username: "owner_v2", Email: "owner@test.local", Role: domain.RoleUser, Membership: domain.MembershipFree}
	other := domain.User{Username: "other_v2", Email: "other@test.local", Role: domain.RoleUser, Membership: domain.MembershipFree}
	admin := domain.User{Username: "admin_v2", Email: "admin@test.local", Role: domain.RoleAdmin, Membership: domain.MembershipVIP}
	db.Create(&owner)
	db.Create(&other)
	db.Create(&admin)

	secret := "vis-secret"
	ownerTok, _ := middleware.GenerateToken(owner, secret)
	otherTok, _ := middleware.GenerateToken(other, secret)

	free3 := 3
	aPublic := domain.Audio{YoutubeVideoID: "pubVid01", YoutubeURL: "https://youtube.com/watch?v=pubVid01", Title: "Public Audio", Status: domain.StatusActive, CreatedBy: owner.ID, TotalDurationSeconds: 1000, IsVIPOnly: true, FreeEpisodesCount: &free3}
	aPrivate := domain.Audio{YoutubeVideoID: "privVid01", YoutubeURL: "https://youtube.com/watch?v=privVid01", Title: "Private Audio", Status: domain.StatusPrivate, CreatedBy: owner.ID, TotalDurationSeconds: 1000}
	aHidden := domain.Audio{YoutubeVideoID: "hidVid01", YoutubeURL: "https://youtube.com/watch?v=hidVid01", Title: "Admin Hidden Audio", Status: domain.StatusHidden, CreatedBy: owner.ID, TotalDurationSeconds: 1000}
	db.Create(&aPublic)
	db.Create(&aPrivate)
	db.Create(&aHidden)

	for i := 1; i <= 4; i++ {
		db.Create(&domain.Episode{
			AudioID:       aPublic.ID,
			EpisodeNumber: i,
			Title:         fmt.Sprintf("Tập %d", i),
			StartSeconds:  (i - 1) * 250,
			EndSeconds:    i * 250,
			DurationSeconds: 250,
			IsVIP:         i > 3,
		})
	}

	r := gin.New()
	middleware.SetAuthDB(db)
	r.Use(middleware.SessionMiddleware(secret))
	audio.NewHandler(db).RegisterRoutes(r.Group("/api/v1"))

	// 1. Public list sees only ACTIVE
	wPub := httptest.NewRecorder()
	reqPub := httptest.NewRequest(http.MethodGet, "/api/v1/audios", nil)
	reqPub.Header.Set("Authorization", "Bearer "+otherTok)
	r.ServeHTTP(wPub, reqPub)
	var listPub struct {
		Data []domain.Audio `json:"data"`
	}
	_ = json.Unmarshal(wPub.Body.Bytes(), &listPub)
	if len(listPub.Data) != 1 || listPub.Data[0].ID != aPublic.ID {
		t.Fatalf("expected only ACTIVE audio in public list, got %+v", listPub.Data)
	}

	// 2. Owner status=my sees ACTIVE + PRIVATE, NOT HIDDEN
	wMy := httptest.NewRecorder()
	reqMy := httptest.NewRequest(http.MethodGet, "/api/v1/audios?status=my", nil)
	reqMy.Header.Set("Authorization", "Bearer "+ownerTok)
	r.ServeHTTP(wMy, reqMy)
	var listMy struct {
		Data []domain.Audio `json:"data"`
	}
	_ = json.Unmarshal(wMy.Body.Bytes(), &listMy)
	if len(listMy.Data) != 2 {
		t.Fatalf("expected owner Của tôi to see ACTIVE + PRIVATE (2), got %d", len(listMy.Data))
	}

	// 3. Other user cannot view PRIVATE or HIDDEN audio detail
	for _, targetID := range []uint{aPrivate.ID, aHidden.ID} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/audios/%d", targetID), nil)
		req.Header.Set("Authorization", "Bearer "+otherTok)
		r.ServeHTTP(w, req)
		if w.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for unauthorized private/hidden audio %d, got %d", targetID, w.Code)
		}
	}

	// 4. GetAudioByID returns exact IsFreePreview & IsLocked for freeEpisodesCount=3
	wDet := httptest.NewRecorder()
	reqDet := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/audios/%d", aPublic.ID), nil)
	reqDet.Header.Set("Authorization", "Bearer "+otherTok)
	r.ServeHTTP(wDet, reqDet)
	var detResp struct {
		Data domain.Audio `json:"data"`
	}
	_ = json.Unmarshal(wDet.Body.Bytes(), &detResp)
	if len(detResp.Data.Episodes) != 4 {
		t.Fatalf("expected 4 episodes, got %d", len(detResp.Data.Episodes))
	}
	if !detResp.Data.Episodes[2].IsFreePreview || detResp.Data.Episodes[2].IsLocked {
		t.Fatalf("expected ep3 to be free preview & unlocked, got %+v", detResp.Data.Episodes[2])
	}
	if detResp.Data.Episodes[3].IsFreePreview || !detResp.Data.Episodes[3].IsLocked || !detResp.Data.Episodes[3].IsVIP {
		t.Fatalf("expected ep4 to be VIP+Locked, got %+v", detResp.Data.Episodes[3])
	}

	// 5. Owner cannot edit ADMIN-HIDDEN audio status back to ACTIVE
	wHid := httptest.NewRecorder()
	reqHid := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/v1/audios/%d", aHidden.ID), strings.NewReader(`{"status":"ACTIVE"}`))
	reqHid.Header.Set("Authorization", "Bearer "+ownerTok)
	reqHid.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wHid, reqHid)
	if wHid.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when owner tries to unhide admin-hidden audio, got %d", wHid.Code)
	}

	// 6. Owner CAN delete own audio, other user CANNOT
	wDelOther := httptest.NewRecorder()
	reqDelOther := httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/v1/audios/%d", aPrivate.ID), nil)
	reqDelOther.Header.Set("Authorization", "Bearer "+otherTok)
	r.ServeHTTP(wDelOther, reqDelOther)
	if wDelOther.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when non-owner deletes audio, got %d", wDelOther.Code)
	}

	wDelOwner := httptest.NewRecorder()
	reqDelOwner := httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/v1/audios/%d", aPrivate.ID), nil)
	reqDelOwner.Header.Set("Authorization", "Bearer "+ownerTok)
	r.ServeHTTP(wDelOwner, reqDelOwner)
	if wDelOwner.Code != http.StatusOK {
		t.Fatalf("expected 200 when owner deletes own audio, got %d (%s)", wDelOwner.Code, wDelOwner.Body.String())
	}
}
