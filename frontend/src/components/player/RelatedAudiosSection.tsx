'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Eye, Plus, Sparkles } from 'lucide-react';
import { useAudios } from '@/hooks/useAudio';
import { useRelatedAudios } from '@/hooks/useRelatedAudios';
import { useAuthStore } from '@/stores/authStore';
import {
  filterRelatedAudios,
  getRelatedAudios,
  RelatedAudioMatch,
  RelatedFilterMode,
} from '@/lib/relatedAudios';
import { getOptimizedThumbnailUrl, handleImageFallback } from '@/lib/utils';
import { buildPlayerPath } from '@/lib/slug';
import { AudioItem } from '@/types';

export const RELATED_BATCH_SIZE = 10;

interface RelatedAudiosSectionProps {
  currentAudio: AudioItem;
}

const FILTER_OPTIONS: Array<{ mode: RelatedFilterMode; label: string }> = [
  { mode: 'all', label: 'Tất cả' },
  { mode: 'series', label: 'Cùng bộ' },
  { mode: 'title', label: 'Cùng tên' },
  { mode: 'author', label: 'Cùng tác giả' },
  { mode: 'tag', label: 'Cùng thẻ' },
  { mode: 'category', label: 'Cùng thể loại' },
];

export const RelatedAudiosSection: React.FC<RelatedAudiosSectionProps> = ({ currentAudio }) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const [isNearViewport, setIsNearViewport] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [activeFilter, setActiveFilter] = useState<RelatedFilterMode>('all');
  const [visibleCount, setVisibleCount] = useState<number>(RELATED_BATCH_SIZE);

  useEffect(() => {
    if (isNearViewport || typeof IntersectionObserver === 'undefined') return;
    const target = sectionRef.current;
    if (!target) {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [isNearViewport]);

  const isLive = useAuthStore((s) => s.isLive);
  const serverRelatedQuery = useRelatedAudios(currentAudio.id, {
    enabled: isNearViewport,
    limit: 60,
  });

  const shouldUseFallbackCatalog =
    isNearViewport &&
    (!isLive || serverRelatedQuery.isError || serverRelatedQuery.data === null);

  const fallbackCatalogQuery = useAudios(
    { all: true, fields: 'catalog' },
    { enabled: shouldUseFallbackCatalog }
  );
  const fallbackAudios = fallbackCatalogQuery.data ?? [];

  const allMatches = useMemo(() => {
    if (Array.isArray(serverRelatedQuery.data)) {
      return serverRelatedQuery.data;
    }
    return getRelatedAudios(currentAudio, fallbackAudios);
  }, [serverRelatedQuery.data, currentAudio, fallbackAudios]);

  const isLoadingRelated =
    allMatches.length === 0 &&
    (!isNearViewport ||
      (isLive && serverRelatedQuery.isLoading) ||
      (shouldUseFallbackCatalog && fallbackCatalogQuery.isLoading));

  const countsByMode = useMemo(() => {
    const counts: Record<RelatedFilterMode, number> = {
      all: allMatches.length,
      series: 0,
      title: 0,
      author: 0,
      tag: 0,
      category: 0,
    };
    for (const match of allMatches) {
      if (match.isSameSeries || match.reasons.includes('series')) counts.series += 1;
      if (match.reasons.includes('title')) counts.title += 1;
      if (match.reasons.includes('author')) counts.author += 1;
      if (match.reasons.includes('tag')) counts.tag += 1;
      if (match.reasons.includes('category')) counts.category += 1;
    }
    return counts;
  }, [allMatches]);

  const filteredMatches = useMemo(
    () => filterRelatedAudios(allMatches, activeFilter),
    [allMatches, activeFilter]
  );

  useEffect(() => {
    setActiveFilter('all');
    setVisibleCount(RELATED_BATCH_SIZE);
    if (scrollerRef.current) {
      try {
        scrollerRef.current.scrollLeft = 0;
      } catch {
        // Ignore non-writable scrollLeft mocks in tests
      }
    }
  }, [currentAudio.id]);

  useEffect(() => {
    setVisibleCount(RELATED_BATCH_SIZE);
    if (scrollerRef.current) {
      try {
        scrollerRef.current.scrollLeft = 0;
      } catch {
        // Ignore non-writable scrollLeft mocks in tests
      }
    }
  }, [activeFilter]);

  const visibleMatches = filteredMatches.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredMatches.length - visibleCount);

  const ensureLoaded = () => {
    if (!isNearViewport) {
      setIsNearViewport(true);
    }
  };

  const loadMoreBatch = () => {
    ensureLoaded();
    setVisibleCount((prev) =>
      prev < filteredMatches.length
        ? Math.min(filteredMatches.length, prev + RELATED_BATCH_SIZE)
        : prev
    );
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    ensureLoaded();
    const el = e.currentTarget;
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 160 && remainingCount > 0) {
      loadMoreBatch();
    }
  };

  const handleScrollByDirection = (direction: 'left' | 'right') => {
    ensureLoaded();
    const el = scrollerRef.current;
    if (!el) {
      if (direction === 'right' && remainingCount > 0) loadMoreBatch();
      return;
    }
    const delta = direction === 'right' ? 420 : -420;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: delta, behavior: 'smooth' });
    } else {
      el.scrollLeft += delta;
    }
    if (
      direction === 'right' &&
      remainingCount > 0 &&
      el.scrollLeft + el.clientWidth >= el.scrollWidth - 460
    ) {
      loadMoreBatch();
    }
  };

  const handleSelectRelated = () => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Audio liên quan"
      data-testid="related-audios-section"
      className="card-comic p-4 md:p-5 flex flex-col gap-3 fade-in-comic"
    >
      {/* Header row with title, count & desktop horizontal scroll buttons */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#8338EC] shrink-0" strokeWidth={2.5} />
          <h2 className="font-comic font-extrabold text-sm sm:text-base uppercase text-[var(--ink-primary)] tracking-tight truncate">
            Audio Liên Quan
          </h2>
          {!isLoadingRelated && filteredMatches.length > 0 && (
            <span className="badge-comic badge-comic-yellow text-[10px] font-black shrink-0">
              {filteredMatches.length} bộ
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleScrollByDirection('left')}
            className="w-8 h-8 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-comic-sm flex items-center justify-center hover:bg-[#FFE600] hover:text-[#111113] active:scale-95 transition-all cursor-pointer"
            aria-label="Cuộn danh sách audio liên quan sang trái"
            title="Cuộn sang trái"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={2.5} />
          </button>
          <button
            type="button"
            onClick={() => handleScrollByDirection('right')}
            className="w-8 h-8 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-comic-sm flex items-center justify-center hover:bg-[#FFE600] hover:text-[#111113] active:scale-95 transition-all cursor-pointer"
            aria-label="Cuộn danh sách audio liên quan sang phải"
            title="Cuộn sang phải"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* Filter pills */}
      {!isLoadingRelated && allMatches.length > 0 && (
        <div
          role="tablist"
          aria-label="Lọc audio liên quan"
          className="flex items-center gap-1.5 overflow-x-auto flex-nowrap pb-1 no-scrollbar"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          {FILTER_OPTIONS.filter((opt) => opt.mode === 'all' || countsByMode[opt.mode] > 0).map(
            (opt) => {
              const isActive = activeFilter === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveFilter(opt.mode)}
                  className={`px-2.5 py-1 rounded-lg border-2 text-[11px] font-extrabold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm'
                      : 'bg-[var(--surface-elevated)] text-[var(--ink-secondary)] border-[var(--border-ink)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            }
          )}
        </div>
      )}

      {/* Horizontal Batch-10 Scroller (always reserves height with skeleton while loading) */}
      <div
        ref={scrollerRef}
        data-testid="related-audios-scroller"
        onScroll={handleScroll}
        onTouchStart={(e) => {
          ensureLoaded();
          e.stopPropagation();
        }}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        className="flex overflow-x-auto gap-3.5 py-1 px-0.5 pb-2 no-scrollbar flex-nowrap"
      >
        {isLoadingRelated ? (
          Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={`related-skeleton-${idx}`}
              data-testid="related-audio-skeleton"
              aria-hidden="true"
              className="w-44 sm:w-48 shrink-0 card-comic p-2.5 flex flex-col gap-2 bg-[var(--surface-card)]"
            >
              <div className="w-full aspect-[16/10] rounded-lg border-2 border-[var(--border-ink)]/20 bg-[var(--surface-muted)]" />
              <div className="h-3.5 w-4/5 rounded bg-[var(--surface-muted)]" />
              <div className="h-3 w-3/5 rounded bg-[var(--surface-muted)]" />
            </div>
          ))
        ) : allMatches.length === 0 ? (
          <div className="w-full py-6 text-center text-xs font-semibold text-[var(--ink-muted)]">
            Chưa tìm thấy audio liên quan cho truyện này.
          </div>
        ) : (
          visibleMatches.map((match: RelatedAudioMatch) => {
          const item = match.audio;
          const badgeClass =
            match.primaryLabel === 'Cùng bộ' || match.primaryLabel === 'Cùng tác giả'
              ? 'badge-comic-purple'
              : match.primaryLabel === 'Cùng tên'
                ? 'badge-comic-blue'
                : 'badge-comic-yellow';

          let partBadgeText: string | null = null;
          if (match.isSameSeries) {
            if (match.partRelation === 'next') {
              partBadgeText = match.partNumber ? `Tiếp • P${match.partNumber}` : 'Tiếp theo';
            } else if (match.partRelation === 'prev') {
              partBadgeText = match.partNumber ? `Trước • P${match.partNumber}` : 'Phần trước';
            } else if (match.partNumber) {
              partBadgeText = `Phần ${match.partNumber}`;
            }
          }

          return (
            <Link
              key={item.id}
              to={buildPlayerPath(item)}
              data-testid="related-audio-card"
              onClick={handleSelectRelated}
              className="w-44 sm:w-48 shrink-0 card-comic p-2.5 flex flex-col gap-2 card-comic-interactive cursor-pointer group bg-[var(--surface-card)]"
            >
              <div className="relative w-full aspect-[16/10] rounded-lg border-2 border-[var(--border-ink)] overflow-hidden bg-[#111113]">
                <img
                  src={getOptimizedThumbnailUrl(item.thumbnailUrl, 'card')}
                  alt={item.title}
                  width={320}
                  height={200}
                  loading="lazy"
                  decoding="async"
                  onError={(e) => handleImageFallback(e, item.thumbnailUrl)}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />

                <span className="absolute top-1 left-1 badge-comic badge-comic-purple text-[8px] py-0 px-1 font-black flex items-center gap-0.5">
                  <Eye className="w-2.5 h-2.5" strokeWidth={2.5} />
                  {(item.viewCount || 0).toLocaleString('vi-VN')}
                </span>

                <span className="absolute top-1 right-1 badge-comic badge-comic-yellow text-[8px] py-0 px-1 font-black text-[#111113]">
                  {item.totalEpisodes || item.episodes?.length || 1} TẬP
                </span>

                <span className="absolute bottom-1 left-1 right-1 badge-comic badge-comic-blue text-[8px] py-0 px-1 truncate font-bold text-center justify-center">
                  {item.categoryName || 'Chung'}
                </span>
              </div>

              <div className="flex flex-col flex-1 justify-between gap-1.5 min-w-0">
                <div className="flex flex-col gap-0.5">
                  <h3 className="font-extrabold text-xs text-[var(--ink-primary)] line-clamp-2 leading-snug group-hover:text-[#3A86FF] transition-colors">
                    {item.title}
                  </h3>
                  <span className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                    {item.author || item.channel || 'Chưa rõ'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1 pt-1 border-t border-[var(--border-ink)]/15">
                  <span className={`badge-comic ${badgeClass} text-[9px] py-0 px-1.5 font-black`}>
                    {match.primaryLabel}
                  </span>
                  {partBadgeText && (
                    <span
                      className={`badge-comic ${
                        match.partRelation === 'next' ? 'badge-comic-yellow text-[#111113]' : 'badge-comic-blue'
                      } text-[9px] py-0 px-1.5 font-black shrink-0`}
                    >
                      {partBadgeText}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          );
        })
        )}

        {!isLoadingRelated && remainingCount > 0 && (
          <button
            type="button"
            onClick={loadMoreBatch}
            className="w-40 shrink-0 card-comic p-3 flex flex-col items-center justify-center gap-2 text-center hover:bg-[#FFE600] hover:text-[#111113] transition-colors cursor-pointer"
          >
            <Plus className="w-6 h-6" strokeWidth={2.5} />
            <span className="font-comic font-extrabold text-xs uppercase">
              Xem thêm
            </span>
          </button>
        )}
      </div>
    </section>
  );
};
