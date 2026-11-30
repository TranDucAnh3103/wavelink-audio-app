package progress_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"audio-app-backend/core/domain"
	infraDB "audio-app-backend/infra/db"
	"audio-app-backend/modules/progress"

	"github.com/gin-gonic/gin"
)

func setupProgressTestEnv(t *testing.T) (*gin.Engine, domain.User, domain.Audio, domain.Episode) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	db, err := infraDB.InitDatabase("sqlite", ":memory:", false)
	if err != nil {
		t.Fatalf("failed to init sqlite db: %v", err)
	}
	sqlDB, _ := db.DB()
	if sqlDB != nil {
		sqlDB.SetMaxOpenConns(1)
		t.Cleanup(func() { _ = sqlDB.Close() })
	}

	if err := infraDB.AutoMigrate(db); err != nil {
		t.Fatalf("failed to migrate db: %v", err)
	}

	user := domain.User{
		Username:     "progresstester",
		Email:        "progress@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("failed to create user: %v", err)
	}

	audio := domain.Audio{
		YoutubeVideoID:       "progVid0001",
		YoutubeURL:           "https://www.youtube.com/watch?v=progVid0001",
		Title:                "Progress Guard Test Audio",
		Author:               "Author",
		TotalDurationSeconds: 14400,
		Status:               domain.StatusActive,
	}
	if err := db.Create(&audio).Error; err != nil {
		t.Fatalf("failed to create audio: %v", err)
	}

	ep := domain.Episode{
		AudioID:         audio.ID,
		EpisodeNumber:   1,
		Title:           "Tập 1",
		StartSeconds:    0,
		EndSeconds:      14400,
		DurationSeconds: 14400,
	}
	if err := db.Create(&ep).Error; err != nil {
		t.Fatalf("failed to create episode: %v", err)
	}

	r := gin.New()
	h := progress.NewHandler(db)
	api := r.Group("/api/v1")
	api.Use(func(c *gin.Context) {
		c.Set("userId", user.ID)
		c.Next()
	})
	api.PUT("/progress", h.UpdateProgress)
	api.PUT("/progress/batch", h.BatchUpdateProgress)
	api.GET("/progress/:audioId", h.GetLatestProgress)

	return r, user, audio, ep
}

func TestUpdateProgress_BlocksAccidentalZeroOverwriteWithoutForceReset(t *testing.T) {
	r, _, audio, ep := setupProgressTestEnv(t)

	// 1. Lưu mốc đang nghe dở 2450s
	body1, _ := json.Marshal(progress.UpdateProgressRequest{
		AudioID:         audio.ID,
		EpisodeID:       ep.ID,
		PositionSeconds: 2450,
		ProgressPercent: 17,
		Completed:       false,
	})
	req1 := httptest.NewRequest(http.MethodPut, "/api/v1/progress", bytes.NewReader(body1))
	req1.Header.Set("Content-Type", "application/json")
	w1 := httptest.NewRecorder()
	r.ServeHTTP(w1, req1)
	if w1.Code != http.StatusOK {
		t.Fatalf("expected 200 on initial progress update, got %d: %s", w1.Code, w1.Body.String())
	}

	// 2. Request lỗi / trễ gửi PositionSeconds=0 nhưng KHÔNG có forceReset -> phải giữ nguyên 2450s
	bodyZero, _ := json.Marshal(progress.UpdateProgressRequest{
		AudioID:         audio.ID,
		EpisodeID:       ep.ID,
		PositionSeconds: 0,
		ProgressPercent: 0,
		Completed:       false,
	})
	req2 := httptest.NewRequest(http.MethodPut, "/api/v1/progress", bytes.NewReader(bodyZero))
	req2.Header.Set("Content-Type", "application/json")
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, req2)
	if w2.Code != http.StatusOK {
		t.Fatalf("expected 200 on guarded zero update, got %d", w2.Code)
	}

	var resp2 struct {
		Data domain.ListeningProgress `json:"data"`
	}
	if err := json.Unmarshal(w2.Body.Bytes(), &resp2); err != nil {
		t.Fatalf("failed to decode resp2: %v", err)
	}
	if resp2.Data.PositionSeconds != 2450 {
		t.Fatalf("expected saved position 2450s to be preserved, got %d", resp2.Data.PositionSeconds)
	}

	// 3. BatchUpdateProgress gửi 0s không có forceReset cũng không được ghi đè 2450s
	batchBody, _ := json.Marshal(progress.BatchProgressRequest{
		Items: []progress.UpdateProgressRequest{
			{
				AudioID:         audio.ID,
				EpisodeID:       ep.ID,
				PositionSeconds: 0,
				ProgressPercent: 0,
			},
		},
	})
	reqBatch := httptest.NewRequest(http.MethodPut, "/api/v1/progress/batch", bytes.NewReader(batchBody))
	reqBatch.Header.Set("Content-Type", "application/json")
	wBatch := httptest.NewRecorder()
	r.ServeHTTP(wBatch, reqBatch)
	if wBatch.Code != http.StatusOK {
		t.Fatalf("expected 200 on batch update, got %d", wBatch.Code)
	}

	// 4. Request có ForceReset=true chủ đích -> cho phép reset về 0
	bodyForce, _ := json.Marshal(progress.UpdateProgressRequest{
		AudioID:         audio.ID,
		EpisodeID:       ep.ID,
		PositionSeconds: 0,
		ProgressPercent: 0,
		Completed:       false,
		ForceReset:      true,
	})
	req3 := httptest.NewRequest(http.MethodPut, "/api/v1/progress", bytes.NewReader(bodyForce))
	req3.Header.Set("Content-Type", "application/json")
	w3 := httptest.NewRecorder()
	r.ServeHTTP(w3, req3)
	if w3.Code != http.StatusOK {
		t.Fatalf("expected 200 on forced reset update, got %d", w3.Code)
	}

	var resp3 struct {
		Data domain.ListeningProgress `json:"data"`
	}
	if err := json.Unmarshal(w3.Body.Bytes(), &resp3); err != nil {
		t.Fatalf("failed to decode resp3: %v", err)
	}
	if resp3.Data.PositionSeconds != 0 {
		t.Fatalf("expected forced reset to save 0s, got %d", resp3.Data.PositionSeconds)
	}
}
