'use client';

import React, { useEffect, useRef } from 'react';
import { ArrowUp } from 'lucide-react';

export interface ScrollToTopButtonProps {
  visible: boolean;
  hasCurrentAudio?: boolean;
  isNavHidden?: boolean;
}

/**
 * Floating circular Liquid Glass button at the bottom-right corner that appears
 * once the user scrolls down and smoothly scrolls back to top when tapped.
 */
export const ScrollToTopButton: React.FC<ScrollToTopButtonProps> = React.memo(
  ({ visible, hasCurrentAudio = false, isNavHidden = false }) => {
    const btnRef = useRef<HTMLButtonElement | null>(null);

    // Avoid stranding keyboard focus on a disappearing control when scrolled back to top
    useEffect(() => {
      if (!visible && typeof document !== 'undefined' && btnRef.current === document.activeElement) {
        const mainEl = document.getElementById('app-main');
        if (mainEl && typeof mainEl.focus === 'function') {
          if (!mainEl.hasAttribute('tabindex')) {
            mainEl.setAttribute('tabindex', '-1');
          }
          mainEl.focus({ preventScroll: true });
        } else {
          btnRef.current?.blur();
        }
      }
    }, [visible]);

    const handleScrollToTop = () => {
      if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        window.scrollTo(0, 0);
      }
    };

    const bottomClass = hasCurrentAudio
      ? isNavHidden
        ? 'bottom-[96px] md:bottom-[88px]'
        : 'bottom-[164px] md:bottom-[88px]'
      : isNavHidden
        ? 'bottom-5 md:bottom-6'
        : 'bottom-[84px] md:bottom-6';

    return (
      <button
        ref={btnRef}
        type="button"
        data-testid="scroll-to-top-btn"
        onClick={handleScrollToTop}
        aria-label="Lên đầu trang"
        title="Lên đầu trang"
        tabIndex={visible ? 0 : -1}
        aria-hidden={!visible}
        className={`fixed right-4 md:right-6 z-40 w-11 h-11 rounded-full liquid-glass-circle flex items-center justify-center text-[var(--ink-primary)] hover:bg-[#FFE600] hover:text-[#111113] active:scale-95 transition-[opacity,transform,visibility,bottom,background-color] duration-300 ease-out cursor-pointer ${bottomClass} ${
          visible
            ? 'opacity-100 translate-y-0 scale-100 visible'
            : 'opacity-0 translate-y-3 scale-90 invisible pointer-events-none'
        }`}
      >
        <ArrowUp className="w-5 h-5" strokeWidth={2.5} />
      </button>
    );
  }
);

ScrollToTopButton.displayName = 'ScrollToTopButton';
