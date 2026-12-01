import React, { useEffect, useRef, useState } from 'react';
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

const COMPACT_VIEWPORT_QUERY = '(max-width: 639px)';
const COMPACT_CONTAINER_WIDTH_PX = 440;
const COMPACT_MAX_PAGE_SLOTS = 4;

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

export function getPaginationItems(
  currentPage: number,
  totalPages: number,
  isCompact: boolean
): (number | string)[] {
  const validTotalPages = Math.max(1, totalPages || 1);
  const validCurrentPage = Math.min(Math.max(1, currentPage || 1), validTotalPages);

  if (validTotalPages <= 1) return [1];

  if (isCompact) {
    if (validTotalPages <= COMPACT_MAX_PAGE_SLOTS) {
      return Array.from({ length: validTotalPages }, (_, idx) => idx + 1);
    }
    let start = Math.max(1, validCurrentPage - 1);
    let end = Math.min(validTotalPages, start + COMPACT_MAX_PAGE_SLOTS - 1);
    if (end - start + 1 < COMPACT_MAX_PAGE_SLOTS) {
      start = Math.max(1, end - COMPACT_MAX_PAGE_SLOTS + 1);
    }
    const compactPages: number[] = [];
    for (let i = start; i <= end; i++) {
      compactPages.push(i);
    }
    return compactPages;
  }

  if (validTotalPages <= 7) {
    return Array.from({ length: validTotalPages }, (_, idx) => idx + 1);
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
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() => checkCompactViewport());
  const [isCompactContainer, setIsCompactContainer] = useState<boolean>(false);

  useEffect(() => {
    const syncViewport = () => {
      setIsCompactViewport(checkCompactViewport());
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
            setIsCompactContainer(width < COMPACT_CONTAINER_WIDTH_PX);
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

  const validTotalPages = Math.max(1, totalPages || 1);
  const validCurrentPage = Math.min(Math.max(1, currentPage || 1), validTotalPages);

  if (!alwaysShow && validTotalPages <= 1 && (!totalItems || totalItems <= (pageSize || 12))) {
    return null;
  }

  const isCompact = isCompactViewport || isCompactContainer;
  const pages = getPaginationItems(validCurrentPage, validTotalPages, isCompact);

  return (
    <nav
      ref={containerRef}
      aria-label="Phân trang"
      className={`flex flex-col items-center gap-2 pt-3 pb-2 w-full max-w-full ${className}`}
    >
      {/* Single-row Page Controls */}
      <div
        data-testid="pagination-controls-row"
        className="flex items-center justify-center gap-1 sm:gap-1.5 flex-nowrap max-w-full overflow-x-auto no-scrollbar px-0.5 py-0.5"
      >
        {/* Prev button */}
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, validCurrentPage - 1))}
          disabled={validCurrentPage <= 1}
          className={`btn-comic text-xs h-8 px-2 sm:px-2.5 flex items-center gap-1 shrink-0 whitespace-nowrap ${
            validCurrentPage <= 1
              ? 'opacity-40 cursor-not-allowed pointer-events-none'
              : 'cursor-pointer'
          }`}
          title="Trang trước"
          aria-label="Trang trước"
        >
          <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={2.5} />
          {!isCompact && <span className="hidden sm:inline font-bold">Trước</span>}
        </button>

        {/* Number buttons & interactive ellipsis */}
        {pages.map((p, idx) => {
          if (p === '...') {
            const isLeft = idx === 1;
            const jumpTarget = isLeft
              ? Math.max(1, validCurrentPage - 5)
              : Math.min(validTotalPages, validCurrentPage + 5);

            return (
              <button
                key={`ellipsis-${idx}`}
                type="button"
                onClick={() => onPageChange(jumpTarget)}
                className="min-w-[2rem] h-8 px-1 rounded-lg border-2 border-dashed border-[var(--border-ink)]/50 hover:border-[var(--border-ink)] hover:bg-[#FFE600]/20 text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center justify-center transition-all select-none cursor-pointer shrink-0"
                title={isLeft ? 'Lùi 5 trang' : 'Tiến 5 trang'}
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
              className={`min-w-[2rem] h-8 px-1.5 rounded-lg border-2 flex items-center justify-center text-xs font-black transition-all cursor-pointer shrink-0 ${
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
          className={`btn-comic text-xs h-8 px-2 sm:px-2.5 flex items-center gap-1 shrink-0 whitespace-nowrap ${
            validCurrentPage >= validTotalPages
              ? 'opacity-40 cursor-not-allowed pointer-events-none'
              : 'cursor-pointer'
          }`}
          title="Trang sau"
          aria-label="Trang sau"
        >
          {!isCompact && <span className="hidden sm:inline font-bold">Sau</span>}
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
