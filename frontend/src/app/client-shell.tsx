'use client';

import React, { Suspense, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { SidebarNav } from '@/components/layout/SidebarNav';
import { ScrollToTopButton } from '@/components/layout/ScrollToTopButton';
import { AudioEngineHost } from '@/components/layout/AudioEngineHost';
import { MaintenanceOverlay } from '@/components/common/MaintenanceOverlay';
import { GoogleOAuthCallbackHandler } from '@/components/common/GoogleOAuthCallbackHandler';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { ToastContainer } from '@/components/ui/Toast';
import { Loader2 } from 'lucide-react';
import { usePlayerStore } from '@/stores/playerStore';
import { useScrollDirection } from '@/hooks/useScrollDirection';
import { peekLibraryReturnState } from '@/lib/libraryNavigationState';

const MiniPlayer = dynamic(
  () => import('@/components/layout/MiniPlayer').then((m) => m.MiniPlayer),
  { ssr: false }
);

function PageLoadingFallback() {
  return (
    <div className="w-full max-w-6xl mx-auto px-4 md:px-6 min-h-[60vh] flex flex-col items-center justify-center gap-3">
      <div className="w-11 h-11 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm">
        <Loader2 className="w-5 h-5 animate-spin" strokeWidth={2.5} />
      </div>
      <span className="text-xs font-extrabold text-[var(--ink-secondary)]">
        Đang tải dữ liệu...
      </span>
    </div>
  );
}

function ShellBody({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const isAuthPage = pathname === '/login' || pathname === '/register';
  const hasCurrentAudio = usePlayerStore((s) => Boolean(s.currentAudio));
  const { isScrollingDown, showScrollTop } = useScrollDirection(pathname);

  useEffect(() => {
    usePlayerStore.getState().hydrateLastPlaybackSession();
  }, []);

  useEffect(() => {
    if (pathname === '/library' && peekLibraryReturnState()) {
      return;
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, 0);
      } catch {}
    }
  }, [pathname]);

  return (
    <div className="app-shell">
      {!isAuthPage && (
        <>
          <Suspense fallback={null}>
            <SidebarNav />
          </Suspense>
          <Suspense fallback={<div className="h-14 md:h-16" />}>
            <Header />
          </Suspense>
        </>
      )}

      <main
        id="app-main"
        className={`flex-1 flex flex-col relative w-full ${
          isAuthPage
            ? 'pt-4 md:pt-8 justify-center'
            : 'pt-16 md:pt-20 md:pl-[76px] lg:pl-60'
        }`}
      >
        <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<PageLoadingFallback />}>
            {children}
          </Suspense>
        </ErrorBoundary>
      </main>

      {!isAuthPage && hasCurrentAudio && <MiniPlayer />}
      {!isAuthPage && (
        <ScrollToTopButton
          visible={showScrollTop}
          hasCurrentAudio={hasCurrentAudio}
          isNavHidden={isScrollingDown}
        />
      )}
      {!isAuthPage && (
        <Suspense fallback={null}>
          <Footer />
        </Suspense>
      )}

      <AudioEngineHost />
      <GoogleOAuthCallbackHandler />
      <MaintenanceOverlay />
      <ToastContainer />
    </div>
  );
}

export function ClientShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageLoadingFallback />}>
      <ShellBody>{children}</ShellBody>
    </Suspense>
  );
}
