/**
 * TypeScript Bridge kết nối với Android Native Module: MediaPlaybackModule
 * Quản lý Android MediaStyle Notification & MediaSessionCompat
 */

import { NativeModules, NativeEventEmitter, Platform } from 'react-native';

const { MediaPlaybackModule } = NativeModules;
const eventEmitter = MediaPlaybackModule ? new NativeEventEmitter(MediaPlaybackModule) : null;

export interface MediaMetadata {
  title: string;
  artist: string;
  artwork?: string;
  duration?: number; // seconds
  currentTime?: number; // seconds
  isPlaying?: boolean;
  playbackSpeed?: number;
}

export type MediaActionType =
  | 'play'
  | 'pause'
  | 'next'
  | 'previous'
  | 'seek'
  | 'rewind'
  | 'forward'
  | 'stop'
  | 'keepAliveTick';

export interface NativeGoogleSignInResult {
  status: 'success' | 'cancelled' | 'error';
  idToken?: string;
  email?: string;
  name?: string;
  picture?: string;
  errorType?: string;
  message?: string;
}

export interface MediaActionEvent {
  action: MediaActionType;
  value?: number;
}

export const MediaPlayback = {
  /**
   * Khởi chạy Android Foreground Service hiển thị Media Notification
   */
  startService(metadata: MediaMetadata): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.startService(metadata);
  },

  /**
   * Cập nhật trạng thái phát (Play/Pause, vị trí seekbar, thời lượng)
   */
  updateState(
    isPlaying: boolean,
    currentPosition: number,
    duration: number,
    playbackSpeed = 1.0
  ): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.updateState(
      Boolean(isPlaying),
      Number(currentPosition || 0),
      Number(duration || 0),
      Number(playbackSpeed || 1.0)
    );
  },

  /**
   * Cập nhật thông tin bài hát (Title, Artist, Artwork URL)
   */
  updateMetadata(metadata: Partial<MediaMetadata>): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.updateMetadata(metadata);
  },

  /**
   * Dừng service và xóa thông báo khi tắt phát nhạc
   */
  stopService(): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.stopService();
  },

  /**
   * Flush cookie / storage của Android WebView xuống đĩa trước khi app xuống nền
   */
  flushWebViewStorage(): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.flushWebViewStorage?.();
  },

  /**
   * Ép cấu hình tắt zoom (setSupportZoom(false)) trực tiếp trên WebView Android
   */
  lockWebViewZoom(): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.lockWebViewZoom?.();
  },

  /**
   * Lắng nghe các action từ Media Notification (bấm nút Play, Pause, Next, Prev, Tua Seekbar)
   */
  addMediaActionListener(callback: (event: MediaActionEvent) => void) {
    if (!eventEmitter) return { remove: () => {} };
    return eventEmitter.addListener('onMediaAction', callback);
  },

  async isBatteryOptimizationIgnored(): Promise<boolean> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.isBatteryOptimizationIgnored) {
      return true;
    }
    try {
      return Boolean(await MediaPlaybackModule.isBatteryOptimizationIgnored());
    } catch {
      return true;
    }
  },

  async requestIgnoreBatteryOptimizations(): Promise<boolean> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.requestIgnoreBatteryOptimizations) {
      return false;
    }
    try {
      return Boolean(await MediaPlaybackModule.requestIgnoreBatteryOptimizations());
    } catch {
      return false;
    }
  },

  setSystemTheme(isDark: boolean): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.setSystemTheme?.(Boolean(isDark));
  },

  moveTaskToBackground(): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.moveTaskToBackground?.();
  },

  async hasDismissedBatteryPrompt(): Promise<boolean> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.hasDismissedBatteryPrompt) {
      return false;
    }
    try {
      return Boolean(await MediaPlaybackModule.hasDismissedBatteryPrompt());
    } catch {
      return false;
    }
  },

  setDismissedBatteryPrompt(dismissed: boolean): void {
    if (Platform.OS !== 'android') return;
    MediaPlaybackModule?.setDismissedBatteryPrompt?.(Boolean(dismissed));
  },

  async signInWithGoogleNative(serverClientId: string): Promise<NativeGoogleSignInResult> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.signInWithGoogleNative) {
      return {
        status: 'error',
        errorType: 'UNSUPPORTED',
        message: 'Thiết bị chưa hỗ trợ bộ chọn tài khoản Google gốc',
      };
    }
    try {
      const res = await MediaPlaybackModule.signInWithGoogleNative(serverClientId);
      if (res && typeof res.status === 'string') {
        return res as NativeGoogleSignInResult;
      }
      return {
        status: 'error',
        errorType: 'INVALID_RESPONSE',
        message: 'Phản hồi đăng nhập Google không hợp lệ',
      };
    } catch (e: unknown) {
      return {
        status: 'error',
        errorType: 'EXCEPTION',
        message: (e as Error)?.message || 'Không thể mở chọn tài khoản Google trên máy',
      };
    }
  },

  async openAuthBrowser(url: string): Promise<boolean> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.openAuthBrowser) {
      return false;
    }
    try {
      return Boolean(await MediaPlaybackModule.openAuthBrowser(url));
    } catch {
      return false;
    }
  },

  async consumePendingOAuthCallback(): Promise<string | null> {
    if (Platform.OS !== 'android' || !MediaPlaybackModule?.consumePendingOAuthCallback) {
      return null;
    }
    try {
      const res = await MediaPlaybackModule.consumePendingOAuthCallback();
      return typeof res === 'string' && res.length > 0 ? res : null;
    } catch {
      return null;
    }
  },

  addOAuthCallbackListener(callback: (url: string) => void) {
    if (!eventEmitter) return { remove: () => {} };
    return eventEmitter.addListener('onOAuthCallback', (payload: { url?: string }) => {
      if (payload?.url) {
        callback(payload.url);
      }
    });
  },
};
