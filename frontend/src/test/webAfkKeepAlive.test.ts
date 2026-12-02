import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  startBackgroundAudio,
  stopBackgroundAudio,
  pingBackgroundAudioKeepalive,
  isBackgroundAudioRunning,
} from '@/lib/backgroundAudioKeeper';
import { HtmlAudioEngine } from '@/lib/audio/HtmlAudioEngine';
import { audioService } from '@/services/audioService';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import type { AudioItem } from '@/types';

function makeAudioItem(id = 900): AudioItem {
  return {
    id,
    youtubeVideoId: `web_afk_${id}`,
    youtubeUrl: `https://www.youtube.com/watch?v=web_afk_${id}`,
    title: 'Web AFK Survival Story',
    author: 'Author AFK',
    categoryId: 1,
    thumbnailUrl: 'https://example.com/afk.jpg',
    totalDurationSeconds: 7200,
    formattedDuration: '02:00:00',
    totalEpisodes: 2,
    status: 'ACTIVE',
    episodes: [
      {
        id: id * 10 + 1,
        episodeNumber: 1,
        title: 'Tập 1',
        startSeconds: 0,
        endSeconds: 3600,
        duration: 3600,
      },
      {
        id: id * 10 + 2,
        episodeNumber: 2,
        title: 'Tập 2',
        startSeconds: 3600,
        endSeconds: 7200,
        duration: 3600,
      },
    ],
  };
}

describe('Web / PWA Long-AFK Keep-Alive & Recovery', () => {
  const origAC = window.AudioContext;
  const origLocksDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'locks');
  const origSwDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker');

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    stopBackgroundAudio();
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
    stopBackgroundAudio();
    usePlayerStore.getState().setAudioElement(null);
    usePlayerStore.getState().reset();
    window.AudioContext = origAC;
    if (origLocksDescriptor) {
      Object.defineProperty(Navigator.prototype, 'locks', origLocksDescriptor);
    } else {
      delete (navigator as unknown as { locks?: unknown }).locks;
    }
    if (origSwDescriptor) {
      Object.defineProperty(Navigator.prototype, 'serviceWorker', origSwDescriptor);
    } else {
      delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  it('acquires Web Lock, keeps silent AudioContext active in stream mode, pings SW, and cleans up on stop', async () => {
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    const startSpy = vi.fn();
    class MockAudioContext {
      state: AudioContextState = 'running';
      sampleRate = 48000;
      currentTime = 0;
      destination = {};
      createBuffer = vi.fn().mockReturnValue({});
      createBufferSource = vi.fn().mockReturnValue({
        buffer: null,
        loop: false,
        connect: vi.fn(),
        start: startSpy,
        stop: vi.fn(),
        disconnect: vi.fn(),
      });
      createGain = vi.fn().mockReturnValue({
        gain: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      close = closeSpy;
      suspend = vi.fn().mockResolvedValue(undefined);
      resume = resumeSpy;
    }
    window.AudioContext = MockAudioContext as unknown as typeof AudioContext;

    let lockResolved = false;
    const lockRequestSpy = vi.fn().mockImplementation((_name, _opts, cb) => {
      const p = cb().then(() => {
        lockResolved = true;
      });
      return p;
    });
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: lockRequestSpy },
    });

    const swPostMessageSpy = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: { postMessage: swPostMessageSpy },
        addEventListener: vi.fn(),
      },
    });

    startBackgroundAudio({ engine: 'stream' });
    expect(isBackgroundAudioRunning()).toBe(true);
    expect(lockRequestSpy).toHaveBeenCalledWith(
      'wavelink_playback_keepalive',
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function)
    );
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(swPostMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'AUDIO_KEEPALIVE' })
    );
    expect(lockResolved).toBe(false);

    pingBackgroundAudioKeepalive(true);
    expect(swPostMessageSpy).toHaveBeenCalledTimes(2);

    stopBackgroundAudio();
    await Promise.resolve();
    expect(isBackgroundAudioRunning()).toBe(false);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(lockResolved).toBe(true);
  });

  it('recovers from expired-token MEDIA_ERR_SRC_NOT_SUPPORTED (code 4) during active long-AFK stream playback and refreshes token when paused > 4h', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));

    const audioEl = document.createElement('audio');
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();

    let mockError: { code: number } | null = null;
    Object.defineProperty(audioEl, 'error', {
      configurable: true,
      get: () => mockError,
    });

    const tokenSpy = vi
      .spyOn(audioService, 'getStreamToken')
      .mockResolvedValueOnce({
        streamToken: 'initial_tok',
        videoId: 'vid_long_afk',
        streamPath: '/stream/vid_long_afk?st=initial_tok',
        streamUrl: 'https://stream.example.com/stream/vid_long_afk?st=initial_tok',
        expiresAt: '2026-12-02T06:00:00Z',
      })
      .mockResolvedValueOnce({
        streamToken: 'refreshed_mid_afk',
        videoId: 'vid_long_afk',
        streamPath: '/stream/vid_long_afk?st=refreshed_mid_afk',
        streamUrl: 'https://stream.example.com/stream/vid_long_afk?st=refreshed_mid_afk',
        expiresAt: '2026-12-02T12:00:00Z',
      })
      .mockResolvedValueOnce({
        streamToken: 'refreshed_after_pause',
        videoId: 'vid_long_afk',
        streamPath: '/stream/vid_long_afk?st=refreshed_after_pause',
        streamUrl: 'https://stream.example.com/stream/vid_long_afk?st=refreshed_after_pause',
        expiresAt: '2026-12-02T18:00:00Z',
      });

    const engine = new HtmlAudioEngine((audioId, episodeId, episodeNumber) =>
      audioService.getStreamToken(audioId, episodeId, episodeNumber)
    );
    const errors: unknown[] = [];
    engine.on('error', (e) => errors.push(e));
    engine.attachElement(audioEl);

    await engine.load({
      audioId: 91,
      videoId: 'vid_long_afk',
      episodeId: 1,
      startSeconds: 500,
      autoplay: true,
      playbackRate: 1.0,
    });
    audioEl.dispatchEvent(new Event('loadedmetadata'));
    audioEl.currentTime = 900;

    // Simulate 5 hours AFK listening, then backend range returns 403 -> browser emits error code 4
    vi.advanceTimersByTime(5 * 60 * 60 * 1000);
    mockError = { code: 4 };
    audioEl.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(1000);

    expect(errors).toHaveLength(0);
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(audioEl.src).toContain('refreshed_mid_afk');

    mockError = null;
    audioEl.dispatchEvent(new Event('loadedmetadata'));
    engine.pause();

    // Pause for another 5 hours, then press play -> proactively refreshes aged token
    vi.advanceTimersByTime(5 * 60 * 60 * 1000);
    await engine.play();

    expect(tokenSpy).toHaveBeenCalledTimes(3);
    expect(audioEl.src).toContain('refreshed_after_pause');

    engine.destroy();
  });

  it('auto-recovers stream playback when browser regains network (online event) after AFK drop', () => {
    const audioEl = document.createElement('audio');
    audioEl.load = vi.fn();
    audioEl.play = vi.fn().mockResolvedValue(undefined);
    audioEl.pause = vi.fn();

    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_online_recover',
      videoId: 'web_afk_900',
      streamPath: '/stream/web_afk_900?st=tok_online_recover',
      streamUrl: 'https://stream.example.com/stream/web_afk_900?st=tok_online_recover',
      expiresAt: '2026-12-03T00:00:00Z',
    });

    const audio = makeAudioItem(900);
    usePlayerStore.getState().setAudioElement(audioEl);
    usePlayerStore.setState({
      currentAudio: audio,
      currentEpisode: audio.episodes![0],
      currentTime: 240,
      duration: 3600,
      activeEngine: 'stream',
      isPlaying: false,
      isExplicitlyPaused: false,
      playbackStatus: 'error',
      playbackError: 'Kết nối phát nền bị gián đoạn.',
    });

    const retrySpy = vi.spyOn(htmlAudioEngine, 'load').mockResolvedValue();
    window.dispatchEvent(new Event('online'));

    const state = usePlayerStore.getState();
    expect(state.isPlaying).toBe(true);
    expect(state.playbackError).toBeNull();
    expect(retrySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        audioId: 900,
        startSeconds: 240,
        autoplay: true,
        forceReload: true,
      })
    );
  });
});
