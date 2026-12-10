package progress

import (
	"strconv"
	"time"

	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"
	"audio-app-backend/server/middleware"
	"audio-app-backend/server/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Handler struct {
	db *gorm.DB
}

func NewHandler(db *gorm.DB) *Handler {
	return &Handler{db: db}
}

type UpdateProgressRequest struct {
	AudioID         uint    `json:"audioId" binding:"required"`
	EpisodeID       uint    `json:"episodeId" binding:"required"`
	PositionSeconds int     `json:"positionSeconds"`
	ProgressPercent float64 `json:"progressPercent"`
	Completed       bool    `json:"completed"`
	ForceReset      bool    `json:"forceReset"`
}

type BatchProgressRequest struct {
	Items []UpdateProgressRequest `json:"items" binding:"required"`
}

func (h *Handler) RegisterRoutes(rg *gin.RouterGroup) {
	rg.PUT("/progress", middleware.RequireAuth(), h.UpdateProgress)
	rg.PUT("/progress/batch", middleware.RequireAuth(), h.BatchUpdateProgress)
	rg.GET("/progress/:audioId", middleware.RequireAuth(), h.GetLatestProgress)
	rg.DELETE("/progress/:audioId", middleware.RequireAuth(), h.DeleteAudioProgressAndHistory)
	rg.POST("/progress/:audioId/complete", middleware.RequireAuth(), h.SetAudioCompletedAll)
}

func (h *Handler) UpdateProgress(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req UpdateProgressRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu tiến trình không hợp lệ: "+err.Error())
		return
	}

	// Lấy thông tin thời lượng tập để tính toán chuẩn
	var ep domain.Episode
	dur := 14400
	if err := h.db.First(&ep, req.EpisodeID).Error; err == nil && ep.DurationSeconds > 0 {
		dur = ep.DurationSeconds
	}

	// Kiểm tra quyền hạn nghe tập VIP (tôn trọng RBAC feature vip_audio & freeEpisodesCount)
	var audio domain.Audio
	if err := h.db.First(&audio, req.AudioID).Error; err == nil && (audio.IsVIPOnly || ep.IsVIP) {
		var currentUser domain.User
		h.db.First(&currentUser, userID)
		vipAccess := logic.ResolveUserVIPAccess(h.db, currentUser)
		if ev := logic.EvaluateEpisodeAccess(currentUser, vipAccess, audio, ep); ev.IsLocked {
			response.Forbidden(c, ev.Reason)
			return
		}
	}

	// Tính toán qua Pure Function bảo đảm giới hạn và % chuẩn
	calc := logic.CalculateProgress(req.PositionSeconds, dur)

	// Bảo vệ chống request cũ/lỗi mạng ghi đè tiến trình hợp lệ xuống <= 5s khi không có cờ forceReset
	var existing domain.ListeningProgress
	if !req.ForceReset && calc.PositionSeconds <= 5 {
		if err := h.db.Where("user_id = ? AND episode_id = ?", userID, req.EpisodeID).First(&existing).Error; err == nil {
			if !existing.Completed && existing.PositionSeconds > 15 {
				response.OK(c, existing, nil)
				return
			}
		}
	}

	prog := domain.ListeningProgress{
		UserID:          userID,
		AudioID:         req.AudioID,
		EpisodeID:       req.EpisodeID,
		PositionSeconds: calc.PositionSeconds,
		DurationSeconds: calc.DurationSeconds,
		ProgressPercent: calc.ProgressPercent,
		Completed:       calc.Completed || req.Completed,
		UpdatedAt:       time.Now().UTC(),
	}

	// UPSERT an toàn trong suốt qua GORM (hỗ trợ cả SQLite lẫn MySQL)
	err := h.db.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "user_id"}, {Name: "episode_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"audio_id",
			"position_seconds",
			"duration_seconds",
			"progress_percent",
			"completed",
			"updated_at",
		}),
	}).Create(&prog).Error

	if err != nil {
		response.Internal(c, "Lỗi cập nhật tiến trình: "+err.Error())
		return
	}

	response.OK(c, prog, nil)
}

func (h *Handler) BatchUpdateProgress(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req BatchProgressRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu tiến trình không hợp lệ: "+err.Error())
		return
	}

	if len(req.Items) == 0 {
		response.OK(c, gin.H{"count": 0}, nil)
		return
	}

	episodeIDs := make([]uint, 0, len(req.Items))
	for _, item := range req.Items {
		episodeIDs = append(episodeIDs, item.EpisodeID)
	}
	existingByEp := make(map[uint]domain.ListeningProgress)
	var existingRows []domain.ListeningProgress
	if err := h.db.Where("user_id = ? AND episode_id IN ?", userID, episodeIDs).Find(&existingRows).Error; err == nil {
		for _, row := range existingRows {
			existingByEp[row.EpisodeID] = row
		}
	}

	now := time.Now().UTC()
	var progs []domain.ListeningProgress
	for _, item := range req.Items {
		var ep domain.Episode
		dur := 14400
		if err := h.db.First(&ep, item.EpisodeID).Error; err == nil && ep.DurationSeconds > 0 {
			dur = ep.DurationSeconds
		}

		calc := logic.CalculateProgress(item.PositionSeconds, dur)
		if !item.ForceReset && calc.PositionSeconds <= 5 {
			if existing, ok := existingByEp[item.EpisodeID]; ok && !existing.Completed && existing.PositionSeconds > 15 {
				continue
			}
		}

		progs = append(progs, domain.ListeningProgress{
			UserID:          userID,
			AudioID:         item.AudioID,
			EpisodeID:       item.EpisodeID,
			PositionSeconds: calc.PositionSeconds,
			DurationSeconds: calc.DurationSeconds,
			ProgressPercent: calc.ProgressPercent,
			Completed:       calc.Completed || item.Completed,
			UpdatedAt:       now,
		})
	}

	if len(progs) == 0 {
		response.OK(c, gin.H{"count": 0}, nil)
		return
	}

	err := h.db.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "user_id"}, {Name: "episode_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"audio_id",
			"position_seconds",
			"duration_seconds",
			"progress_percent",
			"completed",
			"updated_at",
		}),
	}).Create(&progs).Error

	if err != nil {
		response.Internal(c, "Lỗi đồng bộ tiến trình hàng loạt: "+err.Error())
		return
	}

	response.OK(c, gin.H{"count": len(progs)}, nil)
}

func (h *Handler) GetLatestProgress(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	audioID := c.Param("audioId")

	var prog domain.ListeningProgress
	if err := h.db.Where("user_id = ? AND audio_id = ?", userID, audioID).
		Order("updated_at DESC").First(&prog).Error; err != nil {
		response.NotFound(c, "Chưa có tiến trình nghe")
		return
	}

	response.OK(c, prog, nil)
}

// DeleteAudioProgressAndHistory removes the caller's listening progress, listening history, and completed state
// for an audio without touching the underlying audio catalog item.
func (h *Handler) DeleteAudioProgressAndHistory(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	audioID64, err := strconv.ParseUint(c.Param("audioId"), 10, 32)
	if err != nil || audioID64 == 0 {
		response.BadRequest(c, "Mã audio không hợp lệ")
		return
	}
	audioID := uint(audioID64)

	if err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ? AND audio_id = ?", userID, audioID).Delete(&domain.ListeningProgress{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND audio_id = ?", userID, audioID).Delete(&domain.ListeningHistory{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND audio_id = ?", userID, audioID).Delete(&domain.UserAudioState{}).Error; err != nil {
			return err
		}
		return nil
	}); err != nil {
		response.Internal(c, "Không thể xóa tiến trình nghe: "+err.Error())
		return
	}

	response.OK(c, gin.H{"audioId": audioID, "removed": true}, nil)
}

// SetAudioCompletedAll marks or unmarks an entire audio story as completed in a single user_audio_states row
// so multi-episode stories never bloat listening_progress.
func (h *Handler) SetAudioCompletedAll(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	audioID64, err := strconv.ParseUint(c.Param("audioId"), 10, 32)
	if err != nil || audioID64 == 0 {
		response.BadRequest(c, "Mã audio không hợp lệ")
		return
	}
	audioID := uint(audioID64)

	var audio domain.Audio
	if err := h.db.Select("id").First(&audio, audioID).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	var req struct {
		Completed *bool `json:"completed"`
	}
	_ = c.ShouldBindJSON(&req)
	completed := true
	if req.Completed != nil {
		completed = *req.Completed
	}

	now := time.Now().UTC()
	if completed {
		st := domain.UserAudioState{
			UserID:       userID,
			AudioID:      audioID,
			CompletedAll: true,
			UpdatedAt:    now,
		}
		if err := h.db.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}, {Name: "audio_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"completed_all", "updated_at"}),
		}).Create(&st).Error; err != nil {
			response.Internal(c, "Không thể cập nhật trạng thái hoàn thành: "+err.Error())
			return
		}
	} else {
		if err := h.db.Transaction(func(tx *gorm.DB) error {
			if err := tx.Where("user_id = ? AND audio_id = ?", userID, audioID).Delete(&domain.UserAudioState{}).Error; err != nil {
				return err
			}
			return tx.Model(&domain.ListeningProgress{}).
				Where("user_id = ? AND audio_id = ?", userID, audioID).
				Update("completed", false).Error
		}); err != nil {
			response.Internal(c, "Không thể bỏ trạng thái hoàn thành: "+err.Error())
			return
		}
	}

	response.OK(c, gin.H{"audioId": audioID, "completed": completed}, nil)
}
