package logic

import (
	"testing"

	"audio-app-backend/core/domain"
)

func testCategories() []domain.Category {
	return []domain.Category{
		{ID: 1, Name: "Xuyên Không", Slug: "xuyen-khong"},
		{ID: 2, Name: "Hệ Thống", Slug: "he-thong"},
		{ID: 3, Name: "Tiên Hiệp", Slug: "tien-hiep"},
		{ID: 4, Name: "Đô Thị", Slug: "do-thi"},
		{ID: 5, Name: "Linh Dị Ma Quái", Slug: "ma-kinh-di"},
		{ID: 6, Name: "Khoa Huyễn", Slug: "khoa-huyen"},
		{ID: 7, Name: "Huyền Huyễn", Slug: "huyen-huyen"},
	}
}

func TestClassifyStoryMetadata_MultiLayerAndTagBounds(t *testing.T) {
	cats := testCategories()
	dbTags := []domain.Tag{
		{ID: 10, Name: "Hệ Thống", Slug: "he-thong"},
		{ID: 11, Name: "Tu Tiên", Slug: "tu-tien"},
	}

	res := ClassifyStoryMetadata(ClassifyInput{
		Title:           "Hệ Thống Điểm Danh: Ta Tại Tu Tiên Giới Cẩu Đến Vô Địch Full 1500 Tập",
		Description:     "Main xuyên qua dị giới mang không gian tùy thân, sát phạt quyết đoán, không nữ chính #caudao #vodichluu #shorts #fyp #LinhKhiKhoiPhuc",
		Author:          "Audio Tiên Hiệp",
		Keywords:        []string{"truyện tiên hiệp", "điểm danh", "youtube", "tiên hiệp"},
		DurationSeconds: 18 * 3600,
	}, cats, dbTags)

	if len(res.Tags) < MinAutoTags || len(res.Tags) > MaxAutoTags {
		t.Fatalf("expected 3..12 tags, got %d (%v)", len(res.Tags), res.Tags)
	}
	if res.CategoryID != 3 && res.CategoryID != 2 {
		t.Fatalf("expected Tiên Hiệp (3) or Hệ Thống (2), got %d (%s)", res.CategoryID, res.CategoryName)
	}

	tagBySlug := map[string]SuggestedTag{}
	for _, st := range res.Tags {
		tagBySlug[st.Slug] = st
	}

	// Spam hashtags like #shorts, #fyp, #youtube must be excluded
	for _, banned := range []string{"shorts", "fyp", "youtube"} {
		if _, exists := tagBySlug[banned]; exists {
			t.Fatalf("spam tag %q should not be included", banned)
		}
	}

	// DB tag "tu-tien" and "he-thong" must be reused with IsNew == false
	if tt, ok := tagBySlug["tu-tien"]; !ok || tt.IsNew {
		t.Fatalf("expected existing DB tag 'tu-tien' with IsNew=false, got: %+v", tt)
	}

	// Missing DB tags like "vo-dich-luu" or "cau-dao" or "full-tron-bo" must have IsNew == true
	hasNewTag := false
	for _, st := range res.Tags {
		if st.IsNew {
			hasNewTag = true
			break
		}
	}
	if !hasNewTag {
		t.Fatalf("expected missing DB tags to be marked IsNew=true")
	}
}

func TestClassifyStoryMetadata_AccentInsensitiveAndMinThreeTags(t *testing.T) {
	cats := testCategories()
	// Sparse title without Vietnamese accents
	res := ClassifyStoryMetadata(ClassifyInput{
		Title: "Truyen Ma Nguyen Ngoc Ngan",
	}, cats, nil)

	if res.CategorySlug != "ma-kinh-di" {
		t.Fatalf("expected category 'ma-kinh-di' for unaccented horror title, got %q (%s)", res.CategorySlug, res.CategoryName)
	}
	if len(res.Tags) < MinAutoTags {
		t.Fatalf("expected at least %d tags even on sparse input, got %d", MinAutoTags, len(res.Tags))
	}
	if len(res.Tags) > MaxAutoTags {
		t.Fatalf("expected at most %d tags, got %d", MaxAutoTags, len(res.Tags))
	}
}

func TestClassifyStoryMetadata_AvoidsSubstringFalsePositive(t *testing.T) {
	cats := testCategories()
	// "manga" contains "ma" — must NOT falsely classify as Linh Dị Ma Quái
	res := ClassifyStoryMetadata(ClassifyInput{
		Title:       "Review Manga & Khoa Học Viễn Tưởng Cơ Giáp Tinh Tế",
		Description: "Hạm đội tinh tế chiến đấu trong vũ trụ tương lai",
	}, cats, nil)

	if res.CategorySlug != "khoa-huyen" {
		t.Fatalf("expected 'khoa-huyen', got %q (%s)", res.CategorySlug, res.CategoryName)
	}
}
