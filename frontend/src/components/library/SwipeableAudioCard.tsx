import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCheck,
  Eye,
  EyeOff,
  MoreVertical,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { CardActionTone, CardQuickAction } from '@/lib/audioCardActions';

const TRAY_WIDTH = 76;
const OPEN_THRESHOLD = 36;
const EDGE_GUARD_PX = 16;
const PEEK_STORAGE_KEY = 'wavelink_swipe_peek_shown';

const TONE_CLASS: Record<CardActionTone, string> = {
  yellow: 'bg-[#FFE600] text-[#111113] hover:bg-[#ffea33]',
  blue: 'bg-[#3A86FF] text-white hover:bg-[#2563EB]',
  teal: 'bg-[#2A9D8F] text-white hover:bg-[#238277]',
  purple: 'bg-[#8338EC] text-white hover:bg-[#7027D6]',
  neutral: 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] hover:bg-[var(--surface-muted)]',
  red: 'bg-[#E63946] text-white hover:bg-[#D62839]',
};

function renderActionIcon(action: CardQuickAction) {
  switch (action.key) {
    case 'edit':
      return <Pencil className="w-4 h-4" strokeWidth={2.5} />;
    case 'toggle_visibility':
      return action.label === 'Hiện' ? (
        <Eye className="w-4 h-4" strokeWidth={2.5} />
      ) : (
        <EyeOff className="w-4 h-4" strokeWidth={2.5} />
      );
    case 'mark_completed':
      return <CheckCheck className="w-4 h-4" strokeWidth={2.5} />;
    case 'unmark_completed':
      return <RotateCcw className="w-4 h-4" strokeWidth={2.5} />;
    case 'delete_audio':
    case 'remove_history':
    case 'remove_favorite':
      return <Trash2 className="w-4 h-4" strokeWidth={2.5} />;
    default:
      return null;
  }
}

export interface SwipeableAudioCardProps {
  audioId: number | string;
  actions: CardQuickAction[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onAction: (action: CardQuickAction) => void;
  showPeekHint?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const SwipeableAudioCard: React.FC<SwipeableAudioCardProps> = ({
  audioId,
  actions,
  isOpen,
  onOpenChange,
  onAction,
  showPeekHint = false,
  children,
  className = '',
}) => {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const [peekOffset, setPeekOffset] = useState<number>(0);

  const gestureRef = useRef<{
    active: boolean;
    lockedAxis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    startTime: number;
    baseOffset: number;
    hapticFired: boolean;
  }>({
    active: false,
    lockedAxis: 'none',
    startX: 0,
    startY: 0,
    startTime: 0,
    baseOffset: 0,
    hapticFired: false,
  });

  const blockNextClickRef = useRef(false);

  useEffect(() => {
    if (!showPeekHint || actions.length === 0 || typeof window === 'undefined') return;
    try {
      if (localStorage.getItem(PEEK_STORAGE_KEY) === '1') return;
      localStorage.setItem(PEEK_STORAGE_KEY, '1');
    } catch {
      return;
    }

    const t1 = setTimeout(() => setPeekOffset(-14), 450);
    const t2 = setTimeout(() => setPeekOffset(0), 1150);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [showPeekHint, actions.length]);

  if (!actions || actions.length === 0) {
    return <>{children}</>;
  }

  const resolvedOffset =
    dragOffset !== null ? dragOffset : isOpen ? -TRAY_WIDTH : peekOffset;
  const isDragging = dragOffset !== null;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (typeof window !== 'undefined' && window.innerWidth - t.clientX < EDGE_GUARD_PX) {
      return;
    }
    gestureRef.current = {
      active: true,
      lockedAxis: 'none',
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      baseOffset: isOpen ? -TRAY_WIDTH : 0,
      hapticFired: false,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (g.lockedAxis === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.3) {
        g.lockedAxis = 'x';
      } else {
        g.lockedAxis = 'y';
        g.active = false;
        setDragOffset(null);
        return;
      }
    }

    if (g.lockedAxis === 'x') {
      const raw = g.baseOffset + dx;
      let clamped = raw;
      if (raw > 0) {
        clamped = raw * 0.2;
      } else if (raw < -TRAY_WIDTH) {
        clamped = -TRAY_WIDTH + (raw + TRAY_WIDTH) * 0.25;
      }
      if (!g.hapticFired && clamped <= -OPEN_THRESHOLD) {
        g.hapticFired = true;
        try {
          navigator.vibrate?.(10);
        } catch {}
      }
      setDragOffset(clamped);
    }
  };

  const finishGesture = (clientX?: number) => {
    const g = gestureRef.current;
    if (!g.active) return;
    g.active = false;
    if (g.lockedAxis !== 'x') {
      setDragOffset(null);
      return;
    }

    const dx = clientX !== undefined ? clientX - g.startX : 0;
    const elapsed = Math.max(1, Date.now() - g.startTime);
    const velocity = dx / elapsed; // px/ms
    const currentOffset = dragOffset ?? g.baseOffset;

    let shouldOpen: boolean;
    if (velocity < -0.45) {
      shouldOpen = true;
    } else if (velocity > 0.45) {
      shouldOpen = false;
    } else {
      shouldOpen = currentOffset <= -OPEN_THRESHOLD;
    }

    blockNextClickRef.current = true;
    setTimeout(() => {
      blockNextClickRef.current = false;
    }, 80);

    setDragOffset(null);
    onOpenChange(shouldOpen);
  };

  const handleForegroundClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (blockNextClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      blockNextClickRef.current = false;
      return;
    }
    if (isOpen) {
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
    }
  };

  return (
    <div
      data-swipe-card-id={String(audioId)}
      data-testid={`swipe-card-${audioId}`}
      data-swipe-open={isOpen ? 'true' : 'false'}
      className={`relative overflow-hidden rounded-[14px] ${className}`}
    >
      {/* Right Vertical Action Tray */}
      <div
        aria-hidden={!isOpen}
        style={{ width: `${TRAY_WIDTH}px` }}
        className={`absolute inset-y-0 right-0 flex flex-col gap-1.5 p-1.5 justify-center bg-[var(--surface-muted)] border-2 border-l-0 border-[var(--border-ink)] rounded-r-[14px] z-0 ${
          isOpen || isDragging ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        } transition-opacity duration-150`}
      >
        {actions.map((act) => (
          <button
            key={act.key}
            type="button"
            disabled={act.disabled}
            data-testid={`swipe-action-${audioId}-${act.key}`}
            aria-label={act.title}
            title={act.title}
            onClick={(e) => {
              e.stopPropagation();
              if (act.disabled) return;
              onOpenChange(false);
              onAction(act);
            }}
            className={`w-full flex-1 min-h-[38px] rounded-lg border-2 border-[#111113] shadow-comic-sm flex flex-col items-center justify-center gap-0.5 text-[9px] font-black leading-none transition-transform active:translate-y-0.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              TONE_CLASS[act.tone]
            }`}
          >
            {renderActionIcon(act)}
            <span className="truncate max-w-full px-0.5">{act.label}</span>
          </button>
        ))}
      </div>

      {/* Foreground Card Wrapper */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={(e) => finishGesture(e.changedTouches[0]?.clientX)}
        onTouchCancel={() => finishGesture()}
        onClickCapture={handleForegroundClickCapture}
        style={{
          transform: `translate3d(${resolvedOffset}px, 0, 0)`,
          touchAction: 'pan-y',
          transition: isDragging
            ? 'none'
            : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="relative z-10 will-change-transform"
      >
        {children}

        {/* Subtle right-edge swipe grip pill */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 w-1 h-7 rounded-full bg-[var(--ink-muted)]/35 md:hidden"
        />

        {/* Desktop / accessibility fallback trigger */}
        <button
          type="button"
          data-testid={`swipe-menu-toggle-${audioId}`}
          aria-label={isOpen ? 'Đóng thao tác nhanh' : 'Mở thao tác nhanh'}
          title={isOpen ? 'Đóng thao tác nhanh' : 'Thao tác nhanh'}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenChange(!isOpen);
          }}
          className="absolute bottom-2.5 right-2.5 z-20 hidden md:inline-flex items-center justify-center w-6 h-6 rounded-md border border-[var(--border-ink)]/50 bg-[var(--surface-elevated)]/90 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[#FFE600] hover:text-[#111113] opacity-75 hover:opacity-100 transition-all cursor-pointer"
        >
          <MoreVertical className="w-3.5 h-3.5" strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
};
