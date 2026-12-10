package progress_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"audio-app-backend/core/domain"
	infraDB "audio-app-backend/infra/db"
	"audio-app-backend/modules/progress"
	"audio-app-backend/server/middleware"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestProgressCompleteAllAndRemoveHistory_ZeroBloat(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := infraDB.AutoMigrate(db); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	user := domain.User{Username: "prog_v2", Email: "progv2@test.local", Role: domain.RoleUser, Membership: domain.MembershipFree}
	db.Create(&user)

	audio := domain.Audio{YoutubeVideoID: "progV201", YoutubeURL: "https://youtube.com/watch?v=progV201", Title: "Multi Ep Story", TotalDurationSeconds: 10000}
	db.Create(&audio)
	for i := 1; i <= 5; i++ {
		db.Create(&domain.Episode{AudioID: audio.ID, EpisodeNumber: i, Title: "Tập", StartSeconds: 0, EndSeconds: 2000, DurationSeconds: 2000})
	}
	db.Create(&domain.ListeningProgress{UserID: user.ID, AudioID: audio.ID, EpisodeID: 1, PositionSeconds: 500, DurationSeconds: 2000, ProgressPercent: 25})
	db.Create(&domain.ListeningHistory{UserID: user.ID, AudioID: audio.ID, EpisodeID: 1, DurationListened: 500})

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("userID", user.ID)
		c.Set("userRole", user.Role)
		c.Next()
	})
	progress.NewHandler(db).RegisterRoutes(r.Group("/api/v1"))
	_ = middleware.GetCurrentUserID

	// 1. Mark entire story completed -> inserts ONLY 1 row in user_audio_states, ZERO new listening_progress rows
	wComp := httptest.NewRecorder()
	reqComp := httptest.NewRequest(http.MethodPost, "/api/v1/progress/1/complete", bytes.NewReader([]byte(`{"completed":true}`)))
	reqComp.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wComp, reqComp)
	if wComp.Code != http.StatusOK {
		t.Fatalf("expected 200 on complete, got %d (%s)", wComp.Code, wComp.Body.String())
	}

	var stateCount, progCount int64
	db.Model(&domain.UserAudioState{}).Where("user_id = ? AND audio_id = ? AND completed_all = ?", user.ID, audio.ID, true).Count(&stateCount)
	db.Model(&domain.ListeningProgress{}).Where("user_id = ? AND audio_id = ?", user.ID, audio.ID).Count(&progCount)
	if stateCount != 1 || progCount != 1 {
		t.Fatalf("expected 1 user_audio_state row and 1 existing listening_progress row (no bloat), got state=%d prog=%d", stateCount, progCount)
	}

	// 2. Delete progress + history -> cleans all 3 tables for (user, audio)
	wDel := httptest.NewRecorder()
	reqDel := httptest.NewRequest(http.MethodDelete, "/api/v1/progress/1", nil)
	r.ServeHTTP(wDel, reqDel)
	if wDel.Code != http.StatusOK {
		t.Fatalf("expected 200 on delete progress/history, got %d", wDel.Code)
	}

	var histCount int64
	db.Model(&domain.UserAudioState{}).Where("user_id = ? AND audio_id = ?", user.ID, audio.ID).Count(&stateCount)
	db.Model(&domain.ListeningProgress{}).Where("user_id = ? AND audio_id = ?", user.ID, audio.ID).Count(&progCount)
	db.Model(&domain.ListeningHistory{}).Where("user_id = ? AND audio_id = ?", user.ID, audio.ID).Count(&histCount)
	if stateCount != 0 || progCount != 0 || histCount != 0 {
		t.Fatalf("expected all user listening rows deleted, got state=%d prog=%d hist=%d", stateCount, progCount, histCount)
	}
}
