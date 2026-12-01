package user

import (
	"encoding/base64"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"audio-app-backend/core/domain"
	"audio-app-backend/server/middleware"
	"audio-app-backend/server/response"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type Handler struct {
	db *gorm.DB
}

func NewHandler(db *gorm.DB) *Handler {
	return &Handler{db: db}
}

type UpdateProfileRequest struct {
	Username  string  `json:"username"`
	Email     string  `json:"email"`
	AvatarURL string  `json:"avatarUrl"`
	CoverURL  *string `json:"coverUrl"`
}

type LinkGoogleRequest struct {
	GoogleID  string `json:"googleId"`
	AvatarURL string `json:"avatarUrl"`
	Email     string `json:"email"`
}

type UpdatePasswordRequest struct {
	OldPassword string `json:"oldPassword" binding:"required"`
	NewPassword string `json:"newPassword" binding:"required,min=6"`
}

type UpdateRoleRequest struct {
	Role       string `json:"role"`
	Membership string `json:"membership"`
}

func (h *Handler) RegisterRoutes(rg *gin.RouterGroup) {
	// Public user profile route
	rg.GET("/users/:id", h.GetUserProfile)

	users := rg.Group("/users")
	users.Use(middleware.RequireAuth())
	{
		users.GET("", middleware.RequireAdmin(), h.GetUsers)
		users.PUT("/me", h.UpdateProfile)
		users.PUT("/me/password", h.UpdatePassword)
		users.POST("/me/link-google", h.LinkGoogle)
		users.PUT("/:id", middleware.RequireAdmin(), h.UpdateUserRole)
		users.DELETE("/:id", middleware.RequireAdmin(), h.DeleteUser)
	}
}

// GetUserProfile trả về thông tin hồ sơ theo ID người dùng
func (h *Handler) GetUserProfile(c *gin.Context) {
	idStr := c.Param("id")
	targetID, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil || targetID == 0 {
		response.BadRequest(c, "ID người dùng không hợp lệ")
		return
	}

	var u domain.User
	if err := h.db.First(&u, targetID).Error; err != nil {
		response.NotFound(c, "Không tìm thấy người dùng")
		return
	}

	currentUserID := middleware.GetCurrentUserID(c)
	isOwnerOrAdmin := (currentUserID > 0 && currentUserID == u.ID) || middleware.GetCurrentUserRole(c) == domain.RoleAdmin

	// Tính tổng giờ nghe từ listening_history
	var sumRes struct {
		TotalSec int64
	}
	h.db.Model(&domain.ListeningHistory{}).
		Select("COALESCE(SUM(duration_listened), 0) as total_sec").
		Where("user_id = ?", u.ID).
		Scan(&sumRes)
	hours := math.Round((float64(sumRes.TotalSec)/3600.0)*10) / 10

	// Đếm số audio do user này tải lên
	var uploadCount int64
	h.db.Model(&domain.Audio{}).Where("created_by = ?", u.ID).Count(&uploadCount)

	vipBadge := "Độc Giả Thân Thiết"
	if u.Role == domain.RoleAdmin {
		vipBadge = "ADMIN Sáng Lập"
	} else if (u.Role == domain.RoleVIP || u.Membership == domain.MembershipVIP) &&
		(u.VipExpiresAt == nil || u.VipExpiresAt.After(time.Now().UTC())) {
		vipBadge = "VIP 1 Tháng"
		if u.VipExpiresAt != nil {
			daysLeft := int(time.Until(*u.VipExpiresAt).Hours() / 24)
			if daysLeft >= 300 {
				vipBadge = "VIP 1 Năm"
			} else if daysLeft >= 75 {
				vipBadge = "VIP 3 Tháng"
			}
		}
	}

	profileData := gin.H{
		"id":          u.ID,
		"username":    u.Username,
		"avatarUrl":   u.AvatarURL,
		"coverUrl":    u.CoverURL,
		"role":        u.Role,
		"membership":  u.Membership,
		"vipBadge":    vipBadge,
		"totalHours":  hours,
		"uploadCount": uploadCount,
		"createdAt":   u.CreatedAt,
		"isOwner":     isOwnerOrAdmin,
	}

	if isOwnerOrAdmin {
		profileData["email"] = u.Email
		profileData["vipExpiresAt"] = u.VipExpiresAt
	}

	response.OK(c, profileData, nil)
}

func (h *Handler) GetUsers(c *gin.Context) {
	var users []domain.User
	if err := h.db.Order("created_at DESC").Find(&users).Error; err != nil {
		response.Internal(c, "Lỗi lấy danh sách người dùng")
		return
	}
	response.OK(c, users, nil)
}

const (
	MaxImageBase64Bytes = 64 * 1024
	MaxImageURLLength   = 2048
)

var safeDataImagePattern = regexp.MustCompile(`^data:image/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$`)

// validateImageInput validates an image URL or bounded base64 data URI (max 64KB decoded).
func validateImageInput(raw string, label string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}

	if strings.HasPrefix(strings.ToLower(trimmed), "data:") {
		matches := safeDataImagePattern.FindStringSubmatch(trimmed)
		if len(matches) != 3 {
			return "", fmt.Errorf("%s chỉ hỗ trợ ảnh PNG/JPG/WEBP/GIF ở định dạng Base64 hợp lệ", label)
		}
		decoded, err := base64.StdEncoding.DecodeString(matches[2])
		if err != nil {
			return "", fmt.Errorf("%s chứa dữ liệu Base64 không hợp lệ", label)
		}
		if len(decoded) == 0 {
			return "", fmt.Errorf("%s không chứa dữ liệu ảnh", label)
		}
		if len(decoded) > MaxImageBase64Bytes {
			return "", fmt.Errorf("%s dạng Base64 vượt quá giới hạn 64KB (%dKB)", label, (len(decoded)+1023)/1024)
		}
		return trimmed, nil
	}

	if len(trimmed) > MaxImageURLLength {
		return "", fmt.Errorf("Link %s không được vượt quá %d ký tự", label, MaxImageURLLength)
	}

	if strings.HasPrefix(trimmed, "/") && !strings.HasPrefix(trimmed, "//") {
		return trimmed, nil
	}

	parsed, err := url.ParseRequestURI(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("Link %s phải bắt đầu bằng http://, https:// hoặc là ảnh Base64 tối đa 64KB", label)
	}

	return trimmed, nil
}

func (h *Handler) UpdateProfile(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu không hợp lệ")
		return
	}

	updates := map[string]interface{}{}
	if trimmedName := strings.TrimSpace(req.Username); trimmedName != "" {
		if len([]rune(trimmedName)) > 50 {
			response.BadRequest(c, "Tên hiển thị không được vượt quá 50 ký tự")
			return
		}
		updates["username"] = trimmedName
	}
	if trimmedEmail := strings.TrimSpace(req.Email); trimmedEmail != "" {
		updates["email"] = trimmedEmail
	}
	if req.AvatarURL != "" {
		validAvatar, err := validateImageInput(req.AvatarURL, "Ảnh đại diện")
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		updates["avatar_url"] = validAvatar
	}
	if req.CoverURL != nil {
		validCover, err := validateImageInput(*req.CoverURL, "Hình nền")
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		updates["cover_url"] = validCover
	}

	if len(updates) > 0 {
		if err := h.db.Model(&domain.User{}).Where("id = ?", userID).Updates(updates).Error; err != nil {
			response.Internal(c, "Không thể cập nhật hồ sơ: "+err.Error())
			return
		}
	}

	var updatedUser domain.User
	h.db.First(&updatedUser, userID)

	response.OK(c, gin.H{"message": "Cập nhật thành công", "user": updatedUser}, nil)
}

func (h *Handler) LinkGoogle(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req LinkGoogleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu không hợp lệ")
		return
	}

	updates := map[string]interface{}{}
	if req.GoogleID != "" {
		updates["google_id"] = req.GoogleID
	}
	if req.AvatarURL != "" {
		updates["avatar_url"] = req.AvatarURL
	}

	if len(updates) > 0 {
		if err := h.db.Model(&domain.User{}).Where("id = ?", userID).Updates(updates).Error; err != nil {
			response.Internal(c, "Không thể liên kết tài khoản Google: "+err.Error())
			return
		}
	}

	var updatedUser domain.User
	h.db.First(&updatedUser, userID)

	response.OK(c, gin.H{"message": "Liên kết Google thành công", "user": updatedUser}, nil)
}

func (h *Handler) UpdatePassword(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req UpdatePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Mật khẩu mới phải có ít nhất 6 ký tự")
		return
	}

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Người dùng không tồn tại")
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(req.OldPassword)); err != nil {
		response.BadRequest(c, "Mật khẩu hiện tại không chính xác")
		return
	}

	newHash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		response.Internal(c, "Lỗi mã hóa mật khẩu")
		return
	}

	if err := h.db.Model(&u).Update("password_hash", string(newHash)).Error; err != nil {
		response.Internal(c, "Không thể lưu mật khẩu mới")
		return
	}

	response.OK(c, gin.H{"message": "Đổi mật khẩu thành công"}, nil)
}

func (h *Handler) UpdateUserRole(c *gin.Context) {
	id := c.Param("id")
	var req UpdateRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu phân hạng không hợp lệ")
		return
	}

	updates := map[string]interface{}{}
	if req.Role != "" {
		updates["role"] = req.Role
		// Đồng bộ nghiêm ngặt: Đổi Role thì Membership và thời hạn tự động đổi theo
		if req.Role == domain.RoleVIP {
			updates["membership"] = domain.MembershipVIP
			expiry := time.Now().Add(30 * 24 * time.Hour)
			updates["vip_expires_at"] = &expiry
		} else if req.Role == domain.RoleAdmin {
			updates["membership"] = domain.MembershipVIP
			expiry := time.Now().Add(365 * 24 * time.Hour)
			updates["vip_expires_at"] = &expiry
		} else {
			updates["role"] = domain.RoleUser
			updates["membership"] = domain.MembershipFree
			updates["vip_expires_at"] = nil
		}
	} else if req.Membership != "" {
		// Fallback nếu client cũ gửi membership
		if req.Membership == domain.MembershipVIP {
			updates["role"] = domain.RoleVIP
			updates["membership"] = domain.MembershipVIP
			expiry := time.Now().Add(30 * 24 * time.Hour)
			updates["vip_expires_at"] = &expiry
		} else {
			updates["role"] = domain.RoleUser
			updates["membership"] = domain.MembershipFree
			updates["vip_expires_at"] = nil
		}
	}

	if err := h.db.Model(&domain.User{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		response.Internal(c, "Không thể cập nhật quyền người dùng")
		return
	}
	if parsedID, err := strconv.ParseUint(id, 10, 64); err == nil {
		middleware.InvalidateUserAuth(uint(parsedID))
	}

	response.OK(c, gin.H{"message": "Cập nhật vai trò và đồng bộ hội viên thành công"}, nil)
}

func (h *Handler) DeleteUser(c *gin.Context) {
	id := c.Param("id")
	currentUserID := middleware.GetCurrentUserID(c)
	parsedID, parsedErr := strconv.ParseUint(id, 10, 64)
	if parsedErr == nil && uint(parsedID) == currentUserID {
		response.BadRequest(c, "Không thể tự xóa tài khoản quản trị đang đăng nhập")
		return
	}
	if err := h.db.Delete(&domain.User{}, id).Error; err != nil {
		response.Internal(c, "Không thể xóa người dùng")
		return
	}
	if parsedErr == nil {
		middleware.InvalidateUserAuth(uint(parsedID))
	}
	response.OK(c, gin.H{"message": "Xóa thành công"}, nil)
}
