let swRegistrationAttempted = false;

/**
 * Registers /sw.js proactively at app boot so Android Chrome WebAPK installability,
 * offline shell fallback, and AUDIO_KEEPALIVE background pings are ready immediately.
 * Never forces a page reload while audio might be playing.
 */
export function registerPwaServiceWorker(): void {
  if (swRegistrationAttempted) return;
  if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  swRegistrationAttempted = true;
  navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .catch(() => {
      // Non-fatal in environments without HTTPS or local SW disabled
    });
}
