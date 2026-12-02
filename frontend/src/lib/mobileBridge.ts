/**
 * mobileBridge.ts
 * Module kết nối hai chiều (Two-way Bridge) giữa WaveLink Web và React Native Mobile Shell.
 * Được thiết kế hoàn toàn độc lập, an toàn khi chạy trên trình duyệt web thông thường.
 */

import { usePlayerStore } from '@/stores/playerStore';
import { toast } from '@/components/ui/Toast';
import {
  completeGoogleOAuthLink,
  completeGoogleOAuthLogin,
  MOBILE_OAUTH_STATE_LINK,
} from '@/lib/googleOAuth';

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage: (message: string) => void;
    };
    __wavelinkMobileDispatch?: (action: string, payload?: unknown) => void;
  }
}

export interface PlaybackMessagePayload {
  isPlaying: boolean;
  title: string;
  artist: string;
  artwork?: string;
  duration?: number;
  currentTime?: number;
  playbackSpeed?: number;
}

/**
 * Kiểm tra xem môi trường hiện tại có phải là React Native WebView không
 */
export function isMobileApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.ReactNativeWebView);
}

/**
 * Kiểm tra xem đang chạy dưới dạng PWA Standalone / WebAPK ("Cài đặt ứng dụng" / "Thêm vào màn hình chính")
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function') {
      if (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches
      ) {
        return true;
      }
    }
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { standalone?: boolean }) : null;
    if (nav?.standalone === true) return true;
  } catch {}
  return false;
}

/**
 * Kiểm tra thiết bị di động (Android / iOS) chạy trình duyệt mobile hoặc shortcut Chrome
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

/**
 * Kiểm tra xem đang chạy trong Mobile WebView (React Native WebView, Android WebView, In-App Browser)
 */
export function isMobileWebView(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.ReactNativeWebView) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /\bwv\b|; wv\)|FBAN|FBAV|Zalo|Line\/|Instagram/i.test(ua);
}

/**
 * Có nên khóa zoom hai ngón tay (Mobile WebView, PWA Standalone, hoặc trình duyệt di động)
 */
export function shouldLockMobileZoom(): boolean {
  return isMobileWebView() || isStandalonePwa() || isMobileDevice();
}

const VIEWPORT_LOCK_CONTENT =
  'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

/**
 * Khóa zoom trên Mobile WebView & Android Chrome PWA (meta viewport + chặn pinch-zoom đa điểm & gesture).
 */
export function lockMobileWebViewZoom(): () => void {
  if (typeof document === 'undefined') return () => {};

  const applyMeta = () => {
    try {
      document.documentElement?.classList.add('wavelink-mobile-webview', 'wavelink-no-zoom');
      if (isStandalonePwa()) {
        document.documentElement?.classList.add('wavelink-pwa-standalone');
      }
      let vp = document.querySelector('meta[name="viewport"]');
      if (!vp && document.head) {
        vp = document.createElement('meta');
        vp.setAttribute('name', 'viewport');
        document.head.appendChild(vp);
      }
      if (vp && vp.getAttribute('content') !== VIEWPORT_LOCK_CONTENT) {
        vp.setAttribute('content', VIEWPORT_LOCK_CONTENT);
      }
    } catch {}
  };

  applyMeta();

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined' && document.head) {
    try {
      observer = new MutationObserver(() => {
        applyMeta();
      });
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['content', 'name'],
      });
    } catch {}
  }

  const onTouch = (e: TouchEvent) => {
    if (e.touches && e.touches.length > 1) {
      e.preventDefault();
    }
  };
  const onGesture = (e: Event) => {
    e.preventDefault();
  };

  document.addEventListener('touchstart', onTouch, { passive: false, capture: true });
  document.addEventListener('touchmove', onTouch, { passive: false, capture: true });
  document.addEventListener('gesturestart', onGesture, { passive: false, capture: true } as AddEventListenerOptions);
  document.addEventListener('gesturechange', onGesture, { passive: false, capture: true } as AddEventListenerOptions);
  document.addEventListener('gestureend', onGesture, { passive: false, capture: true } as AddEventListenerOptions);

  return () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    document.removeEventListener('touchstart', onTouch, { capture: true });
    document.removeEventListener('touchmove', onTouch, { capture: true });
    document.removeEventListener('gesturestart', onGesture, { capture: true } as EventListenerOptions);
    document.removeEventListener('gesturechange', onGesture, { capture: true } as EventListenerOptions);
    document.removeEventListener('gestureend', onGesture, { capture: true } as EventListenerOptions);
  };
}

export function notifyMobileThemeState(theme: 'light' | 'dark'): void {
  if (!isMobileApp() || !window.ReactNativeWebView) return;

  try {
    window.ReactNativeWebView.postMessage(
      JSON.stringify({
        type: 'WAVELINK_THEME_CHANGE',
        payload: { theme },
      })
    );
  } catch (error) {
    console.debug('[mobileBridge] Failed to post theme to native:', error);
  }
}

/**
 * Gửi trạng thái âm thanh sang React Native Shell để cập nhật Bong bóng nổi & Notification
 */
export function notifyMobilePlaybackState(payload: PlaybackMessagePayload): void {
  if (!isMobileApp() || !window.ReactNativeWebView) return;

  try {
    window.ReactNativeWebView.postMessage(
      JSON.stringify({
        type: 'WAVELINK_PLAYBACK_STATE',
        payload,
      })
    );
  } catch (error) {
    console.debug('[mobileBridge] Failed to post message to native:', error);
  }
}

/**
 * Khởi tạo listener nhận lệnh từ Bong bóng nổi hoặc Notification (Play/Pause, Skip...)
 * và lắng nghe thay đổi của Zustand playerStore để tự động đồng bộ sang Mobile.
 */
export function initMobileBridge(): () => void {
  if (typeof window === 'undefined') return () => {};

  const cleanupZoomLock = shouldLockMobileZoom() ? lockMobileWebViewZoom() : () => {};

  if (typeof document !== 'undefined') {
    const isDark = document.documentElement?.classList.contains('dark');
    notifyMobileThemeState(isDark ? 'dark' : 'light');
  }

  // 1. Đăng ký hàm nhận lệnh từ Native
  window.__wavelinkMobileDispatch = (action: string, payload?: unknown) => {
    const store = usePlayerStore.getState();

    switch (action) {
      case 'togglePlay':
        store.togglePlay();
        break;
      case 'play':
        store.resume();
        break;
      case 'pause':
        store.pause();
        break;
      case 'next':
        store.nextEpisode();
        break;
      case 'prev':
      case 'previous':
        store.prevEpisode();
        break;
      case 'rewind':
        store.skipSeconds(-(typeof payload === 'number' ? payload : 15));
        break;
      case 'forward':
        store.skipSeconds(typeof payload === 'number' ? payload : 30);
        break;
      case 'seekTo':
        if (typeof payload === 'number') {
          store.seekTo(payload);
        }
        break;
      case 'backgroundTransition':
        store.handleBackgroundTransition();
        break;
      case 'foregroundResume':
        store.handleForegroundResume();
        break;
      case 'keepAliveTick':
        store.handleKeepAliveTick();
        break;
      case 'autoRecoverPlayback': {
        store.hydrateLastPlaybackSession();
        const next = usePlayerStore.getState();
        if (next.currentAudio && !next.isPlaying && !next.isExplicitlyPaused) {
          next.resume();
        }
        break;
      }
      case 'flushProgress':
        store.flushProgress();
        break;
      case 'googleOAuthCallback': {
        const oauthPayload = (payload || {}) as {
          accessToken?: string;
          credential?: string;
          state?: string;
          error?: string;
        };
        if (oauthPayload.error) {
          if (oauthPayload.error === 'cancelled') {
            toast.info('Đã hủy chọn tài khoản Google');
          } else {
            toast.error('Đăng nhập Google thất bại: ' + oauthPayload.error);
          }
          break;
        }
        if (!oauthPayload.accessToken && !oauthPayload.credential) {
          break;
        }
        if (oauthPayload.state === MOBILE_OAUTH_STATE_LINK) {
          void completeGoogleOAuthLink({
            accessToken: oauthPayload.accessToken,
            credential: oauthPayload.credential,
          })
            .then(() => {
              toast.success('Đã liên kết tài khoản Google thành công!');
            })
            .catch((err: unknown) => {
              toast.error((err as Error).message || 'Liên kết Google thất bại');
            });
        } else {
          void completeGoogleOAuthLogin({
            accessToken: oauthPayload.accessToken,
            credential: oauthPayload.credential,
          })
            .then(({ name }) => {
              toast.success(`Chào mừng ${name || 'bạn'} đến với WaveLink!`);
              if (
                typeof window !== 'undefined' &&
                (window.location.pathname === '/login' || window.location.pathname === '/register')
              ) {
                window.location.assign('/home');
              }
            })
            .catch((err: unknown) => {
              toast.error((err as Error).message || 'Đăng nhập Google thất bại');
            });
        }
        break;
      }
      default:
        console.debug('[mobileBridge] Unknown native action:', action);
        break;
    }
  };

  // 2. Tự động subscribe trạng thái playerStore để gửi sang Mobile khi chạy trong WebView
  let previousAudioId: number | string | null = null;
  let previousEpisodeId: number | string | null = null;
  let previousPlaying: boolean | null = null;
  let lastProgressPostTs = 0;

  const unsubscribe = usePlayerStore.subscribe((state) => {
    if (!isMobileApp()) return;

    const currentAudio = state.currentAudio;
    const currentEpisode = state.currentEpisode;
    const isPlaying =
      state.isPlaying ||
      (state.playbackStatus === 'loading' && !state.isExplicitlyPaused && Boolean(currentAudio));

    const audioId = currentAudio?.id ?? null;
    const episodeId = currentEpisode?.id ?? null;
    const now = Date.now();
    const shouldSyncProgress = isPlaying && now - lastProgressPostTs >= 10000;

    // Gửi khi có sự thay đổi bài hát/trạng thái hoặc định kỳ 10s để đồng bộ thanh seekbar Notification
    if (audioId !== previousAudioId || episodeId !== previousEpisodeId || isPlaying !== previousPlaying || shouldSyncProgress) {
      previousAudioId = audioId;
      previousEpisodeId = episodeId;
      previousPlaying = isPlaying;
      lastProgressPostTs = now;

      notifyMobilePlaybackState({
        isPlaying,
        title: currentEpisode?.title || currentAudio?.title || 'WaveLink Audio',
        artist: currentAudio?.author || 'WaveLink',
        artwork: currentAudio?.thumbnailUrl || '',
        duration: state.duration,
        currentTime: state.currentTime,
        playbackSpeed: state.playbackRate,
      });
    }
  });

  return () => {
    cleanupZoomLock();
    unsubscribe();
    if (window.__wavelinkMobileDispatch) {
      delete window.__wavelinkMobileDispatch;
    }
  };
}
