package audio_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"audio-app-backend/core/domain"
	infraDB "audio-app-backend/infra/db"
	"audio-app-backend/modules/audio"

	"github.com/gin-gonic/gin"
)

func TestListAudios_FieldsLiteOmitsDescriptionAndResolvesNextResumeEpisode(t *testing.T) {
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
		Username:     "litetester",
		Email:        "lite@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("failed to create user: %v", err)
	}

	item := domain.Audio{
		YoutubeVideoID:       "liteVid0001",
		YoutubeURL:           "https://www.youtube.com/watch?v=liteVid0001",
		Title:                "Lite Payload Test Audio",
		Description:          "Very long description that must be omitted in fields=lite responses",
		Author:               "Author",
		TotalDurationSeconds: 10800,
		Status:               domain.StatusActive,
	}
	if err := db.Create(&item).Error; err != nil {
		t.Fatalf("failed to create audio: %v", err)
	}

	var eps []domain.Episode
	for n := 1; n <= 3; n++ {
		ep := domain.Episode{
			AudioID:         item.ID,
			EpisodeNumber:   n,
			Title:           "Tập",
			StartSeconds:    (n - 1) * 3600,
			EndSeconds:      n * 3600,
			DurationSeconds: 3600,
		}
		if err := db.Create(&ep).Error; err != nil {
			t.Fatalf("failed to create ep %d: %v", n, err)
		}
		eps = append(eps, ep)
	}

	// Mark Episode 1 as completed so resume state should advance to Episode 2
	prog := domain.ListeningProgress{
		UserID:          user.ID,
		AudioID:         item.ID,
		EpisodeID:       eps[0].ID,
		PositionSeconds: 3600,
		DurationSeconds: 3600,
		ProgressPercent: 100,
		Completed:       true,
		UpdatedAt:       time.Now().UTC(),
	}
	if err := db.Create(&prog).Error; err != nil {
		t.Fatalf("failed to seed progress: %v", err)
	}

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("userID", user.ID)
		c.Next()
	})
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios", h.ListAudios)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios?fields=lite&page=1&limit=12", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var env struct {
		Success bool                     `json:"success"`
		Data    []map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(env.Data) != 1 {
		t.Fatalf("expected 1 audio, got %d", len(env.Data))
	}

	got := env.Data[0]
	if desc, _ := got["description"].(string); desc != "" {
		t.Fatalf("expected empty description in fields=lite, got %q", desc)
	}
	if totalEps := int(got["totalEpisodes"].(float64)); totalEps != 3 {
		t.Fatalf("expected totalEpisodes=3, got %d", totalEps)
	}
	if curEp := int(got["currentEpisodeNumber"].(float64)); curEp != 2 {
		t.Fatalf("expected currentEpisodeNumber=2 after completing ep 1, got %d", curEp)
	}
	episodesField, _ := got["episodes"].([]interface{})
	if len(episodesField) != 1 {
		t.Fatalf("expected only 1 active episode returned in fields=lite, got %d", len(episodesField))
	}
}

func TestListAudios_FieldsCatalogReturnsLightweightSummaryForAllAudios(t *testing.T) {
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

	cat := domain.Category{Name: "Huyền Huyễn", Slug: "huyen-huyen"}
	if err := db.Create(&cat).Error; err != nil {
		t.Fatalf("failed to create category: %v", err)
	}

	for i := 1; i <= 3; i++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("catVid%04d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=catVid%04d", i),
			Title:                fmt.Sprintf("Truyện Dài Tập - Phần %d", i),
			Description:          "Very long description omitted in catalog mode",
			Author:               "Tác Giả A",
			CategoryID:           cat.ID,
			TotalDurationSeconds: 14400,
			Status:               domain.StatusActive,
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create audio %d: %v", i, err)
		}
		for epNum := 1; epNum <= 2; epNum++ {
			_ = db.Create(&domain.Episode{
				AudioID:         a.ID,
				EpisodeNumber:   epNum,
				Title:           fmt.Sprintf("Tập %d", epNum),
				StartSeconds:    (epNum - 1) * 7200,
				EndSeconds:      epNum * 7200,
				DurationSeconds: 7200,
			}).Error
		}
	}

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios", h.ListAudios)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios?fields=catalog&all=true&limit=0", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}
	if cc := w.Header().Get("Cache-Control"); cc == "" {
		t.Fatalf("expected Cache-Control header on catalog response")
	}

	var env struct {
		Success bool                     `json:"success"`
		Data    []map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(env.Data) != 3 {
		t.Fatalf("expected all 3 catalog items, got %d", len(env.Data))
	}
	first := env.Data[0]
	if desc, _ := first["description"].(string); desc != "" {
		t.Fatalf("expected empty description in catalog mode, got %q", desc)
	}
	if _, hasEpisodes := first["episodes"]; hasEpisodes {
		t.Fatalf("expected no episodes array in catalog mode")
	}
	if totalEps := int(first["totalEpisodes"].(float64)); totalEps != 2 {
		t.Fatalf("expected totalEpisodes=2 in catalog mode, got %d", totalEps)
	}
}

func TestListAudios_ListeningStatusSortsByDurationAndRecency(t *testing.T) {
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
		Username:     "bingetester",
		Email:        "binge@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("failed to create user: %v", err)
	}

	now := time.Now().UTC()
	createStory := func(vid, title string, createdAt time.Time) (domain.Audio, domain.Episode) {
		a := domain.Audio{
			YoutubeVideoID:       vid,
			YoutubeURL:           "https://www.youtube.com/watch?v=" + vid,
			Title:                title,
			Author:               "Author",
			TotalDurationSeconds: 360000,
			Status:               domain.StatusActive,
			CreatedAt:            createdAt,
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create audio %s: %v", vid, err)
		}
		ep := domain.Episode{
			AudioID:         a.ID,
			EpisodeNumber:   1,
			Title:           "Tập 1",
			StartSeconds:    0,
			EndSeconds:      14400,
			DurationSeconds: 14400,
		}
		if err := db.Create(&ep).Error; err != nil {
			t.Fatalf("failed to create ep for %s: %v", vid, err)
		}
		return a, ep
	}

	// Story 1: Brand-new upload, tapped for 1 second just now (0.01%) -> should NOT sit at top
	skimAudio, skimEp := createStory("skimVid01", "Mới Bấm 1 Giây", now)
	_ = db.Create(&domain.ListeningProgress{
		UserID:          user.ID,
		AudioID:         skimAudio.ID,
		EpisodeID:       skimEp.ID,
		PositionSeconds: 1,
		DurationSeconds: 14400,
		ProgressPercent: 0.01,
		UpdatedAt:       now,
	}).Error

	// Story 2: Older upload, heavily binged (10 hours listened 1 day ago) -> should be #1
	bingeAudio, bingeEp := createStory("bingeVid02", "Đang Cày 10 Tiếng Gần Đây", now.Add(-48*time.Hour))
	_ = db.Create(&domain.ListeningProgress{
		UserID:          user.ID,
		AudioID:         bingeAudio.ID,
		EpisodeID:       bingeEp.ID,
		PositionSeconds: 7200,
		DurationSeconds: 14400,
		ProgressPercent: 50,
		UpdatedAt:       now.Add(-24 * time.Hour),
	}).Error
	_ = db.Create(&domain.ListeningHistory{
		UserID:           user.ID,
		AudioID:          bingeAudio.ID,
		EpisodeID:        bingeEp.ID,
		DurationListened: 36000, // 10 hours cumulative
		StartedAt:        now.Add(-25 * time.Hour),
		CreatedAt:        now.Add(-24 * time.Hour),
	}).Error

	// Story 3: 11 hours listened, but stale from 30 days ago -> should rank below active 10h story
	staleAudio, staleEp := createStory("staleVid03", "Cày Từ Tháng Trước", now.Add(-720*time.Hour))
	_ = db.Create(&domain.ListeningProgress{
		UserID:          user.ID,
		AudioID:         staleAudio.ID,
		EpisodeID:       staleEp.ID,
		PositionSeconds: 3600,
		DurationSeconds: 14400,
		ProgressPercent: 25,
		UpdatedAt:       now.Add(-720 * time.Hour),
	}).Error
	_ = db.Create(&domain.ListeningHistory{
		UserID:           user.ID,
		AudioID:          staleAudio.ID,
		EpisodeID:        staleEp.ID,
		DurationListened: 39600,
		StartedAt:        now.Add(-720 * time.Hour),
		CreatedAt:        now.Add(-720 * time.Hour),
	}).Error

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("userID", user.ID)
		c.Next()
	})
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios", h.ListAudios)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios?fields=lite&status=listening&page=1&limit=12", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var env struct {
		Success bool                     `json:"success"`
		Data    []map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(env.Data) != 3 {
		t.Fatalf("expected 3 listening items, got %d", len(env.Data))
	}

	gotOrder := []string{
		env.Data[0]["title"].(string),
		env.Data[1]["title"].(string),
		env.Data[2]["title"].(string),
	}
	if gotOrder[0] != "Đang Cày 10 Tiếng Gần Đây" || gotOrder[1] != "Cày Từ Tháng Trước" || gotOrder[2] != "Mới Bấm 1 Giây" {
		t.Fatalf("unexpected listening sort order: %v", gotOrder)
	}
}

func TestGetHomeSummary_ReturnsCompactSlicesWithoutStandaloneBloat(t *testing.T) {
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
		Username:     "summarytester",
		Email:        "summary@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("failed to create user: %v", err)
	}

	// Create 20 standalone short audios by distinct authors (should NOT appear in seriesCandidates)
	for i := 1; i <= 20; i++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("soloVid%04d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=soloVid%04d", i),
			Title:                fmt.Sprintf("Truyện Lẻ %02d", i),
			Author:               fmt.Sprintf("Tác Giả Lẻ %02d", i),
			TotalDurationSeconds: 600 + i*10,
			Status:               domain.StatusActive,
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create standalone audio %d: %v", i, err)
		}
	}

	// Create 2 multi-part audios by the same author (MUST appear in seriesCandidates & topAuthors)
	for part := 1; part <= 2; part++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("serVid%05d", part),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=serVid%05d", part),
			Title:                fmt.Sprintf("Thần Mộ Đế Vương - Tập %d", part),
			Author:               "Kênh Series Chính",
			TotalDurationSeconds: 36000 + part*100,
			Status:               domain.StatusActive,
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create series audio %d: %v", part, err)
		}
	}

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var env struct {
		Success bool `json:"success"`
		Data    struct {
			TopPopular       []domain.Audio                 `json:"topPopular"`
			MarathonPicks    []domain.Audio                 `json:"marathonPicks"`
			SeriesCandidates []domain.Audio                 `json:"seriesCandidates"`
			TopAuthors       []audio.AuthorHighlightSummary `json:"topAuthors"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if !env.Success {
		t.Fatalf("expected success=true")
	}
	if len(env.Data.TopPopular) != 3 {
		t.Fatalf("expected 3 topPopular, got %d", len(env.Data.TopPopular))
	}
	if len(env.Data.MarathonPicks) != 20 {
		t.Fatalf("expected 20 marathonPicks, got %d", len(env.Data.MarathonPicks))
	}
	if len(env.Data.SeriesCandidates) != 2 {
		t.Fatalf("expected only 2 seriesCandidates (excluding 20 singletons), got %d", len(env.Data.SeriesCandidates))
	}
	if len(env.Data.TopAuthors) != 15 || env.Data.TopAuthors[0].Name != "Kênh Series Chính" || env.Data.TopAuthors[0].AudioCount != 2 {
		t.Fatalf("unexpected topAuthors: %+v", env.Data.TopAuthors)
	}
}

func TestGetHomeSummary_ReturnsBoundedSectionsAndExcludesSingleAuthorFromSeries(t *testing.T) {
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

	// Create 2 items for Author Series, plus 15 standalone single-author items (to verify marathon limit & series exclusion)
	for i := 1; i <= 2; i++ {
		_ = db.Create(&domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("seriesVid%02d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=seriesVid%02d", i),
			Title:                fmt.Sprintf("Trường Sinh Bất Tử Tập %d", i),
			Author:               "Tác Giả Bộ",
			TotalDurationSeconds: 1000 * i,
			Status:               domain.StatusActive,
		}).Error
	}
	for i := 1; i <= 15; i++ {
		_ = db.Create(&domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("soloVid%02d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=soloVid%02d", i),
			Title:                fmt.Sprintf("Truyện Đơn Lẻ %d", i),
			Author:               fmt.Sprintf("Tác Giả Lẻ %d", i),
			TotalDurationSeconds: 5000 + i*100,
			Status:               domain.StatusActive,
		}).Error
	}

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var env struct {
		Success bool                      `json:"success"`
		Data    audio.HomeSummaryResponse `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if !env.Success {
		t.Fatalf("expected success=true")
	}
	if len(env.Data.TopPopular) != 3 {
		t.Fatalf("expected 3 topPopular items, got %d", len(env.Data.TopPopular))
	}
	if len(env.Data.MarathonPicks) != 17 {
		t.Fatalf("expected 17 marathonPicks items, got %d", len(env.Data.MarathonPicks))
	}
	if len(env.Data.SeriesCandidates) != 2 {
		t.Fatalf("expected only 2 multi-part author seriesCandidates, got %d", len(env.Data.SeriesCandidates))
	}
	if len(env.Data.TopAuthors) != 15 {
		t.Fatalf("expected topAuthors capped at 15, got %d", len(env.Data.TopAuthors))
	}
	if env.Data.TopAuthors[0].Name != "Tác Giả Bộ" || env.Data.TopAuthors[0].AudioCount != 2 {
		t.Fatalf("expected Tác Giả Bộ first in topAuthors, got %+v", env.Data.TopAuthors[0])
	}
}

func TestGetHomeSummary_ReturnsBoundedSummaryAndExcludesSoloAuthorsFromSeriesCandidates(t *testing.T) {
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
		Username:     "summarytester",
		Email:        "summary@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	_ = db.Create(&user).Error

	// Two audios sharing author "Kênh Bộ Truyện" -> must appear in seriesCandidates
	s1 := domain.Audio{
		YoutubeVideoID:       "sumVid00001",
		YoutubeURL:           "https://youtube.com/watch?v=sumVid00001",
		Title:                "Đại Phụng Đả Canh Nhân Tập 1",
		Author:               "Kênh Bộ Truyện",
		TotalDurationSeconds: 7200,
		Status:               domain.StatusActive,
	}
	s2 := domain.Audio{
		YoutubeVideoID:       "sumVid00002",
		YoutubeURL:           "https://youtube.com/watch?v=sumVid00002",
		Title:                "Đại Phụng Đả Canh Nhân Tập 2",
		Author:               "Kênh Bộ Truyện",
		TotalDurationSeconds: 3600,
		Status:               domain.StatusActive,
	}
	// Solo author -> must NOT bloat seriesCandidates, though can be in topPopular/marathonPicks
	solo := domain.Audio{
		YoutubeVideoID:       "sumVid00003",
		YoutubeURL:           "https://youtube.com/watch?v=sumVid00003",
		Title:                "Truyện Lẻ Một Tập",
		Author:               "Tác Giả Đơn Lẻ",
		TotalDurationSeconds: 1800,
		Status:               domain.StatusActive,
	}
	for _, a := range []*domain.Audio{&s1, &s2, &solo} {
		if err := db.Create(a).Error; err != nil {
			t.Fatalf("failed to seed audio %s: %v", a.Title, err)
		}
	}

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var env struct {
		Success bool                      `json:"success"`
		Data    audio.HomeSummaryResponse `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(env.Data.TopPopular) != 3 {
		t.Fatalf("expected 3 topPopular items, got %d", len(env.Data.TopPopular))
	}
	if len(env.Data.SeriesCandidates) != 2 {
		t.Fatalf("expected only 2 multi-part seriesCandidates (solo author excluded), got %d", len(env.Data.SeriesCandidates))
	}
	if len(env.Data.TopAuthors) != 2 || env.Data.TopAuthors[0].Name != "Kênh Bộ Truyện" || env.Data.TopAuthors[0].AudioCount != 2 {
		t.Fatalf("unexpected topAuthors: %+v", env.Data.TopAuthors)
	}
}

func TestGetHomeSummary_ReturnsBoundedSlicesWithoutFullCatalog(t *testing.T) {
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
		Username:     "summaryviewer",
		Email:        "summary@test.local",
		PasswordHash: "hash",
		Role:         domain.RoleUser,
		Membership:   domain.MembershipFree,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("failed to create user: %v", err)
	}

	// Create 2 items sharing an author (eligible for seriesCandidates) and 15 standalone authors
	series1 := domain.Audio{
		YoutubeVideoID:       "sumSer00001",
		YoutubeURL:           "https://www.youtube.com/watch?v=sumSer00001",
		Title:                "Truyện Dài Kỳ Hấp Dẫn - Tập 1",
		Author:               "Tác Giả Series",
		TotalDurationSeconds: 7200,
		Status:               domain.StatusActive,
	}
	series2 := domain.Audio{
		YoutubeVideoID:       "sumSer00002",
		YoutubeURL:           "https://www.youtube.com/watch?v=sumSer00002",
		Title:                "Truyện Dài Kỳ Hấp Dẫn - Tập 2",
		Author:               "tác giả series",
		TotalDurationSeconds: 1800,
		Status:               domain.StatusActive,
	}
	_ = db.Create(&series1).Error
	_ = db.Create(&series2).Error

	var allCreated []domain.Audio
	allCreated = append(allCreated, series1, series2)
	for i := 1; i <= 15; i++ {
		solo := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("sumSolo%04d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=sumSolo%04d", i),
			Title:                fmt.Sprintf("Truyện Lẻ Số %d", i),
			Author:               fmt.Sprintf("Tác Giả Lẻ %d", i),
			TotalDurationSeconds: i * 1000,
			Status:               domain.StatusActive,
		}
		if err := db.Create(&solo).Error; err != nil {
			t.Fatalf("failed to create solo %d: %v", i, err)
		}
		allCreated = append(allCreated, solo)
	}

	// Give the first solo audio a view so it ranks top in topPopular
	ep := domain.Episode{
		AudioID:         allCreated[2].ID,
		EpisodeNumber:   1,
		Title:           "Tập 1",
		StartSeconds:    0,
		EndSeconds:      1000,
		DurationSeconds: 1000,
	}
	_ = db.Create(&ep).Error
	_ = db.Create(&domain.ListeningProgress{
		UserID:          user.ID,
		AudioID:         allCreated[2].ID,
		EpisodeID:       ep.ID,
		PositionSeconds: 500,
		DurationSeconds: 1000,
		ProgressPercent: 50,
		UpdatedAt:       time.Now().UTC(),
	}).Error

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var resp struct {
		Success bool `json:"success"`
		Data    struct {
			TopPopular       []domain.Audio                 `json:"topPopular"`
			MarathonPicks    []domain.Audio                 `json:"marathonPicks"`
			SeriesCandidates []domain.Audio                 `json:"seriesCandidates"`
			TopAuthors       []audio.AuthorHighlightSummary `json:"topAuthors"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}

	if len(resp.Data.TopPopular) != 3 {
		t.Fatalf("expected 3 topPopular items, got %d", len(resp.Data.TopPopular))
	}
	if resp.Data.TopPopular[0].ID != allCreated[2].ID {
		t.Fatalf("expected viewed audio id %d first in topPopular, got %d", allCreated[2].ID, resp.Data.TopPopular[0].ID)
	}
	if len(resp.Data.MarathonPicks) != 17 {
		t.Fatalf("expected 17 marathonPicks items (up to cap 20), got %d", len(resp.Data.MarathonPicks))
	}
	for i := 1; i < len(resp.Data.MarathonPicks); i++ {
		if resp.Data.MarathonPicks[i].TotalDurationSeconds > resp.Data.MarathonPicks[i-1].TotalDurationSeconds {
			t.Fatalf("expected marathonPicks sorted descending by TotalDurationSeconds, got index %d (%d) > %d (%d)", i, resp.Data.MarathonPicks[i].TotalDurationSeconds, i-1, resp.Data.MarathonPicks[i-1].TotalDurationSeconds)
		}
	}
	if len(resp.Data.SeriesCandidates) != 2 {
		t.Fatalf("expected only 2 multi-audio author items in seriesCandidates, got %d", len(resp.Data.SeriesCandidates))
	}
	if len(resp.Data.TopAuthors) != 15 {
		t.Fatalf("expected capped 15 topAuthors, got %d", len(resp.Data.TopAuthors))
	}
	if resp.Data.TopAuthors[0].AudioCount != 2 {
		t.Fatalf("expected series author with 2 audios first in topAuthors, got count %d", resp.Data.TopAuthors[0].AudioCount)
	}
}

func TestGetHomeSummary_TopPopularRanksHigherViewsAboveNewerLowerViewUploads(t *testing.T) {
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

	u1 := domain.User{Username: "viewer1", Email: "viewer1@test.local", PasswordHash: "x", Role: domain.RoleUser, Membership: domain.MembershipFree}
	u2 := domain.User{Username: "viewer2", Email: "viewer2@test.local", PasswordHash: "x", Role: domain.RoleUser, Membership: domain.MembershipFree}
	_ = db.Create(&u1).Error
	_ = db.Create(&u2).Error

	olderHighViews := domain.Audio{
		YoutubeVideoID:       "popHigh00001",
		YoutubeURL:           "https://www.youtube.com/watch?v=popHigh00001",
		Title:                "Truyện Cũ 2 Lượt Xem",
		Author:               "Tác Giả Cũ",
		TotalDurationSeconds: 1200,
		Status:               domain.StatusActive,
	}
	newerLowView := domain.Audio{
		YoutubeVideoID:       "popLow000002",
		YoutubeURL:           "https://www.youtube.com/watch?v=popLow000002",
		Title:                "Truyện Mới 1 Lượt Xem",
		Author:               "Tác Giả Mới",
		TotalDurationSeconds: 36000,
		Status:               domain.StatusActive,
	}
	_ = db.Create(&olderHighViews).Error
	_ = db.Create(&newerLowView).Error

	epOld := domain.Episode{AudioID: olderHighViews.ID, EpisodeNumber: 1, Title: "Tập 1", DurationSeconds: 1200}
	epNew := domain.Episode{AudioID: newerLowView.ID, EpisodeNumber: 1, Title: "Tập 1", DurationSeconds: 36000}
	_ = db.Create(&epOld).Error
	_ = db.Create(&epNew).Error

	now := time.Now().UTC()
	_ = db.Create(&domain.ListeningProgress{UserID: u1.ID, AudioID: olderHighViews.ID, EpisodeID: epOld.ID, PositionSeconds: 600, DurationSeconds: 1200, ProgressPercent: 50, UpdatedAt: now}).Error
	_ = db.Create(&domain.ListeningProgress{UserID: u2.ID, AudioID: olderHighViews.ID, EpisodeID: epOld.ID, PositionSeconds: 600, DurationSeconds: 1200, ProgressPercent: 50, UpdatedAt: now}).Error
	_ = db.Create(&domain.ListeningProgress{UserID: u1.ID, AudioID: newerLowView.ID, EpisodeID: epNew.ID, PositionSeconds: 18000, DurationSeconds: 36000, ProgressPercent: 50, UpdatedAt: now}).Error

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var resp struct {
		Success bool `json:"success"`
		Data    struct {
			TopPopular []domain.Audio `json:"topPopular"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(resp.Data.TopPopular) < 2 {
		t.Fatalf("expected at least 2 topPopular items, got %d", len(resp.Data.TopPopular))
	}
	if resp.Data.TopPopular[0].ID != olderHighViews.ID || resp.Data.TopPopular[0].ViewCount != 2 {
		t.Fatalf("expected 2-view older audio id=%d first, got id=%d views=%d", olderHighViews.ID, resp.Data.TopPopular[0].ID, resp.Data.TopPopular[0].ViewCount)
	}
	if resp.Data.TopPopular[1].ID != newerLowView.ID || resp.Data.TopPopular[1].ViewCount != 1 {
		t.Fatalf("expected 1-view newer audio id=%d second, got id=%d views=%d", newerLowView.ID, resp.Data.TopPopular[1].ID, resp.Data.TopPopular[1].ViewCount)
	}
}

func TestGetHomeSummary_GroupsUnicodeAuthorsWithoutHavingErrorAndOrdersSeries(t *testing.T) {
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

	items := []domain.Audio{
		{
			YoutubeVideoID:       "uniSer0001",
			YoutubeURL:           "https://www.youtube.com/watch?v=uniSer0001",
			Title:                "Thần Đạo Đan Tôn - Phần 1",
			Author:               "Đọc Truyện Đêm",
			TotalDurationSeconds: 7200,
			Status:               domain.StatusActive,
		},
		{
			YoutubeVideoID:       "uniSer0002",
			YoutubeURL:           "https://www.youtube.com/watch?v=uniSer0002",
			Title:                "Thần Đạo Đan Tôn - Phần 2",
			Author:               "đọc truyện đêm",
			TotalDurationSeconds: 9000,
			Status:               domain.StatusActive,
		},
		{
			YoutubeVideoID:       "uniSolo0003",
			YoutubeURL:           "https://www.youtube.com/watch?v=uniSolo0003",
			Title:                "Truyện Đơn Lẻ Một Tập",
			Author:               "Tác Giả Đơn",
			TotalDurationSeconds: 3600,
			Status:               domain.StatusActive,
		},
	}
	for i := range items {
		if err := db.Create(&items[i]).Error; err != nil {
			t.Fatalf("failed to create item %d: %v", i, err)
		}
	}

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/home-summary", h.GetHomeSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/audios/home-summary", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var resp struct {
		Success bool `json:"success"`
		Data    struct {
			SeriesCandidates []domain.Audio `json:"seriesCandidates"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(resp.Data.SeriesCandidates) != 2 {
		t.Fatalf("expected 2 case-insensitive multi-part author items in seriesCandidates, got %d", len(resp.Data.SeriesCandidates))
	}
	if resp.Data.SeriesCandidates[0].ID != items[1].ID && resp.Data.SeriesCandidates[1].ID != items[1].ID {
		t.Fatalf("expected second part in seriesCandidates")
	}
}

func TestGetRelatedAudios_FindsAllFiveSeriesPartsAcrossLargeCatalogAndExcludesHidden(t *testing.T) {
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

	cat := domain.Category{Name: "Xuyên Không", Slug: "xuyen-khong"}
	if err := db.Create(&cat).Error; err != nil {
		t.Fatalf("failed to create category: %v", err)
	}
	tagGeneric := domain.Tag{Name: "Full", Slug: "full"}
	tagSpecific := domain.Tag{Name: "Học Viện", Slug: "hoc-vien"}
	_ = db.Create(&tagGeneric).Error
	_ = db.Create(&tagSpecific).Error

	baseTime := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	var seriesIDs []uint
	// Seed Parts 1, 2, 3 FIRST (oldest, outside newest 60!)
	for p := 1; p <= 3; p++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("serOld%d", p),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=serOld%d", p),
			Title:                fmt.Sprintf("Học Viện Siêu Phàm - Phần %d", p),
			Author:               "Thỏ Con Audio",
			CategoryID:           cat.ID,
			TotalDurationSeconds: 7200,
			Status:               domain.StatusActive,
			CreatedAt:            baseTime.Add(time.Duration(p) * time.Hour),
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create old series part %d: %v", p, err)
		}
		_ = db.Exec("INSERT INTO audio_tags (audio_id, tag_id) VALUES (?, ?), (?, ?)", a.ID, tagGeneric.ID, a.ID, tagSpecific.ID).Error
		seriesIDs = append(seriesIDs, a.ID)
	}

	// Seed 70 newer unrelated audios in the same category so Parts 1..3 fall outside top 60 newest
	for i := 1; i <= 70; i++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("noise%03d", i),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=noise%03d", i),
			Title:                fmt.Sprintf("Xuyên Không Truyện Ngẫu Nhiên Số %d", i),
			Author:               fmt.Sprintf("Kênh Khác %d", i),
			CategoryID:           cat.ID,
			TotalDurationSeconds: 3600,
			Status:               domain.StatusActive,
			CreatedAt:            baseTime.Add(time.Duration(10+i) * time.Hour),
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create noise audio %d: %v", i, err)
		}
	}

	// Seed Parts 4 and 5 later
	for p := 4; p <= 5; p++ {
		a := domain.Audio{
			YoutubeVideoID:       fmt.Sprintf("serNew%d", p),
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=serNew%d", p),
			Title:                fmt.Sprintf("Học Viện Siêu Phàm - Phần %d", p),
			Author:               "Thỏ Con Audio",
			CategoryID:           cat.ID,
			TotalDurationSeconds: 7200,
			Status:               domain.StatusActive,
			CreatedAt:            baseTime.Add(time.Duration(90+p) * time.Hour),
		}
		if err := db.Create(&a).Error; err != nil {
			t.Fatalf("failed to create new series part %d: %v", p, err)
		}
		_ = db.Exec("INSERT INTO audio_tags (audio_id, tag_id) VALUES (?, ?), (?, ?)", a.ID, tagGeneric.ID, a.ID, tagSpecific.ID).Error
		seriesIDs = append(seriesIDs, a.ID)
	}

	// Seed a HIDDEN sibling part that must be excluded
	hiddenPart := domain.Audio{
		YoutubeVideoID:       "serHidden6",
		YoutubeURL:           "https://www.youtube.com/watch?v=serHidden6",
		Title:                "Học Viện Siêu Phàm - Phần 6",
		Author:               "Thỏ Con Audio",
		CategoryID:           cat.ID,
		TotalDurationSeconds: 7200,
		Status:               domain.StatusHidden,
		CreatedAt:            baseTime.Add(100 * time.Hour),
	}
	_ = db.Create(&hiddenPart).Error

	r := gin.New()
	h := audio.NewHandler(db)
	r.GET("/api/v1/audios/:id/related", h.GetRelatedAudios)

	// Query from Part 4 (seriesIDs[3]) -> must return [Part 5, Part 1, Part 2, Part 3] at top
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/audios/%d/related?limit=60", seriesIDs[3]), nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", w.Code, w.Body.String())
	}

	var resp struct {
		Success bool `json:"success"`
		Data    []struct {
			Audio        domain.Audio `json:"audio"`
			Score        int          `json:"score"`
			Tier         int          `json:"tier"`
			PrimaryLabel string       `json:"primaryLabel"`
			IsSameSeries bool         `json:"isSameSeries"`
			PartNumber   *int         `json:"partNumber"`
			PartRelation string       `json:"partRelation"`
		} `json:"data"`
		Meta struct {
			Total             int  `json:"total"`
			SeriesCount       int  `json:"seriesCount"`
			CurrentPartNumber *int `json:"currentPartNumber"`
		} `json:"meta"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}

	if resp.Meta.SeriesCount != 4 {
		t.Fatalf("expected meta.seriesCount=4, got %d", resp.Meta.SeriesCount)
	}
	if resp.Meta.CurrentPartNumber == nil || *resp.Meta.CurrentPartNumber != 4 {
		t.Fatalf("expected meta.currentPartNumber=4, got %v", resp.Meta.CurrentPartNumber)
	}

	wantSeriesOrder := []uint{seriesIDs[4], seriesIDs[0], seriesIDs[1], seriesIDs[2]}
	for i, wantID := range wantSeriesOrder {
		if resp.Data[i].Audio.ID != wantID {
			t.Fatalf("index %d: expected series audio ID %d, got %d", i, wantID, resp.Data[i].Audio.ID)
		}
		if !resp.Data[i].IsSameSeries || resp.Data[i].PrimaryLabel != "Cùng bộ" {
			t.Fatalf("index %d: expected IsSameSeries=true & Cùng bộ, got %+v", i, resp.Data[i])
		}
	}
	if resp.Data[0].PartRelation != "next" || resp.Data[3].PartRelation != "prev" {
		t.Fatalf("expected Part 5='next' and Part 3='prev', got %q and %q", resp.Data[0].PartRelation, resp.Data[3].PartRelation)
	}
	for _, m := range resp.Data {
		if m.Audio.ID == hiddenPart.ID {
			t.Fatalf("hidden audio %d must not appear in related results", hiddenPart.ID)
		}
	}

	// Non-existent ID -> 404
	req404 := httptest.NewRequest(http.MethodGet, "/api/v1/audios/999999/related", nil)
	w404 := httptest.NewRecorder()
	r.ServeHTTP(w404, req404)
	if w404.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing audio, got %d", w404.Code)
	}
}
