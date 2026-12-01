/**
 * WaveLink Service Worker v2.0
 * - Xử lý thông báo ngoài ứng dụng khi ứng dụng đóng hoặc chạy nền
 * - Audio keepalive: nhận heartbeat ping từ app để giữ SW alive khi background
 * - Cache API assets để app load nhanh hơn khi mạng chậm
 */

const CACHE_NAME = 'wavelink-v2.6';
const AUDIO_KEEPALIVE_CHANNEL = 'wavelink-audio-keepalive';
const MAX_RUNTIME_CACHE_ENTRIES = 60;

const PRECACHE_ASSETS = [
  '/',
  '/manifest.json',
  '/silence.mp3',
  '/favicon.svg',
  '/icon-192.png',
  '/wavelink-icon.png',
  '/maskable-icon-192.png',
  '/maskable-icon-512.png',
  '/apple-touch-icon.png',
];

const PRECACHE_PATH_SET = new Set(PRECACHE_ASSETS);

async function trimRuntimeCache(cache) {
  const keys = await cache.keys();
  const runtimeKeys = keys.filter((req) => {
    try {
      return !PRECACHE_PATH_SET.has(new URL(req.url).pathname);
    } catch {
      return true;
    }
  });
  const overflow = runtimeKeys.length - MAX_RUNTIME_CACHE_ENTRIES;
  if (overflow > 0) {
    await Promise.all(runtimeKeys.slice(0, overflow).map((req) => cache.delete(req)));
  }
}

// ─── Install & Activate ────────────────────────────────────────────────────

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.debug('SW precache partial fail:', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      // Xóa cache cũ
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      ),
    ])
  );
});

// ─── Fetch: Cache chiến lược tối ưu cho Next.js / Vite PWA ─────────────────

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Chỉ xử lý http(s) cùng origin
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;

  // Bỏ qua API, stream media (206 Range), HMR dev websocket/endpoint
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/stream/') ||
    url.pathname.startsWith('/_next/webpack-hmr') ||
    request.headers.has('range')
  ) {
    return;
  }

  // Immutable content-hashed bundles: Cache-First để PWA mở lại siêu nhanh
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkResponse = await fetch(request);
        if (networkResponse.ok && networkResponse.status === 200 && networkResponse.type === 'basic') {
          await cache.put(request, networkResponse.clone());
          trimRuntimeCache(cache).catch(() => {});
        }
        return networkResponse;
      })
    );
    return;
  }

  // Navigation requests: Network-First, chỉ cache root shell '/' để tránh chunk manifest cũ
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const networkResponse = await fetch(request);
          if (
            url.pathname === '/' &&
            networkResponse.ok &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            cache.put('/', networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const exact = await cache.match(request);
          if (exact) return exact;
          const rootFallback = await cache.match('/');
          if (rootFallback) return rootFallback;
          throw new Error('Offline and no cached shell available');
        }
      })
    );
    return;
  }

  // Static public files (icons, manifest, silence.mp3, ...): Network-First với cache fallback
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok && networkResponse.status === 200 && networkResponse.type === 'basic') {
          await cache.put(request, networkResponse.clone());
          trimRuntimeCache(cache).catch(() => {});
        }
        return networkResponse;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw new Error('Network error and no cache available');
      }
    })
  );
});

// ─── Message Handler ────────────────────────────────────────────────────────

self.addEventListener('message', (event) => {
  if (!event.data) return;

  // Hiển thị thông báo OS từ app
  if (event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options } = event.data;
    event.waitUntil(
      self.registration.showNotification(title, {
        icon: '/wavelink-icon.png',
        badge: '/wavelink-icon.png',
        tag: 'wavelink-notification',
        renotify: false,
        ...options,
      })
    );
    return;
  }

  // Audio keepalive heartbeat từ backgroundAudioKeeper
  // SW phản hồi lại để confirm vẫn active, giúp Android biết có audio session đang chạy
  if (event.data.type === 'AUDIO_KEEPALIVE') {
    // Phản hồi về client để xác nhận SW vẫn alive
    event.source?.postMessage({
      type: 'AUDIO_KEEPALIVE_ACK',
      timestamp: Date.now(),
    });
    return;
  }

  // Lệnh skip waiting (force update SW)
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
});

// ─── Notification Click ────────────────────────────────────────────────────

function normalizeAppPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '/notifications';
  var target = rawUrl.trim();
  if (target.startsWith('/#/')) target = target.slice(2);
  else if (target.startsWith('#/')) target = target.slice(1);
  var match = target.match(/^\/player\?(?:audioId|id)=(\d+)/i);
  if (match) return '/player/' + match[1];
  return target || '/notifications';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = normalizeAppPath(event.notification.data && event.notification.data.url);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Nếu đã có cửa sổ WaveLink đang mở, focus và điều hướng
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          if ('navigate' in client && targetUrl) {
            client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      // Nếu chưa có cửa sổ nào đang mở, mở tab mới
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// ─── Web Push ──────────────────────────────────────────────────────────────

self.addEventListener('push', (event) => {
  let payload = {
    title: 'WaveLink - Thông Báo Mới 🎧',
    body: 'Có nội dung và tập truyện mới trên WaveLink!',
    url: '/notifications',
    tag: 'wavelink-push-notification',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/wavelink-icon.png',
      badge: '/wavelink-icon.png',
      tag: payload.tag,
      data: { url: payload.url },
      renotify: false,
    })
  );
});
