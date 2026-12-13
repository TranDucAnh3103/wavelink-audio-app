package audio

import (
	"fmt"
	"strings"

	"audio-app-backend/core/domain"
	"audio-app-backend/core/logic"
	"audio-app-backend/infra/external"
	"audio-app-backend/server/middleware"
	"audio-app-backend/server/response"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

// ResolveOrCreateTags matches tags in DB by normalized slug or case-insensitive name,
// creating missing tags automatically without duplicate-slug errors.
func ResolveOrCreateTags(tx *gorm.DB, rawTags []string) ([]domain.Tag, error) {
	var tagsToAdd []domain.Tag
	seenSlugs := make(map[string]bool)

	for _, rawTagName := range rawTags {
		tagName := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(rawTagName), "#"))
		tagName = strings.Join(strings.Fields(tagName), " ")
		if tagName == "" {
			continue
		}
		slug := logic.FormatSlug(tagName)
		if slug == "" || seenSlugs[slug] {
			continue
		}
		seenSlugs[slug] = true

		var tag domain.Tag
		if err := tx.Where("slug = ? OR LOWER(name) = ?", slug, strings.ToLower(tagName)).First(&tag).Error; err != nil {
			tag = domain.Tag{
				Name: tagName,
				Slug: slug,
			}
			if createErr := tx.Create(&tag).Error; createErr != nil {
				// Re-fetch on concurrent insert race
				if retryErr := tx.Where("slug = ? OR LOWER(name) = ?", slug, strings.ToLower(tagName)).First(&tag).Error; retryErr != nil {
					return nil, fmt.Errorf("không thể tạo thẻ %q: %w", tagName, createErr)
				}
			}
		}
		if tag.ID > 0 {
			tagsToAdd = append(tagsToAdd, tag)
		}
	}

	return tagsToAdd, nil
}

func (h *Handler) classifyWithDB(input logic.ClassifyInput) logic.ClassificationResult {
	var categories []domain.Category
	h.db.Order("id ASC").Find(&categories)

	var tags []domain.Tag
	h.db.Order("id ASC").Find(&tags)

	return logic.ClassifyStoryMetadata(input, categories, tags)
}

func suggestedTagNames(tags []logic.SuggestedTag) []string {
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		if strings.TrimSpace(t.Name) != "" {
			out = append(out, t.Name)
		}
	}
	return out
}

// ClassifyAudioMetadata runs the multi-signal classifier without mutating the database.
func (h *Handler) ClassifyAudioMetadata(c *gin.Context) {
	var req logic.ClassifyInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Dữ liệu phân loại không hợp lệ")
		return
	}
	if strings.TrimSpace(req.Title) == "" && strings.TrimSpace(req.Description) == "" && len(req.Keywords) == 0 {
		response.BadRequest(c, "Cần cung cấp tiêu đề, mô tả hoặc từ khóa để phân loại")
		return
	}

	result := h.classifyWithDB(req)
	response.OK(c, result, nil)
}

// ReclassifyAudio re-evaluates an existing audio's category and tags, auto-creating missing DB tags.
func (h *Handler) ReclassifyAudio(c *gin.Context) {
	id := c.Param("id")
	var audio domain.Audio
	if err := h.db.Preload("Tags").First(&audio, id).Error; err != nil {
		response.NotFound(c, "Không tìm thấy Audio")
		return
	}

	var req struct {
		Title           string   `json:"title"`
		Description     string   `json:"description"`
		Author          string   `json:"author"`
		Keywords        []string `json:"keywords"`
		DurationSeconds int      `json:"durationSeconds"`
		ApplyCategory   *bool    `json:"applyCategory"`
		ApplyTags       *bool    `json:"applyTags"`
		MergeExisting   *bool    `json:"mergeExisting"`
	}
	_ = c.ShouldBindJSON(&req)

	applyCategory := req.ApplyCategory == nil || *req.ApplyCategory
	applyTags := req.ApplyTags == nil || *req.ApplyTags
	mergeExisting := req.MergeExisting != nil && *req.MergeExisting

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = audio.Title
	}
	desc := strings.TrimSpace(req.Description)
	if desc == "" {
		desc = audio.Description
	}
	keywords := req.Keywords
	shouldSaveDesc := false
	if strings.TrimSpace(desc) == "" && external.ValidateVideoID(audio.YoutubeVideoID) {
		if meta, err := external.FetchYouTubeMetadata(strings.TrimSpace(audio.YoutubeVideoID)); err == nil && meta != nil {
			if strings.TrimSpace(meta.Description) != "" {
				desc = strings.TrimSpace(meta.Description)
				shouldSaveDesc = true
			}
			if len(keywords) == 0 && len(meta.Keywords) > 0 {
				keywords = meta.Keywords
			}
		}
	}
	author := strings.TrimSpace(req.Author)
	if author == "" {
		author = audio.Author
	}
	dur := req.DurationSeconds
	if dur <= 0 {
		dur = audio.TotalDurationSeconds
	}

	var existingTagNames []string
	if mergeExisting {
		existingTagNames = lo.Map(audio.Tags, func(t domain.Tag, _ int) string { return t.Name })
	}

	result := h.classifyWithDB(logic.ClassifyInput{
		Title:           title,
		Description:     desc,
		Author:          author,
		Keywords:        keywords,
		DurationSeconds: dur,
		ExistingTags:    existingTagNames,
	})

	err := h.db.Transaction(func(tx *gorm.DB) error {
		updates := map[string]interface{}{}
		if applyCategory && result.CategoryID > 0 && result.CategoryID != audio.CategoryID {
			updates["category_id"] = result.CategoryID
		}
		if shouldSaveDesc && desc != "" {
			updates["description"] = desc
		}
		if len(updates) > 0 {
			if err := tx.Model(&audio).Updates(updates).Error; err != nil {
				return err
			}
		}
		if applyTags {
			resolved, err := ResolveOrCreateTags(tx, suggestedTagNames(result.Tags))
			if err != nil {
				return err
			}
			if err := tx.Model(&audio).Association("Tags").Replace(resolved); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		response.Internal(c, "Không thể tự động phân loại lại Audio: "+err.Error())
		return
	}

	h.notifyTaxonomyChanged()
	middleware.RecordAudit(h.db, c, "audio_reclassify", "audio", fmt.Sprint(audio.ID), audio.Title, result.CategoryName)

	h.db.Preload("Category").Preload("Tags").First(&audio, audio.ID)
	audio.TagNames = lo.Map(audio.Tags, func(t domain.Tag, _ int) string { return t.Name })
	if audio.Category != nil {
		audio.CategoryName = audio.Category.Name
	}

	response.OK(c, gin.H{
		"audio":          audio,
		"classification": result,
	}, nil)
}
