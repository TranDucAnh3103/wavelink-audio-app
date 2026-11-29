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
import { ToastContainer } from '@/components/ui/Toast';
import { usePlayerStore } from '@/stores/playerStore';
import { useScrollDirection } from '@/hooks/useScrollDirection';
import { peekLibraryReturnState } from '@/lib/libraryNavigationState';

const MiniPlayer = dynamic(
  () => import('@/components/layout/MiniPlayer').then((m) => m.MiniPlayer),
  { ssr: false }
);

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
        <Suspense fallback={null}>
          {children}
        </Suspense>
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
      <MaintenanceOverlay />
      <ToastContainer />
    </div>
  );
}

export function ClientShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ShellBody>{children}</ShellBody>
    </Suspense>
  );
}
