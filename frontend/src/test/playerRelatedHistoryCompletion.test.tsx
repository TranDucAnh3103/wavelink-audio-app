import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PlayerPage } from '@/views/PlayerPage';
import { ProfilePage } from '@/views/ProfilePage';
import { RelatedAudiosSection } from '@/components/player/RelatedAudiosSection';
import { useAuthStore } from '@/stores/authStore';
import { api } from '@/services/api';
import { resolveCardSwipeActions } from '@/lib/audioCardActions';
import type { AudioItem, ListeningHistoryItem } from '@/types';

const baseAudio: AudioItem = {
  id: 301,
  youtubeVideoId: 'vid301',
  youtubeUrl: 'https://www.youtube.com/watch?v=vid301',
  title: 'Truyện 70 Tiếng',
  author: 'Tác giả A',
  categoryId: 1,
  thumbnailUrl: 'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  totalDurationSeconds: 70 * 3600,
  totalEpisodes: 2,
  episodes: [
    {
      id: 3011,
      episodeNumber: 1,
      title: 'Tập 1',
      startSeconds: 0,
      endSeconds: 14400,
      duration: 14400,
      completed: true,
      progressPercent: 100,
    },
    {
      id: 3012,
      episodeNumber: 2,
      title: 'Tập 2',
      startSeconds: 14400,
      endSeconds: 252000,
      duration: 237600,
    },
  ],
};

let mockHistoryItems: ListeningHistoryItem[] = [];
const mockBatchRemove = vi.fn().mockResolvedValue(undefined);

vi.mock('@/hooks/useHistory', () => ({
  useRecentHistory: () => ({ data: mockHistoryItems }),
}));

vi.mock('@/hooks/useAudio', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useAudio')>('@/hooks/useAudio');
  return {
    ...actual,
    useAudios: () => ({ data: [], isLoading: false }),
    useImportQuota: () => ({ data: null }),
    useRemoveBatchFromListeningHistory: () => ({
      mutate: mockBatchRemove,
      mutateAsync: mockBatchRemove,
      isPending: false,
    }),
  };
});

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('Player icon button, Related skeleton, History bulk delete & 98% completion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: { id: 10, username: 'reader', role: 'USER', membership: 'FREE', isGuest: false },
      token: 'tok',
      isLive: true,
      isLoading: false,
      isInitialized: true,
    });
    mockHistoryItems = [
      {
        id: 1,
        audioId: 301,
        episodeId: 3011,
        title: 'Truyện 70h Chưa Xong',
        currentEpisodeId: 3011,
        currentEpisodeNumber: 1,
        currentEpisodeTitle: 'Tập 1',
        thumbnailUrl: '',
        lastPositionSeconds: 14400,
        formattedPosition: '04:00:00',
        progressPercent: 5.71,
        durationListened: 14400,
        totalDurationListened: 14400,
        createdAt: new Date().toISOString(),
      },
      {
        id: 2,
        audioId: 302,
        episodeId: 3021,
        title: 'Truyện Đạt 97.5%',
        currentEpisodeId: 3021,
        currentEpisodeNumber: 1,
        currentEpisodeTitle: 'Tập 1',
        thumbnailUrl: '',
        lastPositionSeconds: 7020,
        formattedPosition: '01:57:00',
        progressPercent: 97.5,
        durationListened: 7020,
        totalDurationListened: 7020,
        createdAt: new Date().toISOString(),
      },
      {
        id: 3,
        audioId: 303,
        episodeId: 3031,
        title: 'Truyện Đạt 98%',
        currentEpisodeId: 3031,
        currentEpisodeNumber: 1,
        currentEpisodeTitle: 'Tập 1',
        thumbnailUrl: '',
        lastPositionSeconds: 7056,
        formattedPosition: '01:57:36',
        progressPercent: 98,
        durationListened: 7056,
        totalDurationListened: 7056,
        createdAt: new Date().toISOString(),
      },
    ];
  });

  it('renders Back to Library as an icon-only button in PlayerPage', () => {
    const qc = createTestClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/player/301']}>
          <Routes>
            <Route path="/player/:id" element={<PlayerPage initialAudio={baseAudio} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const libraryBtn = screen.getByRole('button', { name: 'Quay về thư viện' });
    expect(libraryBtn).toBeInTheDocument();
    expect(libraryBtn.textContent?.trim()).toBe('');
  });

  it('always renders RelatedAudiosSection frame with horizontal skeletons while loading before scroll', () => {
    const originalIO = globalThis.IntersectionObserver;
    class StubIO {
      observe = vi.fn();
      disconnect = vi.fn();
    }
    globalThis.IntersectionObserver = StubIO as unknown as typeof IntersectionObserver;
    vi.spyOn(api.audio, 'getRelatedAudios').mockImplementation(() => new Promise(() => {}));

    try {
      const qc = createTestClient();
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/player/301']}>
            <RelatedAudiosSection currentAudio={baseAudio} />
          </MemoryRouter>
        </QueryClientProvider>
      );

      expect(screen.getByTestId('related-audios-section')).toBeInTheDocument();
      expect(screen.getAllByTestId('related-audio-skeleton').length).toBeGreaterThanOrEqual(3);
    } finally {
      globalThis.IntersectionObserver = originalIO;
    }
  });

  it('filters listening/completed by 98% threshold and supports multi-select & select-all delete in ProfilePage', async () => {
    const qc = createTestClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/profile']}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 5.71% and 97.5% are in Đang nghe (2); 98% is in Đã xong (1)
    expect(screen.getByRole('button', { name: 'Đang nghe (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đã xong (1)' })).toBeInTheDocument();

    // Enter select mode and choose individual items
    fireEvent.click(screen.getByTestId('history-select-mode-btn'));
    expect(screen.getByTestId('history-bulk-action-bar')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('history-select-checkbox-301'));
    expect(screen.getByTestId('history-delete-selected-btn')).toHaveTextContent('Xóa đã chọn (1)');

    // Select all visible filtered items (3)
    fireEvent.click(screen.getByTestId('history-select-all-btn'));
    expect(screen.getByTestId('history-delete-selected-btn')).toHaveTextContent('Xóa đã chọn (3)');

    // Open confirmation modal and confirm deletion
    fireEvent.click(screen.getByTestId('history-delete-selected-btn'));
    fireEvent.click(await screen.findByRole('button', { name: 'Xóa 3 mục' }));

    await waitFor(() => {
      expect(mockBatchRemove).toHaveBeenCalledWith([301, 302, 303]);
    });
  });

  it('treats >= 98% progress as completed in resolveCardSwipeActions', () => {
    const user = { id: 10, username: 'reader', role: 'USER' as const, isGuest: false };
    expect(
      resolveCardSwipeActions({
        context: 'favorite',
        audio: { createdBy: 99, status: 'ACTIVE', progressPercent: 97.9 },
        user,
      }).map((a) => a.key)
    ).toContain('mark_completed');

    expect(
      resolveCardSwipeActions({
        context: 'favorite',
        audio: { createdBy: 99, status: 'ACTIVE', progressPercent: 98 },
        user,
      }).map((a) => a.key)
    ).toContain('unmark_completed');
  });
});
