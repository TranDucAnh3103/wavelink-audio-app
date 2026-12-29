import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { htmlAudioEngine, usePlayerStore, youtubeAudioEngine } from '@/stores/playerStore';
import { useAuthStore } from '@/stores/authStore';
import { audioService } from '@/services/audioService';
import { startBackgroundSleepTimer, stopBackgroundSleepTimer } from '@/lib/sleepTimerWorker';
import type { AudioItem } from '@/types';

function createMockAudioElement(initialDuration = 3600) {
  const el = document.createElement('audio');
  let backingTime = 0;
  let backingPaused = true;

  el.load = vi.fn();
  el.play = vi.fn().mockImplementation(async () => {
    backingPaused = false;
  });
  el.pause = vi.fn().mockImplementation(() => {
    backingPaused = true;
  });

  Object.defineProperty(el, 'currentTime', {
    configurable: true,
    get: () => backingTime,
    set: (val: number) => {
      backingTime = val;
    },
  });
  Object.defineProperty(el, 'duration', {
    configurable: true,
    get: () => initialDuration,
  });
  Object.defineProperty(el, 'readyState', {
    configurable: true,
    get: () => 4,
  });
  Object.defineProperty(el, 'paused', {
    configurable: true,
    get: () => backingPaused,
  });

  return {
    el,
    setBackingTime: (t: number) => {
      backingTime = t;
    },
    setBackingPaused: (p: boolean) => {
      backingPaused = p;
    },
  };
}

function createMockYouTubePlayer(initialTime = 0) {
  let backingVolume = 100;
  let backingTime = initialTime;
  const setVolumeSpy = vi.fn((pct: number) => {
    backingVolume = pct;
  });
  const pauseVideoSpy = vi.fn();

  return {
    setVolumeSpy,
    pauseVideoSpy,
    setCurrentTime: (t: number) => {
      backingTime = t;
    },
    player: {
      loadVideoById: vi.fn(),
      playVideo: vi.fn(),
      pauseVideo: pauseVideoSpy,
      seekTo: vi.fn((t: number) => {
        backingTime = t;
      }),
      setVolume: setVolumeSpy,
      getVolume: vi.fn(() => backingVolume),
      isMuted: vi.fn(() => backingVolume === 0),
      unMute: vi.fn(),
      setPlaybackRate: vi.fn(),
      getPlaybackRate: vi.fn(() => 1),
      getCurrentTime: vi.fn(() => backingTime),
      getPlayerState: vi.fn(() => 1),
      getVideoData: vi.fn(() => ({ video_id: 'vid_fade_test' })),
    },
  };
}

function makeTestAudio(): AudioItem {
  return {
    id: 950,
    youtubeVideoId: 'vid_fade_test',
    youtubeUrl: 'https://www.youtube.com/watch?v=vid_fade_test',
    title: 'Truyện Đêm Khuya',
    author: 'Tác giả Test',
    categoryId: 1,
    thumbnailUrl: 'https://example.com/950.jpg',
    totalDurationSeconds: 3600,
    formattedDuration: '01:00:00',
    totalEpisodes: 1,
    status: 'ACTIVE',
    episodes: [
      {
        id: 9501,
        episodeNumber: 1,
        title: 'Tập 1',
        startSeconds: 0,
        endSeconds: 3600,
        duration: 3600,
      },
    ],
  };
}

describe('Sleep Timer 5-Second Gentle Volume Fade-Out', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T22:00:00Z'));
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({
      user: { id: 1, username: 'sleeper', role: 'USER', membership: 'FREE', isGuest: false },
      token: 'tok',
      isLoading: false,
      isInitialized: true,
      isLive: true,
    });
    usePlayerStore.getState().reset();
    usePlayerStore.getState().setVolume(1.0);
  });

  afterEach(() => {
    stopBackgroundSleepTimer();
    usePlayerStore.getState().setYtInstance(null, 'yt-test');
    usePlayerStore.getState().reset();
    vi.useRealTimers();
  });

  it('fades stream volume smoothly from saved level to 0 over the final 5 seconds and restores saved volume after pause', async () => {
    const { el, setBackingPaused } = createMockAudioElement(3600);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_fade_stream',
      videoId: 'vid_fade_test',
      streamPath: '/stream/vid_fade_test?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_fade_test?st=tok',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    const audio = makeTestAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().setVolume(0.8);
    usePlayerStore.getState().play(audio, audio.episodes![0], 10);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingPaused(false);

    usePlayerStore.getState().setSleepTimer(1); // 60 seconds

    // Still at full user volume before the final 5-second window (at 54s elapsed = 6s left)
    await vi.advanceTimersByTimeAsync(54_000);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.8, 3);

    // Enter last 5 seconds: 2s into fade (3s left) -> noticeably softer
    await vi.advanceTimersByTimeAsync(3_000); // now at 57s elapsed (3s left)
    const volAt3sLeft = htmlAudioEngine.getVolume();
    expect(volAt3sLeft).toBeGreaterThan(0.1);
    expect(volAt3sLeft).toBeLessThan(0.6);

    // 4s into fade (1s left) -> whisper quiet
    await vi.advanceTimersByTimeAsync(2_000); // now at 59s elapsed (1s left)
    const volAt1sLeft = htmlAudioEngine.getVolume();
    expect(volAt1sLeft).toBeGreaterThan(0);
    expect(volAt1sLeft).toBeLessThan(volAt3sLeft);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Saved store/localStorage volume preference must never be overwritten by fade
    expect(usePlayerStore.getState().volume).toBeCloseTo(0.8, 3);
    expect(localStorage.getItem('wavelink_app_volume')).toBe('0.8');

    // Final 1s completes -> paused cleanly & engine volume restored for next playback
    await vi.advanceTimersByTimeAsync(1_000); // now at 60s elapsed
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().sleepTimerMode).toBeNull();
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.8, 3);
    expect(usePlayerStore.getState().volume).toBeCloseTo(0.8, 3);
  });

  it('fades YouTube engine volume over 5 seconds and delays post-pause restore to avoid audio bursts', async () => {
    const ytMock = createMockYouTubePlayer(20);
    const audio = makeTestAudio();

    usePlayerStore.getState().setAudioElement(null);
    usePlayerStore.getState().setYtInstance(ytMock.player, 'yt-test');
    usePlayerStore.getState().setEngineMode('youtube');
    usePlayerStore.getState().setVolume(0.6);
    usePlayerStore.getState().play(audio, audio.episodes![0], 20);
    usePlayerStore.getState().setSleepTimer(1);

    ytMock.setVolumeSpy.mockClear();

    // Advance to 55s (fade just starts -> ~60) and step through 5s fade
    await vi.advanceTimersByTimeAsync(55_000);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(youtubeAudioEngine.getVolume()).toBeLessThan(0.5);
    expect(youtubeAudioEngine.getVolume()).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(2_500); // hits 60s
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(ytMock.pauseVideoSpy).toHaveBeenCalled();

    // Advance past 300ms post-pause restore delay -> YouTube engine returns to 0.6 (60%)
    await vi.advanceTimersByTimeAsync(350);
    expect(youtubeAudioEngine.getVolume()).toBeCloseTo(0.6, 2);
  });

  it('never spikes volume up to 1.0 when muted or at zero volume', async () => {
    const { el, setBackingPaused } = createMockAudioElement(3600);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_fade_muted',
      videoId: 'vid_fade_test',
      streamPath: '/stream/vid_fade_test?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_fade_test?st=tok',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    const audio = makeTestAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().setVolume(0.7);
    usePlayerStore.getState().toggleMute();
    expect(usePlayerStore.getState().isMuted).toBe(true);

    usePlayerStore.getState().play(audio, audio.episodes![0], 0);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingPaused(false);

    const setVolSpy = vi.spyOn(htmlAudioEngine, 'setVolume');
    usePlayerStore.getState().setSleepTimer(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    const nonZeroCalls = setVolSpy.mock.calls.filter(([v]) => v > 0.001);
    expect(nonZeroCalls).toHaveLength(0);
    expect(htmlAudioEngine.getVolume()).toBe(0);
  });

  it('restores volume immediately when cancelling sleep timer during the 5-second fade', async () => {
    const { el, setBackingPaused } = createMockAudioElement(3600);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_fade_cancel',
      videoId: 'vid_fade_test',
      streamPath: '/stream/vid_fade_test?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_fade_test?st=tok',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    const audio = makeTestAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().setVolume(0.75);
    usePlayerStore.getState().play(audio, audio.episodes![0], 0);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingPaused(false);

    usePlayerStore.getState().setSleepTimer(1);
    await vi.advanceTimersByTimeAsync(57_000); // 3s left in fade
    expect(htmlAudioEngine.getVolume()).toBeLessThan(0.5);

    // User cancels timer while fading -> volume restores immediately and keeps playing
    usePlayerStore.getState().setSleepTimer(null);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.75, 3);
  });

  it('fades volume over last 5 wall-clock seconds in end_of_episode mode (respecting playbackRate) and restores if seeking back', async () => {
    const { el, setBackingTime, setBackingPaused } = createMockAudioElement(3600);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_fade_eoe',
      videoId: 'vid_fade_test',
      streamPath: '/stream/vid_fade_test?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_fade_test?st=tok',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    const audio = makeTestAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().setVolume(0.8);
    usePlayerStore.getState().setPlaybackRate(2.0);
    usePlayerStore.getState().play(audio, audio.episodes![0], 3585);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingTime(3585);
    setBackingPaused(false);

    usePlayerStore.getState().setSleepTimerEndOfEpisode();

    // At 2x speed, trigger point is 3599.5 -> 5s wall-clock = 10s audio before trigger (3589.5)
    // At 3588s -> (3599.5 - 3588) / 2 = 5.75s wall remaining -> still full volume!
    setBackingTime(3588);
    el.dispatchEvent(new Event('timeupdate'));
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.8, 3);

    // At 3594.5s -> (3599.5 - 3594.5) / 2 = 2.5s wall remaining -> mid fade (~50% window)
    setBackingTime(3594.5);
    el.dispatchEvent(new Event('timeupdate'));
    expect(htmlAudioEngine.getVolume()).toBeLessThan(0.5);
    expect(htmlAudioEngine.getVolume()).toBeGreaterThan(0.05);

    // Seeking back to 3500s restores full volume immediately
    usePlayerStore.getState().seekTo(3500);
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.8, 3);

    // Reaching episode end stops cleanly and keeps saved volume restored
    await vi.advanceTimersByTimeAsync(1500); // finish seek debounce
    setBackingTime(3599.6);
    el.dispatchEvent(new Event('timeupdate'));
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().sleepTimerMode).toBeNull();
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.8, 3);
  });

  it('performs a 5-second fallback fade when checkSleepTimer wakes up past expiry while still playing', async () => {
    const { el, setBackingPaused } = createMockAudioElement(3600);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_fade_late',
      videoId: 'vid_fade_test',
      streamPath: '/stream/vid_fade_test?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_fade_test?st=tok',
      expiresAt: '2026-12-30T00:00:00Z',
    });

    const audio = makeTestAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().setVolume(0.9);
    usePlayerStore.getState().play(audio, audio.episodes![0], 0);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingPaused(false);

    usePlayerStore.getState().setSleepTimer(1);
    const expiredEnd = Date.now() + 65_000;
    // Simulate frozen background tab jumping directly past endTimestamp without running timers
    vi.setSystemTime(expiredEnd);

    const handled = usePlayerStore.getState().checkSleepTimer();
    expect(handled).toBe(true);
    // Does NOT snap off abruptly while still audible; begins 5-second fade first
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    await vi.advanceTimersByTimeAsync(2_500);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(htmlAudioEngine.getVolume()).toBeLessThan(0.5);
    expect(htmlAudioEngine.getVolume()).toBeGreaterThan(0.05);

    await vi.advanceTimersByTimeAsync(2_600);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(htmlAudioEngine.getVolume()).toBeCloseTo(0.9, 3);
  });

  it('sleepTimerWorker triggers onPreFade 5s before onExpire in fallback interval mode', () => {
    const origWorker = globalThis.Worker;
    // Force fallback interval path so timers fire deterministically under fake timers
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).Worker = undefined;

    try {
      const onPreFade = vi.fn();
      const onExpire = vi.fn();
      const endTs = Date.now() + 10_000;

      startBackgroundSleepTimer(endTs, onExpire, onPreFade, 5000);

      vi.advanceTimersByTime(4_750);
      expect(onPreFade).not.toHaveBeenCalled();
      expect(onExpire).not.toHaveBeenCalled();

      vi.advanceTimersByTime(500); // 5_250ms elapsed -> inside last 5s
      expect(onPreFade).toHaveBeenCalledTimes(1);
      expect(onExpire).not.toHaveBeenCalled();

      vi.advanceTimersByTime(5_000); // 10_250ms elapsed -> expired
      expect(onExpire).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.Worker = origWorker;
    }
  });
});
