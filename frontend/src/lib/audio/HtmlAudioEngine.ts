import type { StreamTokenResponse } from '@/types';
import { buildStreamUrl, getStreamQuality, markVideoStreamFailed } from '@/lib/streamConfig';
import {
  clearCachedStreamUrl,
  readCachedStreamUrl,
  saveCachedStreamUrl,
} from '@/lib/progressSnapshot';
import {
  AudioEngine,
  AudioEngineError,
  AudioEngineEvents,
  AudioEngineLoadOptions,
} from './AudioEngine';

export type StreamTokenFetcher = (
  audioId: number | string,
  episodeId?: number,
  episodeNumber?: number
) => Promise<StreamTokenResponse>;

const MAX_STREAM_RETRIES = 3;
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const TOKEN_REFRESH_AGE_MS = 4 * 60 * 60 * 1000; // Refresh 6h stream token proactively after 4h
const PLAYBACK_WATCHDOG_MS = 30000; // 30s tolerance during playback on 4G/3G networks

function isPermanentHttpStatus(status?: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 410;
}

function applyPreservesPitch(el: HTMLAudioElement): void {
  const media = el as HTMLAudioElement & {
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  try {
    media.preservesPitch = true;
    media.mozPreservesPitch = true;
    media.webkitPreservesPitch = true;
  } catch {}
}

/**
 * Direct HTML5 <audio> engine backed by WaveLink's Range-capable stream proxy.
 * Preserves the exact same `src` across virtual chapters on the same videoId so iOS/Android
 * background playback is never interrupted at chapter boundaries.
 */
export class HtmlAudioEngine implements AudioEngine {
  readonly type = 'stream' as const;

  private el: HTMLAudioElement | null = null;
  private tokenFetcher: StreamTokenFetcher | null = null;

  constructor(tokenFetcher?: StreamTokenFetcher) {
    if (tokenFetcher) {
      this.tokenFetcher = tokenFetcher;
    }
  }

  setTokenFetcher(tokenFetcher: StreamTokenFetcher): void {
    this.tokenFetcher = tokenFetcher;
  }
  private listeners: { [K in keyof AudioEngineEvents]: Set<AudioEngineEvents[K]> } = {
    time: new Set(),
    state: new Set(),
    duration: new Set(),
    rate: new Set(),
    ended: new Set(),
    error: new Set(),
    readyForSwap: new Set(),
    retrying: new Set(),
  };

  private currentOpts: AudioEngineLoadOptions | null = null;
  private currentVideoId: string | null = null;
  private loadedVideoId: string | null = null;
  private loadingNewStream = false;
  private pendingStartSeconds = 0;
  private pendingAutoplay = false;
  private pendingRate = 1.0;
  private desiredVolume = 1.0;
  private metadataApplied = false;
  private silentPreload = false;
  private readyForSwapEmitted = false;
  private shouldBePlaying = false;
  private lastProgressTime = -1;
  private lastProgressAt = 0;
  private loadStartedAt = 0;
  private retryCount = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineCleanup: (() => void) | null = null;
  private tokenIssuedAt = 0;
  private loadSeq = 0;
  private stopped = false;
  private initialSeekTarget: number | null = null;
  private initialSeekApplied = true;
  private initialSeekAttempts = 0;
  private boundCleanup: (() => void) | null = null;
  private gesturePrimed = false;
  private usedCachedStreamUrl = false;
  private suppressAutoplayBlockedError = false;

  private emitReadyForSwapIfEligible(el: HTMLAudioElement): void {
    if (
      this.silentPreload &&
      !this.stopped &&
      this.metadataApplied &&
      !this.readyForSwapEmitted &&
      this.currentVideoId &&
      el.readyState >= 2
    ) {
      this.readyForSwapEmitted = true;
      this.emit('readyForSwap', this.currentVideoId);
    }
  }

  private scheduleSilentPreloadTokenRetry(seq: number, options: AudioEngineLoadOptions, errMsg?: string): boolean {
    if (this.retryCount >= MAX_STREAM_RETRIES) return false;
    const delayMs = RETRY_DELAYS_MS[this.retryCount] ?? 4000;
    const nextRetryCount = this.retryCount + 1;
    this.retryCount = nextRetryCount;
    this.clearRetryTimer();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (seq !== this.loadSeq || this.stopped) return;
      void this.loadInternal(
        { ...options, silentPreload: true, autoplay: false, forceReload: true },
        nextRetryCount
      );
    }, delayMs);
    void errMsg;
    return true;
  }

  private enforceInitialSeek(el: HTMLAudioElement): boolean {
    if (this.initialSeekApplied || this.initialSeekTarget === null) return true;

    const target =
      Number.isFinite(el.duration) && el.duration > 0
        ? Math.min(this.initialSeekTarget, Math.max(0, el.duration - 0.5))
        : this.initialSeekTarget;

    const cur = el.currentTime || 0;
    if (Math.abs(cur - target) <= 2) {
      this.initialSeekApplied = true;
      this.initialSeekTarget = null;
      return true;
    }

    if (this.initialSeekAttempts < 6) {
      this.initialSeekAttempts++;
      try {
        el.currentTime = target;
      } catch {}
      const updated = el.currentTime || 0;
      if (Math.abs(updated - target) <= 2) {
        this.initialSeekApplied = true;
        this.initialSeekTarget = null;
        return true;
      }
      return false;
    }

    this.initialSeekApplied = true;
    this.initialSeekTarget = null;
    return true;
  }

  getPendingStartSeconds(): number {
    return this.pendingStartSeconds || 0;
  }

  getLoadedVideoId(): string | null {
    if (this.loadingNewStream || !this.metadataApplied || this.stopped || this.el?.error) return null;
    return this.loadedVideoId;
  }

  isLoading(): boolean {
    return this.loadingNewStream && !this.stopped;
  }

  isLoadingVideo(videoId: string): boolean {
    return Boolean(!this.stopped && this.loadingNewStream && this.currentVideoId === videoId);
  }

  isPreloadedFor(videoId: string): boolean {
    return Boolean(
      !this.stopped &&
        this.currentVideoId === videoId &&
        this.metadataApplied &&
        this.el &&
        this.el.readyState >= 2
    );
  }

  updatePendingStartSeconds(seconds: number): void {
    const target = Math.max(0, seconds || 0);
    this.pendingStartSeconds = target;
    if (this.el && this.metadataApplied && !this.loadingNewStream && this.silentPreload) {
      try {
        this.el.currentTime = target;
      } catch {}
    }
  }

  convertToSilentPreload(): void {
    this.silentPreload = true;
    this.readyForSwapEmitted = false;
    this.pendingAutoplay = false;
    this.shouldBePlaying = false;
    this.clearWatchdogTimer();
    if (this.el) {
      this.el.muted = true;
      try {
        if (!this.el.paused) {
          this.el.pause();
        }
      } catch {}
    }
    if (
      this.metadataApplied &&
      !this.loadingNewStream &&
      this.el &&
      this.el.readyState >= 2 &&
      this.currentVideoId
    ) {
      this.readyForSwapEmitted = true;
      this.emit('readyForSwap', this.currentVideoId);
    }
  }

  isPaused(): boolean {
    return !this.el || this.el.paused;
  }

  /**
   * Unlocks HTMLAudioElement synchronously inside a user tap gesture so Android Chrome PWA
   * retains autoplay permission across the async stream-token network request.
   */
  primeUserGesture(): void {
    const el = this.el;
    if (!el) return;
    if (!el.paused && (el.currentSrc || el.src)) {
      this.gesturePrimed = true;
      return;
    }
    if (this.gesturePrimed && !el.src && !el.currentSrc) {
      return;
    }
    try {
      // Calling load() synchronously during a user click/tap preserves MediaElement
      // activation across the async token fetch on mobile Chrome / Safari PWAs.
      if (!el.currentSrc && !el.src) {
        el.load();
      }
      this.gesturePrimed = true;
    } catch {}
  }

  attachElement(el: HTMLAudioElement | null): void {
    if (this.el === el) return;
    if (this.boundCleanup) {
      this.boundCleanup();
      this.boundCleanup = null;
    }
    this.el = el;
    this.gesturePrimed = false;
    if (!el) return;
    try {
      el.volume = this.desiredVolume;
    } catch {}

    const onTimeUpdate = () => {
      if (this.loadingNewStream || !this.metadataApplied || this.stopped || el.seeking) return;
      if (this.silentPreload) return;
      if (!this.initialSeekApplied && this.initialSeekTarget !== null) {
        const applied = this.enforceInitialSeek(el);
        if (!applied && Math.abs((el.currentTime || 0) - this.initialSeekTarget) > 2) {
          return;
        }
      }
      const cur = el.currentTime || 0;
      // Guard against browser media decoder eviction resetting currentTime back to ~0 after pause/stall
      if (cur <= 2 && this.pendingStartSeconds > 5) {
        this.initialSeekTarget = this.pendingStartSeconds;
        this.initialSeekApplied = false;
        this.initialSeekAttempts = 0;
        this.enforceInitialSeek(el);
        return;
      }
      if (cur > 0) {
        this.pendingStartSeconds = cur;
      }
      this.lastProgressTime = cur;
      this.lastProgressAt = Date.now();
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      this.emit('time', cur, dur);
    };

    const onLoadedMetadata = () => {
      const shouldSeekOnLoad = this.pendingAutoplay || this.shouldBePlaying || this.silentPreload;
      if (!this.metadataApplied) {
        if (shouldSeekOnLoad) {
          if (this.initialSeekTarget !== null) {
            this.enforceInitialSeek(el);
          } else {
            try {
              el.currentTime = this.pendingStartSeconds;
            } catch {}
          }
        }
        applyPreservesPitch(el);
        try {
          el.playbackRate = this.pendingRate || 1.0;
        } catch {}
        this.metadataApplied = true;
        this.loadingNewStream = false;
        this.loadedVideoId = this.currentVideoId;
      } else if (shouldSeekOnLoad) {
        this.enforceInitialSeek(el);
      }
      this.clearWatchdogTimer();
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      if (dur > 0) {
        this.emit('duration', dur);
      }
      if (this.silentPreload) {
        this.emitReadyForSwapIfEligible(el);
        return;
      }
      if (this.pendingAutoplay && el.paused && !this.stopped) {
        this.pendingAutoplay = false;
        el.play().catch((err) => {
          this.handlePlayRejection(err);
        });
      }
    };

    const onLoadedData = () => {
      if (this.stopped) return;
      this.clearWatchdogTimer();
      this.emitReadyForSwapIfEligible(el);
    };

    const onCanPlay = () => {
      if (this.stopped) return;
      this.clearWatchdogTimer();
      this.enforceInitialSeek(el);
      if (this.silentPreload) {
        this.emitReadyForSwapIfEligible(el);
        return;
      }
      if (this.shouldBePlaying && el.paused) {
        this.pendingAutoplay = false;
        el.play().catch((err) => {
          this.handlePlayRejection(err);
        });
      }
    };

    const onDurationChange = () => {
      this.enforceInitialSeek(el);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      if (dur > 0) {
        this.emit('duration', dur);
      }
    };

    const onPlaying = () => {
      if (this.silentPreload) return;
      this.loadingNewStream = false;
      this.enforceInitialSeek(el);
      this.retryCount = 0;
      this.clearWatchdogTimer();
      this.lastProgressTime = el.currentTime || 0;
      this.lastProgressAt = Date.now();
      this.emit('state', 'playing');
    };

    const onPause = () => {
      // Ignore synthetic pause events fired while resetting src/switching tracks or stopped
      if (this.silentPreload || this.loadingNewStream || this.stopped) return;
      if (!el.ended) {
        this.emit('state', 'paused');
      }
    };

    const onWaiting = () => {
      if (this.silentPreload || this.stopped) return;
      this.emit('state', 'buffering');
      if (this.shouldBePlaying) {
        this.armWatchdogTimer(PLAYBACK_WATCHDOG_MS);
      }
    };

    const onStalled = () => {
      if (this.silentPreload || this.stopped) return;
      if (this.shouldBePlaying) {
        this.emit('state', 'buffering');
        this.armWatchdogTimer(PLAYBACK_WATCHDOG_MS);
      }
    };

    const onSeeking = () => {
      if (this.silentPreload || this.stopped) return;
      if (this.shouldBePlaying && el.readyState < 3) {
        this.emit('state', 'buffering');
      }
    };

    const onSeeked = () => {
      if (this.silentPreload || this.stopped) return;
      this.enforceInitialSeek(el);
      if (!el.paused && el.readyState >= 3) {
        this.clearWatchdogTimer();
        this.emit('state', 'playing');
      }
    };

    const onEnded = () => {
      if (this.silentPreload || this.loadingNewStream || !this.metadataApplied || this.stopped) return;
      this.clearWatchdogTimer();
      this.emit('state', 'ended');
      this.emit('ended');
    };

    const onRateChange = () => {
      if (this.silentPreload) return;
      this.emit('rate', el.playbackRate || 1.0);
    };

    const onError = () => {
      this.handleMediaError();
    };

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('loadeddata', onLoadedData);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('durationchange', onDurationChange);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('pause', onPause);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('stalled', onStalled);
    el.addEventListener('seeking', onSeeking);
    el.addEventListener('seeked', onSeeked);
    el.addEventListener('ended', onEnded);
    el.addEventListener('ratechange', onRateChange);
    el.addEventListener('error', onError);

    this.boundCleanup = () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('loadeddata', onLoadedData);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('durationchange', onDurationChange);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('stalled', onStalled);
      el.removeEventListener('seeking', onSeeking);
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('ratechange', onRateChange);
      el.removeEventListener('error', onError);
    };
  }

  isReady(): boolean {
    return Boolean(this.el);
  }

  async load(options: AudioEngineLoadOptions): Promise<void> {
    return this.loadInternal(options, 0);
  }

  private async loadInternal(options: AudioEngineLoadOptions, initialRetryCount: number): Promise<void> {
    this.clearRetryTimer();
    this.clearWatchdogTimer();
    this.stopped = false;

    const el = this.el;
    if (!el) {
      this.currentOpts = options;
      this.currentVideoId = options.videoId;
      this.pendingStartSeconds = Math.max(0, options.startSeconds || 0);
      this.pendingAutoplay = options.silentPreload ? false : options.autoplay;
      this.shouldBePlaying = options.silentPreload ? false : options.autoplay;
      this.pendingRate = options.playbackRate || 1.0;
      this.silentPreload = Boolean(options.silentPreload);
      return;
    }

    // In-flight load for the same videoId: update target position/mode without restarting token fetch
    if (
      this.currentVideoId === options.videoId &&
      this.loadingNewStream &&
      !options.forceReload
    ) {
      this.currentOpts = options;
      this.pendingStartSeconds = Math.max(0, options.startSeconds || 0);
      this.pendingRate = options.playbackRate || 1.0;
      this.silentPreload = Boolean(options.silentPreload);
      this.pendingAutoplay = this.silentPreload ? false : options.autoplay;
      this.shouldBePlaying = this.silentPreload ? false : options.autoplay;
      this.suppressAutoplayBlockedError = Boolean(options.suppressAutoplayBlockedToast);
      el.muted = this.silentPreload;
      if (!this.silentPreload && options.autoplay) {
        this.emit('state', 'loading');
        if (el.readyState < 1) {
          this.armWatchdogTimer(18000);
        }
      }
      return;
    }

    const sameStreamLoaded =
      !options.forceReload &&
      this.metadataApplied &&
      this.currentVideoId === options.videoId &&
      Boolean(el.currentSrc || el.src) &&
      !el.error &&
      (this.tokenIssuedAt === 0 || Date.now() - this.tokenIssuedAt < TOKEN_REFRESH_AGE_MS);

    this.currentOpts = options;
    this.pendingRate = options.playbackRate || 1.0;

    // Virtual chapter switch on the same stream: seek in-place without reloading src.
    if (sameStreamLoaded) {
      this.silentPreload = Boolean(options.silentPreload);
      el.muted = this.silentPreload;
      this.shouldBePlaying = this.silentPreload ? false : options.autoplay;
      applyPreservesPitch(el);
      try {
        el.playbackRate = this.pendingRate;
      } catch {}
      const target = Math.max(0, options.startSeconds || 0);
      const needsSeekFromCurrent = Math.abs((el.currentTime || 0) - target) > 2;
      this.pendingStartSeconds = target;
      this.initialSeekTarget = target > 1 || needsSeekFromCurrent ? target : null;
      this.initialSeekApplied = this.initialSeekTarget === null;
      this.initialSeekAttempts = 0;
      if (Math.abs((el.currentTime || 0) - target) > 1.0) {
        try {
          el.currentTime = target;
        } catch {}
        if (
          this.initialSeekTarget !== null &&
          Math.abs((el.currentTime || 0) - target) <= 2
        ) {
          this.initialSeekApplied = true;
          this.initialSeekTarget = null;
        }
        if (!this.silentPreload && this.shouldBePlaying && el.readyState < 3) {
          this.emit('state', 'buffering');
        }
      }
      if (this.silentPreload) {
        if (el.readyState >= 2 && !this.readyForSwapEmitted && this.currentVideoId) {
          this.readyForSwapEmitted = true;
          this.emit('readyForSwap', this.currentVideoId);
        }
        return;
      }
      if (options.autoplay && el.paused) {
        await this.play();
      } else if (!el.paused && el.readyState >= 3) {
        this.emit('state', 'playing');
      }
      return;
    }

    const seq = ++this.loadSeq;
    this.loadingNewStream = true;
    this.metadataApplied = false;
    this.loadedVideoId = null;
    this.currentVideoId = options.videoId;
    this.pendingStartSeconds = Math.max(0, options.startSeconds || 0);
    this.initialSeekTarget = this.pendingStartSeconds > 1 ? this.pendingStartSeconds : null;
    this.initialSeekApplied = this.initialSeekTarget === null;
    this.initialSeekAttempts = 0;
    this.silentPreload = Boolean(options.silentPreload);
    this.readyForSwapEmitted = false;
    this.pendingAutoplay = this.silentPreload ? false : options.autoplay;
    this.shouldBePlaying = this.silentPreload ? false : options.autoplay;
    this.suppressAutoplayBlockedError = Boolean(options.suppressAutoplayBlockedToast);
    this.usedCachedStreamUrl = false;
    this.loadStartedAt = Date.now();
    this.lastProgressAt = Date.now();
    this.lastProgressTime = -1;
    this.retryCount = initialRetryCount;
    try {
      el.pause();
    } catch {}
    el.muted = this.silentPreload;
    if (!this.silentPreload && options.autoplay) {
      this.emit('state', 'loading');
    }

    try {
      let streamUrl: string | null = null;
      const cachedEntry = !options.forceReload ? readCachedStreamUrl(options.videoId) : null;
      if (cachedEntry?.streamUrl) {
        streamUrl = cachedEntry.streamUrl;
        this.usedCachedStreamUrl = true;
        this.tokenIssuedAt = cachedEntry.savedAt;
      } else {
        if (!this.tokenFetcher) {
          throw new Error('Stream token fetcher is not configured');
        }
        const tokenRes = await this.tokenFetcher(
          options.audioId,
          options.episodeId,
          options.episodeNumber
        );
        if (seq !== this.loadSeq || this.stopped) return;

        this.tokenIssuedAt = Date.now();
        this.usedCachedStreamUrl = false;
        streamUrl = buildStreamUrl(tokenRes.streamUrl, options.videoId, tokenRes.streamToken);
        const parsedExpiresAt = tokenRes.expiresAt ? Date.parse(tokenRes.expiresAt) : NaN;
        saveCachedStreamUrl(
          options.videoId,
          streamUrl,
          Number.isFinite(parsedExpiresAt) ? parsedExpiresAt : undefined,
          tokenRes.quality || getStreamQuality()
        );
      }
      applyPreservesPitch(el);
      try {
        el.playbackRate = this.pendingRate;
      } catch {}
      el.preload = this.silentPreload || options.preloadAuto ? 'auto' : 'metadata';
      el.src = streamUrl;
      el.load();

      if (el.readyState >= 1) {
        if (this.pendingAutoplay || this.shouldBePlaying || this.silentPreload) {
          try {
            el.currentTime = this.pendingStartSeconds;
          } catch {}
        }
        this.metadataApplied = true;
        this.loadingNewStream = false;
        this.loadedVideoId = this.currentVideoId;
        if (this.silentPreload) {
          this.emitReadyForSwapIfEligible(el);
        } else if (this.pendingAutoplay && el.paused) {
          this.pendingAutoplay = false;
          await this.play();
        }
      } else if (!this.silentPreload && this.shouldBePlaying) {
        this.armWatchdogTimer(18000);
      }
    } catch (err: unknown) {
      if (seq !== this.loadSeq || this.stopped) return;
      const apiErr = err as { status?: number; message?: string };
      if (isPermanentHttpStatus(apiErr?.status)) {
        this.loadingNewStream = false;
        this.shouldBePlaying = false;
        this.pendingAutoplay = false;
        const isAuthOrVip = apiErr.status === 401 || apiErr.status === 403;
        this.emitError({
          message:
            apiErr.message ||
            (apiErr.status === 403
              ? 'Tập này yêu cầu tài khoản VIP để phát.'
              : 'Nguồn âm thanh không khả dụng hoặc hết quyền truy cập.'),
          fatal: true,
          shouldFallbackToYouTube: !isAuthOrVip,
          code: apiErr.status === 403 ? 'VIP_FORBIDDEN' : 'STREAM_PERMANENT_ERROR',
        });
        return;
      }

      if (this.silentPreload) {
        if (this.scheduleSilentPreloadTokenRetry(seq, options, apiErr?.message)) {
          return;
        }
        this.stop();
        this.emitError({
          message: apiErr?.message || 'Preload stream thất bại.',
          fatal: false,
          shouldFallbackToYouTube: false,
          code: 'PRELOAD_FAILED',
        });
        return;
      }

      // If offline on initial load, wait for connectivity rather than abandoning stream mode
      if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.handleOfflineWait(seq);
        return;
      }

      this.loadingNewStream = false;
      markVideoStreamFailed(options.videoId);
      this.emitError({
        message: apiErr?.message || 'Không thể lấy liên kết stream trực tiếp.',
        fatal: true,
        shouldFallbackToYouTube: true,
        code: 'TOKEN_FAILED',
      });
    }
  }

  async commitSwapFromYouTube(
    targetSeconds: number,
    playbackRate: number,
    beforeUnmutePlay?: () => void
  ): Promise<boolean> {
    const el = this.el;
    if (!el || this.stopped || !this.metadataApplied) return false;

    const validRate = playbackRate > 0 ? playbackRate : 1.0;
    const clampedTarget = Math.max(0, targetSeconds || 0);

    this.silentPreload = false;
    this.shouldBePlaying = true;
    this.pendingAutoplay = false;
    this.pendingRate = validRate;
    this.pendingStartSeconds = clampedTarget;

    el.muted = true;
    applyPreservesPitch(el);
    try {
      el.playbackRate = validRate;
    } catch {}

    if (Math.abs((el.currentTime || 0) - clampedTarget) > 0.8) {
      try {
        el.currentTime = clampedTarget;
      } catch {}
      if (el.seeking) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            el.removeEventListener('seeked', finish);
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 500);
          el.addEventListener('seeked', finish, { once: true });
        });
      }
    }

    if (this.stopped || !this.el) return false;

    try {
      beforeUnmutePlay?.();
    } catch {}

    el.muted = false;
    try {
      el.volume = this.desiredVolume;
    } catch {}

    try {
      await el.play();
      this.lastProgressAt = Date.now();
      this.lastProgressTime = el.currentTime || clampedTarget;
      return true;
    } catch (err) {
      const domErr = err as { name?: string };
      if (domErr?.name === 'AbortError') {
        return true;
      }
      // Roll back into muted/paused state so caller can safely keep YouTube playing
      el.muted = true;
      try {
        el.pause();
      } catch {}
      this.shouldBePlaying = false;
      this.silentPreload = true;
      return false;
    }
  }

  async play(expectedAbsSeconds?: number): Promise<void> {
    if (!this.el) return;
    this.stopped = false;
    this.silentPreload = false;
    this.shouldBePlaying = true;
    this.el.muted = false;
    applyPreservesPitch(this.el);
    try {
      this.el.playbackRate = this.pendingRate || 1.0;
    } catch {}

    if (
      typeof expectedAbsSeconds === 'number' &&
      Number.isFinite(expectedAbsSeconds) &&
      expectedAbsSeconds > 0
    ) {
      this.pendingStartSeconds = expectedAbsSeconds;
    }

    // Reload cleanly if element lost its source, encountered a MediaError, or its 6h token aged past 4h while paused
    const tokenAgedWhilePaused =
      this.el.paused &&
      this.tokenIssuedAt > 0 &&
      Date.now() - this.tokenIssuedAt >= TOKEN_REFRESH_AGE_MS;

    if ((this.el.error || tokenAgedWhilePaused || (!this.el.currentSrc && !this.el.src)) && this.currentOpts) {
      const targetSec =
        this.el.currentTime && Number.isFinite(this.el.currentTime) && this.el.currentTime > 2
          ? this.el.currentTime
          : this.pendingStartSeconds;
      await this.load({
        ...this.currentOpts,
        startSeconds: Math.max(0, targetSec),
        autoplay: true,
        silentPreload: false,
        forceReload: Boolean(this.el.error) || tokenAgedWhilePaused,
      });
      return;
    }

    // Re-seek back to saved timestamp if mobile browser cleared buffer to 0 while paused
    if (this.pendingStartSeconds > 3 && (this.el.currentTime || 0) <= 2) {
      this.initialSeekTarget = this.pendingStartSeconds;
      this.initialSeekApplied = false;
      this.initialSeekAttempts = 0;
      this.enforceInitialSeek(this.el);
    }

    try {
      await this.el.play();
      this.lastProgressAt = Date.now();
    } catch (err) {
      this.handlePlayRejection(err);
    }
  }

  pause(): void {
    if (this.el && this.metadataApplied && !this.loadingNewStream) {
      const cur = Number.isFinite(this.el.currentTime) ? this.el.currentTime : 0;
      if (cur > 0) {
        this.pendingStartSeconds = cur;
      }
    }
    this.pendingAutoplay = false;
    this.shouldBePlaying = false;
    this.clearRetryTimer();
    this.clearWatchdogTimer();
    if (!this.el) return;
    try {
      this.el.pause();
    } catch {}
  }

  async forceRetry(): Promise<void> {
    if (!this.currentOpts || !this.el) return;
    const lastTime =
      this.el.currentTime && Number.isFinite(this.el.currentTime) && this.el.currentTime > 0
        ? this.el.currentTime
        : this.pendingStartSeconds;
    const opts: AudioEngineLoadOptions = {
      ...this.currentOpts,
      startSeconds: lastTime,
      autoplay: true,
      silentPreload: false,
      forceReload: true,
    };
    this.retryCount = 0;
    await this.load(opts);
  }

  checkHealth(): void {
    if (!this.el || this.stopped || this.silentPreload || !this.shouldBePlaying) return;
    if (this.retryTimer || this.onlineCleanup) return;

    const now = Date.now();
    // Stalled during initial load (e.g. screen turned off before metadata arrived)
    if (this.loadingNewStream && this.loadStartedAt > 0 && now - this.loadStartedAt >= 12000 && this.el.readyState < 2) {
      this.handleMediaError();
      return;
    }

    // Stalled or unexpectedly paused by OS after metadata loaded
    if (this.metadataApplied) {
      if (this.el.error) {
        this.handleMediaError();
        return;
      }
      const tokenExpiredOnPaused =
        this.el.paused &&
        this.tokenIssuedAt > 0 &&
        Date.now() - this.tokenIssuedAt >= TOKEN_REFRESH_AGE_MS;
      if (tokenExpiredOnPaused) {
        this.handleMediaError();
        return;
      }
      if (this.el.paused && this.el.readyState >= 2) {
        void this.play();
        return;
      }
      if (this.el.readyState < 3 && this.lastProgressAt > 0 && now - this.lastProgressAt >= PLAYBACK_WATCHDOG_MS) {
        this.handleMediaError();
      }
    }
  }

  seek(absoluteSeconds: number): void {
    const target = Math.max(0, absoluteSeconds || 0);
    this.pendingStartSeconds = target;
    this.initialSeekTarget = null;
    this.initialSeekApplied = true;
    this.initialSeekAttempts = 0;
    if (!this.el) return;
    try {
      this.el.currentTime = target;
    } catch {}
  }

  setRate(rate: number): void {
    const validRate = rate > 0 ? rate : 1.0;
    this.pendingRate = validRate;
    if (!this.el) return;
    applyPreservesPitch(this.el);
    try {
      this.el.playbackRate = validRate;
      this.emit('rate', validRate);
    } catch {}
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
    this.desiredVolume = clamped;
    if (!this.el) return;
    try {
      this.el.volume = clamped;
    } catch {}
  }

  getVolume(): number {
    if (!this.el) return this.desiredVolume;
    return typeof this.el.volume === 'number' ? this.el.volume : this.desiredVolume;
  }

  getTime(): number {
    if (!this.el) return this.pendingStartSeconds || 0;
    if (this.loadingNewStream || !this.metadataApplied || this.el.error || this.el.readyState === 0) {
      return this.pendingStartSeconds;
    }
    const cur = Number.isFinite(this.el.currentTime) ? this.el.currentTime : 0;
    if (cur <= 2 && this.pendingStartSeconds > 5) {
      return this.pendingStartSeconds;
    }
    if (!this.initialSeekApplied && this.initialSeekTarget !== null && cur < 2) {
      return this.initialSeekTarget ?? this.pendingStartSeconds;
    }
    return cur;
  }

  getDuration(): number {
    if (!this.el) return 0;
    return Number.isFinite(this.el.duration) && this.el.duration > 0 ? this.el.duration : 0;
  }

  on<K extends keyof AudioEngineEvents>(event: K, listener: AudioEngineEvents[K]): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  stop(): void {
    this.stopped = true;
    this.loadingNewStream = false;
    this.metadataApplied = false;
    this.silentPreload = false;
    this.readyForSwapEmitted = false;
    this.shouldBePlaying = false;
    this.loadedVideoId = null;
    this.initialSeekTarget = null;
    this.initialSeekApplied = true;
    this.initialSeekAttempts = 0;
    this.loadSeq++;
    this.clearRetryTimer();
    this.clearWatchdogTimer();
    this.pendingAutoplay = false;
    this.currentOpts = null;
    this.currentVideoId = null;
    this.usedCachedStreamUrl = false;
    this.suppressAutoplayBlockedError = false;
    if (!this.el) return;
    try {
      this.el.pause();
      this.el.muted = false;
      this.el.removeAttribute('src');
      this.el.load();
    } catch {}
    this.emit('state', 'idle');
  }

  destroy(): void {
    this.stop();
    if (this.boundCleanup) {
      this.boundCleanup();
      this.boundCleanup = null;
    }
    this.el = null;
  }

  private handlePlayRejection(err: unknown): void {
    const domErr = err as { name?: string; message?: string };
    // AbortError happens naturally when play() is interrupted by pause()/seek()/new load()
    if (domErr?.name === 'AbortError') return;
    if (domErr?.name === 'NotAllowedError') {
      this.shouldBePlaying = false;
      this.pendingAutoplay = false;
      this.loadingNewStream = false;
      this.emit('state', 'paused');
      if (!this.suppressAutoplayBlockedError) {
        this.emitError({
          message: 'Trình duyệt yêu cầu thao tác chạm để bắt đầu phát âm thanh.',
          fatal: false,
          shouldFallbackToYouTube: false,
          code: 'AUTOPLAY_BLOCKED',
        });
      }
      return;
    }

    this.shouldBePlaying = false;
    this.pendingAutoplay = false;
    this.loadingNewStream = false;
    this.emitError({
      message: domErr?.message || 'Không thể phát nguồn âm thanh này.',
      fatal: true,
      shouldFallbackToYouTube: true,
      code: domErr?.name === 'NotSupportedError' ? 'FORMAT_NOT_SUPPORTED' : 'PLAY_FAILED',
    });
  }

  private handleOfflineWait(seq: number): void {
    if (!this.currentOpts || !this.el) return;
    const opts = this.currentOpts;
    const lastTime =
      this.el.currentTime && Number.isFinite(this.el.currentTime) && this.el.currentTime > 0
        ? this.el.currentTime
        : this.pendingStartSeconds;
    this.clearRetryTimer();
    this.clearWatchdogTimer();
    this.pendingStartSeconds = lastTime;
    this.emit('state', 'buffering');
    const onOnline = () => {
      if (this.onlineCleanup) {
        this.onlineCleanup();
        this.onlineCleanup = null;
      }
      if (seq !== this.loadSeq || this.stopped) return;
      void this.load({
        ...opts,
        startSeconds: lastTime,
        autoplay: true,
        silentPreload: false,
        forceReload: true,
      });
    };
    window.addEventListener('online', onOnline, { once: true });
    this.onlineCleanup = () => window.removeEventListener('online', onOnline);
  }

  private handleMediaError(): void {
    const opts = this.currentOpts;
    if (!opts || this.stopped || !this.el) return;
    this.clearWatchdogTimer();

    const isPreload = this.silentPreload;

    // Do not waste retry budget on permanent media format/source errors (MEDIA_ERR_SRC_NOT_SUPPORTED),
    // UNLESS the stream already played cleanly before and its URL/token likely expired mid-AFK (HTTP 401/403/410 Range failure).
    const mediaErrCode = this.el.error?.code;
    const isLikelyExpiredActiveToken =
      !isPreload &&
      this.metadataApplied &&
      this.retryCount === 0 &&
      (this.usedCachedStreamUrl ||
        (this.tokenIssuedAt > 0 && Date.now() - this.tokenIssuedAt >= 10 * 60 * 1000));
    if (mediaErrCode === 4 && !isLikelyExpiredActiveToken) {
      if (isPreload) {
        this.stop();
        this.emitError({
          message: 'Preload stream không được hỗ trợ.',
          fatal: false,
          shouldFallbackToYouTube: false,
          code: 'PRELOAD_FAILED',
        });
        return;
      }
      this.loadingNewStream = false;
      this.shouldBePlaying = false;
      this.pendingAutoplay = false;
      this.clearRetryTimer();
      markVideoStreamFailed(opts.videoId);
      this.emitError({
        message: 'Định dạng hoặc nguồn âm thanh không được hỗ trợ.',
        fatal: true,
        shouldFallbackToYouTube: true,
        code: 'MEDIA_SRC_NOT_SUPPORTED',
      });
      return;
    }

    const lastTime =
      this.el.currentTime && Number.isFinite(this.el.currentTime) && this.el.currentTime > 0
        ? this.el.currentTime
        : this.pendingStartSeconds;

    const retryStreamReload = async (seq: number, shouldBustCache = true) => {
      if (seq !== this.loadSeq || this.stopped || !this.el || !this.currentOpts) return;
      try {
        if (!this.tokenFetcher) {
          throw new Error('Stream token fetcher is not configured');
        }
        const tokenRes = await this.tokenFetcher(
          opts.audioId,
          opts.episodeId,
          opts.episodeNumber
        );
        if (seq !== this.loadSeq || this.stopped || !this.el) return;

        this.tokenIssuedAt = Date.now();
        this.usedCachedStreamUrl = false;
        const baseStreamUrl = buildStreamUrl(tokenRes.streamUrl, opts.videoId, tokenRes.streamToken);
        const parsedExpiresAt = tokenRes.expiresAt ? Date.parse(tokenRes.expiresAt) : NaN;
        saveCachedStreamUrl(
          opts.videoId,
          baseStreamUrl,
          Number.isFinite(parsedExpiresAt) ? parsedExpiresAt : undefined,
          tokenRes.quality || getStreamQuality()
        );
        const sep = baseStreamUrl.includes('?') ? '&' : '?';
        this.pendingStartSeconds = lastTime;
        this.initialSeekTarget = lastTime > 1 ? lastTime : null;
        this.initialSeekApplied = this.initialSeekTarget === null;
        this.initialSeekAttempts = 0;
        const silent = this.silentPreload;
        this.pendingAutoplay = !silent;
        this.shouldBePlaying = !silent;
        this.el.muted = silent;
        this.metadataApplied = false;
        this.loadingNewStream = true;
        this.loadStartedAt = Date.now();
        this.el.src = shouldBustCache ? `${baseStreamUrl}${sep}retry=${Date.now()}` : baseStreamUrl;
        this.el.load();
        if (!silent) {
          this.armWatchdogTimer(PLAYBACK_WATCHDOG_MS);
        }
      } catch (err: unknown) {
        const apiErr = err as { status?: number; message?: string };
        if (seq !== this.loadSeq || this.stopped) return;
        if (isPermanentHttpStatus(apiErr?.status)) {
          if (this.silentPreload) {
            this.stop();
            this.emitError({
              message: apiErr?.message || 'Preload stream không khả dụng.',
              fatal: false,
              shouldFallbackToYouTube: false,
              code: 'PRELOAD_FAILED',
            });
            return;
          }
          this.loadingNewStream = false;
          this.shouldBePlaying = false;
          this.pendingAutoplay = false;
          this.loadedVideoId = null;
          this.metadataApplied = false;
          this.clearRetryTimer();
          this.emitError({
            message: apiErr?.message || 'Nguồn âm thanh không khả dụng.',
            fatal: true,
            shouldFallbackToYouTube: apiErr.status !== 401 && apiErr.status !== 403,
            code: apiErr.status === 403 ? 'VIP_FORBIDDEN' : 'STREAM_PERMANENT_ERROR',
          });
          return;
        }
        this.handleMediaError();
      }
    };

    if (this.usedCachedStreamUrl && opts.videoId) {
      clearCachedStreamUrl(opts.videoId);
      this.usedCachedStreamUrl = false;
      if (!isPreload) {
        this.emit('state', 'buffering');
      }
      const shouldBustCache = !this.metadataApplied;
      void retryStreamReload(this.loadSeq, shouldBustCache);
      return;
    }

    // Wait for connectivity restoration instead of burning retries during background network drop / Doze
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      const seq = this.loadSeq;
      this.clearRetryTimer();
      this.pendingStartSeconds = lastTime;
      if (!isPreload) {
        this.emit('state', 'buffering');
      }
      const onOnline = () => {
        if (this.onlineCleanup) {
          this.onlineCleanup();
          this.onlineCleanup = null;
        }
        void retryStreamReload(seq);
      };
      window.addEventListener('online', onOnline, { once: true });
      this.onlineCleanup = () => window.removeEventListener('online', onOnline);
      return;
    }

    if (this.retryCount < MAX_STREAM_RETRIES) {
      const delayMs = RETRY_DELAYS_MS[this.retryCount] ?? 4000;
      this.retryCount++;
      const seq = this.loadSeq;
      this.clearRetryTimer();
      if (!isPreload) {
        this.emit('state', 'buffering');
        this.emit('retrying', this.retryCount, MAX_STREAM_RETRIES);
      }

      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void retryStreamReload(seq);
      }, delayMs);
      return;
    }

    if (isPreload) {
      this.stop();
      this.emitError({
        message: 'Preload stream gặp lỗi.',
        fatal: false,
        shouldFallbackToYouTube: false,
        code: 'PRELOAD_FAILED',
      });
      return;
    }

    this.loadingNewStream = false;
    this.shouldBePlaying = false;
    this.loadedVideoId = null;
    this.metadataApplied = false;
    const isBackground = typeof document !== 'undefined' && document.hidden;
    if (!isBackground) {
      markVideoStreamFailed(opts.videoId);
    }
    this.emitError({
      message: isBackground
        ? 'Kết nối phát nền bị gián đoạn. Chạm Thử lại để tiếp tục phát đúng vị trí.'
        : 'Luồng âm thanh trực tiếp gặp sự cố, đang chuyển sang trình phát dự phòng.',
      fatal: true,
      shouldFallbackToYouTube: !isBackground,
      code: 'STREAM_FAILED',
    });
  }

  private armWatchdogTimer(delayMs: number): void {
    this.clearWatchdogTimer();
    const seq = this.loadSeq;
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (seq !== this.loadSeq || this.stopped || this.silentPreload || !this.shouldBePlaying) return;
      if (!this.el || this.el.readyState < 3 || this.el.paused) {
        this.handleMediaError();
      }
    }, delayMs);
  }

  private clearWatchdogTimer(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.onlineCleanup) {
      this.onlineCleanup();
      this.onlineCleanup = null;
    }
  }

  private emit<K extends keyof AudioEngineEvents>(event: K, ...args: Parameters<AudioEngineEvents[K]>): void {
    this.listeners[event].forEach((fn) => {
      try {
        (fn as (...a: Parameters<AudioEngineEvents[K]>) => void)(...args);
      } catch {}
    });
  }

  private emitError(err: AudioEngineError): void {
    this.emit('error', err);
  }
}
