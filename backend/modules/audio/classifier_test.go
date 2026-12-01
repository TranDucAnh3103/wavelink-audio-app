package audio_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"
	infraDB "audio-app-backend/infra/db"
	"audio-app-backend/modules/audio"

	"github.com/gin-gonic/gin"
)

func TestClassifierEndpointsAndResolveOrCreateTags(t *testing.T) {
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

	catTienHiep := domain.Category{Name: "Tiên Hiệp", Slug: "tien-hiep"}
	catDoThi := domain.Category{Name: "Đô Thị", Slug: "do-thi"}
	db.Create(&catTienHiep)
	db.Create(&catDoThi)

	existingTag := domain.Tag{Name: "Vô Địch Lưu", Slug: "vo-dich-luu"}
	db.Create(&existingTag)

	// 1. ResolveOrCreateTags reuses existing tag on lowercase/different accent spacing and creates missing tags
	resolved, err := audio.ResolveOrCreateTags(db, []string{"vô địch lưu", "#Hệ Thống", "hệ thống", "Thần Hào"})
	if err != nil {
		t.Fatalf("ResolveOrCreateTags failed: %v", err)
	}
	if len(resolved) != 3 {
		t.Fatalf("expected 3 unique resolved tags, got %d", len(resolved))
	}
	if resolved[0].ID != existingTag.ID {
		t.Fatalf("expected existing tag ID %d to be reused, got %d", existingTag.ID, resolved[0].ID)
	}

	var totalTags int64
	db.Model(&domain.Tag{}).Count(&totalTags)
	if totalTags != 3 {
		t.Fatalf("expected 3 total tags in DB, got %d", totalTags)
	}

	// 2. Test POST /api/v1/audios/classify and POST /api/v1/audios/:id/reclassify
	adminUser := domain.User{Username: "admincls", Email: "admincls@test.local", Role: domain.RoleAdmin}
	db.Create(&adminUser)

	story := domain.Audio{
		YoutubeVideoID:       "clsVid00001",
		YoutubeURL:           "https://www.youtube.com/watch?v=clsVid00001",
		Title:                "Đô Thị Thần Hào: Trọng Sinh Vả Mặt Tổng Tài Full",
		Description:          "Bị khinh thường ở rể kiếp trước, main trọng sinh kiếm tỷ phú thần hào hài hước #thanhao #vamat",
		CategoryID:           catTienHiep.ID, // intentionally wrong initial category
		TotalDurationSeconds: 16 * 3600,
		Status:               domain.StatusActive,
	}
	db.Create(&story)

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("userID", adminUser.ID)
		c.Set("role", domain.RoleAdmin)
		c.Next()
	})
	h := audio.NewHandler(db)
	r.POST("/api/v1/audios/classify", h.ClassifyAudioMetadata)
	r.POST("/api/v1/audios/:id/reclassify", h.ReclassifyAudio)

	clsBody, _ := json.Marshal(map[string]interface{}{
		"title":           story.Title,
		"description":     story.Description,
		"durationSeconds": story.TotalDurationSeconds,
	})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/audios/classify", bytes.NewReader(clsBody))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("classify returned %d: %s", w.Code, w.Body.String())
	}
	var clsResp struct {
		Data logic.ClassificationResult `json:"data"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &clsResp)
	if clsResp.Data.CategoryID != catDoThi.ID {
		t.Fatalf("expected Đô Thị (%d), got %d (%s)", catDoThi.ID, clsResp.Data.CategoryID, clsResp.Data.CategoryName)
	}
	if len(clsResp.Data.Tags) < logic.MinAutoTags || len(clsResp.Data.Tags) > logic.MaxAutoTags {
		t.Fatalf("expected 3..12 classified tags, got %d", len(clsResp.Data.Tags))
	}

	// Trigger ReclassifyAudio endpoint
	reReq := httptest.NewRequest(http.MethodPost, "/api/v1/audios/1/reclassify", bytes.NewReader([]byte(`{}`)))
	reReq.Header.Set("Content-Type", "application/json")
	reW := httptest.NewRecorder()
	r.ServeHTTP(reW, reReq)

	if reW.Code != http.StatusOK {
		t.Fatalf("reclassify returned %d: %s", reW.Code, reW.Body.String())
	}

	var refreshed domain.Audio
	db.Preload("Tags").First(&refreshed, story.ID)
	if refreshed.CategoryID != catDoThi.ID {
		t.Fatalf("expected audio CategoryID updated to Đô Thị (%d), got %d", catDoThi.ID, refreshed.CategoryID)
	}
	if len(refreshed.Tags) < logic.MinAutoTags || len(refreshed.Tags) > logic.MaxAutoTags {
		t.Fatalf("expected 3..12 persisted audio tags in DB, got %d", len(refreshed.Tags))
	}
}
