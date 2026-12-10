import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  AppVolumeControl,
  ARC_CX,
  ARC_CY,
  ARC_RADIUS,
  ARC_SVG_HEIGHT,
  ARC_SVG_WIDTH,
  LONG_PRESS_MS,
  computeArcVolumeFromClientPoint,
  getArcPointForVolume,
  getVolumeTheme,
} from '@/components/player/AppVolumeControl';
import { usePlayerStore, htmlAudioEngine, youtubeAudioEngine } from '@/stores/playerStore';

function installPointerEventPolyfill(): typeof PointerEvent {
  const origPointerEvent = globalThis.PointerEvent;
  if (typeof globalThis.PointerEvent === 'undefined') {
    class PolyfillPointerEvent extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init?: PointerEventInit) {
        super(type, init);
        this.pointerId = init?.pointerId ?? 1;
        this.pointerType = init?.pointerType ?? 'mouse';
      }
    }
    globalThis.PointerEvent = PolyfillPointerEvent as unknown as typeof PointerEvent;
  }
  return origPointerEvent;
}

describe('AppVolumeControl Semicircle Arc Dial & App Volume Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    usePlayerStore.setState({ volume: 1.0, isMuted: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses subtle non-distracting trigger styling and computes harmonious arc colors', () => {
    const highTheme = getVolumeTheme(95, false);
    const medTheme = getVolumeTheme(60, false);
    const lowTheme = getVolumeTheme(25, false);
    const mutedTheme = getVolumeTheme(0, true);

    expect(highTheme.tier).toBe('high');
    expect(medTheme.tier).toBe('medium');
    expect(lowTheme.tier).toBe('low');
    expect(mutedTheme.tier).toBe('muted');

    // Outer trigger stays light/muted (no heavy solid bright fill)
    expect(highTheme.triggerClass).not.toContain('bg-[#FFE600]');
    expect(mutedTheme.triggerClass).not.toContain('bg-[#E63946] ');

    expect(mutedTheme.arcColor).toBe('#E63946');
    expect(lowTheme.arcColor).toBe('#2A9D8F');
    expect(medTheme.arcColor).toBe('#3A86FF');
    expect(highTheme.arcColor).toBe('#EAB308');
  });

  it('positions circular knob smoothly along the 180-degree semicircle arc from bottom (0%) through left (50%) to top (100%)', () => {
    const bottom = getArcPointForVolume(0);
    expect(bottom.x).toBeCloseTo(ARC_CX, 1);
    expect(bottom.y).toBeCloseTo(ARC_CY + ARC_RADIUS, 1);

    const midLeft = getArcPointForVolume(0.5);
    expect(midLeft.x).toBeCloseTo(ARC_CX - ARC_RADIUS, 1);
    expect(midLeft.y).toBeCloseTo(ARC_CY, 1);

    const top = getArcPointForVolume(1);
    expect(top.x).toBeCloseTo(ARC_CX, 1);
    expect(top.y).toBeCloseTo(ARC_CY - ARC_RADIUS, 1);

    const rect = { left: 0, top: 0, width: ARC_SVG_WIDTH, height: ARC_SVG_HEIGHT };
    expect(computeArcVolumeFromClientPoint(ARC_CX - ARC_RADIUS, ARC_CY, rect)).toBeCloseTo(0.5, 2);
    expect(computeArcVolumeFromClientPoint(ARC_CX, ARC_CY - ARC_RADIUS, rect)).toBeCloseTo(1, 2);
    expect(computeArcVolumeFromClientPoint(ARC_CX, ARC_CY + ARC_RADIUS, rect)).toBeCloseTo(0, 2);
  });

  it('does NOT open on hover, opens on PC click without blurred backdrop, expands mobile SVG size, and syncs engines', () => {
    const htmlVolSpy = vi.spyOn(htmlAudioEngine, 'setVolume');
    const ytVolSpy = vi.spyOn(youtubeAudioEngine, 'setVolume');
    const origPointerEvent = installPointerEventPolyfill();

    try {
      render(<AppVolumeControl />);

      const wrapper = screen.getByTestId('app-volume-control');
      const trigger = screen.getByTestId('volume-trigger-btn');

      // Outer icon button must NOT render percentage text
      expect(trigger.textContent?.trim()).toBe('');
      expect(trigger).not.toHaveTextContent('%');
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();

      // Hovering on PC must NOT open the volume bar
      fireEvent.mouseEnter(wrapper);
      fireEvent.mouseEnter(trigger);
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();

      // Clicking with mouse on PC opens the clean floating arc bar (no blur backdrop)
      fireEvent.pointerDown(trigger, { pointerType: 'mouse', button: 0 });
      fireEvent.click(trigger);

      const popover = screen.getByTestId('volume-popover');
      expect(popover).toBeInTheDocument();
      expect(popover.className).not.toContain('backdrop-blur');
      expect(popover.className).toContain('bg-transparent');

      const arcSvg = screen.getByTestId('volume-arc-svg');
      expect(arcSvg.getAttribute('class')).toContain('w-[124px]');
      expect(arcSvg.getAttribute('class')).toContain('h-[200px]');
      expect(arcSvg.getAttribute('class')).toContain('sm:w-[92px]');
      expect(arcSvg.getAttribute('class')).toContain('sm:h-[148px]');

      const knob = screen.getByTestId('volume-arc-knob');
      const initialCy = Number(knob.getAttribute('cy'));
      expect(initialCy).toBeCloseTo(ARC_CY - ARC_RADIUS, 1);

      // Changing range to 50% moves knob to mid-left (ARC_CX - ARC_RADIUS, ARC_CY)
      const slider = screen.getByTestId('volume-vertical-slider') as HTMLInputElement;
      fireEvent.change(slider, { target: { value: '50' } });

      expect(usePlayerStore.getState().volume).toBeCloseTo(0.5, 2);
      expect(wrapper).toHaveAttribute('data-volume-tier', 'medium');
      const badge = screen.getByTestId('volume-percent-badge');
      expect(badge).toHaveTextContent('50%');
      expect(badge.parentElement?.className).toContain('bottom-[calc(50%+22px)]');
      expect(trigger.textContent?.trim()).toBe('');
      expect(Number(knob.getAttribute('cx'))).toBeCloseTo(ARC_CX - ARC_RADIUS, 1);
      expect(Number(knob.getAttribute('cy'))).toBeCloseTo(ARC_CY, 1);
      expect(htmlVolSpy).toHaveBeenCalledWith(0.5);
      expect(ytVolSpy).toHaveBeenCalledWith(0.5);
      expect(localStorage.getItem('wavelink_app_volume')).toBe('0.5');

      // Only ONE speaker trigger button exists (no duplicate overlapping speaker icon inside popover)
      expect(wrapper.querySelectorAll('button')).toHaveLength(2);
      const muteBtn = screen.getByTestId('volume-mute-btn');
      expect(muteBtn.className).toContain('top-full');
      expect(muteBtn.className).toContain('bg-[#DC2626]');
      expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
      expect(muteBtn.querySelectorAll('svg')).toHaveLength(1);
      expect(trigger.className).toContain('z-40');

      // [x] button below the arc mutes to 0% cleanly while keeping arc open; second click restores volume
      fireEvent.click(muteBtn);
      expect(usePlayerStore.getState().isMuted).toBe(true);
      expect(Number(knob.getAttribute('cy'))).toBeCloseTo(ARC_CY + ARC_RADIUS, 1);
      expect(badge).toHaveTextContent('0%');
      expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
      expect(muteBtn.className).toContain('border-[#DC2626]');
      expect(screen.getByTestId('volume-popover')).toBeInTheDocument();

      fireEvent.click(muteBtn);
      expect(usePlayerStore.getState().isMuted).toBe(false);
      expect(usePlayerStore.getState().volume).toBeCloseTo(0.5, 2);
      expect(badge).toHaveTextContent('50%');
      expect(muteBtn).toHaveAttribute('aria-pressed', 'false');

      // Escape closes bar
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();
    } finally {
      globalThis.PointerEvent = origPointerEvent;
    }
  });

  it('requires press-and-hold (ấn đè) on mobile touch: ignores quick taps and scroll movement, opens on hold and adjusts on drag', () => {
    vi.useFakeTimers();
    const origPointerEvent = installPointerEventPolyfill();

    try {
      usePlayerStore.setState({ volume: 0.5, isMuted: false });
      render(<AppVolumeControl />);
      const trigger = screen.getByTestId('volume-trigger-btn');

      // 1. Quick touch tap when closed must NOT open volume bar
      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientX: 100,
        clientY: 200,
      });
      fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 100, clientY: 200 });
      fireEvent.click(trigger);
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();

      // 2. Touch move beyond scroll threshold before LONG_PRESS_MS cancels press-and-hold
      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientX: 100,
        clientY: 200,
      });
      fireEvent.pointerMove(window, { pointerType: 'touch', clientX: 100, clientY: 220 });
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS + 30);
      });
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();
      fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 100, clientY: 220 });

      // 3. Touch press-and-hold (>= LONG_PRESS_MS) opens volume bar and allows dragging volume
      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientX: 100,
        clientY: 200,
      });
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS + 20);
      });
      expect(screen.getByTestId('volume-popover')).toBeInTheDocument();

      // Drag UP by 25px -> +25% -> 75%
      fireEvent.pointerMove(window, { pointerType: 'touch', clientX: 100, clientY: 175 });
      expect(usePlayerStore.getState().volume).toBeCloseTo(0.75, 2);

      // Drag DOWN by 50px from anchor -> 0%
      fireEvent.pointerMove(window, { pointerType: 'touch', clientX: 100, clientY: 250 });
      expect(usePlayerStore.getState().volume).toBe(0);
      expect(Number(screen.getByTestId('volume-arc-knob').getAttribute('cy'))).toBeCloseTo(
        ARC_CY + ARC_RADIUS,
        1
      );

      fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 100, clientY: 250 });
      // Click after releasing long-press does NOT immediately close
      fireEvent.click(trigger);
      expect(screen.getByTestId('volume-popover')).toBeInTheDocument();

      // 4. Subsequent quick tap on speaker icon while open closes it
      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientX: 100,
        clientY: 200,
      });
      fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 100, clientY: 200 });
      fireEvent.click(trigger);
      expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();
    } finally {
      globalThis.PointerEvent = origPointerEvent;
    }
  });
});
