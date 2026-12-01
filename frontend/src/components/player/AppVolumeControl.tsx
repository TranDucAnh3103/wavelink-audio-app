'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { usePlayerStore } from '@/stores/playerStore';
import { useShallow } from 'zustand/react/shallow';

export interface VolumeTheme {
  tier: 'muted' | 'low' | 'medium' | 'high';
  fillColor: string;
  buttonClass: string;
  badgeClass: string;
}

export function getVolumeTheme(percent: number, isMuted = false): VolumeTheme {
  if (isMuted || percent <= 0) {
    return {
      tier: 'muted',
      fillColor: '#E63946',
      buttonClass: 'bg-[#E63946]/15 text-[#E63946] border-[#E63946]',
      badgeClass: 'bg-[#E63946] text-white border-[#111113]',
    };
  }
  if (percent < 40) {
    return {
      tier: 'low',
      fillColor: '#2A9D8F',
      buttonClass: 'bg-[#2A9D8F]/15 text-[#0F766E] dark:text-[#2DD4BF] border-[#2A9D8F]',
      badgeClass: 'bg-[#2A9D8F] text-white border-[#111113]',
    };
  }
  if (percent < 80) {
    return {
      tier: 'medium',
      fillColor: '#3A86FF',
      buttonClass: 'bg-[#3A86FF]/15 text-[#1D4ED8] dark:text-[#60A5FA] border-[#3A86FF]',
      badgeClass: 'bg-[#3A86FF] text-white border-[#111113]',
    };
  }
  return {
    tier: 'high',
    fillColor: '#EAB308',
    buttonClass: 'bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm',
    badgeClass: 'bg-[#FFE600] text-[#111113] border-[#111113]',
  };
}

const LONG_PRESS_MS = 160;
const DRAG_ACTIVATE_PX = 6;
const SLIDER_TRAVEL_PX = 112;
const HOVER_CLOSE_DELAY_MS = 180;

export const AppVolumeControl: React.FC = () => {
  const { volume = 1, isMuted = false, setVolume, toggleMute } = usePlayerStore(
    useShallow((s) => ({
      volume: typeof s?.volume === 'number' ? s.volume : 1,
      isMuted: Boolean(s?.isMuted),
      setVolume: s?.setVolume,
      toggleMute: s?.toggleMute,
    }))
  );

  const sliderId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pointerSessionRef = useRef<{
    active: boolean;
    pointerType: string;
    startY: number;
    startVolume: number;
    didDrag: boolean;
    longPressed: boolean;
  }>({
    active: false,
    pointerType: 'mouse',
    startY: 0,
    startVolume: 1,
    didDrag: false,
    longPressed: false,
  });

  const [isOpen, setIsOpen] = useState(false);

  const effectivePercent = isMuted ? 0 : Math.round(Math.max(0, Math.min(1, volume)) * 100);
  const theme = getVolumeTheme(effectivePercent, isMuted);

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Sync CSS custom properties for cross-browser vertical fill accuracy
  useEffect(() => {
    const el = sliderRef.current;
    if (!el) return;
    el.style.setProperty('--attr-min', '0');
    el.style.setProperty('--attr-max', '100');
    el.style.setProperty('--control-value', String(effectivePercent));
    el.style.setProperty('--slider-fill-color', theme.fillColor);
  }, [effectivePercent, theme.fillColor, isOpen]);

  // Dismiss on Escape or outside click/tap
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      clearHoverCloseTimer();
      clearLongPressTimer();
    };
  }, []);

  const handleMouseEnter = () => {
    clearHoverCloseTimer();
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    if (pointerSessionRef.current.active && pointerSessionRef.current.didDrag) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setIsOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleTriggerPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    clearHoverCloseTimer();
    clearLongPressTimer();

    const startVol = isMuted ? 0 : volume;
    pointerSessionRef.current = {
      active: true,
      pointerType: e.pointerType || 'mouse',
      startY: e.clientY,
      startVolume: startVol,
      didDrag: false,
      longPressed: false,
    };

    // Press-and-hold (ấn đè) opens the 180° vertical slider directly under the user's finger/cursor
    longPressTimerRef.current = setTimeout(() => {
      if (pointerSessionRef.current.active) {
        pointerSessionRef.current.longPressed = true;
        setIsOpen(true);
      }
    }, LONG_PRESS_MS);

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      const session = pointerSessionRef.current;
      if (!session.active) return;

      const deltaY = session.startY - moveEvent.clientY;
      if (!session.didDrag && Math.abs(deltaY) >= DRAG_ACTIVATE_PX) {
        session.didDrag = true;
        clearLongPressTimer();
        setIsOpen(true);
      }

      if (session.didDrag) {
        // Dragging UP increases volume; dragging DOWN decreases volume
        const nextVol = Math.max(0, Math.min(1, session.startVolume + deltaY / SLIDER_TRAVEL_PX));
        setVolume?.(Math.round(nextVol * 100) / 100);
      }
    };

    const cleanup = () => {
      clearLongPressTimer();
      pointerSessionRef.current.active = false;
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };

    const onWindowPointerUp = () => {
      cleanup();
    };

    const onWindowPointerCancel = () => {
      cleanup();
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
  };

  const handleTriggerClick = () => {
    const session = pointerSessionRef.current;
    // Ignore trailing click after press-hold/drag gesture
    if (session.didDrag || session.longPressed) {
      session.didDrag = false;
      session.longPressed = false;
      return;
    }

    if (session.pointerType !== 'mouse') {
      // Touch tap toggles the vertical slider popover cleanly
      setIsOpen((prev) => !prev);
      return;
    }

    // Mouse click (while hovered or focused) toggles mute cleanly and keeps control visible
    toggleMute?.();
    setIsOpen(true);
  };

  const SpeakerIcon =
    effectivePercent === 0 ? VolumeX : effectivePercent < 50 ? Volume1 : Volume2;

  return (
    <div
      ref={wrapperRef}
      data-testid="app-volume-control"
      data-volume-tier={theme.tier}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative inline-flex items-center shrink-0"
    >
      <button
        type="button"
        data-testid="volume-trigger-btn"
        onPointerDown={handleTriggerPointerDown}
        onClick={handleTriggerClick}
        aria-expanded={isOpen}
        aria-controls={sliderId}
        aria-label={`Âm lượng ứng dụng: ${effectivePercent}% (Ấn đè hoặc di chuột để kéo chỉnh)`}
        title={`Âm lượng app: ${effectivePercent}% (Di chuột hoặc ấn đè kéo lên/xuống)`}
        className={`h-7 px-2 rounded-lg border-2 flex items-center gap-1 text-[11px] font-black transition-colors duration-150 cursor-pointer shrink-0 select-none touch-none whitespace-nowrap tabular-nums ${theme.buttonClass}`}
      >
        <SpeakerIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
        <span>{effectivePercent}%</span>
      </button>

      {isOpen && (
        <div
          data-testid="volume-popover"
          role="group"
          aria-label="Thanh chỉnh âm lượng dọc"
          onMouseEnter={clearHoverCloseTimer}
          className="absolute right-0 top-full mt-2 z-30 origin-top bg-[var(--surface-card)] border-2 border-[var(--border-ink)] rounded-xl shadow-comic px-2.5 py-3 flex flex-col items-center gap-2 min-w-[3.25rem]"
        >
          <span
            data-testid="volume-percent-badge"
            className={`px-1.5 py-0.5 rounded-md border font-mono text-[10px] font-black leading-none tabular-nums transition-colors duration-150 ${theme.badgeClass}`}
          >
            {effectivePercent}%
          </span>

          <div className="relative flex items-center justify-center py-0.5">
            <label htmlFor={sliderId} className="sr-only">
              Âm lượng ứng dụng
            </label>
            <input
              ref={sliderRef}
              id={sliderId}
              data-testid="volume-vertical-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={effectivePercent}
              aria-label="Âm lượng ứng dụng"
              aria-valuetext={`${effectivePercent}%`}
              onChange={(e) => {
                const nextPct = Number(e.target.value);
                if (!Number.isNaN(nextPct)) {
                  setVolume?.(Math.max(0, Math.min(1, nextPct / 100)));
                }
              }}
              className="volume-vertical-slider"
            />
          </div>

          <button
            type="button"
            data-testid="volume-mute-btn"
            onClick={() => toggleMute?.()}
            aria-label={effectivePercent === 0 ? 'Bật lại âm thanh' : 'Tắt tiếng'}
            title={effectivePercent === 0 ? 'Bật lại âm thanh' : 'Tắt tiếng'}
            className={`w-7 h-7 rounded-lg border-2 flex items-center justify-center transition-colors duration-150 cursor-pointer ${theme.buttonClass}`}
          >
            <SpeakerIcon className="w-3.5 h-3.5" strokeWidth={2.5} />
          </button>
        </div>
      )}
    </div>
  );
};
