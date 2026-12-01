package user

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"audio-app-backend/core/domain"
	"audio-app-backend/server/middleware"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupUserTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open sqlite memory db: %v", err)
	}
	if err := db.AutoMigrate(&domain.User{}); err != nil {
		t.Fatalf("failed to migrate user table: %v", err)
	}
	return db
}

func TestUpdateProfileCoverValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupUserTestDB(t)

	u := domain.User{
		Username: "cover_tester",
		Email:    "cover@test.com",
		Role:     domain.RoleUser,
	}
	if err := db.Create(&u).Error; err != nil {
		t.Fatalf("create user failed: %v", err)
	}

	secret := "test_user_secret_123"
	token, _ := middleware.GenerateToken(u, secret)

	r := gin.New()
	r.Use(middleware.SessionMiddleware(secret))
	h := NewHandler(db)
	h.RegisterRoutes(r.Group("/api/v1"))

	sendUpdate := func(cover string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]interface{}{"coverUrl": cover})
		req := httptest.NewRequest(http.MethodPut, "/api/v1/users/me", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}

	// 1. Valid HTTPS URL (>500 chars supported now)
	longURL := "https://cdn.example.com/wallpapers/" + strings.Repeat("a", 520) + ".jpg"
	if w := sendUpdate(longURL); w.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid long https URL, got %d: %s", w.Code, w.Body.String())
	}

	// 2. Valid small base64 raster image (<= 64 KB)
	smallBytes := make([]byte, 1024)
	smallDataURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString(smallBytes)
	if w := sendUpdate(smallDataURI); w.Code != http.StatusOK {
		t.Fatalf("expected 200 for <=64KB base64 image, got %d: %s", w.Code, w.Body.String())
	}

	var stored domain.User
	db.First(&stored, u.ID)
	if stored.CoverURL != smallDataURI {
		t.Fatalf("expected stored CoverURL to match smallDataURI")
	}

	// 3. Oversized base64 (> 64 KB decoded) rejected
	oversizeBytes := make([]byte, MaxImageBase64Bytes+1)
	oversizeDataURI := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(oversizeBytes)
	if w := sendUpdate(oversizeDataURI); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >64KB base64 image, got %d: %s", w.Code, w.Body.String())
	}

	// 4. SVG data URI and javascript: rejected
	svgURI := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte("<svg></svg>"))
	if w := sendUpdate(svgURI); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for svg data URI, got %d: %s", w.Code, w.Body.String())
	}
	if w := sendUpdate("javascript:alert(1)"); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for javascript: scheme, got %d: %s", w.Code, w.Body.String())
	}

	// 5. Empty string resets cover cleanly
	if w := sendUpdate(""); w.Code != http.StatusOK {
		t.Fatalf("expected 200 when clearing coverUrl, got %d: %s", w.Code, w.Body.String())
	}
	db.First(&stored, u.ID)
	if stored.CoverURL != "" {
		t.Fatalf("expected stored CoverURL to be cleared, got %q", stored.CoverURL)
	}
}
