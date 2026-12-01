'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { usePlayerStore } from '@/stores/playerStore';
import { useShallow } from 'zustand/react/shallow';

export interface VolumeTheme {
  tier: 'muted' | 'low' | 'medium' | 'high';
  arcColor: string;
  knobBorderColor: string;
  triggerClass: string;
  badgeClass: string;
}

/**
 * Computes calm, low-distraction colors for the outside trigger button
 * and harmonious arc/knob colors for the open 180-degree semicircle dial.
 */
export function getVolumeTheme(percent: number, isMuted = false): VolumeTheme {
  if (isMuted || percent <= 0) {
    return {
      tier: 'muted',
      arcColor: '#E63946',
      knobBorderColor: '#E63946',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/10 dark:border-white/10 text-[#E63946]/75 hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass: 'text-[#E63946] bg-[#E63946]/10 border-[#E63946]/30',
    };
  }
  if (percent < 40) {
    return {
      tier: 'low',
      arcColor: '#2A9D8F',
      knobBorderColor: '#0F766E',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/10 dark:border-white/10 text-[#0F766E]/85 dark:text-[#5EEAD4]/85 hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass: 'text-[#0F766E] dark:text-[#5EEAD4] bg-[#2A9D8F]/10 border-[#2A9D8F]/30',
    };
  }
  if (percent < 80) {
    return {
      tier: 'medium',
      arcColor: '#3A86FF',
      knobBorderColor: '#1D4ED8',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/10 dark:border-white/10 text-[var(--ink-secondary)] hover:text-[#3A86FF] hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass: 'text-[#1D4ED8] dark:text-[#60A5FA] bg-[#3A86FF]/10 border-[#3A86FF]/30',
    };
  }
  return {
    tier: 'high',
    arcColor: '#EAB308',
    knobBorderColor: '#CA8A04',
    triggerClass:
      'bg-black/[0.04] dark:bg-white/[0.06] border-black/10 dark:border-white/10 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-black/[0.08] dark:hover:bg-white/10',
    badgeClass: 'text-[#92400E] dark:text-[#FDE047] bg-[#FFE600]/20 border-[#EAB308]/40',
  };
}

export const ARC_RADIUS = 50;
export const ARC_PAD = 16;
export const ARC_CX = ARC_RADIUS + ARC_PAD; // 66
export const ARC_CY = ARC_RADIUS + ARC_PAD; // 66
export const ARC_SVG_WIDTH = ARC_CX + ARC_PAD; // 82
export const ARC_SVG_HEIGHT = ARC_RADIUS * 2 + ARC_PAD * 2; // 132

const LONG_PRESS_MS = 160;
const DRAG_ACTIVATE_PX = 5;
const HOVER_CLOSE_DELAY_MS = 180;

/**
 * Converts a normalized volume (0..1) into polar coordinates on the 180-degree
 * left-facing semicircle: 0% at bottom (+pi/2), 50% at mid-left (pi), 100% at top (3pi/2).
 */
export function getArcPointForVolume(volume: number): { x: number; y: number; angle: number } {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
  const angle = Math.PI / 2 + clamped * Math.PI;
  return {
    x: ARC_CX + ARC_RADIUS * Math.cos(angle),
    y: ARC_CY + ARC_RADIUS * Math.sin(angle),
    angle,
  };
}

/**
 * Maps a pointer coordinate on the 180-degree SVG dial back to volume (0..1).
 * Left side uses polar angle around the arc; right chord uses smooth vertical position.
 */
export function computeArcVolumeFromClientPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
): number {
  const safeW = rect.width > 0 ? rect.width : ARC_SVG_WIDTH;
  const safeH = rect.height > 0 ? rect.height : ARC_SVG_HEIGHT;
  const px = ((clientX - rect.left) / safeW) * ARC_SVG_WIDTH;
  const py = ((clientY - rect.top) / safeH) * ARC_SVG_HEIGHT;

  const dx = px - ARC_CX;
  const dy = py - ARC_CY;

  if (dx <= -6) {
    let theta = Math.atan2(dy, dx);
    if (theta < 0) {
      theta += 2 * Math.PI;
    }
    const clampedTheta = Math.max(Math.PI / 2, Math.min((3 * Math.PI) / 2, theta));
    return Math.round(((clampedTheta - Math.PI / 2) / Math.PI) * 100) / 100;
  }

  const verticalRatio = 0.5 - dy / (2 * ARC_RADIUS);
  return Math.round(Math.max(0, Math.min(1, verticalRatio)) * 100) / 100;
}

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
  const svgRef = useRef<SVGSVGElement>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerSessionRef = useRef<{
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

  const normalizedVol = isMuted ? 0 : Math.max(0, Math.min(1, volume));
  const effectivePercent = Math.round(normalizedVol * 100);
  const theme = getVolumeTheme(effectivePercent, isMuted);

  const knob = getArcPointForVolume(normalizedVol);
  const trackPath = `M ${ARC_CX} ${ARC_CY + ARC_RADIUS} A ${ARC_RADIUS} ${ARC_RADIUS} 0 0 1 ${ARC_CX} ${ARC_CY - ARC_RADIUS}`;
  const activePath =
    normalizedVol > 0.005
      ? `M ${ARC_CX} ${ARC_CY + ARC_RADIUS} A ${ARC_RADIUS} ${ARC_RADIUS} 0 0 1 ${knob.x.toFixed(2)} ${knob.y.toFixed(2)}`
      : '';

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
    if (triggerSessionRef.current.active && triggerSessionRef.current.didDrag) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setIsOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleTriggerPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    clearHoverCloseTimer();
    clearLongPressTimer();

    triggerSessionRef.current = {
      active: true,
      pointerType: e.pointerType || 'mouse',
      startY: e.clientY,
      startVolume: normalizedVol,
      didDrag: false,
      longPressed: false,
    };

    longPressTimerRef.current = setTimeout(() => {
      if (triggerSessionRef.current.active) {
        triggerSessionRef.current.longPressed = true;
        setIsOpen(true);
      }
    }, LONG_PRESS_MS);

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      const session = triggerSessionRef.current;
      if (!session.active) return;

      const deltaY = session.startY - moveEvent.clientY;
      if (!session.didDrag && Math.abs(deltaY) >= DRAG_ACTIVATE_PX) {
        session.didDrag = true;
        clearLongPressTimer();
        setIsOpen(true);
      }

      if (session.didDrag) {
        const nextVol = Math.max(
          0,
          Math.min(1, session.startVolume + deltaY / (ARC_RADIUS * 2))
        );
        setVolume?.(Math.round(nextVol * 100) / 100);
      }
    };

    const cleanup = () => {
      clearLongPressTimer();
      triggerSessionRef.current.active = false;
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleTriggerClick = () => {
    const session = triggerSessionRef.current;
    if (session.didDrag || session.longPressed) {
      session.didDrag = false;
      session.longPressed = false;
      return;
    }

    // Clicking or tapping the speaker button toggles the 180-degree arc dial
    setIsOpen((prev) => !prev);
  };

  const handleArcPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    clearHoverCloseTimer();

    const updateFromClient = (clientX: number, clientY: number) => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const nextVol = computeArcVolumeFromClientPoint(clientX, clientY, rect);
      setVolume?.(nextVol);
    };

    updateFromClient(e.clientX, e.clientY);

    const onWindowMove = (moveEvent: PointerEvent) => {
      updateFromClient(moveEvent.clientX, moveEvent.clientY);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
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
      {/* Subtle icon-only trigger button (no percentage text outside to avoid distraction) */}
      <button
        type="button"
        data-testid="volume-trigger-btn"
        onPointerDown={handleTriggerPointerDown}
        onClick={handleTriggerClick}
        aria-expanded={isOpen}
        aria-controls={sliderId}
        aria-label={`Âm lượng ứng dụng (${effectivePercent}%)`}
        title={`Âm lượng ứng dụng (${effectivePercent}%)`}
        className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0 select-none touch-none ${theme.triggerClass}`}
      >
        <SpeakerIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
      </button>

      {isOpen && (
        <div
          data-testid="volume-popover"
          role="group"
          aria-label="Vòng cung chỉnh âm lượng"
          onMouseEnter={clearHoverCloseTimer}
          className="absolute right-0 -top-6 z-30 rounded-l-full rounded-r-2xl bg-[var(--surface-card)]/95 border border-black/15 dark:border-white/15 shadow-lg backdrop-blur-sm pr-1 pl-0.5 py-0.5 flex items-center"
        >
          <div className="relative flex items-center">
            <svg
              ref={svgRef}
              data-testid="volume-arc-svg"
              width={ARC_SVG_WIDTH}
              height={ARC_SVG_HEIGHT}
              viewBox={`0 0 ${ARC_SVG_WIDTH} ${ARC_SVG_HEIGHT}`}
              onPointerDown={handleArcPointerDown}
              className="block touch-none select-none cursor-pointer overflow-visible"
            >
              {/* Soft background 180-degree semicircle track */}
              <path
                d={trackPath}
                fill="none"
                stroke="currentColor"
                strokeWidth={9}
                strokeLinecap="round"
                className="text-black/10 dark:text-white/15"
              />

              {/* Active volume arc */}
              {activePath && (
                <path
                  data-testid="volume-arc-active"
                  d={activePath}
                  fill="none"
                  stroke={theme.arcColor}
                  strokeWidth={9}
                  strokeLinecap="round"
                  className="transition-[stroke] duration-150"
                />
              )}

              {/* Draggable circular knob moving along the 180-degree arc */}
              <circle
                data-testid="volume-arc-knob"
                cx={knob.x}
                cy={knob.y}
                r={8.5}
                fill="var(--surface-card)"
                stroke={theme.knobBorderColor}
                strokeWidth={3}
                className="drop-shadow-sm transition-[stroke] duration-150"
              />
            </svg>

            {/* Center inside the semicircle: subtle % readout + quick mute button */}
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex flex-col items-center gap-1">
              <span
                data-testid="volume-percent-badge"
                className={`px-1.5 py-0.5 rounded-full border text-[9px] font-mono font-bold leading-none tabular-nums transition-colors duration-150 ${theme.badgeClass}`}
              >
                {effectivePercent}%
              </span>
              <button
                type="button"
                data-testid="volume-mute-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMute?.();
                }}
                aria-label={effectivePercent === 0 ? 'Bật lại âm thanh' : 'Tắt tiếng'}
                title={effectivePercent === 0 ? 'Bật lại âm thanh' : 'Tắt tiếng'}
                className={`w-6 h-6 rounded-full border flex items-center justify-center transition-colors duration-150 cursor-pointer ${theme.triggerClass}`}
              >
                <SpeakerIcon className="w-3 h-3" strokeWidth={2.25} />
              </button>
            </div>

            {/* Accessible native range control synced with the 180-degree arc */}
            <label htmlFor={sliderId} className="sr-only">
              Âm lượng ứng dụng
            </label>
            <input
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
              className="sr-only"
            />
          </div>
        </div>
      )}
    </div>
  );
};
