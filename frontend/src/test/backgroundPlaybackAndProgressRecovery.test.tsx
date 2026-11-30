import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axiosClient } from '@/lib/axiosClient';
import { audioService } from '@/services/audioService';
import { guestSessionService } from '@/services/guestSessionService';
import { progressService } from '@/services/progressService';
import { historyService } from '@/services/historyService';
import {
  saveLocalProgressSnapshot,
  saveLastPlaybackSession,
  readLocalProgressSnapshot,
  readLastPlaybackSession,
  SESSION_RETENTION_MS,
} from '@/lib/progressSnapshot';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import { HtmlAudioEngine } from '@/lib/audio/HtmlAudioEngine';
import { useAudio } from '@/hooks/useAudio';
import { lockMobileWebViewZoom } from '@/lib/mobileBridge';
import { AudioItem } from '@/types';

const sampleAudio: AudioItem = {
  id: 77,
  youtubeVideoId: 'bgTestVid01',
  youtubeUrl: 'https://www.youtube.com/watch?v=bgTestVid01',
  title: 'Phàm Nhân Tu Tiên Audio',
  author: 'Vong Ngữ',
  categoryId: 1,
  thumbnailUrl: 'https://example.com/thumb.jpg',
  totalDurationSeconds: 28800,
  totalEpisodes: 2,
  lastPositionSeconds: 120,
  progressPercent: 1,
  currentEpisodeId: 701,
  currentEpisodeNumber: 1,
  currentEpisodeTitle: 'Tập 1',
  episodes: [
    {
      id: 701,
      audioId: 77,
      episodeNumber: 1,
      title: 'Tập 1',
      startSeconds: 0,
      endSeconds: 14400,
      duration: 14400,
      positionSeconds: 120,
      progressPercent: 1,
      completed: false,
    },
    {
      id: 702,
      audioId: 77,
      episodeNumber: 2,
      title: 'Tập 2',
      startSeconds: 14400,
      endSeconds: 28800,
      duration: 14400,
      positionSeconds: 0,
      progressPercent: 0,
      completed: false,
    },
  ],
};

describe('Background Audio Persistence & Progress Durability', () => {
  const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  const origOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    usePlayerStore.getState().reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    usePlayerStore.getState().reset();
    delete (document as unknown as { hidden?: boolean }).hidden;
    if (origHidden) {
      Object.defineProperty(Document.prototype, 'hidden', origHidden);
    }
    delete (navigator as unknown as { onLine?: boolean }).onLine;
    if (origOnLine) {
      Object.defineProperty(Navigator.prototype, 'onLine', origOnLine);
    }
  });

  it('reconciles stale server position with newer local snapshot and backfills server', async () => {
    localStorage.setItem('auth_token', 'test-jwt-token');
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 702,
      episodeNumber: 2,
      positionSeconds: 2450,
      duration: 14400,
      progressPercent: 17,
      updatedAt: Date.now(),
    });

    vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
      data: { success: true, data: structuredClone(sampleAudio) },
    } as never);
    const updateSpy = vi.spyOn(progressService, 'updateProgress').mockResolvedValue();

    const loaded = await audioService.getAudioById(77, true);
    expect(loaded).not.toBeNull();
    expect(loaded?.currentEpisodeId).toBe(702);
    expect(loaded?.currentEpisodeNumber).toBe(2);
    expect(loaded?.lastPositionSeconds).toBe(2450);
    expect(loaded?.episodes?.[1].positionSeconds).toBe(2450);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        audioId: 77,
        episodeId: 702,
        positionSeconds: 2450,
      }),
      true
    );
  });

  it('captures live HTML5 <audio> playback position even while document.hidden is true', () => {
    localStorage.setItem('auth_token', 'test-jwt-token');
    const updateSpy = vi.spyOn(progressService, 'updateProgress').mockResolvedValue();
    vi.spyOn(historyService, 'recordHistory').mockResolvedValue();

    vi.spyOn(htmlAudioEngine, 'isReady').mockReturnValue(true);
    vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
    vi.spyOn(htmlAudioEngine, 'pause').mockImplementation(() => {});
    vi.spyOn(htmlAudioEngine, 'getLoadedVideoId').mockReturnValue('bgTestVid01');
    const getTimeSpy = vi.spyOn(htmlAudioEngine, 'getTime').mockReturnValue(120);

    usePlayerStore.setState({ activeEngine: 'stream' });
    usePlayerStore.getState().play(structuredClone(sampleAudio), sampleAudio.episodes![0], 120);

    // Simulate OS backgrounding tab/app while audio plays for 15 minutes
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    getTimeSpy.mockReturnValue(1020);

    // Trigger background pause (e.g. Lock Screen pause or app kill freeze)
    usePlayerStore.getState().pause();

    expect(usePlayerStore.getState().currentTime).toBe(1020);
    expect(updateSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        audioId: 77,
        episodeId: 701,
        positionSeconds: 1020,
      })
    );
  });

  it('restores last playback session into MiniPlayer state after simulated OS process kill', () => {
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 1850,
      duration: 14400,
      progressPercent: 13,
      updatedAt: Date.now() + 1000,
    });

    vi.spyOn(htmlAudioEngine, 'isReady').mockReturnValue(true);
    vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
    usePlayerStore.setState({ activeEngine: 'stream' });
    usePlayerStore.getState().play(structuredClone(sampleAudio), sampleAudio.episodes![0], 900);

    // Update snapshot ahead of session write
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 1850,
      duration: 14400,
      progressPercent: 13,
      updatedAt: Date.now() + 5000,
    });

    // Simulate fresh cold start in new memory (without calling user-initiated close())
    usePlayerStore.setState({
      currentAudio: null,
      currentEpisode: null,
      currentTime: 0,
      isPlaying: false,
      isExplicitlyPaused: true,
    });

    const loadSpy = vi.spyOn(htmlAudioEngine, 'load');
    usePlayerStore.getState().hydrateLastPlaybackSession();

    const restored = usePlayerStore.getState();
    expect(restored.currentAudio?.id).toBe(77);
    expect(restored.currentEpisode?.id).toBe(701);
    expect(restored.currentTime).toBe(1850);
    // Restores full listening context in paused state without unexpected autoplay
    expect(restored.isPlaying).toBe(false);
    expect(restored.isExplicitlyPaused).toBe(true);
    expect(restored.playbackStatus).toBe('paused');
    expect(restored.activeEngine).toBe('stream');
    expect(loadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        audioId: 77,
        videoId: 'bgTestVid01',
        episodeId: 701,
        startSeconds: 1850,
        autoplay: false,
      })
    );
  });

  it('retains guest listening progress in localStorage even when sessionStorage is wiped by OS kill', () => {
    guestSessionService.saveGuestProgress({
      audioId: 88,
      episodeId: 801,
      positionSeconds: 3120,
      progressPercent: 45,
      completed: false,
    });

    // Simulate Android OS killing WebView/browser process (wiping sessionStorage)
    sessionStorage.clear();

    const recovered = guestSessionService.getGuestProgressForAudio(88);
    expect(recovered).toHaveLength(1);
    expect(recovered[0].positionSeconds).toBe(3120);
  });

  it('waits for online recovery in HtmlAudioEngine during offline background drop instead of falling back to YouTube', async () => {
    const tokenFetcher = vi.fn().mockResolvedValue({
      streamToken: 'tok-123',
      streamUrl: '/stream/vidOffline?st=tok-123',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    const engine = new HtmlAudioEngine(tokenFetcher);
    const el = document.createElement('audio');
    Object.defineProperty(el, 'readyState', { configurable: true, get: () => 0 });
    el.play = vi.fn().mockResolvedValue(undefined);
    el.pause = vi.fn();
    el.load = vi.fn();
    engine.attachElement(el);

    const errorSpy = vi.fn();
    engine.on('error', errorSpy);

    await engine.load({
      audioId: 99,
      videoId: 'vidOffline',
      episodeId: 991,
      episodeNumber: 1,
      startSeconds: 500,
      autoplay: true,
      playbackRate: 1.5,
    });

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    el.dispatchEvent(new Event('error'));

    // Must NOT emit fatal YouTube fallback while offline
    expect(errorSpy).not.toHaveBeenCalled();

    // Restore network connectivity -> automatically re-requests fresh stream token and reloads audio
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    window.dispatchEvent(new Event('online'));

    await vi.waitFor(() => {
      expect(tokenFetcher).toHaveBeenCalledTimes(2);
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('prevents accidental zero overwrite of saved progress unless allowResetToZero is true', () => {
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 950,
      duration: 14400,
      progressPercent: 7,
      updatedAt: Date.now(),
    });
    saveLastPlaybackSession(structuredClone(sampleAudio), sampleAudio.episodes![0], 950, 14400);

    // Accidental 0 snapshot & session save should NOT overwrite 950s
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 0,
      duration: 14400,
      progressPercent: 0,
      updatedAt: Date.now() + 1000,
    });
    saveLastPlaybackSession(structuredClone(sampleAudio), sampleAudio.episodes![0], 0, 14400);

    expect(readLocalProgressSnapshot(77)?.positionSeconds).toBe(950);
    expect(readLastPlaybackSession()?.positionSeconds).toBe(950);

    // Explicit seek to 0 allows resetting to 0
    saveLocalProgressSnapshot(
      {
        audioId: 77,
        episodeId: 701,
        episodeNumber: 1,
        positionSeconds: 0,
        duration: 14400,
        progressPercent: 0,
        updatedAt: Date.now() + 2000,
      },
      { allowResetToZero: true }
    );
    expect(readLocalProgressSnapshot(77)?.positionSeconds).toBe(0);
  });

  it('togglePlay after hydrateLastPlaybackSession loads stream at hydrated position instead of bare play at 0', () => {
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 1540,
      duration: 14400,
      progressPercent: 11,
      updatedAt: Date.now(),
    });
    saveLastPlaybackSession(structuredClone(sampleAudio), sampleAudio.episodes![0], 1540, 14400);

    usePlayerStore.setState({
      currentAudio: null,
      currentEpisode: null,
      currentTime: 0,
      isPlaying: false,
      isExplicitlyPaused: true,
      activeEngine: 'stream',
    });
    usePlayerStore.getState().hydrateLastPlaybackSession();

    vi.spyOn(htmlAudioEngine, 'isReady').mockReturnValue(true);
    vi.spyOn(htmlAudioEngine, 'getLoadedVideoId').mockReturnValue(null);
    const loadSpy = vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
    const rawPlaySpy = vi.spyOn(htmlAudioEngine, 'play').mockResolvedValue();
    vi.spyOn(progressService, 'updateProgress').mockResolvedValue();
    vi.spyOn(historyService, 'recordHistory').mockResolvedValue();

    act(() => {
      usePlayerStore.getState().togglePlay();
    });

    expect(rawPlaySpy).not.toHaveBeenCalled();
    expect(loadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        audioId: 77,
        videoId: 'bgTestVid01',
        episodeId: 701,
        startSeconds: 1540,
        autoplay: true,
      })
    );
  });

  it('reconciles unauthenticated SSR initialAudio with local snapshot and triggers background server refetch on F5', async () => {
    localStorage.setItem('auth_token', 'test-jwt-token');
    saveLocalProgressSnapshot({
      audioId: 77,
      episodeId: 701,
      episodeNumber: 1,
      positionSeconds: 780,
      duration: 14400,
      progressPercent: 5,
      updatedAt: Date.now(),
    });

    const ssrInitial: AudioItem = {
      ...structuredClone(sampleAudio),
      lastPositionSeconds: 0,
      progressPercent: 0,
      episodes: sampleAudio.episodes!.map((ep) => ({ ...ep, positionSeconds: 0, progressPercent: 0 })),
    };

    const serverAudio: AudioItem = {
      ...structuredClone(sampleAudio),
      lastPositionSeconds: 1420,
      progressPercent: 10,
      episodes: sampleAudio.episodes!.map((ep, idx) =>
        idx === 0 ? { ...ep, positionSeconds: 1420, progressPercent: 10 } : ep
      ),
    };

    let resolveGet: ((value: unknown) => void) | null = null;
    vi.spyOn(axiosClient, 'get').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }) as never
    );

    const qc = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 2 * 60 * 1000 },
      },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: qc }, children);

    const { result } = renderHook(
      () => {
        const query = useAudio(77, ssrInitial);
        return { data: query.data, isFetching: query.isFetching };
      },
      { wrapper }
    );

    // Immediate hydrated initialData reflects saved snapshot instead of 0
    expect(result.current.data?.lastPositionSeconds).toBe(780);

    // Despite global 2m staleTime, initialDataUpdatedAt: 0 forces immediate background refetch
    await vi.waitFor(() => {
      expect(resolveGet).not.toBeNull();
    });
    await act(async () => {
      resolveGet!({ data: { success: true, data: serverAudio } });
    });
    await vi.waitFor(() => {
      expect(result.current.data?.lastPositionSeconds).toBe(1420);
    });
  });

  it('locks WebView viewport meta via MutationObserver and blocks multi-touch pinch gestures', () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'viewport');
    meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=5.0');
    document.head.appendChild(meta);

    const cleanup = lockMobileWebViewZoom();
    expect(meta.getAttribute('content')).toContain('user-scalable=no');
    expect(meta.getAttribute('content')).toContain('maximum-scale=1.0');

    // Simulate Next.js navigation/hydration mutating viewport back to zoomable
    meta.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=5');
    return Promise.resolve().then(() => {
      expect(meta.getAttribute('content')).toContain('user-scalable=no');
      expect(meta.getAttribute('content')).toContain('maximum-scale=1.0');

      const touchEv = new Event('touchstart', { cancelable: true }) as unknown as TouchEvent;
      Object.defineProperty(touchEv, 'touches', { value: [{ clientX: 0 }, { clientX: 50 }] });
      document.dispatchEvent(touchEv);
      expect(touchEv.defaultPrevented).toBe(true);

      cleanup();
      meta.remove();
    });
  });

  it('retains playback session on pagehide within 5 minutes and expires after 5 minutes while keeping progress snapshot', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
      vi.spyOn(htmlAudioEngine, 'isReady').mockReturnValue(true);
      vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
      vi.spyOn(htmlAudioEngine, 'getLoadedVideoId').mockReturnValue('bgTestVid01');
      vi.spyOn(htmlAudioEngine, 'getTime').mockReturnValue(1925);
      vi.spyOn(progressService, 'updateProgress').mockResolvedValue();
      vi.spyOn(historyService, 'recordHistory').mockResolvedValue();

      usePlayerStore.setState({ activeEngine: 'stream' });
      usePlayerStore.getState().play(structuredClone(sampleAudio), sampleAudio.episodes![0], 1925);

      expect(readLastPlaybackSession()).not.toBeNull();

      // Simulate F5 / app reopen 2 minutes later
      window.dispatchEvent(new Event('pagehide'));
      vi.advanceTimersByTime(2 * 60 * 1000);

      const retained = readLastPlaybackSession();
      expect(retained?.positionSeconds).toBe(1925);
      expect(retained?.wasPlaying).toBe(true);
      expect(readLocalProgressSnapshot(77)?.positionSeconds).toBe(1925);

      // Simulate reopening >= 5 minutes after exit -> session expires cleanly, snapshot stays
      vi.advanceTimersByTime(SESSION_RETENTION_MS);
      expect(readLastPlaybackSession()).toBeNull();
      expect(readLocalProgressSnapshot(77)?.positionSeconds).toBe(1925);
    } finally {
      vi.useRealTimers();
    }
  });
});
