package logic

import (
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"audio-app-backend/core/domain"
)

const (
	MinAutoTags = 3
	MaxAutoTags = 12
)

// ClassifyInput holds all signals extracted from an audio / YouTube video.
type ClassifyInput struct {
	Title           string   `json:"title"`
	Description     string   `json:"description"`
	Author          string   `json:"author"`
	Keywords        []string `json:"keywords"`
	DurationSeconds int      `json:"durationSeconds"`
	ExistingTags    []string `json:"existingTags"`
}

// SuggestedTag represents a matched or newly derived classification tag.
type SuggestedTag struct {
	ID    uint    `json:"id,omitempty"`
	Name  string  `json:"name"`
	Slug  string  `json:"slug"`
	IsNew bool    `json:"isNew"`
	Score float64 `json:"score,omitempty"`
}

// ClassificationResult holds the auto-selected category and 3..12 tags.
type ClassificationResult struct {
	CategoryID         uint           `json:"categoryId"`
	CategoryName       string         `json:"categoryName"`
	CategorySlug       string         `json:"categorySlug"`
	CategoryConfidence float64        `json:"categoryConfidence"`
	Reasons            []string       `json:"reasons,omitempty"`
	Tags               []SuggestedTag `json:"tags"`
}

type categoryRule struct {
	TargetSlugs []string
	TargetNames []string
	Terms       []weightedTerm
}

type weightedTerm struct {
	Phrase        string
	Weight        float64
	ExactAccent   bool
	RequireBounds bool
}

type tagRule struct {
	Name   string
	Base   float64
	Terms  []weightedTerm
}

var (
	hashtagExtractRegex = regexp.MustCompile(`#([\p{L}\p{N}_-]{2,40})`)
	chapterCountRegex   = regexp.MustCompile(`(?i)(\d{3,5})\s*(?:chương|chuong|tap|tập|hoi|hồi|ep|chapters?)`)
	episodeFullRegex    = regexp.MustCompile(`(?i)\b(?:full|trọn bộ|tron bo|hoàn thành|hoan thanh|hoàn kết|end|kết thúc)\b`)

	// Noise hashtags / generic YouTube SEO tokens that must NOT become DB tags.
	spamTagSlugs = map[string]bool{
		"youtube": true, "shorts": true, "short": true, "fyp": true, "viral": true,
		"trending": true, "xuhuong": true, "xu-huong": true, "subscribe": true,
		"dangky": true, "dang-ky": true, "like": true, "share": true, "follow": true,
		"video": true, "podcast": true, "podcastviet": true, "reviewphim": true,
		"review-phim": true, "audiotruyen": true, "audio-truyen": true, "truyenaudio": true,
		"truyen-audio": true, "nghetruyen": true, "nghe-truyen": true, "doctruyen": true,
		"doc-truyen": true, "truyenhay": true, "truyen-hay": true, "radio": true,
		"relax": true, "sleep": true, "nhacthugian": true, "asmr": true, "top1": true,
		"hd": true, "4k": true, "vietsub": true, "thuyetminh": true, "official": true,
	}

	hashtagCanonicalMap = map[string]string{
		"tienhiep":         "Tiên Hiệp",
		"tutien":           "Tu Tiên",
		"tuchan":           "Tu Chân",
		"kiemhiep":         "Kiếm Hiệp",
		"vohiep":           "Võ Hiệp",
		"huyenhuyen":       "Huyền Huyễn",
		"xuyenkhong":       "Xuyên Không",
		"xuyenviet":        "Xuyên Không",
		"xuyennhanh":       "Xuyên Nhanh",
		"khoaixuyen":       "Khoái Xuyên",
		"xuyenthu":         "Xuyên Thư",
		"phanxuyen":        "Phản Xuyên",
		"trongsinh":        "Trọng Sinh",
		"taisinh":          "Trọng Sinh",
		"dothi":            "Đô Thị",
		"dothitutien":      "Đô Thị Tu Tiên",
		"kinhdi":           "Kinh Dị",
		"truyenma":         "Truyện Ma",
		"linhdi":           "Linh Dị",
		"quytacquaidam":    "Quy Tắc Quái Đàm",
		"matthe":           "Mạt Thế",
		"tanthe":           "Mạt Thế",
		"tanthetaisinh":    "Tận Thế Tái Sinh",
		"khoahuyen":        "Khoa Huyễn",
		"vongdu":           "Võng Du",
		"hethong":          "Hệ Thống",
		"diemanh":          "Điểm Danh",
		"diemdanh":         "Điểm Danh",
		"dinang":           "Dị Năng",
		"audiobook":        "Audiobook",
		"sachnoi":          "Sách Nói",
		"trinhtham":        "Trinh Thám",
		"ngontinh":         "Ngôn Tình",
		"cungdau":          "Cung Đấu",
		"giadau":           "Gia Đấu",
		"lichsu":           "Lịch Sử Quân Sự",
		"quansu":           "Quân Sự",
		"haihuoc":          "Hài Hước",
		"haibua":           "Hài Bựa",
		"tongtai":          "Tổng Tài",
		"tronbo":           "Full Trọn Bộ",
		"full":             "Full Trọn Bộ",
		"fulltronbo":       "Full Trọn Bộ",
		"vodich":           "Vô Địch Lưu",
		"vodichluu":        "Vô Địch Lưu",
		"caudao":           "Cẩu Đạo",
		"hacam":            "Hắc Ám",
		"haucung":          "Hậu Cung",
		"donnuchinh":       "Đơn Nữ Chính",
		"khongnuchinh":     "Không Nữ Chính",
		"sangvan":          "Sảng Văn",
		"vamat":            "Vả Mặt",
		"thongminh":        "Thông Minh",
		"thanhao":          "Thần Hào",
		"phamnhanluu":      "Phàm Nhân Lưu",
		"giaheoanho":       "Giả Heo Ăn Hổ",
		"satphatquyetdoan": "Sát Phạt Quyết Đoán",
		"toandanchuyenchuc":"Toàn Dân Chuyển Chức",
		"lanhchua":         "Lãnh Chúa Chiến Tranh",
		"lanhchuachientranh":"Lãnh Chúa Chiến Tranh",
		"nuoithucung":      "Nuôi Thú Cưng",
		"khonggiantuythan": "Không Gian Tùy Thân",
		"tienhoavohan":     "Tiến Hóa Vô Hạn",
		"tramlambaokich":   "Trăm Lần Bạo Kích",
		"tramlanbaokich":   "Trăm Lần Bạo Kích",
		"datudaphuc":       "Đa Tử Đa Phúc",
		"linhkhikhoiphuc":  "Linh Khí Khôi Phục",
		"toancaocaovo":     "Toàn Cầu Cao Võ",
		"honghoang":        "Hồng Hoang",
		"dongnhan":         "Đồng Nhân",
		"digioi":           "Dị Giới",
		"kyhuyen":          "Kỳ Huyễn",
		"truyenngan":       "Truyện Ngắn",
		"audiodai":         "Audio Dài",
		"bachngocsach":     "Bạch Ngọc Sách",
		"phongluu":         "Phong Lưu",
		"ngotsung":         "Ngọt Sủng",
		"nucuong":          "Nữ Cường",
		"phevatnghichtap":  "Phế Vật Nghịch Tập",
		"phanphai":         "Phản Phái",
		"laoluc":           "Lão Lục",
	}

	categoryRules = []categoryRule{
		{
			TargetSlugs: []string{"tien-hiep"},
			TargetNames: []string{"Tiên Hiệp"},
			Terms: []weightedTerm{
				{Phrase: "tiên hiệp", Weight: 5.0},
				{Phrase: "tu tiên", Weight: 4.2},
				{Phrase: "tu chân", Weight: 4.0},
				{Phrase: "phi thăng", Weight: 3.5},
				{Phrase: "kim đan", Weight: 2.5},
				{Phrase: "nguyên anh", Weight: 2.5},
				{Phrase: "luyện khí", Weight: 2.5},
				{Phrase: "hóa thần", Weight: 2.5},
				{Phrase: "độ kiếp", Weight: 2.5},
				{Phrase: "trường sinh", Weight: 2.4},
				{Phrase: "tông môn", Weight: 2.2},
				{Phrase: "linh khí", Weight: 2.0},
				{Phrase: "phàm nhân tu tiên", Weight: 4.5},
			},
		},
		{
			TargetSlugs: []string{"kiem-hiep"},
			TargetNames: []string{"Kiếm Hiệp"},
			Terms: []weightedTerm{
				{Phrase: "kiếm hiệp", Weight: 5.0},
				{Phrase: "võ hiệp", Weight: 4.5},
				{Phrase: "giang hồ", Weight: 3.5},
				{Phrase: "võ lâm", Weight: 3.5},
				{Phrase: "kim dung", Weight: 3.8},
				{Phrase: "cổ long", Weight: 3.8},
				{Phrase: "kiếm đạo", Weight: 2.6},
				{Phrase: "tuyệt thế kiếm", Weight: 2.4},
				{Phrase: "thiếu lâm", Weight: 2.2},
				{Phrase: "minh chủ võ lâm", Weight: 3.5},
			},
		},
		{
			TargetSlugs: []string{"huyen-huyen"},
			TargetNames: []string{"Huyền Huyễn"},
			Terms: []weightedTerm{
				{Phrase: "huyền huyễn", Weight: 5.0},
				{Phrase: "đấu khí", Weight: 3.5},
				{Phrase: "đấu la", Weight: 3.2},
				{Phrase: "đấu phá", Weight: 3.2},
				{Phrase: "linh hồn", Weight: 1.8},
				{Phrase: "huyết mạch", Weight: 2.4},
				{Phrase: "võ hồn", Weight: 3.0},
				{Phrase: "huyền ảo", Weight: 2.8},
				{Phrase: "tu luyện", Weight: 2.2},
				{Phrase: "cửu thiên", Weight: 2.2},
				{Phrase: "đại lục", Weight: 1.8},
			},
		},
		{
			TargetSlugs: []string{"xuyen-nhanh"},
			TargetNames: []string{"Xuyên Nhanh"},
			Terms: []weightedTerm{
				{Phrase: "xuyên nhanh", Weight: 5.5},
				{Phrase: "khoái xuyên", Weight: 5.2},
				{Phrase: "nhanh xuyên", Weight: 4.8},
				{Phrase: "công lược nam chính", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"xuyen-khong"},
			TargetNames: []string{"Xuyên Không"},
			Terms: []weightedTerm{
				{Phrase: "xuyên không", Weight: 5.0},
				{Phrase: "xuyên việt", Weight: 4.5},
				{Phrase: "xuyên thư", Weight: 4.2},
				{Phrase: "xuyên thành", Weight: 3.5},
				{Phrase: "phản xuyên", Weight: 4.0},
				{Phrase: "xuyên qua", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"he-thong"},
			TargetNames: []string{"Hệ Thống"},
			Terms: []weightedTerm{
				{Phrase: "hệ thống", Weight: 4.6},
				{Phrase: "điểm danh", Weight: 3.6},
				{Phrase: "ký tên", Weight: 3.4},
				{Phrase: "đánh dấu", Weight: 2.6},
				{Phrase: "trăm lần bạo kích", Weight: 3.8},
				{Phrase: "bạo kích", Weight: 2.6},
				{Phrase: "đa tử đa phúc", Weight: 3.4},
				{Phrase: "giả lập", Weight: 2.5},
				{Phrase: "nhặt thuộc tính", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"trong-sinh"},
			TargetNames: []string{"Trọng Sinh"},
			Terms: []weightedTerm{
				{Phrase: "trọng sinh", Weight: 5.0},
				{Phrase: "tái sinh", Weight: 4.0},
				{Phrase: "trùng sinh", Weight: 4.8},
				{Phrase: "sống lại", Weight: 3.5},
				{Phrase: "kiếp trước", Weight: 2.6},
				{Phrase: "quay về quá khứ", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"do-thi"},
			TargetNames: []string{"Đô Thị"},
			Terms: []weightedTerm{
				{Phrase: "đô thị", Weight: 4.6},
				{Phrase: "thương trường", Weight: 3.2},
				{Phrase: "hào môn", Weight: 3.4},
				{Phrase: "tổng tài", Weight: 3.5},
				{Phrase: "thần hào", Weight: 4.0},
				{Phrase: "tỷ phú", Weight: 3.0},
				{Phrase: "ở rể", Weight: 3.8},
				{Phrase: "chiến thần", Weight: 2.8},
				{Phrase: "long vương", Weight: 2.6},
				{Phrase: "ngôn tình", Weight: 3.2},
				{Phrase: "quan trường", Weight: 3.4},
				{Phrase: "giải trí", Weight: 2.2},
			},
		},
		{
			TargetSlugs: []string{"mat-the"},
			TargetNames: []string{"Mạt Thế"},
			Terms: []weightedTerm{
				{Phrase: "mạt thế", Weight: 5.2},
				{Phrase: "tận thế", Weight: 4.8},
				{Phrase: "thây ma", Weight: 4.2},
				{Phrase: "tang thi", Weight: 4.2},
				{Phrase: "zombie", Weight: 4.0},
				{Phrase: "tị nạn", Weight: 2.8},
				{Phrase: "băng hà", Weight: 2.6},
				{Phrase: "sinh tồn", Weight: 2.4},
			},
		},
		{
			TargetSlugs: []string{"vong-du"},
			TargetNames: []string{"Võng Du"},
			Terms: []weightedTerm{
				{Phrase: "võng du", Weight: 5.2},
				{Phrase: "game online", Weight: 4.5},
				{Phrase: "thực tế ảo", Weight: 4.0},
				{Phrase: "toàn dân chuyển chức", Weight: 4.4},
				{Phrase: "chuyển chức", Weight: 3.5},
				{Phrase: "phó bản", Weight: 3.2},
				{Phrase: "đại thần game", Weight: 3.5},
				{Phrase: "thể thao điện tử", Weight: 3.5},
				{Phrase: "esports", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"di-nang"},
			TargetNames: []string{"Dị Năng"},
			Terms: []weightedTerm{
				{Phrase: "dị năng", Weight: 5.0},
				{Phrase: "siêu năng lực", Weight: 4.5},
				{Phrase: "siêu năng", Weight: 3.8},
				{Phrase: "thức tỉnh", Weight: 2.4},
				{Phrase: "cao võ", Weight: 3.4},
				{Phrase: "linh khí khôi phục", Weight: 3.6},
			},
		},
		{
			TargetSlugs: []string{"vo-dich"},
			TargetNames: []string{"Vô Địch Lưu"},
			Terms: []weightedTerm{
				{Phrase: "vô địch lưu", Weight: 5.2},
				{Phrase: "vô địch", Weight: 3.4},
				{Phrase: "bắt đầu đã vô địch", Weight: 4.5},
				{Phrase: "mãn cấp", Weight: 3.8},
				{Phrase: "cửu phẩm", Weight: 2.2},
				{Phrase: "bất bại", Weight: 2.5},
			},
		},
		{
			TargetSlugs: []string{"sang-van"},
			TargetNames: []string{"Sảng Văn"},
			Terms: []weightedTerm{
				{Phrase: "sảng văn", Weight: 5.0},
				{Phrase: "vả mặt", Weight: 3.6},
				{Phrase: "giả heo ăn hổ", Weight: 3.8},
				{Phrase: "heo ăn thịt hổ", Weight: 3.8},
				{Phrase: "nghịch tập", Weight: 2.6},
				{Phrase: "bá đạo", Weight: 2.2},
			},
		},
		{
			TargetSlugs: []string{"lich-su-quan-su"},
			TargetNames: []string{"Lịch Sử Quân Sự"},
			Terms: []weightedTerm{
				{Phrase: "lịch sử quân sự", Weight: 5.5},
				{Phrase: "lịch sử", Weight: 3.8},
				{Phrase: "quân sự", Weight: 4.2},
				{Phrase: "tam quốc", Weight: 3.8},
				{Phrase: "chiến tranh", Weight: 3.0},
				{Phrase: "hoàng đế", Weight: 2.6},
				{Phrase: "đại đường", Weight: 3.2},
				{Phrase: "đại minh", Weight: 3.2},
				{Phrase: "đại tần", Weight: 3.2},
				{Phrase: "lãnh chúa", Weight: 2.6},
			},
		},
		{
			TargetSlugs: []string{"ma-kinh-di", "linh-di", "kinh-di"},
			TargetNames: []string{"Linh Dị Ma Quái", "Kinh Dị"},
			Terms: []weightedTerm{
				{Phrase: "linh dị ma quái", Weight: 5.5},
				{Phrase: "linh dị", Weight: 4.8},
				{Phrase: "kinh dị", Weight: 4.8},
				{Phrase: "truyện ma", Weight: 5.0},
				{Phrase: "ma quái", Weight: 4.4},
				{Phrase: "nguyễn ngọc ngạn", Weight: 5.2},
				{Phrase: "quy tắc quái đàm", Weight: 4.6},
				{Phrase: "quái đàm", Weight: 4.2},
				{Phrase: "trừ tà", Weight: 3.6},
				{Phrase: "bắt ma", Weight: 3.8},
				{Phrase: "rùng rợn", Weight: 3.5},
				{Phrase: "trinh thám", Weight: 3.2},
				{Phrase: "án mạng", Weight: 2.8},
				{Phrase: "đạo sĩ", Weight: 2.6},
			},
		},
		{
			TargetSlugs: []string{"dong-nhan"},
			TargetNames: []string{"Đồng Nhân"},
			Terms: []weightedTerm{
				{Phrase: "đồng nhân", Weight: 5.2},
				{Phrase: "naruto", Weight: 4.2, RequireBounds: true},
				{Phrase: "one piece", Weight: 4.2},
				{Phrase: "hải tặc", Weight: 3.4},
				{Phrase: "hokage", Weight: 4.0, RequireBounds: true},
				{Phrase: "harry potter", Weight: 4.2},
				{Phrase: "marvel", Weight: 4.0, RequireBounds: true},
				{Phrase: "pokemon", Weight: 4.0, RequireBounds: true},
				{Phrase: "kimetsu", Weight: 3.8, RequireBounds: true},
				{Phrase: "conan", Weight: 3.6, RequireBounds: true},
				{Phrase: "honkai", Weight: 3.6, RequireBounds: true},
				{Phrase: "genshin", Weight: 3.6, RequireBounds: true},
			},
		},
		{
			TargetSlugs: []string{"cung-dau"},
			TargetNames: []string{"Cung Đấu Gia Đấu"},
			Terms: []weightedTerm{
				{Phrase: "cung đấu gia đấu", Weight: 5.5},
				{Phrase: "cung đấu", Weight: 5.0},
				{Phrase: "gia đấu", Weight: 4.8},
				{Phrase: "trạch đấu", Weight: 4.5},
				{Phrase: "hoàng cung", Weight: 3.2},
				{Phrase: "thái hậu", Weight: 3.0},
				{Phrase: "hoàng hậu", Weight: 3.0},
				{Phrase: "đích nữ", Weight: 3.5},
				{Phrase: "vương phi", Weight: 3.4},
				{Phrase: "điền văn", Weight: 3.4},
			},
		},
		{
			TargetSlugs: []string{"khoa-huyen"},
			TargetNames: []string{"Khoa Huyễn"},
			Terms: []weightedTerm{
				{Phrase: "khoa huyễn", Weight: 5.2},
				{Phrase: "khoa học viễn tưởng", Weight: 4.8},
				{Phrase: "viễn tưởng", Weight: 3.8},
				{Phrase: "cơ giáp", Weight: 4.2},
				{Phrase: "tinh tế", Weight: 3.8},
				{Phrase: "vũ trụ", Weight: 2.8},
				{Phrase: "chiến hạm", Weight: 3.4},
				{Phrase: "tinh không", Weight: 3.0},
				{Phrase: "vô hạn lưu", Weight: 4.2},
			},
		},
		{
			TargetSlugs: []string{"di-gioi"},
			TargetNames: []string{"Dị Giới"},
			Terms: []weightedTerm{
				{Phrase: "dị giới", Weight: 5.0},
				{Phrase: "dị thế", Weight: 4.2},
				{Phrase: "thế giới khác", Weight: 3.2},
				{Phrase: "lãnh chúa dị giới", Weight: 4.5},
				{Phrase: "tộc trưởng", Weight: 2.6},
			},
		},
		{
			TargetSlugs: []string{"ky-huyen"},
			TargetNames: []string{"Kỳ Huyễn"},
			Terms: []weightedTerm{
				{Phrase: "kỳ huyễn", Weight: 5.0},
				{Phrase: "ma pháp", Weight: 3.8},
				{Phrase: "pháp sư", Weight: 3.4},
				{Phrase: "tinh linh", Weight: 3.2},
				{Phrase: "cự long", Weight: 3.2},
				{Phrase: "kỵ sĩ", Weight: 3.0},
				{Phrase: "tây huyễn", Weight: 4.4},
				{Phrase: "ma thú", Weight: 2.8},
			},
		},
	}

	tagRules = []tagRule{
		// Core Genre & Hybrid Sub-genres
		{Name: "Tiên Hiệp", Base: 2.0, Terms: []weightedTerm{{Phrase: "tiên hiệp", Weight: 3.0}, {Phrase: "trường sinh", Weight: 1.5}, {Phrase: "phi thăng", Weight: 2.0}}},
		{Name: "Tu Tiên", Base: 2.0, Terms: []weightedTerm{{Phrase: "tu tiên", Weight: 3.2}, {Phrase: "tu chân", Weight: 2.6}, {Phrase: "luyện khí", Weight: 2.0}, {Phrase: "kim đan", Weight: 2.0}, {Phrase: "nguyên anh", Weight: 2.0}, {Phrase: "độ kiếp", Weight: 2.0}}},
		{Name: "Kiếm Hiệp", Base: 2.0, Terms: []weightedTerm{{Phrase: "kiếm hiệp", Weight: 3.0}, {Phrase: "võ hiệp", Weight: 2.8}, {Phrase: "giang hồ", Weight: 2.2}, {Phrase: "võ lâm", Weight: 2.2}}},
		{Name: "Huyền Huyễn", Base: 2.0, Terms: []weightedTerm{{Phrase: "huyền huyễn", Weight: 3.0}, {Phrase: "đấu khí", Weight: 2.2}, {Phrase: "võ hồn", Weight: 2.2}, {Phrase: "huyết mạch", Weight: 1.8}}},
		{Name: "Xuyên Không", Base: 2.0, Terms: []weightedTerm{{Phrase: "xuyên không", Weight: 3.0}, {Phrase: "xuyên việt", Weight: 2.5}}},
		{Name: "Xuyên Nhanh", Base: 2.0, Terms: []weightedTerm{{Phrase: "xuyên nhanh", Weight: 3.2}, {Phrase: "khoái xuyên", Weight: 3.0}}},
		{Name: "Xuyên Qua Dị Giới", Base: 2.2, Terms: []weightedTerm{{Phrase: "xuyên qua dị giới", Weight: 3.5}, {Phrase: "xuyên tới dị giới", Weight: 3.2}, {Phrase: "dị giới", Weight: 1.6}}},
		{Name: "Xuyên Thư", Base: 2.2, Terms: []weightedTerm{{Phrase: "xuyên thư", Weight: 3.4}, {Phrase: "xuyên vào sách", Weight: 3.0}, {Phrase: "xuyên thành", Weight: 2.0}}},
		{Name: "Phản Xuyên", Base: 2.2, Terms: []weightedTerm{{Phrase: "phản xuyên", Weight: 3.4}}},
		{Name: "Trọng Sinh", Base: 2.0, Terms: []weightedTerm{{Phrase: "trọng sinh", Weight: 3.0}, {Phrase: "trùng sinh", Weight: 2.8}, {Phrase: "tái sinh", Weight: 2.2}, {Phrase: "sống lại", Weight: 2.2}}},
		{Name: "Đô Thị", Base: 1.8, Terms: []weightedTerm{{Phrase: "đô thị", Weight: 2.8}, {Phrase: "hiện đại", Weight: 1.6}}},
		{Name: "Đô Thị Tu Tiên", Base: 2.4, Terms: []weightedTerm{{Phrase: "đô thị tu tiên", Weight: 3.8}, {Phrase: "đô thị tu chân", Weight: 3.4}}},
		{Name: "Kinh Dị", Base: 2.0, Terms: []weightedTerm{{Phrase: "kinh dị", Weight: 3.0}, {Phrase: "rùng rợn", Weight: 2.4}, {Phrase: "đáng sợ", Weight: 1.8}}},
		{Name: "Truyện Ma", Base: 2.0, Terms: []weightedTerm{{Phrase: "truyện ma", Weight: 3.4}, {Phrase: "nguyễn ngọc ngạn", Weight: 3.2}, {Phrase: "bắt ma", Weight: 2.2}}},
		{Name: "Linh Dị", Base: 2.0, Terms: []weightedTerm{{Phrase: "linh dị", Weight: 3.2}, {Phrase: "trừ tà", Weight: 2.4}, {Phrase: "âm dương", Weight: 1.8}, {Phrase: "đạo sĩ", Weight: 2.0}}},
		{Name: "Quy Tắc Quái Đàm", Base: 2.4, Terms: []weightedTerm{{Phrase: "quy tắc quái đàm", Weight: 3.8}, {Phrase: "quái đàm", Weight: 2.8}}},
		{Name: "Mạt Thế", Base: 2.0, Terms: []weightedTerm{{Phrase: "mạt thế", Weight: 3.2}, {Phrase: "tận thế", Weight: 2.8}, {Phrase: "thây ma", Weight: 2.6}, {Phrase: "tang thi", Weight: 2.6}, {Phrase: "zombie", Weight: 2.5}}},
		{Name: "Tận Thế Tái Sinh", Base: 2.4, Terms: []weightedTerm{{Phrase: "tận thế tái sinh", Weight: 3.8}, {Phrase: "mạt thế trọng sinh", Weight: 3.6}, {Phrase: "tận thế trọng sinh", Weight: 3.6}}},
		{Name: "Khoa Huyễn", Base: 2.0, Terms: []weightedTerm{{Phrase: "khoa huyễn", Weight: 3.0}, {Phrase: "viễn tưởng", Weight: 2.2}, {Phrase: "cơ giáp", Weight: 2.4}, {Phrase: "tinh tế", Weight: 2.4}}},
		{Name: "Võng Du", Base: 2.0, Terms: []weightedTerm{{Phrase: "võng du", Weight: 3.2}, {Phrase: "game online", Weight: 2.8}, {Phrase: "thực tế ảo", Weight: 2.5}, {Phrase: "phó bản", Weight: 2.0}}},
		{Name: "Dị Năng", Base: 2.0, Terms: []weightedTerm{{Phrase: "dị năng", Weight: 3.0}, {Phrase: "siêu năng lực", Weight: 2.8}, {Phrase: "siêu năng", Weight: 2.4}}},
		{Name: "Lịch Sử Quân Sự", Base: 2.0, Terms: []weightedTerm{{Phrase: "lịch sử quân sự", Weight: 3.4}, {Phrase: "lịch sử", Weight: 2.2}, {Phrase: "quân sự", Weight: 2.6}, {Phrase: "tam quốc", Weight: 2.4}}},
		{Name: "Đồng Nhân", Base: 2.2, Terms: []weightedTerm{{Phrase: "đồng nhân", Weight: 3.4}, {Phrase: "naruto", Weight: 2.6, RequireBounds: true}, {Phrase: "one piece", Weight: 2.6}, {Phrase: "marvel", Weight: 2.6, RequireBounds: true}}},
		{Name: "Cung Đấu", Base: 2.0, Terms: []weightedTerm{{Phrase: "cung đấu", Weight: 3.2}, {Phrase: "hoàng cung", Weight: 2.2}, {Phrase: "vương phi", Weight: 2.2}}},
		{Name: "Gia Đấu", Base: 2.0, Terms: []weightedTerm{{Phrase: "gia đấu", Weight: 3.2}, {Phrase: "trạch đấu", Weight: 3.0}, {Phrase: "đích nữ", Weight: 2.4}}},
		{Name: "Trinh Thám", Base: 2.0, Terms: []weightedTerm{{Phrase: "trinh thám", Weight: 3.2}, {Phrase: "phá án", Weight: 2.8}, {Phrase: "thám tử", Weight: 2.6}, {Phrase: "vụ án", Weight: 2.2}}},
		{Name: "Ngôn Tình", Base: 2.0, Terms: []weightedTerm{{Phrase: "ngôn tình", Weight: 3.2}, {Phrase: "tình cảm", Weight: 2.0}, {Phrase: "lãng mạn", Weight: 2.0}}},

		// Goldfingers & Systems
		{Name: "Hệ Thống", Base: 2.0, Terms: []weightedTerm{{Phrase: "hệ thống", Weight: 3.0}, {Phrase: "ký chủ", Weight: 2.2}}},
		{Name: "Điểm Danh", Base: 2.2, Terms: []weightedTerm{{Phrase: "điểm danh", Weight: 3.2}, {Phrase: "ký tên", Weight: 2.8}, {Phrase: "đánh dấu", Weight: 2.0}}},
		{Name: "Không Gian Tùy Thân", Base: 2.3, Terms: []weightedTerm{{Phrase: "không gian tùy thân", Weight: 3.6}, {Phrase: "tùy thân không gian", Weight: 3.6}, {Phrase: "linh tuyền", Weight: 2.2}, {Phrase: "nhẫn trữ vật", Weight: 2.0}}},
		{Name: "Tiến Hóa Vô Hạn", Base: 2.3, Terms: []weightedTerm{{Phrase: "tiến hóa vô hạn", Weight: 3.6}, {Phrase: "tiến hóa", Weight: 2.2}, {Phrase: "thôn phệ tiến hóa", Weight: 3.2}}},
		{Name: "Trăm Lần Bạo Kích", Base: 2.4, Terms: []weightedTerm{{Phrase: "trăm lần bạo kích", Weight: 3.8}, {Phrase: "vạn lần bạo kích", Weight: 3.6}, {Phrase: "bạo kích", Weight: 2.5}, {Phrase: "gấp bội", Weight: 2.0}}},
		{Name: "Toàn Dân Chuyển Chức", Base: 2.4, Terms: []weightedTerm{{Phrase: "toàn dân chuyển chức", Weight: 3.8}, {Phrase: "chuyển chức", Weight: 2.5}}},
		{Name: "Lãnh Chúa Chiến Tranh", Base: 2.4, Terms: []weightedTerm{{Phrase: "lãnh chúa chiến tranh", Weight: 3.8}, {Phrase: "lãnh chúa", Weight: 2.6}, {Phrase: "xây dựng lãnh địa", Weight: 2.8}}},
		{Name: "Nuôi Thú Cưng", Base: 2.2, Terms: []weightedTerm{{Phrase: "nuôi thú cưng", Weight: 3.4}, {Phrase: "ngự thú", Weight: 3.2}, {Phrase: "linh thú", Weight: 2.4}, {Phrase: "sủng vật", Weight: 2.4}}},
		{Name: "Đa Tử Đa Phúc", Base: 2.4, Terms: []weightedTerm{{Phrase: "đa tử đa phúc", Weight: 3.8}, {Phrase: "lập gia tộc", Weight: 2.4}}},
		{Name: "Linh Khí Khôi Phục", Base: 2.4, Terms: []weightedTerm{{Phrase: "linh khí khôi phục", Weight: 3.8}, {Phrase: "khôi phục linh khí", Weight: 3.6}}},
		{Name: "Toàn Cầu Cao Võ", Base: 2.4, Terms: []weightedTerm{{Phrase: "toàn cầu cao võ", Weight: 3.8}, {Phrase: "cao võ", Weight: 2.6}}},
		{Name: "Hồng Hoang", Base: 2.2, Terms: []weightedTerm{{Phrase: "hồng hoang", Weight: 3.4}, {Phrase: "phong thần", Weight: 2.4}, {Phrase: "tây du", Weight: 2.4}}},
		{Name: "Nhặt Thuộc Tính", Base: 2.4, Terms: []weightedTerm{{Phrase: "nhặt thuộc tính", Weight: 3.8}, {Phrase: "thuộc tính", Weight: 1.8}}},
		{Name: "Giả Lập Nhân Sinh", Base: 2.4, Terms: []weightedTerm{{Phrase: "giả lập nhân sinh", Weight: 3.8}, {Phrase: "mô phỏng", Weight: 2.4}}},

		// Protagonist Archetypes & Plot Styles
		{Name: "Vô Địch Lưu", Base: 2.0, Terms: []weightedTerm{{Phrase: "vô địch lưu", Weight: 3.4}, {Phrase: "vô địch", Weight: 2.4}, {Phrase: "mãn cấp", Weight: 2.6}, {Phrase: "bất bại", Weight: 2.0}}},
		{Name: "Sảng Văn", Base: 2.0, Terms: []weightedTerm{{Phrase: "sảng văn", Weight: 3.2}, {Phrase: "cực sảng", Weight: 2.6}}},
		{Name: "Cẩu Đạo", Base: 2.2, Terms: []weightedTerm{{Phrase: "cẩu đạo", Weight: 3.4}, {Phrase: "cẩu đến vô địch", Weight: 3.4}, {Phrase: "ổn trọng", Weight: 2.6}, {Phrase: "ẩn nhẫn", Weight: 2.4}, {Phrase: "sợ chết", Weight: 2.2}}},
		{Name: "Phàm Nhân Lưu", Base: 2.2, Terms: []weightedTerm{{Phrase: "phàm nhân lưu", Weight: 3.4}, {Phrase: "phàm nhân", Weight: 2.2}, {Phrase: "tư chất bình thường", Weight: 2.4}}},
		{Name: "Giả Heo Ăn Hổ", Base: 2.3, Terms: []weightedTerm{{Phrase: "giả heo ăn hổ", Weight: 3.6}, {Phrase: "heo ăn thịt hổ", Weight: 3.6}, {Phrase: "giả vờ yếu", Weight: 2.6}, {Phrase: "ẩn giấu thực lực", Weight: 2.6}}},
		{Name: "Sát Phạt Quyết Đoán", Base: 2.2, Terms: []weightedTerm{{Phrase: "sát phạt quyết đoán", Weight: 3.6}, {Phrase: "sát phạt", Weight: 2.8}, {Phrase: "tàn nhẫn", Weight: 2.0}, {Phrase: "quyết đoán", Weight: 2.2}}},
		{Name: "Thông Minh", Base: 1.9, Terms: []weightedTerm{{Phrase: "thông minh", Weight: 2.8}, {Phrase: "trí tuệ", Weight: 2.2}, {Phrase: "mưu lược", Weight: 2.4}, {Phrase: "cơ trí", Weight: 2.2}, {Phrase: "não to", Weight: 2.2}}},
		{Name: "Hắc Ám", Base: 2.1, Terms: []weightedTerm{{Phrase: "hắc ám", Weight: 3.2}, {Phrase: "phản diện", Weight: 2.2}, {Phrase: "ác ma", Weight: 2.0}}},
		{Name: "Vả Mặt", Base: 2.1, Terms: []weightedTerm{{Phrase: "vả mặt", Weight: 3.2}, {Phrase: "đánh mặt", Weight: 3.0}, {Phrase: "tát mặt", Weight: 2.8}}},
		{Name: "Hài Bựa", Base: 2.0, Terms: []weightedTerm{{Phrase: "hài bựa", Weight: 3.4}, {Phrase: "lầy lội", Weight: 2.6}, {Phrase: "cà khịa", Weight: 2.4}}},
		{Name: "Hài Hước", Base: 1.9, Terms: []weightedTerm{{Phrase: "hài hước", Weight: 3.0}, {Phrase: "vui nhộn", Weight: 2.4}, {Phrase: "tấu hài", Weight: 2.6}}},
		{Name: "Thần Hào", Base: 2.1, Terms: []weightedTerm{{Phrase: "thần hào", Weight: 3.4}, {Phrase: "tỷ phú", Weight: 2.4}, {Phrase: "siêu giàu", Weight: 2.4}, {Phrase: "tiêu tiền", Weight: 2.2}}},
		{Name: "Tổng Tài", Base: 2.0, Terms: []weightedTerm{{Phrase: "tổng tài", Weight: 3.2}, {Phrase: "chủ tịch", Weight: 2.2}, {Phrase: "bá tổng", Weight: 2.8}}},
		{Name: "Ở Rể", Base: 2.1, Terms: []weightedTerm{{Phrase: "ở rể", Weight: 3.4}, {Phrase: "con rể", Weight: 2.6}}},
		{Name: "Phế Vật Nghịch Tập", Base: 2.2, Terms: []weightedTerm{{Phrase: "phế vật nghịch tập", Weight: 3.6}, {Phrase: "nghịch tập", Weight: 2.6}, {Phrase: "phế vật", Weight: 2.4}}},
		{Name: "Phản Phái", Base: 2.2, Terms: []weightedTerm{{Phrase: "phản phái", Weight: 3.4}, {Phrase: "đại phản phái", Weight: 3.6}}},
		{Name: "Nữ Cường", Base: 2.1, Terms: []weightedTerm{{Phrase: "nữ cường", Weight: 3.2}, {Phrase: "nữ chính mạnh mẽ", Weight: 2.6}}},
		{Name: "Lão Lục", Base: 2.1, Terms: []weightedTerm{{Phrase: "lão lục", Weight: 3.2}}},

		// Romance / Relationship Structure
		{Name: "Hậu Cung", Base: 2.1, Terms: []weightedTerm{{Phrase: "hậu cung", Weight: 3.4}, {Phrase: "nhiều vợ", Weight: 2.6}, {Phrase: "đa thê", Weight: 2.6}, {Phrase: "harem", Weight: 2.8, RequireBounds: true}}},
		{Name: "Đơn Nữ Chính", Base: 2.2, Terms: []weightedTerm{{Phrase: "đơn nữ chính", Weight: 3.5}, {Phrase: "một vợ", Weight: 2.2}, {Phrase: "chung tình", Weight: 2.0}}},
		{Name: "Không Nữ Chính", Base: 2.2, Terms: []weightedTerm{{Phrase: "không nữ chính", Weight: 3.5}, {Phrase: "vô cp", Weight: 3.2}, {Phrase: "không cẩu lương", Weight: 2.8}}},
		{Name: "Ngọt Sủng", Base: 2.1, Terms: []weightedTerm{{Phrase: "ngọt sủng", Weight: 3.2}, {Phrase: "sủng văn", Weight: 2.8}, {Phrase: "cưng chiều", Weight: 2.2}}},
		{Name: "Ngược Tâm", Base: 2.0, Terms: []weightedTerm{{Phrase: "ngược tâm", Weight: 3.2}, {Phrase: "ngược luyến", Weight: 3.0}}},

		// Audio Format / Audiobook Ecosystem
		{Name: "Sách Nói", Base: 1.8, Terms: []weightedTerm{{Phrase: "sách nói", Weight: 3.0}, {Phrase: "kỹ năng sống", Weight: 2.2}, {Phrase: "tâm lý học", Weight: 2.2}, {Phrase: "phát triển bản thân", Weight: 2.2}}},
		{Name: "Audiobook", Base: 1.7, Terms: []weightedTerm{{Phrase: "audiobook", Weight: 2.8}}},
		{Name: "Bạch Ngọc Sách", Base: 2.0, Terms: []weightedTerm{{Phrase: "bạch ngọc sách", Weight: 3.2}}},
		{Name: "Full Trọn Bộ", Base: 1.9, Terms: []weightedTerm{{Phrase: "trọn bộ", Weight: 2.6}, {Phrase: "full bộ", Weight: 2.8}, {Phrase: "hoàn thành", Weight: 2.2}}},
		{Name: "Tiến Độ Nhanh", Base: 1.8, Terms: []weightedTerm{{Phrase: "tiến độ nhanh", Weight: 2.8}, {Phrase: "nhịp nhanh", Weight: 2.4}}},
		{Name: "Truyện Ngắn", Base: 1.9, Terms: []weightedTerm{{Phrase: "truyện ngắn", Weight: 3.0}, {Phrase: "đoản văn", Weight: 2.8}}},
	}

	// Category fallback companion tags used ONLY to ensure MinAutoTags (3) coverage when metadata is sparse.
	categoryDefaultCompanions = map[string][]string{
		"tien-hiep":        {"Tiên Hiệp", "Tu Tiên", "Sảng Văn", "Audio Dài"},
		"kiem-hiep":        {"Kiếm Hiệp", "Giang Hồ", "Sát Phạt Quyết Đoán", "Full Trọn Bộ"},
		"huyen-huyen":      {"Huyền Huyễn", "Vô Địch Lưu", "Dị Giới", "Sảng Văn"},
		"xuyen-khong":      {"Xuyên Không", "Thông Minh", "Xuyên Qua Dị Giới", "Sảng Văn"},
		"xuyen-nhanh":      {"Xuyên Nhanh", "Xuyên Không", "Thông Minh", "Sảng Văn"},
		"he-thong":         {"Hệ Thống", "Sảng Văn", "Thông Minh", "Vô Địch Lưu"},
		"trong-sinh":       {"Trọng Sinh", "Thông Minh", "Vả Mặt", "Sảng Văn"},
		"vong-du":          {"Võng Du", "Sảng Văn", "Thông Minh", "Tiến Độ Nhanh"},
		"mat-the":          {"Mạt Thế", "Tận Thế Tái Sinh", "Dị Năng", "Sát Phạt Quyết Đoán"},
		"di-nang":          {"Dị Năng", "Sảng Văn", "Linh Khí Khôi Phục", "Đô Thị"},
		"vo-dich":          {"Vô Địch Lưu", "Sảng Văn", "Vả Mặt", "Full Trọn Bộ"},
		"sang-van":         {"Sảng Văn", "Vả Mặt", "Thông Minh", "Tiến Độ Nhanh"},
		"lich-su-quan-su":  {"Lịch Sử Quân Sự", "Thông Minh", "Sát Phạt Quyết Đoán", "Full Trọn Bộ"},
		"ma-kinh-di":       {"Linh Dị", "Truyện Ma", "Kinh Dị", "Quy Tắc Quái Đàm"},
		"dong-nhan":        {"Đồng Nhân", "Xuyên Không", "Sảng Văn", "Thông Minh"},
		"cung-dau":         {"Cung Đấu", "Gia Đấu", "Thông Minh", "Ngôn Tình"},
		"khoa-huyen":       {"Khoa Huyễn", "Thông Minh", "Tiến Hóa Vô Hạn", "Sảng Văn"},
		"do-thi":           {"Đô Thị", "Sảng Văn", "Vả Mặt", "Thần Hào"},
		"di-gioi":          {"Dị Giới", "Xuyên Qua Dị Giới", "Huyền Huyễn", "Sảng Văn"},
		"ky-huyen":         {"Kỳ Huyễn", "Dị Giới", "Huyền Huyễn", "Thông Minh"},
	}
)

type preparedField struct {
	raw     string
	lower   string
	ascii   string
	weight  float64
}

// ClassifyStoryMetadata analyzes story signals and returns the best matching DB category plus 3..12 relevant tags.
func ClassifyStoryMetadata(
	input ClassifyInput,
	dbCategories []domain.Category,
	dbTags []domain.Tag,
) ClassificationResult {
	desc := strings.TrimSpace(input.Description)
	descRunes := []rune(desc)
	descHead := desc
	descTail := ""
	if len(descRunes) > 500 {
		descHead = string(descRunes[:500])
		descTail = string(descRunes[500:])
	}

	keywordsJoined := strings.Join(input.Keywords, " , ")
	fields := []preparedField{
		makePreparedField(input.Title, 3.0),
		makePreparedField(keywordsJoined, 2.2),
		makePreparedField(descHead, 1.4),
		makePreparedField(descTail, 0.9),
		makePreparedField(input.Author, 0.8),
	}

	// 1. Score Categories dynamically against DB categories
	selectedCat, catConf, catReasons := scoreCategories(fields, dbCategories)

	// 2. Collect candidate tags (DB tags index by slug)
	dbTagBySlug := make(map[string]domain.Tag, len(dbTags)*2)
	for _, t := range dbTags {
		slug := strings.TrimSpace(t.Slug)
		if slug == "" {
			slug = FormatSlug(t.Name)
		}
		if slug != "" {
			dbTagBySlug[strings.ToLower(slug)] = t
		}
		if nameSlug := FormatSlug(t.Name); nameSlug != "" {
			if _, exists := dbTagBySlug[nameSlug]; !exists {
				dbTagBySlug[nameSlug] = t
			}
		}
	}

	tagScores := make(map[string]float64)
	tagDisplay := make(map[string]string)

	addTagCandidate := func(rawName string, score float64) {
		clean := strings.TrimSpace(strings.TrimPrefix(rawName, "#"))
		clean = strings.Join(strings.Fields(clean), " ")
		if clean == "" {
			return
		}
		slug := FormatSlug(clean)
		if slug == "" || len([]rune(slug)) < 2 || len([]rune(clean)) > 36 {
			return
		}
		if spamTagSlugs[slug] {
			return
		}
		if existing, ok := dbTagBySlug[slug]; ok && strings.TrimSpace(existing.Name) != "" {
			clean = existing.Name
		}
		if prev, ok := tagDisplay[slug]; !ok || len(prev) == 0 {
			tagDisplay[slug] = clean
		}
		if score > tagScores[slug] {
			tagScores[slug] = score
		} else {
			tagScores[slug] += score * 0.2
		}
	}

	// 2a. Direct matches against curated DB tags that might not be in tagRules (e.g., Admin-added custom tags)
	for _, t := range dbTags {
		slug := strings.ToLower(strings.TrimSpace(t.Slug))
		if slug == "" {
			slug = FormatSlug(t.Name)
		}
		if slug == "" || spamTagSlugs[slug] {
			continue
		}
		sc := scorePhraseAcrossFields(fields, weightedTerm{Phrase: t.Name, Weight: 2.2, RequireBounds: len([]rune(t.Name)) <= 4})
		if sc > 0 {
			addTagCandidate(t.Name, sc+1.5)
		}
	}

	// 2b. Curated trope rules
	for _, rule := range tagRules {
		var score float64
		for _, term := range rule.Terms {
			score += scorePhraseAcrossFields(fields, term)
		}
		if score > 0 {
			addTagCandidate(rule.Name, score+rule.Base)
		}
	}

	// 2c. Explicit hashtags in title + description + YouTube video keywords
	for _, match := range hashtagExtractRegex.FindAllStringSubmatch(input.Title+" "+descHead+" "+descTail, -1) {
		if len(match) >= 2 {
			processRawKeywordOrHashtag(match[1], 3.2, addTagCandidate)
		}
	}
	for _, kw := range input.Keywords {
		processRawKeywordOrHashtag(kw, 2.8, addTagCandidate)
	}

	// 2d. Structural & duration signals
	combinedText := input.Title + " " + descHead
	if episodeFullRegex.MatchString(combinedText) {
		addTagCandidate("Full Trọn Bộ", 4.5)
	}
	if m := chapterCountRegex.FindStringSubmatch(combinedText); len(m) >= 2 {
		if count, err := strconv.Atoi(m[1]); err == nil && count >= 1000 {
			addTagCandidate("Trên 1000 Chương", 4.4)
		}
	}
	if input.DurationSeconds >= 15*3600 {
		addTagCandidate("Siêu Phẩm Cày Đêm", 4.2)
		addTagCandidate("Audio Dài", 3.8)
	} else if input.DurationSeconds >= 6*3600 {
		addTagCandidate("Audio Dài", 3.6)
	} else if input.DurationSeconds > 0 && input.DurationSeconds <= 5400 {
		addTagCandidate("Truyện Ngắn", 3.4)
	}

	// 2e. Include existing user tags if provided in ClassifyInput
	for _, t := range input.ExistingTags {
		addTagCandidate(t, 5.0)
	}

	// 2f. Ensure selected Category's core tag is included when helpful
	if selectedCat.Name != "" {
		addTagCandidate(selectedCat.Name, 2.8)
	}

	// 3. Enforce MinAutoTags (3) with smart contextual companions if fewer than 3 matched
	if len(tagScores) < MinAutoTags {
		if companions, ok := categoryDefaultCompanions[strings.ToLower(selectedCat.Slug)]; ok {
			for i, comp := range companions {
				if len(tagScores) >= MinAutoTags {
					break
				}
				addTagCandidate(comp, 1.5-float64(i)*0.1)
			}
		}
		for _, fallbackTag := range []string{"Sảng Văn", "Full Trọn Bộ", "Audio Dài", "Siêu Phẩm Cày Đêm"} {
			if len(tagScores) >= MinAutoTags {
				break
			}
			addTagCandidate(fallbackTag, 0.8)
		}
	}

	// 4. Sort candidates descending by score, breaking ties deterministically
	type scoredSlug struct {
		slug  string
		name  string
		score float64
	}
	ranked := make([]scoredSlug, 0, len(tagScores))
	for slug, score := range tagScores {
		ranked = append(ranked, scoredSlug{
			slug:  slug,
			name:  tagDisplay[slug],
			score: score,
		})
	}
	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].score != ranked[j].score {
			return ranked[i].score > ranked[j].score
		}
		return ranked[i].name < ranked[j].name
	})

	if len(ranked) > MaxAutoTags {
		ranked = ranked[:MaxAutoTags]
	}

	suggestedTags := make([]SuggestedTag, 0, len(ranked))
	for _, r := range ranked {
		existing, existsInDB := dbTagBySlug[r.slug]
		st := SuggestedTag{
			Name:  r.name,
			Slug:  r.slug,
			IsNew: !existsInDB,
			Score: r.score,
		}
		if existsInDB {
			st.ID = existing.ID
			if strings.TrimSpace(existing.Name) != "" {
				st.Name = existing.Name
			}
		}
		suggestedTags = append(suggestedTags, st)
	}

	return ClassificationResult{
		CategoryID:         selectedCat.ID,
		CategoryName:       selectedCat.Name,
		CategorySlug:       selectedCat.Slug,
		CategoryConfidence: catConf,
		Reasons:            catReasons,
		Tags:               suggestedTags,
	}
}

func makePreparedField(raw string, weight float64) preparedField {
	lower := strings.ToLower(strings.TrimSpace(raw))
	return preparedField{
		raw:    raw,
		lower:  lower,
		ascii:  RemoveVietnameseAccents(lower),
		weight: weight,
	}
}

func scoreCategories(fields []preparedField, dbCategories []domain.Category) (domain.Category, float64, []string) {
	if len(dbCategories) == 0 {
		return domain.Category{}, 0, nil
	}

	catScores := make(map[uint]float64, len(dbCategories))
	catReasons := make(map[uint][]string)

	// Match directly by DB category name / slug (supports custom Admin-created categories)
	for _, cat := range dbCategories {
		catNameLower := strings.ToLower(strings.TrimSpace(cat.Name))
		if catNameLower != "" {
			if sc := scorePhraseAcrossFields(fields, weightedTerm{
				Phrase:        catNameLower,
				Weight:        4.0,
				RequireBounds: len([]rune(catNameLower)) <= 5,
			}); sc > 0 {
				catScores[cat.ID] += sc
				catReasons[cat.ID] = append(catReasons[cat.ID], "Khớp tên thể loại \""+cat.Name+"\"")
			}
		}
		slugWords := strings.ReplaceAll(strings.TrimSpace(cat.Slug), "-", " ")
		if slugWords != "" && slugWords != catNameLower {
			if sc := scorePhraseAcrossFields(fields, weightedTerm{
				Phrase:        slugWords,
				Weight:        3.2,
				RequireBounds: len([]rune(slugWords)) <= 5,
			}); sc > 0 {
				catScores[cat.ID] += sc
			}
		}
	}

	// Score rule-based genres mapped to matching DB categories
	for _, rule := range categoryRules {
		targetCat, found := findCategoryByRule(dbCategories, rule)
		if !found {
			continue
		}
		var ruleScore float64
		var matchedTerms []string
		for _, term := range rule.Terms {
			sc := scorePhraseAcrossFields(fields, term)
			if sc > 0 {
				ruleScore += sc
				if len(matchedTerms) < 3 {
					matchedTerms = append(matchedTerms, term.Phrase)
				}
			}
		}
		if ruleScore > 0 {
			catScores[targetCat.ID] += ruleScore
			if len(matchedTerms) > 0 {
				catReasons[targetCat.ID] = append(catReasons[targetCat.ID], strings.Join(matchedTerms, ", "))
			}
		}
	}

	best := dbCategories[0]
	bestScore := -1.0
	for _, cat := range dbCategories {
		sc := catScores[cat.ID]
		if sc > bestScore {
			bestScore = sc
			best = cat
		}
	}

	if bestScore <= 0 {
		// Sensible fallback: prefer "Huyền Huyễn" or "Sảng Văn" or first category if zero keywords matched
		for _, preferred := range []string{"huyen-huyen", "sang-van", "tien-hiep"} {
			for _, cat := range dbCategories {
				if strings.EqualFold(cat.Slug, preferred) {
					return cat, 0.2, []string{"Mặc định theo thư viện (không tìm thấy từ khóa thể loại rõ ràng)"}
				}
			}
		}
		return dbCategories[0], 0.2, []string{"Mặc định theo thể loại đầu tiên"}
	}

	conf := bestScore / 20.0
	if conf > 1.0 {
		conf = 1.0
	}
	return best, conf, catReasons[best.ID]
}

func findCategoryByRule(dbCategories []domain.Category, rule categoryRule) (domain.Category, bool) {
	for _, slug := range rule.TargetSlugs {
		for _, c := range dbCategories {
			if strings.EqualFold(c.Slug, slug) || strings.Contains(strings.ToLower(c.Slug), slug) {
				return c, true
			}
		}
	}
	for _, name := range rule.TargetNames {
		nameAscii := RemoveVietnameseAccents(name)
		for _, c := range dbCategories {
			cAscii := RemoveVietnameseAccents(c.Name)
			if strings.EqualFold(c.Name, name) || strings.Contains(cAscii, nameAscii) {
				return c, true
			}
		}
	}
	return domain.Category{}, false
}

func scorePhraseAcrossFields(fields []preparedField, term weightedTerm) float64 {
	phraseLower := strings.ToLower(strings.TrimSpace(term.Phrase))
	if phraseLower == "" {
		return 0
	}
	phraseAscii := RemoveVietnameseAccents(phraseLower)
	needBounds := term.RequireBounds || len([]rune(phraseAscii)) <= 4

	var total float64
	for _, f := range fields {
		if f.lower == "" {
			continue
		}
		if containsPhrase(f.lower, phraseLower, needBounds) {
			total += term.Weight * f.weight
			continue
		}
		if !term.ExactAccent && phraseAscii != "" && containsPhrase(f.ascii, phraseAscii, needBounds) {
			total += term.Weight * f.weight * 0.85
		}
	}
	return total
}

func containsPhrase(haystack, needle string, requireBounds bool) bool {
	if haystack == "" || needle == "" {
		return false
	}
	idx := 0
	for {
		pos := strings.Index(haystack[idx:], needle)
		if pos == -1 {
			return false
		}
		absStart := idx + pos
		absEnd := absStart + len(needle)
		if !requireBounds || hasWordBoundary(haystack, absStart, absEnd) {
			return true
		}
		idx = absStart + len(needle)
		if idx >= len(haystack) {
			return false
		}
	}
}

func hasWordBoundary(s string, startByte, endByte int) bool {
	if startByte > 0 {
		prev := lastRuneBefore(s[:startByte])
		if unicode.IsLetter(prev) || unicode.IsDigit(prev) {
			return false
		}
	}
	if endByte < len(s) {
		next := firstRuneAt(s[endByte:])
		if unicode.IsLetter(next) || unicode.IsDigit(next) {
			return false
		}
	}
	return true
}

func lastRuneBefore(s string) rune {
	var last rune
	for _, r := range s {
		last = r
	}
	return last
}

func firstRuneAt(s string) rune {
	for _, r := range s {
		return r
	}
	return 0
}

func processRawKeywordOrHashtag(raw string, baseScore float64, add func(string, float64)) {
	cleaned := strings.TrimSpace(strings.TrimPrefix(raw, "#"))
	if cleaned == "" {
		return
	}
	collapsed := strings.ToLower(strings.NewReplacer("-", "", "_", "", " ", "").Replace(RemoveVietnameseAccents(cleaned)))
	if canonical, ok := hashtagCanonicalMap[collapsed]; ok {
		add(canonical, baseScore+0.8)
		return
	}

	// Only auto-create clean tags (1-4 words, 3-28 chars, not overly long spam/channel titles)
	words := strings.Fields(strings.NewReplacer("-", " ", "_", " ").Replace(cleaned))
	if len(words) == 0 || len(words) > 4 {
		return
	}
	formatted := formatDisplayTagName(words)
	runeCount := len([]rune(formatted))
	if runeCount < 3 || runeCount > 28 {
		return
	}
	slug := FormatSlug(formatted)
	if slug == "" || spamTagSlugs[slug] {
		return
	}
	// Skip purely numeric tokens (e.g. #2024, #100)
	allDigits := true
	for _, r := range slug {
		if r != '-' && !unicode.IsDigit(r) {
			allDigits = false
			break
		}
	}
	if allDigits {
		return
	}
	add(formatted, baseScore)
}

func formatDisplayTagName(words []string) string {
	out := make([]string, 0, len(words))
	for _, w := range words {
		runes := []rune(strings.TrimSpace(w))
		if len(runes) == 0 {
			continue
		}
		out = append(out, string(unicode.ToUpper(runes[0]))+strings.ToLower(string(runes[1:])))
	}
	return strings.Join(out, " ")
}
