/**
 * backgroundAudioKeeper.ts
 * Duy trì phiên âm thanh nền (Background Audio Session) cho WaveLink trên tất cả platforms,
 * đặc biệt tối ưu cho Android Chrome và iOS Safari.
 *
 * Chiến lược đa tầng:
 * 1. Web Audio API silent buffer loop (giữ audio subsystem active)
 * 2. Page Visibility API handler → resume AudioContext khi quay lại
 * 3. WakeLock API (Android) → ngăn màn hình tắt làm mất audio (khi hỗ trợ)
 * 4. Heartbeat ping qua Service Worker message để giữ SW alive
 * 5. MediaSession action handlers đầy đủ để OS routing audio đúng cách
 */

let silentAudioCtx: AudioContext | null = null;
let silentSource: AudioBufferSourceNode | null = null;
let gainNode: GainNode | null = null;
let isRunning = false;

// WakeLock sentinel (Android Chrome 84+, Edge 97+)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let wakeLockSentinel: any = null;

// Web Locks API handle: exempts active playback tab from Chromium Memory Saver / Tab Freezing while AFK
let webLockReleaseFn: (() => void) | null = null;
let webLockRequestId = 0;

// Throttled Service Worker heartbeat timestamp
let lastSwKeepaliveAt = 0;
const SW_KEEPALIVE_MIN_INTERVAL_MS = 15_000;

// Visibility change handler reference để cleanup đúng cách
let visibilityHandler: (() => void) | null = null;
let currentEngineMode: 'stream' | 'youtube' = 'youtube';
let currentKeepScreenAwake = false;

export interface BackgroundAudioOptions {
  engine?: 'stream' | 'youtube';
  keepScreenAwake?: boolean;
}

function shouldKeepScreenAwake(explicit?: boolean): boolean {
  if (explicit === true) return true;
  if (typeof localStorage !== 'undefined') {
    try {
      return localStorage.getItem('wavelink_keep_screen_awake') === 'true';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Tạo hoặc resume AudioContext với silent buffer loop.
 * Android Chrome sẽ suspend AudioContext khi tab vào background.
 * Ta cần resume ngay khi tab active trở lại.
 */
function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!AudioContextClass) return null;

    if (!silentAudioCtx || silentAudioCtx.state === 'closed') {
      silentAudioCtx = new AudioContextClass();
    }

    // Resume nếu bị suspend (thường xảy ra sau khi app vào background trên Android)
    if (silentAudioCtx.state === 'suspended') {
      silentAudioCtx.resume().catch(() => {});
    }

    return silentAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Tạo silent buffer source loop - âm lượng 0 nhưng giữ audio pipeline active.
 * Đây là kỹ thuật chuẩn để giữ audio session trên iOS/Android.
 */
function createSilentLoop(ctx: AudioContext): void {
  if (silentSource) return; // đã tồn tại

  try {
    // Buffer 0.5 giây silent (mono) — tiết kiệm 87.5% RAM so với stereo 2s
    const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * 0.5)), ctx.sampleRate);
    silentSource = ctx.createBufferSource();
    silentSource.buffer = buffer;
    silentSource.loop = true;

    gainNode = ctx.createGain();
    // Ultra-low non-zero gain avoids Chromium stripping silent pipelines in stream & YouTube modes
    const targetGain = currentEngineMode === 'stream' ? 0.0001 : 0.001;
    gainNode.gain.setValueAtTime(targetGain, ctx.currentTime);

    silentSource.connect(gainNode);
    gainNode.connect(ctx.destination);
    silentSource.start(0);
  } catch {
    silentSource = null;
    gainNode = null;
  }
}

function acquireWebLock(): void {
  if (typeof navigator === 'undefined') return;
  const locksApi = (
    navigator as Navigator & {
      locks?: {
        request: (
          name: string,
          options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
          cb: () => Promise<void>
        ) => Promise<void>;
      };
    }
  ).locks;
  if (!locksApi || typeof locksApi.request !== 'function' || webLockReleaseFn) return;

  const lockToken = ++webLockRequestId;
  try {
    void locksApi
      .request('wavelink_playback_keepalive', { mode: 'exclusive', ifAvailable: true }, () => {
        if (!isRunning || lockToken !== webLockRequestId) {
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          webLockReleaseFn = resolve;
        });
      })
      .catch(() => {
        // Ignore aborted / unsupported lock environments
      });
  } catch {}
}

function releaseWebLock(): void {
  webLockRequestId++;
  if (webLockReleaseFn) {
    const release = webLockReleaseFn;
    webLockReleaseFn = null;
    try {
      release();
    } catch {}
  }
}

/**
 * Sends a throttled keepalive ping to the active PWA Service Worker so Android/Desktop
 * browsers keep background audio channels and cache coordination warm during long AFK sessions.
 */
export function pingBackgroundAudioKeepalive(force = false): void {
  if (typeof window === 'undefined' || !isRunning) return;

  if (silentAudioCtx && silentAudioCtx.state === 'suspended') {
    silentAudioCtx.resume().catch(() => {});
  }

  if (
    shouldKeepScreenAwake(currentKeepScreenAwake) &&
    !wakeLockSentinel &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible'
  ) {
    void acquireWakeLock();
  }

  const now = Date.now();
  if (!force && now - lastSwKeepaliveAt < SW_KEEPALIVE_MIN_INTERVAL_MS) {
    return;
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const controller = navigator.serviceWorker?.controller;
      if (controller && typeof controller.postMessage === 'function') {
        lastSwKeepaliveAt = now;
        controller.postMessage({ type: 'AUDIO_KEEPALIVE', timestamp: now });
      }
    } catch {}
  }
}

/**
 * Dọn dẹp legacy audio anchor elements từ phiên bản cũ.
 */
function cleanupLegacyAnchors(): void {
  if (typeof document === 'undefined') return;
  ['wavelink-bg-audio-anchor', 'wavelink-mobile-bg-audio', 'wl-native-audio-anchor'].forEach((id) => {
    const el = document.getElementById(id) as HTMLAudioElement | null;
    if (el) {
      try {
        el.pause?.();
        el.removeAttribute?.('src');
        el.load?.();
      } catch {}
      el.remove();
    }
  });
}

/**
 * Thử acquire Screen WakeLock để ngăn Android tắt màn hình và kill audio khi người dùng bật tùy chọn.
 * Không dùng vòng lặp reacquire vô hạn khi màn hình khóa.
 */
async function acquireWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  if (wakeLockSentinel) return;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
  } catch {
    wakeLockSentinel = null;
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch {}
  wakeLockSentinel = null;
}

function registerVisibilityHandler(): void {
  if (typeof document === 'undefined') return;

  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
  }

  visibilityHandler = () => {
    if (document.visibilityState === 'visible' && isRunning) {
      if (silentAudioCtx && silentAudioCtx.state === 'suspended') {
        silentAudioCtx.resume().catch(() => {});
      }
      if (shouldKeepScreenAwake(currentKeepScreenAwake) && !wakeLockSentinel) {
        void acquireWakeLock();
      }
      pingBackgroundAudioKeepalive(true);
    }
  };

  document.addEventListener('visibilitychange', visibilityHandler);
}

/**
 * Chuẩn bị AudioContext ngay trong tương tác chạm/click đầu tiên của người dùng (User Gesture).
 * Giải quyết triệt để lỗi AudioContext bị suspended vĩnh viễn trên Chrome Android & iOS Safari.
 */
export function primeAudioContextOnFirstGesture(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const primeOnce = () => {
    try {
      ensureAudioContext();
    } catch {}
    document.removeEventListener('touchstart', primeOnce);
    document.removeEventListener('click', primeOnce);
    document.removeEventListener('keydown', primeOnce);
  };

  document.addEventListener('touchstart', primeOnce, { once: true, passive: true });
  document.addEventListener('click', primeOnce, { once: true });
  document.addEventListener('keydown', primeOnce, { once: true });
}

function teardownSilentKeepaliveNodes(closeContext = false): void {
  if (silentSource) {
    try {
      silentSource.stop();
      silentSource.disconnect();
    } catch {}
    silentSource = null;
  }

  if (gainNode) {
    try {
      gainNode.disconnect();
    } catch {}
    gainNode = null;
  }

  if (silentAudioCtx && silentAudioCtx.state !== 'closed') {
    if (closeContext) {
      const ctxToClose = silentAudioCtx;
      silentAudioCtx = null;
      ctxToClose.close().catch(() => {});
    } else {
      silentAudioCtx.suspend().catch(() => {});
    }
  }
}

/**
 * Kích hoạt phiên phát âm thanh nền trên cả Web Desktop, iOS Safari và Android Chrome PWA.
 * Giữ silent AudioContext + Web Lock + Service Worker heartbeat active ngay cả ở chế độ stream
 * để tránh browser đóng băng tab (Tab Freeze / Memory Saver) khi chuyển tập hoặc AFK lâu dài.
 */
export function startBackgroundAudio(options?: BackgroundAudioOptions): void {
  if (typeof window === 'undefined') return;

  cleanupLegacyAnchors();
  currentEngineMode = options?.engine ?? 'youtube';
  currentKeepScreenAwake = shouldKeepScreenAwake(options?.keepScreenAwake);
  isRunning = true;

  acquireWebLock();

  if (currentKeepScreenAwake) {
    void acquireWakeLock();
  } else {
    void releaseWakeLock();
  }

  const ctx = ensureAudioContext();
  if (ctx) {
    if (gainNode) {
      try {
        gainNode.gain.setValueAtTime(
          currentEngineMode === 'stream' ? 0.0001 : 0.001,
          ctx.currentTime
        );
      } catch {}
    }
    createSilentLoop(ctx);
  }

  pingBackgroundAudioKeepalive(true);
  registerVisibilityHandler();
}

/**
 * Dừng phiên phát âm thanh nền.
 * Gọi khi pause, close, hoặc sleep timer expired.
 */
export function stopBackgroundAudio(): void {
  isRunning = false;
  currentKeepScreenAwake = false;

  cleanupLegacyAnchors();
  teardownSilentKeepaliveNodes(true);
  releaseWebLock();
  void releaseWakeLock();

  // Cleanup visibility handler
  if (visibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
}

/**
 * Kiểm tra trạng thái đang chạy nền.
 */
export function isBackgroundAudioRunning(): boolean {
  return isRunning;
}

/**
 * Thủ công resume AudioContext (dùng khi detect user gesture trên iOS).
 * iOS Safari yêu cầu AudioContext phải được resume trong một user gesture event.
 */
export function resumeAudioContextOnGesture(): void {
  if (!silentAudioCtx) return;
  if (silentAudioCtx.state === 'suspended') {
    silentAudioCtx.resume().catch(() => {});
  }
}
