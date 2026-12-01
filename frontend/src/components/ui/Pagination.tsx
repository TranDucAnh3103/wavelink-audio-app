import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  totalItems?: number;
  pageSize?: number;
  className?: string;
  showItemCount?: boolean;
  alwaysShow?: boolean;
}

/**
 * Display density tiers from widest to tightest:
 * 0: Full labels (`< Trước ... Sau >`) with up to 7 middle slots
 * 1: Compact icons (`< ... >`) with up to 7 middle slots
 * 2: Compact icons (`< ... >`) with up to 5 middle slots (e.g. `1 2 3 ... 20`)
 * 3: Emergency ultra-narrow icons (`< 1 ... 20 >`) with up to 3 middle slots
 */
export type PaginationTier = 0 | 1 | 2 | 3;

const COMPACT_VIEWPORT_QUERY = '(max-width: 639px)';
const COMPACT_CONTAINER_WIDTH_PX = 465;

function checkCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia(COMPACT_VIEWPORT_QUERY);
    if (mql && typeof mql.matches === 'boolean' && mql.matches) {
      return true;
    }
  }
  return window.innerWidth > 0 && window.innerWidth < 640;
}

export function getInitialPaginationTier(totalPages: number): PaginationTier {
  if (typeof window === 'undefined') return 0;
  if (!checkCompactViewport()) return 0;
  const digits = Math.max(2, String(Math.max(1, Math.floor(totalPages || 1))).length);
  const w = window.innerWidth || 0;
  if (w > 0 && w < 310 + Math.max(0, digits - 2) * 32) {
    return 2;
  }
  return 1;
}

export function getPaginationTierForWidth(width: number, totalPages: number): PaginationTier {
  if (width <= 0) return getInitialPaginationTier(totalPages);
  const digits = Math.max(2, String(Math.max(1, Math.floor(totalPages || 1))).length);
  const extraDigits = Math.max(0, digits - 2);
  if (width >= COMPACT_CONTAINER_WIDTH_PX + extraDigits * 28) {
    return 0;
  }
  if (width >= 292 + extraDigits * 36) {
    return 1;
  }
  if (width >= 218 + extraDigits * 20) {
    return 2;
  }
  return 3;
}

function getMaxMiddleSlots(tier: PaginationTier): number {
  if (tier <= 1) return 7;
  if (tier === 2) return 5;
  return 3;
}

export function getPaginationItems(
  currentPage: number,
  totalPages: number,
  maxSlotsOrCompact: number | boolean = 7
): (number | string)[] {
  const validTotalPages = Math.max(1, Math.floor(totalPages || 1));
  const validCurrentPage = Math.min(Math.max(1, Math.floor(currentPage || 1)), validTotalPages);
  const maxMiddleSlots =
    typeof maxSlotsOrCompact === 'boolean'
      ? maxSlotsOrCompact
        ? 5
        : 7
      : Math.max(3, maxSlotsOrCompact);

  if (validTotalPages <= 1) return [1];

  if (validTotalPages <= maxMiddleSlots) {
    return Array.from({ length: validTotalPages }, (_, idx) => idx + 1);
  }

  if (maxMiddleSlots <= 3) {
    if (validCurrentPage <= 1 || validCurrentPage >= validTotalPages) {
      return [1, '...', validTotalPages];
    }
    return [1, validCurrentPage, validTotalPages];
  }

  if (maxMiddleSlots <= 5) {
    if (validCurrentPage <= 3) {
      return [1, 2, 3, '...', validTotalPages];
    }
    if (validCurrentPage >= validTotalPages - 2) {
      return [1, '...', validTotalPages - 2, validTotalPages - 1, validTotalPages];
    }
    return [1, '...', validCurrentPage, '...', validTotalPages];
  }

  if (validCurrentPage <= 4) {
    return [1, 2, 3, 4, 5, '...', validTotalPages];
  }

  if (validCurrentPage >= validTotalPages - 3) {
    return [
      1,
      '...',
      validTotalPages - 4,
      validTotalPages - 3,
      validTotalPages - 2,
      validTotalPages - 1,
      validTotalPages,
    ];
  }

  return [
    1,
    '...',
    validCurrentPage - 1,
    validCurrentPage,
    validCurrentPage + 1,
    '...',
    validTotalPages,
  ];
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  onPageChange,
  totalItems,
  pageSize,
  className = '',
  showItemCount = true,
  alwaysShow = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  const validTotalPages = Math.max(1, Math.floor(totalPages || 1));
  const validCurrentPage = Math.min(Math.max(1, Math.floor(currentPage || 1)), validTotalPages);

  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [viewportCompact, setViewportCompact] = useState<boolean>(() => checkCompactViewport());
  const [overflowBump, setOverflowBump] = useState<number>(0);

  useEffect(() => {
    const syncViewport = () => {
      setViewportCompact(checkCompactViewport());
      setOverflowBump(0);
    };
    syncViewport();

    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(COMPACT_VIEWPORT_QUERY)
        : null;

    if (mql?.addEventListener) {
      mql.addEventListener('change', syncViewport);
    }
    window.addEventListener('resize', syncViewport);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const width = entry.contentRect.width;
          if (width > 0) {
            setContainerWidth(width);
            setOverflowBump(0);
          }
        }
      });
      observer.observe(containerRef.current);
    }

    return () => {
      if (mql?.removeEventListener) {
        mql.removeEventListener('change', syncViewport);
      }
      window.removeEventListener('resize', syncViewport);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    setOverflowBump(0);
  }, [validTotalPages, validCurrentPage]);

  const baseTier: PaginationTier =
    containerWidth > 0
      ? getPaginationTierForWidth(containerWidth, validTotalPages)
      : viewportCompact
        ? getInitialPaginationTier(validTotalPages)
        : 0;

  const effectiveTier = Math.min(3, baseTier + overflowBump) as PaginationTier;

  // Step down tier dynamically if actual rendered row still exceeds container width (e.g. font scaling or many digits)
  useIsomorphicLayoutEffect(() => {
    const navEl = containerRef.current;
    const rowEl = rowRef.current;
    if (!navEl || !rowEl) return;
    const available = navEl.clientWidth;
    const needed = rowEl.scrollWidth;
    if (available > 0 && needed > available + 1 && effectiveTier < 3) {
      setOverflowBump((prev) => Math.min(3 - baseTier, prev + 1));
    }
  }, [effectiveTier, baseTier, validTotalPages, validCurrentPage, containerWidth]);

  if (!alwaysShow && validTotalPages <= 1 && (!totalItems || totalItems <= (pageSize || 12))) {
    return null;
  }

  const showNavLabels = effectiveTier === 0;
  const maxMiddleSlots = getMaxMiddleSlots(effectiveTier);
  const pages = getPaginationItems(validCurrentPage, validTotalPages, maxMiddleSlots);
  const jumpStep = maxMiddleSlots >= 7 ? 5 : 3;

  return (
    <nav
      ref={containerRef}
      aria-label="Phân trang"
      className={`flex flex-col items-center gap-2 pt-3 pb-2 w-full max-w-full min-w-0 ${className}`}
    >
      {/* Guaranteed single-row Page Controls */}
      <div
        ref={rowRef}
        data-testid="pagination-controls-row"
        data-pagination-tier={effectiveTier}
        className={`pagination-controls-row flex-nowrap overflow-x-auto no-scrollbar py-1 px-0.5 ${
          showNavLabels ? 'gap-1.5' : 'gap-[3px] sm:gap-1'
        }`}
      >
        {/* Prev button */}
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, validCurrentPage - 1))}
          disabled={validCurrentPage <= 1}
          className={`btn-comic text-xs h-8 flex items-center justify-center shrink-0 whitespace-nowrap ${
            showNavLabels ? 'gap-1 px-2.5' : 'w-7 sm:w-8 !px-0'
          } ${
            validCurrentPage <= 1
              ? 'opacity-40 cursor-not-allowed pointer-events-none'
              : 'cursor-pointer'
          }`}
          title="Trang trước"
          aria-label="Trang trước"
        >
          <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={2.5} />
          {showNavLabels && <span className="font-bold">Trước</span>}
        </button>

        {/* Number buttons & interactive ellipsis */}
        {pages.map((p, idx) => {
          if (p === '...') {
            const nextNum = Number(pages[idx + 1]);
            const isLeft = !Number.isNaN(nextNum) && nextNum <= validCurrentPage;
            const jumpTarget = isLeft
              ? Math.max(1, validCurrentPage - jumpStep)
              : Math.min(validTotalPages, validCurrentPage + jumpStep);

            return (
              <button
                key={`ellipsis-${idx}`}
                type="button"
                onClick={() => onPageChange(jumpTarget)}
                className={`h-8 rounded-lg border-2 border-dashed border-[var(--border-ink)]/50 hover:border-[var(--border-ink)] hover:bg-[#FFE600]/20 font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-center transition-all select-none cursor-pointer shrink-0 whitespace-nowrap ${
                  showNavLabels
                    ? 'min-w-[2rem] px-1 text-xs'
                    : 'min-w-[1.625rem] sm:min-w-[2rem] px-0.5 sm:px-1 text-[11px] sm:text-xs'
                }`}
                title={isLeft ? `Lùi ${jumpStep} trang` : `Tiến ${jumpStep} trang`}
                aria-label={isLeft ? `Lùi ${jumpStep} trang` : `Tiến ${jumpStep} trang`}
              >
                ...
              </button>
            );
          }

          const pageNum = Number(p);
          const isActive = pageNum === validCurrentPage;

          return (
            <button
              key={`page-${pageNum}`}
              type="button"
              onClick={() => onPageChange(pageNum)}
              aria-current={isActive ? 'page' : undefined}
              className={`h-8 rounded-lg border-2 flex items-center justify-center font-black transition-all cursor-pointer shrink-0 whitespace-nowrap tabular-nums ${
                showNavLabels
                  ? 'min-w-[2rem] px-1.5 text-xs'
                  : 'min-w-[1.75rem] sm:min-w-[2rem] px-1 sm:px-1.5 text-[11px] sm:text-xs'
              } ${
                isActive
                  ? 'bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm'
                  : 'bg-[var(--surface-card)] text-[var(--ink-secondary)] border-[var(--border-ink)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {pageNum}
            </button>
          );
        })}

        {/* Next button */}
        <button
          type="button"
          onClick={() => onPageChange(Math.min(validTotalPages, validCurrentPage + 1))}
          disabled={validCurrentPage >= validTotalPages}
          className={`btn-comic text-xs h-8 flex items-center justify-center shrink-0 whitespace-nowrap ${
            showNavLabels ? 'gap-1 px-2.5' : 'w-7 sm:w-8 !px-0'
          } ${
            validCurrentPage >= validTotalPages
              ? 'opacity-40 cursor-not-allowed pointer-events-none'
              : 'cursor-pointer'
          }`}
          title="Trang sau"
          aria-label="Trang sau"
        >
          {showNavLabels && <span className="font-bold">Sau</span>}
          <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={2.5} />
        </button>
      </div>

      {/* Info indicator */}
      {showItemCount && (
        <div className="flex items-center justify-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-bold text-[var(--ink-muted)] text-center">
          <span>
            Trang <strong className="text-[var(--ink-primary)]">{validCurrentPage}</strong> / {validTotalPages}
          </span>
          {typeof totalItems === 'number' && (
            <>
              <span>•</span>
              <span>
                Tổng <strong className="text-[var(--ink-primary)]">{totalItems}</strong> mục ({pageSize || 12}/trang)
              </span>
            </>
          )}
        </div>
      )}
    </nav>
  );
};
