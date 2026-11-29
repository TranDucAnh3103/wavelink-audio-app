import { useEffect, useRef, useState } from 'react';

export interface ScrollDirectionState {
  scrollY: number;
  isScrollingDown: boolean;
  showScrollTop: boolean;
}

/**
 * Tracks window scroll position and direction with rAF throttling so fixed top/bottom
 * bars can smoothly hide on scroll down, reveal on scroll up, and toggle Back-to-Top UI.
 */
export function useScrollDirection(resetKey?: string): ScrollDirectionState {
  const [state, setState] = useState<ScrollDirectionState>({
    scrollY: 0,
    isScrollingDown: false,
    showScrollTop: false,
  });
  const lastYRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initialY = Math.max(0, window.scrollY || 0);
    lastYRef.current = initialY;
    setState({
      scrollY: initialY,
      isScrollingDown: false,
      showScrollTop: initialY > 240,
    });
  }, [resetKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      rafRef.current = null;
      const currentY = Math.max(0, window.scrollY || document.documentElement?.scrollTop || 0);
      const delta = currentY - lastYRef.current;

      setState((prev) => {
        let nextDown = prev.isScrollingDown;
        if (currentY <= 32) {
          nextDown = false;
        } else if (delta > 10 && currentY > 56) {
          nextDown = true;
        } else if (delta < -6) {
          nextDown = false;
        }
        const nextShowTop = currentY > 240;

        if (
          prev.isScrollingDown === nextDown &&
          prev.showScrollTop === nextShowTop &&
          Math.abs(prev.scrollY - currentY) < 4
        ) {
          return prev;
        }
        return {
          scrollY: currentY,
          isScrollingDown: nextDown,
          showScrollTop: nextShowTop,
        };
      });

      if (Math.abs(delta) >= 4 || currentY <= 32) {
        lastYRef.current = currentY;
      }
    };

    const onScroll = () => {
      if (typeof window.requestAnimationFrame === 'function') {
        if (rafRef.current !== null) return;
        let ranSync = false;
        const handle = window.requestAnimationFrame(() => {
          ranSync = true;
          update();
        });
        rafRef.current = ranSync ? null : handle;
      } else {
        update();
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafRef.current !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return state;
}
