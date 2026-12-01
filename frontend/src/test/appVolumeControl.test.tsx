import React from 'react';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { AppVolumeControl, getVolumeTheme } from '@/components/player/AppVolumeControl';
import { usePlayerStore, htmlAudioEngine, youtubeAudioEngine } from '@/stores/playerStore';

describe('AppVolumeControl & App Volume Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    usePlayerStore.setState({ volume: 1.0, isMuted: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('computes distinct color tiers for muted, low, medium, and high volume levels', () => {
    expect(getVolumeTheme(0, true).tier).toBe('muted');
    expect(getVolumeTheme(0, false).tier).toBe('muted');
    expect(getVolumeTheme(25, false).tier).toBe('low');
    expect(getVolumeTheme(60, false).tier).toBe('medium');
    expect(getVolumeTheme(95, false).tier).toBe('high');

    expect(getVolumeTheme(0).fillColor).toBe('#E63946');
    expect(getVolumeTheme(25).fillColor).toBe('#2A9D8F');
    expect(getVolumeTheme(60).fillColor).toBe('#3A86FF');
    expect(getVolumeTheme(95).fillColor).toBe('#EAB308');
  });

  it('opens 180-degree vertical range popover on mouse hover, updates store + both engines, and dismisses on Escape', () => {
    const htmlVolSpy = vi.spyOn(htmlAudioEngine, 'setVolume');
    const ytVolSpy = vi.spyOn(youtubeAudioEngine, 'setVolume');

    render(<AppVolumeControl />);

    const wrapper = screen.getByTestId('app-volume-control');
    const trigger = screen.getByTestId('volume-trigger-btn');

    expect(wrapper).toHaveAttribute('data-volume-tier', 'high');
    expect(trigger).toHaveTextContent('100%');
    expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();

    fireEvent.mouseEnter(wrapper);
    const popover = screen.getByTestId('volume-popover');
    expect(popover).toBeInTheDocument();

    const slider = screen.getByTestId('volume-vertical-slider') as HTMLInputElement;
    expect(slider.type).toBe('range');
    expect(slider.value).toBe('100');

    // Drag/change to 55% -> medium blue tier
    fireEvent.change(slider, { target: { value: '55' } });
    expect(usePlayerStore.getState().volume).toBeCloseTo(0.55, 2);
    expect(wrapper).toHaveAttribute('data-volume-tier', 'medium');
    expect(trigger).toHaveTextContent('55%');
    expect(htmlVolSpy).toHaveBeenCalledWith(0.55);
    expect(ytVolSpy).toHaveBeenCalledWith(0.55);
    expect(localStorage.getItem('wavelink_app_volume')).toBe('0.55');

    // Drag/change to 20% -> low teal tier
    fireEvent.change(slider, { target: { value: '20' } });
    expect(wrapper).toHaveAttribute('data-volume-tier', 'low');
    expect(trigger).toHaveTextContent('20%');

    // Click mute inside popover -> muted red tier, then unmute restores 20%
    fireEvent.click(screen.getByTestId('volume-mute-btn'));
    expect(usePlayerStore.getState().isMuted).toBe(true);
    expect(wrapper).toHaveAttribute('data-volume-tier', 'muted');
    expect(trigger).toHaveTextContent('0%');

    fireEvent.click(screen.getByTestId('volume-mute-btn'));
    expect(usePlayerStore.getState().isMuted).toBe(false);
    expect(usePlayerStore.getState().volume).toBeCloseTo(0.2, 2);
    expect(trigger).toHaveTextContent('20%');

    // Escape key closes popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('volume-popover')).not.toBeInTheDocument();
  });

  it('supports touch press-and-hold (ấn đè) and vertical dragging up/down to adjust volume', () => {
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

      // Press and hold with touch pointer at Y = 200
      fireEvent.pointerDown(trigger, {
        pointerType: 'touch',
        button: 0,
        clientY: 200,
      });

      act(() => {
        vi.advanceTimersByTime(170);
      });
      expect(screen.getByTestId('volume-popover')).toBeInTheDocument();

      // Drag UP by 28px (+25% volume -> ~75%)
      fireEvent.pointerMove(window, { pointerType: 'touch', clientY: 172 });
      expect(usePlayerStore.getState().volume).toBeCloseTo(0.75, 2);

      // Drag DOWN by 56px from startY=200 (clientY=256 -> -50% -> 0%)
      fireEvent.pointerMove(window, { pointerType: 'touch', clientY: 256 });
      expect(usePlayerStore.getState().volume).toBe(0);
      expect(screen.getByTestId('app-volume-control')).toHaveAttribute('data-volume-tier', 'muted');

      fireEvent.pointerUp(window, { pointerType: 'touch', clientY: 256 });
    } finally {
      globalThis.PointerEvent = origPointerEvent;
    }
  });
});
