import React, { useEffect, useLayoutEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/authStore';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { AppRoutes } from '@/router';
import { externalNotificationService } from '@/services/externalNotificationService';
import { primeAudioContextOnFirstGesture } from '@/lib/backgroundAudioKeeper';
import { initMobileBridge } from '@/lib/mobileBridge';
import { registerPwaServiceWorker } from '@/lib/pwa';

export const App: React.FC = () => {
  const { initAuth, hydrateFromCache } = useAuthStore();

  useLayoutEffect(() => {
    // Restore cached user ownership before child MainLayout hydrates last playback session
    hydrateFromCache();
  }, [hydrateFromCache]);

  useEffect(() => {
    const splash = typeof document !== 'undefined' ? document.getElementById('wl-vector-splash') : null;
    if (!splash) return;

    const isStandaloneLaunch = document.documentElement.classList.contains('wavelink-pwa-standalone');
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isStandaloneLaunch || prefersReducedMotion) {
      splash.remove();
      return;
    }

    const bootAt =
      typeof window !== 'undefined' && typeof (window as Window & { __WAVELINK_BOOT_TS__?: number }).__WAVELINK_BOOT_TS__ === 'number'
        ? (window as Window & { __WAVELINK_BOOT_TS__?: number }).__WAVELINK_BOOT_TS__!
        : Date.now();
    const minVisibleMs = 500;
    const remainingMs = Math.max(0, Math.min(minVisibleMs, minVisibleMs - (Date.now() - bootAt)));

    let removeTimer: ReturnType<typeof setTimeout> | null = null;
    const onTransitionEnd = () => {
      splash.removeEventListener('transitionend', onTransitionEnd);
      if (removeTimer) clearTimeout(removeTimer);
      splash.remove();
    };

    const startLeaveTimer = setTimeout(() => {
      splash.addEventListener('transitionend', onTransitionEnd);
      splash.classList.add('is-leaving');
      // Fallback cleanup when transition doesn't run
      removeTimer = setTimeout(onTransitionEnd, 260);
    }, remainingMs);

    return () => {
      clearTimeout(startLeaveTimer);
      if (removeTimer) clearTimeout(removeTimer);
      splash.removeEventListener('transitionend', onTransitionEnd);
    };
  }, []);

  useEffect(() => {
    initAuth();
    registerPwaServiceWorker();
    primeAudioContextOnFirstGesture();
    const cleanup = initMobileBridge();

    let idleHandle: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const startWatcher = () => {
      externalNotificationService.initBackgroundWatcher();
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      idleHandle = (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(startWatcher, { timeout: 2500 });
    } else {
      fallbackTimer = setTimeout(startWatcher, 1500);
    }

    return () => {
      if (idleHandle !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
          idleHandle
        );
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
      }
      cleanup();
    };
  }, [initAuth]);

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};

export default App;
