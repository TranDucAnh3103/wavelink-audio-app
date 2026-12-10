import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AdminAudiosPage } from '@/views/admin/AdminAudiosPage';
import { UploadPage } from '@/views/UploadPage';
import { api } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import * as youtubeResolver from '@/lib/youtubeResolver';

describe('Admin Chunked Playability Audit & Public Upload Guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isLive: true,
      isInitialized: true,
      isLoading: false,
      user: {
        id: 1,
        username: 'admin',
        email: 'admin@wavelink.local',
        role: 'ADMIN',
        membership: 'VIP',
        isGuest: false,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AdminAudiosPage splits catalog into parts, checks Part 1, lists failed audios with reasons, and allows hiding/deleting', async () => {
    vi.spyOn(api.admin, 'audios').mockResolvedValue({
      items: [
        {
          id: 10,
          youtubeVideoId: 'okVid000010',
          youtubeUrl: 'https://www.youtube.com/watch?v=okVid000010',
          title: 'Truyện Công Khai Bình Thường',
          author: 'Kênh A',
          categoryId: 1,
          categoryName: 'Tiên Hiệp',
          thumbnailUrl: 'https://img.youtube.com/vi/okVid000010/hqdefault.jpg',
          totalDurationSeconds: 7200,
          formattedDuration: '2h 00m',
          totalEpisodes: 2,
          status: 'ACTIVE',
          streamStatus: 'OK',
          tags: ['Tiên Hiệp'],
          viewCount: 5,
        },
      ],
      total: 60,
      page: 1,
      pageSize: 12,
      counts: { all: 60, active: 60, hidden: 0, vip: 0, failed: 0, user: 0 },
    });
    vi.spyOn(api.category, 'getCategories').mockResolvedValue([
      { id: 1, name: 'Tiên Hiệp', slug: 'tien-hiep' },
    ]);
    vi.spyOn(api.tag, 'getTags').mockResolvedValue([]);

    const auditSpy = vi.spyOn(api.admin, 'auditPlayability').mockResolvedValue({
      part: 1,
      partSize: 25,
      scope: 'all',
      mode: 'fast',
      totalAudios: 60,
      totalParts: 3,
      rangeStart: 1,
      rangeEnd: 25,
      checked: 25,
      ok: 23,
      failed: 2,
      failedItems: [
        {
          id: 12,
          youtubeVideoId: 'memVid00012',
          youtubeUrl: 'https://www.youtube.com/watch?v=memVid00012',
          title: 'Audio Khóa Hội Viên',
          author: 'Kênh VIP YT',
          status: 'ACTIVE',
          streamStatus: 'FAILED',
          reasonCode: 'MEMBERS_ONLY',
          reason: 'Video chỉ dành cho hội viên của kênh YouTube, không thể phát công khai trên WaveLink.',
          part: 1,
        },
        {
          id: 19,
          youtubeVideoId: 'delVid00019',
          youtubeUrl: 'https://www.youtube.com/watch?v=delVid00019',
          title: 'Audio Kênh Bị Xóa',
          author: 'Kênh Đã Mất',
          status: 'ACTIVE',
          streamStatus: 'FAILED',
          reasonCode: 'DELETED_OR_LOST',
          reason: 'Video đã bị xóa, không tồn tại hoặc kênh YouTube đã bị xóa/chấm dứt.',
          part: 1,
        },
      ],
    });

    const bulkSpy = vi.spyOn(api.admin, 'bulkAudios').mockResolvedValue({ updated: 1 });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/audios']}>
          <AdminAudiosPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const openAuditBtn = await screen.findByTestId('admin-open-audit-btn');
    fireEvent.click(openAuditBtn);

    expect(screen.getByTestId('playability-audit-panel')).toBeInTheDocument();
    // 60 audios / 25 per part = 3 parts
    expect(screen.getByTestId('audit-part-btn-1')).toHaveTextContent('P1 (1–25)');
    expect(screen.getByTestId('audit-part-btn-2')).toHaveTextContent('P2 (26–50)');
    expect(screen.getByTestId('audit-part-btn-3')).toHaveTextContent('P3 (51–60)');

    fireEvent.click(screen.getByTestId('audit-part-btn-1'));

    await waitFor(() => {
      expect(auditSpy).toHaveBeenCalledWith({
        part: 1,
        partSize: 25,
        scope: 'all',
        mode: 'fast',
      });
    });

    const failedList = await screen.findByTestId('audit-failed-list');
    expect(failedList).toHaveTextContent('Audio Khóa Hội Viên');
    expect(failedList).toHaveTextContent('Khóa hội viên');
    expect(failedList).toHaveTextContent('Audio Kênh Bị Xóa');
    expect(failedList).toHaveTextContent('Bị xóa / Mất kênh');

    // Hide audio 12 directly from the failed list
    fireEvent.click(screen.getByTestId('audit-toggle-hide-12'));
    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledWith({ ids: [12], action: 'hide' });
    });

    // Delete audio 19 via confirm modal
    fireEvent.click(screen.getByTestId('audit-delete-19'));
    const confirmBtn = await screen.findByRole('button', { name: /Xóa vĩnh viễn/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledWith({ ids: [19], action: 'delete' });
    });
    expect(screen.queryByTestId('audit-failed-row-19')).not.toBeInTheDocument();
  });

  it('UploadPage blocks members-only or deleted YouTube links on HTTP 400 without falling back to iframe probe', async () => {
    vi.spyOn(api.category, 'getCategories').mockResolvedValue([
      { id: 1, name: 'Tiên Hiệp', slug: 'tien-hiep' },
    ]);
    vi.spyOn(api.tag, 'getTags').mockResolvedValue([]);
    vi.spyOn(api.audio, 'getImportQuota').mockResolvedValue({
      isGuest: false,
      isVipOrAdmin: true,
      todayImportCount: 0,
      maxImportsPerDay: 5,
      remaining: 999999,
      canImport: true,
    });

    const membersMsg =
      'Video chỉ dành cho hội viên của kênh YouTube, không thể phát công khai trên WaveLink.';
    vi.spyOn(api.audio, 'previewYouTube').mockRejectedValue({
      status: 400,
      message: membersMsg,
    });
    const iframeSpy = vi
      .spyOn(youtubeResolver, 'resolveYouTubeDurationViaIframe')
      .mockResolvedValue(3600);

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
      target: { value: 'https://www.youtube.com/watch?v=memOnly1234' },
    });

    await waitFor(
      () => {
        expect(screen.getByText(membersMsg)).toBeInTheDocument();
      },
      { timeout: 2500 }
    );

    expect(iframeSpy).not.toHaveBeenCalled();
  });
});
