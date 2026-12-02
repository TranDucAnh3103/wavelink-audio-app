import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';

import { HomeSkeleton, PlayerSkeleton } from '@/components/common/Skeletons';
import { HomePage } from '@/views/HomePage';
import { LibraryPage } from '@/views/LibraryPage';
import { PlayerPage } from '@/views/PlayerPage';
import { MiniPlayer } from '@/components/layout/MiniPlayer';
import { YouTubeEngineHost } from '@/components/layout/YouTubeEngineHost';
import {
  formatEpisodeListTitle,
  resolveAudioPlaybackContext,
} from '@/lib/playbackContext';
import {
  saveLocalProgressSnapshot,
  readLocalProgressSnapshot,
  readLocalEpisodeProgressSnapshot,
  saveLastPlaybackSession,
  readLastPlaybackSession,
  setProgressSnapshotOwner,
} from '@/lib/progressSnapshot';
import { progressService } from '@/services/progressService';
import { notificationService } from '@/services/notificationService';
import { axiosClient } from '@/lib/axiosClient';
import { HtmlAudioEngine } from '@/lib/audio/HtmlAudioEngine';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import { useAuthStore } from '@/stores/authStore';
import { startBackgroundAudio, stopBackgroundAudio } from '@/lib/backgroundAudioKeeper';
import { startMediaSessionKeeper, stopMediaSessionKeeper } from '@/lib/mediaSessionWorker';
import { startBackgroundSleepTimer, stopBackgroundSleepTimer } from '@/lib/sleepTimerWorker';
import { audioService } from '@/services/audioService';
import { historyService } from '@/services/historyService';
import { categoryService } from '@/services/categoryService';
import { tagService } from '@/services/tagService';
import { statsService } from '@/services/statsService';
import { api } from '@/services/api';
import type { AudioItem } from '@/types';

const makeAudio = (id: number, title: string, overrides?: Partial<AudioItem>): AudioItem => ({
  id,
  youtubeVideoId: `yt_vid_${id}`,
  youtubeUrl: `https://youtube.com/watch?v=yt_vid_${id}`,
  title,
  author: 'Tác Giả Test',
  description: 'Mô tả truyện rất chi tiết.\nDòng thứ hai.',
  categoryId: 1,
  categoryName: 'Tiên Hiệp',
  tags: ['tienhiep'],
  thumbnailUrl: `https://img.youtube.com/vi/yt_vid_${id}/hqdefault.jpg`,
  totalDurationSeconds: 43200,
  formattedDuration: '12:00:00',
  totalEpisodes: 3,
  viewCount: 1000 - id * 10,
  isFavorite: false,
  episodes: [
    {
      id: id * 100 + 1,
      audioId: id,
      episodeNumber: 1,
      title: 'Tập 1 (00:00:00 - 04:00:00)',
      startSeconds: 0,
      endSeconds: 14400,
      duration: 14400,
    },
    {
      id: id * 100 + 2,
      audioId: id,
      episodeNumber: 2,
      title: 'Tập 2 (04:00:00 - 08:00:00)',
      startSeconds: 14400,
      endSeconds: 28800,
      duration: 14400,
    },
    {
      id: id * 100 + 3,
      audioId: id,
      episodeNumber: 3,
      title: 'Tập 3 (08:00:00 - 12:00:00)',
      startSeconds: 28800,
      endSeconds: 43200,
      duration: 14400,
    },
  ],
  ...overrides,
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{loc.pathname}</div>;
}

describe('Comprehensive UX, Hero/History Sync, Switching & PWA Lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    setProgressSnapshotOwner(null);
    usePlayerStore.getState().reset();
    useAuthStore.setState({
      user: { id: 101, username: 'User A', role: 'USER', isGuest: false },
      token: 'tok_a',
      isLive: true,
      isLoading: false,
      isRevalidating: false,
      isInitialized: true,
    });
    setProgressSnapshotOwner(101);
  });

  afterEach(() => {
    vi.useRealTimers();
    stopBackgroundAudio();
    stopMediaSessionKeeper();
    stopBackgroundSleepTimer();
  });

  it('TC01-TC02: Skeleton components & CSS support responsive layouts, reduced-motion, and stretched cards', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <HomeSkeleton />
          <PlayerSkeleton />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(container.querySelector('.overflow-x-clip')).not.toBeNull();
    expect(container.querySelector('.no-scrollbar')).not.toBeNull();
    expect(container.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThan(10);

    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/globals.css'),
      'utf-8'
    );
    expect(globalsCss).toContain('.card-stretched');
    expect(globalsCss).toContain('overflow-x: clip');
    expect(globalsCss).toContain('prefers-reduced-motion: reduce');
  });

  it('TC03-TC04: Entire Audio Card in LibraryPage navigates via stretched card-link while Favorite/Tập/Play stop propagation', async () => {
    const sample = makeAudio(12, 'Truyện Card Clickable');
    vi.spyOn(audioService, 'getAudios').mockResolvedValue([sample]);
    vi.spyOn(categoryService, 'getCategories').mockResolvedValue([
      { id: 1, name: 'Tiên Hiệp', slug: 'tien-hiep' },
    ]);
    vi.spyOn(tagService, 'getTags').mockResolvedValue([]);
    vi.spyOn(audioService, 'toggleFavorite').mockResolvedValue(true);

    const playSpy = vi.spyOn(usePlayerStore.getState(), 'play').mockImplementation(() => {});

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/library']}>
          <LocationProbe />
          <Routes>
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/player/:id" element={<div>Player Route</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const card = await screen.findByTestId('library-audio-card-12');
    expect(card.className).toContain('card-stretched');

    const titleLink = card.querySelector('a.card-link') as HTMLAnchorElement;
    expect(titleLink).not.toBeNull();

    // Clicking independent buttons must NOT navigate away from /library
    const favBtn = screen.getByLabelText('Yêu thích Truyện Card Clickable');
    fireEvent.click(favBtn);
    expect(screen.getByTestId('location-probe').textContent).toBe('/library');

    const playBtn = card.querySelector('button[aria-label="Phát Truyện Card Clickable"]') as HTMLButtonElement;
    fireEvent.click(playBtn);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location-probe').textContent).toBe('/library');

    // Clicking card link navigates cleanly to Player Detail
    fireEvent.click(titleLink);
    expect(screen.getByTestId('location-probe').textContent).toContain('/player/');
  });

  it('TC05-TC06: Hero Section supports horizontal touch swipe, desktop pointer drag, keyboard navigation, and vertical scroll guard', async () => {
    const origPointerEvent = globalThis.PointerEvent;
    if (!globalThis.PointerEvent) {
      class PolyfillPointerEvent extends MouseEvent {
        pointerId: number;
        pointerType: string;
        constructor(type: string, init?: PointerEventInit) {
          super(type, init);
          this.pointerId = init?.pointerId ?? 1;
          this.pointerType = init?.pointerType ?? 'mouse';
        }
      }
      globalThis.PointerEvent = PolyfillPointerEvent as unknown as typeof PointerEvent;
    }
    try {
      const heroList = [
        makeAudio(1, 'Truyện Hero 1', { viewCount: 5000 }),
        makeAudio(2, 'Truyện Hero 2', { viewCount: 4000 }),
        makeAudio(3, 'Truyện Hero 3', { viewCount: 3000 }),
      ];
      vi.spyOn(statsService, 'getStats').mockResolvedValue({
        totalAudios: 3,
        totalEpisodes: 9,
        listeningCount: 0,
        completedCount: 0,
        totalHoursListened: 0,
      });
      vi.spyOn(audioService, 'getAudios').mockResolvedValue(heroList);
      vi.spyOn(categoryService, 'getCategories').mockResolvedValue([]);
      vi.spyOn(tagService, 'getTags').mockResolvedValue([]);
      vi.spyOn(historyService, 'getRecentHistory').mockResolvedValue([]);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/']}>
            <HomePage
              initialAudios={heroList}
              initialCatalogAudios={heroList}
              initialCategories={[]}
            />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const viewport = await screen.findByTestId('hero-carousel-viewport');
      const track = screen.getByTestId('hero-carousel-track');
      expect(viewport.style.touchAction).toBe('pan-y');
      expect(track.style.transform).toContain('translateX(-0%)');

      // Touch swipe left -> slide 2
      fireEvent.touchStart(viewport, { touches: [{ clientX: 250, clientY: 100 }] });
      fireEvent.touchMove(viewport, { touches: [{ clientX: 160, clientY: 105 }] });
      fireEvent.touchEnd(viewport, { changedTouches: [{ clientX: 140, clientY: 105 }] });
      expect(track.style.transform).toContain('translateX(-100%)');

      // Vertical scroll gesture should NOT change slide
      fireEvent.touchStart(viewport, { touches: [{ clientX: 200, clientY: 100 }] });
      fireEvent.touchMove(viewport, { touches: [{ clientX: 190, clientY: 220 }] });
      fireEvent.touchEnd(viewport, { changedTouches: [{ clientX: 185, clientY: 240 }] });
      expect(track.style.transform).toContain('translateX(-100%)');

      // Desktop pointer drag right -> back to slide 1
      fireEvent.pointerDown(viewport, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 120, clientY: 100 });
      fireEvent.pointerMove(viewport, { pointerId: 1, pointerType: 'mouse', clientX: 220, clientY: 105 });
      fireEvent.pointerUp(viewport, { pointerId: 1, pointerType: 'mouse', clientX: 230, clientY: 105 });
      expect(track.style.transform).toContain('translateX(-0%)');

      // Keyboard ArrowRight on carousel region -> slide 2
      const region = screen.getByRole('region', { name: /Top audio phổ biến nhất/i });
      fireEvent.keyDown(region, { key: 'ArrowRight' });
      expect(track.style.transform).toContain('translateX(-100%)');
    } finally {
      globalThis.PointerEvent = origPointerEvent;
    }
  });

  it('TC07-TC09: Hero Section syncs exact Episode 3 & position from Listening History (never falls back to Tập 1)', async () => {
    // Catalog summary lacks episode progress & episodes array (matching backend fields=catalog behavior)
    const catalogSummary: AudioItem[] = [
      {
        ...makeAudio(21, 'Audio B Siêu Phẩm', { viewCount: 9999 }),
        episodes: undefined,
        currentEpisodeId: undefined,
        currentEpisodeNumber: undefined,
        lastPositionSeconds: 0,
        progressPercent: 0,
      },
    ];
    const fullAudioList: AudioItem[] = [
      makeAudio(21, 'Audio B Siêu Phẩm', {
        viewCount: 9999,
        currentEpisodeId: undefined,
        currentEpisodeNumber: undefined,
        lastPositionSeconds: 0,
        progressPercent: 0,
      }),
    ];

    vi.spyOn(statsService, 'getStats').mockResolvedValue({
      totalAudios: 1,
      totalEpisodes: 3,
      listeningCount: 1,
      completedCount: 0,
      totalHoursListened: 1,
    });
    vi.spyOn(audioService, 'getAudios').mockImplementation(async (filter) =>
      filter?.fields === 'catalog' ? catalogSummary : fullAudioList
    );
    vi.spyOn(categoryService, 'getCategories').mockResolvedValue([]);
    vi.spyOn(tagService, 'getTags').mockResolvedValue([]);
    vi.spyOn(historyService, 'getRecentHistory').mockResolvedValue([
      {
        id: 1,
        audioId: 21,
        episodeId: 2103,
        currentEpisodeId: 2103,
        currentEpisodeNumber: 3,
        currentEpisodeTitle: 'Tập 3 (08:00:00 - 12:00:00)',
        title: 'Audio B Siêu Phẩm',
        lastPositionSeconds: 2160, // 15% of 14400
        progressPercent: 15,
        formattedPosition: '36:00',
        createdAt: '2026-11-30T08:00:00Z',
      },
    ]);

    const playSpy = vi.spyOn(usePlayerStore.getState(), 'play').mockImplementation(() => {});

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <HomePage
            initialAudios={fullAudioList}
            initialCatalogAudios={catalogSummary}
            initialCategories={[]}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('hero-episode-badge-21').textContent).toBe('TẬP 03');
    });

    const continueBtn = await screen.findByRole('button', { name: /Cày Tiếp/i });
    fireEvent.click(continueBtn);

    expect(playSpy).toHaveBeenCalledTimes(1);
    const [playedAudio, playedEp, playedPos] = playSpy.mock.calls[0];
    expect(playedAudio.id).toBe(21);
    expect(playedEp?.id).toBe(2103);
    expect(playedEp?.episodeNumber).toBe(3);
    expect(playedPos).toBe(2160);

    // Fallback when saved episode was deleted from audio.episodes
    const fallbackCtx = resolveAudioPlaybackContext({
      audio: makeAudio(99, 'Audio Fallback'),
      historyItem: {
        audioId: 99,
        episodeId: 999999,
        currentEpisodeNumber: 99,
        lastPositionSeconds: 500,
      },
    });
    expect(fallbackCtx.episodeNumber).toBe(1);
  });

  it('TC10-TC12: PlayerPage simplifies Episode List to Tập 1/2/3, separates Mốc nghe gần nhất card, and syncs Play/Pause/Loading/Error states', async () => {
    const audio = makeAudio(50, 'Truyện Episode Sync');
    vi.spyOn(audioService, 'getAudioById').mockResolvedValue(audio);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/player/50']}>
          <Routes>
            <Route path="/player/:id" element={<PlayerPage initialAudio={audio} />} />
          </Routes>
          <MiniPlayer />
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 1. Separated cards
    const tsCard = await screen.findByTestId('latest-listening-timestamp-card');
    const descCard = screen.getByTestId('audio-description-card');
    expect(tsCard).not.toBe(descCard);
    expect(tsCard.contains(descCard)).toBe(false);
    expect(tsCard.textContent).toContain('Mốc nghe gần nhất');
    expect(tsCard.textContent).not.toContain('YT ');
    expect(descCard.textContent).toContain('Mô tả video');

    // Cover image in PlayerPage renders full height without max-h / 21:9 crop
    const coverFrame = screen.getByTestId('player-cover-frame');
    const coverImg = screen.getByTestId('player-cover-image');
    expect(coverFrame.className).not.toContain('max-h-');
    expect(coverFrame.className).not.toContain('aspect-[21/9]');
    expect(coverImg.className).toContain('h-auto');
    expect(coverImg.className).not.toContain('object-cover');

    // 2. Simplified episode titles (no time ranges)
    expect(formatEpisodeListTitle('Tập 1 (00:00:00 - 04:00:00)', 1)).toBe('Tập 1');
    expect(formatEpisodeListTitle('Tập 2 (4-8 tiếng)', 2)).toBe('Tập 2');
    const ep1Card = screen.getByTestId('episode-card-1');
    const ep2Card = screen.getByTestId('episode-card-2');
    expect(ep1Card.textContent).toContain('Tập 1');
    expect(ep1Card.textContent).not.toContain('00:00:00');
    expect(ep2Card.textContent).toContain('Tập 2');
    expect(ep2Card.textContent).not.toContain('04:00:00');

    // 3. Unified Play -> Pause -> Loading -> Error sync between Player, Episode List, and MiniPlayer
    act(() => {
      usePlayerStore.setState({
        currentAudio: audio,
        currentEpisode: audio.episodes![1],
        isPlaying: true,
        isBuffering: false,
        playbackStatus: 'playing',
        playbackError: null,
        currentTime: 300,
        duration: 14400,
      });
    });

    expect(screen.getByTestId('episode-play-state-2').getAttribute('aria-label')).toBe('Tạm dừng Tập 2');
    expect(screen.getAllByRole('button', { name: 'Tạm dừng' }).length).toBeGreaterThanOrEqual(2);

    // Paused state -> shows Play label
    act(() => {
      usePlayerStore.setState({
        isPlaying: false,
        isBuffering: false,
        playbackStatus: 'paused',
      });
    });
    expect(screen.getByTestId('episode-play-state-2').getAttribute('aria-label')).toBe('Tiếp tục phát Tập 2');

    // Buffering state -> shows Loading indicator
    act(() => {
      usePlayerStore.setState({
        isPlaying: true,
        isBuffering: true,
        playbackStatus: 'buffering',
      });
    });
    expect(screen.getByTestId('episode-play-state-2').getAttribute('aria-label')).toBe('Tập 2 đang tải');

    // Error state -> shows Retry state across Player, Episode List, and MiniPlayer
    act(() => {
      usePlayerStore.setState({
        isPlaying: false,
        isBuffering: false,
        playbackStatus: 'error',
        playbackError: 'Stream unavailable',
      });
    });
    expect(screen.getByTestId('episode-play-state-2').getAttribute('aria-label')).toContain('lỗi');
    expect(screen.getAllByRole('button', { name: 'Thử lại' }).length).toBeGreaterThanOrEqual(2);
  });

  it('TC13-TC18: Audio switching requires only 1 Play click (no fake pause race, CUED handling, race guard, bounded retries)', async () => {
    vi.useFakeTimers();

    // A) HtmlAudioEngine does NOT emit paused when el.pause() fires during track switch
    let resolveTokenB!: (val: { streamToken: string; videoId: string; streamPath: string; streamUrl: string }) => void;
    const tokenFetcher = vi.fn().mockImplementation((audioId: number | string) => {
      if (audioId === 10) {
        return Promise.resolve({
          streamToken: 'tok_a',
          videoId: 'vid_a',
          streamPath: '/stream/vid_a?st=tok_a',
          streamUrl: 'https://cdn.example.com/a.mp3',
        });
      }
      return new Promise((resolve) => {
        resolveTokenB = resolve;
      });
    });

    const engine = new HtmlAudioEngine(tokenFetcher);
    const el = document.createElement('audio');
    el.load = vi.fn();
    el.play = vi.fn().mockResolvedValue(undefined);
    el.pause = vi.fn(() => {
      el.dispatchEvent(new Event('pause'));
    });

    const emittedStates: string[] = [];
    engine.on('state', (s) => emittedStates.push(s));
    engine.attachElement(el);

    await engine.load({
      audioId: 10,
      videoId: 'vid_a',
      episodeId: 101,
      startSeconds: 0,
      autoplay: true,
      playbackRate: 1,
    });
    el.dispatchEvent(new Event('loadedmetadata'));
    el.dispatchEvent(new Event('playing'));
    expect(emittedStates[emittedStates.length - 1]).toBe('playing');

    emittedStates.length = 0;
    // Switch from A -> B
    const loadBPending = engine.load({
      audioId: 20,
      videoId: 'vid_b',
      episodeId: 201,
      startSeconds: 50,
      autoplay: true,
      playbackRate: 1,
    });
    // Must NEVER emit 'paused' during track switch
    expect(emittedStates).not.toContain('paused');
    expect(emittedStates).toContain('loading');

    // While B is loading, rapidly switch to C (aborting stale B token resolution)
    tokenFetcher.mockImplementationOnce(() =>
      Promise.resolve({
        streamToken: 'tok_c',
        videoId: 'vid_c',
        streamPath: '/stream/vid_c?st=tok_c',
        streamUrl: 'https://cdn.example.com/c.mp3',
      })
    );
    await engine.load({
      audioId: 30,
      videoId: 'vid_c',
      episodeId: 301,
      startSeconds: 10,
      autoplay: true,
      playbackRate: 1,
    });

    // Late resolution of B must be ignored completely (src stays on C)
    resolveTokenB({
      streamToken: 'tok_b',
      videoId: 'vid_b',
      streamPath: '/stream/vid_b?st=tok_b',
      streamUrl: 'https://cdn.example.com/b.mp3',
    });
    await loadBPending;
    expect(el.src).toContain('c.mp3');

    // B) Permanent HTTP 403 / 404 aborts immediately without burning retries
    const permFetcher = vi.fn().mockRejectedValue({ status: 403, message: 'Forbidden VIP' });
    const permEngine = new HtmlAudioEngine(permFetcher);
    const permEl = document.createElement('audio');
    permEl.load = vi.fn();
    permEl.pause = vi.fn();
    const permErrors: string[] = [];
    permEngine.on('error', (e) => permErrors.push(e.code || e.message));
    permEngine.attachElement(permEl);

    await permEngine.load({
      audioId: 99,
      videoId: 'vid_vip',
      episodeId: 991,
      startSeconds: 0,
      autoplay: true,
      playbackRate: 1,
    });
    await vi.advanceTimersByTimeAsync(15000);
    expect(permFetcher).toHaveBeenCalledTimes(1);
    expect(permErrors).toContain('VIP_FORBIDDEN');

    // C) YouTubeEngineHost auto-plays when transitioning to CUED (state 5) during active track switch
    let capturedCallbacks: { onReady?: () => void; onStateChange?: (e: { data: number }) => void } = {};
    const fakeYtPlayer = {
      loadVideoById: vi.fn(),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      getVideoData: vi.fn().mockReturnValue({ video_id: 'yt_vid_77' }),
      getPlaybackRate: vi.fn().mockReturnValue(1),
      getPlayerState: vi.fn().mockReturnValue(5),
    };
    (window as unknown as { YT: unknown }).YT = {
      PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: vi.fn((_el: string, opts: { events: typeof capturedCallbacks }) => {
        capturedCallbacks = opts.events;
        queueMicrotask(() => opts.events.onReady?.());
        return fakeYtPlayer;
      }),
    };

    const audioYT = makeAudio(77, 'YT Switch Test');
    render(<YouTubeEngineHost />);
    await Promise.resolve();
    act(() => {
      usePlayerStore.setState({
        activeEngine: 'youtube',
        currentAudio: audioYT,
        currentEpisode: audioYT.episodes![0],
        isPlaying: true,
        isExplicitlyPaused: false,
      });
      capturedCallbacks.onStateChange?.({ data: 5 });
    });
    expect(fakeYtPlayer.playVideo).toHaveBeenCalledTimes(1);
  });

  it('TC21-TC24: Account isolation clears/scopes local progress, hydrates without autoplay, revokes Worker Blob URLs, and spawns zero silent anchors', () => {
    // 1. User A saves progress and session
    setProgressSnapshotOwner(101);
    const audioA = makeAudio(33, 'User A Audio');
    saveLocalProgressSnapshot({
      audioId: 33,
      episodeId: 3303,
      episodeNumber: 3,
      positionSeconds: 800,
      duration: 14400,
      progressPercent: 6,
      updatedAt: Date.now(),
    });
    saveLastPlaybackSession(audioA, audioA.episodes![2], 800, 14400, { wasPlaying: true });
    expect(readLocalProgressSnapshot(33)?.episodeNumber).toBe(3);

    // 2. Switch to User B -> User B CANNOT read User A's progress or last session
    setProgressSnapshotOwner(202);
    expect(readLocalProgressSnapshot(33)).toBeNull();
    expect(readLastPlaybackSession()).toBeNull();

    // 3. Switch back to User A -> hydrateLastPlaybackSession restores context in PAUSED mode (autoplay: false)
    setProgressSnapshotOwner(101);
    vi.spyOn(htmlAudioEngine, 'isReady').mockReturnValue(true);
    const loadSpy = vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
    usePlayerStore.setState({ currentAudio: null, currentEpisode: null, isPlaying: false });
    usePlayerStore.getState().hydrateLastPlaybackSession();
    const hydrated = usePlayerStore.getState();
    expect(hydrated.currentAudio?.id).toBe(33);
    expect(hydrated.currentEpisode?.episodeNumber).toBe(3);
    expect(hydrated.isPlaying).toBe(false);
    expect(hydrated.isExplicitlyPaused).toBe(true);
    expect(hydrated.playbackStatus).toBe('paused');
    expect(loadSpy).toHaveBeenCalledWith(expect.objectContaining({ autoplay: false }));

    // 4. Web Workers revoke Blob URLs immediately & backgroundAudioKeeper creates no hidden <audio>
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const createUrlMock = vi.fn().mockReturnValue('blob:mock-worker');
    const revokeUrlMock = vi.fn();
    URL.createObjectURL = createUrlMock;
    URL.revokeObjectURL = revokeUrlMock;
    const originalWorker = globalThis.Worker;
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      terminate = vi.fn();
    }
    globalThis.Worker = MockWorker as unknown as typeof Worker;

    try {
      startMediaSessionKeeper(() => {});
      startBackgroundSleepTimer(Date.now() + 60_000, () => {});
      expect(createUrlMock).toHaveBeenCalledTimes(2);
      expect(revokeUrlMock).toHaveBeenCalledTimes(2);
      expect(revokeUrlMock).toHaveBeenCalledWith('blob:mock-worker');
    } finally {
      globalThis.Worker = originalWorker;
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }

    startBackgroundAudio({ engine: 'stream' });
    expect(document.getElementById('wl-native-audio-anchor')).toBeNull();
    expect(document.getElementById('wavelink-bg-audio-anchor')).toBeNull();
  });

  it('TC26-TC28: Preserves auth session on transient /auth/me failure, never resets playback position to 0 after pause/error, and blocks background YouTube fallback', async () => {
    // TC26: Transient network / 502 on /auth/me MUST preserve cached user & local progress
    const cachedUser = { id: 101, username: 'User A', role: 'USER' as const, isGuest: false };
    localStorage.setItem('auth_token', 'tok_a');
    localStorage.setItem('auth_user', JSON.stringify(cachedUser));
    setProgressSnapshotOwner(101);
    saveLocalProgressSnapshot({
      audioId: 55,
      episodeId: 5502,
      episodeNumber: 2,
      positionSeconds: 1420,
      duration: 14400,
      progressPercent: 10,
      updatedAt: Date.now(),
    });
    vi.spyOn(api, 'init').mockResolvedValue(true);
    vi.spyOn(api.auth, 'getMe').mockRejectedValue(new Error('502 Bad Gateway'));

    useAuthStore.setState({ user: null, token: null, isInitialized: false });
    await useAuthStore.getState().initAuth();
    expect(useAuthStore.getState().user?.id).toBe(101);
    expect(localStorage.getItem('auth_token')).toBe('tok_a');
    expect(readLocalProgressSnapshot(55)?.positionSeconds).toBe(1420);

    // TC27: Stream pauses / drops currentTime to 0 -> pressing Play / Nghe tiếp seeks back to 1420 instead of resetting to 0
    const audioEl = document.createElement('audio');
    let readyStateVal = 4;
    let currentTimeVal = 1420;
    Object.defineProperty(audioEl, 'readyState', {
      configurable: true,
      get: () => readyStateVal,
    });
    Object.defineProperty(audioEl, 'currentTime', {
      configurable: true,
      get: () => currentTimeVal,
      set: (v: number) => {
        currentTimeVal = v;
      },
    });
    Object.defineProperty(audioEl, 'duration', {
      configurable: true,
      get: () => 14400,
    });
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();

    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_55',
      videoId: 'yt_vid_55',
      streamPath: '/stream/yt_vid_55?st=tok_55',
      streamUrl: 'https://cdn.example.com/55.mp3',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    const track55 = makeAudio(55, 'Truyện Giữ Vị Trí');
    usePlayerStore.setState({ activeEngine: 'stream' });
    usePlayerStore.getState().setAudioElement(audioEl);
    usePlayerStore.getState().play(track55, track55.episodes![0], 1420);
    await vi.waitFor(() => {
      expect(audioEl.src).toContain('55.mp3');
    });
    audioEl.dispatchEvent(new Event('loadedmetadata'));
    audioEl.dispatchEvent(new Event('playing'));

    // Pause, then simulate OS/browser reclaiming decoder and resetting audioEl.currentTime to 0
    usePlayerStore.getState().pause();
    expect(usePlayerStore.getState().currentTime).toBe(1420);
    currentTimeVal = 0;

    // User taps Play -> HtmlAudioEngine seeks back to 1420 BEFORE playing, and timeupdate(0) is ignored
    usePlayerStore.getState().togglePlay();
    expect(currentTimeVal).toBe(1420);
    // Even if browser fires a spurious timeupdate at 0s, playerStore.currentTime stays 1420
    currentTimeVal = 0;
    audioEl.dispatchEvent(new Event('timeupdate'));
    expect(usePlayerStore.getState().currentTime).toBe(1420);

    // Same if stream errored (`playbackStatus: 'error'`) -> togglePlay retries at preserved 1420s
    const retrySpy = vi.spyOn(usePlayerStore.getState(), 'retryPlayback');
    act(() => {
      usePlayerStore.setState({ isPlaying: false, playbackStatus: 'error', playbackError: 'Network lost' });
    });
    usePlayerStore.getState().togglePlay();
    expect(retrySpy).toHaveBeenCalledTimes(1);
    retrySpy.mockRestore();

    // TC28: While document.hidden === true, fallbackToYouTube keeps activeEngine on 'stream' with exact position
    const origHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      readyStateVal = 4;
      usePlayerStore.setState({ activeEngine: 'stream', currentTime: 1420, isPlaying: true, isExplicitlyPaused: false });
      usePlayerStore.getState().fallbackToYouTube('Background stall');
      expect(usePlayerStore.getState().activeEngine).toBe('stream');
      expect(usePlayerStore.getState().currentTime).toBe(1420);
      expect(usePlayerStore.getState().playbackStatus).toBe('error');
    } finally {
      if (origHidden) {
        Object.defineProperty(document, 'hidden', origHidden);
      } else {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      }
    }
  });

  it('TC29-TC31: Episode switch preserves local progress, offline queue resists zero-overwrite & WS cleanup cancels reconnect timer', async () => {
    setProgressSnapshotOwner(202);
    localStorage.setItem('auth_token', 'tok_202');

    // TC29: Lưu tiến độ Tập 2 (910s) rồi chuyển sang Tập 3 (180s) -> quay lại bấm Tập 2 trên UI phải khôi phục 910s chứ không reset 0s
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 772,
      episodeNumber: 2,
      positionSeconds: 910,
      duration: 14400,
      progressPercent: 6,
      updatedAt: Date.now() - 10_000,
    });
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 773,
      episodeNumber: 3,
      positionSeconds: 180,
      duration: 14400,
      progressPercent: 1,
      updatedAt: Date.now(),
    });

    expect(readLocalEpisodeProgressSnapshot(77, 772)?.positionSeconds).toBe(910);
    expect(readLocalEpisodeProgressSnapshot(77, 773)?.positionSeconds).toBe(180);

    const staleAudio77 = makeAudio(77, 'Truyện Nhiều Tập Chống Reset', {
      currentEpisodeId: 773,
      currentEpisodeNumber: 3,
      lastPositionSeconds: 0,
      episodes: [
        { id: 771, audioId: 77, episodeNumber: 1, title: 'Tập 1', startSeconds: 0, endSeconds: 14400, duration: 14400, positionSeconds: 0, progressPercent: 0, completed: false },
        { id: 772, audioId: 77, episodeNumber: 2, title: 'Tập 2', startSeconds: 14400, endSeconds: 28800, duration: 14400, positionSeconds: 0, progressPercent: 0, completed: false },
        { id: 773, audioId: 77, episodeNumber: 3, title: 'Tập 3', startSeconds: 28800, endSeconds: 43200, duration: 14400, positionSeconds: 0, progressPercent: 0, completed: false },
      ],
    });
    vi.spyOn(audioService, 'getAudioById').mockResolvedValue(staleAudio77);
    vi.spyOn(api.progress, 'updateProgress').mockResolvedValue(undefined);

    usePlayerStore.setState({
      currentAudio: null,
      currentEpisode: null,
      currentTime: 0,
      isPlaying: false,
      playbackStatus: 'idle',
      playbackError: null,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/player/77']}>
          <Routes>
            <Route path="/player/:id" element={<PlayerPage initialAudio={staleAudio77} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const ep2Card = await screen.findByTestId('episode-card-2');
    fireEvent.click(ep2Card);
    expect(usePlayerStore.getState().currentEpisode?.id).toBe(772);
    expect(usePlayerStore.getState().currentTime).toBe(910);

    // Chuyển tập tiếp theo bằng prevEpisode / nextEpisode cũng không ghi đè mốc Tập 3 về 0s
    usePlayerStore.getState().nextEpisode();
    expect(usePlayerStore.getState().currentEpisode?.id).toBe(773);
    expect(usePlayerStore.getState().currentTime).toBe(180);

    // TC30: Offline queue không cho phép payload 0s ghi đè item > 15s và giữ lại item chưa sync được khi lỗi giữa chừng
    localStorage.removeItem('offline_progress_queue');
    progressService.enqueueOfflineProgress({
      audioId: 88,
      episodeId: 881,
      positionSeconds: 650,
      progressPercent: 10,
      completed: false,
    });
    progressService.enqueueOfflineProgress({
      audioId: 88,
      episodeId: 881,
      positionSeconds: 0,
      progressPercent: 0,
      completed: false,
    });
    progressService.enqueueOfflineProgress({
      audioId: 89,
      episodeId: 891,
      positionSeconds: 320,
      progressPercent: 5,
      completed: false,
    });

    const queuedBefore = JSON.parse(localStorage.getItem('offline_progress_queue') || '[]');
    expect(queuedBefore).toHaveLength(2);
    expect(queuedBefore[0].positionSeconds).toBe(650);

    const putSpy = vi
      .spyOn(axiosClient, 'put')
      .mockResolvedValueOnce({ data: {} })
      .mockRejectedValueOnce(new Error('Network down'));

    const synced = await progressService.syncOfflineQueue();
    expect(synced).toBe(1);
    const queuedAfter = JSON.parse(localStorage.getItem('offline_progress_queue') || '[]');
    expect(queuedAfter).toHaveLength(1);
    expect(queuedAfter[0].audioId).toBe(89);
    putSpy.mockRestore();

    // TC31: Cleanup WebSocket notification hủy timer reconnect 5s
    vi.useFakeTimers();
    const createdSockets: Array<{ onclose?: () => void; close: ReturnType<typeof vi.fn> }> = [];
    const OriginalWS = window.WebSocket;
    (window as unknown as { WebSocket: unknown }).WebSocket = vi.fn().mockImplementation(() => {
      const sock = { readyState: 1, send: vi.fn(), close: vi.fn() };
      createdSockets.push(sock);
      return sock;
    });
    try {
      const disconnect = notificationService.connectWebSocket(() => {});
      expect(createdSockets).toHaveLength(1);
      createdSockets[0].onclose?.();
      disconnect();
      vi.advanceTimersByTime(6000);
      expect(createdSockets).toHaveLength(1);
    } finally {
      (window as unknown as { WebSocket: unknown }).WebSocket = OriginalWS;
      vi.useRealTimers();
    }
  });
});
