import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  getStreamQuality,
  setStreamQuality,
  STREAM_QUALITY_STORAGE_KEY,
  markVideoStreamFailed,
  isVideoStreamFailed,
} from '@/lib/streamConfig';
import {
  saveCachedStreamUrl,
  readCachedStreamUrl,
} from '@/lib/progressSnapshot';
import { axiosClient } from '@/lib/axiosClient';
import { api } from '@/services/api';
import { audioService } from '@/services/audioService';
import { HtmlAudioEngine } from '@/lib/audio/HtmlAudioEngine';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import { useAuthStore } from '@/stores/authStore';
import { SettingsPage } from '@/views/SettingsPage';
import { PlayerPage } from '@/views/PlayerPage';
import type { AudioItem } from '@/types';

const mockAudio: AudioItem = {
  id: 810,
  youtubeVideoId: 'saver_vid_810',
  youtubeUrl: 'https://www.youtube.com/watch?v=saver_vid_810',
  title: 'Kiếm Lai 4G Saver',
  author: 'Phong Hỏa',
  categoryId: 1,
  thumbnailUrl: 'https://example.com/810.jpg',
  totalDurationSeconds: 7200,
  formattedDuration: '02:00:00',
  totalEpisodes: 2,
  status: 'ACTIVE',
  episodes: [
    {
      id: 8101,
      episodeNumber: 1,
      title: 'Tập 1',
      startSeconds: 0,
      endSeconds: 3600,
      duration: 3600,
    },
    {
      id: 8102,
      episodeNumber: 2,
      title: 'Tập 2',
      startSeconds: 3600,
      endSeconds: 7200,
      duration: 3600,
    },
  ],
};

describe('4G Data Saver Optimization Logic', () => {
  const origUaDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent');

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({
      user: { id: 1, username: 'saver_user', role: 'USER', membership: 'FREE', isGuest: false },
      token: 'tok',
      isLoading: false,
      isInitialized: true,
      isLive: true,
    });
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    usePlayerStore.getState().setAudioElement(null);
    usePlayerStore.getState().reset();
    if (origUaDescriptor) {
      Object.defineProperty(Navigator.prototype, 'userAgent', origUaDescriptor);
    }
  });

  it('defaults to saver quality, clears cached stream URLs when changing quality, and rejects mismatched cache variants', () => {
    expect(getStreamQuality()).toBe('saver');

    saveCachedStreamUrl('vid_q1', 'https://stream.example.com/stream/vid_q1?st=saver', Date.now() + 3600_000, 'saver');
    expect(readCachedStreamUrl('vid_q1')?.streamUrl).toContain('st=saver');

    // Switching to standard wipes all wavelink_stream_url_* cache entries
    setStreamQuality('standard');
    expect(getStreamQuality()).toBe('standard');
    expect(readCachedStreamUrl('vid_q1')).toBeNull();

    // Writing a stale saver entry while setting is standard returns null
    saveCachedStreamUrl('vid_q2', 'https://stream.example.com/stream/vid_q2?st=old', Date.now() + 3600_000, 'saver');
    localStorage.setItem(STREAM_QUALITY_STORAGE_KEY, 'standard');
    expect(readCachedStreamUrl('vid_q2')).toBeNull();
  });

  it('sends configured quality and iOS preferM4a hint inside audioService.getStreamToken', async () => {
    Object.defineProperty(Navigator.prototype, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1',
    });

    const postSpy = vi.spyOn(axiosClient, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          streamToken: 'st_ios',
          videoId: 'vid_ios',
          streamPath: '/stream/vid_ios?st=st_ios',
          streamUrl: '/stream/vid_ios?st=st_ios',
          expiresAt: '2026-12-03T00:00:00Z',
          quality: 'saver',
        },
      },
    } as never);

    await audioService.getStreamToken(810, 8101, 1);
    expect(postSpy).toHaveBeenCalledWith(
      '/audios/810/stream-token',
      expect.objectContaining({
        episodeId: 8101,
        episodeNumber: 1,
        quality: 'saver',
        preferM4a: true,
      })
    );
  });

  it('skips early seek on autoplay:false metadata load and preserves URL cache on initial cached error retry', async () => {
    const audioEl = document.createElement('audio');
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();

    let currentPos = 0;
    const setTimeSpy = vi.fn((v: number) => {
      currentPos = v;
    });
    Object.defineProperty(audioEl, 'currentTime', {
      configurable: true,
      get: () => currentPos,
      set: setTimeSpy,
    });

    saveCachedStreamUrl(
      'vid_lazy',
      'https://stream.example.com/stream/vid_lazy?st=cached_ok',
      Date.now() + 3600_000,
      'saver'
    );

    const engine = new HtmlAudioEngine((aId, epId, epNum) =>
      audioService.getStreamToken(aId, epId, epNum)
    );
    engine.attachElement(audioEl);

    await engine.load({
      audioId: 810,
      videoId: 'vid_lazy',
      episodeId: 8101,
      startSeconds: 1500,
      autoplay: false,
      playbackRate: 1.0,
    });
    audioEl.dispatchEvent(new Event('loadedmetadata'));

    expect(audioEl.preload).toBe('metadata');
    // Must NOT fire a premature Range seek before user presses Play
    expect(setTimeSpy).not.toHaveBeenCalled();

    // Simulate cache error after metadata -> refreshes token WITHOUT appending ?retry= cache buster
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'fresh_no_bust',
      videoId: 'vid_lazy',
      streamPath: '/stream/vid_lazy?st=fresh_no_bust',
      streamUrl: 'https://stream.example.com/stream/vid_lazy?st=fresh_no_bust',
      expiresAt: '2026-12-03T00:00:00Z',
      quality: 'saver',
    });

    audioEl.dispatchEvent(new Event('error'));
    await Promise.resolve();
    await Promise.resolve();

    expect(audioEl.src).toBe('https://stream.example.com/stream/vid_lazy?st=fresh_no_bust');
    expect(audioEl.src).not.toContain('retry=');

    engine.destroy();
  });

  it('allows switching 4G Data Saver / Standard quality in SettingsPage and recovers active fallback stream', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    markVideoStreamFailed(mockAudio.youtubeVideoId);
    const origRetry = usePlayerStore.getState().retryPlayback;
    const retrySpy = vi.fn();
    usePlayerStore.setState({
      currentAudio: mockAudio,
      currentEpisode: mockAudio.episodes![0],
      activeEngine: 'youtube',
      isPlaying: true,
      retryPlayback: retrySpy,
    });

    try {
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const saverBtn = screen.getByTestId('settings-stream-quality-saver');
      const standardBtn = screen.getByTestId('settings-stream-quality-standard');
      expect(saverBtn).toBeInTheDocument();
      expect(standardBtn).toBeInTheDocument();

      fireEvent.click(standardBtn);
      expect(getStreamQuality()).toBe('standard');
      expect(isVideoStreamFailed(mockAudio.youtubeVideoId)).toBe(false);
      expect(retrySpy).toHaveBeenCalledTimes(1);

      fireEvent.click(saverBtn);
      expect(getStreamQuality()).toBe('saver');
      expect(retrySpy).toHaveBeenCalledTimes(2);
    } finally {
      usePlayerStore.setState({ retryPlayback: origRetry });
    }
  });

  it('shows Data Saver engine status badge and "Chuyển lại Audio" recovery action on PlayerPage', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.spyOn(api.audio, 'getAudioById').mockResolvedValue(mockAudio);

    const origRetry = usePlayerStore.getState().retryPlayback;
    const retrySpy = vi.fn();
    usePlayerStore.setState({
      currentAudio: mockAudio,
      currentEpisode: mockAudio.episodes![0],
      activeEngine: 'stream',
      isPlaying: true,
      retryPlayback: retrySpy,
    });

    try {
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/player/810']}>
            <Routes>
              <Route path="/player/:id" element={<PlayerPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      const badge = await screen.findByTestId('player-engine-status-badge');
      expect(badge).toHaveTextContent('Direct Audio · Tiết kiệm 4G (~21 MB/h)');

      // Simulate YouTube fallback active -> shows warning badge + recover button
      usePlayerStore.setState({ activeEngine: 'youtube' });
      expect(await screen.findByTestId('player-engine-status-badge')).toHaveTextContent(
        'Dự phòng YouTube (tốn 4G hơn)'
      );
      const recoverBtn = screen.getByTestId('player-recover-stream-btn');
      fireEvent.click(recoverBtn);
      expect(retrySpy).toHaveBeenCalledTimes(1);
    } finally {
      usePlayerStore.setState({ retryPlayback: origRetry });
      void htmlAudioEngine;
    }
  });
});
