'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Volume1, Volume2, VolumeX, X } from 'lucide-react';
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
 * and high-contrast solid colors for the floating 180-degree semicircle dial.
 */
export function getVolumeTheme(percent: number, isMuted = false): VolumeTheme {
  if (isMuted || percent <= 0) {
    return {
      tier: 'muted',
      arcColor: '#E63946',
      knobBorderColor: '#E63946',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/15 dark:border-white/15 text-[#B91C1C] dark:text-[#FCA5A5] hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass:
        'bg-[var(--surface-card)] text-[#B91C1C] dark:text-[#FCA5A5] border-[#E63946] shadow-sm',
    };
  }
  if (percent < 40) {
    return {
      tier: 'low',
      arcColor: '#2A9D8F',
      knobBorderColor: '#0F766E',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/15 dark:border-white/15 text-[#0F766E] dark:text-[#5EEAD4] hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass:
        'bg-[var(--surface-card)] text-[#0F766E] dark:text-[#5EEAD4] border-[#2A9D8F] shadow-sm',
    };
  }
  if (percent < 80) {
    return {
      tier: 'medium',
      arcColor: '#3A86FF',
      knobBorderColor: '#1D4ED8',
      triggerClass:
        'bg-black/[0.04] dark:bg-white/[0.06] border-black/15 dark:border-white/15 text-[var(--ink-secondary)] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] hover:bg-black/[0.08] dark:hover:bg-white/10',
      badgeClass:
        'bg-[var(--surface-card)] text-[#1D4ED8] dark:text-[#60A5FA] border-[#3A86FF] shadow-sm',
    };
  }
  return {
    tier: 'high',
    arcColor: '#EAB308',
    knobBorderColor: '#CA8A04',
    triggerClass:
      'bg-black/[0.04] dark:bg-white/[0.06] border-black/15 dark:border-white/15 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-black/[0.08] dark:hover:bg-white/10',
    badgeClass:
      'bg-[var(--surface-card)] text-[#92400E] dark:text-[#FDE047] border-[#CA8A04] shadow-sm',
  };
}

export const ARC_RADIUS = 50;
export const ARC_PAD = 16;
export const ARC_CX = ARC_RADIUS + ARC_PAD; // 66
export const ARC_CY = ARC_RADIUS + ARC_PAD; // 66
export const ARC_SVG_WIDTH = ARC_CX + ARC_PAD; // 82
export const ARC_SVG_HEIGHT = ARC_RADIUS * 2 + ARC_PAD * 2; // 132

export const LONG_PRESS_MS = 200;
export const SCROLL_CANCEL_PX = 10;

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
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerTypeRef = useRef<string>('');

  const triggerSessionRef = useRef<{
    active: boolean;
    pointerType: string;
    startX: number;
    startY: number;
    lastY: number;
    dragAnchorY: number;
    startVolume: number;
    didDrag: boolean;
    longPressed: boolean;
    cancelled: boolean;
  }>({
    active: false,
    pointerType: 'mouse',
    startX: 0,
    startY: 0,
    lastY: 0,
    dragAnchorY: 0,
    startVolume: 1,
    didDrag: false,
    longPressed: false,
    cancelled: false,
  });

  const [isOpen, setIsOpen] = useState(false);

  const normalizedVol = isMuted ? 0 : Math.max(0, Math.min(1, volume));
  const effectivePercent = Math.round(normalizedVol * 100);
  const isEffectivelyMuted = isMuted || effectivePercent === 0;
  const theme = getVolumeTheme(effectivePercent, isMuted);

  const knob = getArcPointForVolume(normalizedVol);
  const trackPath = `M ${ARC_CX} ${ARC_CY + ARC_RADIUS} A ${ARC_RADIUS} ${ARC_RADIUS} 0 0 1 ${ARC_CX} ${ARC_CY - ARC_RADIUS}`;
  const activePath =
    normalizedVol > 0.005
      ? `M ${ARC_CX} ${ARC_CY + ARC_RADIUS} A ${ARC_RADIUS} ${ARC_RADIUS} 0 0 1 ${knob.x.toFixed(2)} ${knob.y.toFixed(2)}`
      : '';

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
      clearLongPressTimer();
    };
  }, []);

  const handleTriggerPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const pointerType = e.pointerType || 'mouse';
    lastPointerTypeRef.current = pointerType;

    if (e.button !== 0 && pointerType === 'mouse') return;

    clearLongPressTimer();

    const isTouchLike = pointerType === 'touch' || pointerType === 'pen';
    triggerSessionRef.current = {
      active: true,
      pointerType,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      dragAnchorY: e.clientY,
      startVolume: normalizedVol,
      didDrag: false,
      longPressed: false,
      cancelled: false,
    };

    if (!isTouchLike) {
      // PC mouse: opens strictly via click, never via hover or long-press drag
      return;
    }

    longPressTimerRef.current = setTimeout(() => {
      const session = triggerSessionRef.current;
      if (session.active && !session.cancelled) {
        session.longPressed = true;
        session.dragAnchorY = session.lastY;
        setIsOpen(true);
      }
    }, LONG_PRESS_MS);

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      const session = triggerSessionRef.current;
      if (!session.active || session.cancelled) return;

      session.lastY = moveEvent.clientY;

      if (!session.longPressed) {
        const moveX = Math.abs(session.startX - moveEvent.clientX);
        const moveY = Math.abs(session.startY - moveEvent.clientY);
        if (moveX >= SCROLL_CANCEL_PX || moveY >= SCROLL_CANCEL_PX) {
          session.cancelled = true;
          clearLongPressTimer();
        }
        return;
      }

      session.didDrag = true;
      const deltaY = session.dragAnchorY - moveEvent.clientY;
      const rectHeight = svgRef.current?.getBoundingClientRect().height || 0;
      const dragSpan = rectHeight > 0 ? Math.max(100, rectHeight * 0.75) : ARC_RADIUS * 2;
      const nextVol = Math.max(
        0,
        Math.min(1, session.startVolume + deltaY / dragSpan)
      );
      setVolume?.(Math.round(nextVol * 100) / 100);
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
    const pointerType = lastPointerTypeRef.current;
    lastPointerTypeRef.current = '';

    if (session.didDrag || session.longPressed) {
      session.didDrag = false;
      session.longPressed = false;
      return;
    }

    const isTouchLike = pointerType === 'touch' || pointerType === 'pen';
    if (isTouchLike) {
      // Mobile: quick tap while closed must NOT open; quick tap while open closes it
      if (isOpen) {
        setIsOpen(false);
      }
      return;
    }

    // PC mouse click or keyboard activation toggles the volume arc bar
    setIsOpen((prev) => !prev);
  };

  const handleArcPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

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
      className="relative inline-flex items-center shrink-0"
    >
      {/* Subtle icon-only trigger button: PC opens on click, Mobile opens on press-and-hold */}
      <button
        type="button"
        data-testid="volume-trigger-btn"
        onPointerDown={handleTriggerPointerDown}
        onClick={handleTriggerClick}
        onContextMenu={(e) => e.preventDefault()}
        aria-expanded={isOpen}
        aria-controls={sliderId}
        aria-label={`Âm lượng ứng dụng (${effectivePercent}%)`}
        title={`Âm lượng ứng dụng (${effectivePercent}%)`}
        className={`relative z-40 w-8 h-8 sm:w-7 sm:h-7 rounded-lg border flex items-center justify-center transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3A86FF] focus-visible:ring-offset-1 ${theme.triggerClass}`}
      >
        <SpeakerIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" strokeWidth={2.25} />
      </button>

      {isOpen && (
        <div
          data-testid="volume-popover"
          role="group"
          aria-label="Thanh cung chỉnh âm lượng"
          className="absolute right-0 top-1/2 -translate-y-1/2 z-30 bg-transparent border-0 shadow-none pointer-events-none flex items-center"
        >
          <div className="relative flex items-center">
            <svg
              ref={svgRef}
              data-testid="volume-arc-svg"
              viewBox={`0 0 ${ARC_SVG_WIDTH} ${ARC_SVG_HEIGHT}`}
              onPointerDown={handleArcPointerDown}
              className="block w-[124px] h-[200px] sm:w-[92px] sm:h-[148px] touch-none select-none cursor-pointer overflow-visible pointer-events-auto"
            >
              {/* Wide invisible touch hit path so mobile thumbs grab anywhere along the arc */}
              <path
                d={trackPath}
                fill="none"
                stroke="transparent"
                strokeWidth={28}
                strokeLinecap="round"
              />

              {/* Crisp solid surface backing stroke for legibility without blurred card container */}
              <path
                d={trackPath}
                fill="none"
                stroke="var(--surface-card)"
                strokeWidth={13}
                strokeLinecap="round"
              />

              {/* Soft background 180-degree semicircle track */}
              <path
                d={trackPath}
                fill="none"
                stroke="currentColor"
                strokeWidth={9.5}
                strokeLinecap="round"
                className="text-black/15 dark:text-white/20"
              />

              {/* Active volume arc */}
              {activePath && (
                <path
                  data-testid="volume-arc-active"
                  d={activePath}
                  fill="none"
                  stroke={theme.arcColor}
                  strokeWidth={9.5}
                  strokeLinecap="round"
                  className="transition-[stroke] duration-150 motion-reduce:transition-none"
                />
              )}

              {/* Draggable circular knob moving along the 180-degree arc */}
              <circle
                data-testid="volume-arc-knob"
                cx={knob.x}
                cy={knob.y}
                r={9.5}
                fill="var(--surface-card)"
                stroke={theme.knobBorderColor}
                strokeWidth={3.25}
                className="transition-[stroke] duration-150 motion-reduce:transition-none"
              />
            </svg>

            {/* Clean % readout positioned above the trigger inside the upper arc cavity */}
            <div className="absolute right-0.5 bottom-[calc(50%+22px)] sm:bottom-[calc(50%+18px)] z-40 pointer-events-none flex justify-center">
              <span
                data-testid="volume-percent-badge"
                className={`px-2 py-0.5 sm:px-1.5 rounded-full border text-[11px] sm:text-[10px] font-mono font-bold leading-none tabular-nums transition-colors duration-150 motion-reduce:transition-none ${theme.badgeClass}`}
              >
                {effectivePercent}%
              </span>
            </div>

            {/* Solid-background [x] mute toggle placed directly below the curved volume arc */}
            <button
              type="button"
              data-testid="volume-mute-btn"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleMute?.();
              }}
              aria-pressed={isEffectivelyMuted}
              aria-label={isEffectivelyMuted ? 'Bật lại âm thanh' : 'Tắt tiếng hẳn (0%)'}
              title={isEffectivelyMuted ? 'Bật lại âm thanh' : 'Tắt tiếng hẳn (0%)'}
              className={`absolute top-full mt-1 right-0.5 z-40 pointer-events-auto w-11 h-11 sm:w-8 sm:h-8 rounded-full border-2 flex items-center justify-center shadow-md transition-colors duration-150 motion-reduce:transition-none cursor-pointer touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3A86FF] focus-visible:ring-offset-1 ${
                isEffectivelyMuted
                  ? 'bg-[#1F2937] dark:bg-[#F3F4F6] hover:bg-[#111827] dark:hover:bg-white text-white dark:text-[#111827] border-[#DC2626]'
                  : 'bg-[#DC2626] hover:bg-[#B91C1C] active:bg-[#991B1B] text-white border-[var(--surface-card)]'
              }`}
            >
              <X className="w-5 h-5 sm:w-4 sm:h-4" strokeWidth={2.75} aria-hidden="true" />
            </button>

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
