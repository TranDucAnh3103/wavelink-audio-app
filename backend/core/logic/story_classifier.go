package logic

import (
	"regexp"
	"sort"
	"strings"
	"unicode"

	"audio-app-backend/core/domain"
)

const (
	MinAutoTags    = 3
	TargetAutoTags = 6
	MaxAutoTags    = 8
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

// ClassificationResult holds the auto-selected category and 3..8 focused tags.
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
	CheckNegation bool
}

type tagRule struct {
	Name          string
	Base          float64
	CheckNegation bool
	Terms         []weightedTerm
}

type parsedDescription struct {
	explicitGenres   string
	cleanedHead      string
	cleanedTail      string
	rawHashtags      []string
	extractedAuthors []string
}

var (
	hashtagExtractRegex = regexp.MustCompile(`#([\p{L}\p{N}_-]{2,40})`)
	urlStripRegex       = regexp.MustCompile(`(?i)(?:https?://\S+|www\.\S+)`)
	emailStripRegex     = regexp.MustCompile(`(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}`)
	handleStripRegex    = regexp.MustCompile(`(?:^|\s)@[\p{L}\p{N}_.\-]{2,}`)
	chapterIndexLineRe  = regexp.MustCompile(`^\s*\d{1,2}:\d{2}(?::\d{2})?\s+\S+`)
	timestampRegex      = regexp.MustCompile(`\b\d{1,2}:\d{2}(?::\d{2})?\b`)

	// RE2-safe title wrapper / episode / promo noise patterns
	bracketEpisodeRegex    = regexp.MustCompile(`(?i)[\[(【《「『〖]\s*(?:full(?:\s*trọn\s*bộ|\s*bộ)?|bản\s*full|ban\s*full|trọn\s*bộ|tron\s*bo|hoàn\s*thành|hoan\s*thanh|audio(?:\s*truyện)?|truyện\s*audio|review(?:\s*truyện(?:\s*hay)?)?|tóm\s*tắt(?:\s*truyện)?|không\s*quảng\s*cáo|khong\s*quang\s*cao|no\s*ads|hay\s*nhất|hay\s*nhat|mới\s*nhất|moi\s*nhat|cực\s*hay|cuc\s*hay|siêu\s*hay|sieu\s*hay|p\.?\s*\d+|q\.?\s*\d+|s\.?\s*\d+|tập\s*(?:\d+(?:\s*[-–đến]+\s*\d+)?|cuối)|chương\s*\d+(?:\s*[-–đến]+\s*\d+)?|phần\s*(?:\d+|cuối)|ep\s*\d+|hd|4k|vietsub|thuyết\s*minh|official|202\d)\s*[\])】》」』〗]`)
	trailingChannelRe      = regexp.MustCompile(`(?i)\s*[-|–—/]\s*[^-|–—/]{2,45}?\b(?:review|audio|truyen|truyện|channel|official|tv|media|studio|radio|podcast|mê\s*truyện|me\s*truyen|góc\s*truyện|goc\s*truyen|truyện\s*đêm|truyen\s*dem|cú\s*đêm|cu\s*dem|đêm\s*khuya|dem\s*khuya)\b[^-|–—/]*$`)
	leadingChannelRe       = regexp.MustCompile(`(?i)^[^-|–—/:]{2,45}?\b(?:review|audio|channel|official|studio|radio|podcast)\b\s*[-|–—/:]\s*`)
	episodeNoiseRe         = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])(?:tập|tap|chương|chuong|hồi|hoi|phần|phan|ep|episode|chapter|chap)\s*(?:\d+(?:\s*[-–đếnto]+\s*\d+)?|cuối|cuoi)(?:$|[^\p{L}\p{N}])`)
	shortPartNoiseRe       = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])(?:p|q|s)\.?\s*\d{1,3}(?:\s*/\s*\d{1,3})?(?:$|[^\p{L}\p{N}])`)
	titleWrapperRe         = regexp.MustCompile(`(?i)(?:^|[^\p{L}\p{N}])(?:full\s*trọn\s*bộ|full\s*tron\s*bo|full\s*bộ|full\s*bo|bản\s*full|ban\s*full|trọn\s*bộ|tron\s*bo|hoàn\s*thành|hoan\s*thanh|hoàn\s*kết|hoan\s*ket|full|không\s*quảng\s*cáo|khong\s*quang\s*cao|no\s*ads|hay\s*nhất|hay\s*nhat|mới\s*nhất|moi\s*nhat|cực\s*hay|cuc\s*hay|siêu\s*hay|sieu\s*hay|review\s*truyện\s*hay|review\s*truyen\s*hay|review\s*truyện|review\s*truyen|review\s*phim|review|tóm\s*tắt\s*truyện|tom\s*tat\s*truyen|tóm\s*tắt|tom\s*tat|tổng\s*hợp\s*truyện|tong\s*hop\s*truyen|tổng\s*hợp|tong\s*hop|truyện\s*audio|truyen\s*audio|audio\s*truyện|audio\s*truyen|nghe\s*truyện|nghe\s*truyen|đọc\s*truyện|doc\s*truyen|kể\s*chuyện|ke\s*chuyen|truyện\s*hay|truyen\s*hay|truyện\s*chữ|truyen\s*chu|truyện\s*tranh|truyen\s*tranh|truyện\s*mới|truyen\s*moi|audio|manhua|manhwa|manga|anime|thuyết\s*minh|thuyet\s*minh|vietsub|official|4k|hd|202\d)(?:$|[^\p{L}\p{N}])`)
	classifierMultiSpaceRe = regexp.MustCompile(`\s+`)
	separatorLineRe        = regexp.MustCompile(`^[\s\-_=*~•·.+#|/\\]{3,}$`)
	shortSeoFillerRe       = regexp.MustCompile(`(?i)^(?:thuộc\s*dạng|review(?:\s*truyện)?|tóm\s*tắt(?:\s*truyện)?|nghe\s*truyện|đọc\s*truyện|truyện\s*audio|audio)\b`)

	// Negation cues evaluated within the current clause immediately preceding a matched term (accent-folded)
	negationEndCues = []string{
		"khong", "khong co", "khong phai", "khong can", "khong dung",
		"khong choi", "khong muon", "khong he", "khong he co", "chua co",
		"phi", "vo", "mien", "tu choi", "noi khong voi", "loai bo",
		"khong co yeu to", "khong co chi tiet",
	}

	// Strict spam / meta / format / platform collapsed keys that must NEVER become story tags.
	spamCollapsedKeys = map[string]bool{
		"youtube": true, "shorts": true, "short": true, "fyp": true, "viral": true,
		"trending": true, "xuhuong": true, "subscribe": true, "dangky": true,
		"like": true, "share": true, "follow": true, "video": true, "podcast": true,
		"podcastviet": true, "radio": true, "relax": true, "sleep": true,
		"nhacthugian": true, "asmr": true, "top1": true, "hd": true, "4k": true,
		"vietsub": true, "thuyetminh": true, "official": true, "channel": true,
		"kenh": true, "studio": true, "media": true, "tv": true,
		"audio": true, "audiobook": true, "sachaudio": true, "gameplay": true, "game": true,
		"full": true, "fullbo": true, "tronbo": true, "fulltronbo": true, "banfull": true,
		"fulltap": true, "fullchuong": true, "phancuoi": true, "tapcuoi": true,
		"hoanthanh": true, "hoanket": true, "end": true,
		"khongquangcao": true, "noads": true, "haynhat": true, "moinhat": true,
		"cuchay": true, "sieuhay": true, "hot": true, "top": true,
		"review": true, "reviewtruyen": true, "reviewtruyenhay": true, "reviewphim": true,
		"reviewanime": true, "reviewmanga": true, "reviewmanhua": true,
		"tomtat": true, "tomtattruyen": true, "tomtatphim": true,
		"truyentonghop": true, "truyenfull": true, "truyenhay": true, "truyenmoi": true,
		"truyenaudio": true, "audiotruyen": true, "nghetruyen": true, "doctruyen": true,
		"truyendoc": true, "nghetruyendemkhuya": true, "doctruyendemkhuya": true,
		"metruyen": true, "goctruyen": true, "giongdoc": true, "giongdocai": true,
		"truyenconvert": true, "convert": true,
		"truyentranh": true, "truyenchu": true, "kechuyen": true, "chuyendemkhuya": true,
		"truyenke": true, "truyendai": true, "tonghop": true, "tonghoptags": true,
		"manhua": true, "manhwa": true, "manga": true, "anime": true,
		"bachngocsach": true, "sieuphamcaydem": true, "audiodai": true,
		"tren1000chuong": true, "truyen": true, "tapmoi": true, "chuongmoi": true,
		"wavelink": true, "wavelinkaudio": true,
	}

	spamSubstrings = []string{
		"review", "tomtat", "truyentonghop", "truyenfull", "truyenhay", "truyenmoi",
		"truyenaudio", "audiotruyen", "nghetruyen", "doctruyen", "truyendoc",
		"truyentranh", "truyenchu", "truyenconvert", "audiobook", "subscribe",
		"dangky", "official", "channel", "khongquangcao", "noads", "giongdoc",
		"metruyen", "goctruyen", "banfull", "fulltap", "fullchuong",
	}

	// Semantic synonym & collapsed hashtag map -> single clean Vietnamese tag name (~160 entries).
	hashtagCanonicalMap = map[string]string{
		// Core Genres
		"tienhiep": "Tiên Hiệp", "tutien": "Tu Tiên", "tuchan": "Tu Tiên",
		"kiemhiep": "Kiếm Hiệp", "vohiep": "Kiếm Hiệp",
		"huyenhuyen": "Huyền Huyễn", "huyenao": "Huyền Huyễn",
		"xuyenkhong": "Xuyên Không", "xuyenviet": "Xuyên Không",
		"xuyennhanh": "Xuyên Nhanh", "khoaixuyen": "Xuyên Nhanh", "nhanhxuyen": "Xuyên Nhanh",
		"xuyenthu": "Xuyên Thư", "xuyensach": "Xuyên Thư", "phanxuyen": "Phản Xuyên",
		"trongsinh": "Trọng Sinh", "trungsinh": "Trọng Sinh", "taisinh": "Trọng Sinh",
		"chuyensinh": "Chuyển Sinh", "dauthai": "Chuyển Sinh", "isekai": "Chuyển Sinh",
		"digioi": "Dị Giới", "dithe": "Dị Giới",
		"dothi": "Đô Thị", "dothitutien": "Đô Thị Tu Tiên",
		"kinhdi": "Kinh Dị", "truyenma": "Truyện Ma", "linhdi": "Linh Dị",
		"quytacquaidam": "Quy Tắc Quái Đàm", "quaidam": "Quy Tắc Quái Đàm",
		"tamlinh": "Tâm Linh", "tromo": "Trộm Mộ", "daomo": "Trộm Mộ",
		"huyenhoc": "Huyền Học", "phongthuy": "Huyền Học",
		"matthe": "Mạt Thế", "tanthe": "Mạt Thế",
		"tanthetaisinh": "Tận Thế Tái Sinh", "matthetrongsinh": "Tận Thế Tái Sinh",
		"tichtruvattu": "Tích Trữ Vật Tư", "thientai": "Thiên Tai",
		"sinhton": "Sinh Tồn", "causinh": "Sinh Tồn",
		"khoahuyen": "Khoa Huyễn", "tinhte": "Khoa Huyễn", "cogiap": "Khoa Huyễn", "cyberpunk": "Khoa Huyễn",
		"vongdu": "Võng Du", "gameonline": "Võng Du", "thucteao": "Võng Du",
		"esports": "Esports", "thethaodientu": "Esports",
		"dinang": "Dị Năng", "sieunangluc": "Dị Năng",
		"trinhtham": "Trinh Thám", "phaan": "Trinh Thám",
		"ngontinh": "Ngôn Tình", "dammy": "Đam Mỹ", "boylove": "Đam Mỹ", "bachhop": "Bách Hợp", "girllove": "Bách Hợp",
		"cungdau": "Cung Đấu", "giadau": "Gia Đấu", "trachdau": "Gia Đấu",
		"lichsu": "Lịch Sử Quân Sự", "quansu": "Lịch Sử Quân Sự", "lichsuquansu": "Lịch Sử Quân Sự", "tamquoc": "Lịch Sử Quân Sự",
		"dongnhan": "Đồng Nhân",
		"dauladailuc": "Đồng Nhân", "dauphathuongkhung": "Đồng Nhân", "sololeveling": "Đồng Nhân",
		"chuthuathoichien": "Đồng Nhân", "dietquy": "Đồng Nhân",
		"kyhuyen": "Kỳ Huyễn", "tayhuyen": "Kỳ Huyễn", "maphap": "Kỳ Huyễn",

		// Systems & Goldfingers
		"hethong": "Hệ Thống",
		"diemanh": "Điểm Danh", "diemdanh": "Điểm Danh", "kyten": "Điểm Danh",
		"khonggiantuythan": "Không Gian Tùy Thân", "tuythankhonggian": "Không Gian Tùy Thân",
		"tienhoavohan": "Tiến Hóa Vô Hạn",
		"tramlambaokich": "Trăm Lần Bạo Kích", "tramlanbaokich": "Trăm Lần Bạo Kích",
		"vanlanbaokich": "Trăm Lần Bạo Kích", "vanlanhoantra": "Trăm Lần Bạo Kích",
		"tramlanhoantra": "Trăm Lần Bạo Kích", "hoantragapboi": "Trăm Lần Bạo Kích",
		"toandanchuyenchuc": "Toàn Dân Chuyển Chức", "chuyenchuc": "Toàn Dân Chuyển Chức",
		"lanhchua": "Lãnh Chúa Chiến Tranh", "lanhchuachientranh": "Lãnh Chúa Chiến Tranh",
		"nuoithucung": "Nuôi Thú Cưng", "nguthu": "Nuôi Thú Cưng",
		"datudaphuc": "Đa Tử Đa Phúc",
		"linhkhikhoiphuc": "Linh Khí Khôi Phục",
		"toancaocaovo": "Toàn Cầu Cao Võ", "caovo": "Toàn Cầu Cao Võ",
		"honghoang": "Hồng Hoang", "phongthan": "Hồng Hoang",
		"nhatthuoctinh": "Nhặt Thuộc Tính", "gialapnhansinh": "Giả Lập Nhân Sinh",
		"quocvan": "Quốc Vận", "khivan": "Quốc Vận",
		"vohanluu": "Vô Hạn Lưu", "phoban": "Phó Bản", "bicanh": "Phó Bản",
		"chuthienvangioi": "Chư Thiên Vạn Giới", "chuthien": "Chư Thiên Vạn Giới", "vangioi": "Chư Thiên Vạn Giới",
		"doctam": "Đọc Tâm",

		// Cultivation & Worldbuilding Concepts
		"tongmon": "Tông Môn", "xaydungtongmon": "Tông Môn",
		"luyendan": "Luyện Đan", "dandao": "Luyện Đan",
		"kiemtu": "Kiếm Tu", "kiemdao": "Kiếm Tu",
		"truongsinh": "Trường Sinh", "battu": "Trường Sinh",
		"madao": "Ma Đạo", "mamon": "Ma Đạo",
		"daolu": "Đạo Lữ", "nude": "Nữ Đế",

		// Urban, Modern, Period & Lifestyle
		"gioigiaitri": "Giới Giải Trí", "showbiz": "Giới Giải Trí", "giaitri": "Giới Giải Trí",
		"thuongchien": "Thương Chiến", "thuongtruong": "Thương Chiến",
		"quantruong": "Quan Trường", "niendai": "Niên Đại", "thapnien": "Niên Đại",
		"haomon": "Hào Môn", "thany": "Thần Y", "chienthan": "Chiến Thần",
		"manhbao": "Manh Bảo", "hocduong": "Học Đường",
		"codai": "Cổ Đại", "cotrang": "Cổ Đại",
		"dienvan": "Điền Văn", "lamruong": "Điền Văn", "chungdien": "Điền Văn",
		"thuthe": "Thú Thế", "tongtai": "Tổng Tài", "thanhao": "Thần Hào", "ore": "Ở Rể",

		// Protagonist Styles & Relationships
		"vodich": "Vô Địch Lưu", "vodichluu": "Vô Địch Lưu", "mancap": "Vô Địch Lưu",
		"caudao": "Cẩu Đạo", "onetrong": "Cẩu Đạo", "hacam": "Hắc Ám",
		"haucung": "Hậu Cung", "harem": "Hậu Cung",
		"donnuchinh": "Đơn Nữ Chính", "khongnuchinh": "Không Nữ Chính", "vocp": "Không Nữ Chính",
		"sangvan": "Sảng Văn", "vamat": "Vả Mặt", "thongminh": "Thông Minh",
		"phamnhanluu": "Phàm Nhân Lưu",
		"giaheoanho": "Giả Heo Ăn Hổ", "heoanthitho": "Giả Heo Ăn Hổ",
		"satphatquyetdoan": "Sát Phạt Quyết Đoán",
		"haihuoc": "Hài Hước", "haibua": "Hài Bựa",
		"ngotsung": "Ngọt Sủng", "nguoctam": "Ngược Tâm", "baothu": "Báo Thù",
		"doansung": "Đoàn Sủng", "nucuong": "Nữ Cường",
		"phevatnghichtap": "Phế Vật Nghịch Tập", "nghichtap": "Phế Vật Nghịch Tập",
		"phanphai": "Phản Phái", "laoluc": "Lão Lục",

		// Clean Story Formats
		"sachnoi": "Sách Nói", "truyenngan": "Truyện Ngắn", "doanvan": "Truyện Ngắn",
		"tiendonhanh": "Tiến Độ Nhanh",
	}

	tagWrapperPrefixes = []string{"truyen", "audio", "nghe", "doc", "bo"}
	tagWrapperSuffixes = []string{"haynhat", "fullbo", "tronbo", "truyen", "audio", "hay", "moi", "full", "2028", "2027", "2026", "2025", "2024", "2023"}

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
				{Phrase: "huyền ảo", Weight: 3.2},
				{Phrase: "đấu khí", Weight: 3.5},
				{Phrase: "đấu la", Weight: 3.2},
				{Phrase: "đấu phá", Weight: 3.2},
				{Phrase: "võ hồn", Weight: 3.0},
				{Phrase: "hồn hoàn", Weight: 2.8},
				{Phrase: "huyết mạch", Weight: 2.6},
				{Phrase: "thánh vực", Weight: 2.4},
				{Phrase: "đế cảnh", Weight: 2.4},
				{Phrase: "chư thiên", Weight: 2.4},
				{Phrase: "vạn giới", Weight: 2.4},
				{Phrase: "tu luyện", Weight: 2.2},
				{Phrase: "cửu thiên", Weight: 2.2},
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
				{Phrase: "xuyên sách", Weight: 4.2},
				{Phrase: "xuyên thành", Weight: 3.5},
				{Phrase: "phản xuyên", Weight: 4.0},
				{Phrase: "xuyên qua", Weight: 3.2},
			},
		},
		{
			TargetSlugs: []string{"he-thong"},
			TargetNames: []string{"Hệ Thống"},
			Terms: []weightedTerm{
				{Phrase: "hệ thống", Weight: 4.6, CheckNegation: true},
				{Phrase: "điểm danh", Weight: 3.6},
				{Phrase: "ký tên", Weight: 3.4},
				{Phrase: "đánh dấu", Weight: 2.6},
				{Phrase: "trăm lần bạo kích", Weight: 3.8},
				{Phrase: "vạn lần hoàn trả", Weight: 3.6},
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
				{Phrase: "chuyển sinh", Weight: 4.2},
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
				{Phrase: "thương chiến", Weight: 3.2},
				{Phrase: "hào môn", Weight: 3.6},
				{Phrase: "tổng tài", Weight: 3.5},
				{Phrase: "thần hào", Weight: 4.0},
				{Phrase: "tỷ phú", Weight: 3.0},
				{Phrase: "ở rể", Weight: 3.8},
				{Phrase: "chiến thần", Weight: 2.8},
				{Phrase: "long vương", Weight: 2.6},
				{Phrase: "ngôn tình", Weight: 3.2, CheckNegation: true},
				{Phrase: "quan trường", Weight: 3.4},
				{Phrase: "giới giải trí", Weight: 3.4},
				{Phrase: "làng giải trí", Weight: 3.4},
				{Phrase: "showbiz", Weight: 3.2, RequireBounds: true},
				{Phrase: "minh tinh", Weight: 2.8},
				{Phrase: "ảnh đế", Weight: 2.8},
				{Phrase: "niên đại", Weight: 2.8},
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
				{Phrase: "zombie", Weight: 4.0, RequireBounds: true},
				{Phrase: "kỷ băng hà", Weight: 4.2},
				{Phrase: "tận thế băng hà", Weight: 4.5},
				{Phrase: "băng hà tận thế", Weight: 4.5},
				{Phrase: "khu tị nạn", Weight: 3.4},
				{Phrase: "căn cứ tị nạn", Weight: 3.6},
				{Phrase: "sinh tồn tận thế", Weight: 4.0},
				{Phrase: "sinh tồn mạt thế", Weight: 4.0},
				{Phrase: "tích trữ vật tư", Weight: 3.0},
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
				{Phrase: "phó bản", Weight: 3.0},
				{Phrase: "đại thần game", Weight: 3.5},
				{Phrase: "thể thao điện tử", Weight: 3.5},
				{Phrase: "esports", Weight: 3.2, RequireBounds: true},
			},
		},
		{
			TargetSlugs: []string{"di-nang"},
			TargetNames: []string{"Dị Năng"},
			Terms: []weightedTerm{
				{Phrase: "dị năng", Weight: 5.0},
				{Phrase: "siêu năng lực", Weight: 4.5},
				{Phrase: "siêu năng", Weight: 3.8},
				{Phrase: "thức tỉnh dị năng", Weight: 4.2},
				{Phrase: "cao võ", Weight: 3.4},
				{Phrase: "linh khí khôi phục", Weight: 3.6},
			},
		},
		{
			TargetSlugs: []string{"vo-dich"},
			TargetNames: []string{"Vô Địch Lưu"},
			Terms: []weightedTerm{
				{Phrase: "vô địch lưu", Weight: 5.2, CheckNegation: true},
				{Phrase: "vô địch", Weight: 3.4, CheckNegation: true},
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
				{Phrase: "sảng văn", Weight: 5.0, CheckNegation: true},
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
				{Phrase: "chiến trường", Weight: 3.0},
				{Phrase: "hoàng đế", Weight: 3.4},
				{Phrase: "tướng quân", Weight: 3.2},
				{Phrase: "đại tướng", Weight: 3.2},
				{Phrase: "binh pháp", Weight: 3.2},
				{Phrase: "triều đại", Weight: 3.0},
				{Phrase: "đại đường", Weight: 3.2},
				{Phrase: "đại minh", Weight: 3.2},
				{Phrase: "đại tần", Weight: 3.2},
				{Phrase: "đại hán", Weight: 3.2},
				{Phrase: "đại tống", Weight: 3.2},
				{Phrase: "dân quốc", Weight: 3.2},
				{Phrase: "xưng đế", Weight: 3.0},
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
				{Phrase: "huyền học", Weight: 3.8},
				{Phrase: "trộm mộ", Weight: 3.8},
				{Phrase: "tâm linh", Weight: 3.2},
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
				{Phrase: "đồng nhân", Weight: 7.0},
				{Phrase: "naruto", Weight: 4.8, RequireBounds: true},
				{Phrase: "one piece", Weight: 4.8},
				{Phrase: "hải tặc", Weight: 3.6},
				{Phrase: "hokage", Weight: 4.8, RequireBounds: true},
				{Phrase: "konoha", Weight: 4.6, RequireBounds: true},
				{Phrase: "harry potter", Weight: 4.8},
				{Phrase: "marvel", Weight: 4.8, RequireBounds: true},
				{Phrase: "pokemon", Weight: 4.8, RequireBounds: true},
				{Phrase: "kimetsu", Weight: 4.6, RequireBounds: true},
				{Phrase: "dragon ball", Weight: 4.8},
				{Phrase: "bleach", Weight: 4.6, RequireBounds: true},
				{Phrase: "chú thuật hồi chiến", Weight: 4.8},
				{Phrase: "đấu la đại lục", Weight: 4.6},
				{Phrase: "đấu phá thương khung", Weight: 4.6},
				{Phrase: "solo leveling", Weight: 4.6},
				{Phrase: "conan", Weight: 4.2, RequireBounds: true},
				{Phrase: "honkai", Weight: 4.2, RequireBounds: true},
				{Phrase: "genshin", Weight: 4.2, RequireBounds: true},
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
				{Phrase: "tinh tế chiến hạm", Weight: 4.4},
				{Phrase: "thời đại tinh tế", Weight: 4.4},
				{Phrase: "đế quốc tinh tế", Weight: 4.4},
				{Phrase: "tinh tế cơ giáp", Weight: 4.4},
				{Phrase: "tinh hải", Weight: 3.4},
				{Phrase: "tinh cầu", Weight: 3.4},
				{Phrase: "phi thuyền", Weight: 3.6},
				{Phrase: "trùng tộc", Weight: 3.6},
				{Phrase: "cyberpunk", Weight: 3.8, RequireBounds: true},
				{Phrase: "vũ trụ", Weight: 3.0},
				{Phrase: "chiến hạm", Weight: 3.6},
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
				{Phrase: "tây huyễn", Weight: 4.8},
				{Phrase: "ma pháp", Weight: 4.0},
				{Phrase: "pháp sư", Weight: 3.4},
				{Phrase: "tinh linh", Weight: 3.2},
				{Phrase: "cự long", Weight: 3.2},
				{Phrase: "kỵ sĩ", Weight: 3.0},
				{Phrase: "ma thú", Weight: 2.8},
			},
		},
	}

	tagRules = []tagRule{
		// Core Genres & Sub-genres
		{Name: "Tiên Hiệp", Base: 2.0, Terms: []weightedTerm{{Phrase: "tiên hiệp", Weight: 3.0}, {Phrase: "phi thăng", Weight: 2.0}}},
		{Name: "Tu Tiên", Base: 2.0, Terms: []weightedTerm{{Phrase: "tu tiên", Weight: 3.2}, {Phrase: "tu chân", Weight: 2.6}, {Phrase: "tu sĩ", Weight: 1.8}, {Phrase: "tu vi", Weight: 1.8}, {Phrase: "luyện khí", Weight: 2.0}, {Phrase: "trúc cơ", Weight: 2.0}, {Phrase: "kim đan", Weight: 2.0}, {Phrase: "nguyên anh", Weight: 2.0}, {Phrase: "độ kiếp", Weight: 2.0}}},
		{Name: "Kiếm Hiệp", Base: 2.0, Terms: []weightedTerm{{Phrase: "kiếm hiệp", Weight: 3.0}, {Phrase: "võ hiệp", Weight: 2.8}, {Phrase: "giang hồ", Weight: 2.2}, {Phrase: "võ lâm", Weight: 2.2}}},
		{Name: "Huyền Huyễn", Base: 2.0, Terms: []weightedTerm{{Phrase: "huyền huyễn", Weight: 3.0}, {Phrase: "huyền ảo", Weight: 2.4}, {Phrase: "đấu khí", Weight: 2.2}, {Phrase: "võ hồn", Weight: 2.2}, {Phrase: "huyết mạch", Weight: 2.0}, {Phrase: "thánh vực", Weight: 2.0}}},
		{Name: "Xuyên Không", Base: 2.0, Terms: []weightedTerm{{Phrase: "xuyên không", Weight: 3.0}, {Phrase: "xuyên việt", Weight: 2.5}, {Phrase: "xuyên qua dị giới", Weight: 2.4}, {Phrase: "xuyên tới dị giới", Weight: 2.4}}},
		{Name: "Xuyên Nhanh", Base: 2.0, Terms: []weightedTerm{{Phrase: "xuyên nhanh", Weight: 3.2}, {Phrase: "khoái xuyên", Weight: 3.0}, {Phrase: "nhanh xuyên", Weight: 2.8}}},
		{Name: "Dị Giới", Base: 2.3, Terms: []weightedTerm{{Phrase: "dị giới", Weight: 3.6}, {Phrase: "dị thế", Weight: 2.8}, {Phrase: "xuyên qua dị giới", Weight: 2.4}, {Phrase: "xuyên tới dị giới", Weight: 2.4}}},
		{Name: "Xuyên Thư", Base: 2.2, Terms: []weightedTerm{{Phrase: "xuyên thư", Weight: 3.4}, {Phrase: "xuyên sách", Weight: 3.2}, {Phrase: "xuyên vào sách", Weight: 3.0}, {Phrase: "xuyên thành", Weight: 2.2}}},
		{Name: "Phản Xuyên", Base: 2.2, Terms: []weightedTerm{{Phrase: "phản xuyên", Weight: 3.4}}},
		{Name: "Trọng Sinh", Base: 2.0, Terms: []weightedTerm{{Phrase: "trọng sinh", Weight: 3.0}, {Phrase: "trùng sinh", Weight: 2.9}, {Phrase: "tái sinh", Weight: 2.2}, {Phrase: "sống lại", Weight: 2.2}, {Phrase: "quay về quá khứ", Weight: 2.4}}},
		{Name: "Chuyển Sinh", Base: 2.0, Terms: []weightedTerm{{Phrase: "chuyển sinh", Weight: 3.2}, {Phrase: "đầu thai", Weight: 2.6}, {Phrase: "isekai", Weight: 2.6, RequireBounds: true}}},
		{Name: "Đô Thị", Base: 1.8, Terms: []weightedTerm{{Phrase: "đô thị", Weight: 2.8}, {Phrase: "hiện đại", Weight: 1.6}}},
		{Name: "Đô Thị Tu Tiên", Base: 2.4, Terms: []weightedTerm{{Phrase: "đô thị tu tiên", Weight: 3.8}, {Phrase: "đô thị tu chân", Weight: 3.4}}},
		{Name: "Kinh Dị", Base: 2.0, Terms: []weightedTerm{{Phrase: "kinh dị", Weight: 3.0}, {Phrase: "rùng rợn", Weight: 2.4}}},
		{Name: "Truyện Ma", Base: 2.0, Terms: []weightedTerm{{Phrase: "truyện ma", Weight: 3.4}, {Phrase: "nguyễn ngọc ngạn", Weight: 3.2}, {Phrase: "bắt ma", Weight: 2.2}}},
		{Name: "Linh Dị", Base: 2.0, Terms: []weightedTerm{{Phrase: "linh dị", Weight: 3.2}, {Phrase: "trừ tà", Weight: 2.4}, {Phrase: "âm dương", Weight: 1.8}, {Phrase: "đạo sĩ", Weight: 2.0}}},
		{Name: "Quy Tắc Quái Đàm", Base: 2.4, Terms: []weightedTerm{{Phrase: "quy tắc quái đàm", Weight: 3.8}, {Phrase: "quái đàm", Weight: 2.8}}},
		{Name: "Tâm Linh", Base: 2.0, Terms: []weightedTerm{{Phrase: "tâm linh", Weight: 3.0}, {Phrase: "cõi âm", Weight: 2.4}, {Phrase: "bùa chú", Weight: 2.2}}},
		{Name: "Trộm Mộ", Base: 2.1, Terms: []weightedTerm{{Phrase: "trộm mộ", Weight: 3.4}, {Phrase: "đạo mộ", Weight: 3.4}, {Phrase: "quỷ thổi đèn", Weight: 2.8}}},
		{Name: "Huyền Học", Base: 2.1, Terms: []weightedTerm{{Phrase: "huyền học", Weight: 3.4}, {Phrase: "xem bói", Weight: 2.8}, {Phrase: "phong thủy", Weight: 2.6}, {Phrase: "bói toán", Weight: 2.4}}},
		{Name: "Mạt Thế", Base: 2.2, Terms: []weightedTerm{{Phrase: "mạt thế", Weight: 3.4}, {Phrase: "tận thế", Weight: 3.2}, {Phrase: "thây ma", Weight: 2.8}, {Phrase: "tang thi", Weight: 2.8}, {Phrase: "zombie", Weight: 2.8, RequireBounds: true}, {Phrase: "kỷ băng hà", Weight: 3.0}, {Phrase: "tận thế băng hà", Weight: 3.2}}},
		{Name: "Tận Thế Tái Sinh", Base: 2.4, Terms: []weightedTerm{{Phrase: "tận thế tái sinh", Weight: 3.8}, {Phrase: "mạt thế trọng sinh", Weight: 3.6}, {Phrase: "tận thế trọng sinh", Weight: 3.6}}},
		{Name: "Thiên Tai", Base: 2.1, Terms: []weightedTerm{{Phrase: "thiên tai", Weight: 3.4}, {Phrase: "siêu bão", Weight: 2.4}, {Phrase: "cực hàn", Weight: 2.6}, {Phrase: "hồng thủy", Weight: 2.4}}},
		{Name: "Tích Trữ Vật Tư", Base: 2.2, Terms: []weightedTerm{{Phrase: "tích trữ vật tư", Weight: 3.6}, {Phrase: "gom vật tư", Weight: 3.0}, {Phrase: "trữ vật tư", Weight: 3.2}}},
		{Name: "Sinh Tồn", Base: 1.9, Terms: []weightedTerm{{Phrase: "sinh tồn", Weight: 2.8}, {Phrase: "hoang dã", Weight: 2.2}, {Phrase: "cầu sinh", Weight: 2.6}}},
		{Name: "Khoa Huyễn", Base: 2.0, Terms: []weightedTerm{{Phrase: "khoa huyễn", Weight: 3.0}, {Phrase: "khoa học viễn tưởng", Weight: 3.0}, {Phrase: "viễn tưởng", Weight: 2.4}, {Phrase: "cơ giáp", Weight: 2.6}, {Phrase: "tinh tế chiến hạm", Weight: 2.8}, {Phrase: "thời đại tinh tế", Weight: 2.8}, {Phrase: "tinh hải", Weight: 2.4}, {Phrase: "phi thuyền", Weight: 2.4}, {Phrase: "vũ trụ", Weight: 2.2}, {Phrase: "cyberpunk", Weight: 2.6, RequireBounds: true}}},
		{Name: "Võng Du", Base: 2.0, Terms: []weightedTerm{{Phrase: "võng du", Weight: 3.2}, {Phrase: "game online", Weight: 2.8}, {Phrase: "thực tế ảo", Weight: 2.5}}},
		{Name: "Esports", Base: 2.1, Terms: []weightedTerm{{Phrase: "esports", Weight: 3.4, RequireBounds: true}, {Phrase: "e-sports", Weight: 3.4, RequireBounds: true}, {Phrase: "thể thao điện tử", Weight: 3.4}, {Phrase: "tuyển thủ chuyên nghiệp", Weight: 2.8}}},
		{Name: "Dị Năng", Base: 2.0, Terms: []weightedTerm{{Phrase: "dị năng", Weight: 3.0}, {Phrase: "siêu năng lực", Weight: 2.8}, {Phrase: "siêu năng", Weight: 2.4}}},
		{Name: "Lịch Sử Quân Sự", Base: 2.0, Terms: []weightedTerm{{Phrase: "lịch sử quân sự", Weight: 3.4}, {Phrase: "lịch sử", Weight: 2.4}, {Phrase: "quân sự", Weight: 2.8}, {Phrase: "tam quốc", Weight: 2.6}, {Phrase: "hoàng đế", Weight: 2.4}, {Phrase: "tướng quân", Weight: 2.4}, {Phrase: "triều đại", Weight: 2.2}, {Phrase: "dân quốc", Weight: 2.4}}},
		{Name: "Đồng Nhân", Base: 2.2, Terms: []weightedTerm{{Phrase: "đồng nhân", Weight: 3.4}, {Phrase: "naruto", Weight: 2.8, RequireBounds: true}, {Phrase: "one piece", Weight: 2.8}, {Phrase: "marvel", Weight: 2.8, RequireBounds: true}, {Phrase: "konoha", Weight: 2.6, RequireBounds: true}, {Phrase: "hokage", Weight: 2.6, RequireBounds: true}, {Phrase: "harry potter", Weight: 2.8}, {Phrase: "dragon ball", Weight: 2.6}, {Phrase: "bleach", Weight: 2.6, RequireBounds: true}, {Phrase: "chú thuật hồi chiến", Weight: 2.8}, {Phrase: "solo leveling", Weight: 2.6}}},
		{Name: "Cung Đấu", Base: 2.0, Terms: []weightedTerm{{Phrase: "cung đấu", Weight: 3.2}, {Phrase: "hoàng cung", Weight: 2.2}, {Phrase: "vương phi", Weight: 2.2}}},
		{Name: "Gia Đấu", Base: 2.0, Terms: []weightedTerm{{Phrase: "gia đấu", Weight: 3.2}, {Phrase: "trạch đấu", Weight: 3.0}, {Phrase: "đích nữ", Weight: 2.4}}},
		{Name: "Trinh Thám", Base: 2.0, Terms: []weightedTerm{{Phrase: "trinh thám", Weight: 3.2}, {Phrase: "phá án", Weight: 2.8}, {Phrase: "thám tử", Weight: 2.6}, {Phrase: "vụ án", Weight: 2.2}}},
		{Name: "Ngôn Tình", Base: 2.0, CheckNegation: true, Terms: []weightedTerm{{Phrase: "ngôn tình", Weight: 3.2}, {Phrase: "lãng mạn", Weight: 2.0}}},
		{Name: "Đam Mỹ", Base: 2.1, Terms: []weightedTerm{{Phrase: "đam mỹ", Weight: 3.4}, {Phrase: "chủ thụ", Weight: 2.8}, {Phrase: "chủ công", Weight: 2.8}}},
		{Name: "Bách Hợp", Base: 2.1, Terms: []weightedTerm{{Phrase: "bách hợp", Weight: 3.4}}},
		{Name: "Kỳ Huyễn", Base: 2.0, Terms: []weightedTerm{{Phrase: "kỳ huyễn", Weight: 3.2}, {Phrase: "tây huyễn", Weight: 3.0}, {Phrase: "ma pháp", Weight: 2.6}, {Phrase: "pháp sư", Weight: 2.2}, {Phrase: "cự long", Weight: 2.2}}},

		// Goldfingers, Systems & Mechanics
		{Name: "Hệ Thống", Base: 2.0, CheckNegation: true, Terms: []weightedTerm{{Phrase: "hệ thống", Weight: 3.0}, {Phrase: "ký chủ", Weight: 2.2}}},
		{Name: "Điểm Danh", Base: 2.2, Terms: []weightedTerm{{Phrase: "điểm danh", Weight: 3.2}, {Phrase: "ký tên", Weight: 2.8}, {Phrase: "đánh dấu", Weight: 2.0}}},
		{Name: "Không Gian Tùy Thân", Base: 2.3, Terms: []weightedTerm{{Phrase: "không gian tùy thân", Weight: 3.6}, {Phrase: "tùy thân không gian", Weight: 3.6}, {Phrase: "linh tuyền", Weight: 2.2}, {Phrase: "nhẫn trữ vật", Weight: 2.0}}},
		{Name: "Tiến Hóa Vô Hạn", Base: 2.3, Terms: []weightedTerm{{Phrase: "tiến hóa vô hạn", Weight: 3.6}, {Phrase: "tiến hóa", Weight: 2.2}, {Phrase: "thôn phệ tiến hóa", Weight: 3.2}}},
		{Name: "Trăm Lần Bạo Kích", Base: 2.4, Terms: []weightedTerm{{Phrase: "trăm lần bạo kích", Weight: 3.8}, {Phrase: "vạn lần bạo kích", Weight: 3.6}, {Phrase: "vạn lần hoàn trả", Weight: 3.6}, {Phrase: "hoàn trả gấp bội", Weight: 3.4}, {Phrase: "bạo kích", Weight: 2.5}, {Phrase: "gấp bội", Weight: 2.0}}},
		{Name: "Toàn Dân Chuyển Chức", Base: 2.4, Terms: []weightedTerm{{Phrase: "toàn dân chuyển chức", Weight: 3.8}, {Phrase: "chuyển chức", Weight: 2.5}}},
		{Name: "Lãnh Chúa Chiến Tranh", Base: 2.4, Terms: []weightedTerm{{Phrase: "lãnh chúa chiến tranh", Weight: 3.8}, {Phrase: "lãnh chúa", Weight: 2.6}, {Phrase: "xây dựng lãnh địa", Weight: 2.8}}},
		{Name: "Nuôi Thú Cưng", Base: 2.2, Terms: []weightedTerm{{Phrase: "nuôi thú cưng", Weight: 3.4}, {Phrase: "ngự thú", Weight: 3.2}, {Phrase: "linh thú", Weight: 2.4}, {Phrase: "sủng vật", Weight: 2.4}}},
		{Name: "Đa Tử Đa Phúc", Base: 2.4, Terms: []weightedTerm{{Phrase: "đa tử đa phúc", Weight: 3.8}, {Phrase: "lập gia tộc", Weight: 2.4}}},
		{Name: "Linh Khí Khôi Phục", Base: 2.4, Terms: []weightedTerm{{Phrase: "linh khí khôi phục", Weight: 3.8}, {Phrase: "khôi phục linh khí", Weight: 3.6}}},
		{Name: "Toàn Cầu Cao Võ", Base: 2.4, Terms: []weightedTerm{{Phrase: "toàn cầu cao võ", Weight: 3.8}, {Phrase: "cao võ", Weight: 2.6}}},
		{Name: "Hồng Hoang", Base: 2.2, Terms: []weightedTerm{{Phrase: "hồng hoang", Weight: 3.4}, {Phrase: "phong thần", Weight: 2.4}, {Phrase: "tây du", Weight: 2.4}}},
		{Name: "Nhặt Thuộc Tính", Base: 2.4, Terms: []weightedTerm{{Phrase: "nhặt thuộc tính", Weight: 3.8}, {Phrase: "thuộc tính", Weight: 1.8}}},
		{Name: "Giả Lập Nhân Sinh", Base: 2.4, Terms: []weightedTerm{{Phrase: "giả lập nhân sinh", Weight: 3.8}, {Phrase: "mô phỏng", Weight: 2.4}}},
		{Name: "Quốc Vận", Base: 2.3, Terms: []weightedTerm{{Phrase: "quốc vận", Weight: 3.6}, {Phrase: "cấm địa quốc vận", Weight: 3.8}, {Phrase: "khí vận quốc gia", Weight: 3.2}}},
		{Name: "Vô Hạn Lưu", Base: 2.2, Terms: []weightedTerm{{Phrase: "vô hạn lưu", Weight: 3.6}, {Phrase: "chủ thần không gian", Weight: 3.4}, {Phrase: "luân hồi giả", Weight: 3.0}}},
		{Name: "Phó Bản", Base: 2.0, Terms: []weightedTerm{{Phrase: "phó bản", Weight: 3.0}, {Phrase: "bí cảnh", Weight: 2.4}, {Phrase: "vượt ải", Weight: 2.2}}},
		{Name: "Chư Thiên Vạn Giới", Base: 2.2, Terms: []weightedTerm{{Phrase: "chư thiên vạn giới", Weight: 3.6}, {Phrase: "chư thiên", Weight: 2.6}, {Phrase: "vạn giới", Weight: 2.4}}},
		{Name: "Đọc Tâm", Base: 2.2, Terms: []weightedTerm{{Phrase: "đọc tâm", Weight: 3.5}, {Phrase: "đọc suy nghĩ", Weight: 3.2}, {Phrase: "nghe lén tiếng lòng", Weight: 3.6}, {Phrase: "nghe được tiếng lòng", Weight: 3.6}}},

		// Cultivation & Sector Specialties
		{Name: "Tông Môn", Base: 2.0, Terms: []weightedTerm{{Phrase: "tông môn", Weight: 3.0}, {Phrase: "xây dựng tông môn", Weight: 3.4}, {Phrase: "chưởng môn", Weight: 2.4}, {Phrase: "sư tôn", Weight: 2.2}}},
		{Name: "Luyện Đan", Base: 2.0, Terms: []weightedTerm{{Phrase: "luyện đan", Weight: 3.2}, {Phrase: "đan đạo", Weight: 2.8}, {Phrase: "đan sư", Weight: 2.6}}},
		{Name: "Kiếm Tu", Base: 2.0, Terms: []weightedTerm{{Phrase: "kiếm tu", Weight: 3.2}, {Phrase: "kiếm đạo", Weight: 2.8}, {Phrase: "kiếm tôn", Weight: 2.4}, {Phrase: "kiếm tiên", Weight: 2.4}}},
		{Name: "Trường Sinh", Base: 2.0, Terms: []weightedTerm{{Phrase: "trường sinh", Weight: 3.0}, {Phrase: "bất tử", Weight: 2.4}}},
		{Name: "Đạo Lữ", Base: 2.1, Terms: []weightedTerm{{Phrase: "đạo lữ", Weight: 3.2}, {Phrase: "tìm đạo lữ", Weight: 3.5}}},
		{Name: "Nữ Đế", Base: 2.1, Terms: []weightedTerm{{Phrase: "nữ đế", Weight: 3.4}}},
		{Name: "Ma Đạo", Base: 2.0, Terms: []weightedTerm{{Phrase: "ma đạo", Weight: 3.2}, {Phrase: "ma môn", Weight: 2.8}, {Phrase: "ma đầu", Weight: 2.4}}},

		// Urban, Modern, Period & Lifestyle
		{Name: "Giới Giải Trí", Base: 2.1, Terms: []weightedTerm{{Phrase: "giới giải trí", Weight: 3.4}, {Phrase: "làng giải trí", Weight: 3.4}, {Phrase: "showbiz", Weight: 3.2, RequireBounds: true}, {Phrase: "minh tinh", Weight: 2.6}, {Phrase: "ảnh đế", Weight: 2.8}, {Phrase: "ảnh hậu", Weight: 2.8}}},
		{Name: "Thương Chiến", Base: 2.0, Terms: []weightedTerm{{Phrase: "thương chiến", Weight: 3.2}, {Phrase: "thương trường", Weight: 2.8}, {Phrase: "khởi nghiệp", Weight: 2.4}}},
		{Name: "Quan Trường", Base: 2.0, Terms: []weightedTerm{{Phrase: "quan trường", Weight: 3.2}, {Phrase: "quan lộ", Weight: 2.8}}},
		{Name: "Niên Đại", Base: 2.1, Terms: []weightedTerm{{Phrase: "niên đại", Weight: 3.4}, {Phrase: "thập niên 70", Weight: 3.4}, {Phrase: "thập niên 80", Weight: 3.4}, {Phrase: "thập niên 90", Weight: 3.2}, {Phrase: "về thập niên", Weight: 3.2}}},
		{Name: "Hào Môn", Base: 2.1, Terms: []weightedTerm{{Phrase: "hào môn", Weight: 3.4}, {Phrase: "thế gia", Weight: 2.2}, {Phrase: "hào môn thế gia", Weight: 3.6}}},
		{Name: "Thần Y", Base: 2.0, Terms: []weightedTerm{{Phrase: "thần y", Weight: 3.2}, {Phrase: "y đạo", Weight: 2.6}}},
		{Name: "Chiến Thần", Base: 2.0, Terms: []weightedTerm{{Phrase: "chiến thần", Weight: 3.2}, {Phrase: "long vương điện", Weight: 3.0}}},
		{Name: "Manh Bảo", Base: 2.0, Terms: []weightedTerm{{Phrase: "manh bảo", Weight: 3.4}, {Phrase: "bảo bảo", Weight: 2.2}}},
		{Name: "Cổ Đại", Base: 1.9, Terms: []weightedTerm{{Phrase: "cổ đại", Weight: 3.0}, {Phrase: "cổ trang", Weight: 2.6}}},
		{Name: "Điền Văn", Base: 2.0, Terms: []weightedTerm{{Phrase: "điền văn", Weight: 3.2}, {Phrase: "làm ruộng", Weight: 2.4}, {Phrase: "chủng điền", Weight: 2.8}}},
		{Name: "Học Đường", Base: 2.0, Terms: []weightedTerm{{Phrase: "học đường", Weight: 3.2}, {Phrase: "thanh xuân vườn trường", Weight: 3.0}}},
		{Name: "Báo Thù", Base: 2.0, Terms: []weightedTerm{{Phrase: "báo thù", Weight: 3.0}, {Phrase: "trả thù", Weight: 2.6}}},
		{Name: "Đoàn Sủng", Base: 2.1, Terms: []weightedTerm{{Phrase: "đoàn sủng", Weight: 3.4}}},
		{Name: "Thú Thế", Base: 2.1, Terms: []weightedTerm{{Phrase: "thú thế", Weight: 3.4}, {Phrase: "thú nhân", Weight: 2.4}}},
		{Name: "Thần Hào", Base: 2.1, Terms: []weightedTerm{{Phrase: "thần hào", Weight: 3.4}, {Phrase: "tỷ phú", Weight: 2.4}, {Phrase: "siêu giàu", Weight: 2.4}, {Phrase: "tiêu tiền", Weight: 2.2}}},
		{Name: "Tổng Tài", Base: 2.0, Terms: []weightedTerm{{Phrase: "tổng tài", Weight: 3.2}, {Phrase: "chủ tịch", Weight: 2.2}, {Phrase: "bá tổng", Weight: 2.8}}},
		{Name: "Ở Rể", Base: 2.1, Terms: []weightedTerm{{Phrase: "ở rể", Weight: 3.4}, {Phrase: "con rể", Weight: 2.6}}},

		// Protagonist Styles & Romance Structure
		{Name: "Vô Địch Lưu", Base: 2.0, CheckNegation: true, Terms: []weightedTerm{{Phrase: "vô địch lưu", Weight: 3.4}, {Phrase: "vô địch", Weight: 2.6}, {Phrase: "mãn cấp", Weight: 2.6}, {Phrase: "bất bại", Weight: 2.0}}},
		{Name: "Sảng Văn", Base: 2.0, CheckNegation: true, Terms: []weightedTerm{{Phrase: "sảng văn", Weight: 3.2}, {Phrase: "cực sảng", Weight: 2.6}}},
		{Name: "Cẩu Đạo", Base: 2.2, CheckNegation: true, Terms: []weightedTerm{{Phrase: "cẩu đạo", Weight: 3.4}, {Phrase: "cẩu đến vô địch", Weight: 3.4}, {Phrase: "ổn trọng", Weight: 2.6}, {Phrase: "ẩn nhẫn", Weight: 2.4}, {Phrase: "sợ chết", Weight: 2.2}}},
		{Name: "Phàm Nhân Lưu", Base: 2.2, Terms: []weightedTerm{{Phrase: "phàm nhân lưu", Weight: 3.4}, {Phrase: "phàm nhân", Weight: 2.2}, {Phrase: "tư chất bình thường", Weight: 2.4}}},
		{Name: "Giả Heo Ăn Hổ", Base: 2.3, Terms: []weightedTerm{{Phrase: "giả heo ăn hổ", Weight: 3.6}, {Phrase: "heo ăn thịt hổ", Weight: 3.6}, {Phrase: "giả vờ yếu", Weight: 2.6}, {Phrase: "ẩn giấu thực lực", Weight: 2.6}}},
		{Name: "Sát Phạt Quyết Đoán", Base: 2.2, Terms: []weightedTerm{{Phrase: "sát phạt quyết đoán", Weight: 3.6}, {Phrase: "sát phạt", Weight: 2.8}, {Phrase: "tàn nhẫn", Weight: 2.0}, {Phrase: "quyết đoán", Weight: 2.2}}},
		{Name: "Thông Minh", Base: 1.9, Terms: []weightedTerm{{Phrase: "thông minh", Weight: 2.8}, {Phrase: "trí tuệ", Weight: 2.2}, {Phrase: "mưu lược", Weight: 2.4}, {Phrase: "cơ trí", Weight: 2.2}, {Phrase: "não to", Weight: 2.2}}},
		{Name: "Hắc Ám", Base: 2.1, CheckNegation: true, Terms: []weightedTerm{{Phrase: "hắc ám", Weight: 3.2}, {Phrase: "phản diện", Weight: 2.2}, {Phrase: "ác ma", Weight: 2.0}}},
		{Name: "Vả Mặt", Base: 2.1, Terms: []weightedTerm{{Phrase: "vả mặt", Weight: 3.2}, {Phrase: "đánh mặt", Weight: 3.0}, {Phrase: "tát mặt", Weight: 2.8}}},
		{Name: "Hài Bựa", Base: 2.0, Terms: []weightedTerm{{Phrase: "hài bựa", Weight: 3.4}, {Phrase: "lầy lội", Weight: 2.6}, {Phrase: "cà khịa", Weight: 2.4}}},
		{Name: "Hài Hước", Base: 1.9, Terms: []weightedTerm{{Phrase: "hài hước", Weight: 3.0}, {Phrase: "vui nhộn", Weight: 2.4}, {Phrase: "tấu hài", Weight: 2.6}}},
		{Name: "Phế Vật Nghịch Tập", Base: 2.2, Terms: []weightedTerm{{Phrase: "phế vật nghịch tập", Weight: 3.6}, {Phrase: "nghịch tập", Weight: 2.6}, {Phrase: "phế vật", Weight: 2.4}}},
		{Name: "Phản Phái", Base: 2.2, Terms: []weightedTerm{{Phrase: "phản phái", Weight: 3.4}, {Phrase: "đại phản phái", Weight: 3.6}}},
		{Name: "Nữ Cường", Base: 2.1, Terms: []weightedTerm{{Phrase: "nữ cường", Weight: 3.2}, {Phrase: "nữ chính mạnh mẽ", Weight: 2.6}}},
		{Name: "Lão Lục", Base: 2.1, Terms: []weightedTerm{{Phrase: "lão lục", Weight: 3.2}}},
		{Name: "Hậu Cung", Base: 2.1, CheckNegation: true, Terms: []weightedTerm{{Phrase: "hậu cung", Weight: 3.4}, {Phrase: "nhiều vợ", Weight: 2.6}, {Phrase: "đa thê", Weight: 2.6}, {Phrase: "harem", Weight: 2.8, RequireBounds: true}}},
		{Name: "Đơn Nữ Chính", Base: 2.2, Terms: []weightedTerm{{Phrase: "đơn nữ chính", Weight: 3.5}, {Phrase: "một vợ", Weight: 2.2}, {Phrase: "chung tình", Weight: 2.0}}},
		{Name: "Không Nữ Chính", Base: 2.2, Terms: []weightedTerm{{Phrase: "không nữ chính", Weight: 3.5}, {Phrase: "vô cp", Weight: 3.2}, {Phrase: "không cẩu lương", Weight: 2.8}}},
		{Name: "Ngọt Sủng", Base: 2.1, CheckNegation: true, Terms: []weightedTerm{{Phrase: "ngọt sủng", Weight: 3.2}, {Phrase: "sủng văn", Weight: 2.8}, {Phrase: "cưng chiều", Weight: 2.2}}},
		{Name: "Ngược Tâm", Base: 2.0, CheckNegation: true, Terms: []weightedTerm{{Phrase: "ngược tâm", Weight: 3.2}, {Phrase: "ngược luyến", Weight: 3.0}}},

		// Clean story formats
		{Name: "Sách Nói", Base: 1.8, Terms: []weightedTerm{{Phrase: "sách nói", Weight: 3.0}, {Phrase: "kỹ năng sống", Weight: 2.2}, {Phrase: "tâm lý học", Weight: 2.2}, {Phrase: "phát triển bản thân", Weight: 2.2}}},
		{Name: "Tiến Độ Nhanh", Base: 1.8, Terms: []weightedTerm{{Phrase: "tiến độ nhanh", Weight: 2.8}, {Phrase: "nhịp nhanh", Weight: 2.4}}},
		{Name: "Truyện Ngắn", Base: 1.9, Terms: []weightedTerm{{Phrase: "truyện ngắn", Weight: 3.0}, {Phrase: "đoản văn", Weight: 2.8}}},
	}

	categoryDefaultCompanions = map[string][]string{
		"tien-hiep":       {"Tiên Hiệp", "Tu Tiên", "Sảng Văn"},
		"kiem-hiep":       {"Kiếm Hiệp", "Sát Phạt Quyết Đoán", "Thông Minh"},
		"huyen-huyen":     {"Huyền Huyễn", "Vô Địch Lưu", "Dị Giới"},
		"xuyen-khong":     {"Xuyên Không", "Dị Giới", "Thông Minh"},
		"xuyen-nhanh":     {"Xuyên Nhanh", "Xuyên Không", "Thông Minh"},
		"he-thong":        {"Hệ Thống", "Sảng Văn", "Vô Địch Lưu"},
		"trong-sinh":      {"Trọng Sinh", "Thông Minh", "Báo Thù"},
		"vong-du":         {"Võng Du", "Sảng Văn", "Thông Minh"},
		"mat-the":         {"Mạt Thế", "Tận Thế Tái Sinh", "Sinh Tồn"},
		"di-nang":         {"Dị Năng", "Linh Khí Khôi Phục", "Đô Thị"},
		"vo-dich":         {"Vô Địch Lưu", "Sảng Văn", "Vả Mặt"},
		"sang-van":        {"Sảng Văn", "Vả Mặt", "Thông Minh"},
		"lich-su-quan-su": {"Lịch Sử Quân Sự", "Thông Minh", "Sát Phạt Quyết Đoán"},
		"ma-kinh-di":      {"Linh Dị", "Truyện Ma", "Kinh Dị"},
		"dong-nhan":       {"Đồng Nhân", "Xuyên Không", "Sảng Văn"},
		"cung-dau":        {"Cung Đấu", "Gia Đấu", "Thông Minh"},
		"khoa-huyen":      {"Khoa Huyễn", "Thông Minh", "Tiến Hóa Vô Hạn"},
		"do-thi":          {"Đô Thị", "Thần Hào", "Sảng Văn"},
		"di-gioi":         {"Dị Giới", "Huyền Huyễn", "Xuyên Không"},
		"ky-huyen":        {"Kỳ Huyễn", "Dị Giới", "Huyền Huyễn"},
	}

	compositeCategoryFallbacks = map[string]string{
		"linh dị ma quái":  "Linh Dị",
		"cung đấu gia đấu": "Cung Đấu",
	}
)

type preparedField struct {
	raw    string
	lower  string
	ascii  string
	weight float64
}

// ClassifyStoryMetadata runs the V3 focused 3-stage pipeline with negation guards,
// diminishing-returns scoring, cross-promo/boilerplate filtering, and redundancy pruning.
func ClassifyStoryMetadata(
	input ClassifyInput,
	dbCategories []domain.Category,
	dbTags []domain.Tag,
) ClassificationResult {
	cleanedTitle := cleanStoryTitle(input.Title, input.Author)
	parsedDesc := parseStoryDescription(input.Description, input.Title, input.Author)

	blockedAuthors := make([]string, 0, 1+len(parsedDesc.extractedAuthors))
	if strings.TrimSpace(input.Author) != "" {
		blockedAuthors = append(blockedAuthors, input.Author)
	}
	blockedAuthors = append(blockedAuthors, parsedDesc.extractedAuthors...)

	// 1. Score Categories (cleanedTitle 3.6, explicitGenres 3.6, cleanedSynopsis 1.5)
	catFields := []preparedField{
		makePreparedField(cleanedTitle, 3.6),
		makePreparedField(parsedDesc.explicitGenres, 3.6),
		makePreparedField(parsedDesc.cleanedHead, 1.5),
		makePreparedField(parsedDesc.cleanedTail, 0.9),
	}
	selectedCat, catConf, catReasons := scoreCategories(catFields, dbCategories)
	if catConf <= 0.2 && len(catReasons) > 0 && strings.HasPrefix(catReasons[0], "Mặc định") {
		var fallbackParts []string
		for _, tok := range append(append([]string{}, parsedDesc.rawHashtags...), input.Keywords...) {
			if canon, ok := resolveCanonicalTagName(tok); ok {
				fallbackParts = append(fallbackParts, canon)
			}
		}
		if len(fallbackParts) > 0 {
			fallbackCat, fallbackConf, fallbackReasons := scoreCategories([]preparedField{
				makePreparedField(strings.Join(fallbackParts, " "), 1.4),
			}, dbCategories)
			if fallbackConf > 0.2 || (len(fallbackReasons) > 0 && !strings.HasPrefix(fallbackReasons[0], "Mặc định")) {
				selectedCat, catConf, catReasons = fallbackCat, fallbackConf, fallbackReasons
			}
		}
	}

	// 2. Build clean DB tag lookup indices
	cleanDbBySlug := make(map[string]domain.Tag, len(dbTags))
	cleanDbByCollapsed := make(map[string]domain.Tag, len(dbTags))
	cleanDbTags := make([]domain.Tag, 0, len(dbTags))

	for _, t := range dbTags {
		name := strings.TrimSpace(strings.TrimPrefix(t.Name, "#"))
		if name == "" {
			continue
		}
		slug := strings.ToLower(strings.TrimSpace(t.Slug))
		if slug == "" {
			slug = FormatSlug(name)
		}
		collapsed := normalizeCollapsedKey(name)
		if isSpamOrMetaTag(name, slug, collapsed, blockedAuthors...) {
			continue
		}
		if canon, isCanon := hashtagCanonicalMap[collapsed]; isCanon {
			if FormatSlug(canon) != slug {
				continue
			}
		} else if isUnspacedCompound(name) {
			continue
		}

		cleanDbTags = append(cleanDbTags, t)
		if slug != "" {
			cleanDbBySlug[slug] = t
		}
		if collapsed != "" {
			if _, exists := cleanDbByCollapsed[collapsed]; !exists {
				cleanDbByCollapsed[collapsed] = t
			}
		}
	}

	// 3. Semantic deduplicated candidate store
	tagScores := make(map[string]float64)
	tagDisplay := make(map[string]string)
	collapsedToSlug := make(map[string]string)

	addTagCandidate := func(rawName string, score float64) bool {
		clean := strings.TrimSpace(strings.TrimPrefix(rawName, "#"))
		clean = strings.Join(strings.Fields(clean), " ")
		if clean == "" {
			return false
		}
		collapsed := normalizeCollapsedKey(clean)
		slug := FormatSlug(clean)
		if slug == "" || len([]rune(slug)) < 2 || len([]rune(clean)) > 36 {
			return false
		}
		if isSpamOrMetaTag(clean, slug, collapsed, blockedAuthors...) {
			return false
		}

		if canon, ok := resolveCanonicalTagName(clean); ok {
			clean = canon
			slug = FormatSlug(clean)
			collapsed = normalizeCollapsedKey(clean)
		} else if isUnspacedCompound(clean) {
			return false
		}

		if existingSlug, exists := collapsedToSlug[collapsed]; exists {
			slug = existingSlug
		} else {
			collapsedToSlug[collapsed] = slug
		}

		if existing, ok := cleanDbBySlug[slug]; ok && strings.TrimSpace(existing.Name) != "" {
			clean = existing.Name
		}
		if prev, ok := tagDisplay[slug]; !ok || len(prev) == 0 {
			tagDisplay[slug] = clean
		}
		if score > tagScores[slug] {
			tagScores[slug] = score
		} else {
			tagScores[slug] += score * 0.18
		}
		return true
	}

	scoreLayer := func(fields []preparedField, dbBoost float64, baseFactor float64) {
		for _, rule := range tagRules {
			sc := scoreRuleAcrossFields(fields, rule.CheckNegation, rule.Terms)
			if sc > 0 {
				addTagCandidate(rule.Name, sc+rule.Base*baseFactor)
			}
		}
		for _, t := range cleanDbTags {
			collapsed := normalizeCollapsedKey(t.Name)
			if _, isCanon := hashtagCanonicalMap[collapsed]; isCanon {
				continue
			}
			sc := scorePhraseAcrossFields(fields, weightedTerm{
				Phrase:        t.Name,
				Weight:        2.2,
				RequireBounds: len([]rune(t.Name)) <= 5,
			})
			if sc > 0 {
				addTagCandidate(t.Name, sc+dbBoost)
			}
		}
	}

	// STAGE 1: Cleaned Title
	scoreLayer([]preparedField{makePreparedField(cleanedTitle, 3.5)}, 1.5, 1.0)

	// STAGE 2: Cleaned Description (Explicit Genres + Cleaned Synopsis)
	scoreLayer([]preparedField{
		makePreparedField(parsedDesc.explicitGenres, 2.8),
		makePreparedField(parsedDesc.cleanedHead, 1.6),
		makePreparedField(parsedDesc.cleanedTail, 1.0),
	}, 1.2, 0.85)

	// STAGE 3: Selective Hashtags & Keywords fallback ONLY when < TargetAutoTags (6)
	if len(tagScores) < TargetAutoTags {
		seenRaw := make(map[string]bool)
		fallbackTokens := make([]string, 0, len(parsedDesc.rawHashtags)+len(input.Keywords))
		fallbackTokens = append(fallbackTokens, parsedDesc.rawHashtags...)
		fallbackTokens = append(fallbackTokens, input.Keywords...)

		for _, tok := range fallbackTokens {
			if len(tagScores) >= TargetAutoTags {
				break
			}
			collapsed := normalizeCollapsedKey(tok)
			if collapsed == "" || seenRaw[collapsed] {
				continue
			}
			seenRaw[collapsed] = true

			if isSpamOrMetaTag(tok, FormatSlug(tok), collapsed, blockedAuthors...) {
				continue
			}

			if canon, ok := resolveCanonicalTagName(tok); ok {
				canonCollapsed := normalizeCollapsedKey(canon)
				if _, alreadySelected := collapsedToSlug[canonCollapsed]; !alreadySelected {
					addTagCandidate(canon, 2.4)
				}
				continue
			}

			tokSlug := FormatSlug(strings.NewReplacer("-", " ", "_", " ").Replace(strings.TrimPrefix(tok, "#")))
			if matched, ok := cleanDbByCollapsed[collapsed]; ok {
				if _, already := collapsedToSlug[normalizeCollapsedKey(matched.Name)]; !already {
					addTagCandidate(matched.Name, 2.1)
				}
			} else if tokSlug != "" {
				if matched, ok := cleanDbBySlug[tokSlug]; ok {
					if _, already := collapsedToSlug[normalizeCollapsedKey(matched.Name)]; !already {
						addTagCandidate(matched.Name, 2.1)
					}
				}
			}
		}
	}

	for _, t := range input.ExistingTags {
		addTagCandidate(t, 4.5)
	}

	// Post-selection semantic redundancy pruning
	pruneRedundantTags(tagScores, tagDisplay)

	// Ensure MinAutoTags (3) coverage
	if len(tagScores) < MinAutoTags {
		if selectedCat.Name != "" {
			catTag := selectedCat.Name
			if concise, ok := compositeCategoryFallbacks[strings.ToLower(strings.TrimSpace(selectedCat.Name))]; ok {
				catTag = concise
			}
			addTagCandidate(catTag, 2.0)
		}
		if companions, ok := categoryDefaultCompanions[strings.ToLower(selectedCat.Slug)]; ok {
			for i, comp := range companions {
				if len(tagScores) >= MinAutoTags {
					break
				}
				addTagCandidate(comp, 1.5-float64(i)*0.1)
			}
		}
		for _, fallbackTag := range []string{"Sảng Văn", "Huyền Huyễn", "Tiên Hiệp"} {
			if len(tagScores) >= MinAutoTags {
				break
			}
			addTagCandidate(fallbackTag, 0.8)
		}
	}

	// 4. Sort descending by score and cap at MaxAutoTags (8)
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
		existing, existsInDB := cleanDbBySlug[r.slug]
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

func pruneRedundantTags(scores map[string]float64, display map[string]string) {
	deleteSlug := func(s string) {
		delete(scores, s)
		delete(display, s)
	}
	// If both Hài Bựa and Hài Hước are selected, keep only the higher-scoring one
	if scBua, ok1 := scores["hai-bua"]; ok1 {
		if scHuoc, ok2 := scores["hai-huoc"]; ok2 {
			if scBua >= scHuoc {
				deleteSlug("hai-huoc")
			} else {
				deleteSlug("hai-bua")
			}
		}
	}
	// If both components Mạt Thế + Trọng Sinh exist, Tận Thế Tái Sinh is redundant
	if _, hasCombo := scores["tan-the-tai-sinh"]; hasCombo {
		_, hasMatThe := scores["mat-the"]
		_, hasTrongSinh := scores["trong-sinh"]
		if hasMatThe && hasTrongSinh {
			deleteSlug("tan-the-tai-sinh")
		}
	}
	// If both Đô Thị + Tu Tiên exist, Đô Thị Tu Tiên is redundant
	if _, hasCombo := scores["do-thi-tu-tien"]; hasCombo {
		_, hasDoThi := scores["do-thi"]
		_, hasTuTien := scores["tu-tien"]
		if hasDoThi && hasTuTien {
			deleteSlug("do-thi-tu-tien")
		}
	}
}

func cleanStoryTitle(rawTitle, author string) string {
	s := strings.TrimSpace(rawTitle)
	if s == "" {
		return ""
	}
	s = urlStripRegex.ReplaceAllString(s, " ")
	s = hashtagExtractRegex.ReplaceAllString(s, " ")
	s = trailingChannelRe.ReplaceAllString(s, "")
	s = leadingChannelRe.ReplaceAllString(s, "")

	if trimmedAuthor := strings.TrimSpace(author); trimmedAuthor != "" {
		quoted := regexp.QuoteMeta(trimmedAuthor)
		authorRe := regexp.MustCompile(`(?i)(?:\s*[-|–—/:]\s*` + quoted + `$|^` + quoted + `\s*[-|–—/:]\s*)`)
		s = authorRe.ReplaceAllString(s, " ")
	}

	for i := 0; i < 3; i++ {
		next := bracketEpisodeRegex.ReplaceAllString(s, " ")
		next = episodeNoiseRe.ReplaceAllString(next, " ")
		next = shortPartNoiseRe.ReplaceAllString(next, " ")
		next = titleWrapperRe.ReplaceAllString(next, " ")
		if next == s {
			break
		}
		s = next
	}

	s = strings.NewReplacer(
		"|", " ", "–", " ", "—", " ", "/", " ",
		"[", " ", "]", " ", "(", " ", ")", " ",
		"【", " ", "】", " ", "《", " ", "》", " ",
		"「", " ", "」", " ", "『", " ", "』", " ",
		"〖", " ", "〗", " ",
	).Replace(s)
	s = classifierMultiSpaceRe.ReplaceAllString(strings.TrimSpace(s), " ")

	words := strings.Fields(s)
	deduped := make([]string, 0, len(words))
	for _, w := range words {
		if len(deduped) > 0 && strings.EqualFold(deduped[len(deduped)-1], w) {
			continue
		}
		deduped = append(deduped, w)
		n := len(deduped)
		if n >= 4 && strings.EqualFold(deduped[n-4], deduped[n-2]) && strings.EqualFold(deduped[n-3], deduped[n-1]) {
			deduped = deduped[:n-2]
		}
	}
	return strings.Join(deduped, " ")
}

func parseStoryDescription(rawDesc, rawTitle, author string) parsedDescription {
	var rawHashtags []string
	seenHash := make(map[string]bool)
	collectHashes := func(txt string) {
		for _, m := range hashtagExtractRegex.FindAllStringSubmatch(textOrEmpty(txt), -1) {
			if len(m) >= 2 {
				tok := strings.TrimSpace(m[1])
				key := strings.ToLower(tok)
				if tok != "" && !seenHash[key] {
					seenHash[key] = true
					rawHashtags = append(rawHashtags, tok)
				}
			}
		}
	}
	collectHashes(rawTitle)
	collectHashes(rawDesc)

	trimmed := strings.TrimSpace(rawDesc)
	if trimmed == "" {
		return parsedDescription{rawHashtags: rawHashtags}
	}

	lines := strings.Split(strings.ReplaceAll(trimmed, "\r\n", "\n"), "\n")
	explicitGenreTokens := make([]string, 0, 6)
	seenGenreToken := make(map[string]bool)
	synopsisLines := make([]string, 0, len(lines))
	seenSynopsisLine := make(map[string]bool)
	extractedAuthors := make([]string, 0, 3)
	seenAuthors := make(map[string]bool)

	recordAuthorCandidate := func(val string) {
		for _, part := range strings.FieldsFunc(val, func(r rune) bool {
			return r == '|' || r == ',' || r == '/' || r == ';'
		}) {
			clean := strings.TrimSpace(hashtagExtractRegex.ReplaceAllString(part, " "))
			clean = strings.TrimSpace(classifierMultiSpaceRe.ReplaceAllString(clean, " "))
			if clean == "" || len([]rune(clean)) > 50 {
				continue
			}
			key := normalizeCollapsedKey(clean)
			if key != "" && !seenAuthors[key] {
				seenAuthors[key] = true
				extractedAuthors = append(extractedAuthors, clean)
			}
		}
	}

	if strings.TrimSpace(author) != "" {
		seenAuthors[normalizeCollapsedKey(author)] = true
	}

	inBoilerplate := false

	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" || separatorLineRe.MatchString(line) {
			continue
		}

		// Drop timestamped chapter-index lines (e.g. "00:00 Tập 1", "12:34 Chương 5")
		if chapterIndexLineRe.MatchString(line) {
			continue
		}

		// Strip URLs, emails, handles, timestamps
		line = urlStripRegex.ReplaceAllString(line, " ")
		line = emailStripRegex.ReplaceAllString(line, " ")
		line = handleStripRegex.ReplaceAllString(line, " ")
		line = timestampRegex.ReplaceAllString(line, " ")
		line = strings.TrimSpace(classifierMultiSpaceRe.ReplaceAllString(line, " "))
		if line == "" {
			continue
		}

		// Capture author/narrator metadata lines BEFORE skipping them so extracted names are blocked from becoming tags
		if authVal, isAuthLine := extractAfterPrefix(line, []string{"tác giả", "tac gia", "author", "kênh", "kenh", "channel", "giọng đọc", "giong doc", "mc"}); isAuthLine {
			if authVal != "" {
				recordAuthorCandidate(authVal)
			}
			continue
		}

		lineAscii := strings.TrimSpace(RemoveVietnameseAccents(line))

		// Always capture explicit genre declaration lines even inside/after boilerplate
		if afterColon, isGenreLine := extractAfterPrefix(line, []string{
			"thể loại", "the loai", "thuộc thể loại", "thuoc the loai",
			"loại truyện", "loai truyen", "danh mục", "danh muc",
			"chủ đề", "chu de", "lưu phái", "luu phai", "hệ phái", "he phai",
			"bối cảnh", "boi canh", "genre", "genres",
		}); isGenreLine {
			inBoilerplate = false
			blocked := append([]string{author}, extractedAuthors...)
			parts := strings.FieldsFunc(afterColon, func(r rune) bool {
				return r == '|' || r == ',' || r == '/' || r == ';'
			})
			for _, p := range parts {
				cleanPart := strings.TrimSpace(hashtagExtractRegex.ReplaceAllString(p, " "))
				cleanPart = strings.TrimSpace(classifierMultiSpaceRe.ReplaceAllString(cleanPart, " "))
				if cleanPart == "" {
					continue
				}
				key := normalizeCollapsedKey(cleanPart)
				if key == "" || seenGenreToken[key] || isSpamOrMetaTag(cleanPart, FormatSlug(cleanPart), key, blocked...) {
					continue
				}
				seenGenreToken[key] = true
				explicitGenreTokens = append(explicitGenreTokens, cleanPart)
			}
			continue
		}

		// Exit boilerplate when an explicit story synopsis header appears
		if afterIntro, isIntro := extractAfterPrefix(line, []string{"giới thiệu truyện", "gioi thieu truyen", "nội dung truyện", "noi dung truyen", "văn án", "van an", "tóm tắt nội dung", "tom tat noi dung"}); isIntro {
			inBoilerplate = false
			if afterIntro != "" {
				line = afterIntro
				lineAscii = strings.TrimSpace(RemoveVietnameseAccents(line))
			} else {
				continue
			}
		}

		// Multi-line boilerplate / cross-promo cutoff sections
		if isBoilerplateHeader(lineAscii) {
			inBoilerplate = true
			continue
		}
		if inBoilerplate {
			continue
		}

		// Drop single-line metadata / promo noise
		if isNoiseMetadataLine(lineAscii) {
			continue
		}

		noHash := strings.TrimSpace(hashtagExtractRegex.ReplaceAllString(line, " "))
		noHash = strings.TrimSpace(strings.NewReplacer("|", " ", "•", " ").Replace(noHash))
		noHash = strings.TrimSpace(classifierMultiSpaceRe.ReplaceAllString(noHash, " "))
		if noHash == "" || separatorLineRe.MatchString(noHash) {
			continue
		}

		noHashAscii := strings.TrimSpace(RemoveVietnameseAccents(noHash))
		words := strings.Fields(noHash)
		if len(words) <= 5 {
			if shortSeoFillerRe.MatchString(noHash) || shortSeoFillerRe.MatchString(noHashAscii) {
				continue
			}
			if len(lines) >= 3 && strings.HasPrefix(noHashAscii, "truyen ") {
				continue
			}
		}

		if seenAuthors[normalizeCollapsedKey(noHash)] && len(words) <= 4 {
			continue
		}

		dedupeKey := strings.ToLower(noHashAscii)
		if dedupeKey == "" || seenSynopsisLine[dedupeKey] {
			continue
		}
		seenSynopsisLine[dedupeKey] = true
		synopsisLines = append(synopsisLines, noHash)
	}

	synopsis := strings.Join(synopsisLines, "\n")
	synRunes := []rune(synopsis)
	head := synopsis
	tail := ""
	if len(synRunes) > 600 {
		head = string(synRunes[:600])
		tail = string(synRunes[600:])
	}

	return parsedDescription{
		explicitGenres:   strings.Join(explicitGenreTokens, " | "),
		cleanedHead:      head,
		cleanedTail:      tail,
		rawHashtags:      rawHashtags,
		extractedAuthors: extractedAuthors,
	}
}

func textOrEmpty(s string) string {
	return s
}

func extractAfterPrefix(line string, prefixes []string) (string, bool) {
	lower := strings.ToLower(strings.TrimSpace(line))
	lowerAscii := RemoveVietnameseAccents(lower)
	for _, p := range prefixes {
		pAscii := RemoveVietnameseAccents(p)
		if strings.HasPrefix(lower, p) || strings.HasPrefix(lowerAscii, pAscii) {
			if idx := strings.Index(line, ":"); idx != -1 && idx <= len(p)+14 {
				return strings.TrimSpace(line[idx+1:]), true
			}
			if strings.TrimSpace(lowerAscii) == pAscii {
				return "", true
			}
		}
	}
	return "", false
}

func isBoilerplateHeader(lineAscii string) bool {
	markers := []string{
		"luu y ve noi dung", "thong tin va tuyen bo", "tuyen bo mien tru",
		"mien tru trach nhiem", "ban quyen", "copyright", "disclaimer",
		"fair use", "section 107", "tong hop tags", "tong hop tag",
		"tu khoa tim kiem", "danh sach phat", "playlist",
		"ung ho kenh", "dang ky kenh", "theo doi kenh",
		"lien he quang cao", "lien he ban quyen", "gameplay do chinh chung toi",
		"thuoc dang :", "thuoc dang:", "xem them", "cac bo truyen khac",
		"truyen hay khac", "truyen cung kenh", "top truyen",
		"co the ban thich", "dung bo lo", "bo truyen lien quan",
		"nhung bo truyen", "nhac nen", "music by", "credits", "credit:",
		"muc dich giai tri", "moi tinh tiet deu la hu cau",
		"hinh anh duoc tao boi ai",
	}
	for _, m := range markers {
		if strings.Contains(lineAscii, m) {
			return true
		}
	}
	return false
}

func isNoiseMetadataLine(lineAscii string) bool {
	prefixes := []string{
		"ten :", "ten:", "ten truyen", "nguon :", "nguon:", "source",
		"link ", "link:", "tags:", "tag:", "tu khoa:", "keywords:",
		"facebook", "tiktok", "youtube", "fanpage", "group", "donate", "stk", "momo",
	}
	for _, p := range prefixes {
		if strings.HasPrefix(lineAscii, p) {
			return true
		}
	}
	singleNoiseMarkers := []string{
		"chuc cac ban nghe truyen", "cam on cac ban da nghe", "cam on cac ban",
		"bam dang ky", "dung quen like", "bat chuong",
		"moi y kien dong gop", "binh luan ben duoi",
		"hinh anh minh hoa", "truc tiep choi va ghi hinh",
	}
	for _, m := range singleNoiseMarkers {
		if strings.Contains(lineAscii, m) {
			return true
		}
	}
	return false
}

func normalizeCollapsedKey(raw string) string {
	cleaned := strings.TrimSpace(strings.TrimPrefix(raw, "#"))
	if cleaned == "" {
		return ""
	}
	ascii := RemoveVietnameseAccents(strings.ToLower(cleaned))
	var b strings.Builder
	b.Grow(len(ascii))
	for _, r := range ascii {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func isUnspacedCompound(name string) bool {
	if strings.ContainsAny(name, " -_/") {
		return false
	}
	if len([]rune(name)) <= 9 {
		return false
	}
	ascii := RemoveVietnameseAccents(strings.ToLower(name))
	if _, isCanon := hashtagCanonicalMap[ascii]; isCanon {
		return false
	}
	return true
}

func isSpamOrMetaTag(raw, slug, collapsed string, authors ...string) bool {
	if collapsed == "" {
		collapsed = normalizeCollapsedKey(raw)
	}
	if collapsed == "" || len([]rune(collapsed)) < 2 {
		return true
	}
	if slug == "" {
		slug = FormatSlug(raw)
	}
	if spamCollapsedKeys[collapsed] || spamCollapsedKeys[strings.ReplaceAll(slug, "-", "")] {
		return true
	}

	allDigits := true
	for _, r := range collapsed {
		if !unicode.IsDigit(r) {
			allDigits = false
			break
		}
	}
	if allDigits {
		return true
	}

	for _, sub := range spamSubstrings {
		if strings.Contains(collapsed, sub) {
			return true
		}
	}

	for _, author := range authors {
		trimmedAuthor := strings.TrimSpace(author)
		if trimmedAuthor == "" {
			continue
		}
		authorCollapsed := normalizeCollapsedKey(trimmedAuthor)
		if authorCollapsed == "" {
			continue
		}
		if collapsed == authorCollapsed {
			return true
		}
		if _, isCanon := hashtagCanonicalMap[collapsed]; !isCanon {
			if len(authorCollapsed) >= 5 && strings.Contains(collapsed, authorCollapsed) {
				return true
			}
		}
	}
	return false
}

func resolveCanonicalTagName(raw string) (string, bool) {
	collapsed := normalizeCollapsedKey(raw)
	if collapsed == "" || isSpamOrMetaTag(raw, FormatSlug(raw), collapsed) {
		return "", false
	}
	if canon, ok := hashtagCanonicalMap[collapsed]; ok {
		return canon, true
	}

	trimmed := collapsed
	changed := true
	for changed {
		changed = false
		for _, pre := range tagWrapperPrefixes {
			if strings.HasPrefix(trimmed, pre) && len(trimmed) > len(pre)+2 {
				trimmed = strings.TrimPrefix(trimmed, pre)
				changed = true
			}
		}
		for _, suf := range tagWrapperSuffixes {
			if strings.HasSuffix(trimmed, suf) && len(trimmed) > len(suf)+2 {
				trimmed = strings.TrimSuffix(trimmed, suf)
				changed = true
			}
		}
	}
	if trimmed != "" {
		if canon, ok := hashtagCanonicalMap[trimmed]; ok {
			return canon, true
		}
	}
	return "", false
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

	for _, cat := range dbCategories {
		catNameLower := strings.ToLower(strings.TrimSpace(cat.Name))
		if catNameLower != "" {
			if sc := scorePhraseAcrossFields(fields, weightedTerm{
				Phrase:        catNameLower,
				Weight:        4.0,
				RequireBounds: len([]rune(catNameLower)) <= 5,
				CheckNegation: true,
			}); sc > 0 {
				catScores[cat.ID] += sc
				catReasons[cat.ID] = append(catReasons[cat.ID], "Khớp tên thể loại \""+cat.Name+"\"")
			}
		}
		slugWords := strings.ReplaceAll(strings.TrimSpace(cat.Slug), "-", " ")
		if slugWords != "" && RemoveVietnameseAccents(catNameLower) != slugWords && catScores[cat.ID] == 0 {
			if sc := scorePhraseAcrossFields(fields, weightedTerm{
				Phrase:        slugWords,
				Weight:        3.2,
				RequireBounds: len([]rune(slugWords)) <= 5,
				CheckNegation: true,
			}); sc > 0 {
				catScores[cat.ID] += sc
			}
		}
	}

	for _, rule := range categoryRules {
		targetCat, found := findCategoryByRule(dbCategories, rule)
		if !found {
			continue
		}
		var ruleScore float64
		var matchedTerms []string
		for _, f := range fields {
			if f.lower == "" {
				continue
			}
			var fieldMatches []float64
			for _, term := range rule.Terms {
				if sc := scorePhraseInField(f, term, false); sc > 0 {
					fieldMatches = append(fieldMatches, sc)
					if len(matchedTerms) < 3 {
						matchedTerms = append(matchedTerms, term.Phrase)
					}
				}
			}
			if len(fieldMatches) > 0 {
				sort.Slice(fieldMatches, func(i, j int) bool { return fieldMatches[i] > fieldMatches[j] })
				ruleScore += fieldMatches[0]
				if len(fieldMatches) > 1 {
					ruleScore += fieldMatches[1] * 0.25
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

// scoreRuleAcrossFields computes diminishing-returns score across fields (max best + 0.25*secondBest per field).
func scoreRuleAcrossFields(fields []preparedField, ruleCheckNegation bool, terms []weightedTerm) float64 {
	var total float64
	for _, f := range fields {
		if f.lower == "" {
			continue
		}
		var matches []float64
		for _, term := range terms {
			if sc := scorePhraseInField(f, term, ruleCheckNegation); sc > 0 {
				matches = append(matches, sc)
			}
		}
		if len(matches) == 0 {
			continue
		}
		sort.Slice(matches, func(i, j int) bool { return matches[i] > matches[j] })
		total += matches[0]
		if len(matches) > 1 {
			total += matches[1] * 0.25
		}
	}
	return total
}

func scorePhraseAcrossFields(fields []preparedField, term weightedTerm) float64 {
	var total float64
	for _, f := range fields {
		total += scorePhraseInField(f, term, false)
	}
	return total
}

func scorePhraseInField(f preparedField, term weightedTerm, ruleCheckNegation bool) float64 {
	if f.lower == "" {
		return 0
	}
	phraseLower := strings.ToLower(strings.TrimSpace(term.Phrase))
	if phraseLower == "" {
		return 0
	}
	phraseAscii := RemoveVietnameseAccents(phraseLower)
	needBounds := term.RequireBounds || len([]rune(phraseAscii)) <= 4
	checkNeg := term.CheckNegation || ruleCheckNegation

	if containsPhraseGuarded(f.lower, phraseLower, needBounds, checkNeg) {
		return term.Weight * f.weight
	}
	if !term.ExactAccent && phraseAscii != "" && containsPhraseGuarded(f.ascii, phraseAscii, needBounds, checkNeg) {
		return term.Weight * f.weight * 0.85
	}
	return 0
}

func containsPhraseGuarded(haystack, needle string, requireBounds, checkNegation bool) bool {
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
		boundsOk := !requireBounds || hasWordBoundary(haystack, absStart, absEnd)
		negOk := !checkNegation || !hasNegationBefore(haystack, absStart)
		if boundsOk && negOk {
			return true
		}
		idx = absStart + len(needle)
		if idx >= len(haystack) {
			return false
		}
	}
}

func hasNegationBefore(s string, startByte int) bool {
	if startByte <= 0 {
		return false
	}
	prefix := s[:startByte]
	runes := []rune(prefix)
	if len(runes) > 36 {
		runes = runes[len(runes)-36:]
	}
	// Stop at the nearest clause delimiter working backwards
	cut := 0
	for i := len(runes) - 1; i >= 0; i-- {
		r := runes[i]
		if r == '.' || r == ',' || r == ';' || r == '!' || r == '?' || r == '\n' || r == ':' || r == '-' || r == '(' || r == '[' {
			cut = i + 1
			break
		}
	}
	clause := strings.TrimSpace(RemoveVietnameseAccents(string(runes[cut:])))
	if clause == "" {
		return false
	}
	clause = classifierMultiSpaceRe.ReplaceAllString(clause, " ")
	for _, cue := range negationEndCues {
		if clause == cue || strings.HasSuffix(clause, " "+cue) {
			return true
		}
	}
	return false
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
