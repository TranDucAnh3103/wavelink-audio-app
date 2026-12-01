import { Category, Tag } from '@/types';
import { slugifyVietnamese } from '@/lib/slug';

export const MIN_AUTO_TAGS = 3;
export const MAX_AUTO_TAGS = 12;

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
}

interface CategoryRule {
  targetSlugs: string[];
  targetNames: string[];
  terms: WeightedTerm[];
}

interface TagRule {
  name: string;
  base: number;
  terms: WeightedTerm[];
}

interface PreparedField {
  lower: string;
  ascii: string;
  weight: number;
}

const SPAM_TAG_SLUGS = new Set([
  'youtube', 'shorts', 'short', 'fyp', 'viral', 'trending', 'xuhuong', 'xu-huong',
  'subscribe', 'dangky', 'dang-ky', 'like', 'share', 'follow', 'video', 'podcast',
  'podcastviet', 'reviewphim', 'review-phim', 'audiotruyen', 'audio-truyen',
  'truyenaudio', 'truyen-audio', 'nghetruyen', 'nghe-truyen', 'doctruyen',
  'doc-truyen', 'truyenhay', 'truyen-hay', 'radio', 'relax', 'sleep', 'nhacthugian',
  'asmr', 'top1', 'hd', '4k', 'vietsub', 'thuyetminh', 'official',
]);

const HASHTAG_CANONICAL_MAP: Record<string, string> = {
  tienhiep: 'Tiên Hiệp',
  tutien: 'Tu Tiên',
  tuchan: 'Tu Chân',
  kiemhiep: 'Kiếm Hiệp',
  vohiep: 'Võ Hiệp',
  huyenhuyen: 'Huyền Huyễn',
  xuyenkhong: 'Xuyên Không',
  xuyenviet: 'Xuyên Không',
  xuyennhanh: 'Xuyên Nhanh',
  khoaixuyen: 'Khoái Xuyên',
  xuyenthu: 'Xuyên Thư',
  phanxuyen: 'Phản Xuyên',
  trongsinh: 'Trọng Sinh',
  taisinh: 'Trọng Sinh',
  dothi: 'Đô Thị',
  dothitutien: 'Đô Thị Tu Tiên',
  kinhdi: 'Kinh Dị',
  truyenma: 'Truyện Ma',
  linhdi: 'Linh Dị',
  quytacquaidam: 'Quy Tắc Quái Đàm',
  matthe: 'Mạt Thế',
  tanthe: 'Mạt Thế',
  tanthetaisinh: 'Tận Thế Tái Sinh',
  khoahuyen: 'Khoa Huyễn',
  vongdu: 'Võng Du',
  hethong: 'Hệ Thống',
  diemanh: 'Điểm Danh',
  diemdanh: 'Điểm Danh',
  dinang: 'Dị Năng',
  audiobook: 'Audiobook',
  sachnoi: 'Sách Nói',
  trinhtham: 'Trinh Thám',
  ngontinh: 'Ngôn Tình',
  cungdau: 'Cung Đấu',
  giadau: 'Gia Đấu',
  lichsu: 'Lịch Sử Quân Sự',
  quansu: 'Quân Sự',
  haihuoc: 'Hài Hước',
  haibua: 'Hài Bựa',
  tongtai: 'Tổng Tài',
  tronbo: 'Full Trọn Bộ',
  full: 'Full Trọn Bộ',
  fulltronbo: 'Full Trọn Bộ',
  vodich: 'Vô Địch Lưu',
  vodichluu: 'Vô Địch Lưu',
  caudao: 'Cẩu Đạo',
  hacam: 'Hắc Ám',
  haucung: 'Hậu Cung',
  donnuchinh: 'Đơn Nữ Chính',
  khongnuchinh: 'Không Nữ Chính',
  sangvan: 'Sảng Văn',
  vamat: 'Vả Mặt',
  thongminh: 'Thông Minh',
  thanhao: 'Thần Hào',
  phamnhanluu: 'Phàm Nhân Lưu',
  giaheoanho: 'Giả Heo Ăn Hổ',
  satphatquyetdoan: 'Sát Phạt Quyết Đoán',
  toandanchuyenchuc: 'Toàn Dân Chuyển Chức',
  lanhchua: 'Lãnh Chúa Chiến Tranh',
  lanhchuachientranh: 'Lãnh Chúa Chiến Tranh',
  nuoithucung: 'Nuôi Thú Cưng',
  khonggiantuythan: 'Không Gian Tùy Thân',
  tienhoavohan: 'Tiến Hóa Vô Hạn',
  tramlanbaokich: 'Trăm Lần Bạo Kích',
  datudaphuc: 'Đa Tử Đa Phúc',
  linhkhikhoiphuc: 'Linh Khí Khôi Phục',
  toancaocaovo: 'Toàn Cầu Cao Võ',
  honghoang: 'Hồng Hoang',
  dongnhan: 'Đồng Nhân',
  digioi: 'Dị Giới',
  kyhuyen: 'Kỳ Huyễn',
  truyenngan: 'Truyện Ngắn',
  audiodai: 'Audio Dài',
  bachngocsach: 'Bạch Ngọc Sách',
  ngotsung: 'Ngọt Sủng',
  nucuong: 'Nữ Cường',
  phevatnghichtap: 'Phế Vật Nghịch Tập',
  phanphai: 'Phản Phái',
  laoluc: 'Lão Lục',
};

const CATEGORY_RULES: CategoryRule[] = [
  {
    targetSlugs: ['tien-hiep'],
    targetNames: ['Tiên Hiệp'],
    terms: [
      { phrase: 'tiên hiệp', weight: 5.0 },
      { phrase: 'tu tiên', weight: 4.2 },
      { phrase: 'tu chân', weight: 4.0 },
      { phrase: 'phi thăng', weight: 3.5 },
      { phrase: 'kim đan', weight: 2.5 },
      { phrase: 'nguyên anh', weight: 2.5 },
      { phrase: 'luyện khí', weight: 2.5 },
      { phrase: 'độ kiếp', weight: 2.5 },
      { phrase: 'trường sinh', weight: 2.4 },
      { phrase: 'tông môn', weight: 2.2 },
    ],
  },
  {
    targetSlugs: ['kiem-hiep'],
    targetNames: ['Kiếm Hiệp'],
    terms: [
      { phrase: 'kiếm hiệp', weight: 5.0 },
      { phrase: 'võ hiệp', weight: 4.5 },
      { phrase: 'giang hồ', weight: 3.5 },
      { phrase: 'võ lâm', weight: 3.5 },
      { phrase: 'kim dung', weight: 3.8 },
      { phrase: 'cổ long', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['huyen-huyen'],
    targetNames: ['Huyền Huyễn'],
    terms: [
      { phrase: 'huyền huyễn', weight: 5.0 },
      { phrase: 'đấu khí', weight: 3.5 },
      { phrase: 'đấu la', weight: 3.2 },
      { phrase: 'đấu phá', weight: 3.2 },
      { phrase: 'võ hồn', weight: 3.0 },
      { phrase: 'huyết mạch', weight: 2.4 },
      { phrase: 'tu luyện', weight: 2.2 },
    ],
  },
  {
    targetSlugs: ['xuyen-nhanh'],
    targetNames: ['Xuyên Nhanh'],
    terms: [
      { phrase: 'xuyên nhanh', weight: 5.5 },
      { phrase: 'khoái xuyên', weight: 5.2 },
      { phrase: 'nhanh xuyên', weight: 4.8 },
    ],
  },
  {
    targetSlugs: ['xuyen-khong'],
    targetNames: ['Xuyên Không'],
    terms: [
      { phrase: 'xuyên không', weight: 5.0 },
      { phrase: 'xuyên việt', weight: 4.5 },
      { phrase: 'xuyên thư', weight: 4.2 },
      { phrase: 'xuyên thành', weight: 3.5 },
      { phrase: 'phản xuyên', weight: 4.0 },
    ],
  },
  {
    targetSlugs: ['he-thong'],
    targetNames: ['Hệ Thống'],
    terms: [
      { phrase: 'hệ thống', weight: 4.6 },
      { phrase: 'điểm danh', weight: 3.6 },
      { phrase: 'ký tên', weight: 3.4 },
      { phrase: 'trăm lần bạo kích', weight: 3.8 },
      { phrase: 'đa tử đa phúc', weight: 3.4 },
      { phrase: 'nhặt thuộc tính', weight: 3.2 },
    ],
  },
  {
    targetSlugs: ['trong-sinh'],
    targetNames: ['Trọng Sinh'],
    terms: [
      { phrase: 'trọng sinh', weight: 5.0 },
      { phrase: 'tái sinh', weight: 4.0 },
      { phrase: 'trùng sinh', weight: 4.8 },
      { phrase: 'sống lại', weight: 3.5 },
    ],
  },
  {
    targetSlugs: ['do-thi'],
    targetNames: ['Đô Thị'],
    terms: [
      { phrase: 'đô thị', weight: 4.6 },
      { phrase: 'thương trường', weight: 3.2 },
      { phrase: 'hào môn', weight: 3.4 },
      { phrase: 'tổng tài', weight: 3.5 },
      { phrase: 'thần hào', weight: 4.0 },
      { phrase: 'ở rể', weight: 3.8 },
      { phrase: 'ngôn tình', weight: 3.2 },
      { phrase: 'quan trường', weight: 3.4 },
    ],
  },
  {
    targetSlugs: ['mat-the'],
    targetNames: ['Mạt Thế'],
    terms: [
      { phrase: 'mạt thế', weight: 5.2 },
      { phrase: 'tận thế', weight: 4.8 },
      { phrase: 'thây ma', weight: 4.2 },
      { phrase: 'tang thi', weight: 4.2 },
      { phrase: 'zombie', weight: 4.0 },
      { phrase: 'sinh tồn', weight: 2.4 },
    ],
  },
  {
    targetSlugs: ['vong-du'],
    targetNames: ['Võng Du'],
    terms: [
      { phrase: 'võng du', weight: 5.2 },
      { phrase: 'game online', weight: 4.5 },
      { phrase: 'thực tế ảo', weight: 4.0 },
      { phrase: 'toàn dân chuyển chức', weight: 4.4 },
      { phrase: 'chuyển chức', weight: 3.5 },
    ],
  },
  {
    targetSlugs: ['di-nang'],
    targetNames: ['Dị Năng'],
    terms: [
      { phrase: 'dị năng', weight: 5.0 },
      { phrase: 'siêu năng lực', weight: 4.5 },
      { phrase: 'linh khí khôi phục', weight: 3.6 },
      { phrase: 'cao võ', weight: 3.4 },
    ],
  },
  {
    targetSlugs: ['vo-dich'],
    targetNames: ['Vô Địch Lưu'],
    terms: [
      { phrase: 'vô địch lưu', weight: 5.2 },
      { phrase: 'vô địch', weight: 3.4 },
      { phrase: 'mãn cấp', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['sang-van'],
    targetNames: ['Sảng Văn'],
    terms: [
      { phrase: 'sảng văn', weight: 5.0 },
      { phrase: 'vả mặt', weight: 3.6 },
      { phrase: 'giả heo ăn hổ', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['lich-su-quan-su'],
    targetNames: ['Lịch Sử Quân Sự'],
    terms: [
      { phrase: 'lịch sử quân sự', weight: 5.5 },
      { phrase: 'lịch sử', weight: 3.8 },
      { phrase: 'quân sự', weight: 4.2 },
      { phrase: 'tam quốc', weight: 3.8 },
      { phrase: 'chiến tranh', weight: 3.0 },
    ],
  },
  {
    targetSlugs: ['ma-kinh-di', 'linh-di', 'kinh-di'],
    targetNames: ['Linh Dị Ma Quái', 'Kinh Dị'],
    terms: [
      { phrase: 'linh dị ma quái', weight: 5.5 },
      { phrase: 'linh dị', weight: 4.8 },
      { phrase: 'kinh dị', weight: 4.8 },
      { phrase: 'truyện ma', weight: 5.0 },
      { phrase: 'nguyễn ngọc ngạn', weight: 5.2 },
      { phrase: 'quy tắc quái đàm', weight: 4.6 },
      { phrase: 'trinh thám', weight: 3.2 },
    ],
  },
  {
    targetSlugs: ['dong-nhan'],
    targetNames: ['Đồng Nhân'],
    terms: [
      { phrase: 'đồng nhân', weight: 5.2 },
      { phrase: 'naruto', weight: 4.2, requireBounds: true },
      { phrase: 'one piece', weight: 4.2 },
      { phrase: 'marvel', weight: 4.0, requireBounds: true },
    ],
  },
  {
    targetSlugs: ['cung-dau'],
    targetNames: ['Cung Đấu Gia Đấu'],
    terms: [
      { phrase: 'cung đấu gia đấu', weight: 5.5 },
      { phrase: 'cung đấu', weight: 5.0 },
      { phrase: 'gia đấu', weight: 4.8 },
      { phrase: 'trạch đấu', weight: 4.5 },
    ],
  },
  {
    targetSlugs: ['khoa-huyen'],
    targetNames: ['Khoa Huyễn'],
    terms: [
      { phrase: 'khoa huyễn', weight: 5.2 },
      { phrase: 'viễn tưởng', weight: 3.8 },
      { phrase: 'cơ giáp', weight: 4.2 },
      { phrase: 'tinh tế', weight: 3.8 },
    ],
  },
  {
    targetSlugs: ['di-gioi'],
    targetNames: ['Dị Giới'],
    terms: [
      { phrase: 'dị giới', weight: 5.0 },
      { phrase: 'dị thế', weight: 4.2 },
    ],
  },
  {
    targetSlugs: ['ky-huyen'],
    targetNames: ['Kỳ Huyễn'],
    terms: [
      { phrase: 'kỳ huyễn', weight: 5.0 },
      { phrase: 'ma pháp', weight: 3.8 },
      { phrase: 'tây huyễn', weight: 4.4 },
    ],
  },
];

const TAG_RULES: TagRule[] = [
  { name: 'Tiên Hiệp', base: 2.0, terms: [{ phrase: 'tiên hiệp', weight: 3.0 }, { phrase: 'phi thăng', weight: 2.0 }] },
  { name: 'Tu Tiên', base: 2.0, terms: [{ phrase: 'tu tiên', weight: 3.2 }, { phrase: 'tu chân', weight: 2.6 }, { phrase: 'kim đan', weight: 2.0 }, { phrase: 'nguyên anh', weight: 2.0 }] },
  { name: 'Kiếm Hiệp', base: 2.0, terms: [{ phrase: 'kiếm hiệp', weight: 3.0 }, { phrase: 'võ hiệp', weight: 2.8 }, { phrase: 'giang hồ', weight: 2.2 }, { phrase: 'võ lâm', weight: 2.2 }] },
  { name: 'Huyền Huyễn', base: 2.0, terms: [{ phrase: 'huyền huyễn', weight: 3.0 }, { phrase: 'đấu khí', weight: 2.2 }, { phrase: 'võ hồn', weight: 2.2 }] },
  { name: 'Xuyên Không', base: 2.0, terms: [{ phrase: 'xuyên không', weight: 3.0 }, { phrase: 'xuyên việt', weight: 2.5 }] },
  { name: 'Xuyên Nhanh', base: 2.0, terms: [{ phrase: 'xuyên nhanh', weight: 3.2 }, { phrase: 'khoái xuyên', weight: 3.0 }] },
  { name: 'Xuyên Qua Dị Giới', base: 2.2, terms: [{ phrase: 'xuyên qua dị giới', weight: 3.5 }, { phrase: 'dị giới', weight: 1.6 }] },
  { name: 'Xuyên Thư', base: 2.2, terms: [{ phrase: 'xuyên thư', weight: 3.4 }, { phrase: 'xuyên thành', weight: 2.0 }] },
  { name: 'Phản Xuyên', base: 2.2, terms: [{ phrase: 'phản xuyên', weight: 3.4 }] },
  { name: 'Trọng Sinh', base: 2.0, terms: [{ phrase: 'trọng sinh', weight: 3.0 }, { phrase: 'trùng sinh', weight: 2.8 }, { phrase: 'tái sinh', weight: 2.2 }, { phrase: 'sống lại', weight: 2.2 }] },
  { name: 'Đô Thị', base: 1.8, terms: [{ phrase: 'đô thị', weight: 2.8 }] },
  { name: 'Đô Thị Tu Tiên', base: 2.4, terms: [{ phrase: 'đô thị tu tiên', weight: 3.8 }] },
  { name: 'Kinh Dị', base: 2.0, terms: [{ phrase: 'kinh dị', weight: 3.0 }, { phrase: 'rùng rợn', weight: 2.4 }] },
  { name: 'Truyện Ma', base: 2.0, terms: [{ phrase: 'truyện ma', weight: 3.4 }, { phrase: 'nguyễn ngọc ngạn', weight: 3.2 }, { phrase: 'bắt ma', weight: 2.2 }] },
  { name: 'Linh Dị', base: 2.0, terms: [{ phrase: 'linh dị', weight: 3.2 }, { phrase: 'trừ tà', weight: 2.4 }, { phrase: 'đạo sĩ', weight: 2.0 }] },
  { name: 'Quy Tắc Quái Đàm', base: 2.4, terms: [{ phrase: 'quy tắc quái đàm', weight: 3.8 }, { phrase: 'quái đàm', weight: 2.8 }] },
  { name: 'Mạt Thế', base: 2.0, terms: [{ phrase: 'mạt thế', weight: 3.2 }, { phrase: 'tận thế', weight: 2.8 }, { phrase: 'thây ma', weight: 2.6 }, { phrase: 'zombie', weight: 2.5 }] },
  { name: 'Tận Thế Tái Sinh', base: 2.4, terms: [{ phrase: 'tận thế tái sinh', weight: 3.8 }, { phrase: 'mạt thế trọng sinh', weight: 3.6 }] },
  { name: 'Khoa Huyễn', base: 2.0, terms: [{ phrase: 'khoa huyễn', weight: 3.0 }, { phrase: 'cơ giáp', weight: 2.4 }, { phrase: 'tinh tế', weight: 2.4 }] },
  { name: 'Võng Du', base: 2.0, terms: [{ phrase: 'võng du', weight: 3.2 }, { phrase: 'game online', weight: 2.8 }, { phrase: 'thực tế ảo', weight: 2.5 }] },
  { name: 'Dị Năng', base: 2.0, terms: [{ phrase: 'dị năng', weight: 3.0 }, { phrase: 'siêu năng lực', weight: 2.8 }] },
  { name: 'Lịch Sử Quân Sự', base: 2.0, terms: [{ phrase: 'lịch sử quân sự', weight: 3.4 }, { phrase: 'lịch sử', weight: 2.2 }, { phrase: 'quân sự', weight: 2.6 }] },
  { name: 'Đồng Nhân', base: 2.2, terms: [{ phrase: 'đồng nhân', weight: 3.4 }, { phrase: 'naruto', weight: 2.6, requireBounds: true }] },
  { name: 'Cung Đấu', base: 2.0, terms: [{ phrase: 'cung đấu', weight: 3.2 }, { phrase: 'hoàng cung', weight: 2.2 }] },
  { name: 'Gia Đấu', base: 2.0, terms: [{ phrase: 'gia đấu', weight: 3.2 }, { phrase: 'trạch đấu', weight: 3.0 }] },
  { name: 'Trinh Thám', base: 2.0, terms: [{ phrase: 'trinh thám', weight: 3.2 }, { phrase: 'phá án', weight: 2.8 }] },
  { name: 'Ngôn Tình', base: 2.0, terms: [{ phrase: 'ngôn tình', weight: 3.2 }, { phrase: 'tình cảm', weight: 2.0 }] },
  { name: 'Hệ Thống', base: 2.0, terms: [{ phrase: 'hệ thống', weight: 3.0 }, { phrase: 'ký chủ', weight: 2.2 }] },
  { name: 'Điểm Danh', base: 2.2, terms: [{ phrase: 'điểm danh', weight: 3.2 }, { phrase: 'ký tên', weight: 2.8 }] },
  { name: 'Không Gian Tùy Thân', base: 2.3, terms: [{ phrase: 'không gian tùy thân', weight: 3.6 }, { phrase: 'linh tuyền', weight: 2.2 }] },
  { name: 'Tiến Hóa Vô Hạn', base: 2.3, terms: [{ phrase: 'tiến hóa vô hạn', weight: 3.6 }, { phrase: 'tiến hóa', weight: 2.2 }] },
  { name: 'Trăm Lần Bạo Kích', base: 2.4, terms: [{ phrase: 'trăm lần bạo kích', weight: 3.8 }, { phrase: 'vạn lần bạo kích', weight: 3.6 }, { phrase: 'bạo kích', weight: 2.5 }] },
  { name: 'Toàn Dân Chuyển Chức', base: 2.4, terms: [{ phrase: 'toàn dân chuyển chức', weight: 3.8 }, { phrase: 'chuyển chức', weight: 2.5 }] },
  { name: 'Lãnh Chúa Chiến Tranh', base: 2.4, terms: [{ phrase: 'lãnh chúa chiến tranh', weight: 3.8 }, { phrase: 'lãnh chúa', weight: 2.6 }] },
  { name: 'Nuôi Thú Cưng', base: 2.2, terms: [{ phrase: 'nuôi thú cưng', weight: 3.4 }, { phrase: 'ngự thú', weight: 3.2 }] },
  { name: 'Đa Tử Đa Phúc', base: 2.4, terms: [{ phrase: 'đa tử đa phúc', weight: 3.8 }] },
  { name: 'Linh Khí Khôi Phục', base: 2.4, terms: [{ phrase: 'linh khí khôi phục', weight: 3.8 }] },
  { name: 'Toàn Cầu Cao Võ', base: 2.4, terms: [{ phrase: 'toàn cầu cao võ', weight: 3.8 }, { phrase: 'cao võ', weight: 2.6 }] },
  { name: 'Vô Địch Lưu', base: 2.0, terms: [{ phrase: 'vô địch lưu', weight: 3.4 }, { phrase: 'vô địch', weight: 2.4 }, { phrase: 'mãn cấp', weight: 2.6 }] },
  { name: 'Sảng Văn', base: 2.0, terms: [{ phrase: 'sảng văn', weight: 3.2 }, { phrase: 'cực sảng', weight: 2.6 }] },
  { name: 'Cẩu Đạo', base: 2.2, terms: [{ phrase: 'cẩu đạo', weight: 3.4 }, { phrase: 'ẩn nhẫn', weight: 2.4 }, { phrase: 'ổn trọng', weight: 2.4 }] },
  { name: 'Phàm Nhân Lưu', base: 2.2, terms: [{ phrase: 'phàm nhân lưu', weight: 3.4 }, { phrase: 'phàm nhân', weight: 2.2 }] },
  { name: 'Giả Heo Ăn Hổ', base: 2.3, terms: [{ phrase: 'giả heo ăn hổ', weight: 3.6 }, { phrase: 'heo ăn thịt hổ', weight: 3.6 }] },
  { name: 'Sát Phạt Quyết Đoán', base: 2.2, terms: [{ phrase: 'sát phạt quyết đoán', weight: 3.6 }, { phrase: 'sát phạt', weight: 2.8 }] },
  { name: 'Thông Minh', base: 1.9, terms: [{ phrase: 'thông minh', weight: 2.8 }, { phrase: 'mưu lược', weight: 2.4 }, { phrase: 'trí tuệ', weight: 2.2 }] },
  { name: 'Hắc Ám', base: 2.1, terms: [{ phrase: 'hắc ám', weight: 3.2 }, { phrase: 'phản diện', weight: 2.2 }] },
  { name: 'Vả Mặt', base: 2.1, terms: [{ phrase: 'vả mặt', weight: 3.2 }, { phrase: 'đánh mặt', weight: 3.0 }] },
  { name: 'Hài Bựa', base: 2.0, terms: [{ phrase: 'hài bựa', weight: 3.4 }, { phrase: 'lầy lội', weight: 2.6 }] },
  { name: 'Hài Hước', base: 1.9, terms: [{ phrase: 'hài hước', weight: 3.0 }, { phrase: 'tấu hài', weight: 2.6 }] },
  { name: 'Thần Hào', base: 2.1, terms: [{ phrase: 'thần hào', weight: 3.4 }, { phrase: 'tỷ phú', weight: 2.4 }] },
  { name: 'Tổng Tài', base: 2.0, terms: [{ phrase: 'tổng tài', weight: 3.2 }, { phrase: 'bá tổng', weight: 2.8 }] },
  { name: 'Ở Rể', base: 2.1, terms: [{ phrase: 'ở rể', weight: 3.4 }] },
  { name: 'Phế Vật Nghịch Tập', base: 2.2, terms: [{ phrase: 'phế vật nghịch tập', weight: 3.6 }, { phrase: 'nghịch tập', weight: 2.6 }] },
  { name: 'Hậu Cung', base: 2.1, terms: [{ phrase: 'hậu cung', weight: 3.4 }, { phrase: 'nhiều vợ', weight: 2.6 }, { phrase: 'harem', weight: 2.8, requireBounds: true }] },
  { name: 'Đơn Nữ Chính', base: 2.2, terms: [{ phrase: 'đơn nữ chính', weight: 3.5 }] },
  { name: 'Không Nữ Chính', base: 2.2, terms: [{ phrase: 'không nữ chính', weight: 3.5 }, { phrase: 'vô cp', weight: 3.2 }] },
  { name: 'Sách Nói', base: 1.8, terms: [{ phrase: 'sách nói', weight: 3.0 }, { phrase: 'kỹ năng sống', weight: 2.2 }] },
  { name: 'Audiobook', base: 1.7, terms: [{ phrase: 'audiobook', weight: 2.8 }] },
  { name: 'Full Trọn Bộ', base: 1.9, terms: [{ phrase: 'trọn bộ', weight: 2.6 }, { phrase: 'full bộ', weight: 2.8 }, { phrase: 'hoàn thành', weight: 2.2 }] },
  { name: 'Truyện Ngắn', base: 1.9, terms: [{ phrase: 'truyện ngắn', weight: 3.0 }] },
];

const CATEGORY_COMPANIONS: Record<string, string[]> = {
  'tien-hiep': ['Tiên Hiệp', 'Tu Tiên', 'Sảng Văn', 'Audio Dài'],
  'kiem-hiep': ['Kiếm Hiệp', 'Giang Hồ', 'Sát Phạt Quyết Đoán', 'Full Trọn Bộ'],
  'huyen-huyen': ['Huyền Huyễn', 'Vô Địch Lưu', 'Dị Giới', 'Sảng Văn'],
  'xuyen-khong': ['Xuyên Không', 'Thông Minh', 'Xuyên Qua Dị Giới', 'Sảng Văn'],
  'xuyen-nhanh': ['Xuyên Nhanh', 'Xuyên Không', 'Thông Minh', 'Sảng Văn'],
  'he-thong': ['Hệ Thống', 'Sảng Văn', 'Thông Minh', 'Vô Địch Lưu'],
  'trong-sinh': ['Trọng Sinh', 'Thông Minh', 'Vả Mặt', 'Sảng Văn'],
  'vong-du': ['Võng Du', 'Sảng Văn', 'Thông Minh', 'Tiến Độ Nhanh'],
  'mat-the': ['Mạt Thế', 'Tận Thế Tái Sinh', 'Dị Năng', 'Sát Phạt Quyết Đoán'],
  'di-nang': ['Dị Năng', 'Sảng Văn', 'Linh Khí Khôi Phục', 'Đô Thị'],
  'vo-dich': ['Vô Địch Lưu', 'Sảng Văn', 'Vả Mặt', 'Full Trọn Bộ'],
  'sang-van': ['Sảng Văn', 'Vả Mặt', 'Thông Minh', 'Tiến Độ Nhanh'],
  'lich-su-quan-su': ['Lịch Sử Quân Sự', 'Thông Minh', 'Sát Phạt Quyết Đoán', 'Full Trọn Bộ'],
  'ma-kinh-di': ['Linh Dị', 'Truyện Ma', 'Kinh Dị', 'Quy Tắc Quái Đàm'],
  'dong-nhan': ['Đồng Nhân', 'Xuyên Không', 'Sảng Văn', 'Thông Minh'],
  'cung-dau': ['Cung Đấu', 'Gia Đấu', 'Thông Minh', 'Ngôn Tình'],
  'khoa-huyen': ['Khoa Huyễn', 'Thông Minh', 'Tiến Hóa Vô Hạn', 'Sảng Văn'],
  'do-thi': ['Đô Thị', 'Sảng Văn', 'Vả Mặt', 'Thần Hào'],
  'di-gioi': ['Dị Giới', 'Xuyên Qua Dị Giới', 'Huyền Huyễn', 'Sảng Văn'],
  'ky-huyen': ['Kỳ Huyễn', 'Dị Giới', 'Huyền Huyễn', 'Thông Minh'],
};

export function removeVietnameseAccents(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function isAlphaNum(ch: string): boolean {
  return /[\p{L}\p{N}]/u.test(ch);
}

function containsPhrase(haystack: string, needle: string, requireBounds: boolean): boolean {
  if (!haystack || !needle) return false;
  let idx = 0;
  while (true) {
    const pos = haystack.indexOf(needle, idx);
    if (pos === -1) return false;
    const end = pos + needle.length;
    if (!requireBounds) return true;
    const prevOk = pos === 0 || !isAlphaNum(haystack[pos - 1]);
    const nextOk = end >= haystack.length || !isAlphaNum(haystack[end]);
    if (prevOk && nextOk) return true;
    idx = pos + needle.length;
  }
}

function scorePhrase(fields: PreparedField[], term: WeightedTerm): number {
  const lower = term.phrase.trim().toLowerCase();
  if (!lower) return 0;
  const ascii = removeVietnameseAccents(lower);
  const needBounds = Boolean(term.requireBounds || ascii.length <= 4);

  let total = 0;
  for (const f of fields) {
    if (!f.lower) continue;
    if (containsPhrase(f.lower, lower, needBounds)) {
      total += term.weight * f.weight;
      continue;
    }
    if (ascii && containsPhrase(f.ascii, ascii, needBounds)) {
      total += term.weight * f.weight * 0.85;
    }
  }
  return total;
}

function formatDisplayTagName(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Classifies a story offline/client-side matching DB categories & tags, ensuring 3..12 tags.
 */
export function classifyStoryMetadata(
  input: ClassifyStoryInput,
  dbCategories: Category[] = [],
  dbTags: Tag[] = []
): StoryClassificationResult {
  const desc = (input.description || '').trim();
  const descHead = desc.slice(0, 500);
  const descTail = desc.slice(500);
  const keywordsJoined = (input.keywords || []).join(' , ');

  const fields: PreparedField[] = [
    {
      lower: (input.title || '').toLowerCase().trim(),
      ascii: removeVietnameseAccents(input.title || ''),
      weight: 3.0,
    },
    {
      lower: keywordsJoined.toLowerCase().trim(),
      ascii: removeVietnameseAccents(keywordsJoined),
      weight: 2.2,
    },
    {
      lower: descHead.toLowerCase().trim(),
      ascii: removeVietnameseAccents(descHead),
      weight: 1.4,
    },
    {
      lower: descTail.toLowerCase().trim(),
      ascii: removeVietnameseAccents(descTail),
      weight: 0.9,
    },
    {
      lower: (input.author || '').toLowerCase().trim(),
      ascii: removeVietnameseAccents(input.author || ''),
      weight: 0.8,
    },
  ];

  // 1. Score Categories dynamically against DB categories
  let selectedCat: Category | undefined;
  let catConf = 0.2;
  let reasons: string[] = [];

  if (dbCategories.length > 0) {
    const scores = new Map<number, number>();
    const reasonsMap = new Map<number, string[]>();

    for (const cat of dbCategories) {
      const cname = cat.name.trim().toLowerCase();
      if (cname) {
        const sc = scorePhrase(fields, { phrase: cname, weight: 4.0, requireBounds: cname.length <= 5 });
        if (sc > 0) {
          scores.set(cat.id, (scores.get(cat.id) || 0) + sc);
          reasonsMap.set(cat.id, [...(reasonsMap.get(cat.id) || []), `Khớp thể loại "${cat.name}"`]);
        }
      }
      const slugWords = cat.slug.replace(/-/g, ' ').trim();
      if (slugWords && slugWords !== cname) {
        const sc = scorePhrase(fields, { phrase: slugWords, weight: 3.2, requireBounds: slugWords.length <= 5 });
        if (sc > 0) {
          scores.set(cat.id, (scores.get(cat.id) || 0) + sc);
        }
      }
    }

    for (const rule of CATEGORY_RULES) {
      const target =
        dbCategories.find((c) => rule.targetSlugs.some((s) => c.slug.toLowerCase().includes(s))) ||
        dbCategories.find((c) =>
          rule.targetNames.some((n) =>
            removeVietnameseAccents(c.name).includes(removeVietnameseAccents(n))
          )
        );
      if (!target) continue;
      let sc = 0;
      const matched: string[] = [];
      for (const term of rule.terms) {
        const pts = scorePhrase(fields, term);
        if (pts > 0) {
          sc += pts;
          if (matched.length < 3) matched.push(term.phrase);
        }
      }
      if (sc > 0) {
        scores.set(target.id, (scores.get(target.id) || 0) + sc);
        if (matched.length > 0) {
          reasonsMap.set(target.id, [...(reasonsMap.get(target.id) || []), matched.join(', ')]);
        }
      }
    }

    let bestScore = -1;
    for (const cat of dbCategories) {
      const sc = scores.get(cat.id) || 0;
      if (sc > bestScore) {
        bestScore = sc;
        selectedCat = cat;
      }
    }

    if (bestScore > 0 && selectedCat) {
      catConf = Math.min(1, bestScore / 20);
      reasons = reasonsMap.get(selectedCat.id) || [];
    } else {
      selectedCat =
        dbCategories.find((c) => c.slug === 'huyen-huyen' || c.slug === 'sang-van') ||
        dbCategories[0];
      reasons = ['Gợi ý mặc định theo kho thể loại'];
    }
  }

  // 2. Collect candidate tags
  const dbTagBySlug = new Map<string, Tag>();
  for (const t of dbTags) {
    const s = t.slug?.trim() || slugifyVietnamese(t.name);
    if (s) dbTagBySlug.set(s.toLowerCase(), t);
    const ns = slugifyVietnamese(t.name);
    if (ns && !dbTagBySlug.has(ns)) dbTagBySlug.set(ns, t);
  }

  const tagScores = new Map<string, number>();
  const tagNames = new Map<string, string>();

  const addCandidate = (rawName: string, score: number) => {
    const clean = rawName.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (!clean || clean.length > 36) return;
    const slug = slugifyVietnamese(clean);
    if (!slug || slug.length < 2 || SPAM_TAG_SLUGS.has(slug)) return;
    const existing = dbTagBySlug.get(slug);
    const displayName = existing?.name?.trim() || clean;
    if (!tagNames.has(slug)) tagNames.set(slug, displayName);
    const prev = tagScores.get(slug);
    tagScores.set(slug, prev === undefined ? score : Math.max(prev, score) + Math.min(prev, score) * 0.2);
  };

  for (const t of dbTags) {
    const slug = t.slug?.toLowerCase() || slugifyVietnamese(t.name);
    if (!slug || SPAM_TAG_SLUGS.has(slug)) continue;
    const sc = scorePhrase(fields, { phrase: t.name, weight: 2.2, requireBounds: t.name.length <= 4 });
    if (sc > 0) addCandidate(t.name, sc + 1.5);
  }

  for (const rule of TAG_RULES) {
    let sc = 0;
    for (const term of rule.terms) sc += scorePhrase(fields, term);
    if (sc > 0) addCandidate(rule.name, sc + rule.base);
  }

  const processRawToken = (raw: string, baseScore: number) => {
    const clean = raw.replace(/^#+/, '').trim();
    if (!clean) return;
    const collapsed = removeVietnameseAccents(clean).replace(/[-_\s]/g, '');
    if (HASHTAG_CANONICAL_MAP[collapsed]) {
      addCandidate(HASHTAG_CANONICAL_MAP[collapsed], baseScore + 0.8);
      return;
    }
    const words = clean.replace(/[-_]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 4) return;
    const formatted = formatDisplayTagName(words.join(' '));
    const slug = slugifyVietnamese(formatted);
    if (!slug || SPAM_TAG_SLUGS.has(slug) || /^\d+(?:-\d+)*$/.test(slug)) return;
    if (formatted.length >= 3 && formatted.length <= 28) addCandidate(formatted, baseScore);
  };

  const hashtagMatches = `${input.title || ''} ${desc}`.matchAll(/#([\p{L}\p{N}_-]{2,40})/gu);
  for (const m of hashtagMatches) processRawToken(m[1], 3.2);
  for (const kw of input.keywords || []) processRawToken(kw, 2.8);

  const combinedHead = `${input.title || ''} ${descHead}`;
  if (/\b(?:full|trọn bộ|tron bo|hoàn thành|hoan thanh|hoàn kết)\b/i.test(combinedHead)) {
    addCandidate('Full Trọn Bộ', 4.5);
  }
  const chapMatch = combinedHead.match(/(\d{3,5})\s*(?:chương|chuong|tập|tap|hồi|hoi|ep)/i);
  if (chapMatch && parseInt(chapMatch[1], 10) >= 1000) {
    addCandidate('Trên 1000 Chương', 4.4);
  }
  const dur = input.durationSeconds || 0;
  if (dur >= 15 * 3600) {
    addCandidate('Siêu Phẩm Cày Đêm', 4.2);
    addCandidate('Audio Dài', 3.8);
  } else if (dur >= 6 * 3600) {
    addCandidate('Audio Dài', 3.6);
  } else if (dur > 0 && dur <= 5400) {
    addCandidate('Truyện Ngắn', 3.4);
  }

  for (const t of input.existingTags || []) addCandidate(t, 5.0);
  if (selectedCat?.name) addCandidate(selectedCat.name, 2.8);

  // Enforce MinAutoTags (3)
  if (tagScores.size < MIN_AUTO_TAGS) {
    const companions = (selectedCat?.slug && CATEGORY_COMPANIONS[selectedCat.slug.toLowerCase()]) || [];
    companions.forEach((comp, idx) => {
      if (tagScores.size < MIN_AUTO_TAGS) {
        addCandidate(comp, 1.5 - idx * 0.1);
      }
    });
    for (const fb of ['Sảng Văn', 'Full Trọn Bộ', 'Audio Dài', 'Siêu Phẩm Cày Đêm']) {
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
    const existing = dbTagBySlug.get(r.slug);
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
