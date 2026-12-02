import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  SafeAreaView,
  StatusBar,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Image,
  BackHandler,
  AppState,
  AppStateStatus,
  Animated,
  Easing,
  Linking,
  Modal,
  Platform,
  PermissionsAndroid,
  ToastAndroid,
  useColorScheme,
} from 'react-native';
import { WebView, WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import { getActiveWebUrl } from './config/appConfig';
import { MediaPlayback, MediaActionEvent, MediaMetadata } from './modules/MediaPlayback';

const WAVELINK_ICON = require('./assets/wavelink-icon.png');

// User Agent chuẩn Chrome Mobile Android 14 (tương thích Google OAuth & PWA media)
const CHROME_MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36';

const DEFAULT_GOOGLE_CLIENT_ID =
  '1843465297-bbnnggqpe1s5r82gtvi2h0kli7fves7c.apps.googleusercontent.com';

const THEME_PALETTE = {
  light: {
    bg: '#F6F5F0',
    card: '#FFFFFF',
    ink: '#111113',
    sub: '#4B5563',
    border: '#111113',
    accentBlue: '#1D4ED8',
    yellow: '#FFE600',
  },
  dark: {
    bg: '#141418',
    card: '#1D1D24',
    ink: '#F4F4F7',
    sub: '#B4B4C0',
    border: '#444452',
    accentBlue: '#60A5FA',
    yellow: '#FFE600',
  },
} as const;

/**
 * WAVELINK BIDIRECTIONAL MEDIA BRIDGE & PWA SHELL PARITY
 * 1. Đồng bộ class standalone PWA, khóa pinch-zoom nhẹ (không dùng selector *) & đồng bộ theme sáng/tối
 * 2. Chặn cơ chế tự ngắt của YouTube IFrame khi tắt màn hình (Page Visibility Spoofing)
 * 3. Lắng nghe YT.PlayerState / Stream và tiếp nhận điều khiển từ Media Notification
 */
const INJECTED_MEDIA_BRIDGE_SCRIPT = `
(function() {
  // 0. Khóa zoom trên Mobile WebView giống hệt PWA Standalone + đồng bộ theme sớm
  if (!window.__WAVELINK_ZOOM_LOCKED__) {
    window.__WAVELINK_ZOOM_LOCKED__ = true;
    var VIEWPORT_LOCK = 'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';
    function syncThemeToNative() {
      try {
        var t = window.localStorage ? window.localStorage.getItem('setting_theme') : null;
        var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        var isDark = document.documentElement
          ? document.documentElement.classList.contains('dark') || t === 'dark' || (t === 'system' && prefersDark)
          : (t === 'dark' || (t === 'system' && prefersDark));
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'WAVELINK_THEME_CHANGE',
            payload: { theme: isDark ? 'dark' : 'light' }
          }));
        }
      } catch (e) {}
    }
    function applyViewportLock() {
      try {
        if (document.documentElement) {
          document.documentElement.classList.add('wavelink-mobile-webview', 'wavelink-no-zoom', 'wavelink-pwa-standalone');
        }
        var duplicateSplash = document.getElementById('wl-vector-splash');
        if (duplicateSplash && duplicateSplash.parentNode) {
          duplicateSplash.parentNode.removeChild(duplicateSplash);
        }
        var head = document.head || document.getElementsByTagName('head')[0];
        if (!head) return;
        var vp = document.querySelector('meta[name="viewport"]');
        if (!vp) {
          vp = document.createElement('meta');
          vp.setAttribute('name', 'viewport');
          head.appendChild(vp);
        }
        if (vp.getAttribute('content') !== VIEWPORT_LOCK) {
          vp.setAttribute('content', VIEWPORT_LOCK);
        }
        if (!document.getElementById('wavelink-webview-touch-lock')) {
          var st = document.createElement('style');
          st.id = 'wavelink-webview-touch-lock';
          st.textContent = '#wl-vector-splash{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;}html,body{touch-action:pan-x pan-y!important;overscroll-behavior:none!important;}html.wavelink-mobile-webview :is(body,main,section,header,nav,footer,article,aside,div,ul,li,p,span,button,a,img):not(input[type="range"]):not(.touch-none):not(.touch-pan-y){touch-action:pan-x pan-y;}';
          head.appendChild(st);
        }
      } catch (e) {}
    }
    var hasSignaledAppReady = false;
    function notifyAppReady() {
      if (hasSignaledAppReady) return;
      var root = document.getElementById('root');
      var hasMountedUi = Boolean(root && root.firstElementChild && !root.querySelector('.wl-boot-shell'));
      if (!hasMountedUi && document.readyState !== 'complete') return;
      hasSignaledAppReady = true;
      var post = function() {
        try {
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WAVELINK_APP_READY' }));
          }
        } catch (e) {}
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function() { requestAnimationFrame(post); });
      } else {
        setTimeout(post, 32);
      }
    }
    applyViewportLock();
    syncThemeToNative();
    notifyAppReady();
    window.addEventListener('load', notifyAppReady);
    document.addEventListener('DOMContentLoaded', function() {
      applyViewportLock();
      syncThemeToNative();
      notifyAppReady();
    });
    if (typeof MutationObserver !== 'undefined') {
      try {
        var obs = new MutationObserver(function() {
          applyViewportLock();
          notifyAppReady();
        });
        var startObs = function() {
          var target = document.head || document.documentElement;
          if (target) obs.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['content', 'name'] });
        };
        if (document.head || document.documentElement) startObs();
        else document.addEventListener('DOMContentLoaded', startObs);
      } catch (e) {}
    }
    var preventMultiTouch = function(e) {
      if (e.touches && e.touches.length > 1) {
        e.preventDefault();
      }
    };
    document.addEventListener('touchstart', preventMultiTouch, { passive: false, capture: true });
    document.addEventListener('touchmove', preventMultiTouch, { passive: false, capture: true });
    document.addEventListener('gesturestart', function(e) { e.preventDefault(); }, { passive: false, capture: true });
    document.addEventListener('gesturechange', function(e) { e.preventDefault(); }, { passive: false, capture: true });
    document.addEventListener('gestureend', function(e) { e.preventDefault(); }, { passive: false, capture: true });
  }

  if (window.__WAVELINK_MEDIA_BRIDGE__) return;
  window.__WAVELINK_MEDIA_BRIDGE__ = true;
  window.__WAVELINK_APP_STREAM_READY__ = true;

  window.__wavelinkUserWantsPause = false;
  window.__wavelinkYTPlayer = null;

  function isStreamMode() {
    if (window.__WAVELINK_ENGINE__) {
      return window.__WAVELINK_ENGINE__ === 'stream';
    }
    return Boolean(document.getElementById('wavelink-html-audio'));
  }

  // 1. Ghi đè Page Visibility API CHỈ cho chế độ YouTube IFrame cũ (bỏ qua khi dùng Direct Audio Stream)
  try {
    var _origHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden') || Object.getOwnPropertyDescriptor(document, 'hidden');
    var _origVisDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState') || Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'hidden', {
      get: function() {
        if (isStreamMode()) return _origHiddenDesc && _origHiddenDesc.get ? _origHiddenDesc.get.call(document) : false;
        return false;
      },
      configurable: true
    });
    Object.defineProperty(document, 'visibilityState', {
      get: function() {
        if (isStreamMode()) return _origVisDesc && _origVisDesc.get ? _origVisDesc.get.call(document) : 'visible';
        return 'visible';
      },
      configurable: true
    });
    Object.defineProperty(document, 'webkitHidden', {
      get: function() { return isStreamMode() ? document.hidden : false; },
      configurable: true
    });
    Object.defineProperty(document, 'webkitVisibilityState', {
      get: function() { return isStreamMode() ? document.visibilityState : 'visible'; },
      configurable: true
    });
  } catch(e) {}

  // 2. Chặn sự kiện ngắt tín hiệu khi màn hình tắt (CHỈ cho chế độ YouTube IFrame)
  function onYouTubeVisibilityHide(e) {
    if (isStreamMode()) return;
    if (document.hidden && window.__wavelinkMobileDispatch) {
      try { window.__wavelinkMobileDispatch('backgroundTransition'); } catch(err) {}
    }
    e.stopImmediatePropagation();
  }
  window.addEventListener('visibilitychange', onYouTubeVisibilityHide, true);
  document.addEventListener('visibilitychange', onYouTubeVisibilityHide, true);
  window.addEventListener('blur', function(e) { if (!isStreamMode()) e.stopImmediatePropagation(); }, true);

  // 3. Vô hiệu hóa lệnh pause tự động của thẻ Media HTML5 CHỈ ở chế độ YouTube IFrame
  var _origMediaPause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function() {
    if (isStreamMode() || window.__wavelinkUserWantsPause) {
      return _origMediaPause.apply(this, arguments);
    }
    return;
  };

  // 4. Hook Google OAuth Popup (gọi Google Account Picker gốc trên Android thay vì mở Chrome)
  function postGoogleOAuthToNative(url) {
    try {
      var targetUrl = String(url || '');
      var mode = /state=wavelink_(?:mobile|web)_link/i.test(targetUrl) ? 'link' : 'login';
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'WAVELINK_GOOGLE_OAUTH_START',
          payload: { url: targetUrl, mode: mode }
        }));
        return true;
      }
    } catch (e) {}
    return false;
  }

  window.open = function(url) {
    if (url && typeof url === 'string' && url.length > 0) {
      if (/accounts\.google\.com/i.test(url) && postGoogleOAuthToNative(url)) {
        return { closed: true, close: function() {}, focus: function() {} };
      }
      window.location.href = url;
      return window;
    }
    return {
      closed: false,
      close: function() {},
      focus: function() {},
      location: {
        set href(val) {
          if (val && /accounts\.google\.com/i.test(val) && postGoogleOAuthToNative(val)) return;
          window.location.href = val;
        },
        get href() { return window.location.href; }
      }
    };
  };

  // 4b. Watchdog chống kẹt màn hình trắng (GSI blank page / DOM rỗng bất thường sau load)
  function checkBlankScreenHealth() {
    try {
      var href = String(window.location && window.location.href ? window.location.href : '');
      if (/accounts\.google\.com\/(?:gsi|o\/oauth2|v3\/signin)/i.test(href)) {
        postGoogleOAuthToNative(href);
        if (window.history && window.history.length > 1) {
          window.history.back();
        } else if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'WAVELINK_BLANK_SCREEN',
            payload: { reason: 'oauth_relay_page' }
          }));
        }
        return;
      }
      if (document.readyState !== 'complete') return;
      var body = document.body;
      var root = document.getElementById('root') || document.getElementById('app-main') || document.querySelector('main');
      var textLen = body && body.innerText ? body.innerText.trim().length : 0;
      var hasVisibleShell = Boolean(
        document.querySelector('.app-shell, nav, header, [data-testid], button, a, input') ||
        (root && root.children && root.children.length > 0 && textLen > 0)
      );
      if (!hasVisibleShell && textLen === 0) {
        setTimeout(function() {
          try {
            var retryBody = document.body;
            var retryText = retryBody && retryBody.innerText ? retryBody.innerText.trim().length : 0;
            var retryShell = Boolean(document.querySelector('.app-shell, nav, header, [data-testid], button, a, input'));
            if (!retryShell && retryText === 0 && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'WAVELINK_BLANK_SCREEN',
                payload: { reason: 'empty_dom' }
              }));
            }
          } catch (err) {}
        }, 900);
      }
    } catch (e) {}
  }
  window.addEventListener('load', function() {
    setTimeout(checkBlankScreenHealth, 3500);
  });

  // 5. Lưu lại các Action Handlers của MediaSession mà WaveLink Web đã đăng ký
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    navigator.mediaSession._handlers = {};
    var _origSetActionHandler = navigator.mediaSession.setActionHandler;
    navigator.mediaSession.setActionHandler = function(action, handler) {
      navigator.mediaSession._handlers[action] = handler;
      if (_origSetActionHandler) {
        try { _origSetActionHandler.call(navigator.mediaSession, action, handler); } catch(e) {}
      }
    };
  }

  // 6. API điều khiển 2 chiều cho Native Android
  window.__wavelinkControl = {
    play: function() {
      window.__wavelinkUserWantsPause = false;
      if (window.__wavelinkYTPlayer && typeof window.__wavelinkYTPlayer.playVideo === 'function') {
        window.__wavelinkYTPlayer.playVideo();
      } else if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['play']) {
        navigator.mediaSession._handlers['play']();
      } else {
        var iframes = document.querySelectorAll('iframe');
        for (var i = 0; i < iframes.length; i++) {
          try { iframes[i].contentWindow.postMessage('{"event":"command","func":"playVideo","args":""}', '*'); } catch(e) {}
        }
      }
    },
    pause: function() {
      window.__wavelinkUserWantsPause = true;
      if (window.__wavelinkYTPlayer && typeof window.__wavelinkYTPlayer.pauseVideo === 'function') {
        window.__wavelinkYTPlayer.pauseVideo();
      } else if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['pause']) {
        navigator.mediaSession._handlers['pause']();
      } else {
        var iframes = document.querySelectorAll('iframe');
        for (var i = 0; i < iframes.length; i++) {
          try { iframes[i].contentWindow.postMessage('{"event":"command","func":"pauseVideo","args":""}', '*'); } catch(e) {}
        }
      }
    },
    seekTo: function(seconds) {
      if (window.__wavelinkYTPlayer && typeof window.__wavelinkYTPlayer.seekTo === 'function') {
        window.__wavelinkYTPlayer.seekTo(seconds, true);
      } else if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['seekto']) {
        navigator.mediaSession._handlers['seekto']({ seekTime: seconds });
      } else {
        var iframes = document.querySelectorAll('iframe');
        for (var i = 0; i < iframes.length; i++) {
          try { iframes[i].contentWindow.postMessage('{"event":"command","func":"seekTo","args":[' + seconds + ', true]}', '*'); } catch(e) {}
        }
      }
    },
    next: function() {
      if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['nexttrack']) {
        navigator.mediaSession._handlers['nexttrack']();
      }
    },
    previous: function() {
      if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['previoustrack']) {
        navigator.mediaSession._handlers['previoustrack']();
      }
    },
    rewind: function(sec) {
      var delta = sec || 15;
      if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['seekbackward']) {
        navigator.mediaSession._handlers['seekbackward']({ seekOffset: delta });
      } else if (window.__wavelinkYTPlayer && typeof window.__wavelinkYTPlayer.getCurrentTime === 'function') {
        var cur = window.__wavelinkYTPlayer.getCurrentTime();
        window.__wavelinkControl.seekTo(Math.max(0, cur - delta));
      }
    },
    forward: function(sec) {
      var delta = sec || 30;
      if (navigator.mediaSession && navigator.mediaSession._handlers && navigator.mediaSession._handlers['seekforward']) {
        navigator.mediaSession._handlers['seekforward']({ seekOffset: delta });
      } else if (window.__wavelinkYTPlayer && typeof window.__wavelinkYTPlayer.getCurrentTime === 'function') {
        var cur = window.__wavelinkYTPlayer.getCurrentTime();
        window.__wavelinkControl.seekTo(cur + delta);
      }
    }
  };

  function postPlaybackUpdate(isPlaying, title, artist, artwork, currentTime, duration) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'WAVELINK_PLAYBACK_STATE',
          payload: {
            isPlaying: Boolean(isPlaying),
            title: title || 'WaveLink Audio',
            artist: artist || 'Đang phát âm thanh',
            artwork: artwork || '',
            currentTime: Number(currentTime || 0),
            duration: Number(duration || 0)
          }
        }));
      }
    } catch (e) {}
  }

  // 7. Bắt instance YT.Player khi website khởi tạo
  function hookYouTubePlayer() {
    if (window.YT && window.YT.Player) {
      var _origYTPlayer = window.YT.Player;
      window.YT.Player = function(id, options) {
        var player = new _origYTPlayer(id, options);
        window.__wavelinkYTPlayer = player;
        return player;
      };
    }
  }
  hookYouTubePlayer();
  var _origOnYTReady = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = function() {
    hookYouTubePlayer();
    if (_origOnYTReady) _origOnYTReady();
  };

  // 8. Lắng nghe iframe YouTube message (fallback khi YouTube mode)
  window.addEventListener('message', function(event) {
    if (isStreamMode()) return;
    try {
      if (typeof event.data === 'string') {
        var data = JSON.parse(event.data);
        if (data.event === 'onStateChange') {
          var state = data.info;
          var isPlaying = state === 1;
          if (isPlaying) {
            window.__wavelinkUserWantsPause = false;
          }
          var meta = (navigator && navigator.mediaSession) ? navigator.mediaSession.metadata : null;
          var art = (meta && meta.artwork && meta.artwork.length > 0) ? meta.artwork[meta.artwork.length - 1].src : '';
          var curTime = window.__wavelinkYTPlayer && window.__wavelinkYTPlayer.getCurrentTime ? window.__wavelinkYTPlayer.getCurrentTime() : 0;
          var dur = window.__wavelinkYTPlayer && window.__wavelinkYTPlayer.getDuration ? window.__wavelinkYTPlayer.getDuration() : 0;

          postPlaybackUpdate(isPlaying, meta ? meta.title : 'WaveLink Audio', meta ? meta.artist : 'Đang phát âm thanh', art, curTime, dur);

          if (state === 2 && !window.__wavelinkUserWantsPause) {
            setTimeout(function() {
              window.__wavelinkControl.play();
            }, 100);
          }
        } else if (data.event === 'infoDelivery' && data.info) {
          if (typeof data.info.currentTime === 'number') {
            var isP = data.info.playerState === 1 || !window.__wavelinkUserWantsPause;
            var meta = (navigator && navigator.mediaSession) ? navigator.mediaSession.metadata : null;
            var art = (meta && meta.artwork && meta.artwork.length > 0) ? meta.artwork[meta.artwork.length - 1].src : '';
            postPlaybackUpdate(isP, meta ? meta.title : 'WaveLink Audio', meta ? meta.artist : 'Đang phát', art, data.info.currentTime, data.info.duration || 0);
          }
        }
      }
    } catch(e) {}
  }, true);

  document.addEventListener('play', function() {
    window.__wavelinkUserWantsPause = false;
    if (isStreamMode()) return;
    var meta = (navigator && navigator.mediaSession) ? navigator.mediaSession.metadata : null;
    var art = (meta && meta.artwork && meta.artwork.length > 0) ? meta.artwork[meta.artwork.length - 1].src : '';
    postPlaybackUpdate(true, meta ? meta.title : 'WaveLink Audio', meta ? meta.artist : 'Đang phát âm thanh', art, 0, 0);
  }, true);
})();
true;
`;

function parseOAuthCallbackUrl(callbackUrl: string): {
  accessToken?: string;
  credential?: string;
  state?: string;
  error?: string;
} | null {
  try {
    const hashIdx = callbackUrl.indexOf('#');
    const queryIdx = callbackUrl.indexOf('?');
    const raw =
      hashIdx !== -1
        ? callbackUrl.slice(hashIdx + 1)
        : queryIdx !== -1
          ? callbackUrl.slice(queryIdx + 1)
          : '';
    if (!raw) return null;
    const params: Record<string, string> = {};
    for (const part of raw.split('&')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const k = decodeURIComponent(part.slice(0, eqIdx));
      const v = decodeURIComponent(part.slice(eqIdx + 1).replace(/\+/g, ' '));
      if (k) params[k] = v;
    }
    if (!params.access_token && !params.id_token && !params.error) {
      return null;
    }
    return {
      accessToken: params.access_token,
      credential: params.id_token,
      state: params.state,
      error: params.error,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const systemColorScheme = useColorScheme();
  const webViewRef = useRef<WebView>(null);
  const [webViewKey, setWebViewKey] = useState(0);
  const [canGoBack, setCanGoBack] = useState(false);
  const currentWebUrlRef = useRef(getActiveWebUrl());
  const initialSplashThemeRef = useRef<'light' | 'dark'>(
    systemColorScheme === 'dark' ? 'dark' : 'light'
  );
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(initialSplashThemeRef.current);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [isRecoveringWebView, setIsRecoveringWebView] = useState(false);
  const [loadErrorMessage, setLoadErrorMessage] = useState(
    'Không thể kết nối tới WaveLink. Vui lòng kiểm tra Wi-Fi hoặc dữ liệu di động.'
  );
  const pendingOAuthPayloadRef = useRef<{
    accessToken?: string;
    credential?: string;
    state?: string;
    error?: string;
  } | null>(null);
  const webReadyRef = useRef(false);
  const wasPlayingBeforeCrashRef = useRef(false);

  // Hiệu ứng Fade + Scale giống hệt PWA vector splash (chạy native driver mượt 60fps)
  const splashFadeAnim = useRef(new Animated.Value(1)).current;
  const splashExitScale = useRef(new Animated.Value(1)).current;
  const wordmarkOpacity = useRef(new Animated.Value(0)).current;
  const wordmarkTranslateY = useRef(new Animated.Value(10)).current;
  const eqAnim1 = useRef(new Animated.Value(0.55)).current;
  const eqAnim2 = useRef(new Animated.Value(1)).current;
  const eqAnim3 = useRef(new Animated.Value(0.65)).current;
  const [showSplash, setShowSplash] = useState(true);
  const splashDismissedRef = useRef(false);
  const splashShownAtRef = useRef(Date.now());
  const splashDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasCheckedPermissionsRef = useRef(false);

  const [currentTrack, setCurrentTrack] = useState<MediaMetadata>({
    title: 'WaveLink Audio',
    artist: 'Sẵn sàng phát',
    artwork: '',
    duration: 0,
    currentTime: 0,
    isPlaying: false,
  });
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;
  const hasStartedServiceRef = useRef(false);
  const lastMetadataKeyRef = useRef('');
  const lastBackPressRef = useRef(0);

  const [showBatteryModal, setShowBatteryModal] = useState(false);
  const activeSystemTheme = showSplash ? initialSplashThemeRef.current : themeMode;
  const palette = THEME_PALETTE[themeMode];
  const splashPalette = THEME_PALETTE[initialSplashThemeRef.current];

  const runSplashExit = useCallback(() => {
    if (splashDismissedRef.current) return;
    splashDismissedRef.current = true;
    if (splashDismissTimerRef.current) {
      clearTimeout(splashDismissTimerRef.current);
      splashDismissTimerRef.current = null;
    }
    Animated.parallel([
      Animated.timing(splashFadeAnim, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(splashExitScale, {
        toValue: 1.03,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      setShowSplash(false);
    });
  }, [splashFadeAnim, splashExitScale]);

  const scheduleDismissSplash = useCallback(
    (immediate = false, settleDelayMs = 0) => {
      if (splashDismissedRef.current) return;
      if (immediate) {
        runSplashExit();
        return;
      }
      const elapsed = Date.now() - splashShownAtRef.current;
      const minWait = Math.max(0, 650 - elapsed);
      const waitMs = Math.max(minWait, settleDelayMs);
      if (splashDismissTimerRef.current) {
        clearTimeout(splashDismissTimerRef.current);
      }
      splashDismissTimerRef.current = setTimeout(() => {
        runSplashExit();
      }, waitMs);
    },
    [runSplashExit]
  );

  // Đồng bộ StatusBar & NavigationBar Android theo theme PWA (chỉ đổi màu sau khi intro đóng để tránh nháy màu giữa chừng)
  useEffect(() => {
    MediaPlayback.setSystemTheme(activeSystemTheme === 'dark');
  }, [activeSystemTheme]);

  // Animation chữ & 3 thanh equalizer giống #wl-vector-splash của PWA + fallback timeout 3.8s
  useEffect(() => {
    if (!showSplash) return;
    const easePulse = Easing.inOut(Easing.ease);
    const wordmarkIntro = Animated.parallel([
      Animated.timing(wordmarkOpacity, {
        toValue: 1,
        duration: 280,
        delay: 80,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(wordmarkTranslateY, {
        toValue: 0,
        duration: 280,
        delay: 80,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    const makePulse = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 420, easing: easePulse, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.45, duration: 420, easing: easePulse, useNativeDriver: true }),
        ])
      );
    const a1 = makePulse(eqAnim1, 0);
    const a2 = makePulse(eqAnim2, 120);
    const a3 = makePulse(eqAnim3, 240);
    wordmarkIntro.start();
    a1.start();
    a2.start();
    a3.start();
    const safetyTimer = setTimeout(() => scheduleDismissSplash(true), 3800);
    return () => {
      clearTimeout(safetyTimer);
      if (splashDismissTimerRef.current) {
        clearTimeout(splashDismissTimerRef.current);
        splashDismissTimerRef.current = null;
      }
      wordmarkIntro.stop();
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [showSplash, wordmarkOpacity, wordmarkTranslateY, eqAnim1, eqAnim2, eqAnim3, scheduleDismissSplash]);

  // Chỉ xin quyền Notification & kiểm tra tối ưu pin SAU KHI intro splash đã kết thúc mượt mà
  useEffect(() => {
    if (showSplash || hasCheckedPermissionsRef.current) return;
    hasCheckedPermissionsRef.current = true;
    const timer = setTimeout(() => {
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
      }

      Promise.all([
        MediaPlayback.isBatteryOptimizationIgnored(),
        MediaPlayback.hasDismissedBatteryPrompt(),
      ]).then(([ignored, dismissed]) => {
        if (!ignored && !dismissed) {
          setShowBatteryModal(true);
        }
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [showSplash]);

  // Theo dõi AppState & khóa zoom WebView
  useEffect(() => {
    MediaPlayback.lockWebViewZoom();

    const handleAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        if (webViewRef.current) {
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("backgroundTransition"); window.__wavelinkMobileDispatch("flushProgress"); } true;'
          );
        }
        MediaPlayback.flushWebViewStorage();
        const track = currentTrackRef.current;
        if (track.isPlaying) {
          if (!hasStartedServiceRef.current) {
            MediaPlayback.startService(track);
            hasStartedServiceRef.current = true;
          } else {
            MediaPlayback.updateState(
              true,
              track.currentTime || 0,
              track.duration || 0,
              track.playbackSpeed || 1.0
            );
          }
        }
      } else if (nextState === 'active') {
        MediaPlayback.lockWebViewZoom();
        if (webViewRef.current) {
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("foregroundResume"); } true;'
          );
        }
        MediaPlayback.isBatteryOptimizationIgnored().then((ignored) => {
          if (ignored) {
            setShowBatteryModal(false);
          }
        });
      }
    };

    const appStateSub = AppState.addEventListener('change', handleAppStateChange);
    return () => appStateSub.remove();
  }, []);

  // Lắng nghe các action từ Android Media Notification
  useEffect(() => {
    const subscription = MediaPlayback.addMediaActionListener((event: MediaActionEvent) => {
      if (!webViewRef.current) return;

      switch (event.action) {
        case 'play':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("play"); } else if (window.__wavelinkControl) { window.__wavelinkControl.play(); } true;'
          );
          break;
        case 'pause':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("pause"); } else if (window.__wavelinkControl) { window.__wavelinkControl.pause(); } true;'
          );
          break;
        case 'next':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("next"); } else if (window.__wavelinkControl) { window.__wavelinkControl.next(); } true;'
          );
          break;
        case 'previous':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("prev"); } else if (window.__wavelinkControl) { window.__wavelinkControl.previous(); } true;'
          );
          break;
        case 'seek': {
          const seekPos = Number(event.value || 0);
          webViewRef.current.injectJavaScript(
            `if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("seekTo", ${seekPos}); } else if (window.__wavelinkControl) { window.__wavelinkControl.seekTo(${seekPos}); } true;`
          );
          break;
        }
        case 'rewind': {
          const delta = Number(event.value || 15);
          webViewRef.current.injectJavaScript(
            `if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("rewind", ${delta}); } else if (window.__wavelinkControl) { window.__wavelinkControl.rewind(${delta}); } true;`
          );
          break;
        }
        case 'forward': {
          const delta = Number(event.value || 30);
          webViewRef.current.injectJavaScript(
            `if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("forward", ${delta}); } else if (window.__wavelinkControl) { window.__wavelinkControl.forward(${delta}); } true;`
          );
          break;
        }
        case 'stop':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("pause"); } else if (window.__wavelinkControl) { window.__wavelinkControl.pause(); } true;'
          );
          MediaPlayback.stopService();
          hasStartedServiceRef.current = false;
          break;
        case 'keepAliveTick':
          webViewRef.current.injectJavaScript(
            'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("keepAliveTick"); } true;'
          );
          break;
      }
    });

    return () => subscription.remove();
  }, []);

  // Nút Back vật lý: quay lại trang trước -> hoặc thu nền nếu đang phát audio -> hoặc nhấn 2 lần để thoát
  useEffect(() => {
    const onBackPress = () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      if (currentTrackRef.current.isPlaying) {
        MediaPlayback.moveTaskToBackground();
        return true;
      }
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        return false;
      }
      lastBackPressRef.current = now;
      if (Platform.OS === 'android') {
        ToastAndroid.show('Nhấn quay lại lần nữa để thoát WaveLink', ToastAndroid.SHORT);
      }
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => backHandler.remove();
  }, [canGoBack]);

  const injectOAuthPayloadToWebView = useCallback(
    (payload: { accessToken?: string; credential?: string; state?: string; error?: string }) => {
      if (!webViewRef.current) return false;
      const serialized = JSON.stringify(payload);
      webViewRef.current.injectJavaScript(`
        (function() {
          var payload = ${serialized};
          var tries = 0;
          function dispatchNow() {
            if (window.__wavelinkMobileDispatch) {
              window.__wavelinkMobileDispatch('googleOAuthCallback', payload);
              return;
            }
            if (tries++ < 25) {
              setTimeout(dispatchNow, 200);
            }
          }
          dispatchNow();
        })();
        true;
      `);
      MediaPlayback.flushWebViewStorage();
      return true;
    },
    []
  );

  const handleOAuthDeepLinkUrl = useCallback(
    (url: string | null) => {
      if (!url) return;
      const parsed = parseOAuthCallbackUrl(url);
      if (!parsed) return;
      if (webViewRef.current && webReadyRef.current) {
        injectOAuthPayloadToWebView(parsed);
        pendingOAuthPayloadRef.current = null;
      } else {
        pendingOAuthPayloadRef.current = parsed;
      }
    },
    [injectOAuthPayloadToWebView]
  );

  const runNativeGoogleSignIn = useCallback(
    async (clientId: string, mode: 'login' | 'link' = 'login') => {
      const state = mode === 'link' ? 'wavelink_mobile_link' : 'wavelink_mobile_login';
      const resolvedClientId = clientId || DEFAULT_GOOGLE_CLIENT_ID;
      const result = await MediaPlayback.signInWithGoogleNative(resolvedClientId);

      const oauthPayload =
        result.status === 'success' && result.idToken
          ? { credential: result.idToken, state }
          : result.status === 'cancelled'
            ? { error: 'cancelled', state }
            : {
                error: result.message || 'Không thể mở bộ chọn tài khoản Google trên máy',
                state,
              };

      if (webViewRef.current && webReadyRef.current) {
        injectOAuthPayloadToWebView(oauthPayload);
        pendingOAuthPayloadRef.current = null;
      } else {
        pendingOAuthPayloadRef.current = oauthPayload;
      }
    },
    [injectOAuthPayloadToWebView]
  );

  useEffect(() => {
    void MediaPlayback.consumePendingOAuthCallback().then((pendingUrl) => {
      if (pendingUrl) {
        handleOAuthDeepLinkUrl(pendingUrl);
      }
    });
    const oauthSub = MediaPlayback.addOAuthCallbackListener((url) => {
      handleOAuthDeepLinkUrl(url);
    });
    return () => oauthSub.remove();
  }, [handleOAuthDeepLinkUrl]);

  // Nhận thông điệp từ WaveLink Web (Playback + Theme Sync + Google OAuth + Blank-Screen Guard)
  const handleWebMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (!data || !data.type) return;

      if (data.type === 'WAVELINK_APP_READY') {
        webReadyRef.current = true;
        setHasLoadError(false);
        setIsRecoveringWebView(false);
        if (pendingOAuthPayloadRef.current) {
          injectOAuthPayloadToWebView(pendingOAuthPayloadRef.current);
          pendingOAuthPayloadRef.current = null;
        }
        if (wasPlayingBeforeCrashRef.current) {
          wasPlayingBeforeCrashRef.current = false;
          setTimeout(() => {
            webViewRef.current?.injectJavaScript(
              'if (window.__wavelinkMobileDispatch) { window.__wavelinkMobileDispatch("autoRecoverPlayback"); } true;'
            );
          }, 800);
        }
        scheduleDismissSplash(false, 0);
        return;
      }

      if (data.type === 'WAVELINK_GOOGLE_OAUTH_START') {
        const clientId =
          typeof data.payload?.clientId === 'string' && data.payload.clientId.trim()
            ? data.payload.clientId.trim()
            : DEFAULT_GOOGLE_CLIENT_ID;
        const mode: 'login' | 'link' = data.payload?.mode === 'link' ? 'link' : 'login';
        void runNativeGoogleSignIn(clientId, mode);
        return;
      }

      if (data.type === 'WAVELINK_BLANK_SCREEN') {
        setHasLoadError(false);
        setIsRecoveringWebView(true);
        webReadyRef.current = false;
        setWebViewKey((k) => k + 1);
        return;
      }

      if (data.type === 'WAVELINK_THEME_CHANGE') {
        const nextTheme = data.payload?.theme === 'dark' ? 'dark' : 'light';
        setThemeMode(nextTheme);
        return;
      }

      if (data.type === 'WAVELINK_PLAYBACK_STATE') {
        const { isPlaying, title, artist, artwork, duration, currentTime, playbackSpeed } =
          data.payload || {};
        const updatedTrack: MediaMetadata = {
          title: title || 'WaveLink Audio',
          artist: artist || 'Đang phát âm thanh',
          artwork: artwork || '',
          isPlaying: Boolean(isPlaying),
          duration: Number(duration || 0),
          currentTime: Number(currentTime || 0),
          playbackSpeed: Number(playbackSpeed || 1.0),
        };
        setCurrentTrack(updatedTrack);

        const metadataKey = `${updatedTrack.title}|${updatedTrack.artist}|${updatedTrack.artwork}|${updatedTrack.duration}`;

        if (updatedTrack.isPlaying) {
          if (!hasStartedServiceRef.current) {
            MediaPlayback.startService(updatedTrack);
            hasStartedServiceRef.current = true;
            lastMetadataKeyRef.current = metadataKey;
          } else {
            MediaPlayback.updateState(
              updatedTrack.isPlaying,
              updatedTrack.currentTime || 0,
              updatedTrack.duration || 0,
              updatedTrack.playbackSpeed || 1.0
            );
            if (lastMetadataKeyRef.current !== metadataKey) {
              lastMetadataKeyRef.current = metadataKey;
              MediaPlayback.updateMetadata({
                title: updatedTrack.title,
                artist: updatedTrack.artist,
                artwork: updatedTrack.artwork,
                duration: updatedTrack.duration,
              });
            }
          }
        } else if (hasStartedServiceRef.current) {
          MediaPlayback.updateState(
            false,
            updatedTrack.currentTime || 0,
            updatedTrack.duration || 0,
            updatedTrack.playbackSpeed || 1.0
          );
        }
      }
    } catch {
      // Ignore malformed payloads
    }
  };

  const handleLoadEnd = () => {
    MediaPlayback.lockWebViewZoom();
    setHasLoadError(false);
    setIsRecoveringWebView(false);
    if (pendingOAuthPayloadRef.current) {
      injectOAuthPayloadToWebView(pendingOAuthPayloadRef.current);
      pendingOAuthPayloadRef.current = null;
    }
    scheduleDismissSplash(false, webReadyRef.current ? 0 : 140);
  };

  const handleRetryWebView = () => {
    setHasLoadError(false);
    setIsRecoveringWebView(false);
    if (webViewRef.current) {
      webViewRef.current.reload();
    } else {
      setWebViewKey((k) => k + 1);
    }
  };

  const handleResetToHome = () => {
    setHasLoadError(false);
    setIsRecoveringWebView(true);
    webReadyRef.current = false;
    setWebViewKey((k) => k + 1);
  };

  const renderOfflineFallback = () => (
    <View style={[styles.offlineOverlay, { backgroundColor: palette.bg }]}>
      <View
        style={[
          styles.comicCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}
      >
        <View style={[styles.comicBadge, { backgroundColor: palette.yellow }]}>
          <Text style={styles.comicBadgeText}>MẤT KẾT NỐI</Text>
        </View>
        <Image source={WAVELINK_ICON} style={styles.offlineLogo} resizeMode="contain" />
        <Text style={[styles.offlineTitle, { color: palette.ink }]}>
          Không thể tải WaveLink
        </Text>
        <Text style={[styles.offlineSub, { color: palette.sub }]}>{loadErrorMessage}</Text>

        <View style={styles.offlineActions}>
          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.comicBtn, styles.comicBtnYellow]}
            onPress={handleRetryWebView}
          >
            <Text style={styles.comicBtnTextDark}>Thử lại</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.comicBtn, { backgroundColor: palette.card, borderColor: palette.border }]}
            onPress={handleResetToHome}
          >
            <Text style={[styles.comicBtnText, { color: palette.ink }]}>Về Trang chủ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: showSplash ? splashPalette.bg : palette.bg }]}>
      <StatusBar
        barStyle={activeSystemTheme === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={showSplash ? splashPalette.bg : palette.bg}
      />

      <WebView
        key={webViewKey}
        ref={webViewRef}
        source={{ uri: getActiveWebUrl() }}
        style={[styles.webView, { backgroundColor: palette.bg }]}
        injectedJavaScriptBeforeContentLoaded={INJECTED_MEDIA_BRIDGE_SCRIPT}
        onMessage={handleWebMessage}
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url || '';
          if (!url || url === 'about:blank') return true;
          if (/^https?:\/\/accounts\.google\.com\/(?:o\/oauth2|v3\/signin|ServiceLogin)/i.test(url)) {
            const mode: 'login' | 'link' = /state=wavelink_(?:mobile|web)_link/i.test(url)
              ? 'link'
              : 'login';
            void runNativeGoogleSignIn(DEFAULT_GOOGLE_CLIENT_ID, mode);
            return false;
          }
          if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch|youtu\.be\/)/i.test(url)) {
            Linking.openURL(url).catch(() => {});
            return false;
          }
          if (!/^https?:\/\//i.test(url)) {
            Linking.openURL(url).catch(() => {});
            return false;
          }
          return true;
        }}
        onNavigationStateChange={(navState: WebViewNavigation) => {
          setCanGoBack(navState.canGoBack);
          if (navState.url && navState.url !== 'about:blank') {
            currentWebUrlRef.current = navState.url;
          }
        }}
        onLoadStart={() => {
          MediaPlayback.lockWebViewZoom();
        }}
        onLoadEnd={handleLoadEnd}
        onError={(syntheticEvent) => {
          const desc = syntheticEvent.nativeEvent?.description;
          const failingUrl = syntheticEvent.nativeEvent?.url;
          const isMainDoc =
            !failingUrl ||
            failingUrl === currentWebUrlRef.current ||
            failingUrl.startsWith(getActiveWebUrl());
          if (!isMainDoc) return;
          if (desc) {
            setLoadErrorMessage(`Lỗi mạng: ${desc}`);
          }
          setIsRecoveringWebView(false);
          setHasLoadError(true);
          scheduleDismissSplash(true);
        }}
        onHttpError={(syntheticEvent) => {
          const status = syntheticEvent.nativeEvent?.statusCode ?? 0;
          const failingUrl = syntheticEvent.nativeEvent?.url || '';
          const appOrigin = getActiveWebUrl().replace(/\/+$/, '');
          const isMainDoc =
            !failingUrl ||
            failingUrl === currentWebUrlRef.current ||
            (failingUrl.startsWith(appOrigin) && !failingUrl.includes('/api/'));
          if (status >= 502 && isMainDoc) {
            setLoadErrorMessage(
              `Máy chủ tạm thời gián đoạn (HTTP ${status}). Vui lòng thử lại.`
            );
            setIsRecoveringWebView(false);
            setHasLoadError(true);
            scheduleDismissSplash(true);
          }
        }}
        renderError={() => renderOfflineFallback()}
        onRenderProcessGone={() => {
          if (currentTrackRef.current.isPlaying) {
            wasPlayingBeforeCrashRef.current = true;
          }
          setIsRecoveringWebView(true);
          webReadyRef.current = false;
          setWebViewKey((k) => k + 1);
        }}
        pullToRefreshEnabled={true}
        cacheEnabled={true}
        cacheMode="LOAD_DEFAULT"
        domStorageEnabled={true}
        databaseEnabled={true}
        sharedCookiesEnabled={true}
        thirdPartyCookiesEnabled={true}
        javaScriptEnabled={true}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        allowFileAccess={true}
        mixedContentMode="always"
        setSupportMultipleWindows={false}
        setBuiltInZoomControls={false}
        setDisplayZoomControls={false}
        scalesPageToFit={true}
        bounces={false}
        androidLayerType="hardware"
        androidHardwareAccelerationDisabled={false}
        overScrollMode="never"
        userAgent={CHROME_MOBILE_USER_AGENT}
      />

      {hasLoadError && renderOfflineFallback()}

      {!hasLoadError && isRecoveringWebView && !showSplash && (
        <View style={[styles.offlineOverlay, { backgroundColor: palette.bg }]}>
          <View
            style={[
              styles.comicCard,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            <Image source={WAVELINK_ICON} style={styles.offlineLogo} resizeMode="contain" />
            <Text style={[styles.offlineTitle, { color: palette.ink }]}>
              Đang tải lại giao diện...
            </Text>
            <Text style={[styles.offlineSub, { color: palette.sub }]}>
              WaveLink đang khôi phục trang để tránh màn hình trắng.
            </Text>
          </View>
        </View>
      )}

      {/* Modal nhắc tối ưu pin theo phong cách Comic PWA (chỉ hiện 1 lần nếu cần) */}
      <Modal
        visible={showBatteryModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          MediaPlayback.setDismissedBatteryPrompt(true);
          setShowBatteryModal(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.comicCard,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            <View style={[styles.comicBadge, { backgroundColor: palette.yellow }]}>
              <Text style={styles.comicBadgeText}>PHÁT NỀN TẮT MÀN HÌNH</Text>
            </View>
            <Text style={[styles.modalTitle, { color: palette.ink }]}>
              Không giới hạn pin cho WaveLink
            </Text>
            <Text style={[styles.modalDesc, { color: palette.sub }]}>
              Để Android không tự ngắt audio khi khóa màn hình hoặc nghe xuyên đêm, hãy cho phép WaveLink chạy nền không giới hạn pin.
            </Text>
            <View style={styles.offlineActions}>
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.comicBtn, styles.comicBtnYellow]}
                onPress={() => {
                  MediaPlayback.setDismissedBatteryPrompt(true);
                  setShowBatteryModal(false);
                  void MediaPlayback.requestIgnoreBatteryOptimizations();
                }}
              >
                <Text style={styles.comicBtnTextDark}>Bật ngay</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.85}
                style={[
                  styles.comicBtn,
                  { backgroundColor: palette.card, borderColor: palette.border },
                ]}
                onPress={() => {
                  MediaPlayback.setDismissedBatteryPrompt(true);
                  setShowBatteryModal(false);
                }}
              >
                <Text style={[styles.comicBtnText, { color: palette.ink }]}>Để sau</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Splash Screen đồng bộ giao diện #wl-vector-splash của PWA */}
      {showSplash && (
        <Animated.View
          style={[
            styles.splashContainer,
            {
              backgroundColor: splashPalette.bg,
              opacity: splashFadeAnim,
              transform: [{ scale: splashExitScale }],
            },
          ]}
          pointerEvents="none"
        >
          <View style={styles.splashLogoWrap}>
            <Image source={WAVELINK_ICON} style={styles.splashIconImg} resizeMode="contain" />
          </View>
          <Animated.View
            style={[
              styles.splashWordmark,
              {
                opacity: wordmarkOpacity,
                transform: [{ translateY: wordmarkTranslateY }],
              },
            ]}
          >
            <Text style={[styles.splashTitle, { color: splashPalette.ink }]}>
              WAVE<Text style={{ color: splashPalette.accentBlue }}>LINK</Text>
            </Text>
            <Text style={[styles.splashSubtitle, { color: splashPalette.sub }]}>
              Audio · Podcast · Tắt màn hình
            </Text>
          </Animated.View>
          <Animated.View
            style={[
              styles.splashBars,
              {
                opacity: wordmarkOpacity,
                transform: [{ translateY: wordmarkTranslateY }],
              },
            ]}
          >
            <Animated.View
              style={[
                styles.splashBar,
                { backgroundColor: splashPalette.ink, borderColor: splashPalette.border },
                { transform: [{ scaleY: eqAnim1 }] },
              ]}
            />
            <Animated.View
              style={[
                styles.splashBar,
                styles.splashBarMid,
                { backgroundColor: splashPalette.yellow, borderColor: '#111113' },
                { transform: [{ scaleY: eqAnim2 }] },
              ]}
            />
            <Animated.View
              style={[
                styles.splashBar,
                styles.splashBarShort,
                { backgroundColor: splashPalette.accentBlue, borderColor: '#111113' },
                { transform: [{ scaleY: eqAnim3 }] },
              ]}
            />
          </Animated.View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
  splashContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
    zIndex: 999,
  },
  splashLogoWrap: {
    width: 92,
    height: 92,
    justifyContent: 'center',
    alignItems: 'center',
  },
  splashIconImg: {
    width: 92,
    height: 92,
  },
  splashWordmark: {
    alignItems: 'center',
    gap: 4,
  },
  splashTitle: {
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  splashSubtitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  splashBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    height: 16,
    marginTop: 2,
  },
  splashBar: {
    width: 5,
    height: 12,
    borderRadius: 99,
    borderWidth: 1,
  },
  splashBarMid: {
    height: 16,
  },
  splashBarShort: {
    height: 10,
  },
  offlineOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 900,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 17, 19, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  comicCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 18,
    borderWidth: 2.5,
    padding: 20,
    alignItems: 'center',
    gap: 10,
    shadowColor: '#111113',
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 6,
  },
  comicBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#111113',
  },
  comicBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#111113',
    letterSpacing: 0.5,
  },
  offlineLogo: {
    width: 68,
    height: 68,
    marginTop: 4,
  },
  offlineTitle: {
    fontSize: 18,
    fontWeight: '900',
    textAlign: 'center',
  },
  offlineSub: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 19,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '900',
    textAlign: 'center',
    marginTop: 4,
  },
  modalDesc: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 19,
  },
  offlineActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    width: '100%',
  },
  comicBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#111113',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#111113',
    shadowOffset: { width: 2, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  comicBtnYellow: {
    backgroundColor: '#FFE600',
  },
  comicBtnTextDark: {
    color: '#111113',
    fontSize: 13,
    fontWeight: '900',
  },
  comicBtnText: {
    fontSize: 13,
    fontWeight: '800',
  },
});
