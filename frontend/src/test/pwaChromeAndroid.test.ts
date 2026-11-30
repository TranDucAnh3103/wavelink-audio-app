import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  isStandalonePwa,
  isMobileDevice,
  shouldLockMobileZoom,
  initMobileBridge,
} from '@/lib/mobileBridge';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import { audioService } from '@/services/audioService';
import {
  saveLastPlaybackSession,
  readLastPlaybackSession,
  saveCachedStreamUrl,
  readCachedStreamUrl,
  saveLocalProgressSnapshot,
  readLocalProgressSnapshot,
  SESSION_RETENTION_MS,
} from '@/lib/progressSnapshot';
import { AudioItem } from '@/types';

const makeAudio = (id: number, title = `Truyện PWA ${id}`): AudioItem => ({
  id,
  youtubeVideoId: `pwa_vid_${id}`,
  youtubeUrl: `https://youtube.com/watch?v=pwa_vid_${id}`,
  title,
  author: 'Tác Giả PWA',
  categoryId: 1,
  categoryName: 'Tiên Hiệp',
  tags: [],
  thumbnailUrl: `https://img.youtube.com/vi/pwa_vid_${id}/hqdefault.jpg`,
  totalDurationSeconds: 7200,
  formattedDuration: '2h 00m',
  totalEpisodes: 1,
  viewCount: 100,
  isFavorite: false,
  episodes: [
    {
      id: id * 10 + 1,
      episodeNumber: 1,
      title: 'Tập 1',
      startSeconds: 0,
      endSeconds: 7200,
      duration: 7200,
    },
  ],
});

describe('Android Chrome PWA Optimizations', () => {
  const origUaDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent');
  const origMatchMedia = window.matchMedia;
  const origFetch = globalThis.fetch;

  const setUserAgent = (ua: string) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', {
      configurable: true,
      get: () => ua,
    });
  };

  const mockStandaloneMatchMedia = (standalone: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: standalone && query.includes('display-mode: standalone'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    usePlayerStore.getState().reset();
    document.documentElement.classList.remove(
      'wavelink-mobile-webview',
      'wavelink-no-zoom',
      'wavelink-pwa-standalone'
    );
    const vp = document.querySelector('meta[name="viewport"]');
    if (vp) vp.remove();
  });

  afterEach(() => {
    vi.useRealTimers();
    usePlayerStore.getState().setAudioElement(null);
    usePlayerStore.getState().reset();
    if (origUaDescriptor) {
      Object.defineProperty(Navigator.prototype, 'userAgent', origUaDescriptor);
    }
    window.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
    document.documentElement.classList.remove(
      'wavelink-mobile-webview',
      'wavelink-no-zoom',
      'wavelink-pwa-standalone'
    );
  });

  it('locks pinch-to-zoom and sets viewport lock for Android Chrome PWA standalone & mobile Chrome', () => {
    setUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'
    );
    mockStandaloneMatchMedia(true);

    expect(isStandalonePwa()).toBe(true);
    expect(isMobileDevice()).toBe(true);
    expect(shouldLockMobileZoom()).toBe(true);

    const cleanup = initMobileBridge();

    expect(document.documentElement.classList.contains('wavelink-mobile-webview')).toBe(true);
    expect(document.documentElement.classList.contains('wavelink-no-zoom')).toBe(true);
    expect(document.documentElement.classList.contains('wavelink-pwa-standalone')).toBe(true);

    const vp = document.querySelector('meta[name="viewport"]');
    expect(vp?.getAttribute('content')).toContain('maximum-scale=1.0');
    expect(vp?.getAttribute('content')).toContain('user-scalable=no');

    // Verify 2-finger pinch touchstart is prevented
    const multiTouchEvent = new Event('touchstart', { bubbles: true, cancelable: true }) as unknown as TouchEvent;
    Object.defineProperty(multiTouchEvent, 'touches', { value: [{}, {}] });
    document.dispatchEvent(multiTouchEvent);
    expect(multiTouchEvent.defaultPrevented).toBe(true);

    cleanup();
  });

  it('does NOT lock zoom on Desktop Chrome browser', () => {
    setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
    );
    mockStandaloneMatchMedia(false);

    expect(isStandalonePwa()).toBe(false);
    expect(isMobileDevice()).toBe(false);
    expect(shouldLockMobileZoom()).toBe(false);

    const cleanup = initMobileBridge();
    expect(document.documentElement.classList.contains('wavelink-no-zoom')).toBe(false);
    expect(document.documentElement.classList.contains('wavelink-pwa-standalone')).toBe(false);
    cleanup();
  });

  it('prefers direct HTML5 <audio> stream and primes gesture in Android Chrome PWA standalone mode', async () => {
    setUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'
    );
    mockStandaloneMatchMedia(true);

    const audioEl = document.createElement('audio');
    const loadSpy = vi.fn();
    audioEl.load = loadSpy;
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();

    const fakeYtPlayer = {
      loadVideoById: vi.fn(),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      seekTo: vi.fn(),
      getCurrentTime: vi.fn().mockReturnValue(0),
      getPlaybackRate: vi.fn().mockReturnValue(1),
      getPlayerState: vi.fn().mockReturnValue(-1),
      getVideoData: vi.fn().mockReturnValue({ video_id: '' }),
    };

    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_pwa_1',
      videoId: 'pwa_vid_101',
      streamPath: '/stream/pwa_vid_101?st=tok_pwa_1',
      streamUrl: 'https://stream.example.com/stream/pwa_vid_101?st=tok_pwa_1',
      expiresAt: '2026-12-01T00:00:00Z',
    });

    usePlayerStore.getState().setAudioElement(audioEl);
    usePlayerStore.getState().setYtInstance(fakeYtPlayer);

    const primeSpy = vi.spyOn(htmlAudioEngine, 'primeUserGesture');
    const track = makeAudio(101);
    usePlayerStore.getState().play(track, track.episodes![0], 45);

    const state = usePlayerStore.getState();
    expect(state.activeEngine).toBe('stream');
    expect(state.isSwappingToStream).toBe(false);
    expect(primeSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalled();
    expect(fakeYtPlayer.loadVideoById).not.toHaveBeenCalled();

    // Wait async token resolution so pending promises settle cleanly
    await Promise.resolve();
    await Promise.resolve();
  });

  it('enqueues offline progress when keepalive PUT /progress fails and retains session for < 5 minutes before expiring', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
    localStorage.setItem('auth_token', 'test_jwt_token');
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network suspended')) as unknown as typeof fetch;

    const track = makeAudio(202);
    usePlayerStore.setState({
      currentAudio: track,
      currentEpisode: track.episodes![0],
      currentTime: 320,
      duration: 7200,
      isPlaying: true,
      isExplicitlyPaused: false,
    });
    saveLastPlaybackSession(track, track.episodes![0], 320, 7200, { wasPlaying: true });

    window.dispatchEvent(new Event('pagehide'));

    await vi.waitFor(() => {
      const q = JSON.parse(localStorage.getItem('offline_progress_queue') || '[]');
      expect(q).toHaveLength(1);
      expect(q[0]).toMatchObject({ audioId: 202, positionSeconds: 320 });
    });

    // Still retained across backgrounded reopening within SESSION_RETENTION_MS
    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(readLastPlaybackSession()?.audio.id).toBe(202);
    expect(readLastPlaybackSession()?.wasPlaying).toBe(true);

    // At >= SESSION_RETENTION_MS -> session expires automatically
    vi.advanceTimersByTime(SESSION_RETENTION_MS);
    expect(readLastPlaybackSession()).toBeNull();
  });

  it('hydrates active playback session without unexpected autoplay and loads Direct Stream <audio> from cache', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
    setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
    );
    mockStandaloneMatchMedia(false);

    const track = makeAudio(303, 'Truyện Giữ Phiên 5 Phút');
    saveLocalProgressSnapshot({
      audioId: 303,
      episodeId: 3031,
      episodeNumber: 1,
      positionSeconds: 940,
      duration: 7200,
      progressPercent: 13,
      updatedAt: Date.now(),
    });
    saveLastPlaybackSession(track, track.episodes![0], 940, 7200, {
      wasPlaying: true,
      playbackRate: 1.5,
    });
    saveCachedStreamUrl(
      'pwa_vid_303',
      'https://stream.example.com/stream/pwa_vid_303?st=cached_tok',
      Date.now() + 60 * 60 * 1000
    );

    // Reopen app 3 minutes later (< 5 minutes)
    vi.advanceTimersByTime(3 * 60 * 1000);

    const audioEl = document.createElement('audio');
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();
    const fakeYtPlayer = {
      loadVideoById: vi.fn(),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      seekTo: vi.fn(),
      getCurrentTime: vi.fn().mockReturnValue(0),
      getPlaybackRate: vi.fn().mockReturnValue(1),
      getPlayerState: vi.fn().mockReturnValue(-1),
      getVideoData: vi.fn().mockReturnValue({ video_id: '' }),
    };

    const tokenSpy = vi.spyOn(audioService, 'getStreamToken');

    usePlayerStore.getState().setYtInstance(fakeYtPlayer);
    usePlayerStore.getState().hydrateLastPlaybackSession();
    usePlayerStore.getState().setAudioElement(audioEl);

    await Promise.resolve();

    const state = usePlayerStore.getState();
    expect(state.currentAudio?.id).toBe(303);
    expect(state.currentTime).toBe(940);
    expect(state.playbackRate).toBe(1.5);
    expect(state.activeEngine).toBe('stream');
    // Context restored in paused state (never auto-plays without explicit user tap)
    expect(state.isPlaying).toBe(false);
    expect(state.isExplicitlyPaused).toBe(true);
    expect(state.playbackStatus).toBe('paused');
    expect(state.isSwappingToStream).toBe(false);
    expect(tokenSpy).not.toHaveBeenCalled();
    expect(fakeYtPlayer.loadVideoById).not.toHaveBeenCalled();
    expect(audioEl.preload).toBe('metadata');
    expect(audioEl.src).toBe('https://stream.example.com/stream/pwa_vid_303?st=cached_tok');
    expect(audioEl.load).toHaveBeenCalledTimes(1);
  });

  it('clears stale session after 5 minutes on hydrate while keeping local progress snapshot and refreshes stale cached stream URL on media error', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));

    const track = makeAudio(404, 'Truyện Quá 5 Phút');
    saveLocalProgressSnapshot({
      audioId: 404,
      episodeId: 4041,
      episodeNumber: 1,
      positionSeconds: 1200,
      duration: 7200,
      progressPercent: 17,
      updatedAt: Date.now(),
    });
    saveLastPlaybackSession(track, track.episodes![0], 1200, 7200, { wasPlaying: true });

    vi.advanceTimersByTime(SESSION_RETENTION_MS + 1000);
    usePlayerStore.getState().hydrateLastPlaybackSession();

    expect(usePlayerStore.getState().currentAudio).toBeNull();
    expect(readLocalProgressSnapshot(404)?.positionSeconds).toBe(1200);

    // Cached stream URL error -> invalidates stale cache and refreshes via getStreamToken without falling back to YouTube
    saveCachedStreamUrl(
      'pwa_vid_404',
      'https://stream.example.com/stream/pwa_vid_404?st=expired_tok',
      Date.now() + 60 * 60 * 1000
    );
    const tokenSpy = vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'fresh_tok_404',
      videoId: 'pwa_vid_404',
      streamPath: '/stream/pwa_vid_404?st=fresh_tok_404',
      streamUrl: 'https://stream.example.com/stream/pwa_vid_404?st=fresh_tok_404',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });

    const audioEl = document.createElement('audio');
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();
    usePlayerStore.getState().setAudioElement(audioEl);

    await htmlAudioEngine.load({
      audioId: 404,
      videoId: 'pwa_vid_404',
      episodeId: 4041,
      startSeconds: 1200,
      autoplay: true,
      playbackRate: 1.0,
    });

    expect(tokenSpy).not.toHaveBeenCalled();
    expect(audioEl.src).toContain('expired_tok');

    // Simulate cached stream URL returning error -> refreshes token seamlessly
    audioEl.dispatchEvent(new Event('error'));
    await Promise.resolve();
    await Promise.resolve();

    expect(tokenSpy).toHaveBeenCalledTimes(1);
    expect(audioEl.src).toContain('fresh_tok_404');
    expect(readCachedStreamUrl('pwa_vid_404')?.streamUrl).toContain('fresh_tok_404');
  });

  it('ships valid Chrome WebAPK manifest with focus-existing launch_handler and separate icon purposes', () => {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../public/manifest.json'), 'utf-8');
    const manifest = JSON.parse(raw);

    expect(manifest.id).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.launch_handler?.client_mode).toContain('focus-existing');
    expect(Array.isArray(manifest.icons)).toBe(true);
    for (const icon of manifest.icons) {
      expect(['any', 'maskable']).toContain(icon.purpose);
    }
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const iconPath = path.resolve(__dirname, `../../public/${icon.src.replace(/^\//, '')}`);
      expect(fs.existsSync(iconPath)).toBe(true);
    }
    expect(fs.existsSync(path.resolve(__dirname, '../../public/favicon.svg'))).toBe(true);
    expect(fs.existsSync(path.resolve(__dirname, '../../public/apple-touch-icon.png'))).toBe(true);
  });

  it('embeds inline SVG vector launch splash screen and favicon.svg in index.html', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf-8');
    expect(html).toContain('id="wl-vector-splash"');
    expect(html).toContain('<svg class="wl-splash-logo"');
    expect(html).toContain('prefers-reduced-motion:no-preference');
    expect(html).toContain('href="/favicon.svg"');
    expect(html).toContain('href="/apple-touch-icon.png"');
  });
});
