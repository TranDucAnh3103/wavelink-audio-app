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
  computeArcVolumeFromClientPoint,
  getArcPointForVolume,
  getVolumeTheme,
} from '@/components/player/AppVolumeControl';
import { usePlayerStore, htmlAudioEngine, youtubeAudioEngine } from '@/stores/playerStore';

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

  it('shows icon-only trigger (no % outside), opens rounded semicircle on click/hover, moves knob on arc, and syncs engines', () => {
    const htmlVolSpy = vi.spyOn(htmlAudioEngine, 'setVolume');
    const ytVolSpy = vi.spyOn(youtubeAudioEngine, 'setVolume');

    render(<AppVolumeControl />);

    const wrapper = screen.getByTestId('app-volume-control');
    const trigger = screen.getByTestId('volume-trigger-btn');

    // Outer icon button must NOT render percentage text
    expect(trigger.textContent?.trim()).toBe('');
    expect(trigger).not.toHaveTextContent('%');
    expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();

    // Clicking speaker button opens the 180-degree rounded semicircle popover
    fireEvent.click(trigger);
    const popover = screen.getByTestId('volume-popover');
    expect(popover).toBeInTheDocument();
    expect(popover.className).toContain('rounded-l-full');

    const knob = screen.getByTestId('volume-arc-knob');
    const initialCy = Number(knob.getAttribute('cy'));
    expect(initialCy).toBeCloseTo(ARC_CY - ARC_RADIUS, 1);

    // Changing range to 50% moves knob to mid-left (ARC_CX - ARC_RADIUS, ARC_CY)
    const slider = screen.getByTestId('volume-vertical-slider') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '50' } });

    expect(usePlayerStore.getState().volume).toBeCloseTo(0.5, 2);
    expect(wrapper).toHaveAttribute('data-volume-tier', 'medium');
    expect(screen.getByTestId('volume-percent-badge')).toHaveTextContent('50%');
    expect(trigger.textContent?.trim()).toBe('');
    expect(Number(knob.getAttribute('cx'))).toBeCloseTo(ARC_CX - ARC_RADIUS, 1);
    expect(Number(knob.getAttribute('cy'))).toBeCloseTo(ARC_CY, 1);
    expect(htmlVolSpy).toHaveBeenCalledWith(0.5);
    expect(ytVolSpy).toHaveBeenCalledWith(0.5);
    expect(localStorage.getItem('wavelink_app_volume')).toBe('0.5');

    // Mute button inside semicircle mutes to 0% and moves knob to bottom
    fireEvent.click(screen.getByTestId('volume-mute-btn'));
    expect(usePlayerStore.getState().isMuted).toBe(true);
    expect(Number(knob.getAttribute('cy'))).toBeCloseTo(ARC_CY + ARC_RADIUS, 1);
    expect(screen.getByTestId('volume-percent-badge')).toHaveTextContent('0%');

    // Escape closes semicircle
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();
  });

  it('supports touch press-and-hold (ấn đè) and dragging to move the circular knob along the arc', () => {
    vi.useFakeTimers();
    const origPointerEvent = globalThis.PointerEvent;
    if (typeof globalThis.PointerEvent === 'undefined') {
      class PolyfillPointerEvent extends MouseEvent {
        pointerId: number;
        pointerType: string;
        constructor(type: string, init?: PointerEventInit) {
          super(type, init);
          this.pointerId = init?.pointerId ?? 1;
          this.pointerType = init?.pointerType ?? 'touch';
        }
      }
      globalThis.PointerEvent = PolyfillPointerEvent as unknown as typeof PointerEvent;
    }

    try {
      usePlayerStore.setState({ volume: 0.5, isMuted: false });
      render(<AppVolumeControl />);
      const trigger = screen.getByTestId('volume-trigger-btn');

      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientY: 200,
      });

      act(() => {
        vi.advanceTimersByTime(170);
      });
      expect(screen.getByTestId('volume-popover')).toBeInTheDocument();

      // Drag UP by 25px -> +25% -> 75%, knob moves toward top of semicircle
      fireEvent.pointerMove(window, { pointerType: 'touch', clientY: 175 });
      expect(usePlayerStore.getState().volume).toBeCloseTo(0.75, 2);

      // Drag DOWN by 50px from startY -> 0%, knob moves to bottom of semicircle
      fireEvent.pointerMove(window, { pointerType: 'touch', clientY: 250 });
      expect(usePlayerStore.getState().volume).toBe(0);
      expect(Number(screen.getByTestId('volume-arc-knob').getAttribute('cy'))).toBeCloseTo(
        ARC_CY + ARC_RADIUS,
        1
      );

      fireEvent.pointerUp(window, { pointerType: 'touch', clientY: 250 });
    } finally {
      globalThis.PointerEvent = origPointerEvent;
    }
  });
});
