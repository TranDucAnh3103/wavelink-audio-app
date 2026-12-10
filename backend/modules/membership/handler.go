package membership

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"audio-app-backend/config"
	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"
	"audio-app-backend/infra/external"
	"audio-app-backend/modules/notification"
	"audio-app-backend/server/middleware"
	"audio-app-backend/server/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	// OrderTTL is the fixed 15-minute payment window for each VIP QR order.
	OrderTTL = 15 * time.Minute
	// OrderMinReuseRemaining avoids reusing an order about to expire within seconds.
	OrderMinReuseRemaining = 15 * time.Second
)

var (
	packageIDPattern     = regexp.MustCompile(`^[A-Za-z0-9_-]{2,30}$`)
	accountNumberPattern = regexp.MustCompile(`^[A-Za-z0-9]{6,20}$`)
	notePrefixPattern    = regexp.MustCompile(`^[A-Z0-9]{2,12}$`)
)

type Handler struct {
	db        *gorm.DB
	cfg       *config.Config
	payos     *external.PayOSClient
	userLocks sync.Map
}

func NewHandler(db *gorm.DB, cfg *config.Config) *Handler {
	var payosClient *external.PayOSClient
	if cfg != nil && cfg.HasPayOS() {
		payosClient = external.NewPayOSClient(cfg.PayOSClientID, cfg.PayOSAPIKey, cfg.PayOSChecksumKey)
	}
	return &Handler{db: db, cfg: cfg, payos: payosClient}
}

func (h *Handler) lockUser(userID uint) func() {
	if userID == 0 {
		return func() {}
	}
	muIface, _ := h.userLocks.LoadOrStore(userID, &sync.Mutex{})
	mu := muIface.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

type VIPPackage struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Amount       int      `json:"amount"`
	PriceVND     int      `json:"priceVND"`
	DurationDays int      `json:"durationDays"`
	OriginalCost int      `json:"originalCost"`
	Discount     string   `json:"discount"`
	Description  string   `json:"description"`
	Perks        []string `json:"perks"`
	Features     []string `json:"features"`
	YTSyncLimit  int      `json:"ytSyncLimit"` // -1 = unlimited, 0 = none, >0 = cap
	IsLocked     bool     `json:"isLocked,omitempty"`
	IsCurrent    bool     `json:"isCurrent,omitempty"`
	CanUpgrade   bool     `json:"canUpgrade,omitempty"`
}

type PaymentInfo struct {
	BankBIN         string `json:"bankBin,omitempty"`
	BankName        string `json:"bankName"`
	AccountNumber   string `json:"accountNumber"`
	AccountName     string `json:"accountName"`
	NotePrefix      string `json:"notePrefix"`
	Provider        string `json:"provider,omitempty"`
	PayOSConfigured bool   `json:"payosConfigured"`
	BankReadOnly    bool   `json:"bankReadOnly"`
}

func (h *Handler) GetSettingValue(key string) string {
	var s domain.SystemSetting
	if err := h.db.Session(&gorm.Session{}).Where("`key` = ?", key).Take(&s).Error; err == nil {
		return s.Value
	}
	return ""
}

func sanitizeAccountNumber(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (h *Handler) GetPaymentSettings() PaymentInfo {
	payosReady := h.payos != nil && h.payos.IsConfigured()
	provider := "VIETQR_DEV"
	if payosReady {
		provider = "PAYOS"
	}

	info := PaymentInfo{
		BankBIN:         "970422",
		BankName:        "MB Bank (Quân Đội)",
		AccountNumber:   "0987654321",
		AccountName:     "COMIC AUDIO HUB",
		NotePrefix:      "VIP",
		Provider:        provider,
		PayOSConfigured: payosReady,
		BankReadOnly:    payosReady || (h.cfg != nil && h.cfg.IsProduction()),
	}

	if h.cfg != nil {
		if h.cfg.VietQRBankName != "" {
			info.BankName = h.cfg.VietQRBankName
		}
		if h.cfg.VietQRAccountNumber != "" {
			info.AccountNumber = h.cfg.VietQRAccountNumber
		}
		if h.cfg.VietQRAccountName != "" {
			info.AccountName = h.cfg.VietQRAccountName
		}
		if h.cfg.VietQRNotePrefix != "" {
			info.NotePrefix = h.cfg.VietQRNotePrefix
		}
	}

	// Only apply custom DB bank overrides when PayOS is NOT active (PayOS manages its own bank/account)
	if !payosReady {
		if val := h.GetSettingValue("bank_name"); val != "" {
			info.BankName = val
		}
		if val := h.GetSettingValue("bank_bin"); external.IsValidBankBIN(val) {
			info.BankBIN = strings.TrimSpace(val)
		} else {
			info.BankBIN = external.ResolveBINByBankName(info.BankName)
		}
		if val := h.GetSettingValue("account_number"); val != "" {
			info.AccountNumber = val
		}
		if val := h.GetSettingValue("account_name"); val != "" {
			info.AccountName = val
		}
		if val := h.GetSettingValue("note_prefix"); val != "" {
			info.NotePrefix = val
		}
	} else {
		info.BankBIN = external.ResolveBINByBankName(info.BankName)
	}

	info.AccountNumber = sanitizeAccountNumber(info.AccountNumber)
	if info.AccountNumber == "" {
		info.AccountNumber = "0987654321"
	}
	info.AccountName = strings.TrimSpace(info.AccountName)
	info.BankName = strings.TrimSpace(info.BankName)
	info.NotePrefix = strings.ToUpper(strings.TrimSpace(info.NotePrefix))
	if info.NotePrefix == "" {
		info.NotePrefix = "VIP"
	}

	return info
}

func (h *Handler) GetDynamicPackages() []VIPPackage {
	if val := h.GetSettingValue("vip_packages"); val != "" {
		type rawPkg struct {
			VIPPackage
			RawFeatures    []string `json:"features"`
			RawYTSyncLimit *int     `json:"ytSyncLimit"`
		}
		var rawPkgs []rawPkg
		if err := json.Unmarshal([]byte(val), &rawPkgs); err == nil && len(rawPkgs) > 0 {
			pkgs := make([]VIPPackage, len(rawPkgs))
			for i, rp := range rawPkgs {
				p := rp.VIPPackage
				if p.PriceVND <= 0 && p.Amount > 0 {
					p.PriceVND = p.Amount
				}
				if p.Amount <= 0 && p.PriceVND > 0 {
					p.Amount = p.PriceVND
				}
				def := logic.DefaultPolicyForPlan(p.ID, p.DurationDays)
				limit := def.YTSyncLimit
				if rp.RawYTSyncLimit != nil {
					limit = *rp.RawYTSyncLimit
				}
				norm := logic.NormalizeVIPPlanPolicy(logic.VIPPlanPolicy{
					ID:           p.ID,
					Name:         p.Name,
					DurationDays: p.DurationDays,
					Features:     rp.RawFeatures,
					YTSyncLimit:  limit,
				})
				p.Features = norm.Features
				p.YTSyncLimit = norm.YTSyncLimit
				p.IsLocked = false
				p.IsCurrent = false
				p.CanUpgrade = false
				pkgs[i] = p
			}
			return pkgs
		}
	}
	out := make([]VIPPackage, len(AvailablePackages))
	copy(out, AvailablePackages)
	return out
}

var AvailablePackages = []VIPPackage{
	{
		ID:           "VIP_1M",
		Name:         "Gói 1 Tháng",
		Amount:       49000,
		PriceVND:     49000,
		DurationDays: 30,
		OriginalCost: 59000,
		Discount:     "Tiết kiệm 17%",
		Description:  "Trải nghiệm toàn bộ kho truyện VIP, import không giới hạn & 1.000 lượt đồng bộ YouTube",
		Features: []string{
			domain.FeatureVipAudio,
			domain.FeatureUnlimitedImport,
			domain.FeatureYtSync,
			domain.FeatureVipBadge,
		},
		YTSyncLimit: 1000,
		Perks: []string{
			"Mở khóa 100% truyện độc quyền VIP",
			"Không giới hạn số lượt import YouTube",
			"Đồng bộ YouTube 2 chiều & mở đúng mốc giờ (1.000 lượt)",
			"Huy hiệu VIP Member phong cách Manga",
		},
	},
	{
		ID:           "VIP_3M",
		Name:         "Gói 3 Tháng",
		Amount:       129000,
		PriceVND:     129000,
		DurationDays: 90,
		OriginalCost: 177000,
		Discount:     "Tiết kiệm 27% (Khuyên dùng)",
		Description:  "Tiết kiệm 27% - 5.000 lượt đồng bộ YouTube & hỗ trợ ưu tiên",
		Features: []string{
			domain.FeatureVipAudio,
			domain.FeatureUnlimitedImport,
			domain.FeatureYtSync,
			domain.FeatureVipBadge,
			domain.FeaturePrioritySupport,
		},
		YTSyncLimit: 5000,
		Perks: []string{
			"Mọi đặc quyền của gói VIP 1 Tháng",
			"Đồng bộ YouTube 2 chiều & mở đúng mốc giờ (5.000 lượt)",
			"Cộng dồn thời hạn & lượt đồng bộ khi nâng cấp",
			"Hỗ trợ ưu tiên khi gặp sự cố kỹ thuật",
		},
	},
	{
		ID:           "VIP_1Y",
		Name:         "Gói 1 Năm",
		Amount:       399000,
		PriceVND:     399000,
		DurationDays: 365,
		OriginalCost: 708000,
		Discount:     "Tiết kiệm 44% (Siêu rẻ)",
		Description:  "Tiết kiệm 44% - Đồng bộ YouTube không giới hạn & đặc quyền tối cao",
		Features: []string{
			domain.FeatureVipAudio,
			domain.FeatureUnlimitedImport,
			domain.FeatureYtSync,
			domain.FeatureVipBadge,
			domain.FeaturePrioritySupport,
		},
		YTSyncLimit: -1,
		Perks: []string{
			"Toàn bộ đặc quyền cao cấp nhất của hệ thống",
			"Đồng bộ YouTube 2 chiều & mở đúng mốc giờ KHÔNG GIỚI HẠN",
			"365 ngày VIP không lo gia hạn",
			"Huy hiệu Gold VIP Độc Bản & ưu tiên hỗ trợ",
		},
	},
}

type CreateOrderRequest struct {
	PackageID string `json:"packageId" binding:"required"`
}

type SimulatePaymentRequest struct {
	Status string `json:"status" binding:"required"` // "SUCCESS" | "FAILED"
}

type CancelVipRequest struct {
	Reason string `json:"reason"`
}

type RefundRequest struct {
	OrderCode string `json:"orderCode"`
	Reason    string `json:"reason" binding:"required"`
	BankInfo  string `json:"bankInfo"`
}

type ComplaintRequest struct {
	Category string `json:"category"`
	Subject  string `json:"subject" binding:"required"`
	Content  string `json:"content" binding:"required"`
}

func (h *Handler) RegisterRoutes(rg *gin.RouterGroup) {
	mem := rg.Group("/membership")
	{
		mem.GET("/packages", h.GetPackages)
		mem.GET("/feature-catalog", h.GetFeatureCatalog)
		mem.GET("/payment-info", h.GetPaymentInfo)
		mem.POST("/payos/webhook", h.PayOSWebhook)
		mem.GET("/me", middleware.RequireAuth(), h.GetMyMembership)
		mem.POST("/youtube-sync/consume", middleware.RequireAuth(), h.ConsumeYouTubeSyncQuota)
		mem.GET("/orders", middleware.RequireAuth(), h.GetMyOrders)
		mem.POST("/orders", middleware.RequireAuth(), h.CreateOrder)
		mem.GET("/orders/:orderCode", middleware.RequireAuth(), h.GetOrder)
		mem.POST("/orders/:orderCode/cancel", middleware.RequireAuth(), h.CancelOrder)
		mem.POST("/orders/:orderCode/simulate", middleware.RequireAuth(), h.SimulatePayment)
		mem.POST("/cancel-vip", middleware.RequireAuth(), h.CancelVIP)
		mem.POST("/refund", middleware.RequireAuth(), h.RequestRefund)
		mem.POST("/complaint", middleware.RequireAuth(), h.SubmitComplaint)

		// Admin Routes
		admin := mem.Group("/admin")
		admin.Use(middleware.RequireAuth(), middleware.RequireAdmin())
		{
			admin.PUT("/payment-info", h.AdminUpdatePaymentInfo)
			admin.PUT("/packages", h.AdminUpdatePackages)
			admin.POST("/packages/reset", h.AdminResetPackages)
		}
	}
}

func (h *Handler) GetPackages(c *gin.Context) {
	pkgs := h.GetDynamicPackages()
	userID := middleware.GetCurrentUserID(c)

	if userID > 0 {
		unlock := h.lockUser(userID)
		h.reconcileUserOrdersLocked(userID)
		unlock()

		var u domain.User
		if err := h.db.First(&u, userID).Error; err == nil {
			isVip := u.Role != domain.RoleAdmin &&
				(u.Role == domain.RoleVIP || u.Membership == domain.MembershipVIP) &&
				(u.VipExpiresAt == nil || u.VipExpiresAt.After(time.Now().UTC()))
			if isVip {
				var latestPaid domain.MembershipOrder
				h.db.Where("user_id = ? AND status = 'PAID'", userID).Order("paid_at DESC, created_at DESC").First(&latestPaid)
				currentDays := latestPaid.DurationDays
				if currentDays == 0 {
					currentDays = 30
				}

				for i := range pkgs {
					if pkgs[i].ID == latestPaid.PackageID || pkgs[i].DurationDays <= currentDays {
						pkgs[i].IsLocked = true
						if pkgs[i].ID == latestPaid.PackageID || pkgs[i].DurationDays == currentDays {
							pkgs[i].IsCurrent = true
						}
					} else {
						pkgs[i].IsLocked = false
						pkgs[i].CanUpgrade = true
					}
				}
			}
		}
	}

	response.OK(c, pkgs, nil)
}

func (h *Handler) GetPaymentInfo(c *gin.Context) {
	info := h.GetPaymentSettings()
	response.OK(c, info, nil)
}

func upsertSystemSetting(tx *gorm.DB, key, value string, now time.Time) error {
	var s domain.SystemSetting
	err := tx.Session(&gorm.Session{}).Where("`key` = ?", key).Take(&s).Error
	if err == nil {
		return tx.Model(&domain.SystemSetting{}).
			Where("`key` = ?", key).
			Updates(map[string]interface{}{"value": value, "updated_at": now}).Error
	}
	if err == gorm.ErrRecordNotFound {
		return tx.Create(&domain.SystemSetting{Key: key, Value: value, UpdatedAt: now}).Error
	}
	return err
}

func (h *Handler) AdminUpdatePaymentInfo(c *gin.Context) {
	if (h.payos != nil && h.payos.IsConfigured()) || (h.cfg != nil && h.cfg.IsProduction()) {
		response.BadRequest(c, "Ngân hàng và số tài khoản thanh toán thuộc cổng payOS nên không thể chỉnh sửa")
		return
	}

	var req struct {
		BankBIN       string `json:"bankBin"`
		BankName      string `json:"bankName" binding:"required"`
		AccountNumber string `json:"accountNumber" binding:"required"`
		AccountName   string `json:"accountName" binding:"required"`
		NotePrefix    string `json:"notePrefix"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Vui lòng nhập đầy đủ thông tin ngân hàng, số tài khoản và chủ tài khoản")
		return
	}

	bankName := strings.TrimSpace(req.BankName)
	if len([]rune(bankName)) < 2 || len([]rune(bankName)) > 100 {
		response.BadRequest(c, "Tên ngân hàng phải từ 2 đến 100 ký tự")
		return
	}

	bankBIN := strings.TrimSpace(req.BankBIN)
	if bankBIN != "" {
		if !external.IsValidBankBIN(bankBIN) {
			response.BadRequest(c, "Mã BIN ngân hàng phải gồm đúng 6 chữ số")
			return
		}
	} else {
		bankBIN = external.ResolveBINByBankName(bankName)
	}

	rawAccount := strings.TrimSpace(req.AccountNumber)
	cleanAccount := sanitizeAccountNumber(rawAccount)
	if rawAccount == "" || cleanAccount != strings.ReplaceAll(rawAccount, " ", "") || !accountNumberPattern.MatchString(cleanAccount) {
		response.BadRequest(c, "Số tài khoản chỉ được gồm 6–20 ký tự chữ hoặc số, không chứa ký tự đặc biệt")
		return
	}

	accountName := strings.ToUpper(strings.TrimSpace(req.AccountName))
	if len([]rune(accountName)) < 2 || len([]rune(accountName)) > 120 {
		response.BadRequest(c, "Tên chủ tài khoản phải từ 2 đến 120 ký tự")
		return
	}

	notePrefix := strings.ToUpper(strings.TrimSpace(req.NotePrefix))
	if notePrefix == "" {
		notePrefix = "VIP"
	} else if !notePrefixPattern.MatchString(notePrefix) {
		response.BadRequest(c, "Tiền tố nội dung chuyển khoản chỉ gồm 2–12 ký tự chữ in hoa hoặc số (A-Z, 0-9)")
		return
	}

	now := time.Now().UTC()
	items := map[string]string{
		"bank_bin":       bankBIN,
		"bank_name":      bankName,
		"account_number": cleanAccount,
		"account_name":   accountName,
		"note_prefix":    notePrefix,
	}
	if err := h.db.Transaction(func(tx *gorm.DB) error {
		for k, v := range items {
			if err := upsertSystemSetting(tx, k, v, now); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		response.Internal(c, "Không thể lưu thông tin thanh toán: "+err.Error())
		return
	}

	middleware.RecordAudit(h.db, c, "vip_payment_info_update", "system", "payment_info", bankName, cleanAccount)
	response.OK(c, h.GetPaymentSettings(), nil)
}

func (h *Handler) AdminUpdatePackages(c *gin.Context) {
	var req struct {
		Packages []VIPPackage `json:"packages" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu gói không hợp lệ: "+err.Error())
		return
	}
	if len(req.Packages) == 0 {
		response.BadRequest(c, "Danh sách gói VIP không được để trống")
		return
	}
	if len(req.Packages) > 20 {
		response.BadRequest(c, "Tối đa 20 gói VIP trong hệ thống")
		return
	}

	// Sanitize and validate packages before saving into system_settings
	cleaned := make([]VIPPackage, len(req.Packages))
	seenIDs := make(map[string]bool, len(req.Packages))
	seenNames := make(map[string]bool, len(req.Packages))
	for i, p := range req.Packages {
		p.ID = strings.ToUpper(strings.TrimSpace(p.ID))
		p.Name = strings.TrimSpace(p.Name)
		p.Description = strings.TrimSpace(p.Description)
		p.Discount = strings.TrimSpace(p.Discount)

		if !packageIDPattern.MatchString(p.ID) {
			response.BadRequest(c, fmt.Sprintf("Mã gói thứ %d ('%s') chỉ được gồm 2–30 ký tự A-Z, 0-9, '_' hoặc '-'", i+1, p.ID))
			return
		}
		if len([]rune(p.Name)) < 2 || len([]rune(p.Name)) > 100 {
			response.BadRequest(c, fmt.Sprintf("Tên gói '%s' phải từ 2 đến 100 ký tự", p.ID))
			return
		}
		if len([]rune(p.Description)) > 300 {
			response.BadRequest(c, fmt.Sprintf("Mô tả của gói '%s' tối đa 300 ký tự", p.Name))
			return
		}
		if len([]rune(p.Discount)) > 80 {
			response.BadRequest(c, fmt.Sprintf("Nhãn ưu đãi của gói '%s' tối đa 80 ký tự", p.Name))
			return
		}
		if seenIDs[p.ID] {
			response.BadRequest(c, fmt.Sprintf("Mã gói '%s' bị trùng", p.ID))
			return
		}
		nameKey := strings.ToLower(p.Name)
		if seenNames[nameKey] {
			response.BadRequest(c, fmt.Sprintf("Tên gói '%s' bị trùng", p.Name))
			return
		}
		seenIDs[p.ID] = true
		seenNames[nameKey] = true

		if p.Amount <= 0 && p.PriceVND > 0 {
			p.Amount = p.PriceVND
		} else if p.PriceVND <= 0 && p.Amount > 0 {
			p.PriceVND = p.Amount
		} else if p.Amount > 0 && p.PriceVND > 0 && p.Amount != p.PriceVND {
			response.BadRequest(c, fmt.Sprintf("Giá bán và số tiền của gói '%s' không đồng nhất", p.Name))
			return
		}

		if p.DurationDays < 1 || p.DurationDays > 3650 {
			response.BadRequest(c, fmt.Sprintf("Gói '%s' phải có thời hạn từ 1 đến 3.650 ngày", p.Name))
			return
		}
		if p.Amount < 2000 || p.Amount > 100000000 {
			response.BadRequest(c, fmt.Sprintf("Gói '%s' phải có giá từ 2.000đ đến 100.000.000đ", p.Name))
			return
		}
		if p.OriginalCost < 0 || p.OriginalCost > 500000000 {
			response.BadRequest(c, fmt.Sprintf("Giá gốc của gói '%s' không hợp lệ", p.Name))
			return
		}
		if p.OriginalCost > 0 && p.OriginalCost < p.Amount {
			response.BadRequest(c, fmt.Sprintf("Giá gốc của gói '%s' không được nhỏ hơn giá bán", p.Name))
			return
		}

		cleanPerks := make([]string, 0, len(p.Perks))
		for _, perk := range p.Perks {
			trimmedPerk := strings.TrimSpace(perk)
			if trimmedPerk == "" {
				continue
			}
			if len([]rune(trimmedPerk)) > 200 {
				response.BadRequest(c, fmt.Sprintf("Đặc quyền của gói '%s' tối đa 200 ký tự", p.Name))
				return
			}
			cleanPerks = append(cleanPerks, trimmedPerk)
			if len(cleanPerks) > 20 {
				response.BadRequest(c, fmt.Sprintf("Gói '%s' chỉ được tối đa 20 đặc quyền", p.Name))
				return
			}
		}
		p.Perks = cleanPerks
		if p.Features == nil {
			p.Features = logic.DefaultPolicyForPlan(p.ID, p.DurationDays).Features
		} else {
			p.Features = domain.SanitizeFeatureKeys(p.Features)
		}
		hasYtSync := false
		for _, f := range p.Features {
			if f == domain.FeatureYtSync {
				hasYtSync = true
				break
			}
		}
		if !hasYtSync {
			p.YTSyncLimit = 0
		} else if p.YTSyncLimit < -1 || p.YTSyncLimit > 1000000 {
			response.BadRequest(c, fmt.Sprintf("Hạn mức đồng bộ YouTube của gói '%s' không hợp lệ (-1 hoặc 0..1.000.000)", p.Name))
			return
		}
		p.IsLocked = false
		p.IsCurrent = false
		p.CanUpgrade = false
		cleaned[i] = p
	}

	now := time.Now().UTC()
	payloadBytes, err := json.Marshal(cleaned)
	if err != nil {
		response.BadRequest(c, "Không thể mã hóa dữ liệu: "+err.Error())
		return
	}

	if err := h.db.Transaction(func(tx *gorm.DB) error {
		return upsertSystemSetting(tx, "vip_packages", string(payloadBytes), now)
	}); err != nil {
		response.Internal(c, "Không thể lưu cấu hình gói VIP: "+err.Error())
		return
	}
	logic.InvalidateVIPPlanPolicyCache()

	middleware.RecordAudit(h.db, c, "vip_packages_update", "system", "vip_packages", "Gói VIP", fmt.Sprintf("%d gói", len(cleaned)))
	response.OK(c, cleaned, nil)
}

func (h *Handler) AdminResetPackages(c *gin.Context) {
	if err := h.db.Where("`key` = ?", "vip_packages").Delete(&domain.SystemSetting{}).Error; err != nil {
		response.Internal(c, "Không thể khôi phục gói VIP mặc định: "+err.Error())
		return
	}
	logic.InvalidateVIPPlanPolicyCache()
	middleware.RecordAudit(h.db, c, "vip_packages_reset", "system", "vip_packages", "Gói VIP", "Khôi phục mặc định")
	out := make([]VIPPackage, len(AvailablePackages))
	copy(out, AvailablePackages)
	response.OK(c, out, nil)
}

func (h *Handler) buildAuthSyncUser(u *domain.User) gin.H {
	if u == nil {
		return nil
	}
	return gin.H{
		"id":           u.ID,
		"username":     u.Username,
		"role":         u.Role,
		"membership":   u.Membership,
		"vipExpiresAt": u.VipExpiresAt,
	}
}

func (h *Handler) generateRefreshedToken(u *domain.User) string {
	if u == nil || h.cfg == nil || h.cfg.JWTSecret == "" {
		return ""
	}
	if tok, err := middleware.GenerateToken(*u, h.cfg.JWTSecret); err == nil {
		return tok
	}
	return ""
}

// reconcilePendingOrder safely checks live PayOS state before deleting any expired/cancelled unpaid order.
// Paid orders are NEVER deleted; if PayOS confirms PAID, the user is upgraded and the PAID record is preserved.
func (h *Handler) reconcilePendingOrder(order *domain.MembershipOrder) (deleted bool, finalStatus string, updatedUser *domain.User, refreshedToken string) {
	if order == nil {
		return false, "", nil, ""
	}
	if order.Status == "PAID" {
		return false, "PAID", nil, ""
	}
	if order.Status == "EXPIRED" || order.Status == "CANCELLED" || order.Status == "FAILED" {
		status := order.Status
		h.db.Delete(order)
		return true, status, nil, ""
	}

	if order.Status == "PENDING" {
		if order.Provider == "PAYOS" && h.payos != nil && h.payos.IsConfigured() && order.PayOSOrderCode > 0 {
			if info, err := h.payos.GetPaymentLinkInfo(order.PayOSOrderCode); err == nil && info != nil {
				statusUpper := strings.ToUpper(info.Status)
				switch statusUpper {
				case "PAID":
					paidOK := info.AmountPaid >= order.Amount ||
						(info.AmountPaid == 0 && info.AmountRemaining == 0 && (info.Amount == 0 || info.Amount >= order.Amount))
					if paidOK {
						if u, _, upErr := h.completeOrderAndUpgradeVIP(order); upErr == nil && u != nil {
							tok := h.generateRefreshedToken(u)
							return false, "PAID", u, tok
						}
					}
				case "CANCELLED", "EXPIRED":
					h.db.Delete(order)
					return true, statusUpper, nil, ""
				}
			}
		}

		if order.Status == "PENDING" && time.Now().UTC().After(order.ExpiresAt) {
			if order.Provider == "PAYOS" && h.payos != nil && h.payos.IsConfigured() && order.PayOSOrderCode > 0 {
				if cancelErr := h.payos.CancelPaymentLink(order.PayOSOrderCode, "Đơn hàng quá hạn thanh toán QR"); cancelErr != nil {
					slog.Warn("payOS auto-cancel expired order failed", "orderCode", order.OrderCode, "error", cancelErr)
				}
			}
			h.db.Delete(order)
			return true, "EXPIRED", nil, ""
		}
	}

	return false, order.Status, nil, ""
}

// reconcileUserOrdersLocked expects the caller to hold lockUser(userID).
func (h *Handler) reconcileUserOrdersLocked(userID uint) (*domain.User, string) {
	if userID == 0 {
		return nil, ""
	}
	h.db.Where("user_id = ? AND status IN ?", userID, []string{"EXPIRED", "CANCELLED", "FAILED"}).
		Delete(&domain.MembershipOrder{})

	var pending []domain.MembershipOrder
	if err := h.db.Where("user_id = ? AND status = ?", userID, "PENDING").
		Order("created_at DESC").
		Find(&pending).Error; err != nil {
		return nil, ""
	}

	var latestUser *domain.User
	var latestToken string
	for i := range pending {
		_, _, u, tok := h.reconcilePendingOrder(&pending[i])
		if u != nil {
			latestUser = u
		}
		if tok != "" {
			latestToken = tok
		}
	}
	return latestUser, latestToken
}

func (h *Handler) reconcileUserOrders(userID uint) (*domain.User, string) {
	if userID == 0 {
		return nil, ""
	}
	unlock := h.lockUser(userID)
	defer unlock()
	return h.reconcileUserOrdersLocked(userID)
}

// CleanupExpiredOrders deletes stale unpaid orders and safely reconciles/cancels expired PENDING orders.
func (h *Handler) CleanupExpiredOrders() int {
	cleaned := 0
	if res := h.db.Where("status IN ?", []string{"EXPIRED", "CANCELLED", "FAILED"}).
		Delete(&domain.MembershipOrder{}); res.Error == nil {
		cleaned += int(res.RowsAffected)
	}

	var expiredPending []domain.MembershipOrder
	now := time.Now().UTC()
	if err := h.db.Where("status = ? AND expires_at < ?", "PENDING", now).
		Find(&expiredPending).Error; err != nil {
		return cleaned
	}

	for i := range expiredPending {
		unlock := h.lockUser(expiredPending[i].UserID)
		var latest domain.MembershipOrder
		if err := h.db.First(&latest, expiredPending[i].ID).Error; err == nil {
			deleted, _, _, _ := h.reconcilePendingOrder(&latest)
			if deleted {
				cleaned++
			}
		}
		unlock()
	}
	return cleaned
}

// StartExpirationSweeper periodically sweeps expired unpaid VIP orders until ctx is cancelled.
func StartExpirationSweeper(ctx context.Context, db *gorm.DB, cfg *config.Config, interval time.Duration) {
	if db == nil || interval <= 0 {
		return
	}
	h := NewHandler(db, cfg)
	go func() {
		if n := h.CleanupExpiredOrders(); n > 0 {
			slog.Info("Cleaned up expired VIP orders on startup", "count", n)
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if n := h.CleanupExpiredOrders(); n > 0 {
					slog.Info("Swept expired unpaid VIP orders", "count", n)
				}
			}
		}
	}()
}

func (h *Handler) GetMyMembership(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	unlock := h.lockUser(userID)
	_, refreshedToken := h.reconcileUserOrdersLocked(userID)
	unlock()

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Người dùng không tồn tại")
		return
	}

	now := time.Now().UTC()
	isVip := u.Role == domain.RoleAdmin || u.Role == domain.RoleVIP || u.Membership == domain.MembershipVIP
	if u.VipExpiresAt != nil && now.After(*u.VipExpiresAt) && u.Role != domain.RoleAdmin {
		isVip = false
		// Tự động chuyển về FREE nếu hết hạn
		h.db.Model(&u).Updates(map[string]interface{}{
			"membership": domain.MembershipFree,
			"role":       domain.RoleUser,
		})
		_ = logic.ClearUserEntitlement(h.db, u.ID)
		middleware.InvalidateUserAuth(u.ID)
		u.Membership = domain.MembershipFree
		u.Role = domain.RoleUser
	}

	access := logic.ResolveUserVIPAccess(h.db, u)

	daysRemaining := 0
	if u.VipExpiresAt != nil && u.VipExpiresAt.After(now) {
		daysRemaining = int(math.Ceil(u.VipExpiresAt.Sub(now).Hours() / 24.0))
	}

	payInfo := h.GetPaymentSettings()

	var pendingOrder domain.MembershipOrder
	var activePendingResp gin.H
	if err := h.db.Where("user_id = ? AND status = ? AND expires_at > ?", userID, "PENDING", now).
		Order("created_at DESC").First(&pendingOrder).Error; err == nil {
		activePendingResp = h.buildOrderResponse(pendingOrder, payInfo)
	}

	var paidOrder domain.MembershipOrder
	var latestPaidResp gin.H
	if err := h.db.Where("user_id = ? AND status = ?", userID, "PAID").
		Order("paid_at DESC, created_at DESC").First(&paidOrder).Error; err == nil {
		latestPaidResp = h.buildOrderResponse(paidOrder, payInfo)
	}

	var paidOrdersCount int64
	h.db.Model(&domain.MembershipOrder{}).Where("user_id = ? AND status = ?", userID, "PAID").Count(&paidOrdersCount)

	latestOrderResp := activePendingResp
	if latestOrderResp == nil {
		latestOrderResp = latestPaidResp
	}

	payload := gin.H{
		"userId":             u.ID,
		"username":           u.Username,
		"role":               u.Role,
		"membership":         u.Membership,
		"isVip":              isVip,
		"vipExpiresAt":       u.VipExpiresAt,
		"vipActivatedAt":     access.ActivatedAt,
		"daysRemaining":      daysRemaining,
		"planId":             access.PlanID,
		"planName":           access.PlanName,
		"features":           access.Features,
		"featureCatalog":     domain.AllVIPFeatures(),
		"ytSyncQuota":        access.YTSyncQuota,
		"ytSyncUsed":         access.YTSyncUsed,
		"ytSyncRemaining":    access.YTSyncRemaining,
		"ytSyncUnlimited":    access.YTSyncUnlimited,
		"latestOrder":        latestOrderResp,
		"activePendingOrder": activePendingResp,
		"latestPaidOrder":    latestPaidResp,
		"paidOrdersCount":    paidOrdersCount,
	}
	if refreshedToken != "" {
		payload["token"] = refreshedToken
	}

	response.OK(c, payload, nil)
}

func (h *Handler) GetMyOrders(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	unlock := h.lockUser(userID)
	updatedUser, refreshedToken := h.reconcileUserOrdersLocked(userID)

	var orders []domain.MembershipOrder
	err := h.db.Where("user_id = ? AND status IN ?", userID, []string{"PENDING", "PAID"}).
		Order("CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END ASC, COALESCE(paid_at, created_at) DESC, created_at DESC").
		Find(&orders).Error
	unlock()

	if err != nil {
		response.Internal(c, "Không thể tải danh sách đơn hàng VIP")
		return
	}

	payInfo := h.GetPaymentSettings()
	items := make([]gin.H, 0, len(orders))
	var activePendingOrder gin.H
	paidCount := 0
	for _, o := range orders {
		item := h.buildOrderResponse(o, payInfo)
		items = append(items, item)
		if o.Status == "PENDING" && activePendingOrder == nil {
			activePendingOrder = item
		}
		if o.Status == "PAID" {
			paidCount++
		}
	}

	payload := gin.H{
		"orders":             items,
		"activePendingOrder": activePendingOrder,
		"paidCount":          paidCount,
	}
	if updatedUser != nil {
		payload["user"] = h.buildAuthSyncUser(updatedUser)
		if refreshedToken != "" {
			payload["token"] = refreshedToken
		}
	}

	response.OK(c, payload, nil)
}

func generateNumericOrderCode() int64 {
	// 15-digit safe positive integer (< 2^53-1): unix seconds (10 digits) * 100000 + 5 random digits
	n, _ := rand.Int(rand.Reader, big.NewInt(90000))
	suffix := n.Int64() + 10000
	return time.Now().UTC().Unix()*100000 + suffix
}

func (h *Handler) generateUniqueNumericOrderCode() (int64, string) {
	for i := 0; i < 5; i++ {
		numericCode := generateNumericOrderCode()
		orderCode := strconv.FormatInt(numericCode, 10)
		var count int64
		h.db.Model(&domain.MembershipOrder{}).
			Where("order_code = ? OR payos_order_code = ?", orderCode, numericCode).
			Count(&count)
		if count == 0 {
			return numericCode, orderCode
		}
	}
	numericCode := generateNumericOrderCode()
	return numericCode, strconv.FormatInt(numericCode, 10)
}

func resolveCallbackURLs(c *gin.Context, cfg *config.Config, orderCode string) (string, string) {
	var baseReturn, baseCancel string
	if cfg != nil {
		baseReturn = strings.TrimSpace(cfg.PayOSReturnURL)
		baseCancel = strings.TrimSpace(cfg.PayOSCancelURL)
	}

	origin := strings.TrimRight(strings.TrimSpace(c.GetHeader("Origin")), "/")
	if origin == "" {
		if ref := strings.TrimSpace(c.GetHeader("Referer")); ref != "" {
			if parsed, err := url.Parse(ref); err == nil && parsed.Scheme != "" && parsed.Host != "" {
				origin = parsed.Scheme + "://" + parsed.Host
			}
		}
	}
	if origin == "" && c.Request != nil && c.Request.Host != "" {
		scheme := "http"
		if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
			scheme = "https"
		}
		origin = scheme + "://" + c.Request.Host
	}

	isHTTPURL := func(raw string) bool {
		u, err := url.Parse(raw)
		return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
	}

	if origin != "" && (!isHTTPURL(baseReturn) || strings.Contains(baseReturn, "localhost")) {
		baseReturn = origin + "/membership?payment=success"
		baseCancel = origin + "/membership?payment=cancelled"
	}
	if !isHTTPURL(baseReturn) {
		baseReturn = "http://localhost:3000/membership?payment=success"
	}
	if !isHTTPURL(baseCancel) {
		baseCancel = "http://localhost:3000/membership?payment=cancelled"
	}

	appendOrderCode := func(raw string) string {
		sep := "?"
		if strings.Contains(raw, "?") {
			sep = "&"
		}
		return raw + sep + "orderCode=" + url.QueryEscape(orderCode)
	}
	return appendOrderCode(baseReturn), appendOrderCode(baseCancel)
}

func (h *Handler) buildOrderResponse(order domain.MembershipOrder, payInfo PaymentInfo) gin.H {
	bankName := payInfo.BankName
	if order.BankBIN != "" {
		bankName = external.ResolveBankNameByBIN(order.BankBIN, payInfo.BankName)
	}
	accountNumber := order.AccountNumber
	accountName := order.AccountName
	if order.Provider != "PAYOS" {
		if accountNumber == "" {
			accountNumber = payInfo.AccountNumber
		}
		if accountName == "" {
			accountName = payInfo.AccountName
		}
	}
	transferContent := order.TransferContent
	if transferContent == "" {
		transferContent = order.OrderCode
	}

	remainingSeconds := 0
	if order.Status == "PENDING" {
		if sec := int(time.Until(order.ExpiresAt).Seconds()); sec > 0 {
			remainingSeconds = sec
		}
	}

	return gin.H{
		"id":               order.ID,
		"orderCode":        order.OrderCode,
		"payosOrderCode":   order.PayOSOrderCode,
		"paymentLinkId":    order.PaymentLinkID,
		"checkoutUrl":      order.CheckoutURL,
		"qrCode":           order.QRCodeData,
		"qrCodeUrl":        order.QRCodeURL,
		"provider":         order.Provider,
		"userId":           order.UserID,
		"packageId":        order.PackageID,
		"packageName":      order.PackageName,
		"amount":           order.Amount,
		"priceVND":         order.Amount,
		"durationDays":     order.DurationDays,
		"status":           order.Status,
		"bankBin":          order.BankBIN,
		"bankName":         bankName,
		"accountNumber":    accountNumber,
		"accountName":      accountName,
		"transferContent":  transferContent,
		"expiresAt":        order.ExpiresAt,
		"remainingSeconds": remainingSeconds,
		"paidAt":           order.PaidAt,
		"createdAt":        order.CreatedAt,
	}
}

func (h *Handler) CreateOrder(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	if userID == 0 {
		response.Unauthorized(c, "Vui lòng đăng nhập để tạo đơn thanh toán VIP")
		return
	}

	var req CreateOrderRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Vui lòng chọn gói VIP hợp lệ")
		return
	}
	req.PackageID = strings.TrimSpace(req.PackageID)
	if req.PackageID == "" || len(req.PackageID) > 50 {
		response.BadRequest(c, "Mã gói VIP không hợp lệ")
		return
	}

	// Serialize all order mutations per user so double-clicks / multi-tab requests cannot spawn duplicate payments
	unlock := h.lockUser(userID)
	defer unlock()

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Tài khoản không tồn tại")
		return
	}
	if u.IsGuest || u.Role == domain.RoleGuest {
		response.Forbidden(c, "Khách vãng lai không thể mua gói VIP. Vui lòng đăng nhập tài khoản thành viên.")
		return
	}
	if u.IsBanned {
		response.Forbidden(c, "Tài khoản đã bị khóa, không thể thực hiện thanh toán")
		return
	}

	// Reconcile any existing orders first (may upgrade VIP if PayOS just confirmed an earlier order)
	h.reconcileUserOrdersLocked(userID)
	_ = h.db.First(&u, userID)

	pkgs := h.GetDynamicPackages()
	var pkg *VIPPackage
	for _, p := range pkgs {
		if strings.EqualFold(p.ID, req.PackageID) ||
			(p.ID == "VIP_1M" && req.PackageID == "1_MONTH") ||
			(p.ID == "VIP_3M" && req.PackageID == "3_MONTHS") ||
			(p.ID == "VIP_1Y" && req.PackageID == "12_MONTHS") {
			copyP := p
			pkg = &copyP
			break
		}
	}
	if pkg == nil {
		response.BadRequest(c, "Gói VIP không tồn tại")
		return
	}

	amount := pkg.Amount
	if amount <= 0 {
		amount = pkg.PriceVND
	}
	if amount < 2000 || amount > 100000000 {
		response.BadRequest(c, "Số tiền thanh toán phải từ 2.000đ đến 100.000.000đ")
		return
	}
	if pkg.DurationDays < 1 || pkg.DurationDays > 3650 {
		response.BadRequest(c, "Thời hạn gói VIP không hợp lệ")
		return
	}

	if u.Role != domain.RoleAdmin {
		isVip := (u.Role == domain.RoleVIP || u.Membership == domain.MembershipVIP) &&
			u.VipExpiresAt != nil && u.VipExpiresAt.After(time.Now().UTC())
		if isVip {
			var latestPaid domain.MembershipOrder
			h.db.Where("user_id = ? AND status = 'PAID'", userID).Order("paid_at DESC, created_at DESC").First(&latestPaid)
			currentDays := latestPaid.DurationDays
			if currentDays == 0 {
				currentDays = 30
			}
			if pkg.ID == latestPaid.PackageID || pkg.DurationDays <= currentDays {
				response.BadRequest(c, "Bạn đã đăng ký gói này và gói hiện đang bị khóa. Vui lòng chọn nâng cấp lên các gói cao hơn để cộng dồn thời hạn VIP!")
				return
			}
		}
	}

	payosActive := h.payos != nil && h.payos.IsConfigured()
	expectedProvider := "VIETQR_DEV"
	if payosActive {
		expectedProvider = "PAYOS"
	} else if h.cfg != nil && h.cfg.IsProduction() {
		response.Error(c, http.StatusServiceUnavailable, "PAYOS_NOT_CONFIGURED", "Cổng thanh toán payOS chưa được cấu hình. Vui lòng liên hệ quản trị viên.")
		return
	}

	payInfo := h.GetPaymentSettings()
	now := time.Now().UTC()

	// Reuse existing unexpired PENDING order for same package (>15s left) & matching provider/bank info,
	// or safely cancel superseded pending orders so each user only ever has at most 1 active PENDING order.
	var existingPending []domain.MembershipOrder
	if err := h.db.Where("user_id = ? AND status = ?", userID, "PENDING").Order("created_at DESC").Find(&existingPending).Error; err == nil {
		for i := range existingPending {
			existing := existingPending[i]
			canReuse := existing.PackageID == pkg.ID &&
				existing.Amount == amount &&
				existing.Provider == expectedProvider &&
				existing.ExpiresAt.After(now.Add(OrderMinReuseRemaining))
			if canReuse && expectedProvider == "VIETQR_DEV" {
				expectedBIN := payInfo.BankBIN
				if expectedBIN == "" {
					expectedBIN = external.ResolveBINByBankName(payInfo.BankName)
				}
				if existing.AccountNumber != payInfo.AccountNumber ||
					existing.BankBIN != expectedBIN ||
					existing.AccountName != payInfo.AccountName {
					canReuse = false
				}
			}
			if canReuse {
				resp := h.buildOrderResponse(existing, payInfo)
				resp["reused"] = true
				response.Created(c, resp)
				return
			}

			if existing.Provider == "PAYOS" && payosActive && existing.PayOSOrderCode > 0 {
				if info, infoErr := h.payos.GetPaymentLinkInfo(existing.PayOSOrderCode); infoErr == nil && info != nil && strings.EqualFold(info.Status, "PAID") {
					if _, _, upErr := h.completeOrderAndUpgradeVIP(&existing); upErr == nil {
						response.Error(c, http.StatusConflict, "ORDER_ALREADY_PAID", "Đơn hàng trước đó của bạn vừa được thanh toán thành công! Hệ thống đã kích hoạt VIP.")
						return
					}
				}
				if cancelErr := h.payos.CancelPaymentLink(existing.PayOSOrderCode, "Người dùng tạo đơn thanh toán mới"); cancelErr != nil {
					slog.Warn("payOS cancel superseded order failed", "orderCode", existing.OrderCode, "error", cancelErr)
				}
			}
			h.db.Delete(&existing)
		}
	}

	numericCode, orderCode := h.generateUniqueNumericOrderCode()
	expiresAt := now.Add(OrderTTL)

	shortPkg := strings.ReplaceAll(pkg.ID, "_", "")
	prefix := "WL"
	if !payosActive && payInfo.NotePrefix != "" {
		prefix = payInfo.NotePrefix
	}
	description := external.SanitizePayOSDescription(fmt.Sprintf("%s %s U%d", prefix, shortPkg, userID))

	order := domain.MembershipOrder{
		OrderCode:       orderCode,
		PayOSOrderCode:  numericCode,
		UserID:          userID,
		PackageID:       pkg.ID,
		PackageName:     pkg.Name,
		Amount:          amount,
		DurationDays:    pkg.DurationDays,
		Status:          "PENDING",
		Provider:        expectedProvider,
		TransferContent: description,
		ExpiresAt:       expiresAt,
		CreatedAt:       now,
	}

	if payosActive {
		returnURL, cancelURL := resolveCallbackURLs(c, h.cfg, orderCode)

		payData, err := h.payos.CreatePaymentLink(external.PayOSCreatePaymentRequest{
			OrderCode:   numericCode,
			Amount:      amount,
			Description: description,
			BuyerName:   u.Username,
			BuyerEmail:  u.Email,
			Items: []external.PayOSItem{
				{
					Name:     pkg.Name,
					Quantity: 1,
					Price:    amount,
				},
			},
			ReturnURL: returnURL,
			CancelURL: cancelURL,
			ExpiredAt: expiresAt.Unix(),
		})
		if err != nil {
			slog.Error("payOS CreatePaymentLink failed", "error", err, "orderCode", orderCode, "userId", userID)
			response.Error(c, http.StatusBadGateway, "PAYOS_ERROR", "Không thể khởi tạo cổng thanh toán payOS: "+err.Error())
			return
		}

		order.PaymentLinkID = payData.PaymentLinkID
		order.CheckoutURL = payData.CheckoutURL
		order.QRCodeData = payData.QRCode
		order.BankBIN = strings.TrimSpace(payData.BIN)
		order.AccountNumber = sanitizeAccountNumber(payData.AccountNumber)
		order.AccountName = strings.TrimSpace(payData.AccountName)
		if payData.Description != "" {
			order.TransferContent = payData.Description
		}
		if order.BankBIN != "" && order.AccountNumber != "" {
			order.QRCodeURL = fmt.Sprintf(
				"https://img.vietqr.io/image/%s-%s-compact2.png?amount=%d&addInfo=%s&accountName=%s",
				url.PathEscape(order.BankBIN),
				url.PathEscape(order.AccountNumber),
				payData.Amount,
				url.QueryEscape(order.TransferContent),
				url.QueryEscape(order.AccountName),
			)
		}
	} else {
		// Non-production fallback for offline/unit test environments without PayOS credentials
		bankBIN := payInfo.BankBIN
		if !external.IsValidBankBIN(bankBIN) {
			bankBIN = external.ResolveBINByBankName(payInfo.BankName)
		}
		cleanAcc := sanitizeAccountNumber(payInfo.AccountNumber)
		order.BankBIN = bankBIN
		order.AccountNumber = cleanAcc
		order.AccountName = payInfo.AccountName
		order.TransferContent = description
		order.QRCodeURL = fmt.Sprintf(
			"https://img.vietqr.io/image/%s-%s-compact2.png?amount=%d&addInfo=%s&accountName=%s",
			url.PathEscape(bankBIN),
			url.PathEscape(cleanAcc),
			amount,
			url.QueryEscape(description),
			url.QueryEscape(payInfo.AccountName),
		)
	}

	if err := h.db.Create(&order).Error; err != nil {
		if payosActive && order.PayOSOrderCode > 0 {
			_ = h.payos.CancelPaymentLink(order.PayOSOrderCode, "Lỗi lưu đơn hàng")
		}
		response.Internal(c, "Không thể tạo đơn hàng thanh toán: "+err.Error())
		return
	}

	response.Created(c, h.buildOrderResponse(order, payInfo))
}

// completeOrderAndUpgradeVIP atomically marks a PENDING order PAID and upgrades the user's VIP expiry.
// Safe against duplicate concurrent webhook + polling calls.
func (h *Handler) completeOrderAndUpgradeVIP(order *domain.MembershipOrder) (*domain.User, bool, error) {
	now := time.Now().UTC()
	upgraded := false
	var updatedUser domain.User
	dynamicPackages := h.GetDynamicPackages()

	var pendingNotif *domain.Notification
	err := h.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&domain.MembershipOrder{}).
			Where("id = ? AND status = ?", order.ID, "PENDING").
			Updates(map[string]interface{}{
				"status":  "PAID",
				"paid_at": &now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			// Already processed by another webhook/polling request
			return nil
		}

		upgraded = true

		var u domain.User
		if err := tx.First(&u, order.UserID).Error; err != nil {
			return err
		}

		var newExpiry time.Time
		if u.VipExpiresAt != nil && u.VipExpiresAt.After(now) {
			newExpiry = u.VipExpiresAt.Add(time.Duration(order.DurationDays) * 24 * time.Hour)
		} else {
			newExpiry = now.Add(time.Duration(order.DurationDays) * 24 * time.Hour)
		}

		newRole := domain.RoleVIP
		if u.Role == domain.RoleAdmin {
			newRole = domain.RoleAdmin
		}

		if err := tx.Model(&u).Updates(map[string]interface{}{
			"role":           newRole,
			"membership":     domain.MembershipVIP,
			"vip_expires_at": &newExpiry,
		}).Error; err != nil {
			return err
		}

		planPolicy := logic.DefaultPolicyForPlan(order.PackageID, order.DurationDays)
		for _, pkg := range dynamicPackages {
			if strings.EqualFold(pkg.ID, order.PackageID) {
				planPolicy = logic.VIPPlanPolicy{
					ID:           pkg.ID,
					Name:         pkg.Name,
					DurationDays: pkg.DurationDays,
					Features:     pkg.Features,
					YTSyncLimit:  pkg.YTSyncLimit,
				}
				break
			}
		}
		if err := logic.ActivateUserEntitlement(tx, u.ID, planPolicy, nil, nil, newExpiry); err != nil {
			return err
		}

		pendingNotif = &domain.Notification{
			UserID:    order.UserID,
			Title:     "Chúc mừng bạn đã nâng cấp VIP thành công!",
			Message:   fmt.Sprintf("Đơn hàng #%s (%s) đã được xác nhận qua payOS. Thời hạn VIP tới %s.", order.OrderCode, order.PackageName, newExpiry.Format("02/01/2006")),
			Type:      "VIP",
			Link:      "/profile",
			IsRead:    false,
			CreatedAt: now,
		}
		return nil
	})

	if err != nil {
		return nil, false, err
	}
	if upgraded {
		middleware.InvalidateUserAuth(order.UserID)
	}
	if pendingNotif != nil {
		_, _ = notification.CreateSafeNotification(h.db, *pendingNotif)
	}

	_ = h.db.First(order, order.ID)
	if err := h.db.First(&updatedUser, order.UserID).Error; err == nil {
		return &updatedUser, upgraded, nil
	}
	return nil, upgraded, nil
}

func (h *Handler) GetOrder(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	orderCode := strings.TrimSpace(c.Param("orderCode"))
	if orderCode == "" || len(orderCode) > 50 {
		response.BadRequest(c, "Mã đơn hàng không hợp lệ")
		return
	}

	unlock := h.lockUser(userID)
	defer unlock()

	var order domain.MembershipOrder
	query := h.db.Where("user_id = ? AND order_code = ?", userID, orderCode)
	if numCode, err := strconv.ParseInt(orderCode, 10, 64); err == nil {
		query = h.db.Where("user_id = ? AND (order_code = ? OR payos_order_code = ?)", userID, orderCode, numCode)
	}
	if err := query.First(&order).Error; err != nil {
		response.NotFound(c, "Không tìm thấy đơn hàng")
		return
	}

	deleted, finalStatus, updatedUser, refreshedToken := h.reconcilePendingOrder(&order)
	if deleted {
		response.OK(c, gin.H{
			"orderCode": order.OrderCode,
			"status":    finalStatus,
			"deleted":   true,
			"message":   "Đơn hàng đã hết hạn hoặc bị hủy và đã được xóa khỏi lịch sử",
		}, nil)
		return
	}

	payInfo := h.GetPaymentSettings()
	orderData := h.buildOrderResponse(order, payInfo)
	if updatedUser != nil {
		orderData["user"] = h.buildAuthSyncUser(updatedUser)
		if refreshedToken != "" {
			orderData["token"] = refreshedToken
		}
	}

	response.OK(c, orderData, nil)
}

func (h *Handler) CancelOrder(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	orderCode := strings.TrimSpace(c.Param("orderCode"))
	if orderCode == "" || len(orderCode) > 50 {
		response.BadRequest(c, "Mã đơn hàng không hợp lệ")
		return
	}

	unlock := h.lockUser(userID)
	defer unlock()

	var order domain.MembershipOrder
	query := h.db.Where("user_id = ? AND order_code = ?", userID, orderCode)
	if numCode, err := strconv.ParseInt(orderCode, 10, 64); err == nil {
		query = h.db.Where("user_id = ? AND (order_code = ? OR payos_order_code = ?)", userID, orderCode, numCode)
	}
	if err := query.First(&order).Error; err != nil {
		response.NotFound(c, "Không tìm thấy đơn hàng")
		return
	}

	// Always reconcile live status first so a just-paid order is NEVER cancelled or deleted
	deleted, finalStatus, updatedUser, refreshedToken := h.reconcilePendingOrder(&order)
	if finalStatus == "PAID" {
		payload := gin.H{
			"message":     "Đơn hàng đã thanh toán thành công, tài khoản VIP đã được kích hoạt!",
			"orderCode":   order.OrderCode,
			"status":      "PAID",
			"alreadyPaid": true,
		}
		if updatedUser != nil {
			payload["user"] = h.buildAuthSyncUser(updatedUser)
			if refreshedToken != "" {
				payload["token"] = refreshedToken
			}
		}
		response.OK(c, payload, nil)
		return
	}
	if deleted {
		response.OK(c, gin.H{
			"message":   "Đơn hàng đã hết hạn và được xóa khỏi lịch sử",
			"orderCode": order.OrderCode,
			"status":    finalStatus,
			"deleted":   true,
		}, nil)
		return
	}

	if order.Provider == "PAYOS" && h.payos != nil && h.payos.IsConfigured() && order.PayOSOrderCode > 0 {
		if cancelErr := h.payos.CancelPaymentLink(order.PayOSOrderCode, "Người dùng hủy đơn thanh toán"); cancelErr != nil {
			// Verify live status in case PayOS refused cancel because it was just paid
			if info, infoErr := h.payos.GetPaymentLinkInfo(order.PayOSOrderCode); infoErr == nil && info != nil && strings.EqualFold(info.Status, "PAID") {
				if u, _, upErr := h.completeOrderAndUpgradeVIP(&order); upErr == nil && u != nil {
					payload := gin.H{
						"message":     "Đơn hàng đã thanh toán thành công, tài khoản VIP đã được kích hoạt!",
						"orderCode":   order.OrderCode,
						"status":      "PAID",
						"alreadyPaid": true,
						"user":        h.buildAuthSyncUser(u),
					}
					if tok := h.generateRefreshedToken(u); tok != "" {
						payload["token"] = tok
					}
					response.OK(c, payload, nil)
					return
				}
			}
		}
	}

	h.db.Delete(&order)

	response.OK(c, gin.H{
		"message":   "Đã hủy và xóa đơn hàng chưa thanh toán",
		"orderCode": order.OrderCode,
		"status":    "CANCELLED",
		"deleted":   true,
	}, nil)
}

// PayOSWebhook handles real-time payment confirmation webhooks from PayOS v2.
func (h *Handler) PayOSWebhook(c *gin.Context) {
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		response.BadRequest(c, "Không thể đọc dữ liệu webhook")
		return
	}

	var payload struct {
		Code      string                 `json:"code"`
		Desc      string                 `json:"desc"`
		Success   bool                   `json:"success"`
		Data      map[string]interface{} `json:"data"`
		Signature string                 `json:"signature"`
	}

	dec := json.NewDecoder(bytes.NewReader(rawBody))
	dec.UseNumber()
	if err := dec.Decode(&payload); err != nil {
		response.BadRequest(c, "Payload webhook payOS không hợp lệ")
		return
	}

	// PayOS dashboard sends a verification test ping (empty or orderCode=123) when registering webhook URL
	if len(payload.Data) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "webhook verified"})
		return
	}

	var payosOrderCode int64
	if rawOC, ok := payload.Data["orderCode"]; ok {
		switch v := rawOC.(type) {
		case json.Number:
			payosOrderCode, _ = v.Int64()
		case float64:
			payosOrderCode = int64(v)
		case int64:
			payosOrderCode = v
		case string:
			payosOrderCode, _ = strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		}
	}

	if payosOrderCode == 123 {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "payOS test webhook acknowledged"})
		return
	}

	if h.payos == nil || !h.payos.IsConfigured() {
		response.Error(c, http.StatusServiceUnavailable, "PAYOS_NOT_CONFIGURED", "payOS chưa được cấu hình")
		return
	}

	if !h.payos.VerifyWebhookSignature(payload.Data, payload.Signature) {
		slog.Warn("payOS webhook signature verification failed", "orderCode", payosOrderCode)
		response.BadRequest(c, "Chữ ký webhook payOS không hợp lệ")
		return
	}

	if payosOrderCode <= 0 {
		response.BadRequest(c, "Mã đơn hàng webhook payOS không hợp lệ")
		return
	}

	var order domain.MembershipOrder
	if err := h.db.Where("payos_order_code = ? OR order_code = ?", payosOrderCode, strconv.FormatInt(payosOrderCode, 10)).First(&order).Error; err != nil {
		slog.Warn("payOS webhook order not found", "payosOrderCode", payosOrderCode)
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "order not found"})
		return
	}

	unlock := h.lockUser(order.UserID)
	defer unlock()

	// Reload under user lock
	if err := h.db.First(&order, order.ID).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "order already removed"})
		return
	}

	if payload.Code != "00" || !payload.Success {
		if statusStr, ok := payload.Data["status"].(string); ok {
			st := strings.ToUpper(statusStr)
			if order.Status == "PENDING" && (st == "CANCELLED" || st == "EXPIRED") {
				h.db.Delete(&order)
			}
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "ignored non-success webhook"})
		return
	}

	// Verify paid amount matches order amount strictly
	var paidAmount int64
	if rawAmt, ok := payload.Data["amount"]; ok {
		switch v := rawAmt.(type) {
		case json.Number:
			paidAmount, _ = v.Int64()
		case float64:
			paidAmount = int64(v)
		case int64:
			paidAmount = v
		case string:
			paidAmount, _ = strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		}
	}
	if paidAmount <= 0 || int(paidAmount) < order.Amount {
		slog.Warn("payOS webhook underpayment detected", "orderCode", order.OrderCode, "expected", order.Amount, "paid", paidAmount)
		response.BadRequest(c, "Số tiền thanh toán không hợp lệ hoặc không đủ")
		return
	}

	if _, _, err := h.completeOrderAndUpgradeVIP(&order); err != nil {
		slog.Error("payOS webhook failed to upgrade VIP", "orderCode", order.OrderCode, "error", err)
		response.Internal(c, "Lỗi cập nhật VIP từ webhook")
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "orderCode": order.OrderCode})
}

func (h *Handler) SimulatePayment(c *gin.Context) {
	// Strictly block simulated free VIP upgrades in production or for non-admin accounts
	if h.cfg != nil && h.cfg.IsProduction() {
		response.Forbidden(c, "Tính năng mô phỏng thanh toán đã bị vô hiệu hóa trên môi trường Production. Vui lòng thanh toán qua mã QR payOS.")
		return
	}
	if middleware.GetCurrentUserRole(c) != domain.RoleAdmin {
		response.Forbidden(c, "Chỉ quản trị viên trong môi trường phát triển mới được phép mô phỏng thanh toán")
		return
	}

	orderCode := strings.TrimSpace(c.Param("orderCode"))

	var req SimulatePaymentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Trạng thái mô phỏng không hợp lệ")
		return
	}

	var order domain.MembershipOrder
	if err := h.db.Where("order_code = ?", orderCode).First(&order).Error; err != nil {
		response.NotFound(c, "Không tìm thấy đơn hàng")
		return
	}

	unlock := h.lockUser(order.UserID)
	defer unlock()
	_ = h.db.First(&order, order.ID)

	if order.Status == "PAID" {
		response.OK(c, gin.H{
			"message": "Đơn hàng này đã được thanh toán trước đó",
			"order":   order,
		}, nil)
		return
	}
	if order.Status != "PENDING" {
		response.BadRequest(c, "Chỉ có thể xử lý đơn hàng đang ở trạng thái chờ thanh toán (PENDING)")
		return
	}

	if req.Status == "FAILED" {
		h.db.Delete(&order)
		response.OK(c, gin.H{
			"success":   false,
			"deleted":   true,
			"orderCode": order.OrderCode,
			"status":    "FAILED",
			"message":   "Giao dịch mô phỏng thất bại, đơn hàng đã bị hủy và xóa khỏi lịch sử",
		}, nil)
		return
	}

	if req.Status != "SUCCESS" {
		response.BadRequest(c, "Trạng thái mô phỏng chỉ nhận SUCCESS hoặc FAILED")
		return
	}

	updatedUser, _, err := h.completeOrderAndUpgradeVIP(&order)
	if err != nil {
		response.Internal(c, "Lỗi cập nhật quyền VIP: "+err.Error())
		return
	}

	respData := gin.H{
		"success": true,
		"message": "Nâng cấp VIP thành công! Toàn bộ quyền lợi đã được kích hoạt.",
		"order":   order,
	}
	if updatedUser != nil {
		respData["user"] = gin.H{
			"id":           updatedUser.ID,
			"username":     updatedUser.Username,
			"role":         updatedUser.Role,
			"membership":   updatedUser.Membership,
			"vipExpiresAt": updatedUser.VipExpiresAt,
		}
		if h.cfg != nil && h.cfg.JWTSecret != "" {
			if tok, tokErr := middleware.GenerateToken(*updatedUser, h.cfg.JWTSecret); tokErr == nil {
				respData["token"] = tok
			}
		}
	}

	response.OK(c, respData, nil)
}

func (h *Handler) CancelVIP(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req CancelVipRequest
	_ = c.ShouldBindJSON(&req)

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Người dùng không tồn tại")
		return
	}

	// Never demote an ADMIN account when canceling VIP subscription
	nextRole := domain.RoleUser
	if u.Role == domain.RoleAdmin {
		nextRole = domain.RoleAdmin
	}

	now := time.Now().UTC()
	u.Role = nextRole
	u.Membership = domain.MembershipFree
	u.VipExpiresAt = nil

	if err := h.db.Model(&u).Updates(map[string]interface{}{
		"role":           nextRole,
		"membership":     domain.MembershipFree,
		"vip_expires_at": nil,
	}).Error; err != nil {
		response.Internal(c, "Lỗi hủy gói VIP")
		return
	}
	_ = logic.ClearUserEntitlement(h.db, userID)
	middleware.InvalidateUserAuth(userID)

	notif := domain.Notification{
		UserID:    userID,
		Title:     "Hủy gói VIP WaveLink thành công",
		Message:   "Bạn đã hủy gia hạn gói VIP. Quyền lợi VIP đã dừng. Cảm ơn bạn đã đồng hành cùng WaveLink!",
		Type:      "SYSTEM",
		Link:      "/membership",
		IsRead:    false,
		CreatedAt: now,
	}
	notification.CreateSafeNotification(h.db, notif)

	response.OK(c, gin.H{"message": "Đã hủy gói VIP thành công", "user": u}, nil)
}

func (h *Handler) GetFeatureCatalog(c *gin.Context) {
	response.OK(c, domain.AllVIPFeatures(), nil)
}

func (h *Handler) ConsumeYouTubeSyncQuota(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	if userID == 0 {
		response.Unauthorized(c, "Vui lòng đăng nhập để sử dụng đồng bộ YouTube")
		return
	}

	var req struct {
		AudioID       uint `json:"audioId"`
		TargetSeconds int  `json:"targetSeconds"`
	}
	_ = c.ShouldBindJSON(&req)

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Người dùng không tồn tại")
		return
	}

	access, allowed, code, msg := logic.ConsumeYouTubeSync(h.db, u, req.AudioID, req.TargetSeconds)
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{
			"success":         false,
			"error":           msg,
			"code":            code,
			"planId":          access.PlanID,
			"planName":        access.PlanName,
			"ytSyncQuota":     access.YTSyncQuota,
			"ytSyncUsed":      access.YTSyncUsed,
			"ytSyncRemaining": access.YTSyncRemaining,
			"ytSyncUnlimited": access.YTSyncUnlimited,
		})
		return
	}

	response.OK(c, gin.H{
		"allowed":         true,
		"planId":          access.PlanID,
		"planName":        access.PlanName,
		"ytSyncQuota":     access.YTSyncQuota,
		"ytSyncUsed":      access.YTSyncUsed,
		"ytSyncRemaining": access.YTSyncRemaining,
		"ytSyncUnlimited": access.YTSyncUnlimited,
	}, nil)
}

func (h *Handler) notifyAdmins(title, message, link string) {
	var admins []domain.User
	if err := h.db.Where("role = ?", domain.RoleAdmin).Find(&admins).Error; err != nil {
		return
	}
	now := time.Now().UTC()
	for _, adm := range admins {
		notification.CreateSafeNotification(h.db, domain.Notification{
			UserID:    adm.ID,
			Title:     title,
			Message:   message,
			Type:      "SYSTEM",
			Link:      link,
			IsRead:    false,
			CreatedAt: now,
		})
	}
}

func (h *Handler) RequestRefund(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req RefundRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Vui lòng nhập lý do yêu cầu hoàn tiền")
		return
	}

	orderCode := strings.TrimSpace(req.OrderCode)
	reason := strings.TrimSpace(req.Reason)
	bankInfo := strings.TrimSpace(req.BankInfo)

	if len([]rune(reason)) < 5 || len([]rune(reason)) > 1000 {
		response.BadRequest(c, "Lý do hoàn tiền phải từ 5 đến 1.000 ký tự")
		return
	}
	if len([]rune(orderCode)) > 50 {
		response.BadRequest(c, "Mã đơn hàng không hợp lệ")
		return
	}
	if len([]rune(bankInfo)) > 255 {
		response.BadRequest(c, "Thông tin tài khoản nhận hoàn tối đa 255 ký tự")
		return
	}

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Tài khoản không tồn tại")
		return
	}
	if u.IsGuest || u.Role == domain.RoleGuest {
		response.Forbidden(c, "Khách vãng lai không thể gửi yêu cầu hoàn tiền")
		return
	}

	if orderCode != "" {
		var targetOrder domain.MembershipOrder
		if err := h.db.Where("user_id = ? AND order_code = ?", userID, orderCode).First(&targetOrder).Error; err != nil {
			response.BadRequest(c, "Không tìm thấy đơn hàng thuộc tài khoản của bạn")
			return
		}
		if targetOrder.Status != "PAID" {
			response.BadRequest(c, "Chỉ có thể yêu cầu hoàn tiền cho đơn hàng đã thanh toán")
			return
		}
		var dupCount int64
		h.db.Model(&domain.SupportTicket{}).
			Where("user_id = ? AND kind = 'REFUND' AND order_code = ? AND status IN ?", userID, orderCode, []string{"PENDING", "IN_PROGRESS"}).
			Count(&dupCount)
		if dupCount > 0 {
			response.BadRequest(c, "Đơn hàng này đang có yêu cầu hoàn tiền chờ xử lý")
			return
		}
	}

	now := time.Now().UTC()
	subject := "Yêu cầu hoàn tiền VIP"
	if orderCode != "" {
		subject = fmt.Sprintf("Yêu cầu hoàn tiền đơn %s", orderCode)
	}
	ticket := domain.SupportTicket{
		UserID:    userID,
		Username:  u.Username,
		Kind:      "REFUND",
		Category:  "Hoàn tiền",
		OrderCode: orderCode,
		BankInfo:  bankInfo,
		Subject:   subject,
		Content:   reason,
		Status:    "PENDING",
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := h.db.Create(&ticket).Error; err != nil {
		response.Internal(c, "Không thể lưu yêu cầu hoàn tiền: "+err.Error())
		return
	}

	notif := domain.Notification{
		UserID:    userID,
		Title:     "Yêu cầu hoàn tiền đã được tiếp nhận",
		Message:   fmt.Sprintf("Yêu cầu hoàn tiền cho đơn hàng '%s' (Lý do: %s) đã được gửi tới Ban quản trị.", orderCode, reason),
		Type:      "SYSTEM",
		Link:      "/settings",
		IsRead:    false,
		CreatedAt: now,
	}
	notification.CreateSafeNotification(h.db, notif)

	// Forward refund request details to all Admins so it is never silently dropped
	h.notifyAdmins(
		fmt.Sprintf("[Hoàn tiền] Yêu cầu từ %s (Đơn: %s)", u.Username, orderCode),
		fmt.Sprintf("Người dùng #%d (%s) yêu cầu hoàn tiền đơn '%s'. Lý do: %s. Thông tin nhận hoàn: %s", userID, u.Username, orderCode, reason, bankInfo),
		"/admin/tickets",
	)

	response.OK(c, gin.H{
		"message":   "Yêu cầu hoàn tiền đã được gửi tới Ban quản trị! Chúng tôi sẽ kiểm tra và liên hệ lại sớm nhất.",
		"orderCode": orderCode,
	}, nil)
}

func (h *Handler) SubmitComplaint(c *gin.Context) {
	userID := middleware.GetCurrentUserID(c)
	var req ComplaintRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Vui lòng nhập tiêu đề và nội dung khiếu nại")
		return
	}

	category := strings.TrimSpace(req.Category)
	if category == "" {
		category = "Chung"
	}
	if len([]rune(category)) > 80 {
		response.BadRequest(c, "Danh mục khiếu nại tối đa 80 ký tự")
		return
	}
	subject := strings.TrimSpace(req.Subject)
	content := strings.TrimSpace(req.Content)
	if len([]rune(subject)) < 3 || len([]rune(subject)) > 200 {
		response.BadRequest(c, "Tiêu đề khiếu nại phải từ 3 đến 200 ký tự")
		return
	}
	if len([]rune(content)) < 5 || len([]rune(content)) > 2000 {
		response.BadRequest(c, "Nội dung khiếu nại phải từ 5 đến 2.000 ký tự")
		return
	}

	var u domain.User
	if err := h.db.First(&u, userID).Error; err != nil {
		response.NotFound(c, "Tài khoản không tồn tại")
		return
	}

	now := time.Now().UTC()
	ticket := domain.SupportTicket{
		UserID:    userID,
		Username:  u.Username,
		Kind:      "COMPLAINT",
		Category:  category,
		Subject:   subject,
		Content:   content,
		Status:    "PENDING",
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := h.db.Create(&ticket).Error; err != nil {
		response.Internal(c, "Không thể gửi khiếu nại: "+err.Error())
		return
	}

	notif := domain.Notification{
		UserID:    userID,
		Title:     fmt.Sprintf("Đã tiếp nhận góp ý/khiếu nại [%s]", category),
		Message:   fmt.Sprintf("Nội dung: '%s'. Ban quản trị WaveLink đã nhận được phản hồi của bạn và sẽ kiểm tra sớm nhất.", subject),
		Type:      "SYSTEM",
		Link:      "/notifications",
		IsRead:    false,
		CreatedAt: now,
	}
	notification.CreateSafeNotification(h.db, notif)

	// Forward complaint to all Admins so it actually reaches moderation
	h.notifyAdmins(
		fmt.Sprintf("[Khiếu nại - %s] %s", category, subject),
		fmt.Sprintf("Từ %s (#%d): %s", u.Username, userID, content),
		"/admin/tickets",
	)

	response.OK(c, gin.H{
		"message":  "Khiếu nại/Góp ý của bạn đã được gửi tới Ban quản trị! Cảm ơn bạn đã đóng góp cho WaveLink.",
		"category": category,
		"subject":  subject,
	}, nil)
}
