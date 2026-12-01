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
];

const mockTags: Tag[] = [
  { id: 10, name: 'Hệ Thống', slug: 'he-thong' },
  { id: 11, name: 'Tu Tiên', slug: 'tu-tien' },
];

describe('Auto Story Category & Multi-Tag Classification', () => {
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

  it('classifies unaccented and rich stories with 3..12 tags and marks missing DB tags as isNew', () => {
    const res = classifyStoryMetadata(
      {
        title: 'He Thong Diem Danh: Tu Tien Cau Dao Vo Dich Full 1200 Chuong',
        description: 'Xuyen qua di gioi, sat phat quyet doan #caudao #LinhKhiKhoiPhuc #shorts #fyp',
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
    expect(slugs).toContain('tu-tien');

    const existing = res.tags.find((t) => t.slug === 'tu-tien');
    expect(existing?.isNew).toBe(false);

    const createdNew = res.tags.filter((t) => t.isNew);
    expect(createdNew.length).toBeGreaterThan(0);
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
          { name: 'Full Trọn Bộ', slug: 'full-tron-bo', isNew: true },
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
