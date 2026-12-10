import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  MAX_AUTO_TAGS,
  MIN_AUTO_TAGS,
  classifyStoryMetadata,
} from '@/lib/storyClassifier';
import { UploadPage } from '@/views/UploadPage';
import { useAuthStore } from '@/stores/authStore';
import { api } from '@/services/api';
import { Category, Tag } from '@/types';

const mockCategories: Category[] = [
  { id: 1, name: 'Xuyên Không', slug: 'xuyen-khong' },
  { id: 2, name: 'Hệ Thống', slug: 'he-thong' },
  { id: 3, name: 'Tiên Hiệp', slug: 'tien-hiep' },
  { id: 4, name: 'Linh Dị Ma Quái', slug: 'ma-kinh-di' },
  { id: 5, name: 'Huyền Huyễn', slug: 'huyen-huyen' },
  { id: 6, name: 'Võng Du', slug: 'vong-du' },
  { id: 7, name: 'Đô Thị', slug: 'do-thi' },
  { id: 8, name: 'Mạt Thế', slug: 'mat-the' },
  { id: 9, name: 'Dị Năng', slug: 'di-nang' },
  { id: 10, name: 'Lịch Sử Quân Sự', slug: 'lich-su-quan-su' },
  { id: 11, name: 'Khoa Huyễn', slug: 'khoa-huyen' },
  { id: 12, name: 'Trọng Sinh', slug: 'trong-sinh' },
  { id: 13, name: 'Đồng Nhân', slug: 'dong-nhan' },
  { id: 14, name: 'Kỳ Huyễn', slug: 'ky-huyen' },
];

const mockTags: Tag[] = [
  { id: 10, name: 'Hệ Thống', slug: 'he-thong' },
  { id: 11, name: 'Tu Tiên', slug: 'tu-tien' },
];

describe('Auto Story Category & Multi-Tag Classification V3', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 1,
        username: 'uploader',
        email: 'uploader@test.com',
        role: 'VIP',
        membership: 'VIP',
        isGuest: false,
      },
      token: 'offline-token',
      isLive: false,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('classifies unaccented and rich stories with 3..8 focused tags and marks missing DB tags as isNew', () => {
    const res = classifyStoryMetadata(
      {
        title: 'He Thong Diem Danh: Tu Tien Cau Dao Vo Dich Full 1200 Chuong',
        description: 'Xuyen qua di gioi, sat phat quyet doan #caudao #LinhKhiKhoiPhuc #shorts #fyp',
        author: 'Audio Tiên Hiệp',
        durationSeconds: 16 * 3600,
      },
      mockCategories,
      mockTags
    );

    expect(res.tags.length).toBeGreaterThanOrEqual(MIN_AUTO_TAGS);
    expect(res.tags.length).toBeLessThanOrEqual(MAX_AUTO_TAGS);
    expect([2, 3]).toContain(res.categoryId);

    const slugs = res.tags.map((t) => t.slug);
    expect(slugs).not.toContain('shorts');
    expect(slugs).not.toContain('fyp');
    expect(slugs).not.toContain('full');
    expect(slugs).not.toContain('audio-tien-hiep');
    expect(slugs).toContain('tu-tien');

    const existing = res.tags.find((t) => t.slug === 'tu-tien');
    expect(existing?.isNew).toBe(false);

    const createdNew = res.tags.filter((t) => t.isNew);
    expect(createdNew.length).toBeGreaterThan(0);
  });

  it('screenshot regression: cleans intro/disclaimer/meta spam & duplicates and avoids false Vong Du', () => {
    const poisonedDbTags: Tag[] = [
      ...mockTags,
      { id: 12, name: 'TuTiên', slug: 'tutien' },
      { id: 13, name: 'Reviewtruyen', slug: 'reviewtruyen' },
      { id: 14, name: 'Tomtattruyen', slug: 'tomtattruyen' },
      { id: 15, name: 'Truyentutien', slug: 'truyentutien' },
      { id: 16, name: 'Full', slug: 'full' },
      { id: 17, name: 'Audio', slug: 'audio' },
    ];

    const res = classifyStoryMetadata(
      {
        title:
          'Full - Xuyên Không Hai Năm Rưỡi Thức Tỉnh Hệ Thống Nhưng Phải Tìm Đạo Lữ Mới Có Thể Vô Địch - Tiểu Hồ Review',
        description: [
          'Tên : Full - Xuyên Không Hai Năm Rưỡi Thức Tỉnh Hệ Thống',
          'Giới thiệu truyện:',
          'Trần Gia chẳng may bị xe ben húc bay tới dị giới.',
          'Giữa thế giới tu tiên đầy rẫy hiểm nguy, hắn là tu sĩ Luyện Khí thấp kém.',
          'Hệ thống yêu cầu phải tìm đạo lữ, gặp Nữ Đế Ma Môn.',
          'LƯU Ý VỀ NỘI DUNG VIDEO',
          'Video sử dụng những cảnh gameplay do chính chúng tôi trực tiếp chơi và ghi hình.',
          'Thể loại: huyền huyễn | Huyền Huyễn | tiên hiệp',
          'Audio xuyên không',
          'Truyện xuyên không',
          'Tổng hợp tags:',
          '#truyentonghop | #truyentutien | #truyenfull | #truyenhay | #nghetruyen | #tomtattruyen',
        ].join('\n'),
        author: 'Tiểu Hồ Review',
      },
      mockCategories,
      poisonedDbTags
    );

    expect(res.categorySlug).not.toBe('vong-du');
    expect(res.tags.length).toBeGreaterThanOrEqual(MIN_AUTO_TAGS);
    expect(res.tags.length).toBeLessThanOrEqual(MAX_AUTO_TAGS);

    const slugs = res.tags.map((t) => t.slug);
    expect(slugs).toContain('xuyen-khong');
    expect(slugs).toContain('he-thong');
    expect(slugs).toContain('tu-tien');
    expect(slugs).toContain('di-gioi');

    for (const banned of ['full', 'tutien', 'reviewtruyen', 'truyentutien', 'audio', 'tomtattruyen', 'truyentonghop', 'tieu-ho-review']) {
      expect(slugs).not.toContain(banned);
    }
  });

  it('V3 multi-genre corpus: negation guard, false-positive guards, cross-promo cutoff & author exclusion', () => {
    // 1. Negation guard: Phi Hệ Thống, Không Hậu Cung
    const negRes = classifyStoryMetadata(
      {
        title: 'Phi Hệ Thống, Không Hậu Cung: Phàm Nhân Tu Tiên Giới',
        description: 'Nhân vật chính không có hệ thống, từ chối hậu cung, chuyên tâm luyện đan và kiếm tu.',
      },
      mockCategories,
      mockTags
    );
    expect(negRes.categorySlug).toBe('tien-hiep');
    expect(negRes.tags.map((t) => t.slug)).not.toContain('he-thong');
    expect(negRes.tags.map((t) => t.slug)).not.toContain('hau-cung');
    expect(negRes.tags.map((t) => t.slug)).toContain('tu-tien');

    // 2. Historical "Hoàng Đế Băng Hà" must NOT classify as Mạt Thế
    const histRes = classifyStoryMetadata(
      {
        title: 'Hoàng Đế Băng Hà: Đại Minh Tướng Quân Chỉnh Đốn Triều Đại',
        description: 'Đại tướng quân nắm binh pháp nơi chiến trường, cải biến triều đại.',
      },
      mockCategories,
      mockTags
    );
    expect(histRes.categorySlug).toBe('lich-su-quan-su');
    expect(histRes.tags.map((t) => t.slug)).not.toContain('mat-the');

    // 3. Urban "Tinh Tế" must NOT classify as Khoa Huyễn
    const urbanRes = classifyStoryMetadata(
      {
        title: 'Cô Vợ Nhỏ Tinh Tế Của Tổng Tài',
        description: 'Tổng tài hào môn thế gia chốn đô thị tìm lại chân ái ngọt sủng.',
      },
      mockCategories,
      mockTags
    );
    expect(urbanRes.categorySlug).toBe('do-thi');
    expect(urbanRes.tags.map((t) => t.slug)).not.toContain('khoa-huyen');
    expect(urbanRes.tags.map((t) => t.slug)).toContain('tong-tai');

    // 4. Cross-promo cutoff & chapter timestamps ignored
    const promoRes = classifyStoryMetadata(
      {
        title: 'Thức Tỉnh Dị Năng: Linh Khí Khôi Phục',
        description: [
          '00:00 Tập 1 Võng Du Kinh Dị',
          'Thế giới bước vào kỷ nguyên linh khí khôi phục, thức tỉnh dị năng chiến đấu.',
          'Xem thêm các bộ truyện khác của kênh:',
          '1. Võng Du: Chuyển Chức Thành Tử Linh Pháp Sư',
          '2. Khoa Huyễn Cơ Giáp Tinh Hải',
        ].join('\n'),
      },
      mockCategories,
      mockTags
    );
    expect(promoRes.categorySlug).toBe('di-nang');
    expect(promoRes.tags.map((t) => t.slug)).toContain('linh-khi-khoi-phuc');
    expect(promoRes.tags.map((t) => t.slug)).not.toContain('vong-du');
    expect(promoRes.tags.map((t) => t.slug)).not.toContain('khoa-huyen');

    // 5. Extracted Tác giả & Giọng đọc are blocked from hashtags & tags
    const authorRes = classifyStoryMetadata(
      {
        title: '[P1] Thầy Bói Huyền Học Trừ Tà Đêm Khuya | Góc Truyện Radio',
        description: 'Tác giả: Đình Soạn\nGiọng đọc: MC Minh Quân\nNhân vật chính tinh thông huyền học xem bói, phong thủy.\n#dinhsoan #huyenhoc #linhdi #mcminhquan',
      },
      mockCategories,
      mockTags
    );
    expect(authorRes.categorySlug).toBe('ma-kinh-di');
    expect(authorRes.tags.map((t) => t.slug)).toContain('huyen-hoc');
    expect(authorRes.tags.map((t) => t.slug)).not.toContain('dinhsoan');
    expect(authorRes.tags.map((t) => t.slug)).not.toContain('mcminhquan');

    // 6. Fanfic Đồng Nhân takes category priority even alongside Hệ Thống
    const fanficRes = classifyStoryMetadata(
      {
        title: 'Đồng Nhân Naruto: Hệ Thống Đánh Dấu Tại Konoha',
        description: 'Xuyên vào thế giới Hokage nhận hệ thống điểm danh.',
      },
      mockCategories,
      mockTags
    );
    expect(fanficRes.categorySlug).toBe('dong-nhan');
    expect(fanficRes.tags.map((t) => t.slug)).toContain('dong-nhan');
    expect(fanficRes.tags.map((t) => t.slug)).toContain('he-thong');
  });

  it('Stage 3 selectively picks clean canonical hashtags when < 6 tags and blocks spam/author', () => {
    const res = classifyStoryMetadata(
      {
        title: 'Hành Trình Kiếp Mới',
        description: 'Câu chuyện kỳ lạ.\n#chuyensinh #digioi #tomtattruyen #reviewtruyenhay #KenhDocTruyen #RandomSpamTag',
        author: 'Kênh Đọc Truyện',
      },
      mockCategories,
      mockTags
    );

    const slugs = res.tags.map((t) => t.slug);
    expect(slugs).toContain('chuyen-sinh');
    expect(slugs).toContain('di-gioi');
    expect(slugs).not.toContain('tomtattruyen');
    expect(slugs).not.toContain('reviewtruyenhay');
    expect(slugs).not.toContain('kenhdoctruyen');
    expect(slugs).not.toContain('randomspamtag');
  });

  it('deduplicates Trọng Sinh / Trùng Sinh / Tái Sinh and Tu Tiên / #TuTiên / #truyentutien', () => {
    const res = classifyStoryMetadata(
      {
        title: 'Trọng Sinh Trùng Sinh Tái Sinh Tu Tiên #TuTiên #truyentutien #trongsinh #trungsinh',
        description: 'Sống lại một kiếp tu chân tại dị giới.',
      },
      mockCategories,
      mockTags
    );

    const slugs = res.tags.map((t) => t.slug);
    expect(slugs.filter((s) => ['trong-sinh', 'trung-sinh', 'tai-sinh'].includes(s))).toHaveLength(1);
    expect(slugs.filter((s) => ['tu-tien', 'tutien', 'tu-chan'].includes(s))).toHaveLength(1);
  });

  it('enforces minimum 3 tags even for minimal story metadata', () => {
    const res = classifyStoryMetadata(
      { title: 'Truyen Ma Dem Khuya' },
      mockCategories,
      mockTags
    );
    expect(res.categorySlug).toBe('ma-kinh-di');
    expect(res.tags.length).toBeGreaterThanOrEqual(MIN_AUTO_TAGS);
    expect(res.tags.length).toBeLessThanOrEqual(MAX_AUTO_TAGS);
  });

  it('UploadPage auto-applies classification suggestions and displays Mới badge & reclassify button', async () => {
    vi.spyOn(api.category, 'getCategories').mockResolvedValue(mockCategories);
    vi.spyOn(api.tag, 'getTags').mockResolvedValue(mockTags);
    vi.spyOn(api.audio, 'previewYouTube').mockResolvedValue({
      videoId: 'abcDEF12345',
      title: 'Phàm Nhân Tu Tiên Hệ Thống Điểm Danh Full',
      author: 'Tiên Hiệp Studio',
      durationSeconds: 36000,
      formattedDuration: '10h 00m',
      thumbnailUrl: 'https://img.youtube.com/vi/abcDEF12345/hqdefault.jpg',
      classification: {
        categoryId: 3,
        categoryName: 'Tiên Hiệp',
        categorySlug: 'tien-hiep',
        categoryConfidence: 0.9,
        reasons: ['tiên hiệp, tu tiên'],
        tags: [
          { id: 11, name: 'Tu Tiên', slug: 'tu-tien', isNew: false },
          { id: 10, name: 'Hệ Thống', slug: 'he-thong', isNew: false },
          { name: 'Điểm Danh', slug: 'diem-danh', isNew: true },
          { name: 'Vô Địch Lưu', slug: 'vo-dich-luu', isNew: true },
        ],
      },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/upload']}>
          <UploadPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const urlInput = screen.getByPlaceholderText(/youtube\.com/i);
    fireEvent.change(urlInput, {
      target: { value: 'https://www.youtube.com/watch?v=abcDEF12345' },
    });

    await waitFor(
      () => {
        expect(screen.getByTestId('upload-reclassify-btn')).toBeInTheDocument();
        expect(screen.getByText(/#Điểm Danh/)).toBeInTheDocument();
        expect(screen.getAllByText('Mới').length).toBeGreaterThanOrEqual(2);
      },
      { timeout: 3000 }
    );
  });
});
