package audio

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"
	"audio-app-backend/infra/external"
	"audio-app-backend/modules/notification"
	"audio-app-backend/modules/stream"
	"audio-app-backend/server/middleware"
	"audio-app-backend/server/response"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

type Handler struct {
	db                   *gorm.DB
	streamTokens         *stream.TokenManager
	streamCache          *stream.URLCache
	streamExtractor      external.StreamExtractor
	streamBaseURL        string
	streamTokenTTL       time.Duration
	defaultStreamQuality string
	onTaxonomyChanged    func()
}

func NewHandler(db *gorm.DB) *Handler {
	return &Handler{
		db:                   db,
		defaultStreamQuality: external.StreamQualitySaver,
	}
}

// SetOnTaxonomyChanged registers a callback to invalidate category/tag caches when audio tags change.
func (h *Handler) SetOnTaxonomyChanged(fn func()) {
	h.onTaxonomyChanged = fn
}

func (h *Handler) notifyTaxonomyChanged() {
	if h.onTaxonomyChanged != nil {
		h.onTaxonomyChanged()
	}
}

func (h *Handler) loadSiteConfig() domain.SiteConfig {
	return middleware.GetSiteConfig(h.db)
}

// ConfigureStream wires direct audio stream token issuing, cache warming, and probing.
func (h *Handler) ConfigureStream(
	tokens *stream.TokenManager,
	cache *stream.URLCache,
	extractor external.StreamExtractor,
	baseURL string,
	ttl time.Duration,
) {
	h.streamTokens = tokens
	h.streamCache = cache
	h.streamExtractor = extractor
	h.streamBaseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if ttl <= 0 {
		ttl = 6 * time.Hour
	}
	h.streamTokenTTL = ttl
}

// SetDefaultStreamQuality configures the default quality tier ("saver" or "standard") used when clients omit quality.
func (h *Handler) SetDefaultStreamQuality(quality string) {
	h.defaultStreamQuality = external.NormalizeStreamQuality(quality)
}

type ImportYouTubeRequest struct {
	URL               string   `json:"url" binding:"required"`
	Description       string   `json:"description"`
	Keywords          []string `json:"keywords"`
	CategoryID        uint     `json:"categoryId"`
	Tags              []string `json:"tags"`
	AutoClassify      *bool    `json:"autoClassify"`
	DurationSeconds   int      `json:"durationSeconds"`
	BlockSizeSeconds  int      `json:"blockSizeSeconds"`
	IsVIPOnly         bool     `json:"isVipOnly"`
	FreeEpisodesCount *int     `json:"freeEpisodesCount"`
}

type UpdateAudioRequest struct {
	Title                string   `json:"title"`
	Author               *string  `json:"author"`
	Description          *string  `json:"description"`
	CategoryID           uint     `json:"categoryId"`
	Tags                 []string `json:"tags"`
	Status               string   `json:"status"`
	IsVIPOnly            *bool    `json:"isVipOnly"`
	FreeEpisodesCount    *int     `json:"freeEpisodesCount"`
	YoutubeURL           string   `json:"youtubeUrl"`
	YoutubeVideoID       string   `json:"youtubeVideoId"`
	ThumbnailURL         *string  `json:"thumbnailUrl"`
	TotalDurationSeconds *int     `json:"totalDurationSeconds"`
}

func (h *Handler) RegisterRoutes(rg *gin.RouterGroup) {
	audios := rg.Group("/audios")
	{
		audios.GET("", h.ListAudios)
		audios.GET("/home-summary", h.GetHomeSummary)
		audios.GET("/quota", h.GetImportQuota)
		audios.GET("/preview-youtube", h.PreviewYouTube)
		audios.POST("/preview-youtube", h.PreviewYouTube)
		audios.POST("/classify", h.ClassifyAudioMetadata)
		audios.GET("/:id/related", h.GetRelatedAudios)
		audios.GET("/:id", h.GetAudioByID)
		audios.POST("/import-youtube", middleware.RequireAuth(), h.ImportYouTube)
		audios.PUT("/:id", middleware.RequireAuth(), h.UpdateAudio)
		audios.POST("/:id/reclassify", middleware.RequireAuth(), middleware.RequireAdmin(), h.ReclassifyAudio)
		audios.DELETE("/:id", middleware.RequireAuth(), h.DeleteAudio)
		audios.POST("/:id/refresh", middleware.RequireAuth(), h.RefreshAudio)
		audios.GET("/:id/youtube-sync-open", middleware.RequireAuth(), h.OpenYouTubeSynced)
		audios.POST("/:id/stream-token", h.CreateStreamToken)
		audios.POST("/:id/check-stream", middleware.RequireAuth(), h.CheckAudioStream)
	}
}

const catalogAudioSelectColumns = "youtube_videos.id, youtube_videos.youtube_video_id, youtube_videos.youtube_url, youtube_videos.title, youtube_videos.author_name, youtube_videos.channel_id, youtube_videos.thumbnail_url, youtube_videos.duration_seconds, youtube_videos.category_id, youtube_videos.status, youtube_videos.is_vip_only, youtube_videos.free_episodes_count, youtube_videos.created_at"

// enrichCatalogAudios populates lightweight computed counts, category names, and durations for catalog summaries.
func (h *Handler) enrichCatalogAudios(audios []domain.Audio) []domain.Audio {
	if len(audios) == 0 {
		return []domain.Audio{}
	}
	audioIDs := lo.Map(audios, func(a domain.Audio, _ int) uint { return a.ID })

	type epCountRow struct {
		AudioID uint `gorm:"column:audio_id"`
		Total   int  `gorm:"column:total"`
	}
	var epCounts []epCountRow
	h.db.Model(&domain.Episode{}).
		Select("audio_id, COUNT(*) as total").
		Where("audio_id IN ?", audioIDs).
		Group("audio_id").
		Scan(&epCounts)
	epCountMap := make(map[uint]int, len(epCounts))
	for _, r := range epCounts {
		epCountMap[r.AudioID] = r.Total
	}

	type catalogViewStat struct {
		AudioID uint  `gorm:"column:audio_id"`
		Views   int64 `gorm:"column:views"`
	}
	var viewStats []catalogViewStat
	h.db.Model(&domain.ListeningProgress{}).
		Select("audio_id, COUNT(DISTINCT user_id) as views").
		Where("audio_id IN ? AND progress_percent >= 15.0", audioIDs).
		Group("audio_id").
		Scan(&viewStats)
	viewMap := make(map[uint]int64, len(viewStats))
	for _, vs := range viewStats {
		viewMap[vs.AudioID] = vs.Views
	}

	result := make([]domain.Audio, 0, len(audios))
	for _, a := range audios {
		a.ViewCount = viewMap[a.ID]
		if a.Category != nil {
			a.CategoryName = a.Category.Name
		}
		a.FormattedDuration = logic.FormatDuration(a.TotalDurationSeconds)
		a.TotalEpisodes = epCountMap[a.ID]
		if a.TotalEpisodes <= 0 {
			a.TotalEpisodes = 1
		}
		result = append(result, a)
	}
	return result
}

type AuthorHighlightSummary struct {
	Name            string `json:"name"`
	AudioCount      int    `json:"audioCount"`
	TotalEpisodes   int    `json:"totalEpisodes"`
	TotalViews      int64  `json:"totalViews"`
	SampleThumbnail string `json:"sampleThumbnail"`
}

type HomeSummaryResponse struct {
	TopPopular       []domain.Audio           `json:"topPopular"`
	MarathonPicks    []domain.Audio           `json:"marathonPicks"`
	SeriesCandidates []domain.Audio           `json:"seriesCandidates"`
	TopAuthors       []AuthorHighlightSummary `json:"topAuthors"`
}

func canViewAudioRecord(audio domain.Audio, userID uint, userRole string) bool {
	st := strings.ToUpper(strings.TrimSpace(audio.Status))
	switch st {
	case domain.StatusDeleted:
		return false
	case domain.StatusHidden:
		return userRole == domain.RoleAdmin
	case domain.StatusPrivate:
		return userRole == domain.RoleAdmin || (userID > 0 && audio.CreatedBy == userID)
	default:
		return true
	}
}

// GetHomeSummary returns only compact aggregated slices for HomePage instead of fetching the full catalog.
func (h *Handler) GetHomeSummary(c *gin.Context) {
	const publicActiveWhere = "(youtube_videos.status IS NULL OR youtube_videos.status = '' OR youtube_videos.status = 'ACTIVE')"

	var topPopularRaw []domain.Audio
	if err := h.db.Model(&domain.Audio{}).
		Preload("Category").
		Select(catalogAudioSelectColumns).
		Where(publicActiveWhere).
		Joins("LEFT JOIN (SELECT audio_id, COUNT(DISTINCT user_id) as v_cnt FROM listening_progress WHERE progress_percent >= 15.0 GROUP BY audio_id) vp ON vp.audio_id = youtube_videos.id").
		Order("COALESCE(vp.v_cnt, 0) DESC, youtube_videos.duration_seconds DESC, youtube_videos.created_at DESC").
		Limit(3).
		Find(&topPopularRaw).Error; err != nil {
		response.Internal(c, "Lỗi truy vấn top phổ biến: "+err.Error())
		return
	}

	var marathonRaw []domain.Audio
	if err := h.db.Model(&domain.Audio{}).
		Preload("Category").
		Select(catalogAudioSelectColumns).
		Where(publicActiveWhere).
		Where("youtube_videos.duration_seconds > 0").
		Order("youtube_videos.duration_seconds DESC, youtube_videos.created_at DESC").
		Limit(20).
		Find(&marathonRaw).Error; err != nil {
		response.Internal(c, "Lỗi truy vấn marathon picks: "+err.Error())
		return
	}

	// Compute lightweight scalar aggregation for all non-empty authors (used for both topAuthors and seriesCandidates
	// without MySQL 8 ONLY_FULL_GROUP_BY expression GROUP BY/HAVING issues).
	type authorAggRow struct {
		ID           uint   `gorm:"column:id"`
		AuthorName   string `gorm:"column:author_name"`
		ChannelID    string `gorm:"column:channel_id"`
		ThumbnailURL string `gorm:"column:thumbnail_url"`
		EpisodeCount int    `gorm:"column:ep_count"`
		ViewCount    int64  `gorm:"column:v_cnt"`
	}
	var aggRows []authorAggRow
	if err := h.db.Model(&domain.Audio{}).
		Select("youtube_videos.id, youtube_videos.author_name, youtube_videos.channel_id, youtube_videos.thumbnail_url, COALESCE(ep.ep_count, 1) as ep_count, COALESCE(vp.v_cnt, 0) as v_cnt").
		Joins("LEFT JOIN (SELECT audio_id, COUNT(*) as ep_count FROM episodes GROUP BY audio_id) ep ON ep.audio_id = youtube_videos.id").
		Joins("LEFT JOIN (SELECT audio_id, COUNT(DISTINCT user_id) as v_cnt FROM listening_progress WHERE progress_percent >= 15.0 GROUP BY audio_id) vp ON vp.audio_id = youtube_videos.id").
		Where(publicActiveWhere).
		Where("TRIM(COALESCE(NULLIF(youtube_videos.author_name, ''), youtube_videos.channel_id, '')) != ''").
		Scan(&aggRows).Error; err != nil {
		response.Internal(c, "Lỗi truy vấn danh sách series và tác giả: "+err.Error())
		return
	}

	authorMap := make(map[string]*AuthorHighlightSummary)
	authorAudioIDs := make(map[string][]uint)
	for _, row := range aggRows {
		rawName := strings.TrimSpace(row.AuthorName)
		if rawName == "" {
			rawName = strings.TrimSpace(row.ChannelID)
		}
		if rawName == "" {
			continue
		}
		key := strings.ToLower(rawName)
		authorAudioIDs[key] = append(authorAudioIDs[key], row.ID)
		epCnt := row.EpisodeCount
		if epCnt <= 0 {
			epCnt = 1
		}
		if entry, ok := authorMap[key]; ok {
			entry.AudioCount++
			entry.TotalEpisodes += epCnt
			entry.TotalViews += row.ViewCount
			if entry.SampleThumbnail == "" && row.ThumbnailURL != "" {
				entry.SampleThumbnail = row.ThumbnailURL
			}
		} else {
			thumb := row.ThumbnailURL
			if thumb == "" {
				thumb = "/wavelink-icon.png"
			}
			authorMap[key] = &AuthorHighlightSummary{
				Name:            rawName,
				AudioCount:      1,
				TotalEpisodes:   epCnt,
				TotalViews:      row.ViewCount,
				SampleThumbnail: thumb,
			}
		}
	}

	seriesAudioIDs := make([]uint, 0)
	for _, ids := range authorAudioIDs {
		if len(ids) >= 2 {
			seriesAudioIDs = append(seriesAudioIDs, ids...)
		}
	}

	var seriesRaw []domain.Audio
	if len(seriesAudioIDs) > 0 {
		const chunkSize = 500
		for start := 0; start < len(seriesAudioIDs); start += chunkSize {
			end := start + chunkSize
			if end > len(seriesAudioIDs) {
				end = len(seriesAudioIDs)
			}
			var chunk []domain.Audio
			if err := h.db.Model(&domain.Audio{}).
				Preload("Category").
				Select(catalogAudioSelectColumns).
				Where("youtube_videos.id IN ?", seriesAudioIDs[start:end]).
				Order("youtube_videos.created_at DESC").
				Find(&chunk).Error; err != nil {
				response.Internal(c, "Lỗi truy vấn danh sách series: "+err.Error())
				return
			}
			seriesRaw = append(seriesRaw, chunk...)
		}
		sort.Slice(seriesRaw, func(i, j int) bool {
			if !seriesRaw[i].CreatedAt.Equal(seriesRaw[j].CreatedAt) {
				return seriesRaw[i].CreatedAt.After(seriesRaw[j].CreatedAt)
			}
			return seriesRaw[i].ID > seriesRaw[j].ID
		})
	}

	// Enrich unique audio IDs in one batch and fan out back cleanly
	combinedByID := make(map[uint]domain.Audio)
	combinedSlice := make([]domain.Audio, 0, len(topPopularRaw)+len(marathonRaw)+len(seriesRaw))
	for _, list := range [][]domain.Audio{topPopularRaw, marathonRaw, seriesRaw} {
		for _, a := range list {
			if _, exists := combinedByID[a.ID]; !exists {
				combinedByID[a.ID] = a
				combinedSlice = append(combinedSlice, a)
			}
		}
	}
	enrichedList := h.enrichCatalogAudios(combinedSlice)
	for _, a := range enrichedList {
		combinedByID[a.ID] = a
	}

	hydrateSlice := func(src []domain.Audio) []domain.Audio {
		out := make([]domain.Audio, 0, len(src))
		for _, a := range src {
			if enriched, ok := combinedByID[a.ID]; ok {
				out = append(out, enriched)
			}
		}
		return out
	}

	topAuthors := make([]AuthorHighlightSummary, 0, len(authorMap))
	for _, entry := range authorMap {
		topAuthors = append(topAuthors, *entry)
	}
	sort.Slice(topAuthors, func(i, j int) bool {
		if topAuthors[i].AudioCount != topAuthors[j].AudioCount {
			return topAuthors[i].AudioCount > topAuthors[j].AudioCount
		}
		return topAuthors[i].TotalViews > topAuthors[j].TotalViews
	})
	if len(topAuthors) > 15 {
		topAuthors = topAuthors[:15]
	}

	c.Header("Cache-Control", "public, max-age=10, must-revalidate")
	response.OK(c, HomeSummaryResponse{
		TopPopular:       hydrateSlice(topPopularRaw),
		MarathonPicks:    hydrateSlice(marathonRaw),
		SeriesCandidates: hydrateSlice(seriesRaw),
		TopAuthors:       topAuthors,
	}, nil)
}

func (h *Handler) ListAudios(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)
	search := strings.TrimSpace(c.Query("search"))
	catIDStr := c.Query("categoryId")
	tag := strings.TrimSpace(c.Query("tag"))
	status := strings.TrimSpace(c.Query("status")) // "listening", "completed", "favorite", "my"
	sortBy := strings.TrimSpace(c.Query("sort"))   // "popular", "latest", etc.

	// Phân trang chuẩn hóa (Pagination)
	pageStr := strings.TrimSpace(c.Query("page"))
	limitStr := strings.TrimSpace(c.Query("limit"))
	isAll := c.Query("all") == "true" || limitStr == "all" || limitStr == "0" || limitStr == "-1"
	fieldsMode := c.Query("fields")
	isCatalog := fieldsMode == "catalog"
	isLite := fieldsMode == "lite" || isCatalog

	page := 1
	if pageStr != "" {
		if p, err := strconv.Atoi(pageStr); err == nil && p >= 1 {
			page = p
		}
	}

	limit := 0
	hasPagination := false
	if !isAll && limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil && l > 0 {
			limit = l
			if limit > 10000 {
				limit = 10000
			}
			hasPagination = true
		}
	} else if !isAll && pageStr != "" {
		// Có chỉ định page cụ thể nhưng không có limit -> mặc định 12 phần tử/trang
		limit = 12
		hasPagination = true
	}

	var query *gorm.DB
	if isCatalog {
		query = h.db.Model(&domain.Audio{}).
			Preload("Category").
			Select(catalogAudioSelectColumns)
	} else {
		query = h.db.Model(&domain.Audio{}).Preload("Category").Preload("Tags")
		if isLite {
			query = query.Omit("description")
		}
	}

	if search != "" {
		likePattern := "%" + search + "%"
		query = query.Where(
			"youtube_videos.title LIKE ? OR youtube_videos.author_name LIKE ? OR youtube_videos.youtube_video_id LIKE ? OR EXISTS (SELECT 1 FROM audio_tags JOIN tags ON tags.id = audio_tags.tag_id WHERE audio_tags.audio_id = youtube_videos.id AND (tags.name LIKE ? OR tags.slug LIKE ?))",
			likePattern, likePattern, likePattern, likePattern, likePattern,
		)
	}

	if catIDStr != "" {
		if catID, err := strconv.ParseUint(catIDStr, 10, 32); err == nil && catID > 0 {
			query = query.Where("youtube_videos.category_id = ?", catID)
		}
	}

	if tag != "" {
		query = query.Joins("JOIN audio_tags ON audio_tags.audio_id = youtube_videos.id").
			Joins("JOIN tags ON tags.id = audio_tags.tag_id").
			Where("tags.name = ? OR tags.slug = ?", tag, tag)
	}

	// Lọc trạng thái tại tầng SQL (Triệt tiêu việc duyệt vòng lặp trên RAM và chống nhân bản bản ghi)
	// Trạng thái "Đã xong" tính theo >= 98% tổng thời lượng video gốc (hoặc user đánh dấu completed_all = 1).
	const overallCompletedSQL = `(
		youtube_videos.id IN (SELECT audio_id FROM user_audio_states WHERE user_id = ? AND completed_all = 1)
		OR EXISTS (
			SELECT 1 FROM listening_progress lp
			INNER JOIN episodes ep ON ep.id = lp.episode_id
			WHERE lp.user_id = ? AND lp.audio_id = youtube_videos.id
			AND (ep.start_seconds + lp.position_seconds) * 100.0 >= (
				CASE
					WHEN youtube_videos.duration_seconds > 0 THEN youtube_videos.duration_seconds
					ELSE COALESCE((SELECT MAX(e2.end_seconds) FROM episodes e2 WHERE e2.audio_id = youtube_videos.id), lp.duration_seconds)
				END
			) * 98.0
		)
	)`
	if status == "favorite" && userID > 0 {
		query = query.Where("youtube_videos.id IN (SELECT DISTINCT audio_id FROM favorites WHERE user_id = ?)", userID)
	} else if status == "listening" && userID > 0 {
		query = query.Where(
			"youtube_videos.id IN (SELECT DISTINCT audio_id FROM listening_progress WHERE user_id = ? AND (position_seconds > 0 OR progress_percent > 0)) AND NOT "+overallCompletedSQL,
			userID, userID, userID,
		)
	} else if status == "completed" && userID > 0 {
		query = query.Where(overallCompletedSQL, userID, userID)
	}

	// Lọc theo người tải lên cụ thể (Hỗ trợ URL /library?userId=123 hoặc status=user_123)
	filterUserIDStr := strings.TrimSpace(c.Query("userId"))
	if filterUserIDStr == "" {
		filterUserIDStr = strings.TrimSpace(c.Query("createdBy"))
	}
	if strings.HasPrefix(status, "user_") {
		filterUserIDStr = strings.TrimPrefix(status, "user_")
	}

	isViewingOwnUploads := false
	if filterUserIDStr != "" {
		if targetUID, err := strconv.ParseUint(filterUserIDStr, 10, 32); err == nil && targetUID > 0 {
			query = query.Where("youtube_videos.created_by = ?", targetUID)
			if userID > 0 && uint(targetUID) == userID {
				isViewingOwnUploads = true
			}
		}
	} else if (status == "my" || c.Query("my") == "true") && userID > 0 {
		query = query.Where("youtube_videos.created_by = ?", userID)
		isViewingOwnUploads = true
	}

	// Visibility rules:
	// - HIDDEN: admin-hidden, never visible in public/user library
	// - PRIVATE: owner-hidden from public library, visible to owner in Của tôi or personal lists
	// - ACTIVE / empty: public
	if isViewingOwnUploads && userID > 0 {
		if userRole == domain.RoleAdmin {
			query = query.Where("(youtube_videos.status IS NULL OR youtube_videos.status = '' OR youtube_videos.status IN (?, ?, ?))", domain.StatusActive, domain.StatusPrivate, domain.StatusHidden)
		} else {
			query = query.Where("(youtube_videos.status IS NULL OR youtube_videos.status = '' OR youtube_videos.status IN (?, ?))", domain.StatusActive, domain.StatusPrivate)
		}
	} else if (status == "listening" || status == "completed" || status == "favorite") && userID > 0 {
		query = query.Where("(youtube_videos.status IS NULL OR youtube_videos.status = '' OR youtube_videos.status = ? OR (youtube_videos.status = ? AND youtube_videos.created_by = ?))", domain.StatusActive, domain.StatusPrivate, userID)
	} else {
		query = query.Where("(youtube_videos.status IS NULL OR youtube_videos.status = '' OR youtube_videos.status = ?)", domain.StatusActive)
	}

	// Đếm tổng số bản ghi phù hợp
	var totalCount int64
	if err := query.Count(&totalCount).Error; err != nil {
		response.Internal(c, "Lỗi đếm số lượng Audio: "+err.Error())
		return
	}

	var audios []domain.Audio
	if status == "listening" && userID > 0 && sortBy != "popular" {
		type idRow struct {
			ID uint `gorm:"column:id"`
		}
		var idRows []idRow
		if err := query.Select("DISTINCT youtube_videos.id as id").Scan(&idRows).Error; err != nil {
			response.Internal(c, "Lỗi truy vấn danh sách Audio đang nghe: "+err.Error())
			return
		}
		candidateIDs := make([]uint, 0, len(idRows))
		seenCand := make(map[uint]bool, len(idRows))
		for _, r := range idRows {
			if r.ID > 0 && !seenCand[r.ID] {
				seenCand[r.ID] = true
				candidateIDs = append(candidateIDs, r.ID)
			}
		}

		sortedIDs := h.sortListeningAudioIDs(userID, candidateIDs)
		pageIDs := sortedIDs
		if hasPagination {
			start := (page - 1) * limit
			if start >= len(sortedIDs) {
				pageIDs = nil
			} else {
				end := start + limit
				if end > len(sortedIDs) {
					end = len(sortedIDs)
				}
				pageIDs = sortedIDs[start:end]
			}
		}

		if len(pageIDs) > 0 {
			var fetched []domain.Audio
			fetchQuery := h.db.Model(&domain.Audio{}).Preload("Category").Preload("Tags")
			if isLite {
				fetchQuery = fetchQuery.Omit("description")
			}
			if err := fetchQuery.Where("id IN ?", pageIDs).Find(&fetched).Error; err != nil {
				response.Internal(c, "Lỗi truy vấn danh sách Audio: "+err.Error())
				return
			}
			byID := make(map[uint]domain.Audio, len(fetched))
			for _, a := range fetched {
				byID[a.ID] = a
			}
			audios = make([]domain.Audio, 0, len(pageIDs))
			for _, pid := range pageIDs {
				if a, ok := byID[pid]; ok {
					audios = append(audios, a)
				}
			}
		}
	} else {
		if sortBy == "popular" {
			if isLite {
				query = query.Select("youtube_videos.id, youtube_videos.youtube_video_id, youtube_videos.youtube_url, youtube_videos.title, youtube_videos.author_name, youtube_videos.channel_id, youtube_videos.thumbnail_url, youtube_videos.duration_seconds, youtube_videos.category_id, youtube_videos.status, youtube_videos.stream_status, youtube_videos.stream_checked_at, youtube_videos.audio_mime, youtube_videos.is_vip_only, youtube_videos.free_episodes_count, youtube_videos.created_by, youtube_videos.created_at, youtube_videos.updated_at")
			} else {
				query = query.Select("youtube_videos.*")
			}
			query = query.
				Joins("LEFT JOIN (SELECT audio_id, COUNT(DISTINCT user_id) as v_cnt FROM listening_progress WHERE progress_percent >= 15.0 GROUP BY audio_id) vp ON vp.audio_id = youtube_videos.id").
				Order("COALESCE(vp.v_cnt, 0) DESC, youtube_videos.created_at DESC")
		} else {
			query = query.Order("youtube_videos.created_at DESC, youtube_videos.id DESC")
		}

		if hasPagination {
			offset := (page - 1) * limit
			query = query.Offset(offset).Limit(limit)
		}

		if err := query.Find(&audios).Error; err != nil {
			response.Internal(c, "Lỗi truy vấn danh sách Audio: "+err.Error())
			return
		}
	}

	effLimit := limit
	if effLimit <= 0 {
		effLimit = int(totalCount)
		if effLimit <= 0 {
			effLimit = 1
		}
	}
	totalPages := int(math.Ceil(float64(totalCount) / float64(effLimit)))
	if totalPages < 1 {
		totalPages = 1
	}

	if len(audios) == 0 {
		response.OK(c, []domain.Audio{}, gin.H{
			"total":      totalCount,
			"page":       page,
			"limit":      effLimit,
			"totalPages": totalPages,
		})
		return
	}

	if isCatalog {
		result := h.enrichCatalogAudios(audios)

		c.Header("Cache-Control", "public, max-age=10, must-revalidate")
		response.OK(c, result, gin.H{
			"total":      totalCount,
			"page":       page,
			"limit":      effLimit,
			"totalPages": totalPages,
		})
		return
	}

	audioIDs := lo.Map(audios, func(a domain.Audio, _ int) uint { return a.ID })

	// Tối ưu N+1: Lấy danh sách favorites theo batch
	favMap := make(map[uint]bool)
	if userID > 0 {
		var favs []domain.Favorite
		h.db.Where("user_id = ? AND audio_id IN ?", userID, audioIDs).Find(&favs)
		for _, f := range favs {
			favMap[f.AudioID] = true
		}
	}

	// Tối ưu N+1: Lấy trạng thái đã xem toàn bộ truyện (user_audio_states) theo batch
	completedAllMap := make(map[uint]bool)
	if userID > 0 {
		var states []domain.UserAudioState
		h.db.Where("user_id = ? AND audio_id IN ? AND completed_all = ?", userID, audioIDs, true).Find(&states)
		for _, st := range states {
			completedAllMap[st.AudioID] = true
		}
	}

	// Tối ưu N+1: Lấy tiến trình nghe theo batch
	var progs []domain.ListeningProgress
	if userID > 0 {
		h.db.Where("user_id = ? AND audio_id IN ?", userID, audioIDs).
			Order("updated_at DESC").
			Find(&progs)
	}
	progressByAudio := lo.GroupBy(progs, func(p domain.ListeningProgress) uint { return p.AudioID })

	// Tối ưu N+1 & Payload: Khi fields=lite chỉ đếm tổng tập + tải đúng tập đang nghe/tập kế tiếp/tập 1
	var allEpisodes []domain.Episode
	epCountMap := make(map[uint]int, len(audioIDs))
	if isLite {
		type epCountRow struct {
			AudioID uint `gorm:"column:audio_id"`
			Total   int  `gorm:"column:total"`
		}
		var epCounts []epCountRow
		h.db.Model(&domain.Episode{}).
			Select("audio_id, COUNT(*) as total").
			Where("audio_id IN ?", audioIDs).
			Group("audio_id").
			Scan(&epCounts)
		for _, r := range epCounts {
			epCountMap[r.AudioID] = r.Total
		}

		progEpIDs := make([]uint, 0, len(progs))
		seenProgEp := make(map[uint]bool, len(progs))
		for _, p := range progs {
			if p.EpisodeID > 0 && !seenProgEp[p.EpisodeID] {
				seenProgEp[p.EpisodeID] = true
				progEpIDs = append(progEpIDs, p.EpisodeID)
			}
		}

		type epNumRow struct {
			ID            uint `gorm:"column:id"`
			AudioID       uint `gorm:"column:audio_id"`
			EpisodeNumber int  `gorm:"column:episode_number"`
		}
		progEpNums := make(map[uint]epNumRow, len(progEpIDs))
		if len(progEpIDs) > 0 {
			var numRows []epNumRow
			h.db.Model(&domain.Episode{}).
				Select("id, audio_id, episode_number").
				Where("id IN ?", progEpIDs).
				Scan(&numRows)
			for _, nr := range numRows {
				progEpNums[nr.ID] = nr
			}
		}

		conds := []string{"(audio_id IN ? AND episode_number = 1)"}
		args := []interface{}{audioIDs}
		if len(progEpIDs) > 0 {
			conds = append(conds, "id IN ?")
			args = append(args, progEpIDs)
		}
		seenNext := make(map[string]bool)
		for _, p := range progs {
			if p.Completed || p.ProgressPercent >= logic.CompletionThresholdPercent {
				if nr, ok := progEpNums[p.EpisodeID]; ok && nr.EpisodeNumber > 0 {
					nextNum := nr.EpisodeNumber + 1
					key := fmt.Sprintf("%d:%d", p.AudioID, nextNum)
					if !seenNext[key] {
						seenNext[key] = true
						conds = append(conds, "(audio_id = ? AND episode_number = ?)")
						args = append(args, p.AudioID, nextNum)
					}
				}
			}
		}
		h.db.Where(strings.Join(conds, " OR "), args...).
			Order("episode_number ASC").
			Find(&allEpisodes)
	} else {
		h.db.Where("audio_id IN ?", audioIDs).Order("episode_number ASC").Find(&allEpisodes)
	}
	episodesByAudio := lo.GroupBy(allEpisodes, func(ep domain.Episode) uint { return ep.AudioID })

	// Lấy số lượt xem (View Count): 1 user nghe >= 15% của 1 tập = 1 view duy nhất cho audio, không cộng dồn của 1 user
	type AudioViewStat struct {
		AudioID uint  `gorm:"column:audio_id"`
		Views   int64 `gorm:"column:views"`
	}
	var viewStats []AudioViewStat
	if len(audioIDs) > 0 {
		h.db.Model(&domain.ListeningProgress{}).
			Select("audio_id, COUNT(DISTINCT user_id) as views").
			Where("audio_id IN ? AND progress_percent >= 15.0", audioIDs).
			Group("audio_id").
			Scan(&viewStats)
	}
	viewMap := make(map[uint]int64, len(viewStats))
	for _, vs := range viewStats {
		viewMap[vs.AudioID] = vs.Views
	}

	// Enrich dữ liệu sạch sẽ, chuẩn xác cho cả UI trang chủ, thư viện và player
	result := make([]domain.Audio, 0, len(audios))
	for _, a := range audios {
		a.ViewCount = viewMap[a.ID]
		a.TagNames = lo.Map(a.Tags, func(t domain.Tag, _ int) string { return t.Name })
		if a.Category != nil {
			a.CategoryName = a.Category.Name
		}
		a.FormattedDuration = logic.FormatDuration(a.TotalDurationSeconds)
		a.IsFavorite = favMap[a.ID]

		epsForAudio := episodesByAudio[a.ID]
		progsForAudio := progressByAudio[a.ID]
		progressByEp := lo.KeyBy(progsForAudio, func(p domain.ListeningProgress) uint { return p.EpisodeID })

		// Gắn tiến trình chi tiết vào từng episode
		for i := range epsForAudio {
			if p, found := progressByEp[epsForAudio[i].ID]; found {
				epsForAudio[i].Completed = p.Completed
				epsForAudio[i].ProgressPercent = p.ProgressPercent
				epsForAudio[i].PositionSeconds = p.PositionSeconds
			}
		}
		a.Episodes = epsForAudio
		a.TotalEpisodes = len(epsForAudio)
		if isLite {
			if cnt := epCountMap[a.ID]; cnt > a.TotalEpisodes {
				a.TotalEpisodes = cnt
			}
		}
		fullEpisodes := epsForAudio

		// Tính Resume State chuẩn xác theo UpdatedAt mới nhất và % hoàn thành theo tổng thời lượng video gốc (>= 98%)
		resume := logic.CalculateResumeState(a, epsForAudio, progsForAudio)
		overallPct, overallCompleted, _ := logic.CalculateOverallAudioProgress(a, epsForAudio, progsForAudio)
		a.LastPositionSeconds = resume.LastPositionSeconds
		a.ProgressPercent = overallPct
		a.FormattedPosition = resume.FormattedPosition
		a.CurrentEpisodeID = resume.CurrentEpisodeID
		a.CurrentEpisodeNumber = resume.CurrentEpisodeNumber
		a.CurrentEpisodeTitle = resume.CurrentEpisodeTitle
		if completedAllMap[a.ID] || overallCompleted {
			a.CompletedAll = true
			if completedAllMap[a.ID] {
				a.ProgressPercent = 100
			}
		}

		// fields=lite: chỉ trả tập đang nghe (đủ cho UI thẻ/hero), không trả toàn bộ episodes
		if isLite {
			a.Episodes = nil
			for _, ep := range fullEpisodes {
				if ep.ID == resume.CurrentEpisodeID {
					a.Episodes = []domain.Episode{ep}
					break
				}
			}
			if a.Episodes == nil && len(fullEpisodes) > 0 {
				a.Episodes = fullEpisodes[:1]
			}
		}

		result = append(result, a)
	}

	response.OK(c, result, gin.H{
		"total":      totalCount,
		"page":       page,
		"limit":      effLimit,
		"totalPages": totalPages,
	})
}

// sortListeningAudioIDs ranks in-progress ("listening") audios by combining cumulative
// listened duration with recency (7-day half-life decay), so deeply binged and recently
// played stories lead while brief accidental clicks fall to the bottom.
func (h *Handler) sortListeningAudioIDs(userID uint, candidateIDs []uint) []uint {
	if len(candidateIDs) <= 1 || userID == 0 {
		return candidateIDs
	}

	progSum := make(map[uint]int, len(candidateIDs))
	lastActivity := make(map[uint]time.Time, len(candidateIDs))

	var progs []domain.ListeningProgress
	if err := h.db.Where("user_id = ? AND audio_id IN ?", userID, candidateIDs).Find(&progs).Error; err == nil {
		for _, p := range progs {
			progSum[p.AudioID] += p.PositionSeconds
			if p.UpdatedAt.After(lastActivity[p.AudioID]) {
				lastActivity[p.AudioID] = p.UpdatedAt
			}
		}
	}

	type histAgg struct {
		AudioID uint `gorm:"column:audio_id"`
		MaxID   uint `gorm:"column:max_id"`
		Total   int  `gorm:"column:total"`
	}
	var aggs []histAgg
	histSum := make(map[uint]int, len(candidateIDs))
	maxIDs := make([]uint, 0, len(candidateIDs))
	if err := h.db.Model(&domain.ListeningHistory{}).
		Select("audio_id, MAX(id) as max_id, SUM(duration_listened) as total").
		Where("user_id = ? AND audio_id IN ?", userID, candidateIDs).
		Group("audio_id").
		Scan(&aggs).Error; err == nil {
		for _, ag := range aggs {
			histSum[ag.AudioID] = ag.Total
			if ag.MaxID > 0 {
				maxIDs = append(maxIDs, ag.MaxID)
			}
		}
	}

	if len(maxIDs) > 0 {
		var latestRows []domain.ListeningHistory
		if err := h.db.Where("id IN ?", maxIDs).Find(&latestRows).Error; err == nil {
			for _, rec := range latestRows {
				if rec.CreatedAt.After(lastActivity[rec.AudioID]) {
					lastActivity[rec.AudioID] = rec.CreatedAt
				}
			}
		}
	}

	now := time.Now().UTC()
	scoreByID := make(map[uint]float64, len(candidateIDs))
	durByID := make(map[uint]int, len(candidateIDs))
	for _, aID := range candidateIDs {
		dur := progSum[aID]
		if histSum[aID] > dur {
			dur = histSum[aID]
		}
		durByID[aID] = dur

		lastAt := lastActivity[aID]
		ageDays := 3650.0
		if !lastAt.IsZero() {
			ageDays = math.Max(0, now.Sub(lastAt).Hours()/24.0)
		}
		scoreByID[aID] = float64(dur) / (1.0 + ageDays/7.0)
	}

	sorted := make([]uint, len(candidateIDs))
	copy(sorted, candidateIDs)
	sort.Slice(sorted, func(i, j int) bool {
		idA, idB := sorted[i], sorted[j]
		scoreA, scoreB := scoreByID[idA], scoreByID[idB]
		if math.Abs(scoreA-scoreB) > 1e-6 {
			return scoreA > scoreB
		}
		lastA, lastB := lastActivity[idA], lastActivity[idB]
		if !lastA.Equal(lastB) {
			return lastA.After(lastB)
		}
		if durByID[idA] != durByID[idB] {
			return durByID[idA] > durByID[idB]
		}
		return idA > idB
	})

	return sorted
}

func (h *Handler) GetAudioByID(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.Preload("Category").Preload("Tags").First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	if !canViewAudioRecord(audio, userID, userRole) {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	// 1. Kiểm soát quyền truy cập nội dung VIP (VIP Access Check)
	var currentUser domain.User
	if userID > 0 {
		h.db.First(&currentUser, userID)
	} else {
		currentUser = domain.User{Role: domain.RoleGuest, IsGuest: true, Membership: domain.MembershipFree}
	}
	vipAccess := logic.ResolveUserVIPAccess(h.db, currentUser)

	// Lấy danh sách episodes
	var episodes []domain.Episode
	h.db.Where("audio_id = ?", audio.ID).Order("episode_number ASC").Find(&episodes)
	audio.TotalEpisodes = len(episodes)
	audio.Episodes = episodes

	if can, msg := logic.CanAccessAudio(currentUser, audio); !can {
		response.Forbidden(c, msg)
		return
	}

	// Lấy danh sách progress của user cho các episodes này
	var progresses []domain.ListeningProgress
	if userID > 0 {
		h.db.Where("user_id = ? AND audio_id = ?", userID, audio.ID).Find(&progresses)
	}
	progressByEp := lo.KeyBy(progresses, func(p domain.ListeningProgress) uint {
		return p.EpisodeID
	})

	completedAll := false
	if userID > 0 {
		var uState domain.UserAudioState
		if err := h.db.Where("user_id = ? AND audio_id = ?", userID, audio.ID).Take(&uState).Error; err == nil && uState.CompletedAll {
			completedAll = true
		}
	}

	// Gắn progress và trạng thái VIP/Nghe thử/Khóa từ một nguồn sự thật duy nhất (policy_engine)
	for i := range episodes {
		if p, found := progressByEp[episodes[i].ID]; found {
			episodes[i].Completed = p.Completed
			episodes[i].ProgressPercent = p.ProgressPercent
			episodes[i].PositionSeconds = p.PositionSeconds
		}
		if completedAll {
			episodes[i].Completed = true
			episodes[i].ProgressPercent = 100
		}
		ev := logic.EvaluateEpisodeAccess(currentUser, vipAccess, audio, episodes[i])
		episodes[i].IsVIP = ev.IsVip
		episodes[i].IsFreePreview = ev.IsFreePreview
		episodes[i].IsLocked = ev.IsLocked
	}
	audio.Episodes = episodes
	audio.TotalEpisodes = len(episodes)
	audio.TagNames = lo.Map(audio.Tags, func(t domain.Tag, _ int) string { return t.Name })
	if audio.Category != nil {
		audio.CategoryName = audio.Category.Name
	}
	audio.FormattedDuration = logic.FormatDuration(audio.TotalDurationSeconds)

	// Kiểm tra Favorite
	if userID > 0 {
		var favCount int64
		h.db.Model(&domain.Favorite{}).Where("user_id = ? AND audio_id = ?", userID, audio.ID).Count(&favCount)
		audio.IsFavorite = favCount > 0
	}

	// Tính Resume State chuẩn xác bằng Pure Function và % hoàn thành theo tổng thời lượng video gốc (>= 98%)
	resume := logic.CalculateResumeState(audio, episodes, progresses)
	overallPct, overallCompleted, _ := logic.CalculateOverallAudioProgress(audio, episodes, progresses)
	audio.LastPositionSeconds = resume.LastPositionSeconds
	audio.ProgressPercent = overallPct
	audio.FormattedPosition = resume.FormattedPosition
	audio.CurrentEpisodeID = resume.CurrentEpisodeID
	audio.CurrentEpisodeNumber = resume.CurrentEpisodeNumber
	if completedAll || overallCompleted {
		audio.CompletedAll = true
		if completedAll {
			audio.ProgressPercent = 100
		}
	}
	// Lấy số lượt xem (View Count): 1 user nghe >= 15% của 1 tập = 1 view duy nhất, không cộng dồn của 1 user
	var viewCount int64
	h.db.Model(&domain.ListeningProgress{}).
		Where("audio_id = ? AND progress_percent >= 15.0", audio.ID).
		Distinct("user_id").
		Count(&viewCount)
	audio.ViewCount = viewCount

	response.OK(c, audio, nil)
}

// GetRelatedAudios scans the full active catalog and returns 4-tier ranked related audios,
// guaranteeing all sibling parts of the same series (both earlier and later parts) appear first.
func (h *Handler) GetRelatedAudios(c *gin.Context) {
	idStr := strings.TrimSpace(c.Param("id"))
	audioID64, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil || audioID64 == 0 {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	var current domain.Audio
	if err := h.db.Preload("Category").Preload("Tags").First(&current, uint(audioID64)).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}
	current.TagNames = lo.Map(current.Tags, func(t domain.Tag, _ int) string { return t.Name })
	if current.Category != nil {
		current.CategoryName = current.Category.Name
	}

	limit := 60
	if limitStr := strings.TrimSpace(c.Query("limit")); limitStr != "" {
		if parsed, convErr := strconv.Atoi(limitStr); convErr == nil && parsed > 0 {
			if parsed > 120 {
				parsed = 120
			}
			limit = parsed
		}
	}

	var candidates []domain.Audio
	if err := h.db.Model(&domain.Audio{}).
		Select(catalogAudioSelectColumns).
		Where("youtube_videos.id != ? AND COALESCE(youtube_videos.status, '') IN (?, ?)", current.ID, "", domain.StatusActive).
		Find(&candidates).Error; err != nil {
		response.Internal(c, "Lỗi truy vấn danh sách audio liên quan: "+err.Error())
		return
	}

	if len(candidates) == 0 {
		c.Header("Cache-Control", "public, max-age=15, must-revalidate")
		response.OK(c, []logic.RelatedAudioMatch{}, gin.H{
			"total":             0,
			"seriesCount":       0,
			"currentPartNumber": nil,
		})
		return
	}

	// Batch-load categories
	var categories []domain.Category
	_ = h.db.Find(&categories).Error
	catByID := make(map[uint]*domain.Category, len(categories))
	for i := range categories {
		cat := categories[i]
		catByID[cat.ID] = &cat
	}

	// Batch-load tags for all active audios in one join query
	type audioTagRow struct {
		AudioID uint   `gorm:"column:audio_id"`
		TagName string `gorm:"column:tag_name"`
	}
	var tagRows []audioTagRow
	_ = h.db.Table("audio_tags").
		Select("audio_tags.audio_id as audio_id, tags.name as tag_name").
		Joins("JOIN tags ON tags.id = audio_tags.tag_id").
		Scan(&tagRows).Error
	tagsByAudio := make(map[uint][]string)
	for _, tr := range tagRows {
		if tr.AudioID > 0 && tr.TagName != "" {
			tagsByAudio[tr.AudioID] = append(tagsByAudio[tr.AudioID], tr.TagName)
		}
	}

	// Batch-load view counts so non-series tie-breaking uses real popularity
	type viewRow struct {
		AudioID uint  `gorm:"column:audio_id"`
		Views   int64 `gorm:"column:views"`
	}
	var viewRows []viewRow
	_ = h.db.Model(&domain.ListeningProgress{}).
		Select("audio_id, COUNT(DISTINCT user_id) as views").
		Where("progress_percent >= 15.0").
		Group("audio_id").
		Scan(&viewRows).Error
	viewsByAudio := make(map[uint]int64, len(viewRows))
	for _, vr := range viewRows {
		viewsByAudio[vr.AudioID] = vr.Views
	}

	for i := range candidates {
		cid := candidates[i].ID
		if cat, ok := catByID[candidates[i].CategoryID]; ok {
			candidates[i].Category = cat
			candidates[i].CategoryName = cat.Name
		}
		if tnames, ok := tagsByAudio[cid]; ok {
			candidates[i].TagNames = tnames
		}
		candidates[i].ViewCount = viewsByAudio[cid]
	}

	ranked := logic.RankRelatedAudios(current, candidates, limit)

	// Hydrate episode counts and formatted durations only for the returned matches
	if len(ranked.Matches) > 0 {
		matchedIDs := make([]uint, 0, len(ranked.Matches))
		for _, m := range ranked.Matches {
			matchedIDs = append(matchedIDs, m.Audio.ID)
		}
		type epCountRow struct {
			AudioID uint `gorm:"column:audio_id"`
			Total   int  `gorm:"column:total"`
		}
		var epCounts []epCountRow
		_ = h.db.Model(&domain.Episode{}).
			Select("audio_id, COUNT(*) as total").
			Where("audio_id IN ?", matchedIDs).
			Group("audio_id").
			Scan(&epCounts).Error
		epCountMap := make(map[uint]int, len(epCounts))
		for _, row := range epCounts {
			epCountMap[row.AudioID] = row.Total
		}

		for i := range ranked.Matches {
			a := &ranked.Matches[i].Audio
			a.FormattedDuration = logic.FormatDuration(a.TotalDurationSeconds)
			a.TotalEpisodes = epCountMap[a.ID]
			if a.TotalEpisodes <= 0 {
				a.TotalEpisodes = 1
			}
		}
	}

	c.Header("Cache-Control", "public, max-age=15, must-revalidate")
	response.OK(c, ranked.Matches, gin.H{
		"total":             len(ranked.Matches),
		"seriesCount":       ranked.SeriesCount,
		"currentPartNumber": ranked.CurrentPartNumber,
	})
}

func (h *Handler) GetImportQuota(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	if userID == 0 {
		response.OK(c, gin.H{
			"isGuest":          true,
			"isVipOrAdmin":     false,
			"todayImportCount": 0,
			"maxImportsPerDay": logic.MaxFreeImportsPerDay,
			"remaining":        0,
			"canImport":        false,
			"reason":           "Khách vãng lai không thể nhập link. Vui lòng đăng nhập hoặc nâng cấp tài khoản.",
		}, nil)
		return
	}

	var currentUser domain.User
	if err := h.db.First(&currentUser, userID).Error; err != nil {
		response.NotFound(c, "Người dùng không tồn tại")
		return
	}

	vipAccess := logic.ResolveUserVIPAccess(h.db, currentUser)
	isVipOrAdmin := vipAccess.IsAdmin || vipAccess.HasFeature(domain.FeatureUnlimitedImport)

	now := time.Now()
	startOfDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())

	var todayCount int64
	h.db.Model(&domain.Audio{}).
		Where("created_by = ? AND created_at >= ?", currentUser.ID, startOfDay).
		Count(&todayCount)

	siteCfg := h.loadSiteConfig()
	canImport, reason := logic.CanImportYouTubeWithAccess(currentUser, vipAccess, int(todayCount), siteCfg)

	remaining := siteCfg.FreeImportDailyLimit - int(todayCount)
	if remaining < 0 {
		remaining = 0
	}
	if isVipOrAdmin {
		remaining = 999999
	}

	response.OK(c, gin.H{
		"isGuest":          false,
		"isVipOrAdmin":     isVipOrAdmin,
		"todayImportCount": todayCount,
		"maxImportsPerDay": siteCfg.FreeImportDailyLimit,
		"remaining":        remaining,
		"canImport":        canImport,
		"reason":           reason,
	}, nil)
}

func (h *Handler) ImportYouTube(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var currentUser domain.User
	h.db.First(&currentUser, userID)

	// 1. Kiểm tra chính sách hạn mức ngày theo user_id và mốc 00:00 của ngày hôm nay
	now := time.Now()
	startOfDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	var todayCount int64
	h.db.Model(&domain.Audio{}).
		Where("created_by = ? AND created_at >= ?", currentUser.ID, startOfDay).
		Count(&todayCount)

	siteCfg := h.loadSiteConfig()
	vipAccess := logic.ResolveUserVIPAccess(h.db, currentUser)
	if can, msg := logic.CanImportYouTubeWithAccess(currentUser, vipAccess, int(todayCount), siteCfg); !can {
		response.Forbidden(c, msg)
		return
	}

	var req ImportYouTubeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "URL YouTube không được để trống")
		return
	}

	// 2. Pure Regex bóc tách Video ID
	videoIDRes := logic.ExtractYouTubeVideoID(req.URL)
	if videoIDRes.IsError() {
		response.BadRequest(c, videoIDRes.Error().Error())
		return
	}
	videoID := videoIDRes.MustGet()

	// 3. Kiểm tra trùng lặp
	var existing domain.Audio
	if err := h.db.Preload("Category").Preload("Tags").Preload("Episodes").Where("youtube_video_id = ?", videoID).First(&existing).Error; err == nil {
		existing.TotalEpisodes = len(existing.Episodes)
		existing.FormattedDuration = logic.FormatDuration(existing.TotalDurationSeconds)
		existing.TagNames = lo.Map(existing.Tags, func(t domain.Tag, _ int) string { return t.Name })
		if existing.Category != nil {
			existing.CategoryName = existing.Category.Name
		}
		response.OK(c, gin.H{
			"duplicate": true,
			"message":   "Video này đã tồn tại trong thư viện",
			"audio":     existing,
		}, nil)
		return
	}

	// 4. Lấy Metadata từ YouTube (Innertube / oEmbed) & kiểm tra quyền phát công khai
	meta, err := external.FetchYouTubeMetadata(videoID)
	if err != nil {
		msg := strings.TrimSpace(err.Error())
		if msg == "" {
			msg = "Video YouTube không tồn tại, ở chế độ riêng tư hoặc không thể phát"
		}
		response.BadRequest(c, msg)
		return
	}

	verifiedStreamStatus := domain.StreamStatusUnknown
	var verifiedStreamAt *time.Time
	verifiedMime := ""
	if !meta.PlayabilityVerified && h.streamExtractor != nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
		info, extErr := h.streamExtractor.Extract(ctx, videoID)
		cancel()
		if extErr != nil {
			classified := external.ClassifyExtractorError(extErr)
			response.BadRequest(c, classified.Message)
			return
		}
		nowUTC := time.Now().UTC()
		verifiedStreamStatus = domain.StreamStatusOK
		verifiedStreamAt = &nowUTC
		if info != nil {
			verifiedMime = info.MIME
			if strings.TrimSpace(meta.Description) == "" && strings.TrimSpace(info.Description) != "" {
				meta.Description = strings.TrimSpace(info.Description)
			}
			if len(meta.Keywords) == 0 && len(info.Keywords) > 0 {
				meta.Keywords = append(meta.Keywords, info.Keywords...)
			}
		}
	}

	if strings.TrimSpace(meta.Description) == "" && strings.TrimSpace(req.Description) != "" {
		meta.Description = strings.TrimSpace(req.Description)
	}
	if len(meta.Keywords) == 0 && len(req.Keywords) > 0 {
		meta.Keywords = append(meta.Keywords, req.Keywords...)
	}

	// 5. Suy luận thời lượng (Duration Inference)
	duration := external.InferDurationFromMetadata(meta, req.DurationSeconds)
	if duration <= 0 {
		duration = req.BlockSizeSeconds
		if duration <= 0 {
			duration = 3600 // Mặc định 1 giờ an toàn thay vì 16 giờ
		}
	}

	// 6. Auto-classify missing CategoryID and/or Tags using DB + metadata signals
	categoryID := req.CategoryID
	var catCheck domain.Category
	hasValidCat := categoryID > 0 && h.db.First(&catCheck, categoryID).Error == nil

	shouldAutoTags := len(req.Tags) == 0 || (req.AutoClassify != nil && *req.AutoClassify)
	finalTags := req.Tags
	if !hasValidCat || shouldAutoTags {
		cls := h.classifyWithDB(logic.ClassifyInput{
			Title:           meta.Title,
			Description:     meta.Description,
			Author:          meta.Author,
			Keywords:        meta.Keywords,
			DurationSeconds: duration,
			ExistingTags:    req.Tags,
		})
		if !hasValidCat && cls.CategoryID > 0 {
			categoryID = cls.CategoryID
		}
		if shouldAutoTags && len(cls.Tags) > 0 {
			finalTags = suggestedTagNames(cls.Tags)
		}
	}

	// 7. Transactional Persistence (GORM Atomic Transaction)
	var newAudio domain.Audio
	err = h.db.Transaction(func(tx *gorm.DB) error {
		freeCount := 1
		if req.FreeEpisodesCount != nil {
			freeCount = *req.FreeEpisodesCount
			if freeCount < 0 {
				freeCount = 0
			}
		}

		// Chỉ Admin mới được phép gắn cờ nội dung độc quyền VIP
		isVIPOnly := req.IsVIPOnly && currentUser.Role == domain.RoleAdmin

		newAudio = domain.Audio{
			YoutubeVideoID:       videoID,
			YoutubeURL:           fmt.Sprintf("https://www.youtube.com/watch?v=%s", videoID),
			Title:                meta.Title,
			Author:               meta.Author,
			Description:          meta.Description,
			ThumbnailURL:         meta.ThumbnailURL,
			TotalDurationSeconds: duration,
			CategoryID:           categoryID,
			Status:               domain.StatusActive,
			StreamStatus:         verifiedStreamStatus,
			StreamCheckedAt:      verifiedStreamAt,
			AudioMime:            verifiedMime,
			IsVIPOnly:            isVIPOnly,
			FreeEpisodesCount:    &freeCount,
			CreatedBy:            currentUser.ID, // Ghi nhận ID người nhập
		}

		if err := tx.Create(&newAudio).Error; err != nil {
			return err
		}

		// Chia các tập logic dựa trên thiết lập của người dùng (2h, 4h, v.v.)
		blockSize := req.BlockSizeSeconds
		if blockSize <= 0 {
			blockSize = 14400 // Mặc định 4h nếu không truyền
		}
		epDrafts := logic.ComputeLogicalEpisodes(newAudio.ID, duration, blockSize)
		for _, draft := range epDrafts {
			isVIP := isVIPOnly && (draft.EpisodeNumber > freeCount || freeCount == 0)
			ep := domain.Episode{
				AudioID:         newAudio.ID,
				EpisodeNumber:   draft.EpisodeNumber,
				Title:           draft.Title,
				StartSeconds:    draft.StartSeconds,
				EndSeconds:      draft.EndSeconds,
				DurationSeconds: draft.DurationSeconds,
				IsVIP:           isVIP,
			}
			if err := tx.Create(&ep).Error; err != nil {
				return err
			}
		}

		// Gắn & tự tạo các tags còn thiếu theo slug chuẩn hóa
		tagsToAdd, tagErr := ResolveOrCreateTags(tx, finalTags)
		if tagErr != nil {
			return tagErr
		}
		if len(tagsToAdd) > 0 {
			if err := tx.Model(&newAudio).Association("Tags").Append(tagsToAdd); err != nil {
				return err
			}
		}

		return nil
	})

	if err != nil {
		response.Internal(c, "Lỗi lưu trữ Audio: "+err.Error())
		return
	}

	// Trả về Audio hoàn chỉnh
	h.db.Preload("Category").Preload("Tags").Preload("Episodes").First(&newAudio, newAudio.ID)
	newAudio.TotalEpisodes = len(newAudio.Episodes)
	newAudio.FormattedDuration = logic.FormatDuration(newAudio.TotalDurationSeconds)
	newAudio.TagNames = lo.Map(newAudio.Tags, func(t domain.Tag, _ int) string { return t.Name })
	if newAudio.Category != nil {
		newAudio.CategoryName = newAudio.Category.Name
	}

	// Gửi thông báo an toàn về audio mới vào Notification Center (tự lọc trùng và kiểm tra cài đặt)
	newNotif := domain.Notification{
		UserID:    currentUser.ID,
		Title:     "Audio mới sẵn sàng: " + newAudio.Title,
		Message:   fmt.Sprintf("Audio '%s' (%s, %d tập) đã được xử lý và thêm vào danh mục.", newAudio.Title, newAudio.FormattedDuration, newAudio.TotalEpisodes),
		Type:      "NEW_EPISODE",
		Link:      fmt.Sprintf("/player/%d", newAudio.ID),
		IsRead:    false,
		CreatedAt: time.Now().UTC(),
	}
	notification.CreateSafeNotification(h.db, newNotif)

	h.notifyTaxonomyChanged()
	h.probeStreamAsync(newAudio.ID, newAudio.YoutubeVideoID)

	response.Created(c, gin.H{
		"audio":     newAudio,
		"duplicate": false,
	})
}

func (h *Handler) UpdateAudio(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	// Phân quyền chặt chẽ: Phải là ADMIN hoặc chính người tạo Audio (Owner)
	if userRole != domain.RoleAdmin && (audio.CreatedBy == 0 || audio.CreatedBy != userID) {
		response.Forbidden(c, "Bạn không có quyền chỉnh sửa Audio này")
		return
	}

	var req UpdateAudioRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu không hợp lệ")
		return
	}

	updates := map[string]interface{}{}
	if req.Title != "" {
		updates["title"] = req.Title
	}
	if req.Author != nil {
		updates["author_name"] = *req.Author
	}
	if req.Description != nil {
		updates["description"] = *req.Description
	}
	if req.CategoryID > 0 {
		updates["category_id"] = req.CategoryID
	}
	if req.Status != "" {
		nextStatus := strings.ToUpper(strings.TrimSpace(req.Status))
		if userRole != domain.RoleAdmin {
			if strings.EqualFold(audio.Status, domain.StatusHidden) {
				response.Forbidden(c, "Audio này đang bị quản trị viên ẩn, bạn không thể thay đổi trạng thái hiển thị")
				return
			}
			if nextStatus != domain.StatusActive && nextStatus != domain.StatusPrivate {
				response.BadRequest(c, "Trạng thái không hợp lệ (chỉ hỗ trợ ACTIVE hoặc PRIVATE)")
				return
			}
		} else if nextStatus != domain.StatusActive && nextStatus != domain.StatusPrivate && nextStatus != domain.StatusHidden {
			response.BadRequest(c, "Trạng thái không hợp lệ")
			return
		}
		updates["status"] = nextStatus
	}
	if userRole == domain.RoleAdmin {
		if req.IsVIPOnly != nil {
			updates["is_vip_only"] = *req.IsVIPOnly
		}
		if req.FreeEpisodesCount != nil {
			updates["free_episodes_count"] = *req.FreeEpisodesCount
		}
		if req.ThumbnailURL != nil {
			updates["thumbnail_url"] = strings.TrimSpace(*req.ThumbnailURL)
		}
		if req.TotalDurationSeconds != nil && *req.TotalDurationSeconds > 0 {
			updates["duration_seconds"] = *req.TotalDurationSeconds
		}
		rawSource := strings.TrimSpace(req.YoutubeURL)
		if rawSource == "" {
			rawSource = strings.TrimSpace(req.YoutubeVideoID)
		}
		if rawSource != "" {
			vidRes := logic.ExtractYouTubeVideoID(rawSource)
			if vidRes.IsError() {
				response.BadRequest(c, vidRes.Error().Error())
				return
			}
			vid := vidRes.MustGet()
			if vid != audio.YoutubeVideoID {
				var dup int64
				h.db.Model(&domain.Audio{}).Where("youtube_video_id = ? AND id <> ?", vid, audio.ID).Count(&dup)
				if dup > 0 {
					response.BadRequest(c, "Video YouTube này đã tồn tại trên hệ thống")
					return
				}
			}
			updates["youtube_video_id"] = vid
			updates["youtube_url"] = fmt.Sprintf("https://www.youtube.com/watch?v=%s", vid)
			updates["stream_status"] = domain.StreamStatusUnknown
			if h.streamCache != nil && audio.YoutubeVideoID != vid {
				h.streamCache.Invalidate(audio.YoutubeVideoID)
			}
		}
	}

	// Đồng bộ trạng thái VIP và số tập miễn phí của các tập (chỉ ADMIN)
	if userRole == domain.RoleAdmin && (req.IsVIPOnly != nil || req.FreeEpisodesCount != nil) {
		vipOnly := audio.IsVIPOnly
		if req.IsVIPOnly != nil {
			vipOnly = *req.IsVIPOnly
		}
		freeLimit := 1
		if audio.FreeEpisodesCount != nil {
			freeLimit = *audio.FreeEpisodesCount
		}
		if req.FreeEpisodesCount != nil {
			freeLimit = *req.FreeEpisodesCount
		}
		if !vipOnly {
			_ = h.db.Model(&domain.Episode{}).Where("audio_id = ?", audio.ID).Update("is_vip", false)
		} else {
			if freeLimit <= 0 {
				_ = h.db.Model(&domain.Episode{}).Where("audio_id = ?", audio.ID).Update("is_vip", true)
			} else {
				_ = h.db.Model(&domain.Episode{}).Where("audio_id = ? AND episode_number <= ?", audio.ID, freeLimit).Update("is_vip", false)
				_ = h.db.Model(&domain.Episode{}).Where("audio_id = ? AND episode_number > ?", audio.ID, freeLimit).Update("is_vip", true)
			}
		}
	}

	if len(updates) > 0 {
		if err := h.db.Model(&audio).Updates(updates).Error; err != nil {
			response.Internal(c, "Không thể cập nhật Audio")
			return
		}
	}

	// Cập nhật Tags nếu có truyền req.Tags
	if req.Tags != nil {
		tagsToAdd, tagErr := ResolveOrCreateTags(h.db, req.Tags)
		if tagErr != nil {
			response.Internal(c, "Không thể cập nhật thẻ: "+tagErr.Error())
			return
		}
		_ = h.db.Model(&audio).Association("Tags").Replace(tagsToAdd)
		h.notifyTaxonomyChanged()
	}

	h.db.Preload("Category").Preload("Tags").First(&audio, id)
	audio.TagNames = lo.Map(audio.Tags, func(t domain.Tag, _ int) string { return t.Name })
	if audio.Category != nil {
		audio.CategoryName = audio.Category.Name
	}
	response.OK(c, audio, nil)
}

func (h *Handler) DeleteAudio(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	// Phân quyền chặt chẽ: Phải là ADMIN hoặc chính người tạo Audio (Owner)
	if userRole != domain.RoleAdmin && (audio.CreatedBy == 0 || audio.CreatedBy != userID) {
		response.Forbidden(c, "Bạn không có quyền xóa Audio này")
		return
	}

	err := h.db.Transaction(func(tx *gorm.DB) error {
		// 1. Xóa các quan hệ many-to-many trong bảng audio_tags
		if err := tx.Exec("DELETE FROM audio_tags WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa quan hệ thẻ (audio_tags): %w", err)
		}

		// 2. Xóa tiến độ nghe (listening_progress) liên quan
		if err := tx.Exec("DELETE FROM listening_progress WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa tiến độ nghe: %w", err)
		}

		// 3. Xóa lịch sử nghe (listening_history) liên quan
		if err := tx.Exec("DELETE FROM listening_history WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa lịch sử nghe: %w", err)
		}

		// 4. Xóa yêu thích (favorites) liên quan
		if err := tx.Exec("DELETE FROM favorites WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa yêu thích: %w", err)
		}

		// 5. Xóa trạng thái audio theo user (user_audio_states)
		if err := tx.Exec("DELETE FROM user_audio_states WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa trạng thái người dùng: %w", err)
		}

		// 6. Xóa các tập logic (episodes) liên quan
		if err := tx.Exec("DELETE FROM episodes WHERE audio_id = ?", audio.ID).Error; err != nil {
			return fmt.Errorf("lỗi xóa danh sách tập: %w", err)
		}

		// 7. Xóa bản ghi audio chính trong bảng youtube_videos
		if err := tx.Delete(&audio).Error; err != nil {
			return fmt.Errorf("lỗi xóa bản ghi audio: %w", err)
		}

		return nil
	})

	if err != nil {
		response.Internal(c, "Không thể xóa Audio: "+err.Error())
		return
	}
	h.notifyTaxonomyChanged()
	middleware.RecordAudit(h.db, c, "audio_delete", "audio", fmt.Sprint(audio.ID), audio.Title, "")
	response.OK(c, gin.H{"message": "Đã xóa Audio thành công"}, nil)
}

func (h *Handler) RefreshAudio(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	if userRole != domain.RoleAdmin && audio.CreatedBy != userID {
		response.Forbidden(c, "Bạn chỉ có quyền làm mới thông tin audio do chính mình tải lên")
		return
	}

	meta, err := external.FetchYouTubeMetadata(audio.YoutubeVideoID)
	if err != nil {
		response.BadRequest(c, "Không thể lấy thông tin từ YouTube: "+err.Error())
		return
	}
	h.db.Model(&audio).Updates(map[string]interface{}{
		"title":         meta.Title,
		"author_name":   meta.Author,
		"thumbnail_url": meta.ThumbnailURL,
	})

	h.db.Preload("Category").Preload("Tags").First(&audio, id)
	response.OK(c, audio, nil)
}

func (h *Handler) PreviewYouTube(c *gin.Context) {
	url := c.Query("url")
	if url == "" {
		var req struct {
			URL string `json:"url"`
		}
		if err := c.ShouldBindJSON(&req); err == nil {
			url = req.URL
		}
	}

	videoIDRes := logic.ExtractYouTubeVideoID(url)
	if videoIDRes.IsError() {
		response.BadRequest(c, videoIDRes.Error().Error())
		return
	}
	videoID := videoIDRes.MustGet()

	meta, err := external.FetchYouTubeMetadata(videoID)
	if err != nil {
		msg := strings.TrimSpace(err.Error())
		if msg == "" {
			msg = "Video YouTube không tồn tại, ở chế độ riêng tư hoặc không thể phát"
		}
		response.BadRequest(c, msg)
		return
	}

	classification := h.classifyWithDB(logic.ClassifyInput{
		Title:           meta.Title,
		Description:     meta.Description,
		Author:          meta.Author,
		Keywords:        meta.Keywords,
		DurationSeconds: meta.DurationSeconds,
	})

	response.OK(c, gin.H{
		"videoId":           meta.VideoID,
		"title":             meta.Title,
		"author":            meta.Author,
		"thumbnailUrl":      meta.ThumbnailURL,
		"durationSeconds":   meta.DurationSeconds,
		"formattedDuration": meta.FormattedDuration,
		"description":       meta.Description,
		"keywords":          meta.Keywords,
		"classification":    classification,
	}, nil)
}

type streamTokenRequest struct {
	EpisodeID     uint   `json:"episodeId"`
	EpisodeNumber int    `json:"episodeNumber"`
	Quality       string `json:"quality"`
	PreferM4A     *bool  `json:"preferM4a"`
}

// CreateStreamToken verifies episode access via policy_engine, warms the stream URL cache,
// and returns a short-lived HMAC stream token for HTML5 <audio>.
func (h *Handler) CreateStreamToken(c *gin.Context) {
	if h.streamTokens == nil {
		response.Internal(c, "Dịch vụ stream chưa được cấu hình")
		return
	}

	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}
	if !canViewAudioRecord(audio, userID, middleware.GetCurrentUserRole(c)) {
		response.Forbidden(c, "Audio này hiện không khả dụng để phát")
		return
	}

	var req streamTokenRequest
	_ = c.ShouldBindJSON(&req)
	if req.EpisodeID == 0 {
		if epIDStr := c.Query("episodeId"); epIDStr != "" {
			if parsed, err := strconv.ParseUint(epIDStr, 10, 32); err == nil {
				req.EpisodeID = uint(parsed)
			}
		}
	}
	if req.EpisodeNumber == 0 {
		if epNumStr := c.Query("episodeNumber"); epNumStr != "" {
			if parsed, err := strconv.Atoi(epNumStr); err == nil {
				req.EpisodeNumber = parsed
			}
		}
	}
	if strings.TrimSpace(req.Quality) == "" {
		req.Quality = c.Query("quality")
	}
	if strings.TrimSpace(req.Quality) == "" {
		req.Quality = h.defaultStreamQuality
	}
	requireM4A := false
	if req.PreferM4A != nil {
		requireM4A = *req.PreferM4A
	} else if preferQ := c.Query("preferM4a"); preferQ != "" {
		requireM4A = strings.EqualFold(strings.TrimSpace(preferQ), "true") || strings.TrimSpace(preferQ) == "1"
	}
	extractOpts := (external.ExtractOptions{
		Quality:    req.Quality,
		RequireM4A: requireM4A,
	}).Normalized()

	var currentUser domain.User
	if userID > 0 {
		if err := h.db.First(&currentUser, userID).Error; err != nil {
			currentUser = domain.User{ID: userID, Role: domain.RoleUser, Membership: domain.MembershipFree}
		}
	} else {
		currentUser = domain.User{Role: domain.RoleGuest, IsGuest: true, Membership: domain.MembershipFree}
	}

	var episodes []domain.Episode
	h.db.Where("audio_id = ?", audio.ID).Order("episode_number ASC").Find(&episodes)

	var targetEp domain.Episode
	foundEp := false
	if req.EpisodeID > 0 {
		for _, ep := range episodes {
			if ep.ID == req.EpisodeID {
				targetEp = ep
				foundEp = true
				break
			}
		}
	} else if req.EpisodeNumber > 0 {
		for _, ep := range episodes {
			if ep.EpisodeNumber == req.EpisodeNumber {
				targetEp = ep
				foundEp = true
				break
			}
		}
	} else if len(episodes) > 0 {
		targetEp = episodes[0]
		foundEp = true
	}

	if !foundEp {
		targetEp = domain.Episode{EpisodeNumber: 1, IsVIP: audio.IsVIPOnly}
	}

	vipAccess := logic.ResolveUserVIPAccess(h.db, currentUser)
	if ev := logic.EvaluateEpisodeAccess(currentUser, vipAccess, audio, targetEp); ev.IsLocked {
		response.Forbidden(c, ev.Reason)
		return
	}

	guestKey := ""
	if userID == 0 {
		guestKey = c.ClientIP()
	}

	ttl := h.streamTokenTTL
	if ttl <= 0 {
		ttl = 6 * time.Hour
	}

	token, expiresAt, err := h.streamTokens.GenerateWithOptions(audio.YoutubeVideoID, audio.ID, userID, guestKey, ttl, extractOpts)
	if err != nil {
		response.Internal(c, "Không thể tạo stream token")
		return
	}

	if h.streamCache != nil {
		h.streamCache.WarmWithOptions(audio.YoutubeVideoID, extractOpts)
	}

	streamPath := fmt.Sprintf("/stream/%s?st=%s", audio.YoutubeVideoID, token)
	streamURL := streamPath
	if h.streamBaseURL != "" {
		streamURL = h.streamBaseURL + streamPath
	}

	response.OK(c, gin.H{
		"streamToken":  token,
		"videoId":      audio.YoutubeVideoID,
		"streamPath":   streamPath,
		"streamUrl":    streamURL,
		"expiresAt":    expiresAt.UTC().Format(time.RFC3339),
		"streamStatus": audio.StreamStatus,
		"audioMime":    audio.AudioMime,
		"quality":      extractOpts.Quality,
	}, nil)
}

// OpenYouTubeSynced verifies VIP RBAC + yt_sync quota, consumes 1 credit atomically, and redirects to YouTube at t.
func (h *Handler) OpenYouTubeSynced(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}
	if !canViewAudioRecord(audio, userID, userRole) {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	var currentUser domain.User
	if err := h.db.First(&currentUser, userID).Error; err != nil {
		response.Unauthorized(c, "Vui lòng đăng nhập để sử dụng tính năng này")
		return
	}

	sec := 0
	if rawT := strings.TrimSpace(c.Query("t")); rawT != "" {
		if parsed, err := strconv.Atoi(rawT); err == nil && parsed > 0 {
			sec = parsed
		}
	}

	_, allowed, code, msg := logic.ConsumeYouTubeSync(h.db, currentUser, audio.ID, sec)
	if !allowed {
		c.JSON(403, gin.H{
			"success": false,
			"code":    code,
			"error":   msg,
		})
		return
	}

	targetURL := fmt.Sprintf("https://www.youtube.com/watch?v=%s", audio.YoutubeVideoID)
	if sec > 0 {
		targetURL = fmt.Sprintf("%s&t=%ds", targetURL, sec)
	}
	c.Redirect(302, targetURL)
}

// CheckAudioStream probes whether the audio's YouTube video can be extracted for direct streaming
// and updates stream_status, stream_checked_at, and audio_mime in the database.
func (h *Handler) CheckAudioStream(c *gin.Context) {
	id := c.Param("id")
	userID := middleware.GetCurrentUserID(c)
	userRole := middleware.GetCurrentUserRole(c)

	var audio domain.Audio
	if err := h.db.First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}
	if userRole != domain.RoleAdmin && (audio.CreatedBy == 0 || audio.CreatedBy != userID) {
		response.Forbidden(c, "Bạn không có quyền kiểm tra stream của audio này")
		return
	}
	if h.streamExtractor == nil {
		response.Internal(c, "Stream extractor chưa được cấu hình")
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 25*time.Second)
	defer cancel()

	now := time.Now().UTC()
	info, err := h.streamExtractor.Extract(ctx, audio.YoutubeVideoID)
	if err != nil {
		h.db.Model(&audio).Updates(map[string]interface{}{
			"stream_status":     domain.StreamStatusFailed,
			"stream_checked_at": &now,
		})
		response.OK(c, gin.H{
			"audioId":         audio.ID,
			"streamStatus":    domain.StreamStatusFailed,
			"streamCheckedAt": now.Format(time.RFC3339),
			"error":           err.Error(),
		}, nil)
		return
	}

	updates := map[string]interface{}{
		"stream_status":     domain.StreamStatusOK,
		"stream_checked_at": &now,
		"audio_mime":        info.MIME,
	}
	if audio.TotalDurationSeconds <= 0 && info.ApproxDurationMs > 0 {
		updates["duration_seconds"] = int(info.ApproxDurationMs / 1000)
	}
	h.db.Model(&audio).Updates(updates)

	response.OK(c, gin.H{
		"audioId":         audio.ID,
		"streamStatus":    domain.StreamStatusOK,
		"streamCheckedAt": now.Format(time.RFC3339),
		"audioMime":       info.MIME,
		"durationSeconds": int(info.ApproxDurationMs / 1000),
		"source":          info.Source,
	}, nil)
}

func (h *Handler) probeStreamAsync(audioID uint, videoID string) {
	if h.streamExtractor == nil || audioID == 0 || videoID == "" {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		now := time.Now().UTC()
		info, err := h.streamExtractor.Extract(ctx, videoID)
		if err != nil {
			h.db.Model(&domain.Audio{}).Where("id = ?", audioID).Updates(map[string]interface{}{
				"stream_status":     domain.StreamStatusFailed,
				"stream_checked_at": &now,
			})
			return
		}
		h.db.Model(&domain.Audio{}).Where("id = ?", audioID).Updates(map[string]interface{}{
			"stream_status":     domain.StreamStatusOK,
			"stream_checked_at": &now,
			"audio_mime":        info.MIME,
		})
	}()
}
