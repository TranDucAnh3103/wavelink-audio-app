package logic

import (
	"strings"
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
		{ID: 8, Name: "Võng Du", Slug: "vong-du"},
		{ID: 9, Name: "Trọng Sinh", Slug: "trong-sinh"},
		{ID: 10, Name: "Mạt Thế", Slug: "mat-the"},
		{ID: 11, Name: "Dị Năng", Slug: "di-nang"},
		{ID: 12, Name: "Lịch Sử Quân Sự", Slug: "lich-su-quan-su"},
		{ID: 13, Name: "Đồng Nhân", Slug: "dong-nhan"},
		{ID: 14, Name: "Cung Đấu Gia Đấu", Slug: "cung-dau"},
		{ID: 15, Name: "Dị Giới", Slug: "di-gioi"},
		{ID: 16, Name: "Kỳ Huyễn", Slug: "ky-huyen"},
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
		t.Fatalf("expected 3..8 tags, got %d (%v)", len(res.Tags), res.Tags)
	}
	if res.CategoryID != 3 && res.CategoryID != 2 {
		t.Fatalf("expected Tiên Hiệp (3) or Hệ Thống (2), got %d (%s)", res.CategoryID, res.CategoryName)
	}

	tagBySlug := map[string]SuggestedTag{}
	for _, st := range res.Tags {
		tagBySlug[st.Slug] = st
	}

	for _, banned := range []string{"shorts", "fyp", "youtube", "full", "audio-tien-hiep"} {
		if _, exists := tagBySlug[banned]; exists {
			t.Fatalf("spam/author tag %q should not be included", banned)
		}
	}

	if tt, ok := tagBySlug["tu-tien"]; !ok || tt.IsNew {
		t.Fatalf("expected existing DB tag 'tu-tien' with IsNew=false, got: %+v", tt)
	}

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

func TestClassifyStoryMetadata_ScreenshotRegressionCleansJunkAndDuplicates(t *testing.T) {
	cats := testCategories()
	poisonedDBTags := []domain.Tag{
		{ID: 1, Name: "Xuyên Không", Slug: "xuyen-khong"},
		{ID: 2, Name: "Full", Slug: "full"},
		{ID: 3, Name: "TuTiên", Slug: "tutien"},
		{ID: 4, Name: "Hệ Thống", Slug: "he-thong"},
		{ID: 5, Name: "Tu Tiên", Slug: "tu-tien"},
		{ID: 6, Name: "Reviewtruyen", Slug: "reviewtruyen"},
		{ID: 7, Name: "Truyentutien", Slug: "truyentutien"},
		{ID: 8, Name: "Reviewtruyenhay", Slug: "reviewtruyenhay"},
		{ID: 9, Name: "Audio", Slug: "audio"},
		{ID: 10, Name: "Tomtattruyen", Slug: "tomtattruyen"},
	}

	desc := `Tên : Full - Xuyên Không Hai Năm Rưỡi Thức Tỉnh Hệ Thống Nhưng Phải Tìm Đạo Lữ Mới Có Thể Vô Địch
--------------------------------------
Giới thiệu truyện:
Trần Gia vốn là một nhân viên công sở bình thường, chẳng may bị xe ben húc bay tới dị giới.
Giữa thế giới tu tiên đầy rẫy hiểm nguy, hắn chỉ là một tu sĩ Luyện Khí tầng hai thấp kém.
Hệ thống sau hai năm rưỡi chờ đợi cuối cùng cũng tải xong: phải tìm được đạo lữ.
Kẻ là Nữ Đế Ma Môn đầy kiêu hãnh, người là tu sĩ yếu thế cần tích lũy sức mạnh.
--------------------------------------
LƯU Ý VỀ NỘI DUNG VIDEO
THÔNG TIN VÀ TUYÊN BỐ VỀ NỘI DUNG VIDEO
Video sử dụng những cảnh gameplay do chính chúng tôi trực tiếp chơi và ghi hình, kết hợp với nội dung truyện kể.

Thể loại: huyền huyễn | Huyền Huyễn | tiên hiệp
Audio xuyên không
Truyện xuyên không
Tổng hợp tags:
#truyentonghop | #truyentutien | #truyenfull | #truyenhay | #nghetruyen | #tomtattruyen | #reviewtruyen`

	res := ClassifyStoryMetadata(ClassifyInput{
		Title:       "Full - Xuyên Không Hai Năm Rưỡi Thức Tỉnh Hệ Thống Nhưng Phải Tìm Đạo Lữ Mới Có Thể Vô Địch - Tiểu Hồ Review",
		Description: desc,
		Author:      "Tiểu Hồ Review",
		Keywords:    []string{"review truyện", "tóm tắt truyện", "truyentutien", "audio", "full"},
	}, cats, poisonedDBTags)

	if res.CategorySlug == "vong-du" {
		t.Fatalf("gameplay disclaimer caused false Võng Du category: %+v", res)
	}
	if len(res.Tags) < MinAutoTags || len(res.Tags) > MaxAutoTags {
		t.Fatalf("expected 3..8 tags, got %d (%v)", len(res.Tags), res.Tags)
	}

	slugs := map[string]SuggestedTag{}
	for _, st := range res.Tags {
		slugs[st.Slug] = st
	}

	for _, required := range []string{"xuyen-khong", "he-thong", "tu-tien", "di-gioi"} {
		if _, ok := slugs[required]; !ok {
			t.Fatalf("expected focused tag %q in result, got: %v", required, res.Tags)
		}
	}

	if slugs["tu-tien"].ID != 5 {
		t.Fatalf("expected 'tu-tien' to map to clean DB ID 5, got %+v", slugs["tu-tien"])
	}

	for _, banned := range []string{"full", "tutien", "reviewtruyen", "reviewtruyenhay", "truyentutien", "audio", "tomtattruyen", "truyentonghop", "truyenfull", "truyenhay", "nghetruyen", "tieu-ho-review"} {
		if _, exists := slugs[banned]; exists {
			t.Fatalf("banned/duplicate/meta/author tag %q leaked into result: %v", banned, res.Tags)
		}
	}
}

func TestClassifyStoryMetadata_V3MultiGenreBenchmark(t *testing.T) {
	cats := testCategories()
	cases := []struct {
		name               string
		input              ClassifyInput
		expectedCatSlugs   []string
		forbiddenCatSlugs  []string
		requiredTagSlugs   []string
		forbiddenTagSlugs  []string
	}{
		{
			name: "Negation guard: Phi Hệ Thống, Không Hậu Cung",
			input: ClassifyInput{
				Title:       "Phi Hệ Thống, Không Hậu Cung: Phàm Nhân Tu Tiên Giới",
				Description: "Nhân vật chính không có hệ thống, từ chối hậu cung, chỉ chuyên tâm luyện đan và kiếm tu tại tông môn.",
			},
			expectedCatSlugs:  []string{"tien-hiep"},
			forbiddenCatSlugs: []string{"he-thong"},
			requiredTagSlugs:  []string{"tu-tien", "luyen-dan", "kiem-tu", "tong-mon"},
			forbiddenTagSlugs: []string{"he-thong", "hau-cung"},
		},
		{
			name: "Historical Hoàng Đế Băng Hà does not trigger Mạt Thế",
			input: ClassifyInput{
				Title:       "Hoàng Đế Băng Hà: Đại Minh Tướng Quân Chỉnh Đốn Triều Đại",
				Description: "Đại tướng quân nắm binh pháp nơi chiến trường, cải biến triều đại Đại Minh.",
			},
			expectedCatSlugs:  []string{"lich-su-quan-su"},
			forbiddenCatSlugs: []string{"mat-the"},
			requiredTagSlugs:  []string{"lich-su-quan-su"},
			forbiddenTagSlugs: []string{"mat-the"},
		},
		{
			name: "Urban Cô Vợ Nhỏ Tinh Tế does not trigger Khoa Huyễn",
			input: ClassifyInput{
				Title:       "Cô Vợ Nhỏ Tinh Tế Của Tổng Tài",
				Description: "Tổng tài hào môn thế gia chốn đô thị tìm lại chân ái ngọt sủng.",
			},
			expectedCatSlugs:  []string{"do-thi"},
			forbiddenCatSlugs: []string{"khoa-huyen"},
			requiredTagSlugs:  []string{"tong-tai", "hao-mon", "do-thi"},
			forbiddenTagSlugs: []string{"khoa-huyen"},
		},
		{
			name: "Cross-promo Xem thêm các bộ truyện khác does not leak foreign genres",
			input: ClassifyInput{
				Title: "Thức Tỉnh Dị Năng: Linh Khí Khôi Phục",
				Description: "Thế giới bước vào kỷ nguyên linh khí khôi phục, thức tỉnh dị năng chiến đấu.\n\nXem thêm các bộ truyện khác của kênh:\n1. Võng Du: Chuyển Chức Thành Tử Linh Pháp Sư\n2. Kinh Dị: Quy Tắc Quái Đàm Đêm Khuya\n3. Khoa Huyễn Cơ Giáp Tinh Hải",
			},
			expectedCatSlugs:  []string{"di-nang"},
			forbiddenCatSlugs: []string{"vong-du", "ma-kinh-di", "khoa-huyen"},
			requiredTagSlugs:  []string{"di-nang", "linh-khi-khoi-phuc"},
			forbiddenTagSlugs: []string{"vong-du", "quy-tac-quai-dam", "kinh-di", "khoa-huyen"},
		},
		{
			name: "Apocalypse Mạt Thế + Thiên Tai + Tích Trữ + Redundant Combo Pruned",
			input: ClassifyInput{
				Title:       "【No Ads】Mạt Thế Trọng Sinh: Kỷ Băng Hà Tích Trữ Vật Tư [Full Bộ]",
				Description: "Trọng sinh trước khi thiên tai cực hàn giáng xuống, cô dùng không gian tùy thân tích trữ vật tư sinh tồn. Mạt thế trọng sinh.",
			},
			expectedCatSlugs:  []string{"mat-the", "trong-sinh"},
			requiredTagSlugs:  []string{"mat-the", "trong-sinh", "thien-tai", "tich-tru-vat-tu", "khong-gian-tuy-than"},
			forbiddenTagSlugs: []string{"tan-the-tai-sinh", "no-ads", "full-tron-bo", "full"},
		},
		{
			name: "Quốc Vận",
			input: ClassifyInput{
				Title:       "Cấm Địa Quốc Vận: Ta Đóng Vai Kiếm Tiên",
				Description: "Khí vận quốc gia gắn liền với tuyển thủ thám hiểm cấm địa quốc vận.",
			},
			requiredTagSlugs: []string{"quoc-van", "kiem-tu"},
		},
		{
			name: "Mind Reading + Noble Family + Group Pampering + Cute Baby",
			input: ClassifyInput{
				Title:       "Cả Nhà Nghe Được Tiếng Lòng Của Manh Bảo, Hào Môn Đoàn Sủng",
				Description: "Bé con đoàn sủng xuyên sách vào gia đình hào môn thế gia, mọi người đọc tâm mà đổi mệnh.",
			},
			expectedCatSlugs: []string{"do-thi", "xuyen-khong"},
			requiredTagSlugs: []string{"doc-tam", "manh-bao", "doan-sung", "hao-mon", "xuyen-thu"},
		},
		{
			name: "Occult Linh Dị + Huyền Học + Extracted Author Blocked",
			input: ClassifyInput{
				Title:       "[P1] Thầy Bói Huyền Học Trừ Tà Đêm Khuya | Góc Truyện Radio",
				Description: "Tác giả: Đình Soạn\nGiọng đọc: MC Minh Quân\nNhân vật chính tinh thông huyền học xem bói, phong thủy, trừ tà bắt ma.\n#dinhsoan #huyenhoc #linhdi #mcminhquan",
			},
			expectedCatSlugs:  []string{"ma-kinh-di"},
			requiredTagSlugs:  []string{"huyen-hoc", "linh-di"},
			forbiddenTagSlugs: []string{"dinh-soan", "dinhsoan", "mc-minh-quan", "mcminhquan", "goc-truyen-radio", "p1"},
		},
		{
			name: "Ancient Farming + Xuyên Sách + Promo Bracket Strip",
			input: ClassifyInput{
				Title:       "《2025》Xuyên Sách Về Cổ Đại Làm Ruộng Nuôi Con (Hay Nhất)",
				Description: "Không gian tùy thân trồng trọt điền văn cổ trang.",
			},
			expectedCatSlugs:  []string{"xuyen-khong", "cung-dau"},
			requiredTagSlugs:  []string{"xuyen-thu", "co-dai", "dien-van", "khong-gian-tuy-than"},
			forbiddenTagSlugs: []string{"2025", "hay-nhat"},
		},
		{
			name: "Fanfic Đồng Nhân Naruto",
			input: ClassifyInput{
				Title:       "Đồng Nhân Naruto: Hệ Thống Đánh Dấu Tại Konoha",
				Description: "Xuyên vào thế giới Hokage nhận hệ thống điểm danh.",
			},
			expectedCatSlugs: []string{"dong-nhan"},
			requiredTagSlugs: []string{"dong-nhan", "he-thong", "diem-danh"},
		},
		{
			name: "Western Fantasy Kỳ Huyễn",
			input: ClassifyInput{
				Title:       "Tây Huyễn: Kỵ Sĩ Rồng Và Ma Pháp Cổ Đại",
				Description: "Thế giới kỳ huyễn đầy ma thú, cự long và pháp sư.",
			},
			expectedCatSlugs: []string{"ky-huyen"},
			requiredTagSlugs: []string{"ky-huyen", "co-dai"},
		},
		{
			name: "VR Gaming Võng Du + Toàn Dân Chuyển Chức",
			input: ClassifyInput{
				Title:       "Võng Du: Toàn Dân Chuyển Chức Mở Đầu Sát Thủ #esports",
				Description: "Game thực tế ảo xâm thực hiện thực, tuyển thủ chuyên nghiệp chuyển chức.",
			},
			expectedCatSlugs: []string{"vong-du"},
			requiredTagSlugs: []string{"vong-du", "toan-dan-chuyen-chuc"},
		},
		{
			name: "Period Niên Đại + Trọng Sinh + Vả Mặt + Báo Thù",
			input: ClassifyInput{
				Title:       "Trọng Sinh Về Thập Niên 80: Vả Mặt Cực Phẩm Báo Thù",
				Description: "Bối cảnh niên đại thập niên 80 làm giàu thương chiến trả thù kiếp trước.",
			},
			expectedCatSlugs: []string{"trong-sinh", "do-thi"},
			requiredTagSlugs: []string{"trong-sinh", "nien-dai", "va-mat", "bao-thu", "thuong-chien"},
		},
		{
			name: "Timestamped chapter index lines in description are ignored",
			input: ClassifyInput{
				Title:       "Phàm Nhân Tu Tiên Lưu",
				Description: "00:00 Tập 1 Hệ Thống Võng Du Kinh Dị\n15:20 Tập 2 Mạt Thế\nCâu chuyện tu sĩ bình thường từng bước phi thăng.",
			},
			expectedCatSlugs:  []string{"tien-hiep"},
			forbiddenTagSlugs: []string{"vong-du", "kinh-di", "mat-the"},
			requiredTagSlugs:  []string{"tien-hiep", "tu-tien", "pham-nhan-luu"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := ClassifyStoryMetadata(tc.input, cats, nil)
			if len(res.Tags) < MinAutoTags || len(res.Tags) > MaxAutoTags {
				t.Fatalf("expected 3..8 tags, got %d (%v)", len(res.Tags), res.Tags)
			}
			if len(tc.expectedCatSlugs) > 0 {
				matched := false
				for _, s := range tc.expectedCatSlugs {
					if res.CategorySlug == s {
						matched = true
						break
					}
				}
				if !matched {
					t.Fatalf("expected category in %v, got %q (%s)", tc.expectedCatSlugs, res.CategorySlug, res.CategoryName)
				}
			}
			for _, f := range tc.forbiddenCatSlugs {
				if res.CategorySlug == f {
					t.Fatalf("forbidden category %q selected: %+v", f, res)
				}
			}
			got := map[string]bool{}
			for _, st := range res.Tags {
				got[st.Slug] = true
			}
			for _, req := range tc.requiredTagSlugs {
				if !got[req] {
					t.Fatalf("missing required tag %q; got tags: %v", req, res.Tags)
				}
			}
			for _, ban := range tc.forbiddenTagSlugs {
				if got[ban] {
					t.Fatalf("forbidden tag %q leaked into tags: %v", ban, res.Tags)
				}
			}
		})
	}
}

func TestClassifyStoryMetadata_Stage3SelectiveHashtagFallback(t *testing.T) {
	cats := testCategories()
	res := ClassifyStoryMetadata(ClassifyInput{
		Title:       "Hành Trình Kiếp Mới",
		Description: "Một câu chuyện kỳ lạ.\n#chuyensinh #digioi #tomtattruyen #reviewtruyenhay #KenhDocTruyen #RandomSpamTag",
		Author:      "Kênh Đọc Truyện",
	}, cats, nil)

	slugs := map[string]bool{}
	for _, st := range res.Tags {
		slugs[st.Slug] = true
	}

	if !slugs["chuyen-sinh"] || !slugs["di-gioi"] {
		t.Fatalf("expected Stage 3 canonical tags chuyen-sinh and di-gioi, got: %v", res.Tags)
	}
	for _, banned := range []string{"tomtattruyen", "reviewtruyenhay", "kenhdoctruyen", "randomspamtag"} {
		if slugs[banned] {
			t.Fatalf("expected Stage 3 to reject spam/author/unknown tag %q, got: %v", banned, res.Tags)
		}
	}
}

func TestClassifyStoryMetadata_SemanticDeduplication(t *testing.T) {
	cats := testCategories()
	res := ClassifyStoryMetadata(ClassifyInput{
		Title:       "Trọng Sinh Trùng Sinh Tái Sinh Tu Tiên #TuTiên #truyentutien #trongsinh #trungsinh",
		Description: "Sống lại một kiếp tu chân tại dị giới.",
	}, cats, nil)

	trongSinhCount := 0
	tuTienCount := 0
	for _, st := range res.Tags {
		collapsed := strings.ReplaceAll(st.Slug, "-", "")
		if collapsed == "trongsinh" || collapsed == "trungsinh" || collapsed == "taisinh" {
			trongSinhCount++
		}
		if collapsed == "tutien" || collapsed == "tuchan" {
			tuTienCount++
		}
	}
	if trongSinhCount != 1 {
		t.Fatalf("expected exactly 1 Trọng Sinh tag after semantic dedupe, got %d (%v)", trongSinhCount, res.Tags)
	}
	if tuTienCount != 1 {
		t.Fatalf("expected exactly 1 Tu Tiên tag after semantic dedupe, got %d (%v)", tuTienCount, res.Tags)
	}
}

func TestClassifyStoryMetadata_AccentInsensitiveAndMinThreeTags(t *testing.T) {
	cats := testCategories()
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
	res := ClassifyStoryMetadata(ClassifyInput{
		Title:       "Review Manga & Khoa Học Viễn Tưởng Cơ Giáp Tinh Tế",
		Description: "Hạm đội tinh tế chiến đấu trong vũ trụ tương lai",
	}, cats, nil)

	if res.CategorySlug != "khoa-huyen" {
		t.Fatalf("expected 'khoa-huyen', got %q (%s)", res.CategorySlug, res.CategoryName)
	}
}
