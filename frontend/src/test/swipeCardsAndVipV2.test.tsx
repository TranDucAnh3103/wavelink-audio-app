import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { resolveCardSwipeActions } from '@/lib/audioCardActions';
import { PlayerPage } from '@/views/PlayerPage';
import { PlanDetailModal } from '@/components/membership/PlanDetailModal';
import { useAuthStore } from '@/stores/authStore';
import { AudioItem } from '@/types';

let mockAudio: AudioItem;

vi.mock('@/hooks/useAudio', () => ({
  useAudio: () => ({ data: mockAudio, isLoading: false }),
  useAudios: () => ({ data: [mockAudio], isLoading: false }),
  useToggleFavorite: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/hooks/useMembership', () => ({
  useMyMembership: () => ({
    data: {
      userId: 10,
      role: 'USER',
      membership: 'FREE',
      isVip: false,
      planId: 'FREE',
      planName: 'Miễn phí',
      features: [],
      ytSyncQuota: 0,
      ytSyncUsed: 0,
      ytSyncRemaining: 0,
      ytSyncUnlimited: false,
    },
    isLoading: false,
  }),
}));

describe('Swipe card context action matrix (V2)', () => {
  const owner = { id: 7, username: 'owner', role: 'USER' as const, isGuest: false };
  const other = { id: 9, username: 'other', role: 'USER' as const, isGuest: false };

  it('gives owner edit + toggle_visibility + delete_audio in my and all, and blocks non-owner in all', () => {
    const ownedActive = { createdBy: 7, status: 'ACTIVE', progressPercent: 20 };
    const ownedPrivate = { createdBy: 7, status: 'PRIVATE', progressPercent: 20 };
    const otherActive = { createdBy: 99, status: 'ACTIVE', progressPercent: 20 };

    expect(resolveCardSwipeActions({ context: 'my', audio: ownedActive, user: owner }).map((a) => a.key)).toEqual([
      'edit',
      'toggle_visibility',
      'delete_audio',
    ]);
    expect(resolveCardSwipeActions({ context: 'my', audio: ownedPrivate, user: owner })[1].label).toBe('Hiện');
    expect(resolveCardSwipeActions({ context: 'all', audio: ownedActive, user: owner }).map((a) => a.key)).toEqual([
      'edit',
      'toggle_visibility',
      'delete_audio',
    ]);
    expect(resolveCardSwipeActions({ context: 'all', audio: otherActive, user: owner })).toEqual([]);
  });

  it('uses mark_completed + remove_history/remove_favorite in listening, history, favorite, and completed', () => {
    const owned = { createdBy: 7, status: 'ACTIVE', progressPercent: 40 };
    const notOwned = { createdBy: 99, status: 'ACTIVE', progressPercent: 40 };
    const doneAudio = { createdBy: 99, status: 'ACTIVE', progressPercent: 100, completedAll: true };

    expect(resolveCardSwipeActions({ context: 'listening', audio: owned, user: owner }).map((a) => a.key)).toEqual([
      'edit',
      'mark_completed',
      'remove_history',
    ]);
    expect(resolveCardSwipeActions({ context: 'history', audio: notOwned, user: other }).map((a) => a.key)).toEqual([
      'mark_completed',
      'remove_history',
    ]);
    expect(resolveCardSwipeActions({ context: 'favorite', audio: notOwned, user: other }).map((a) => a.key)).toEqual([
      'mark_completed',
      'remove_favorite',
    ]);
    expect(resolveCardSwipeActions({ context: 'completed', audio: doneAudio, user: other }).map((a) => a.key)).toEqual([
      'unmark_completed',
      'remove_history',
    ]);
  });
});

describe('PlayerPage VIP freeEpisodesCount UI fix (V2)', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: { id: 10, username: 'ReaderFree', role: 'USER', membership: 'FREE', isGuest: false },
      token: 'tok',
      isLive: true,
      isLoading: false,
      isInitialized: true,
    });
  });

  const makeVipAudio = (freeEpisodesCount: number): AudioItem => ({
    id: 500,
    youtubeVideoId: 'vipUiFix500',
    youtubeUrl: 'https://www.youtube.com/watch?v=vipUiFix500',
    title: 'VIP Free Episodes UI Test',
    author: 'Author',
    categoryId: 1,
    thumbnailUrl: '',
    totalDurationSeconds: 14400,
    totalEpisodes: 4,
    isVIPOnly: true,
    isVipOnly: true,
    freeEpisodesCount,
    episodes: [1, 2, 3, 4].map((n) => ({
      id: n,
      episodeNumber: n,
      title: `Tập ${n}`,
      startSeconds: (n - 1) * 3600,
      endSeconds: n * 3600,
      duration: 3600,
      isVip: freeEpisodesCount === 0 || n > freeEpisodesCount,
      isFreePreview: freeEpisodesCount > 0 && n <= freeEpisodesCount,
      isLocked: freeEpisodesCount === 0 || n > freeEpisodesCount,
    })),
  });

  const renderPlayer = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/player/500']}>
          <Routes>
            <Route path="/player/:id" element={<PlayerPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  it('does NOT show free preview badge on Episode 1 when freeEpisodesCount = 0', () => {
    mockAudio = makeVipAudio(0);
    renderPlayer();
    expect(screen.queryByTestId('episode-free-preview-badge-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('episode-vip-badge-1')).toBeInTheDocument();
    expect(screen.getByTestId('episode-status-badge-1')).toHaveTextContent('KHÓA VIP');
  });

  it('shows MIỄN PHÍ on Episodes 1..3 and VIP+KHÓA VIP only on Episode 4 when freeEpisodesCount = 3', () => {
    mockAudio = makeVipAudio(3);
    renderPlayer();
    expect(screen.getByTestId('episode-free-preview-badge-1')).toHaveTextContent('MIỄN PHÍ');
    expect(screen.getByTestId('episode-free-preview-badge-2')).toHaveTextContent('MIỄN PHÍ');
    expect(screen.getByTestId('episode-free-preview-badge-3')).toHaveTextContent('MIỄN PHÍ');
    expect(screen.queryByTestId('episode-vip-badge-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('episode-vip-badge-3')).not.toBeInTheDocument();
    expect(screen.getByTestId('episode-vip-badge-4')).toBeInTheDocument();
    expect(screen.getByTestId('episode-status-badge-4')).toHaveTextContent('KHÓA VIP');
  });
});

describe('PlanDetailModal displays VIP quota & features cleanly', () => {
  it('shows plan name, YouTube sync usage bar, and enabled/locked features', () => {
    render(
      <MemoryRouter>
        <PlanDetailModal
          isOpen={true}
          onClose={vi.fn()}
          user={{ id: 1, username: 'VipUser', role: 'VIP', membership: 'VIP', isGuest: false }}
          membership={{
            userId: 1,
            role: 'VIP',
            membership: 'VIP',
            isVip: true,
            planId: 'VIP_1M',
            planName: 'Gói 1 Tháng',
            daysRemaining: 28,
            features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge'],
            ytSyncQuota: 1000,
            ytSyncUsed: 42,
            ytSyncRemaining: 958,
            ytSyncUnlimited: false,
          }}
        />
      </MemoryRouter>
    );

    const body = screen.getByTestId('plan-detail-modal-body');
    expect(body).toHaveTextContent('Gói 1 Tháng');
    expect(body).toHaveTextContent('42 / 1.000 lượt');
    expect(body).toHaveTextContent('Còn lại: 958 lượt');
    expect(body).toHaveTextContent('Đồng bộ YouTube 2 chiều');
  });
});
