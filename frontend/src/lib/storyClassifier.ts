import { Category, Tag } from '@/types';
import { slugifyVietnamese } from '@/lib/slug';

export const MIN_AUTO_TAGS = 3;
export const TARGET_AUTO_TAGS = 6;
export const MAX_AUTO_TAGS = 8;

export interface ClassifyStoryInput {
  title: string;
  description?: string;
  author?: string;
  keywords?: string[];
  durationSeconds?: number;
  existingTags?: string[];
}

export interface SuggestedTagItem {
  id?: number;
  name: string;
  slug: string;
  isNew: boolean;
  score?: number;
}

export interface StoryClassificationResult {
  categoryId: number;
  categoryName: string;
  categorySlug: string;
  categoryConfidence: number;
  reasons?: string[];
  tags: SuggestedTagItem[];
}

interface WeightedTerm {
  phrase: string;
  weight: number;
  requireBounds?: boolean;
  checkNegation?: boolean;
}

interface CategoryRule {
  targetSlugs: string[];
  targetNames: string[];
  terms: WeightedTerm[];
}

interface TagRule {
  name: string;
  base: number;
  checkNegation?: boolean;
  terms: WeightedTerm[];
}

interface PreparedField {
  lower: string;
  ascii: string;
  weight: number;
}

interface ParsedDescription {
  explicitGenres: string;
  cleanedHead: string;
  cleanedTail: string;
  rawHashtags: string[];
  extractedAuthors: string[];
}

const NEGATION_END_CUES = [
  'khong', 'khong co', 'khong phai', 'khong can', 'khong dung',
  'khong choi', 'khong muon', 'khong he', 'khong he co', 'chua co',
  'phi', 'vo', 'mien', 'tu choi', 'noi khong voi', 'loai bo',
  'khong co yeu to', 'khong co chi tiet',
];

const SPAM_COLLAPSED_KEYS = new Set([
  'youtube', 'shorts', 'short', 'fyp', 'viral', 'trending', 'xuhuong',
  'subscribe', 'dangky', 'like', 'share', 'follow', 'video', 'podcast',
  'podcastviet', 'radio', 'relax', 'sleep', 'nhacthugian', 'asmr', 'top1',
  'hd', '4k', 'vietsub', 'thuyetminh', 'official', 'channel', 'kenh',
  'studio', 'media', 'tv', 'audio', 'audiobook', 'sachaudio', 'gameplay',
  'game', 'full', 'fullbo', 'tronbo', 'fulltronbo', 'banfull',
  'fulltap', 'fullchuong', 'phancuoi', 'tapcuoi',
  'hoanthanh', 'hoanket', 'end', 'khongquangcao', 'noads',
  'haynhat', 'moinhat', 'cuchay', 'sieuhay', 'hot', 'top',
  'review', 'reviewtruyen', 'reviewtruyenhay', 'reviewphim',
  'reviewanime', 'reviewmanga', 'reviewmanhua', 'tomtat', 'tomtattruyen',
  'tomtatphim', 'truyentonghop', 'truyenfull', 'truyenhay', 'truyenmoi',
  'truyenaudio', 'audiotruyen', 'nghetruyen', 'doctruyen', 'truyendoc',
  'nghetruyendemkhuya', 'doctruyendemkhuya', 'metruyen', 'goctruyen',
  'giongdoc', 'giongdocai', 'truyenconvert', 'convert',
  'truyentranh', 'truyenchu', 'kechuyen', 'chuyendemkhuya', 'truyenke',
  'truyendai', 'tonghop', 'tonghoptags', 'manhua', 'manhwa', 'manga',
  'anime', 'bachngocsach', 'sieuphamcaydem', 'audiodai', 'tren1000chuong',
  'truyen', 'tapmoi', 'chuongmoi', 'wavelink', 'wavelinkaudio',
]);

const SPAM_SUBSTRINGS = [
  'review', 'tomtat', 'truyentonghop', 'truyenfull', 'truyenhay', 'truyenmoi',
  'truyenaudio', 'audiotruyen', 'nghetruyen', 'doctruyen', 'truyendoc',
  'truyentranh', 'truyenchu', 'truyenconvert', 'audiobook', 'subscribe',
  'dangky', 'official', 'channel', 'khongquangcao', 'noads', 'giongdoc',
  'metruyen', 'goctruyen', 'banfull', 'fulltap', 'fullchuong',
];

const HASHTAG_CANONICAL_MAP: Record<string, string> = {
  tienhiep: 'Tiên Hiệp', tutien: 'Tu Tiên', tuchan: 'Tu Tiên',
  kiemhiep: 'Kiếm Hiệp', vohiep: 'Kiếm Hiệp',
  huyenhuyen: 'Huyền Huyễn', huyenao: 'Huyền Huyễn',
  xuyenkhong: 'Xuyên Không', xuyenviet: 'Xuyên Không',
  xuyennhanh: 'Xuyên Nhanh', khoaixuyen: 'Xuyên Nhanh', nhanhxuyen: 'Xuyên Nhanh',
  xuyenthu: 'Xuyên Thư', xuyensach: 'Xuyên Thư', phanxuyen: 'Phản Xuyên',
  trongsinh: 'Trọng Sinh', trungsinh: 'Trọng Sinh', taisinh: 'Trọng Sinh',
  chuyensinh: 'Chuyển Sinh', dauthai: 'Chuyển Sinh', isekai: 'Chuyển Sinh',
  digioi: 'Dị Giới', dithe: 'Dị Giới',
  dothi: 'Đô Thị', dothitutien: 'Đô Thị Tu Tiên',
  kinhdi: 'Kinh Dị', truyenma: 'Truyện Ma', linhdi: 'Linh Dị',
  quytacquaidam: 'Quy Tắc Quái Đàm', quaidam: 'Quy Tắc Quái Đàm',
  tamlinh: 'Tâm Linh', tromo: 'Trộm Mộ', daomo: 'Trộm Mộ',
  huyenhoc: 'Huyền Học', phongthuy: 'Huyền Học',
  matthe: 'Mạt Thế', tanthe: 'Mạt Thế',
  tanthetaisinh: 'Tận Thế Tái Sinh', matthetrongsinh: 'Tận Thế Tái Sinh',
  tichtruvattu: 'Tích Trữ Vật Tư', thientai: 'Thiên Tai',
  sinhton: 'Sinh Tồn', causinh: 'Sinh Tồn',
  khoahuyen: 'Khoa Huyễn', tinhte: 'Khoa Huyễn', cogiap: 'Khoa Huyễn', cyberpunk: 'Khoa Huyễn',
  vongdu: 'Võng Du', gameonline: 'Võng Du', thucteao: 'Võng Du',
  esports: 'Esports', thethaodientu: 'Esports',
  dinang: 'Dị Năng', sieunangluc: 'Dị Năng',
  trinhtham: 'Trinh Thám', phaan: 'Trinh Thám',
  ngontinh: 'Ngôn Tình', dammy: 'Đam Mỹ', boylove: 'Đam Mỹ', bachhop: 'Bách Hợp', girllove: 'Bách Hợp',
  cungdau: 'Cung Đấu', giadau: 'Gia Đấu', trachdau: 'Gia Đấu',
  lichsu: 'Lịch Sử Quân Sự', quansu: 'Lịch Sử Quân Sự', lichsuquansu: 'Lịch Sử Quân Sự', tamquoc: 'Lịch Sử Quân Sự',
  dongnhan: 'Đồng Nhân', dauladailuc: 'Đồng Nhân', dauphathuongkhung: 'Đồng Nhân',
  sololeveling: 'Đồng Nhân', chuthuathoichien: 'Đồng Nhân', dietquy: 'Đồng Nhân',
  kyhuyen: 'Kỳ Huyễn', tayhuyen: 'Kỳ Huyễn', maphap: 'Kỳ Huyễn',
  hethong: 'Hệ Thống', diemanh: 'Điểm Danh', diemdanh: 'Điểm Danh', kyten: 'Điểm Danh',
  khonggiantuythan: 'Không Gian Tùy Thân', tuythankhonggian: 'Không Gian Tùy Thân',
  tienhoavohan: 'Tiến Hóa Vô Hạn',
  tramlambaokich: 'Trăm Lần Bạo Kích', tramlanbaokich: 'Trăm Lần Bạo Kích',
  vanlanbaokich: 'Trăm Lần Bạo Kích', vanlanhoantra: 'Trăm Lần Bạo Kích',
  tramlanhoantra: 'Trăm Lần Bạo Kích', hoantragapboi: 'Trăm Lần Bạo Kích',
  toandanchuyenchuc: 'Toàn Dân Chuyển Chức', chuyenchuc: 'Toàn Dân Chuyển Chức',
  lanhchua: 'Lãnh Chúa Chiến Tranh', lanhchuachientranh: 'Lãnh Chúa Chiến Tranh',
  nuoithucung: 'Nuôi Thú Cưng', nguthu: 'Nuôi Thú Cưng',
  datudaphuc: 'Đa Tử Đa Phúc', linhkhikhoiphuc: 'Linh Khí Khôi Phục',
  toancaocaovo: 'Toàn Cầu Cao Võ', caovo: 'Toàn Cầu Cao Võ',
  honghoang: 'Hồng Hoang', phongthan: 'Hồng Hoang',
  nhatthuoctinh: 'Nhặt Thuộc Tính', gialapnhansinh: 'Giả Lập Nhân Sinh',
  quocvan: 'Quốc Vận', khivan: 'Quốc Vận',
  vohanluu: 'Vô Hạn Lưu', phoban: 'Phó Bản', bicanh: 'Phó Bản',
  chuthienvangioi: 'Chư Thiên Vạn Giới', chuthien: 'Chư Thiên Vạn Giới', vangioi: 'Chư Thiên Vạn Giới',
  doctam: 'Đọc Tâm',
  tongmon: 'Tông Môn', xaydungtongmon: 'Tông Môn',
  luyendan: 'Luyện Đan', dandao: 'Luyện Đan',
  kiemtu: 'Kiếm Tu', kiemdao: 'Kiếm Tu',
  truongsinh: 'Trường Sinh', battu: 'Trường Sinh',
  madao: 'Ma Đạo', mamon: 'Ma Đạo',
  daolu: 'Đạo Lữ', nude: 'Nữ Đế',
  gioigiaitri: 'Giới Giải Trí', showbiz: 'Giới Giải Trí', giaitri: 'Giới Giải Trí',
  thuongchien: 'Thương Chiến', thuongtruong: 'Thương Chiến',
  quantruong: 'Quan Trường', niendai: 'Niên Đại', thapnien: 'Niên Đại',
  haomon: 'Hào Môn', thany: 'Thần Y', chienthan: 'Chiến Thần',
  manhbao: 'Manh Bảo', hocduong: 'Học Đường',
  codai: 'Cổ Đại', cotrang: 'Cổ Đại',
  dienvan: 'Điền Văn', lamruong: 'Điền Văn', chungdien: 'Điền Văn',
  thuthe: 'Thú Thế', tongtai: 'Tổng Tài', thanhao: 'Thần Hào', ore: 'Ở Rể',
  vodich: 'Vô Địch Lưu', vodichluu: 'Vô Địch Lưu', mancap: 'Vô Địch Lưu',
  caudao: 'Cẩu Đạo', ontrong: 'Cẩu Đạo', hacam: 'Hắc Ám',
  haucung: 'Hậu Cung', harem: 'Hậu Cung',
  donnuchinh: 'Đơn Nữ Chính', khongnuchinh: 'Không Nữ Chính', vocp: 'Không Nữ Chính',
  sangvan: 'Sảng Văn', vamat: 'Vả Mặt', thongminh: 'Thông Minh',
  phamnhanluu: 'Phàm Nhân Lưu', giaheoanho: 'Giả Heo Ăn Hổ', heoanthitho: 'Giả Heo Ăn Hổ',
  satphatquyetdoan: 'Sát Phạt Quyết Đoán',
  haihuoc: 'Hài Hước', haibua: 'Hài Bựa',
  ngotsung: 'Ngọt Sủng', nguoctam: 'Ngược Tâm', baothu: 'Báo Thù',
  doansung: 'Đoàn Sủng', nucuong: 'Nữ Cường',
  phevatnghichtap: 'Phế Vật Nghịch Tập', nghichtap: 'Phế Vật Nghịch Tập',
  phanphai: 'Phản Phái', laoluc: 'Lão Lục',
  sachnoi: 'Sách Nói', truyenngan: 'Truyện Ngắn', doanvan: 'Truyện Ngắn',
  tiendonhanh: 'Tiến Độ Nhanh',
};

const TAG_WRAPPER_PREFIXES = ['truyen', 'audio', 'nghe', 'doc', 'bo'];
const TAG_WRAPPER_SUFFIXES = ['haynhat', 'fullbo', 'tronbo', 'truyen', 'audio', 'hay', 'moi', 'full', '2028', '2027', '2026', '2025', '2024', '2023'];

const CATEGORY_RULES: CategoryRule[] = [
  {
    targetSlugs: ['tien-hiep'],
    targetNames: ['Tiên Hiệp'],
    terms: [
      { phrase: 'tiên hiệp', weight: 5.0 }, { phrase: 'tu tiên', weight: 4.2 },
      { phrase: 'tu chân', weight: 4.0 }, { phrase: 'phi thăng', weight: 3.5 },
      { phrase: 'kim đan', weight: 2.5 }, { phrase: 'nguyên anh', weight: 2.5 },
      { phrase: 'luyện khí', weight: 2.5 }, { phrase: 'hóa thần', weight: 2.5 },
      { phrase: 'độ kiếp', weight: 2.5 }, { phrase: 'trường sinh', weight: 2.4 },
      { phrase: 'tông môn', weight: 2.2 },
    ],
  },
  {
    targetSlugs: ['kiem-hiep'],
    targetNames: ['Kiếm Hiệp'],
    terms: [
      { phrase: 'kiếm hiệp', weight: 5.0 }, { phrase: 'võ hiệp', weight: 4.5 },
      { phrase: 'giang hồ', weight: 3.5 }, { phrase: 'võ lâm', weight: 3.5 },
      { phrase: 'kim dung', weight: 3.8 }, { phrase: 'cổ long', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['huyen-huyen'],
    targetNames: ['Huyền Huyễn'],
    terms: [
      { phrase: 'huyền huyễn', weight: 5.0 }, { phrase: 'huyền ảo', weight: 3.2 },
      { phrase: 'đấu khí', weight: 3.5 }, { phrase: 'đấu la', weight: 3.2 },
      { phrase: 'đấu phá', weight: 3.2 }, { phrase: 'võ hồn', weight: 3.0 },
      { phrase: 'hồn hoàn', weight: 2.8 }, { phrase: 'huyết mạch', weight: 2.6 },
      { phrase: 'thánh vực', weight: 2.4 }, { phrase: 'đế cảnh', weight: 2.4 },
      { phrase: 'chư thiên', weight: 2.4 }, { phrase: 'vạn giới', weight: 2.4 },
      { phrase: 'tu luyện', weight: 2.2 },
    ],
  },
  {
    targetSlugs: ['xuyen-nhanh'],
    targetNames: ['Xuyên Nhanh'],
    terms: [
      { phrase: 'xuyên nhanh', weight: 5.5 }, { phrase: 'khoái xuyên', weight: 5.2 },
      { phrase: 'nhanh xuyên', weight: 4.8 },
    ],
  },
  {
    targetSlugs: ['xuyen-khong'],
    targetNames: ['Xuyên Không'],
    terms: [
      { phrase: 'xuyên không', weight: 5.0 }, { phrase: 'xuyên việt', weight: 4.5 },
      { phrase: 'xuyên thư', weight: 4.2 }, { phrase: 'xuyên sách', weight: 4.2 },
      { phrase: 'xuyên thành', weight: 3.5 }, { phrase: 'phản xuyên', weight: 4.0 },
    ],
  },
  {
    targetSlugs: ['he-thong'],
    targetNames: ['Hệ Thống'],
    terms: [
      { phrase: 'hệ thống', weight: 4.6, checkNegation: true },
      { phrase: 'điểm danh', weight: 3.6 }, { phrase: 'ký tên', weight: 3.4 },
      { phrase: 'trăm lần bạo kích', weight: 3.8 }, { phrase: 'vạn lần hoàn trả', weight: 3.6 },
      { phrase: 'đa tử đa phúc', weight: 3.4 }, { phrase: 'nhặt thuộc tính', weight: 3.2 },
    ],
  },
  {
    targetSlugs: ['trong-sinh'],
    targetNames: ['Trọng Sinh'],
    terms: [
      { phrase: 'trọng sinh', weight: 5.0 }, { phrase: 'tái sinh', weight: 4.0 },
      { phrase: 'trùng sinh', weight: 4.8 }, { phrase: 'chuyển sinh', weight: 4.2 },
      { phrase: 'sống lại', weight: 3.5 },
    ],
  },
  {
    targetSlugs: ['do-thi'],
    targetNames: ['Đô Thị'],
    terms: [
      { phrase: 'đô thị', weight: 4.6 }, { phrase: 'thương trường', weight: 3.2 },
      { phrase: 'thương chiến', weight: 3.2 }, { phrase: 'hào môn', weight: 3.6 },
      { phrase: 'tổng tài', weight: 3.5 }, { phrase: 'thần hào', weight: 4.0 },
      { phrase: 'ở rể', weight: 3.8 }, { phrase: 'ngôn tình', weight: 3.2, checkNegation: true },
      { phrase: 'quan trường', weight: 3.4 }, { phrase: 'giới giải trí', weight: 3.4 },
      { phrase: 'làng giải trí', weight: 3.4 }, { phrase: 'showbiz', weight: 3.2, requireBounds: true },
      { phrase: 'minh tinh', weight: 2.8 }, { phrase: 'ảnh đế', weight: 2.8 },
      { phrase: 'niên đại', weight: 2.8 },
    ],
  },
  {
    targetSlugs: ['mat-the'],
    targetNames: ['Mạt Thế'],
    terms: [
      { phrase: 'mạt thế', weight: 5.2 }, { phrase: 'tận thế', weight: 4.8 },
      { phrase: 'thây ma', weight: 4.2 }, { phrase: 'tang thi', weight: 4.2 },
      { phrase: 'zombie', weight: 4.0, requireBounds: true },
      { phrase: 'kỷ băng hà', weight: 4.2 }, { phrase: 'tận thế băng hà', weight: 4.5 },
      { phrase: 'băng hà tận thế', weight: 4.5 }, { phrase: 'khu tị nạn', weight: 3.4 },
      { phrase: 'căn cứ tị nạn', weight: 3.6 }, { phrase: 'sinh tồn tận thế', weight: 4.0 },
      { phrase: 'sinh tồn mạt thế', weight: 4.0 }, { phrase: 'tích trữ vật tư', weight: 3.0 },
    ],
  },
  {
    targetSlugs: ['vong-du'],
    targetNames: ['Võng Du'],
    terms: [
      { phrase: 'võng du', weight: 5.2 }, { phrase: 'game online', weight: 4.5 },
      { phrase: 'thực tế ảo', weight: 4.0 }, { phrase: 'toàn dân chuyển chức', weight: 4.4 },
      { phrase: 'chuyển chức', weight: 3.5 }, { phrase: 'esports', weight: 3.2, requireBounds: true },
    ],
  },
  {
    targetSlugs: ['di-nang'],
    targetNames: ['Dị Năng'],
    terms: [
      { phrase: 'dị năng', weight: 5.0 }, { phrase: 'siêu năng lực', weight: 4.5 },
      { phrase: 'thức tỉnh dị năng', weight: 4.2 },
      { phrase: 'linh khí khôi phục', weight: 3.6 }, { phrase: 'cao võ', weight: 3.4 },
    ],
  },
  {
    targetSlugs: ['vo-dich'],
    targetNames: ['Vô Địch Lưu'],
    terms: [
      { phrase: 'vô địch lưu', weight: 5.2, checkNegation: true },
      { phrase: 'vô địch', weight: 3.4, checkNegation: true },
      { phrase: 'mãn cấp', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['sang-van'],
    targetNames: ['Sảng Văn'],
    terms: [
      { phrase: 'sảng văn', weight: 5.0, checkNegation: true },
      { phrase: 'vả mặt', weight: 3.6 }, { phrase: 'giả heo ăn hổ', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['lich-su-quan-su'],
    targetNames: ['Lịch Sử Quân Sự'],
    terms: [
      { phrase: 'lịch sử quân sự', weight: 5.5 }, { phrase: 'lịch sử', weight: 3.8 },
      { phrase: 'quân sự', weight: 4.2 }, { phrase: 'tam quốc', weight: 3.8 },
      { phrase: 'chiến tranh', weight: 3.0 }, { phrase: 'chiến trường', weight: 3.0 },
      { phrase: 'hoàng đế', weight: 3.4 }, { phrase: 'tướng quân', weight: 3.2 },
      { phrase: 'đại tướng', weight: 3.2 }, { phrase: 'binh pháp', weight: 3.2 },
      { phrase: 'triều đại', weight: 3.0 }, { phrase: 'đại hán', weight: 3.2 },
      { phrase: 'đại tống', weight: 3.2 }, { phrase: 'dân quốc', weight: 3.2 },
      { phrase: 'xưng đế', weight: 3.0 },
    ],
  },
  {
    targetSlugs: ['ma-kinh-di', 'linh-di', 'kinh-di'],
    targetNames: ['Linh Dị Ma Quái', 'Kinh Dị'],
    terms: [
      { phrase: 'linh dị ma quái', weight: 5.5 }, { phrase: 'linh dị', weight: 4.8 },
      { phrase: 'kinh dị', weight: 4.8 }, { phrase: 'truyện ma', weight: 5.0 },
      { phrase: 'nguyễn ngọc ngạn', weight: 5.2 }, { phrase: 'quy tắc quái đàm', weight: 4.6 },
      { phrase: 'huyền học', weight: 3.8 }, { phrase: 'trộm mộ', weight: 3.8 },
      { phrase: 'tâm linh', weight: 3.2 }, { phrase: 'trinh thám', weight: 3.2 },
    ],
  },
  {
    targetSlugs: ['dong-nhan'],
    targetNames: ['Đồng Nhân'],
    terms: [
      { phrase: 'đồng nhân', weight: 7.0 },
      { phrase: 'naruto', weight: 4.8, requireBounds: true },
      { phrase: 'one piece', weight: 4.8 },
      { phrase: 'marvel', weight: 4.8, requireBounds: true },
      { phrase: 'konoha', weight: 4.6, requireBounds: true },
      { phrase: 'hokage', weight: 4.8, requireBounds: true },
      { phrase: 'harry potter', weight: 4.8 },
      { phrase: 'dragon ball', weight: 4.8 },
      { phrase: 'solo leveling', weight: 4.6 },
      { phrase: 'đấu la đại lục', weight: 4.6 },
    ],
  },
  {
    targetSlugs: ['cung-dau'],
    targetNames: ['Cung Đấu Gia Đấu'],
    terms: [
      { phrase: 'cung đấu gia đấu', weight: 5.5 }, { phrase: 'cung đấu', weight: 5.0 },
      { phrase: 'gia đấu', weight: 4.8 }, { phrase: 'trạch đấu', weight: 4.5 },
    ],
  },
  {
    targetSlugs: ['khoa-huyen'],
    targetNames: ['Khoa Huyễn'],
    terms: [
      { phrase: 'khoa huyễn', weight: 5.2 }, { phrase: 'khoa học viễn tưởng', weight: 4.8 },
      { phrase: 'viễn tưởng', weight: 3.8 }, { phrase: 'cơ giáp', weight: 4.2 },
      { phrase: 'tinh tế chiến hạm', weight: 4.4 }, { phrase: 'thời đại tinh tế', weight: 4.4 },
      { phrase: 'đế quốc tinh tế', weight: 4.4 }, { phrase: 'tinh tế cơ giáp', weight: 4.4 },
      { phrase: 'tinh hải', weight: 3.4 }, { phrase: 'tinh cầu', weight: 3.4 },
      { phrase: 'phi thuyền', weight: 3.6 }, { phrase: 'trùng tộc', weight: 3.6 },
      { phrase: 'cyberpunk', weight: 3.8, requireBounds: true },
      { phrase: 'vũ trụ', weight: 3.0 }, { phrase: 'vô hạn lưu', weight: 4.2 },
    ],
  },
  {
    targetSlugs: ['di-gioi'],
    targetNames: ['Dị Giới'],
    terms: [
      { phrase: 'dị giới', weight: 5.0 }, { phrase: 'dị thế', weight: 4.2 },
    ],
  },
  {
    targetSlugs: ['ky-huyen'],
    targetNames: ['Kỳ Huyễn'],
    terms: [
      { phrase: 'kỳ huyễn', weight: 5.0 }, { phrase: 'tây huyễn', weight: 4.8 },
      { phrase: 'ma pháp', weight: 4.0 },
    ],
  },
];

const TAG_RULES: TagRule[] = [
  { name: 'Tiên Hiệp', base: 2.0, terms: [{ phrase: 'tiên hiệp', weight: 3.0 }, { phrase: 'phi thăng', weight: 2.0 }] },
  { name: 'Tu Tiên', base: 2.0, terms: [{ phrase: 'tu tiên', weight: 3.2 }, { phrase: 'tu chân', weight: 2.6 }, { phrase: 'tu sĩ', weight: 1.8 }, { phrase: 'tu vi', weight: 1.8 }, { phrase: 'luyện khí', weight: 2.0 }, { phrase: 'trúc cơ', weight: 2.0 }, { phrase: 'kim đan', weight: 2.0 }, { phrase: 'nguyên anh', weight: 2.0 }, { phrase: 'độ kiếp', weight: 2.0 }] },
  { name: 'Kiếm Hiệp', base: 2.0, terms: [{ phrase: 'kiếm hiệp', weight: 3.0 }, { phrase: 'võ hiệp', weight: 2.8 }, { phrase: 'giang hồ', weight: 2.2 }, { phrase: 'võ lâm', weight: 2.2 }] },
  { name: 'Huyền Huyễn', base: 2.0, terms: [{ phrase: 'huyền huyễn', weight: 3.0 }, { phrase: 'huyền ảo', weight: 2.4 }, { phrase: 'đấu khí', weight: 2.2 }, { phrase: 'võ hồn', weight: 2.2 }, { phrase: 'huyết mạch', weight: 2.0 }, { phrase: 'thánh vực', weight: 2.0 }] },
  { name: 'Xuyên Không', base: 2.0, terms: [{ phrase: 'xuyên không', weight: 3.0 }, { phrase: 'xuyên việt', weight: 2.5 }, { phrase: 'xuyên qua dị giới', weight: 2.4 }, { phrase: 'xuyên tới dị giới', weight: 2.4 }] },
  { name: 'Xuyên Nhanh', base: 2.0, terms: [{ phrase: 'xuyên nhanh', weight: 3.2 }, { phrase: 'khoái xuyên', weight: 3.0 }, { phrase: 'nhanh xuyên', weight: 2.8 }] },
  { name: 'Dị Giới', base: 2.3, terms: [{ phrase: 'dị giới', weight: 3.6 }, { phrase: 'dị thế', weight: 2.8 }, { phrase: 'xuyên qua dị giới', weight: 2.4 }, { phrase: 'xuyên tới dị giới', weight: 2.4 }] },
  { name: 'Xuyên Thư', base: 2.2, terms: [{ phrase: 'xuyên thư', weight: 3.4 }, { phrase: 'xuyên sách', weight: 3.2 }, { phrase: 'xuyên vào sách', weight: 3.0 }, { phrase: 'xuyên thành', weight: 2.2 }] },
  { name: 'Phản Xuyên', base: 2.2, terms: [{ phrase: 'phản xuyên', weight: 3.4 }] },
  { name: 'Trọng Sinh', base: 2.0, terms: [{ phrase: 'trọng sinh', weight: 3.0 }, { phrase: 'trùng sinh', weight: 2.9 }, { phrase: 'tái sinh', weight: 2.2 }, { phrase: 'sống lại', weight: 2.2 }, { phrase: 'quay về quá khứ', weight: 2.4 }] },
  { name: 'Chuyển Sinh', base: 2.0, terms: [{ phrase: 'chuyển sinh', weight: 3.2 }, { phrase: 'đầu thai', weight: 2.6 }, { phrase: 'isekai', weight: 2.6, requireBounds: true }] },
  { name: 'Đô Thị', base: 1.8, terms: [{ phrase: 'đô thị', weight: 2.8 }, { phrase: 'hiện đại', weight: 1.6 }] },
  { name: 'Đô Thị Tu Tiên', base: 2.4, terms: [{ phrase: 'đô thị tu tiên', weight: 3.8 }, { phrase: 'đô thị tu chân', weight: 3.4 }] },
  { name: 'Kinh Dị', base: 2.0, terms: [{ phrase: 'kinh dị', weight: 3.0 }, { phrase: 'rùng rợn', weight: 2.4 }] },
  { name: 'Truyện Ma', base: 2.0, terms: [{ phrase: 'truyện ma', weight: 3.4 }, { phrase: 'nguyễn ngọc ngạn', weight: 3.2 }, { phrase: 'bắt ma', weight: 2.2 }] },
  { name: 'Linh Dị', base: 2.0, terms: [{ phrase: 'linh dị', weight: 3.2 }, { phrase: 'trừ tà', weight: 2.4 }, { phrase: 'đạo sĩ', weight: 2.0 }] },
  { name: 'Quy Tắc Quái Đàm', base: 2.4, terms: [{ phrase: 'quy tắc quái đàm', weight: 3.8 }, { phrase: 'quái đàm', weight: 2.8 }] },
  { name: 'Tâm Linh', base: 2.0, terms: [{ phrase: 'tâm linh', weight: 3.0 }, { phrase: 'cõi âm', weight: 2.4 }, { phrase: 'bùa chú', weight: 2.2 }] },
  { name: 'Trộm Mộ', base: 2.1, terms: [{ phrase: 'trộm mộ', weight: 3.4 }, { phrase: 'đạo mộ', weight: 3.4 }, { phrase: 'quỷ thổi đèn', weight: 2.8 }] },
  { name: 'Huyền Học', base: 2.1, terms: [{ phrase: 'huyền học', weight: 3.4 }, { phrase: 'xem bói', weight: 2.8 }, { phrase: 'phong thủy', weight: 2.6 }, { phrase: 'bói toán', weight: 2.4 }] },
  { name: 'Mạt Thế', base: 2.2, terms: [{ phrase: 'mạt thế', weight: 3.4 }, { phrase: 'tận thế', weight: 3.2 }, { phrase: 'thây ma', weight: 2.8 }, { phrase: 'tang thi', weight: 2.8 }, { phrase: 'zombie', weight: 2.8, requireBounds: true }, { phrase: 'kỷ băng hà', weight: 3.0 }, { phrase: 'tận thế băng hà', weight: 3.2 }] },
  { name: 'Tận Thế Tái Sinh', base: 2.4, terms: [{ phrase: 'tận thế tái sinh', weight: 3.8 }, { phrase: 'mạt thế trọng sinh', weight: 3.6 }] },
  { name: 'Thiên Tai', base: 2.1, terms: [{ phrase: 'thiên tai', weight: 3.4 }, { phrase: 'siêu bão', weight: 2.4 }, { phrase: 'cực hàn', weight: 2.6 }, { phrase: 'hồng thủy', weight: 2.4 }] },
  { name: 'Tích Trữ Vật Tư', base: 2.2, terms: [{ phrase: 'tích trữ vật tư', weight: 3.6 }, { phrase: 'gom vật tư', weight: 3.0 }, { phrase: 'trữ vật tư', weight: 3.2 }] },
  { name: 'Sinh Tồn', base: 1.9, terms: [{ phrase: 'sinh tồn', weight: 2.8 }, { phrase: 'hoang dã', weight: 2.2 }, { phrase: 'cầu sinh', weight: 2.6 }] },
  { name: 'Khoa Huyễn', base: 2.0, terms: [{ phrase: 'khoa huyễn', weight: 3.0 }, { phrase: 'khoa học viễn tưởng', weight: 3.0 }, { phrase: 'viễn tưởng', weight: 2.4 }, { phrase: 'cơ giáp', weight: 2.6 }, { phrase: 'tinh tế chiến hạm', weight: 2.8 }, { phrase: 'thời đại tinh tế', weight: 2.8 }, { phrase: 'tinh hải', weight: 2.4 }, { phrase: 'phi thuyền', weight: 2.4 }, { phrase: 'vũ trụ', weight: 2.2 }, { phrase: 'cyberpunk', weight: 2.6, requireBounds: true }] },
  { name: 'Võng Du', base: 2.0, terms: [{ phrase: 'võng du', weight: 3.2 }, { phrase: 'game online', weight: 2.8 }, { phrase: 'thực tế ảo', weight: 2.5 }] },
  { name: 'Esports', base: 2.1, terms: [{ phrase: 'esports', weight: 3.4, requireBounds: true }, { phrase: 'e-sports', weight: 3.4, requireBounds: true }, { phrase: 'thể thao điện tử', weight: 3.4 }, { phrase: 'tuyển thủ chuyên nghiệp', weight: 2.8 }] },
  { name: 'Dị Năng', base: 2.0, terms: [{ phrase: 'dị năng', weight: 3.0 }, { phrase: 'siêu năng lực', weight: 2.8 }] },
  { name: 'Lịch Sử Quân Sự', base: 2.0, terms: [{ phrase: 'lịch sử quân sự', weight: 3.4 }, { phrase: 'lịch sử', weight: 2.4 }, { phrase: 'quân sự', weight: 2.8 }, { phrase: 'tam quốc', weight: 2.6 }, { phrase: 'hoàng đế', weight: 2.4 }, { phrase: 'tướng quân', weight: 2.4 }, { phrase: 'triều đại', weight: 2.2 }, { phrase: 'dân quốc', weight: 2.4 }] },
  { name: 'Đồng Nhân', base: 2.2, terms: [{ phrase: 'đồng nhân', weight: 3.4 }, { phrase: 'naruto', weight: 2.8, requireBounds: true }, { phrase: 'one piece', weight: 2.8 }, { phrase: 'marvel', weight: 2.8, requireBounds: true }, { phrase: 'konoha', weight: 2.6, requireBounds: true }, { phrase: 'hokage', weight: 2.6, requireBounds: true }, { phrase: 'harry potter', weight: 2.8 }, { phrase: 'dragon ball', weight: 2.6 }, { phrase: 'bleach', weight: 2.6, requireBounds: true }, { phrase: 'chú thuật hồi chiến', weight: 2.8 }, { phrase: 'solo leveling', weight: 2.6 }] },
  { name: 'Cung Đấu', base: 2.0, terms: [{ phrase: 'cung đấu', weight: 3.2 }, { phrase: 'hoàng cung', weight: 2.2 }, { phrase: 'vương phi', weight: 2.2 }] },
  { name: 'Gia Đấu', base: 2.0, terms: [{ phrase: 'gia đấu', weight: 3.2 }, { phrase: 'trạch đấu', weight: 3.0 }] },
  { name: 'Trinh Thám', base: 2.0, terms: [{ phrase: 'trinh thám', weight: 3.2 }, { phrase: 'phá án', weight: 2.8 }] },
  { name: 'Ngôn Tình', base: 2.0, checkNegation: true, terms: [{ phrase: 'ngôn tình', weight: 3.2 }, { phrase: 'lãng mạn', weight: 2.0 }] },
  { name: 'Đam Mỹ', base: 2.1, terms: [{ phrase: 'đam mỹ', weight: 3.4 }, { phrase: 'chủ thụ', weight: 2.8 }, { phrase: 'chủ công', weight: 2.8 }] },
  { name: 'Bách Hợp', base: 2.1, terms: [{ phrase: 'bách hợp', weight: 3.4 }] },
  { name: 'Kỳ Huyễn', base: 2.0, terms: [{ phrase: 'kỳ huyễn', weight: 3.2 }, { phrase: 'tây huyễn', weight: 3.0 }, { phrase: 'ma pháp', weight: 2.6 }, { phrase: 'pháp sư', weight: 2.2 }, { phrase: 'cự long', weight: 2.2 }] },
  { name: 'Hệ Thống', base: 2.0, checkNegation: true, terms: [{ phrase: 'hệ thống', weight: 3.0 }, { phrase: 'ký chủ', weight: 2.2 }] },
  { name: 'Điểm Danh', base: 2.2, terms: [{ phrase: 'điểm danh', weight: 3.2 }, { phrase: 'ký tên', weight: 2.8 }] },
  { name: 'Không Gian Tùy Thân', base: 2.3, terms: [{ phrase: 'không gian tùy thân', weight: 3.6 }, { phrase: 'linh tuyền', weight: 2.2 }] },
  { name: 'Tiến Hóa Vô Hạn', base: 2.3, terms: [{ phrase: 'tiến hóa vô hạn', weight: 3.6 }, { phrase: 'tiến hóa', weight: 2.2 }] },
  { name: 'Trăm Lần Bạo Kích', base: 2.4, terms: [{ phrase: 'trăm lần bạo kích', weight: 3.8 }, { phrase: 'vạn lần bạo kích', weight: 3.6 }, { phrase: 'vạn lần hoàn trả', weight: 3.6 }, { phrase: 'hoàn trả gấp bội', weight: 3.4 }, { phrase: 'bạo kích', weight: 2.5 }] },
  { name: 'Toàn Dân Chuyển Chức', base: 2.4, terms: [{ phrase: 'toàn dân chuyển chức', weight: 3.8 }, { phrase: 'chuyển chức', weight: 2.5 }] },
  { name: 'Lãnh Chúa Chiến Tranh', base: 2.4, terms: [{ phrase: 'lãnh chúa chiến tranh', weight: 3.8 }, { phrase: 'lãnh chúa', weight: 2.6 }] },
  { name: 'Nuôi Thú Cưng', base: 2.2, terms: [{ phrase: 'nuôi thú cưng', weight: 3.4 }, { phrase: 'ngự thú', weight: 3.2 }] },
  { name: 'Đa Tử Đa Phúc', base: 2.4, terms: [{ phrase: 'đa tử đa phúc', weight: 3.8 }] },
  { name: 'Linh Khí Khôi Phục', base: 2.4, terms: [{ phrase: 'linh khí khôi phục', weight: 3.8 }] },
  { name: 'Toàn Cầu Cao Võ', base: 2.4, terms: [{ phrase: 'toàn cầu cao võ', weight: 3.8 }, { phrase: 'cao võ', weight: 2.6 }] },
  { name: 'Hồng Hoang', base: 2.2, terms: [{ phrase: 'hồng hoang', weight: 3.4 }, { phrase: 'phong thần', weight: 2.4 }, { phrase: 'tây du', weight: 2.4 }] },
  { name: 'Nhặt Thuộc Tính', base: 2.4, terms: [{ phrase: 'nhặt thuộc tính', weight: 3.8 }, { phrase: 'thuộc tính', weight: 1.8 }] },
  { name: 'Giả Lập Nhân Sinh', base: 2.4, terms: [{ phrase: 'giả lập nhân sinh', weight: 3.8 }, { phrase: 'mô phỏng', weight: 2.4 }] },
  { name: 'Quốc Vận', base: 2.3, terms: [{ phrase: 'quốc vận', weight: 3.6 }, { phrase: 'cấm địa quốc vận', weight: 3.8 }, { phrase: 'khí vận quốc gia', weight: 3.2 }] },
  { name: 'Vô Hạn Lưu', base: 2.2, terms: [{ phrase: 'vô hạn lưu', weight: 3.6 }, { phrase: 'chủ thần không gian', weight: 3.4 }, { phrase: 'luân hồi giả', weight: 3.0 }] },
  { name: 'Phó Bản', base: 2.0, terms: [{ phrase: 'phó bản', weight: 3.0 }, { phrase: 'bí cảnh', weight: 2.4 }, { phrase: 'vượt ải', weight: 2.2 }] },
  { name: 'Chư Thiên Vạn Giới', base: 2.2, terms: [{ phrase: 'chư thiên vạn giới', weight: 3.6 }, { phrase: 'chư thiên', weight: 2.6 }, { phrase: 'vạn giới', weight: 2.4 }] },
  { name: 'Đọc Tâm', base: 2.2, terms: [{ phrase: 'đọc tâm', weight: 3.5 }, { phrase: 'đọc suy nghĩ', weight: 3.2 }, { phrase: 'nghe lén tiếng lòng', weight: 3.6 }, { phrase: 'nghe được tiếng lòng', weight: 3.6 }] },
  { name: 'Tông Môn', base: 2.0, terms: [{ phrase: 'tông môn', weight: 3.0 }, { phrase: 'xây dựng tông môn', weight: 3.4 }, { phrase: 'chưởng môn', weight: 2.4 }] },
  { name: 'Luyện Đan', base: 2.0, terms: [{ phrase: 'luyện đan', weight: 3.2 }, { phrase: 'đan đạo', weight: 2.8 }] },
  { name: 'Kiếm Tu', base: 2.0, terms: [{ phrase: 'kiếm tu', weight: 3.2 }, { phrase: 'kiếm đạo', weight: 2.8 }] },
  { name: 'Trường Sinh', base: 2.0, terms: [{ phrase: 'trường sinh', weight: 3.0 }, { phrase: 'bất tử', weight: 2.4 }] },
  { name: 'Đạo Lữ', base: 2.1, terms: [{ phrase: 'đạo lữ', weight: 3.2 }, { phrase: 'tìm đạo lữ', weight: 3.5 }] },
  { name: 'Nữ Đế', base: 2.1, terms: [{ phrase: 'nữ đế', weight: 3.4 }] },
  { name: 'Ma Đạo', base: 2.0, terms: [{ phrase: 'ma đạo', weight: 3.2 }, { phrase: 'ma môn', weight: 2.8 }] },
  { name: 'Giới Giải Trí', base: 2.1, terms: [{ phrase: 'giới giải trí', weight: 3.4 }, { phrase: 'làng giải trí', weight: 3.4 }, { phrase: 'showbiz', weight: 3.2, requireBounds: true }, { phrase: 'minh tinh', weight: 2.6 }, { phrase: 'ảnh đế', weight: 2.8 }, { phrase: 'ảnh hậu', weight: 2.8 }] },
  { name: 'Thương Chiến', base: 2.0, terms: [{ phrase: 'thương chiến', weight: 3.2 }, { phrase: 'thương trường', weight: 2.8 }, { phrase: 'khởi nghiệp', weight: 2.4 }] },
  { name: 'Quan Trường', base: 2.0, terms: [{ phrase: 'quan trường', weight: 3.2 }, { phrase: 'quan lộ', weight: 2.8 }] },
  { name: 'Niên Đại', base: 2.1, terms: [{ phrase: 'niên đại', weight: 3.4 }, { phrase: 'thập niên 70', weight: 3.4 }, { phrase: 'thập niên 80', weight: 3.4 }, { phrase: 'thập niên 90', weight: 3.2 }, { phrase: 'về thập niên', weight: 3.2 }] },
  { name: 'Hào Môn', base: 2.1, terms: [{ phrase: 'hào môn', weight: 3.4 }, { phrase: 'hào môn thế gia', weight: 3.6 }] },
  { name: 'Thần Y', base: 2.0, terms: [{ phrase: 'thần y', weight: 3.2 }, { phrase: 'y đạo', weight: 2.6 }] },
  { name: 'Chiến Thần', base: 2.0, terms: [{ phrase: 'chiến thần', weight: 3.2 }, { phrase: 'long vương điện', weight: 3.0 }] },
  { name: 'Manh Bảo', base: 2.0, terms: [{ phrase: 'manh bảo', weight: 3.4 }, { phrase: 'bảo bảo', weight: 2.2 }] },
  { name: 'Cổ Đại', base: 1.9, terms: [{ phrase: 'cổ đại', weight: 3.0 }, { phrase: 'cổ trang', weight: 2.6 }] },
  { name: 'Điền Văn', base: 2.0, terms: [{ phrase: 'điền văn', weight: 3.2 }, { phrase: 'làm ruộng', weight: 2.4 }, { phrase: 'chủng điền', weight: 2.8 }] },
  { name: 'Học Đường', base: 2.0, terms: [{ phrase: 'học đường', weight: 3.2 }, { phrase: 'thanh xuân vườn trường', weight: 3.0 }] },
  { name: 'Báo Thù', base: 2.0, terms: [{ phrase: 'báo thù', weight: 3.0 }, { phrase: 'trả thù', weight: 2.6 }] },
  { name: 'Đoàn Sủng', base: 2.1, terms: [{ phrase: 'đoàn sủng', weight: 3.4 }] },
  { name: 'Thú Thế', base: 2.1, terms: [{ phrase: 'thú thế', weight: 3.4 }, { phrase: 'thú nhân', weight: 2.4 }] },
  { name: 'Thần Hào', base: 2.1, terms: [{ phrase: 'thần hào', weight: 3.4 }, { phrase: 'tỷ phú', weight: 2.4 }] },
  { name: 'Tổng Tài', base: 2.0, terms: [{ phrase: 'tổng tài', weight: 3.2 }, { phrase: 'bá tổng', weight: 2.8 }] },
  { name: 'Ở Rể', base: 2.1, terms: [{ phrase: 'ở rể', weight: 3.4 }] },
  { name: 'Vô Địch Lưu', base: 2.0, checkNegation: true, terms: [{ phrase: 'vô địch lưu', weight: 3.4 }, { phrase: 'vô địch', weight: 2.6 }, { phrase: 'mãn cấp', weight: 2.6 }] },
  { name: 'Sảng Văn', base: 2.0, checkNegation: true, terms: [{ phrase: 'sảng văn', weight: 3.2 }, { phrase: 'cực sảng', weight: 2.6 }] },
  { name: 'Cẩu Đạo', base: 2.2, checkNegation: true, terms: [{ phrase: 'cẩu đạo', weight: 3.4 }, { phrase: 'ẩn nhẫn', weight: 2.4 }, { phrase: 'ổn trọng', weight: 2.4 }] },
  { name: 'Phàm Nhân Lưu', base: 2.2, terms: [{ phrase: 'phàm nhân lưu', weight: 3.4 }, { phrase: 'phàm nhân', weight: 2.2 }] },
  { name: 'Giả Heo Ăn Hổ', base: 2.3, terms: [{ phrase: 'giả heo ăn hổ', weight: 3.6 }, { phrase: 'heo ăn thịt hổ', weight: 3.6 }] },
  { name: 'Sát Phạt Quyết Đoán', base: 2.2, terms: [{ phrase: 'sát phạt quyết đoán', weight: 3.6 }, { phrase: 'sát phạt', weight: 2.8 }] },
  { name: 'Thông Minh', base: 1.9, terms: [{ phrase: 'thông minh', weight: 2.8 }, { phrase: 'mưu lược', weight: 2.4 }, { phrase: 'trí tuệ', weight: 2.2 }] },
  { name: 'Hắc Ám', base: 2.1, checkNegation: true, terms: [{ phrase: 'hắc ám', weight: 3.2 }, { phrase: 'phản diện', weight: 2.2 }] },
  { name: 'Vả Mặt', base: 2.1, terms: [{ phrase: 'vả mặt', weight: 3.2 }, { phrase: 'đánh mặt', weight: 3.0 }] },
  { name: 'Hài Bựa', base: 2.0, terms: [{ phrase: 'hài bựa', weight: 3.4 }, { phrase: 'lầy lội', weight: 2.6 }] },
  { name: 'Hài Hước', base: 1.9, terms: [{ phrase: 'hài hước', weight: 3.0 }, { phrase: 'tấu hài', weight: 2.6 }] },
  { name: 'Phế Vật Nghịch Tập', base: 2.2, terms: [{ phrase: 'phế vật nghịch tập', weight: 3.6 }, { phrase: 'nghịch tập', weight: 2.6 }] },
  { name: 'Phản Phái', base: 2.2, terms: [{ phrase: 'phản phái', weight: 3.4 }, { phrase: 'đại phản phái', weight: 3.6 }] },
  { name: 'Nữ Cường', base: 2.1, terms: [{ phrase: 'nữ cường', weight: 3.2 }] },
  { name: 'Lão Lục', base: 2.1, terms: [{ phrase: 'lão lục', weight: 3.2 }] },
  { name: 'Hậu Cung', base: 2.1, checkNegation: true, terms: [{ phrase: 'hậu cung', weight: 3.4 }, { phrase: 'nhiều vợ', weight: 2.6 }, { phrase: 'harem', weight: 2.8, requireBounds: true }] },
  { name: 'Đơn Nữ Chính', base: 2.2, terms: [{ phrase: 'đơn nữ chính', weight: 3.5 }] },
  { name: 'Không Nữ Chính', base: 2.2, terms: [{ phrase: 'không nữ chính', weight: 3.5 }, { phrase: 'vô cp', weight: 3.2 }] },
  { name: 'Ngọt Sủng', base: 2.1, checkNegation: true, terms: [{ phrase: 'ngọt sủng', weight: 3.2 }, { phrase: 'sủng văn', weight: 2.8 }] },
  { name: 'Ngược Tâm', base: 2.0, checkNegation: true, terms: [{ phrase: 'ngược tâm', weight: 3.2 }, { phrase: 'ngược luyến', weight: 3.0 }] },
  { name: 'Sách Nói', base: 1.8, terms: [{ phrase: 'sách nói', weight: 3.0 }, { phrase: 'kỹ năng sống', weight: 2.2 }] },
  { name: 'Tiến Độ Nhanh', base: 1.8, terms: [{ phrase: 'tiến độ nhanh', weight: 2.8 }] },
  { name: 'Truyện Ngắn', base: 1.9, terms: [{ phrase: 'truyện ngắn', weight: 3.0 }, { phrase: 'đoản văn', weight: 2.8 }] },
];

const CATEGORY_COMPANIONS: Record<string, string[]> = {
  'tien-hiep': ['Tiên Hiệp', 'Tu Tiên', 'Sảng Văn'],
  'kiem-hiep': ['Kiếm Hiệp', 'Sát Phạt Quyết Đoán', 'Thông Minh'],
  'huyen-huyen': ['Huyền Huyễn', 'Vô Địch Lưu', 'Dị Giới'],
  'xuyen-khong': ['Xuyên Không', 'Dị Giới', 'Thông Minh'],
  'xuyen-nhanh': ['Xuyên Nhanh', 'Xuyên Không', 'Thông Minh'],
  'he-thong': ['Hệ Thống', 'Sảng Văn', 'Vô Địch Lưu'],
  'trong-sinh': ['Trọng Sinh', 'Thông Minh', 'Báo Thù'],
  'vong-du': ['Võng Du', 'Sảng Văn', 'Thông Minh'],
  'mat-the': ['Mạt Thế', 'Tận Thế Tái Sinh', 'Sinh Tồn'],
  'di-nang': ['Dị Năng', 'Linh Khí Khôi Phục', 'Đô Thị'],
  'vo-dich': ['Vô Địch Lưu', 'Sảng Văn', 'Vả Mặt'],
  'sang-van': ['Sảng Văn', 'Vả Mặt', 'Thông Minh'],
  'lich-su-quan-su': ['Lịch Sử Quân Sự', 'Thông Minh', 'Sát Phạt Quyết Đoán'],
  'ma-kinh-di': ['Linh Dị', 'Truyện Ma', 'Kinh Dị'],
  'dong-nhan': ['Đồng Nhân', 'Xuyên Không', 'Sảng Văn'],
  'cung-dau': ['Cung Đấu', 'Gia Đấu', 'Thông Minh'],
  'khoa-huyen': ['Khoa Huyễn', 'Thông Minh', 'Tiến Hóa Vô Hạn'],
  'do-thi': ['Đô Thị', 'Thần Hào', 'Sảng Văn'],
  'di-gioi': ['Dị Giới', 'Huyền Huyễn', 'Xuyên Không'],
  'ky-huyen': ['Kỳ Huyễn', 'Dị Giới', 'Huyền Huyễn'],
};

const COMPOSITE_CATEGORY_FALLBACKS: Record<string, string> = {
  'linh dị ma quái': 'Linh Dị',
  'cung đấu gia đấu': 'Cung Đấu',
};

export function removeVietnameseAccents(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function normalizeCollapsedKey(raw: string): string {
  return removeVietnameseAccents(raw.replace(/^#+/, '').trim()).replace(/[^a-z0-9]/g, '');
}

function isUnspacedCompound(name: string): boolean {
  if (/[\s\-_/]/.test(name) || name.length <= 9) return false;
  const ascii = removeVietnameseAccents(name.trim());
  return !HASHTAG_CANONICAL_MAP[ascii];
}

function isSpamOrMetaTag(raw: string, slug: string, collapsed: string, authors: string[] = []): boolean {
  const col = collapsed || normalizeCollapsedKey(raw);
  if (!col || col.length < 2) return true;
  const sl = slug || slugifyVietnamese(raw);
  if (SPAM_COLLAPSED_KEYS.has(col) || SPAM_COLLAPSED_KEYS.has(sl.replace(/-/g, ''))) return true;
  if (/^\d+$/.test(col)) return true;
  if (SPAM_SUBSTRINGS.some((sub) => col.includes(sub))) return true;

  for (const author of authors) {
    if (!author?.trim()) continue;
    const authorCol = normalizeCollapsedKey(author);
    if (!authorCol) continue;
    if (col === authorCol) return true;
    if (!HASHTAG_CANONICAL_MAP[col] && authorCol.length >= 5 && col.includes(authorCol)) {
      return true;
    }
  }
  return false;
}

function resolveCanonicalTagName(raw: string): string | null {
  const col = normalizeCollapsedKey(raw);
  if (!col || isSpamOrMetaTag(raw, slugifyVietnamese(raw), col)) return null;
  if (HASHTAG_CANONICAL_MAP[col]) return HASHTAG_CANONICAL_MAP[col];

  let trimmed = col;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pre of TAG_WRAPPER_PREFIXES) {
      if (trimmed.startsWith(pre) && trimmed.length > pre.length + 2) {
        trimmed = trimmed.slice(pre.length);
        changed = true;
      }
    }
    for (const suf of TAG_WRAPPER_SUFFIXES) {
      if (trimmed.endsWith(suf) && trimmed.length > suf.length + 2) {
        trimmed = trimmed.slice(0, -suf.length);
        changed = true;
      }
    }
  }
  return trimmed && HASHTAG_CANONICAL_MAP[trimmed] ? HASHTAG_CANONICAL_MAP[trimmed] : null;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanStoryTitle(rawTitle: string, author?: string): string {
  let s = (rawTitle || '').trim();
  if (!s) return '';

  s = s.replace(/https?:\/\/\S+|www\.\S+/gi, ' ');
  s = s.replace(/#[\p{L}\p{N}_-]{2,40}/gu, ' ');
  s = s.replace(/\s*[-|–—/]\s*[^-|–—/]{2,45}?\b(?:review|audio|truyen|truyện|channel|official|tv|media|studio|radio|podcast|mê\s*truyện|me\s*truyen|góc\s*truyện|goc\s*truyen|truyện\s*đêm|truyen\s*dem|cú\s*đêm|cu\s*dem|đêm\s*khuya|dem\s*khuya)\b[^-|–—/]*$/iu, '');
  s = s.replace(/^[^-|–—/:]{2,45}?\b(?:review|audio|channel|official|studio|radio|podcast)\b\s*[-|–—/:]\s*/iu, '');

  if (author?.trim()) {
    const q = escapeRegex(author.trim());
    s = s.replace(new RegExp(`(?:\\s*[-|–—/:]\\s*${q}$|^${q}\\s*[-|–—/:]\\s*)`, 'iu'), ' ');
  }

  const bracketRe = /[\[(【《「『〖]\s*(?:full(?:\s*trọn\s*bộ|\s*bộ)?|bản\s*full|ban\s*full|trọn\s*bộ|tron\s*bo|hoàn\s*thành|hoan\s*thanh|audio(?:\s*truyện)?|truyện\s*audio|review(?:\s*truyện(?:\s*hay)?)?|tóm\s*tắt(?:\s*truyện)?|không\s*quảng\s*cáo|khong\s*quang\s*cao|no\s*ads|hay\s*nhất|hay\s*nhat|mới\s*nhất|moi\s*nhat|cực\s*hay|cuc\s*hay|siêu\s*hay|sieu\s*hay|p\.?\s*\d+|q\.?\s*\d+|s\.?\s*\d+|tập\s*(?:\d+(?:\s*[-–đến]+\s*\d+)?|cuối)|chương\s*\d+(?:\s*[-–đến]+\s*\d+)?|phần\s*(?:\d+|cuối)|ep\s*\d+|hd|4k|vietsub|thuyết\s*minh|official|202\d)\s*[\])】》」』〗]/giu;
  const epRe = /(?:^|[^\p{L}\p{N}])(?:tập|tap|chương|chuong|hồi|hoi|phần|phan|ep|episode|chapter|chap)\s*(?:\d+(?:\s*[-–đếnto]+\s*\d+)?|cuối|cuoi)(?:$|[^\p{L}\p{N}])/giu;
  const shortPartRe = /(?:^|[^\p{L}\p{N}])(?:p|q|s)\.?\s*\d{1,3}(?:\s*\/\s*\d{1,3})?(?:$|[^\p{L}\p{N}])/giu;
  const wrapRe = /(?:^|[^\p{L}\p{N}])(?:full\s*trọn\s*bộ|full\s*tron\s*bo|full\s*bộ|full\s*bo|bản\s*full|ban\s*full|trọn\s*bộ|tron\s*bo|hoàn\s*thành|hoan\s*thanh|hoàn\s*kết|hoan\s*ket|full|không\s*quảng\s*cáo|khong\s*quang\s*cao|no\s*ads|hay\s*nhất|hay\s*nhat|mới\s*nhất|moi\s*nhat|cực\s*hay|cuc\s*hay|siêu\s*hay|sieu\s*hay|review\s*truyện\s*hay|review\s*truyen\s*hay|review\s*truyện|review\s*truyen|review\s*phim|review|tóm\s*tắt\s*truyện|tom\s*tat\s*truyen|tóm\s*tắt|tom\s*tat|tổng\s*hợp\s*truyện|tong\s*hop\s*truyen|tổng\s*hợp|tong\s*hop|truyện\s*audio|truyen\s*audio|audio\s*truyện|audio\s*truyen|nghe\s*truyện|nghe\s*truyen|đọc\s*truyện|doc\s*truyen|kể\s*chuyện|ke\s*chuyen|truyện\s*hay|truyen\s*hay|truyện\s*chữ|truyen\s*chu|truyện\s*tranh|truyen\s*tranh|truyện\s*mới|truyen\s*moi|audio|manhua|manhwa|manga|anime|thuyết\s*minh|thuyet\s*minh|vietsub|official|4k|hd|202\d)(?:$|[^\p{L}\p{N}])/giu;

  for (let i = 0; i < 3; i++) {
    const next = s.replace(bracketRe, ' ').replace(epRe, ' ').replace(shortPartRe, ' ').replace(wrapRe, ' ');
    if (next === s) break;
    s = next;
  }

  s = s.replace(/[|–—/[\]()【】《》「」『』〖〗]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = s.split(' ').filter(Boolean);
  const deduped: string[] = [];
  for (const w of words) {
    if (deduped.length > 0 && deduped[deduped.length - 1].toLowerCase() === w.toLowerCase()) continue;
    deduped.push(w);
    const n = deduped.length;
    if (n >= 4 && deduped[n - 4].toLowerCase() === deduped[n - 2].toLowerCase() && deduped[n - 3].toLowerCase() === deduped[n - 1].toLowerCase()) {
      deduped.splice(n - 2, 2);
    }
  }
  return deduped.join(' ');
}

function extractAfterPrefix(line: string, prefixes: string[]): string | null {
  const lower = line.toLowerCase().trim();
  const ascii = removeVietnameseAccents(lower);
  for (const p of prefixes) {
    const pAscii = removeVietnameseAccents(p);
    if (lower.startsWith(p) || ascii.startsWith(pAscii)) {
      const colonIdx = line.indexOf(':');
      if (colonIdx !== -1 && colonIdx <= p.length + 14) {
        return line.slice(colonIdx + 1).trim();
      }
      if (ascii.trim() === pAscii) return '';
    }
  }
  return null;
}

function parseStoryDescription(rawDesc: string, rawTitle: string, author?: string): ParsedDescription {
  const rawHashtags: string[] = [];
  const seenHash = new Set<string>();
  const collectHashes = (txt: string) => {
    for (const m of txt.matchAll(/#([\p{L}\p{N}_-]{2,40})/gu)) {
      const tok = m[1].trim();
      const key = tok.toLowerCase();
      if (tok && !seenHash.has(key)) {
        seenHash.add(key);
        rawHashtags.push(tok);
      }
    }
  };
  collectHashes(rawTitle || '');
  collectHashes(rawDesc || '');

  const trimmed = (rawDesc || '').trim();
  if (!trimmed) {
    return { explicitGenres: '', cleanedHead: '', cleanedTail: '', rawHashtags, extractedAuthors: [] };
  }

  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  const explicitTokens: string[] = [];
  const seenExplicit = new Set<string>();
  const synopsisLines: string[] = [];
  const seenSyn = new Set<string>();
  const extractedAuthors: string[] = [];
  const seenAuthors = new Set<string>();

  if (author?.trim()) seenAuthors.add(normalizeCollapsedKey(author));

  const recordAuthorCandidate = (val: string) => {
    for (const part of val.split(/[|,/;]+/)) {
      const clean = part.replace(/#[\p{L}\p{N}_-]{2,40}/gu, ' ').replace(/\s+/g, ' ').trim();
      if (!clean || clean.length > 50) continue;
      const key = normalizeCollapsedKey(clean);
      if (key && !seenAuthors.has(key)) {
        seenAuthors.add(key);
        extractedAuthors.push(clean);
      }
    }
  };

  let inBoilerplate = false;

  const boilerplateMarkers = [
    'luu y ve noi dung', 'thong tin va tuyen bo', 'tuyen bo mien tru',
    'mien tru trach nhiem', 'ban quyen', 'copyright', 'disclaimer',
    'fair use', 'section 107', 'tong hop tags', 'tong hop tag',
    'tu khoa tim kiem', 'danh sach phat', 'playlist',
    'ung ho kenh', 'dang ky kenh', 'theo doi kenh',
    'lien he quang cao', 'lien he ban quyen', 'gameplay do chinh chung toi',
    'thuoc dang :', 'thuoc dang:', 'xem them', 'cac bo truyen khac',
    'truyen hay khac', 'truyen cung kenh', 'top truyen',
    'co the ban thich', 'dung bo lo', 'bo truyen lien quan',
    'nhung bo truyen', 'nhac nen', 'music by', 'credits', 'credit:',
    'muc dich giai tri', 'moi tinh tiet deu la hu cau',
    'hinh anh duoc tao boi ai',
  ];
  const noisePrefixes = [
    'ten :', 'ten:', 'ten truyen', 'nguon :', 'nguon:', 'source',
    'link ', 'link:', 'tags:', 'tag:', 'tu khoa:', 'keywords:',
    'facebook', 'tiktok', 'youtube', 'fanpage', 'group', 'donate', 'stk', 'momo',
  ];
  const singleNoiseMarkers = [
    'chuc cac ban nghe truyen', 'cam on cac ban da nghe', 'cam on cac ban',
    'bam dang ky', 'dung quen like', 'bat chuong',
    'moi y kien dong gop', 'binh luan ben duoi',
    'hinh anh minh hoa', 'truc tiep choi va ghi hinh',
  ];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || /^[\s\-_=*~•·.+#|/\\]{3,}$/.test(line)) continue;
    if (/^\s*\d{1,2}:\d{2}(?::\d{2})?\s+\S+/.test(line)) continue;

    line = line
      .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
      .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, ' ')
      .replace(/(?:^|\s)@[\p{L}\p{N}_.-]{2,}/gu, ' ')
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;

    const authVal = extractAfterPrefix(line, ['tác giả', 'tac gia', 'author', 'kênh', 'kenh', 'channel', 'giọng đọc', 'giong doc', 'mc']);
    if (authVal !== null) {
      if (authVal) recordAuthorCandidate(authVal);
      continue;
    }

    const genreVal = extractAfterPrefix(line, [
      'thể loại', 'the loai', 'thuộc thể loại', 'thuoc the loai',
      'loại truyện', 'loai truyen', 'danh mục', 'danh muc',
      'chủ đề', 'chu de', 'lưu phái', 'luu phai', 'hệ phái', 'he phai',
      'bối cảnh', 'boi canh', 'genre', 'genres',
    ]);
    if (genreVal !== null) {
      inBoilerplate = false;
      const blocked = [...(author ? [author] : []), ...extractedAuthors];
      for (const p of genreVal.split(/[|,/;]+/)) {
        const cleanP = p.replace(/#[\p{L}\p{N}_-]{2,40}/gu, ' ').replace(/\s+/g, ' ').trim();
        const key = normalizeCollapsedKey(cleanP);
        if (cleanP && key && !seenExplicit.has(key) && !isSpamOrMetaTag(cleanP, slugifyVietnamese(cleanP), key, blocked)) {
          seenExplicit.add(key);
          explicitTokens.push(cleanP);
        }
      }
      continue;
    }

    const introVal = extractAfterPrefix(line, ['giới thiệu truyện', 'gioi thieu truyen', 'nội dung truyện', 'noi dung truyen', 'văn án', 'van an', 'tóm tắt nội dung', 'tom tat noi dung']);
    if (introVal !== null) {
      inBoilerplate = false;
      if (!introVal) continue;
      line = introVal;
    }

    const curAscii = removeVietnameseAccents(line).trim();
    if (boilerplateMarkers.some((m) => curAscii.includes(m))) {
      inBoilerplate = true;
      continue;
    }
    if (inBoilerplate) continue;

    if (
      noisePrefixes.some((p) => curAscii.startsWith(p)) ||
      singleNoiseMarkers.some((m) => curAscii.includes(m))
    ) {
      continue;
    }

    const noHash = line
      .replace(/#[\p{L}\p{N}_-]{2,40}/gu, ' ')
      .replace(/[|•]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!noHash || /^[\s\-_=*~•·.+#|/\\]{3,}$/.test(noHash)) continue;

    const noHashAscii = removeVietnameseAccents(noHash).trim();
    const words = noHash.split(/\s+/);
    if (words.length <= 5) {
      if (/^(?:thuộc\s*dạng|thuoc\s*dang|review(?:\s*truyện|\s*truyen)?|tóm\s*tắt(?:\s*truyện)?|tom\s*tat(?:\s*truyen)?|nghe\s*truyện|nghe\s*truyen|đọc\s*truyện|doc\s*truyen|truyện\s*audio|truyen\s*audio|audio)\b/i.test(noHashAscii)) {
        continue;
      }
      if (lines.length >= 3 && noHashAscii.startsWith('truyen ')) continue;
    }
    if (words.length <= 4 && seenAuthors.has(normalizeCollapsedKey(noHash))) continue;

    if (!seenSyn.has(noHashAscii)) {
      seenSyn.add(noHashAscii);
      synopsisLines.push(noHash);
    }
  }

  const synopsis = synopsisLines.join('\n');
  return {
    explicitGenres: explicitTokens.join(' | '),
    cleanedHead: synopsis.slice(0, 600),
    cleanedTail: synopsis.slice(600),
    rawHashtags,
    extractedAuthors,
  };
}

function isAlphaNum(ch: string): boolean {
  return /[\p{L}\p{N}]/u.test(ch);
}

function hasNegationBefore(s: string, startIndex: number): boolean {
  if (startIndex <= 0) return false;
  const slice = s.slice(Math.max(0, startIndex - 36), startIndex);
  let cut = 0;
  for (let i = slice.length - 1; i >= 0; i--) {
    if ('.,;!?\n:-([\''.includes(slice[i])) {
      cut = i + 1;
      break;
    }
  }
  const clause = removeVietnameseAccents(slice.slice(cut)).trim().replace(/\s+/g, ' ');
  if (!clause) return false;
  return NEGATION_END_CUES.some((cue) => clause === cue || clause.endsWith(' ' + cue));
}

function containsPhraseGuarded(haystack: string, needle: string, requireBounds: boolean, checkNegation: boolean): boolean {
  if (!haystack || !needle) return false;
  let idx = 0;
  while (true) {
    const pos = haystack.indexOf(needle, idx);
    if (pos === -1) return false;
    const end = pos + needle.length;
    const boundsOk = !requireBounds || ((pos === 0 || !isAlphaNum(haystack[pos - 1])) && (end >= haystack.length || !isAlphaNum(haystack[end])));
    const negOk = !checkNegation || !hasNegationBefore(haystack, pos);
    if (boundsOk && negOk) return true;
    idx = pos + needle.length;
  }
}

function scorePhraseInField(f: PreparedField, term: WeightedTerm, ruleCheckNegation = false): number {
  if (!f.lower) return 0;
  const lower = term.phrase.trim().toLowerCase();
  if (!lower) return 0;
  const ascii = removeVietnameseAccents(lower);
  const needBounds = Boolean(term.requireBounds || ascii.length <= 4);
  const checkNeg = Boolean(term.checkNegation || ruleCheckNegation);

  if (containsPhraseGuarded(f.lower, lower, needBounds, checkNeg)) {
    return term.weight * f.weight;
  }
  if (ascii && containsPhraseGuarded(f.ascii, ascii, needBounds, checkNeg)) {
    return term.weight * f.weight * 0.85;
  }
  return 0;
}

function scorePhrase(fields: PreparedField[], term: WeightedTerm): number {
  return fields.reduce((sum, f) => sum + scorePhraseInField(f, term, false), 0);
}

function scoreRuleAcrossFields(fields: PreparedField[], ruleCheckNegation: boolean, terms: WeightedTerm[]): number {
  let total = 0;
  for (const f of fields) {
    if (!f.lower) continue;
    const matches: number[] = [];
    for (const term of terms) {
      const sc = scorePhraseInField(f, term, ruleCheckNegation);
      if (sc > 0) matches.push(sc);
    }
    if (matches.length === 0) continue;
    matches.sort((a, b) => b - a);
    total += matches[0];
    if (matches.length > 1) total += matches[1] * 0.25;
  }
  return total;
}

function makeField(raw: string, weight: number): PreparedField {
  const lower = raw.toLowerCase().trim();
  return { lower, ascii: removeVietnameseAccents(lower), weight };
}

function scoreCategoryList(fields: PreparedField[], dbCategories: Category[]) {
  if (dbCategories.length === 0) {
    return { selectedCat: undefined as Category | undefined, catConf: 0.2, reasons: [] as string[], bestScore: 0 };
  }
  const scores = new Map<number, number>();
  const reasonsMap = new Map<number, string[]>();

  for (const cat of dbCategories) {
    const cname = cat.name.trim().toLowerCase();
    if (cname) {
      const sc = scorePhrase(fields, { phrase: cname, weight: 4.0, requireBounds: cname.length <= 5, checkNegation: true });
      if (sc > 0) {
        scores.set(cat.id, (scores.get(cat.id) || 0) + sc);
        reasonsMap.set(cat.id, [...(reasonsMap.get(cat.id) || []), `Khớp thể loại "${cat.name}"`]);
      }
    }
    const slugWords = cat.slug.replace(/-/g, ' ').trim();
    if (slugWords && removeVietnameseAccents(cname) !== slugWords && !scores.get(cat.id)) {
      const sc = scorePhrase(fields, { phrase: slugWords, weight: 3.2, requireBounds: slugWords.length <= 5, checkNegation: true });
      if (sc > 0) scores.set(cat.id, (scores.get(cat.id) || 0) + sc);
    }
  }

  for (const rule of CATEGORY_RULES) {
    const target =
      dbCategories.find((c) => rule.targetSlugs.some((s) => c.slug.toLowerCase().includes(s))) ||
      dbCategories.find((c) => rule.targetNames.some((n) => removeVietnameseAccents(c.name).includes(removeVietnameseAccents(n))));
    if (!target) continue;
    let sc = 0;
    const matched: string[] = [];
    for (const f of fields) {
      if (!f.lower) continue;
      const fieldMatches: number[] = [];
      for (const term of rule.terms) {
        const pts = scorePhraseInField(f, term, false);
        if (pts > 0) {
          fieldMatches.push(pts);
          if (matched.length < 3) matched.push(term.phrase);
        }
      }
      if (fieldMatches.length > 0) {
        fieldMatches.sort((a, b) => b - a);
        sc += fieldMatches[0];
        if (fieldMatches.length > 1) sc += fieldMatches[1] * 0.25;
      }
    }
    if (sc > 0) {
      scores.set(target.id, (scores.get(target.id) || 0) + sc);
      if (matched.length > 0) reasonsMap.set(target.id, [...(reasonsMap.get(target.id) || []), matched.join(', ')]);
    }
  }

  let selectedCat = dbCategories[0];
  let bestScore = -1;
  for (const cat of dbCategories) {
    const sc = scores.get(cat.id) || 0;
    if (sc > bestScore) {
      bestScore = sc;
      selectedCat = cat;
    }
  }

  if (bestScore > 0) {
    return { selectedCat, catConf: Math.min(1, bestScore / 20), reasons: reasonsMap.get(selectedCat.id) || [], bestScore };
  }

  const fallback = dbCategories.find((c) => c.slug === 'huyen-huyen' || c.slug === 'sang-van' || c.slug === 'tien-hiep') || dbCategories[0];
  return { selectedCat: fallback, catConf: 0.2, reasons: ['Gợi ý mặc định theo kho thể loại'], bestScore: 0 };
}

function pruneRedundantTags(tagScores: Map<string, number>, tagNames: Map<string, string>) {
  const remove = (s: string) => {
    tagScores.delete(s);
    tagNames.delete(s);
  };
  const scBua = tagScores.get('hai-bua');
  const scHuoc = tagScores.get('hai-huoc');
  if (scBua !== undefined && scHuoc !== undefined) {
    remove(scBua >= scHuoc ? 'hai-huoc' : 'hai-bua');
  }
  if (tagScores.has('tan-the-tai-sinh') && tagScores.has('mat-the') && tagScores.has('trong-sinh')) {
    remove('tan-the-tai-sinh');
  }
  if (tagScores.has('do-thi-tu-tien') && tagScores.has('do-thi') && tagScores.has('tu-tien')) {
    remove('do-thi-tu-tien');
  }
}

/**
 * Classifies a story offline/client-side using the V3 3-stage pipeline with negation guards,
 * diminishing-returns scoring, cross-promo/boilerplate stripping, and semantic deduplication.
 */
export function classifyStoryMetadata(
  input: ClassifyStoryInput,
  dbCategories: Category[] = [],
  dbTags: Tag[] = []
): StoryClassificationResult {
  const cleanedTitle = cleanStoryTitle(input.title || '', input.author);
  const parsedDesc = parseStoryDescription(input.description || '', input.title || '', input.author);
  const blockedAuthors = [
    ...(input.author?.trim() ? [input.author.trim()] : []),
    ...parsedDesc.extractedAuthors,
  ];

  // 1. Score Categories
  let catRes = scoreCategoryList(
    [
      makeField(cleanedTitle, 3.6),
      makeField(parsedDesc.explicitGenres, 3.6),
      makeField(parsedDesc.cleanedHead, 1.5),
      makeField(parsedDesc.cleanedTail, 0.9),
    ],
    dbCategories
  );
  if (catRes.bestScore <= 0 && dbCategories.length > 0) {
    const fallbackParts: string[] = [];
    for (const tok of [...parsedDesc.rawHashtags, ...(input.keywords || [])]) {
      const canon = resolveCanonicalTagName(tok);
      if (canon) fallbackParts.push(canon);
    }
    if (fallbackParts.length > 0) {
      const fb = scoreCategoryList([makeField(fallbackParts.join(' '), 1.4)], dbCategories);
      if (fb.bestScore > 0) catRes = fb;
    }
  }
  const { selectedCat, catConf, reasons } = catRes;

  // 2. Build clean DB tag lookup indices
  const cleanDbBySlug = new Map<string, Tag>();
  const cleanDbByCollapsed = new Map<string, Tag>();
  const cleanDbTags: Tag[] = [];

  for (const t of dbTags) {
    const name = (t.name || '').replace(/^#+/, '').trim();
    if (!name) continue;
    const slug = (t.slug?.trim() || slugifyVietnamese(name)).toLowerCase();
    const col = normalizeCollapsedKey(name);
    if (isSpamOrMetaTag(name, slug, col, blockedAuthors)) continue;
    if (HASHTAG_CANONICAL_MAP[col]) {
      if (slugifyVietnamese(HASHTAG_CANONICAL_MAP[col]) !== slug) continue;
    } else if (isUnspacedCompound(name)) {
      continue;
    }
    cleanDbTags.push(t);
    if (slug) cleanDbBySlug.set(slug, t);
    if (col && !cleanDbByCollapsed.has(col)) cleanDbByCollapsed.set(col, t);
  }

  // 3. Semantic deduplicated candidate store
  const tagScores = new Map<string, number>();
  const tagNames = new Map<string, string>();
  const collapsedToSlug = new Map<string, string>();

  const addCandidate = (rawName: string, score: number) => {
    let clean = rawName.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (!clean || clean.length > 36) return;
    let col = normalizeCollapsedKey(clean);
    let slug = slugifyVietnamese(clean);
    if (!slug || slug.length < 2 || isSpamOrMetaTag(clean, slug, col, blockedAuthors)) return;

    const canon = resolveCanonicalTagName(clean);
    if (canon) {
      clean = canon;
      slug = slugifyVietnamese(clean);
      col = normalizeCollapsedKey(clean);
    } else if (isUnspacedCompound(clean)) {
      return;
    }

    if (collapsedToSlug.has(col)) {
      slug = collapsedToSlug.get(col)!;
    } else {
      collapsedToSlug.set(col, slug);
    }

    const existing = cleanDbBySlug.get(slug);
    const displayName = existing?.name?.trim() || clean;
    if (!tagNames.has(slug)) tagNames.set(slug, displayName);
    const prev = tagScores.get(slug);
    tagScores.set(slug, prev === undefined ? score : score > prev ? score : prev + score * 0.18);
  };

  const scoreLayer = (fields: PreparedField[], dbBoost: number, baseFactor: number) => {
    for (const rule of TAG_RULES) {
      const sc = scoreRuleAcrossFields(fields, Boolean(rule.checkNegation), rule.terms);
      if (sc > 0) addCandidate(rule.name, sc + rule.base * baseFactor);
    }
    for (const t of cleanDbTags) {
      const col = normalizeCollapsedKey(t.name);
      if (HASHTAG_CANONICAL_MAP[col]) continue;
      const sc = scorePhrase(fields, { phrase: t.name, weight: 2.2, requireBounds: t.name.length <= 5 });
      if (sc > 0) addCandidate(t.name, sc + dbBoost);
    }
  };

  // Stage 1: Cleaned Title
  scoreLayer([makeField(cleanedTitle, 3.5)], 1.5, 1.0);

  // Stage 2: Cleaned Description (Explicit Genres + Cleaned Synopsis)
  scoreLayer(
    [
      makeField(parsedDesc.explicitGenres, 2.8),
      makeField(parsedDesc.cleanedHead, 1.6),
      makeField(parsedDesc.cleanedTail, 1.0),
    ],
    1.2,
    0.85
  );

  // Stage 3: Selective Hashtags & Keywords fallback ONLY when < TargetAutoTags (6)
  if (tagScores.size < TARGET_AUTO_TAGS) {
    const seenRaw = new Set<string>();
    for (const tok of [...parsedDesc.rawHashtags, ...(input.keywords || [])]) {
      if (tagScores.size >= TARGET_AUTO_TAGS) break;
      const col = normalizeCollapsedKey(tok);
      if (!col || seenRaw.has(col)) continue;
      seenRaw.add(col);
      if (isSpamOrMetaTag(tok, slugifyVietnamese(tok), col, blockedAuthors)) continue;

      const canon = resolveCanonicalTagName(tok);
      if (canon) {
        if (!collapsedToSlug.has(normalizeCollapsedKey(canon))) {
          addCandidate(canon, 2.4);
        }
        continue;
      }

      const tokSlug = slugifyVietnamese(tok.replace(/^#+/, '').replace(/[-_]/g, ' '));
      const matched = cleanDbByCollapsed.get(col) || (tokSlug ? cleanDbBySlug.get(tokSlug) : undefined);
      if (matched && !collapsedToSlug.has(normalizeCollapsedKey(matched.name))) {
        addCandidate(matched.name, 2.1);
      }
    }
  }

  for (const t of input.existingTags || []) addCandidate(t, 4.5);

  pruneRedundantTags(tagScores, tagNames);

  if (tagScores.size < MIN_AUTO_TAGS) {
    if (selectedCat?.name) {
      const catTag = COMPOSITE_CATEGORY_FALLBACKS[selectedCat.name.trim().toLowerCase()] || selectedCat.name;
      addCandidate(catTag, 2.0);
    }
    const companions = (selectedCat?.slug && CATEGORY_COMPANIONS[selectedCat.slug.toLowerCase()]) || [];
    companions.forEach((comp, idx) => {
      if (tagScores.size < MIN_AUTO_TAGS) addCandidate(comp, 1.5 - idx * 0.1);
    });
    for (const fb of ['Sảng Văn', 'Huyền Huyễn', 'Tiên Hiệp']) {
      if (tagScores.size >= MIN_AUTO_TAGS) break;
      addCandidate(fb, 0.8);
    }
  }

  const ranked = Array.from(tagScores.entries())
    .map(([slug, score]) => ({
      slug,
      name: tagNames.get(slug) || slug,
      score,
    }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.name.localeCompare(b.name)))
    .slice(0, MAX_AUTO_TAGS);

  const tags: SuggestedTagItem[] = ranked.map((r) => {
    const existing = cleanDbBySlug.get(r.slug);
    return {
      id: existing?.id,
      name: existing?.name?.trim() || r.name,
      slug: r.slug,
      isNew: !existing,
      score: r.score,
    };
  });

  return {
    categoryId: selectedCat?.id || 1,
    categoryName: selectedCat?.name || '',
    categorySlug: selectedCat?.slug || '',
    categoryConfidence: catConf,
    reasons,
    tags,
  };
}
