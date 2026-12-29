'use client';

import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Library,
  Headphones,
  Share2,
  Heart,
  Disc3,
  Crown,
  Info,
  ChevronUp,
  ChevronDown,
  Eye,
  Youtube,
  History,
  RefreshCw,
  Play,
  Pause,
  Lock,
  Unlock,
  Gauge,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  Moon,
  Search,
  XCircle,
  Check,
  Save,
  ListMusic,
  ArrowLeft,
  Tag,
  Link2,
  Copy,
  ClipboardPaste,
} from 'lucide-react';
import { useAudio, useToggleFavorite } from '@/hooks/useAudio';
import { useMyMembership } from '@/hooks/useMembership';
import { useDelayedFallback } from '@/hooks/useDelayedFallback';
import {
  getEpisodeAccessFlags,
  getYouTubeSyncAccess,
  hasVipFeature,
  type YouTubeSyncDenyReason,
} from '@/lib/vipFeatures';
import { usePlayerStore, htmlAudioEngine } from '@/stores/playerStore';
import {
  clearVideoStreamFailed,
  getAudioEngineMode,
  getStreamQuality,
} from '@/lib/streamConfig';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '@/stores/authStore';
import { PlayerSkeleton } from '@/components/common/Skeletons';
import { Modal } from '@/components/ui/Modal';
import { Slider } from '@/components/ui/Slider';
import { Equalizer } from '@/components/ui/Equalizer';
import { PlaybackSpinner } from '@/components/ui/PlaybackSpinner';
import { formatTime } from '@/lib/utils';
import { formatEpisodeListTitle } from '@/lib/playbackContext';
import { readLocalProgressSnapshot } from '@/lib/progressSnapshot';
import { toast } from '@/components/ui/Toast';
import { Pagination } from '@/components/ui/Pagination';
import { DEFAULT_PAGE_SIZE } from '@/config/pagination';
import { api } from '@/services/api';
import { useQueryClient } from '@tanstack/react-query';
import { ShareStoryModal } from '@/components/community/ShareStoryModal';
import { RelatedAudiosSection } from '@/components/player/RelatedAudiosSection';
import { AppVolumeControl } from '@/components/player/AppVolumeControl';
import {
  applyMappedPositionToAudioCache,
  buildYouTubeUrlAtTimestamp,
  getAbsoluteYouTubeSeconds,
  mapAbsoluteSecondsToEpisode,
  parseCopiedTimeString,
  parseYouTubeTimestampValue,
  syncAudioToYouTubeTimestamp,
} from '@/lib/youtubeSync';
import { resumeAudioContextOnGesture } from '@/lib/backgroundAudioKeeper';
import { buildLibraryFocusPath } from '@/lib/libraryNavigationState';
import { buildAudioSlug, buildPlayerPath, extractAudioIdFromSlug } from '@/lib/slug';
import { syncDocumentCanonicalUrl } from '@/lib/siteConfig';
import { AudioItem, Episode } from '@/types';

export interface PlayerPageProps {
  initialAudio?: AudioItem | null;
}

function useLiveEpisodePosition(isTargetAudioPlaying: boolean, fallbackSeconds: number): number {
  const liveFloor = usePlayerStore((s) =>
    isTargetAudioPlaying ? Math.floor(s.currentTime) : -1
  );
  return isTargetAudioPlaying && liveFloor >= 0 ? liveFloor : fallbackSeconds;
}

const CoverProgressBadge: React.FC<{
  episodeNumber: number;
  episodeDuration: number;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
}> = ({ episodeNumber, episodeDuration, isTargetAudioPlaying, fallbackPosition }) => {
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const pct = Math.min(100, Math.round((pos / Math.max(1, episodeDuration)) * 100));
  return (
    <span className="px-2 py-0.5 rounded-md bg-[#FFE600] text-[#111113] font-mono text-[10px] font-black shadow-sm">
      TẬP {String(episodeNumber || 1).padStart(2, '0')} · {pct}%
    </span>
  );
};

const PlayerYouTubeBadgeLink: React.FC<{
  youtubeVideoId: string;
  activeEp: Episode;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
  mutedBtnClass: string;
  canUseYtSync: boolean;
  onSyncAndPause: (livePos: number, pct: number, absSec: number) => void;
  onLockedClick: (absSec: number, formattedAbs: string) => void;
}> = ({
  youtubeVideoId,
  activeEp,
  isTargetAudioPlaying,
  fallbackPosition,
  mutedBtnClass,
  canUseYtSync,
  onSyncAndPause,
  onLockedClick,
}) => {
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const epDur = activeEp.duration || activeEp.endSeconds - activeEp.startSeconds || 14400;
  const pct = Math.min(100, Math.round((pos / Math.max(1, epDur)) * 100));
  const absSec = getAbsoluteYouTubeSeconds(activeEp, pos);
  const formattedAbs = formatTime(absSec, absSec >= 3600);
  const url = buildYouTubeUrlAtTimestamp(youtubeVideoId, absSec);

  if (!canUseYtSync) {
    return (
      <button
        type="button"
        data-testid="open-youtube-synced-link"
        onClick={() => onLockedClick(absSec, formattedAbs)}
        className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 text-[11px] font-bold hover:text-[#8338EC] whitespace-nowrap ${mutedBtnClass}`}
        title="Tính năng mở YouTube đúng mốc thời gian chỉ dành cho thành viên VIP"
      >
        <Youtube className="w-3.5 h-3.5 shrink-0 text-[#E63946]" strokeWidth={2.25} />
        <Lock className="w-3 h-3 shrink-0 text-[#8338EC]" strokeWidth={2.5} />
        <span>YouTube{absSec > 0 ? ` · ${formattedAbs}` : ''}</span>
      </button>
    );
  }

  return (
    <a
      data-testid="open-youtube-synced-link"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => onSyncAndPause(pos, pct, absSec)}
      className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 text-[11px] font-bold hover:text-[#E63946] whitespace-nowrap ${mutedBtnClass}`}
      title={
        absSec > 0
          ? `Mở trên YouTube tại ${formattedAbs} (tự động đồng bộ mốc nghe)`
          : 'Mở video gốc trên YouTube'
      }
    >
      <Youtube className="w-3.5 h-3.5 shrink-0 text-[#E63946]" strokeWidth={2.25} />
      <span>YouTube{absSec > 0 ? ` · ${formattedAbs}` : ''}</span>
    </a>
  );
};

const PlayerScrubBarSection: React.FC<{
  audio: AudioItem;
  activeEp: Episode;
  episodeDuration: number;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
  isSeekLocked: boolean;
  seekTo: (seconds: number) => void;
  play: (audio: AudioItem, ep?: Episode, seekSeconds?: number) => void;
}> = ({
  audio,
  activeEp,
  episodeDuration,
  isTargetAudioPlaying,
  fallbackPosition,
  isSeekLocked,
  seekTo,
  play,
}) => {
  const [scrubPercent, setScrubPercent] = useState<number | null>(null);
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const rawPercent = Math.min(100, Math.round((pos / Math.max(1, episodeDuration)) * 100));
  const currentPercent = scrubPercent !== null ? scrubPercent : rawPercent;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="w-full"
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        <Slider
          disabled={isSeekLocked}
          value={currentPercent}
          min={0}
          max={100}
          onChange={(e) => {
            if (isSeekLocked) return;
            const val = parseFloat(e.target.value);
            setScrubPercent(val);
            const targetSec = Math.round((val / 100) * episodeDuration);
            if (isTargetAudioPlaying) {
              seekTo(targetSec);
            } else {
              play(audio, activeEp, targetSec);
            }
          }}
          onPointerUp={() => setScrubPercent(null)}
          onTouchEnd={() => setScrubPercent(null)}
          onMouseUp={() => setScrubPercent(null)}
          className={isSeekLocked ? 'cursor-not-allowed opacity-50' : ''}
        />
      </div>
      <div className="flex items-center justify-between font-mono text-xs font-bold text-[var(--ink-secondary)]">
        <span>{formatTime(pos)}</span>
        <span
          className={`text-[10px] font-mono font-extrabold ${
            isSeekLocked ? 'text-[#E63946]' : 'text-[var(--ink-muted)]'
          }`}
        >
          {isSeekLocked ? 'ĐÃ KHÓA TUA' : `${currentPercent}%`}
        </span>
        <span>{formatTime(episodeDuration)}</span>
      </div>
    </div>
  );
};

const LatestTimestampMeta: React.FC<{
  audio: AudioItem;
  episodeDuration: number;
  currentEpisode: Episode | null;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
  ytSyncedInfo: { position: string; epNumber: number } | null;
}> = ({
  audio,
  episodeDuration,
  currentEpisode,
  isTargetAudioPlaying,
  fallbackPosition,
  ytSyncedInfo,
}) => {
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const pct = Math.min(100, Math.round((pos / Math.max(1, episodeDuration)) * 100));

  return (
    <span className="text-xs sm:text-sm font-extrabold text-[var(--ink-primary)] truncate">
      {isTargetAudioPlaying && pos > 0
        ? formatTime(pos)
        : ytSyncedInfo?.position || audio.formattedPosition || '00:00:00'}{' '}
      · Tập{' '}
      {isTargetAudioPlaying && currentEpisode
        ? currentEpisode.episodeNumber
        : ytSyncedInfo?.epNumber || audio.currentEpisodeNumber || 1}{' '}
      <span className="text-[11px] font-mono font-bold text-[var(--ink-secondary)]">
        ({pct}%)
      </span>
    </span>
  );
};

const ActiveEpisodePercentText: React.FC<{
  epDuration: number;
  fallbackPosition: number;
}> = ({ epDuration, fallbackPosition }) => {
  const pos = useLiveEpisodePosition(true, fallbackPosition);
  const pct = Math.min(100, Math.round((pos / Math.max(1, epDuration)) * 100));
  return <>{pct}%</>;
};

const EpisodeBottomProgressBar: React.FC<{
  isThisEpActive: boolean;
  isCompleted: boolean;
  epDuration: number;
  staticPercent: number;
  fallbackPosition: number;
}> = ({ isThisEpActive, isCompleted, epDuration, staticPercent, fallbackPosition }) => {
  const pos = useLiveEpisodePosition(isThisEpActive, fallbackPosition);
  const pct = isThisEpActive
    ? Math.min(100, Math.round((pos / Math.max(1, epDuration)) * 100))
    : staticPercent;
  if (pct <= 0) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 inset-x-0 h-[3px] bg-[var(--surface-muted)]"
    >
      <div
        className={`h-full transition-all duration-300 ${
          isCompleted ? 'bg-[#2A9D8F]' : 'bg-[#3A86FF]'
        }`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
};

const SleepEndCountdownText: React.FC<{
  episodeDuration: number;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
  activePlaybackRate: number;
  variant: 'countdown' | 'button';
  episodeNumber: number;
}> = ({
  episodeDuration,
  isTargetAudioPlaying,
  fallbackPosition,
  activePlaybackRate,
  variant,
  episodeNumber,
}) => {
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const audioSec = Math.max(0, Math.round(episodeDuration - pos));
  const wallSec = Math.max(0, Math.round(audioSec / Math.max(0.25, activePlaybackRate)));
  const audioLabel = formatTime(audioSec, audioSec >= 3600);
  const wallLabel = formatTime(wallSec, wallSec >= 3600);

  if (variant === 'button') {
    return (
      <>
        Hết tập hiện tại (Tập {episodeNumber} · {audioLabel}
        {activePlaybackRate !== 1 ? ` · ~${wallLabel} ở ${activePlaybackRate}x` : ''})
      </>
    );
  }

  return (
    <div className="text-right">
      <strong className="font-mono text-sm text-[#E63946]">{audioLabel}</strong>
      {activePlaybackRate !== 1 && (
        <div className="text-[10px] font-semibold text-[var(--ink-secondary)] font-mono">
          ~{wallLabel} ở {activePlaybackRate}x
        </div>
      )}
    </div>
  );
};

const YtSyncCurrentPositionBox: React.FC<{
  activeEp: Episode;
  youtubeVideoId?: string;
  isTargetAudioPlaying: boolean;
  fallbackPosition: number;
  canCopySyncedUrl: boolean;
  onCopy: () => void;
}> = ({ activeEp, youtubeVideoId, isTargetAudioPlaying, fallbackPosition, canCopySyncedUrl, onCopy }) => {
  const pos = useLiveEpisodePosition(isTargetAudioPlaying, fallbackPosition);
  const absSec = getAbsoluteYouTubeSeconds(activeEp, pos);
  const formattedAbs = formatTime(absSec, absSec >= 3600);
  const hasUrl = Boolean(canCopySyncedUrl && youtubeVideoId && buildYouTubeUrlAtTimestamp(youtubeVideoId, absSec));

  return (
    <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex flex-col gap-2">
      <span className="text-[11px] font-extrabold uppercase text-[var(--ink-secondary)]">
        Mốc đang nghe trên app
      </span>
      <div className="text-xs font-bold text-[var(--ink-primary)]">
        Tập {activeEp.episodeNumber} · {formatTime(pos)} = Tổng YouTube:{' '}
        <span className="font-mono text-[#E63946]">{formattedAbs}</span>
      </div>
      {hasUrl && (
        <button
          type="button"
          onClick={onCopy}
          className="btn-comic btn-comic-yellow text-[11px] py-1.5 px-2.5 self-start font-extrabold"
        >
          <Copy className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
          <span>Sao chép link YT tại mốc này</span>
        </button>
      )}
    </div>
  );
};

const MUTED_CONTROL_BTN_CLASS =
  'border border-black/15 dark:border-white/15 bg-[var(--surface-muted)]/75 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-muted)] hover:border-black/25 dark:hover:border-white/25 transition-colors cursor-pointer';

export const PlayerPage: React.FC<PlayerPageProps> = ({ initialAudio }) => {
  const { id: rawRouteId } = useParams<{ id: string }>();
  const id = extractAudioIdFromSlug(rawRouteId);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isLive } = useAuthStore();
  const { data: myMembership } = useMyMembership();
  const [ytPaywallState, setYtPaywallState] = useState<{
    open: boolean;
    reason: YouTubeSyncDenyReason;
    absSec: number;
    formattedAbs: string;
  } | null>(null);

  const { data: fetchedAudio, isLoading, isError, refetch } = useAudio(id, initialAudio);
  const toggleFavoriteMutation = useToggleFavorite();

  const {
    currentAudio,
    currentEpisode,
    isPlaying,
    isBuffering,
    isRetrying,
    retryAttempt,
    playbackError,
    playbackStatus,
    bufferingStartedAt,
    duration,
    playbackRate,
    sleepTimerMode,
    sleepTimerMinutes,
    sleepTimerEndTimestamp,
    isSeekLocked,
    activeEngine,
    isSwappingToStream,
    youtubeFallbackEnabled,
    setYouTubeFallbackEnabled,
    play,
    pause,
    resume,
    togglePlay,
    retryPlayback,
    seekTo,
    skipSeconds,
    prevEpisode,
    nextEpisode,
    setPlaybackRate,
    setSleepTimer,
    setSleepTimerEndOfEpisode,
    toggleSeekLock,
  } = usePlayerStore(
    useShallow((s) => ({
      currentAudio: s.currentAudio,
      currentEpisode: s.currentEpisode,
      isPlaying: s.isPlaying,
      isBuffering: s.isBuffering,
      isRetrying: s.isRetrying,
      retryAttempt: s.retryAttempt,
      playbackError: s.playbackError,
      playbackStatus: s.playbackStatus,
      bufferingStartedAt: s.bufferingStartedAt,
      duration: s.duration,
      playbackRate: s.playbackRate,
      sleepTimerMode: s.sleepTimerMode,
      sleepTimerMinutes: s.sleepTimerMinutes,
      sleepTimerEndTimestamp: s.sleepTimerEndTimestamp,
      isSeekLocked: s.isSeekLocked,
      activeEngine: s.activeEngine,
      isSwappingToStream: s.isSwappingToStream,
      youtubeFallbackEnabled: s.youtubeFallbackEnabled,
      setYouTubeFallbackEnabled: s.setYouTubeFallbackEnabled,
      play: s.play,
      pause: s.pause,
      resume: s.resume,
      togglePlay: s.togglePlay,
      retryPlayback: s.retryPlayback,
      seekTo: s.seekTo,
      skipSeconds: s.skipSeconds,
      prevEpisode: s.prevEpisode,
      nextEpisode: s.nextEpisode,
      setPlaybackRate: s.setPlaybackRate,
      setSleepTimer: s.setSleepTimer,
      setSleepTimerEndOfEpisode: s.setSleepTimerEndOfEpisode,
      toggleSeekLock: s.toggleSeekLock,
    }))
  );

  const playingFallbackAudio =
    currentAudio && id && String(currentAudio.id) === String(id) ? currentAudio : null;
  const audio = fetchedAudio || playingFallbackAudio;

  // Đồng bộ dữ liệu vừa fetch (sau F5 / đăng nhập / phục hồi từ server) vào session đang tạm dừng nếu mới hơn
  React.useEffect(() => {
    if (fetchedAudio) {
      usePlayerStore.getState().syncHydratedAudio(fetchedAudio);
    }
  }, [fetchedAudio]);

  // Chuẩn hóa URL sang SEO slug (/player/ten-truyen-189) và đồng bộ title/canonical trên client
  React.useEffect(() => {
    if (!audio?.id) return;
    const expectedSlug = buildAudioSlug(audio);
    if (
      rawRouteId &&
      expectedSlug &&
      rawRouteId !== expectedSlug &&
      extractAudioIdFromSlug(rawRouteId) === String(audio.id) &&
      !searchParams.get('t')
    ) {
      const qs = searchParams.toString();
      navigate(buildPlayerPath(audio, qs ? { query: qs } : undefined), { replace: true });
    }
    if (typeof document !== 'undefined' && audio.title) {
      document.title = `${audio.title}${audio.author ? ` - ${audio.author}` : ''} | WaveLink Audio`;
      syncDocumentCanonicalUrl(buildPlayerPath(audio));
    }
  }, [audio?.id, audio?.title, audio?.author, rawRouteId, navigate, searchParams]);

  // Khi quay lại app từ khay ứng dụng / mạng vừa khôi phục, tự đồng bộ lại nếu dữ liệu bị lỗi hoặc chưa đầy đủ
  React.useEffect(() => {
    if (typeof window === 'undefined' || !id) return;
    const handleResumeSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (
        typeof refetch === 'function' &&
        (!fetchedAudio || isError || !fetchedAudio.episodes || fetchedAudio.episodes.length === 0)
      ) {
        void refetch();
      }
    };
    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('online', handleResumeSync);
    return () => {
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
    };
  }, [id, fetchedAudio, isError, refetch]);

  const [isSpeedModalOpen, setIsSpeedModalOpen] = useState(false);
  const [isSleepModalOpen, setIsSleepModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [episodePage, setEpisodePage] = useState(1);
  const [ytSyncedInfo, setYtSyncedInfo] = useState<{ position: string; epNumber: number } | null>(null);
  const [optimisticFavorite, setOptimisticFavorite] = useState<boolean | null>(null);
  const episodeListRef = React.useRef<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<'player' | 'episodes'>('player');
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [isYtSyncModalOpen, setIsYtSyncModalOpen] = useState(false);
  const [ytSyncHours, setYtSyncHours] = useState('');
  const [ytSyncMinutes, setYtSyncMinutes] = useState('');
  const [ytSyncSeconds, setYtSyncSeconds] = useState('');
  const [isApplyingYtSync, setIsApplyingYtSync] = useState(false);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [customSleepMinutes, setCustomSleepMinutes] = useState('');
  const appliedUrlTimestampKeyRef = React.useRef<string | null>(null);

  const touchStartXRef = React.useRef<number | null>(null);
  const touchStartYRef = React.useRef<number | null>(null);
  const touchCurrentXRef = React.useRef<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
    touchCurrentXRef.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    touchCurrentXRef.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const endX =
      touchCurrentXRef.current !== null
        ? touchCurrentXRef.current
        : (e.changedTouches[0]?.clientX ?? touchStartXRef.current);
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    const deltaX = endX - touchStartXRef.current;
    const deltaY = endY - touchStartYRef.current;

    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 50) {
      setActiveTab((prev) => (prev === 'player' ? 'episodes' : 'player'));
    }

    touchStartXRef.current = null;
    touchStartYRef.current = null;
    touchCurrentXRef.current = null;
  };

  const handleToggleSeekLock = () => {
    const nextVal = toggleSeekLock();
    if (nextVal) {
      toast.info('Đã khóa thanh tua thời lượng! Chống chạm nhầm khi nghe.');
    } else {
      toast.success('Đã mở khóa thanh tua thời lượng.');
    }
  };

  const handleEpisodePageChange = (nextPage: number) => {
    setEpisodePage(nextPage);
    if (episodeListRef.current) {
      episodeListRef.current.scrollTop = 0;
      if (typeof episodeListRef.current.scrollTo === 'function') {
        try {
          episodeListRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        } catch {}
      }
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        try {
          window.scrollTo(0, 0);
        } catch {}
      }
    }
  };

  const isTargetAudioPlaying = Boolean(
    audio && currentAudio && String(currentAudio.id) === String(audio.id)
  );
  const isTargetAudioBuffering = Boolean(isTargetAudioPlaying && isPlaying && isBuffering);
  const [showStuckRetry, setShowStuckRetry] = useState(false);

  React.useEffect(() => {
    if (!isTargetAudioBuffering) {
      setShowStuckRetry(false);
      return;
    }
    if (isRetrying) {
      setShowStuckRetry(true);
      return;
    }
    const started = bufferingStartedAt || Date.now();
    const elapsed = Date.now() - started;
    if (elapsed >= 4000) {
      setShowStuckRetry(true);
      return;
    }
    const timer = setTimeout(() => {
      setShowStuckRetry(true);
    }, Math.max(200, 4000 - elapsed));
    return () => clearTimeout(timer);
  }, [isTargetAudioBuffering, isRetrying, bufferingStartedAt]);

  const currentEpisodeRef = React.useRef(currentEpisode);
  currentEpisodeRef.current = currentEpisode;

  const episodesList = React.useMemo(() => audio?.episodes || [], [audio?.episodes]);
  const filteredEpisodes = React.useMemo(() => {
    if (!episodeSearch.trim()) return episodesList;
    const q = episodeSearch.toLowerCase().trim();
    return episodesList.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        String(ep.episodeNumber).includes(q)
    );
  }, [episodesList, episodeSearch]);

  const totalEpisodePages = Math.max(1, Math.ceil(filteredEpisodes.length / DEFAULT_PAGE_SIZE));
  const currentEpisodePage = Math.min(Math.max(1, episodePage), totalEpisodePages);
  const pagedEpisodes = filteredEpisodes.slice(
    (currentEpisodePage - 1) * DEFAULT_PAGE_SIZE,
    currentEpisodePage * DEFAULT_PAGE_SIZE
  );

  const normalizedTags = React.useMemo(() => {
    const rawTags = Array.isArray(audio?.tags) ? audio.tags : [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of rawTags) {
      const text =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && 'name' in item
            ? String((item as { name?: unknown }).name ?? '')
            : '';
      const cleaned = text.replace(/^#/, '').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(cleaned);
    }
    return list;
  }, [audio?.tags]);

  React.useEffect(() => {
    setOptimisticFavorite(null);
  }, [audio?.id, audio?.isFavorite]);

  React.useEffect(() => {
    setIsDescriptionExpanded(false);
    setYtSyncedInfo(null);
  }, [audio?.id]);

  React.useEffect(() => {
    if (sleepTimerMode !== 'duration' || !sleepTimerEndTimestamp) {
      setSleepRemainingSec(0);
      return;
    }

    const updateRemaining = () => {
      setSleepRemainingSec(Math.max(0, Math.ceil((sleepTimerEndTimestamp - Date.now()) / 1000)));
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [sleepTimerMode, sleepTimerEndTimestamp]);

  React.useEffect(() => {
    const rawT = searchParams.get('t');
    if (!rawT || !audio?.id || !audio.episodes || audio.episodes.length === 0) return;

    const dedupeKey = `${audio.id}:${rawT}`;
    if (appliedUrlTimestampKeyRef.current === dedupeKey) return;

    const seconds = parseYouTubeTimestampValue(rawT);
    appliedUrlTimestampKeyRef.current = dedupeKey;

    const clearUrlT = () => {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('t');
      setSearchParams(nextParams, { replace: true });
    };

    const ytSyncAccess = getYouTubeSyncAccess(user, myMembership);
    if (!ytSyncAccess.allowed) {
      clearUrlT();
      toast.info(
        ytSyncAccess.reason === 'quota_exceeded'
          ? 'Bạn đã dùng hết lượt đồng bộ YouTube của gói hiện tại. Vui lòng nâng cấp VIP!'
          : 'Đồng bộ mốc thời gian YouTube (?t=) chỉ dành cho thành viên VIP!'
      );
      return;
    }

    if (seconds !== null && seconds > 0) {
      const mapped = mapAbsoluteSecondsToEpisode(audio, seconds);
      if (mapped) {
        void (async () => {
          try {
            const consumeRes = await api.membership.consumeYouTubeSync(audio.id, seconds, isLive);
            if (!consumeRes.allowed) {
              toast.error(consumeRes.error || 'Không thể đồng bộ thời gian YouTube');
              return;
            }
          } catch {
            // Do not block local preview if network transient error
          }

          const updatedAudio = applyMappedPositionToAudioCache(audio, mapped);
          queryClient.setQueryData(['audio', id], (old: AudioItem | null | undefined) =>
            old ? applyMappedPositionToAudioCache(old, mapped) : updatedAudio
          );
          setYtSyncedInfo({
            position: mapped.formattedEpisodePos,
            epNumber: mapped.episode.episodeNumber,
          });
          const epIdx = episodesList.findIndex((ep) => ep.id === mapped.episode.id);
          if (epIdx !== -1) {
            setEpisodePage(Math.floor(epIdx / DEFAULT_PAGE_SIZE) + 1);
          }

          const canVipAudio = hasVipFeature(user, myMembership, 'vip_audio');
          const epFlags = getEpisodeAccessFlags(audio, mapped.episode, canVipAudio);

          if (isTargetAudioPlaying && !epFlags.isLocked) {
            play(updatedAudio, mapped.episode, mapped.positionSeconds);
          }

          void syncAudioToYouTubeTimestamp(audio, seconds, isLive)
            .then(() => {
              queryClient.invalidateQueries({ queryKey: ['audio'] });
              queryClient.invalidateQueries({ queryKey: ['my-membership'] });
            })
            .catch(() => {});

          toast.success(
            `Đã đồng bộ từ YouTube (${mapped.formattedAbsolute}) → Tập ${mapped.episode.episodeNumber} (${mapped.formattedEpisodePos})`
          );
        })();
      }
    }

    clearUrlT();
  }, [
    audio,
    episodesList,
    id,
    isLive,
    isTargetAudioPlaying,
    myMembership,
    play,
    queryClient,
    searchParams,
    setSearchParams,
    user,
  ]);

  const showSkeletonFallback = useDelayedFallback(isLoading && !audio, 180);

  if (showSkeletonFallback) {
    return <PlayerSkeleton />;
  }

  if (isLoading && !audio) {
    return <div className="w-full max-w-6xl mx-auto px-4 md:px-6 min-h-[60vh]" />;
  }

  if (!audio) {
    if (isError) {
      return (
        <div className="w-full max-w-lg mx-auto flex flex-col items-center justify-center p-10 text-center gap-4 fade-in-comic">
          <div className="w-16 h-16 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic">
            <RefreshCw className="w-8 h-8" strokeWidth={2.25} />
          </div>
          <h3 className="font-extrabold text-lg text-[var(--ink-primary)] uppercase">
            Mất kết nối tạm thời khi tải audio
          </h3>
          <div className="flex items-center gap-2.5 flex-wrap justify-center">
            <button
              type="button"
              onClick={() => typeof refetch === 'function' && void refetch()}
              className="btn-comic btn-comic-primary text-xs"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Thử tải lại</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/library')}
              className="btn-comic text-xs"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Về Thư Viện</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-lg mx-auto flex flex-col items-center justify-center p-10 text-center gap-4 fade-in-comic">
        <div className="w-16 h-16 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic">
          <Disc3 className="w-8 h-8" strokeWidth={2.25} />
        </div>
        <h3 className="font-extrabold text-lg text-[var(--ink-primary)] uppercase">
          Không tìm thấy bản ghi audio
        </h3>
        <button
          type="button"
          onClick={() => navigate('/library')}
          className="btn-comic btn-comic-primary text-xs"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Về Thư Viện</span>
        </button>
      </div>
    );
  }

  const canAccessVipAudio = hasVipFeature(user, myMembership, 'vip_audio');
  const isVipOrAdmin = canAccessVipAudio;
  const ytSyncAccess = getYouTubeSyncAccess(user, myMembership);
  const isVipAudio = Boolean(audio.isVIPOnly || audio.isVipOnly);
  const isGuest = !user || user.isGuest || user.role === 'GUEST';

  const isFavorite = optimisticFavorite !== null ? optimisticFavorite : Boolean(audio.isFavorite);

  const handleToggleFavorite = () => {
    const nextVal = !isFavorite;
    setOptimisticFavorite(nextVal);
    toggleFavoriteMutation.mutate(audio.id, {
      onError: () => {
        setOptimisticFavorite(!nextVal);
        toast.error('Không thể cập nhật trạng thái yêu thích');
      },
    });
    if (nextVal) {
      toast.success('Đã thêm vào danh sách yêu thích!');
    } else {
      toast.info('Đã xóa khỏi danh sách yêu thích.');
    }
  };

  const isEpLocked = (ep: { episodeNumber: number; isVip?: boolean; isFreePreview?: boolean; isLocked?: boolean }) =>
    getEpisodeAccessFlags(audio, ep, canAccessVipAudio).isLocked;

  const handleLockedEpisodeAction = (customMsg?: string) => {
    const freeLimit =
      audio.freeEpisodesCount !== undefined && audio.freeEpisodesCount !== null
        ? Math.max(0, Number(audio.freeEpisodesCount))
        : 1;
    const defaultVipMsg =
      freeLimit <= 0
        ? 'Truyện này chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để nghe!'
        : `Từ Tập ${freeLimit + 1} trở đi chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để tiếp tục nghe!`;

    if (isGuest) {
      toast.info(customMsg || 'Tập VIP chỉ dành cho thành viên. Vui lòng đăng nhập để nghe!');
      navigate('/login');
    } else {
      toast.error(customMsg || defaultVipMsg);
      navigate('/membership');
    }
  };

  const activeEp =
    isTargetAudioPlaying && currentEpisode
      ? currentEpisode
      : audio.episodes?.find(
          (e) =>
            (audio.currentEpisodeId && e.id === audio.currentEpisodeId) ||
            (audio.currentEpisodeNumber && e.episodeNumber === audio.currentEpisodeNumber)
        ) ||
        audio.episodes?.[0] || {
          id: 1,
          episodeNumber: 1,
          title: 'Tập 1',
          startSeconds: 0,
          endSeconds: 14400,
          duration: 14400,
        };

  const episodeDuration =
    activeEp.duration || activeEp.endSeconds - activeEp.startSeconds || 14400;
  const fallbackPosition = audio.lastPositionSeconds || 0;
  const getCurrentPositionForAction = () =>
    isTargetAudioPlaying ? usePlayerStore.getState().currentTime : fallbackPosition;

  const isEndOfEpisodeSleep = sleepTimerMode === 'end_of_episode';
  const hasActiveSleepTimer = isEndOfEpisodeSleep || Boolean(sleepTimerMinutes);
  const activePlaybackRate = Math.max(0.25, playbackRate || 1);
  const getEndOfEpisodeRemainingLabels = () => {
    const posNow = getCurrentPositionForAction();
    const audioSec = Math.max(0, Math.round(episodeDuration - posNow));
    const wallSec = Math.max(0, Math.round(audioSec / activePlaybackRate));
    return {
      audioLabel: formatTime(audioSec, audioSec >= 3600),
      wallLabel: formatTime(wallSec, wallSec >= 3600),
    };
  };

  const resolveAutoAdvanceEpisode = (ep: Episode, posSeconds: number): { ep: Episode; pos: number } => {
    const epDur = ep.duration || ep.endSeconds - ep.startSeconds || 14400;
    const atEnd = epDur > 0 && posSeconds >= Math.max(1, epDur - 5);
    if (!atEnd || !Array.isArray(audio.episodes) || audio.episodes.length <= 1) {
      return { ep, pos: posSeconds };
    }
    const idx = audio.episodes.findIndex(
      (item) => String(item.id) === String(ep.id) || item.episodeNumber === ep.episodeNumber
    );
    if (idx !== -1 && idx + 1 < audio.episodes.length) {
      return { ep: audio.episodes[idx + 1], pos: 0 };
    }
    return { ep, pos: posSeconds };
  };

  const handleMasterPlay = () => {
    resumeAudioContextOnGesture();
    if (isEpLocked(activeEp)) {
      handleLockedEpisodeAction();
      return;
    }
    if (isTargetAudioPlaying) {
      if ((isTargetAudioBuffering && (showStuckRetry || isRetrying)) || (playbackStatus === 'error' || Boolean(playbackError))) {
        retryPlayback();
        return;
      }
      togglePlay();
    } else {
      const nextSelection = resolveAutoAdvanceEpisode(activeEp, fallbackPosition);
      if (isEpLocked(nextSelection.ep)) {
        handleLockedEpisodeAction('Tập tiếp theo chỉ dành riêng cho thành viên VIP.');
        return;
      }
      htmlAudioEngine.primeUserGesture();
      play(audio, nextSelection.ep, nextSelection.pos > 0 ? nextSelection.pos : undefined);
    }
  };

  const handleResumeShortcut = () => {
    if (isTargetAudioPlaying && currentEpisode) {
      if (isEpLocked(currentEpisode)) {
        handleLockedEpisodeAction('Tập cần nghe tiếp chỉ dành riêng cho thành viên VIP.');
        return;
      }
      if (isTargetAudioBuffering || Boolean(playbackError) || playbackStatus === 'error') {
        retryPlayback();
        return;
      }
      if (!isPlaying) {
        htmlAudioEngine.primeUserGesture();
        resume();
      }
      return;
    }

    const snap = readLocalProgressSnapshot(audio.id);
    const epId = snap?.episodeId || audio.currentEpisodeId;
    const epNum = snap?.episodeNumber || audio.currentEpisodeNumber || 1;
    const targetEp =
      audio.episodes?.find((e) => (epId && String(e.id) === String(epId)) || e.episodeNumber === epNum) ||
      audio.episodes?.[0];
    if (targetEp && isEpLocked(targetEp)) {
      handleLockedEpisodeAction('Tập cần nghe tiếp chỉ dành riêng cho thành viên VIP.');
      return;
    }
    if (targetEp) {
      const snapPos =
        snap &&
        (String(snap.episodeId) === String(targetEp.id) || snap.episodeNumber === targetEp.episodeNumber)
          ? snap.positionSeconds
          : 0;
      const bestPos = Math.max(audio.lastPositionSeconds || 0, targetEp.positionSeconds || 0, snapPos);
      const nextSelection = resolveAutoAdvanceEpisode(targetEp, bestPos);
      if (isEpLocked(nextSelection.ep)) {
        handleLockedEpisodeAction('Tập tiếp theo chỉ dành riêng cho thành viên VIP.');
        return;
      }
      htmlAudioEngine.primeUserGesture();
      play(audio, nextSelection.ep, nextSelection.pos > 0 ? nextSelection.pos : undefined);
    }
  };

  const handleShare = () => {
    setIsShareModalOpen(true);
  };

  const handleRefreshMetadata = async () => {
    setIsRefreshing(true);
    try {
      toast.info('Đang làm mới thông tin từ YouTube...');
      await api.audio.refreshAudio(audio.id);
      queryClient.invalidateQueries({ queryKey: ['audio', audio.id] });
      toast.success('Đã cập nhật dữ liệu mới nhất!');
    } catch {
      toast.error('Lỗi khi làm mới audio');
    } finally {
      setIsRefreshing(false);
    }
  };

  const descriptionText = audio.description || '';
  const shouldCollapseDescription =
    descriptionText.length > 160 || descriptionText.split(/\r?\n/).length > 3;

  const hasManualHms =
    ytSyncHours.trim() !== '' || ytSyncMinutes.trim() !== '' || ytSyncSeconds.trim() !== '';
  const effectiveSyncSeconds = hasManualHms
    ? Math.max(
        0,
        (Math.max(0, parseInt(ytSyncHours, 10) || 0)) * 3600 +
          (Math.max(0, parseInt(ytSyncMinutes, 10) || 0)) * 60 +
          (Math.max(0, parseInt(ytSyncSeconds, 10) || 0))
      )
    : null;

  const previewYtMapped =
    effectiveSyncSeconds !== null
      ? mapAbsoluteSecondsToEpisode(audio, effectiveSyncSeconds)
      : null;

  const clearYtSyncFields = () => {
    setYtSyncHours('');
    setYtSyncMinutes('');
    setYtSyncSeconds('');
  };

  const applyCopiedTimeToHms = (rawText: string): number | null => {
    const parsedSec = parseCopiedTimeString(rawText);
    if (parsedSec === null) return null;
    setYtSyncHours(String(Math.floor(parsedSec / 3600)));
    setYtSyncMinutes(String(Math.floor((parsedSec % 3600) / 60)));
    setYtSyncSeconds(String(parsedSec % 60));
    return parsedSec;
  };

  const handleHmsFieldChange = (field: 'h' | 'm' | 's', value: string) => {
    if (field === 'h') setYtSyncHours(value);
    else if (field === 'm') setYtSyncMinutes(value);
    else setYtSyncSeconds(value);
  };

  const handleHmsPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (!pasted) return;
    if (/[:/\s]|h|m|s|g|p/i.test(pasted) && applyCopiedTimeToHms(pasted) !== null) {
      e.preventDefault();
    }
  };

  const handleOpenYouTubeSynced = (livePos?: number, pct?: number, absSec?: number) => {
    if (activeEp?.id) {
      const posToSave = livePos ?? getCurrentPositionForAction();
      const pctToSave =
        pct ?? Math.min(100, Math.round((posToSave / Math.max(1, episodeDuration)) * 100));
      Promise.resolve(
        api.progress.updateProgress(
          {
            audioId: audio.id,
            episodeId: activeEp.id,
            positionSeconds: Math.round(posToSave),
            progressPercent: pctToSave,
            completed: pctToSave >= 98,
          },
          isLive
        )
      ).catch(() => {});
      queryClient.invalidateQueries({ queryKey: ['audio'] });
    }
    void api.membership
      .consumeYouTubeSync(audio.id, absSec ?? getAbsoluteYouTubeSeconds(activeEp, livePos ?? getCurrentPositionForAction()), isLive)
      .then((res) => {
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        if (!res.allowed && res.code === 'YT_SYNC_QUOTA_EXCEEDED') {
          toast.error(res.error || 'Bạn đã dùng hết lượt đồng bộ YouTube của gói hiện tại.');
        }
      })
      .catch(() => {});
    if (isTargetAudioPlaying && isPlaying) {
      pause();
    }
  };

  const handleCopySyncedYouTubeUrl = async () => {
    if (!audio.youtubeVideoId) return;
    const posNow = getCurrentPositionForAction();
    const absSec = getAbsoluteYouTubeSeconds(activeEp, posNow);
    const formattedAbs = formatTime(absSec, absSec >= 3600);
    const url = buildYouTubeUrlAtTimestamp(audio.youtubeVideoId, absSec);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`Đã sao chép link YouTube tại ${formattedAbs}`);
    } catch {
      toast.error('Không sao chép được vào clipboard');
    }
  };

  const handlePasteYtSyncTime = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const parsedSec = text ? applyCopiedTimeToHms(text) : null;
      if (parsedSec !== null) {
        toast.success(`Đã dán mốc thời gian ${formatTime(parsedSec, parsedSec >= 3600)}`);
      } else {
        toast.error('Không nhận diện được thời gian hợp lệ (VD: 01:23:45, 23:45, 1h23m45s)');
      }
    } catch {
      toast.error('Không đọc được clipboard, vui lòng dán trực tiếp vào ô Giờ / Phút / Giây');
    }
  };

  const handleApplyYouTubeSync = async () => {
    if (!ytSyncAccess.allowed) {
      setIsYtSyncModalOpen(false);
      setYtPaywallState({
        open: true,
        reason: ytSyncAccess.reason,
        absSec: effectiveSyncSeconds ?? 0,
        formattedAbs: formatTime(effectiveSyncSeconds ?? 0, (effectiveSyncSeconds ?? 0) >= 3600),
      });
      return;
    }
    if (effectiveSyncSeconds === null) {
      toast.error('Vui lòng nhập hoặc dán mốc thời gian Giờ / Phút / Giây');
      return;
    }
    setIsApplyingYtSync(true);
    try {
      const consumeRes = await api.membership.consumeYouTubeSync(audio.id, effectiveSyncSeconds, isLive);
      if (!consumeRes.allowed) {
        setIsYtSyncModalOpen(false);
        setYtPaywallState({
          open: true,
          reason:
            consumeRes.code === 'YT_SYNC_QUOTA_EXCEEDED'
              ? 'quota_exceeded'
              : consumeRes.code === 'FEATURE_DISABLED'
                ? 'feature_disabled'
                : 'vip_required',
          absSec: effectiveSyncSeconds,
          formattedAbs: formatTime(effectiveSyncSeconds, effectiveSyncSeconds >= 3600),
        });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        return;
      }

      const mapped = await syncAudioToYouTubeTimestamp(audio, effectiveSyncSeconds, isLive);
      if (!mapped) {
        toast.error('Không tìm thấy danh sách tập để đồng bộ thời gian');
        return;
      }

      const updatedAudio = applyMappedPositionToAudioCache(audio, mapped);
      queryClient.setQueryData(['audio', id], (old: AudioItem | null | undefined) =>
        old ? applyMappedPositionToAudioCache(old, mapped) : updatedAudio
      );
      queryClient.invalidateQueries({ queryKey: ['audio'] });
      queryClient.invalidateQueries({ queryKey: ['my-membership'] });
      setYtSyncedInfo({
        position: mapped.formattedEpisodePos,
        epNumber: mapped.episode.episodeNumber,
      });

      const epIdx = episodesList.findIndex((ep) => ep.id === mapped.episode.id);
      if (epIdx !== -1) {
        setEpisodePage(Math.floor(epIdx / DEFAULT_PAGE_SIZE) + 1);
      }

      if (isTargetAudioPlaying && !isEpLocked(mapped.episode)) {
        play(updatedAudio, mapped.episode, mapped.positionSeconds);
      }

      setIsYtSyncModalOpen(false);
      clearYtSyncFields();
      toast.success(
        `Đã đồng bộ về Tập ${mapped.episode.episodeNumber} (${mapped.formattedEpisodePos})`
      );
    } catch {
      toast.error('Lỗi khi lưu đồng bộ thời gian YouTube');
    } finally {
      setIsApplyingYtSync(false);
    }
  };

  return (
    <div
      className="w-full max-w-6xl mx-auto px-4 md:px-6 flex flex-col pb-40 md:pb-28 gap-4 fade-in-comic select-none sm:select-auto"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* 1. Top Sub-Bar Navigation */}
      <div className="flex items-center justify-between gap-2 pt-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.history.length > 1 ? navigate(-1) : navigate('/library')}
            className="btn-comic w-9 h-9 !px-0 shrink-0"
            title="Quay lại"
            aria-label="Quay lại"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={2.5} />
          </button>
          <button
            type="button"
            onClick={() => navigate(buildLibraryFocusPath(audio, user?.id))}
            className="btn-comic w-9 h-9 !px-0 shrink-0"
            title="Quay về thư viện"
            aria-label="Quay về thư viện"
          >
            <Library className="w-4 h-4" strokeWidth={2.5} />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleShare}
            className="w-9 h-9 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] flex items-center justify-center text-[var(--ink-primary)] shadow-comic-sm hover:bg-[var(--surface-muted)] cursor-pointer"
            title="Chia sẻ"
            aria-label="Chia sẻ audio"
          >
            <Share2 className="w-4 h-4" strokeWidth={2.25} />
          </button>
          <button
            type="button"
            onClick={handleToggleFavorite}
            className="w-9 h-9 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] flex items-center justify-center shadow-comic-sm hover:bg-[var(--surface-muted)] cursor-pointer transition-transform"
            title="Yêu thích"
            aria-label="Yêu thích audio"
            aria-pressed={isFavorite}
          >
            <Heart
              className={`w-4 h-4 transition-transform ${
                isFavorite
                  ? 'text-[#E63946] fill-[#E63946] scale-110'
                  : 'text-[var(--ink-primary)]'
              }`}
              strokeWidth={2.5}
            />
          </button>
        </div>
      </div>

      {/* Mobile Tab Navigation Bar (hidden on lg+ where both panels show side-by-side) */}
      <div className="grid grid-cols-2 lg:hidden gap-2 w-full">
        <button
          type="button"
          onClick={() => setActiveTab('player')}
          className={`h-10 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'player'
              ? 'border-2 bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm'
              : MUTED_CONTROL_BTN_CLASS
          }`}
        >
          <Headphones className="w-4 h-4 shrink-0" strokeWidth={2.25} />
          <span>Trình Phát</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('episodes')}
          className={`h-10 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'episodes'
              ? 'border-2 bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm'
              : MUTED_CONTROL_BTN_CLASS
          }`}
        >
          <ListMusic className="w-4 h-4 shrink-0" strokeWidth={2.25} />
          <span>Danh Sách Tập</span>
        </button>
      </div>

      {/* Adaptive 2-Column Workspace on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Player Console */}
        <div
          className={`lg:col-span-7 flex-col gap-4 fade-in-comic ${
            activeTab === 'player' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* 1. Compact Header Card: Cover, Title, Concise Inline Meta */}
          <div className="card-comic p-3.5 md:p-5 flex flex-col gap-3 relative">
            <div
              data-testid="player-cover-frame"
              className="relative w-full rounded-xl border-2 border-[var(--border-ink)] overflow-hidden bg-[#111113] shadow-comic-sm"
            >
              <img
                data-testid="player-cover-image"
                className="w-full h-auto block object-contain"
                src={audio.thumbnailUrl || '/wavelink-icon.png'}
                alt={audio.title}
                width={640}
                height={360}
                {...({ fetchpriority: 'high' } as Record<string, string>)}
                decoding="sync"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />

              <div className="absolute top-2 right-2 z-10">
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide backdrop-blur-sm ${
                    isTargetAudioBuffering
                      ? 'bg-[#FFE600] text-[#111113]'
                      : isTargetAudioPlaying && isPlaying
                        ? 'bg-[#E63946] text-white'
                        : 'bg-black/60 text-white'
                  }`}
                >
                  {isTargetAudioBuffering
                    ? isRetrying
                      ? `● THỬ LẠI (${retryAttempt || 1})`
                      : '● ĐANG TẢI...'
                    : isTargetAudioPlaying && isPlaying
                      ? '● ĐANG PHÁT'
                      : 'SẴN SÀNG'}
                </span>
              </div>

              <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-white z-10">
                <CoverProgressBadge
                  episodeNumber={activeEp.episodeNumber || 1}
                  episodeDuration={episodeDuration}
                  isTargetAudioPlaying={isTargetAudioPlaying}
                  fallbackPosition={fallbackPosition}
                />
                {(audio.isVIPOnly || audio.isVipOnly) && (
                  <span className="px-2 py-0.5 rounded-md bg-[#8338EC] text-white text-[10px] font-black inline-flex items-center gap-1">
                    <Crown className="w-3 h-3" strokeWidth={2.5} /> VIP
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <h1
                data-testid="player-audio-title"
                className="font-extrabold text-base sm:text-xl text-[var(--ink-primary)] leading-snug whitespace-normal break-words"
              >
                {audio.title}
              </h1>

              {/* Plain-text metadata strip without heavy pill borders */}
              <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs font-semibold text-[var(--ink-secondary)]">
                <span className="text-[#3A86FF] font-extrabold">{audio.categoryName || 'Chung'}</span>
                <span aria-hidden="true">·</span>
                <span>{audio.totalEpisodes || audio.episodes?.length || 1} tập</span>
                <span aria-hidden="true">·</span>
                <span>{audio.formattedDuration || '24h 00m'}</span>
                {audio.viewCount !== undefined && audio.viewCount !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Eye className="w-3 h-3" strokeWidth={2.25} />
                      {Number(audio.viewCount).toLocaleString('vi-VN')}
                    </span>
                  </>
                )}
              </div>

              {/* Author + subtle borderless utility links */}
              <div className="flex items-center justify-between gap-2 pt-1 flex-wrap text-xs">
                <span className="font-semibold text-[var(--ink-secondary)] truncate">
                  Tác giả: <strong className="text-[var(--ink-primary)]">{audio.author || 'Chưa rõ'}</strong>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="open-yt-sync-btn"
                    onClick={() => setIsYtSyncModalOpen(true)}
                    className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 text-[11px] font-bold hover:text-[#3A86FF] whitespace-nowrap ${MUTED_CONTROL_BTN_CLASS}`}
                    title={
                      ytSyncAccess.allowed
                        ? 'Đồng bộ mốc thời gian nghe hai chiều giữa YouTube và WaveLink'
                        : 'Đặc quyền VIP: Đồng bộ mốc thời gian nghe hai chiều giữa YouTube và WaveLink'
                    }
                  >
                    {ytSyncAccess.allowed ? (
                      <Link2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                    ) : (
                      <Lock className="w-3 h-3 shrink-0 text-[#8338EC]" strokeWidth={2.5} />
                    )}
                    <span>Đồng bộ YT</span>
                    {!ytSyncAccess.allowed && (
                      <span className="px-1 py-0 rounded bg-[#8338EC] text-white text-[8px] font-black">
                        VIP
                      </span>
                    )}
                  </button>
                  {audio.youtubeVideoId && (
                    <PlayerYouTubeBadgeLink
                      youtubeVideoId={audio.youtubeVideoId}
                      activeEp={activeEp}
                      isTargetAudioPlaying={isTargetAudioPlaying}
                      fallbackPosition={fallbackPosition}
                      mutedBtnClass={MUTED_CONTROL_BTN_CLASS}
                      canUseYtSync={ytSyncAccess.allowed}
                      onSyncAndPause={(posNow, pctNow, absSec) => handleOpenYouTubeSynced(posNow, pctNow, absSec)}
                      onLockedClick={(absSec, formattedAbs) =>
                        setYtPaywallState({
                          open: true,
                          reason: ytSyncAccess.reason,
                          absSec,
                          formattedAbs,
                        })
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 2. Main Playback Console (Centered Hero Play Control right above the fold) */}
          <div className="card-comic !overflow-visible p-4 md:p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 text-xs pb-2 border-b border-black/10 dark:border-white/10 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Equalizer isPlaying={isTargetAudioPlaying && isPlaying} />
                <span className="font-extrabold text-[var(--ink-primary)] truncate">
                  {activeEp.title}
                </span>
              </div>
              <AppVolumeControl />
            </div>

            {/* Scrub Bar */}
            <PlayerScrubBarSection
              audio={audio}
              activeEp={activeEp}
              episodeDuration={episodeDuration}
              isTargetAudioPlaying={isTargetAudioPlaying}
              fallbackPosition={fallbackPosition}
              isSeekLocked={isSeekLocked}
              seekTo={seekTo}
              play={play}
            />

            {/* Hàng 3 nút chính nổi bật: Hẹn giờ ngủ, PLAY CHÍNH, Khóa màn hình */}
            <div
              data-testid="player-lower-controls"
              className="flex items-center justify-center gap-7 py-1"
            >
              <button
                type="button"
                onClick={() => setIsSleepModalOpen(true)}
                className={`relative w-11 h-11 rounded-full flex items-center justify-center ${
                  hasActiveSleepTimer
                    ? 'bg-[#FFE600] text-[#111113] border border-[#111113]/50 cursor-pointer transition-colors'
                    : MUTED_CONTROL_BTN_CLASS
                }`}
                title={
                  isEndOfEpisodeSleep
                    ? `Hẹn giờ tắt: hết Tập ${activeEp.episodeNumber}`
                    : sleepRemainingSec > 0
                      ? `Hẹn giờ tắt: còn ${formatTime(sleepRemainingSec, sleepRemainingSec >= 3600)}`
                      : 'Hẹn giờ tắt'
                }
                aria-label="Chọn giờ ngủ"
              >
                <Moon className="w-5 h-5" strokeWidth={2.25} />
                {(isEndOfEpisodeSleep || sleepRemainingSec > 0) && (
                  <span
                    data-testid="sleep-timer-countdown-badge"
                    className="absolute -top-2 -right-2 px-1.5 py-0.5 rounded-full border border-[#111113] bg-[#E63946] text-white font-mono text-[9px] font-black leading-none shadow-comic-sm whitespace-nowrap"
                  >
                    {isEndOfEpisodeSleep
                      ? `Hết T${activeEp.episodeNumber}`
                      : formatTime(sleepRemainingSec, sleepRemainingSec >= 3600)}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={handleMasterPlay}
                aria-busy={isTargetAudioBuffering}
                className={`w-16 h-16 rounded-full border-2 border-[#111113] ${
                  isTargetAudioPlaying && !isTargetAudioBuffering && (playbackStatus === 'error' || Boolean(playbackError))
                    ? 'bg-[#E63946] text-white'
                    : isTargetAudioPlaying && isPlaying
                      ? 'bg-[#FFE600] text-[#111113]'
                      : 'bg-[#3A86FF] text-white'
                } flex items-center justify-center shadow-comic hover:scale-105 active:translate-y-0.5 transition-all cursor-pointer`}
                title={
                  isTargetAudioBuffering
                    ? 'Đang tải âm thanh (Chạm để thử lại)'
                    : isTargetAudioPlaying && (playbackStatus === 'error' || Boolean(playbackError))
                      ? 'Lỗi phát âm thanh - Chạm để thử lại'
                      : isTargetAudioPlaying && isPlaying
                        ? 'Tạm dừng'
                        : 'Phát'
                }
                aria-label={
                  isTargetAudioBuffering
                    ? 'Đang tải âm thanh'
                    : isTargetAudioPlaying && (playbackStatus === 'error' || Boolean(playbackError))
                      ? 'Thử lại'
                      : isTargetAudioPlaying && isPlaying
                        ? 'Tạm dừng'
                        : 'Phát'
                }
              >
                {isTargetAudioBuffering ? (
                  <PlaybackSpinner
                    size={28}
                    thickness={3.5}
                    color="#111113"
                    trackColor="rgba(17, 17, 19, 0.2)"
                    label="Đang tải âm thanh"
                  />
                ) : isTargetAudioPlaying && (playbackStatus === 'error' || Boolean(playbackError)) ? (
                  <RefreshCw className="w-7 h-7" strokeWidth={2.5} />
                ) : isTargetAudioPlaying && isPlaying ? (
                  <Pause className="w-8 h-8 fill-current" strokeWidth={2.5} />
                ) : (
                  <Play className="w-8 h-8 fill-current ml-0.5" strokeWidth={2.5} />
                )}
              </button>

              <button
                type="button"
                data-testid="toggle-seek-lock-btn"
                onClick={handleToggleSeekLock}
                aria-pressed={isSeekLocked}
                aria-label={
                  isSeekLocked ? 'Mở khóa thanh tiến trình phát' : 'Khóa thanh tiến trình phát'
                }
                title={
                  isSeekLocked
                    ? 'Mở khóa thanh tiến trình phát'
                    : 'Khóa thanh tiến trình phát chống chạm nhầm'
                }
                className={`w-11 h-11 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  isSeekLocked
                    ? 'bg-[#E63946]/90 text-white border border-[#E63946]'
                    : MUTED_CONTROL_BTN_CLASS
                }`}
              >
                {isSeekLocked ? (
                  <Lock className="w-5 h-5" strokeWidth={2.25} />
                ) : (
                  <Unlock className="w-5 h-5" strokeWidth={2.25} />
                )}
              </button>
            </div>

            {/* Hàng 4 nút điều chỉnh phụ nhẹ nhàng (nền & viền mờ để giữ điểm nhấn vào nút Play) */}
            {(() => {
              const activeEpIndex = episodesList.findIndex((e) => e.id === activeEp.id);
              const upcomingEp =
                activeEpIndex !== -1 && activeEpIndex + 1 < episodesList.length
                  ? episodesList[activeEpIndex + 1]
                  : null;
              return (
                <div
                  data-testid="player-upper-controls"
                  className="grid grid-cols-4 gap-1.5 pt-2.5 border-t border-black/10 dark:border-white/10"
                >
                  <button
                    type="button"
                    onClick={() => setIsSpeedModalOpen(true)}
                    className={`h-9 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap ${MUTED_CONTROL_BTN_CLASS}`}
                    title="Chọn tốc độ phát (x1, x1.5, x2...)"
                  >
                    <Gauge className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                    <span>{playbackRate}x</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (isTargetAudioPlaying) skipSeconds(-10);
                      else play(audio, activeEp, Math.max(0, getCurrentPositionForAction() - 10));
                    }}
                    className={`h-9 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap ${MUTED_CONTROL_BTN_CLASS}`}
                    title="Tua lùi 10s"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                    <span>-10s</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (isTargetAudioPlaying) skipSeconds(10);
                      else play(audio, activeEp, getCurrentPositionForAction() + 10);
                    }}
                    className={`h-9 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap ${MUTED_CONTROL_BTN_CLASS}`}
                    title="Tua tới 10s"
                  >
                    <RotateCw className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                    <span>+10s</span>
                  </button>

                  <button
                    type="button"
                    data-testid="player-next-episode-btn"
                    disabled={!upcomingEp}
                    onClick={() => {
                      if (!upcomingEp) return;
                      if (isEpLocked(upcomingEp)) {
                        handleLockedEpisodeAction(
                          'Tập tiếp theo chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói!'
                        );
                        return;
                      }
                      if (isTargetAudioPlaying) {
                        nextEpisode();
                      } else {
                        play(audio, upcomingEp, undefined);
                      }
                    }}
                    className={`h-9 px-2 rounded-lg text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${MUTED_CONTROL_BTN_CLASS}`}
                    title={upcomingEp ? `Chuyển sang Tập ${upcomingEp.episodeNumber}` : 'Đã ở tập cuối'}
                    aria-label="Chuyển tập tiếp theo"
                  >
                    <SkipForward className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                    <span>Tập sau</span>
                  </button>
                </div>
              );
            })()}

            {isTargetAudioPlaying &&
            !playbackError &&
            ((activeEngine === 'youtube' && isSwappingToStream) ||
              (activeEngine === 'stream' && isTargetAudioBuffering && !showStuckRetry)) ? (
              <div
                data-testid="player-engine-status"
                className="flex items-center justify-center pt-1 fade-in-comic"
              >
                <span className="text-[11px] font-bold text-[var(--ink-secondary)]">
                  {activeEngine === 'youtube' && isSwappingToStream
                    ? 'Đang phát YouTube dự phòng · Đang tải thẻ Audio...'
                    : 'Đang chuyển đổi từ YouTube sang thẻ Audio...'}
                </span>
              </div>
            ) : null}

            {getAudioEngineMode() === 'stream' && isTargetAudioPlaying ? (
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap fade-in-comic">
                <span
                  data-testid="player-engine-status-badge"
                  className={`badge-comic ${
                    activeEngine === 'youtube' ? 'badge-comic-yellow' : 'badge-comic-teal'
                  } text-[10px] font-black`}
                >
                  {activeEngine === 'youtube'
                    ? 'Dự phòng YouTube (tốn 4G hơn)'
                    : getStreamQuality() === 'standard'
                      ? 'Direct Audio · Tiêu chuẩn (~56 MB/h)'
                      : 'Direct Audio · Tiết kiệm 4G (~21 MB/h)'}
                </span>
                {activeEngine === 'youtube' && audio.streamStatus !== 'FAILED' && (
                  <button
                    type="button"
                    data-testid="player-recover-stream-btn"
                    onClick={() => {
                      clearVideoStreamFailed(audio.youtubeVideoId);
                      retryPlayback();
                    }}
                    className="btn-comic btn-comic-teal text-[10px] py-0.5 px-2.5 font-black shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={2.5} />
                    <span>Chuyển lại Audio</span>
                  </button>
                )}
              </div>
            ) : null}

            {(isTargetAudioBuffering && showStuckRetry) || (isTargetAudioPlaying && playbackError) ? (
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap fade-in-comic">
                <span className="text-[11px] font-bold text-[var(--ink-secondary)]">
                  {playbackError
                    ? playbackError
                    : isRetrying
                      ? `Đang thử kết nối lại (lần ${retryAttempt || 1})...`
                      : 'Đang tải luồng âm thanh...'}
                </span>
                <button
                  type="button"
                  data-testid="player-retry-btn"
                  onClick={() => retryPlayback()}
                  className="btn-comic btn-comic-yellow text-[11px] py-1 px-2.5 font-black shrink-0"
                >
                  <RefreshCw className="w-3 h-3" strokeWidth={2.5} />
                  <span>Thử lại</span>
                </button>
                {playbackError && !youtubeFallbackEnabled ? (
                  <button
                    type="button"
                    data-testid="player-enable-yt-fallback-btn"
                    onClick={() => {
                      setYouTubeFallbackEnabled(true);
                      retryPlayback();
                    }}
                    className="btn-comic text-[11px] py-1 px-2.5 font-black shrink-0"
                  >
                    <span>Bật dự phòng YT</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 3A. Mốc nghe gần nhất (UI Card độc lập) */}
          <section
            data-testid="latest-listening-timestamp-card"
            className="card-comic p-4 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[#FFE600] text-[#111113] flex items-center justify-center shrink-0 shadow-comic-sm">
                <History className="w-4 h-4 shrink-0" strokeWidth={2.4} />
              </div>
              <div className="flex flex-col min-w-0 gap-0.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--ink-muted)]">
                  Mốc nghe gần nhất
                </span>
                <LatestTimestampMeta
                  audio={audio}
                  episodeDuration={episodeDuration}
                  currentEpisode={currentEpisode}
                  isTargetAudioPlaying={isTargetAudioPlaying}
                  fallbackPosition={fallbackPosition}
                  ytSyncedInfo={ytSyncedInfo}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleResumeShortcut}
              className="btn-comic btn-comic-primary text-xs py-1.5 px-3 shrink-0 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" strokeWidth={2.5} />
              <span>Nghe tiếp</span>
            </button>
          </section>

          {/* 3B. Mô tả video & Thẻ (UI Card độc lập) */}
          <section
            data-testid="audio-description-card"
            className="card-comic p-4 flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-extrabold text-[var(--ink-primary)] uppercase tracking-wide">
                Mô tả video
              </span>
              <div
                className={`whitespace-pre-line text-xs sm:text-sm text-[var(--ink-secondary)] leading-relaxed break-words ${
                  shouldCollapseDescription && !isDescriptionExpanded ? 'line-clamp-3' : ''
                }`}
              >
                {descriptionText ? (
                  descriptionText
                ) : (
                  <span className="italic text-[var(--ink-muted)]">
                    Không có mô tả cho audio này.
                  </span>
                )}
              </div>
              {shouldCollapseDescription && (
                <button
                  type="button"
                  data-testid="toggle-description-btn"
                  aria-expanded={isDescriptionExpanded}
                  onClick={() => setIsDescriptionExpanded((prev) => !prev)}
                  className="self-start inline-flex items-center gap-1 pt-0.5 text-[11px] font-extrabold text-[#3A86FF] hover:underline cursor-pointer"
                >
                  {isDescriptionExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                      <span>Thu gọn mô tả</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                      <span>Xem thêm mô tả</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {normalizedTags.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-2.5 border-t border-black/10 dark:border-white/10 text-[11px]">
                <span className="font-bold text-[var(--ink-muted)] inline-flex items-center gap-1 mr-0.5">
                  <Tag className="w-3 h-3 text-[#3A86FF]" strokeWidth={2.25} />
                  <span>Thẻ gắn ({normalizedTags.length}):</span>
                </span>
                {normalizedTags.map((tagName) => (
                  <button
                    key={tagName}
                    type="button"
                    onClick={() => navigate(`/library?search=${encodeURIComponent(tagName)}`)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center hover:text-[#3A86FF] ${MUTED_CONTROL_BTN_CLASS}`}
                  >
                    #{tagName}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Episodes List (Always visible on Desktop, Tab 2 on Mobile) */}
        <div
          className={`lg:col-span-5 card-comic p-4 flex-col gap-3 fade-in-comic lg:sticky lg:top-20 ${
            activeTab === 'episodes' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between pb-2.5 border-b-2 border-[var(--border-ink)] gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="font-extrabold text-base uppercase text-[var(--ink-primary)] truncate">
                Danh sách tập
              </h3>
              <span className="badge-comic badge-comic-yellow text-[10px] font-black shrink-0">
                {audio.episodes?.length || 0} tập
              </span>
            </div>
            <button
              type="button"
              onClick={handleRefreshMetadata}
              disabled={isRefreshing}
              className="btn-comic text-[11px] h-8 px-2.5 shrink-0 whitespace-nowrap"
              title="Đồng bộ lại thông tin từ YouTube"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>

          <div className="relative w-full">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={episodeSearch}
              onChange={(e) => {
                setEpisodeSearch(e.target.value);
                setEpisodePage(1);
              }}
              placeholder="Tìm kiếm tập (số tập hoặc tên tập)..."
              className="input-comic pl-9 pr-8 py-2 text-xs"
            />
            {episodeSearch && (
              <button
                type="button"
                onClick={() => {
                  setEpisodeSearch('');
                  setEpisodePage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                title="Xóa tìm kiếm"
              >
                <XCircle className="w-4 h-4" />
              </button>
            )}
          </div>

          {pagedEpisodes.length === 0 ? (
            <div className="p-6 text-center text-xs font-semibold text-[var(--ink-muted)] bg-[var(--surface-elevated)] rounded-xl border border-dashed border-[var(--border-ink)]/40">
              {episodeSearch
                ? 'Không tìm thấy tập nào khớp với từ khóa tìm kiếm.'
                : 'Chưa có danh sách tập.'}
            </div>
          ) : (
            <div
              ref={episodeListRef}
              data-testid="episode-list-container"
              className="flex flex-col gap-2.5 lg:max-h-[62vh] lg:overflow-y-auto pr-1.5 pb-1"
            >
              {pagedEpisodes.map((ep) => {
                const isThisEpActive = isTargetAudioPlaying && currentEpisode?.id === ep.id;
                const isThisEpError =
                  isThisEpActive &&
                  !isTargetAudioBuffering &&
                  (playbackStatus === 'error' || Boolean(playbackError));
                const isThisEpLoading = isThisEpActive && isTargetAudioBuffering;
                const isThisEpPlaying =
                  isThisEpActive && isPlaying && !isThisEpLoading && !isThisEpError;
                const epDuration =
                  ep.duration || Math.max(1, ep.endSeconds - ep.startSeconds) || 14400;
                const staticEpPercent = Math.min(100, Math.round(ep.progressPercent || 0));
                const isCompleted = ep.completed || staticEpPercent >= 98;
                const epFlags = getEpisodeAccessFlags(audio, ep, canAccessVipAudio);
                const epLocked = epFlags.isLocked;
                const epIsVip = epFlags.isVip;
                const epIsFreePreview = epFlags.isFreePreview;
                const epDisplayTitle = formatEpisodeListTitle(ep);

                return (
                  <div
                    key={ep.id}
                    data-testid={`episode-card-${ep.episodeNumber}`}
                    onClick={() => {
                      if (epLocked) {
                        handleLockedEpisodeAction();
                        return;
                      }
                      if (isThisEpError || (isThisEpLoading && showStuckRetry)) {
                        retryPlayback();
                        return;
                      }
                      if (isThisEpActive && !isThisEpLoading) {
                        togglePlay();
                        return;
                      }
                      htmlAudioEngine.primeUserGesture();
                      const liveEpPos = isThisEpActive ? usePlayerStore.getState().currentTime : ep.positionSeconds || 0;
                      const isDoneAtClick =
                        isCompleted || liveEpPos >= epDuration - 5;
                      const startTarget = isDoneAtClick
                        ? 0
                        : ep.positionSeconds && ep.positionSeconds > 0
                          ? ep.positionSeconds
                          : undefined;
                      play(audio, ep, startTarget);
                    }}
                    className={`card-comic-sm shrink-0 relative overflow-hidden px-3 py-2.5 min-h-[58px] flex items-center justify-between gap-3 cursor-pointer transition-all ${
                      epLocked
                        ? 'bg-[#8338EC]/10 border-[#8338EC]/50 opacity-90 hover:bg-[#8338EC]/15'
                        : isThisEpError
                          ? 'bg-[#E63946]/10 !border-2 !border-[#E63946] shadow-comic-sm'
                          : isThisEpActive
                            ? 'bg-[var(--surface-accent-soft)] !border-2 !border-[#FFE600] shadow-comic-sm'
                            : 'bg-[var(--surface-elevated)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        data-testid={`episode-play-state-${ep.episodeNumber}`}
                        aria-label={
                          epLocked
                            ? `Tập ${ep.episodeNumber} khóa VIP`
                            : isThisEpLoading
                              ? `Tập ${ep.episodeNumber} đang tải`
                              : isThisEpError
                                ? `Tập ${ep.episodeNumber} lỗi - chạm để thử lại`
                                : isThisEpPlaying
                                  ? `Tạm dừng Tập ${ep.episodeNumber}`
                                  : isThisEpActive
                                    ? `Tiếp tục phát Tập ${ep.episodeNumber}`
                                    : `Phát Tập ${ep.episodeNumber}`
                        }
                        className={`w-9 h-9 rounded-lg border-2 border-[#111113] flex items-center justify-center shrink-0 shadow-comic-sm ${
                          epLocked
                            ? 'bg-[#8338EC] text-white font-bold'
                            : isThisEpError
                              ? 'bg-[#E63946] text-white font-black'
                              : isThisEpActive
                                ? 'bg-[#FFE600] text-[#111113] font-black'
                                : isCompleted
                                  ? 'bg-[#2A9D8F] text-white'
                                  : 'bg-[var(--surface-card)] text-[var(--ink-primary)] border-[var(--border-ink)] font-bold text-xs'
                        }`}
                      >
                        {epLocked ? (
                          <Lock className="w-4 h-4 text-[#FFE600]" strokeWidth={2.5} />
                        ) : isThisEpLoading ? (
                          <PlaybackSpinner
                            size={16}
                            thickness={2.5}
                            color="#111113"
                            trackColor="rgba(17, 17, 19, 0.2)"
                          />
                        ) : isThisEpError ? (
                          <RefreshCw className="w-4 h-4" strokeWidth={2.5} />
                        ) : isThisEpPlaying ? (
                          <Pause className="w-4 h-4 fill-current" strokeWidth={2.5} />
                        ) : isThisEpActive ? (
                          <Play className="w-4 h-4 fill-current ml-0.5" strokeWidth={2.5} />
                        ) : isCompleted ? (
                          <Check className="w-4 h-4" strokeWidth={3} />
                        ) : (
                          `T${ep.episodeNumber}`
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                        <span className="font-extrabold text-xs sm:text-[13px] text-[var(--ink-primary)] leading-snug break-words">
                          {epDisplayTitle}
                        </span>
                        {epIsFreePreview && (
                          <span
                            data-testid={`episode-free-preview-badge-${ep.episodeNumber}`}
                            className="badge-comic badge-comic-teal text-[8px] py-0 px-1 font-black shrink-0"
                          >
                            <Eye className="w-2.5 h-2.5" /> MIỄN PHÍ
                          </span>
                        )}
                        {epIsVip && (
                          <span
                            data-testid={`episode-vip-badge-${ep.episodeNumber}`}
                            className="badge-comic badge-comic-purple text-[8px] py-0 px-1 font-black shrink-0"
                          >
                            <Crown className="w-2.5 h-2.5 text-[#FFE600]" /> VIP
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      data-testid={`episode-status-badge-${ep.episodeNumber}`}
                      className={`badge-comic shrink-0 ${
                        epLocked
                          ? 'badge-comic-purple'
                          : isThisEpActive
                            ? 'badge-comic-yellow'
                            : isCompleted
                              ? 'badge-comic-teal'
                              : staticEpPercent > 0
                                ? 'badge-comic-blue'
                                : 'badge-comic-white'
                      } text-[9px] font-mono`}
                    >
                      {epLocked ? (
                        <span className="flex items-center gap-0.5">
                          <Lock className="w-2.5 h-2.5" /> KHÓA VIP
                        </span>
                      ) : isThisEpActive ? (
                        <ActiveEpisodePercentText
                          epDuration={epDuration}
                          fallbackPosition={ep.positionSeconds || fallbackPosition}
                        />
                      ) : isCompleted ? (
                        'ĐÃ XONG'
                      ) : staticEpPercent > 0 ? (
                        `ĐÃ NGHE ${staticEpPercent}%`
                      ) : (
                        'CHƯA NGHE'
                      )}
                    </span>

                    {!epLocked && (isThisEpActive || staticEpPercent > 0) && (
                      <EpisodeBottomProgressBar
                        isThisEpActive={isThisEpActive}
                        isCompleted={isCompleted}
                        epDuration={epDuration}
                        staticPercent={staticEpPercent}
                        fallbackPosition={ep.positionSeconds || fallbackPosition}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <Pagination
            currentPage={currentEpisodePage}
            totalPages={totalEpisodePages}
            totalItems={filteredEpisodes.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={handleEpisodePageChange}
          />
        </div>
      </div>

      {/* Audio liên quan ở cuối trang Player */}
      <RelatedAudiosSection currentAudio={audio} />

      {/* Speed Selection Modal */}
      <Modal
        isOpen={isSpeedModalOpen}
        onClose={() => setIsSpeedModalOpen(false)}
        title="TỐC ĐỘ PHÁT AUDIO"
        showFooter={false}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <p className="text-[11px] sm:text-xs text-[var(--ink-secondary)] font-semibold">
            Tốc độ tiêu chuẩn (Tự động lưu lại cho tất cả audio):
          </p>
          <div className="grid grid-cols-3 gap-2">
            {[1.0, 1.5, 2.0].map((s) => {
              const isSelected = Math.abs(playbackRate - s) < 0.05;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setPlaybackRate(s, user?.id);
                    setIsSpeedModalOpen(false);
                  }}
                  className={`btn-comic text-sm py-2.5 font-black flex items-center justify-center gap-1 ${
                    isSelected ? 'btn-comic-yellow' : ''
                  }`}
                >
                  <span>{s}x</span>
                  {isSelected && <Check className="w-4 h-4" strokeWidth={3} />}
                </button>
              );
            })}
          </div>

          <p className="text-[11px] sm:text-xs text-[var(--ink-muted)] font-semibold mt-1">
            Các mức điều chỉnh khác:
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {[0.5, 0.75, 1.25, 1.75].map((s) => {
              const isSelected = Math.abs(playbackRate - s) < 0.05;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setPlaybackRate(s, user?.id);
                    setIsSpeedModalOpen(false);
                  }}
                  className={`btn-comic text-xs py-1.5 font-bold flex items-center justify-center gap-0.5 ${
                    isSelected ? 'btn-comic-yellow' : ''
                  }`}
                >
                  <span>{s}x</span>
                  {isSelected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                </button>
              );
            })}
          </div>

          <div className="card-comic-sm p-2.5 bg-[var(--surface-accent-soft)] text-[11px] text-[var(--ink-primary)] font-bold flex items-center gap-2">
            <Save className="w-4 h-4 shrink-0" strokeWidth={2.25} />
            <span>
              Tốc độ đã chọn ({playbackRate}x) sẽ được giữ nguyên khi bạn nghe truyện khác hoặc đổi tập.
            </span>
          </div>
        </div>
      </Modal>

      {/* Sleep Timer Modal */}
      <Modal
        isOpen={isSleepModalOpen}
        onClose={() => setIsSleepModalOpen(false)}
        title="HẸN GIỜ TẮT NHẠC"
        showFooter={false}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {(isEndOfEpisodeSleep || sleepRemainingSec > 0) && (
            <div
              data-testid="sleep-modal-countdown"
              className="card-comic-sm p-2.5 bg-[#FFFBEB] dark:bg-[#2F2614] border-2 border-[#111113] flex items-center justify-between gap-2 text-xs font-bold text-[var(--ink-primary)]"
            >
              <span>
                {isEndOfEpisodeSleep
                  ? `Tắt khi hết Tập ${activeEp.episodeNumber}:`
                  : 'Đang đếm ngược tắt nhạc:'}
              </span>
              {isEndOfEpisodeSleep ? (
                <SleepEndCountdownText
                  episodeDuration={episodeDuration}
                  isTargetAudioPlaying={isTargetAudioPlaying}
                  fallbackPosition={fallbackPosition}
                  activePlaybackRate={activePlaybackRate}
                  variant="countdown"
                  episodeNumber={activeEp.episodeNumber}
                />
              ) : (
                <div className="text-right">
                  <strong className="font-mono text-sm text-[#E63946]">
                    {formatTime(sleepRemainingSec, sleepRemainingSec >= 3600)}
                  </strong>
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] sm:text-xs text-[var(--ink-secondary)] font-semibold">
            Tự động tạm dừng sau:
          </p>
          <div className="grid grid-cols-2 gap-2">
            {[15, 30, 45, 60].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => {
                  setSleepTimer(mins);
                  setIsSleepModalOpen(false);
                  toast.success(`Đã hẹn giờ tắt sau ${mins} phút`);
                }}
                className={`btn-comic text-xs py-2 ${
                  sleepTimerMode === 'duration' && sleepTimerMinutes === mins
                    ? 'btn-comic-yellow'
                    : ''
                }`}
              >
                {mins} phút
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="sleep-end-of-episode-btn"
            onClick={() => {
              setSleepTimerEndOfEpisode();
              setIsSleepModalOpen(false);
              const { audioLabel, wallLabel } = getEndOfEpisodeRemainingLabels();
              const speedSuffix =
                activePlaybackRate !== 1 ? ` · ~${wallLabel} ở ${activePlaybackRate}x` : '';
              toast.success(
                `Đã hẹn giờ tắt khi hết Tập ${activeEp.episodeNumber} (còn ${audioLabel}${speedSuffix})`
              );
            }}
            className={`btn-comic text-xs py-2 font-bold justify-center ${
              isEndOfEpisodeSleep
                ? 'btn-comic-yellow'
                : 'bg-[var(--surface-accent-soft)] hover:bg-[#FFE600] hover:text-[#111113]'
            }`}
          >
            {isSleepModalOpen ? (
              <SleepEndCountdownText
                episodeDuration={episodeDuration}
                isTargetAudioPlaying={isTargetAudioPlaying}
                fallbackPosition={fallbackPosition}
                activePlaybackRate={activePlaybackRate}
                variant="button"
                episodeNumber={activeEp.episodeNumber}
              />
            ) : (
              `Hết tập hiện tại (Tập ${activeEp.episodeNumber})`
            )}
          </button>

          <div className="flex items-center gap-2 pt-1 border-t border-[var(--border-ink)]/15">
            <input
              data-testid="custom-sleep-minutes-input"
              aria-label="Số phút hẹn giờ ngủ tùy chỉnh"
              type="number"
              min={1}
              max={480}
              value={customSleepMinutes}
              onChange={(e) => setCustomSleepMinutes(e.target.value)}
              placeholder="Số phút tùy chỉnh (1-480)..."
              className="input-comic text-xs font-mono flex-1 py-1.5 px-2.5"
            />
            <button
              type="button"
              data-testid="apply-custom-sleep-btn"
              onClick={() => {
                const mins = parseInt(customSleepMinutes, 10);
                if (!Number.isFinite(mins) || mins < 1 || mins > 480) {
                  toast.error('Vui lòng nhập số phút từ 1 đến 480');
                  return;
                }
                setSleepTimer(mins);
                setCustomSleepMinutes('');
                setIsSleepModalOpen(false);
                toast.success(`Đã hẹn giờ tắt sau ${mins} phút`);
              }}
              className="btn-comic btn-comic-yellow text-xs py-1.5 px-3 font-black shrink-0"
            >
              Đặt
            </button>
          </div>

          <p className="text-[11px] text-[var(--ink-secondary)] font-medium leading-snug">
            Âm lượng sẽ giảm dần trong 5 giây cuối trước khi tắt để tránh giật mình.
          </p>

          {hasActiveSleepTimer && (
            <button
              type="button"
              onClick={() => {
                setSleepTimer(null);
                setIsSleepModalOpen(false);
                toast.info('Đã hủy hẹn giờ tắt');
              }}
              className="btn-comic btn-comic-red text-xs py-2 mt-0.5"
            >
              Hủy hẹn giờ (
              {isEndOfEpisodeSleep
                ? `Hết Tập ${activeEp.episodeNumber}`
                : sleepRemainingSec > 0
                  ? formatTime(sleepRemainingSec, sleepRemainingSec >= 3600)
                  : `${sleepTimerMinutes}m`}
              )
            </button>
          )}
        </div>
      </Modal>

      {/* Share to Community Modal */}
      <ShareStoryModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        audio={{
          id: audio.id,
          title: audio.title,
          author: audio.author,
          thumbnailUrl: audio.thumbnailUrl,
        }}
      />

      {/* YouTube Bidirectional Timestamp Sync Modal */}
      <Modal
        isOpen={isYtSyncModalOpen}
        onClose={() => {
          setIsYtSyncModalOpen(false);
          clearYtSyncFields();
        }}
        title="ĐỒNG BỘ THỜI GIAN YOUTUBE"
        showFooter={false}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {isYtSyncModalOpen && (
            <YtSyncCurrentPositionBox
              activeEp={activeEp}
              youtubeVideoId={audio.youtubeVideoId}
              isTargetAudioPlaying={isTargetAudioPlaying}
              fallbackPosition={fallbackPosition}
              canCopySyncedUrl={ytSyncAccess.allowed}
              onCopy={handleCopySyncedYouTubeUrl}
            />
          )}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase text-[var(--ink-primary)]">
                Nhập mốc thời gian (Giờ / Phút / Giây)
              </span>
              <button
                type="button"
                data-testid="paste-yt-time-btn"
                onClick={handlePasteYtSyncTime}
                className={`inline-flex items-center gap-1.5 rounded-lg text-[11px] py-1 px-2.5 shrink-0 font-extrabold ${MUTED_CONTROL_BTN_CLASS}`}
                title="Dán chuỗi thời gian từ clipboard (01:23:45, 23:45, 1h23m45s...)"
              >
                <ClipboardPaste className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                <span>Dán thời gian</span>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-0.5 text-[10px] font-bold text-[var(--ink-secondary)]">
                <span>Giờ</span>
                <input
                  data-testid="yt-sync-hours"
                  type="number"
                  min={0}
                  max={99}
                  value={ytSyncHours}
                  onChange={(e) => handleHmsFieldChange('h', e.target.value)}
                  onPaste={handleHmsPaste}
                  placeholder="0"
                  className="input-comic text-xs font-mono text-center py-1.5 px-2"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] font-bold text-[var(--ink-secondary)]">
                <span>Phút</span>
                <input
                  data-testid="yt-sync-minutes"
                  type="number"
                  min={0}
                  max={59}
                  value={ytSyncMinutes}
                  onChange={(e) => handleHmsFieldChange('m', e.target.value)}
                  onPaste={handleHmsPaste}
                  placeholder="00"
                  className="input-comic text-xs font-mono text-center py-1.5 px-2"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] font-bold text-[var(--ink-secondary)]">
                <span>Giây</span>
                <input
                  data-testid="yt-sync-seconds"
                  type="number"
                  min={0}
                  max={59}
                  value={ytSyncSeconds}
                  onChange={(e) => handleHmsFieldChange('s', e.target.value)}
                  onPaste={handleHmsPaste}
                  placeholder="00"
                  className="input-comic text-xs font-mono text-center py-1.5 px-2"
                />
              </label>
            </div>
            <p className="text-[11px] font-semibold text-[var(--ink-secondary)] leading-snug">
              Dán nhanh chuỗi thời gian đã copy (<code>01:23:45</code>, <code>23:45</code>,{' '}
              <code>1h23m45s</code>, <code>1 giờ 23 phút 45 giây</code>) để tự điền.
            </p>
          </div>

          {previewYtMapped && (
            <div
              data-testid="yt-sync-preview"
              className="card-comic-sm p-2.5 bg-[var(--surface-elevated)] border-2 border-[#2A9D8F] text-xs font-bold text-[var(--ink-primary)]"
            >
              → Sẽ đồng bộ về <strong>Tập {previewYtMapped.episode.episodeNumber}</strong> ·{' '}
              <span className="font-mono">{previewYtMapped.formattedEpisodePos}</span> (
              {previewYtMapped.progressPercent}%)
            </div>
          )}

          {ytSyncAccess.allowed ? (
            <button
              type="button"
              data-testid="apply-yt-sync-btn"
              disabled={effectiveSyncSeconds === null || isApplyingYtSync}
              onClick={handleApplyYouTubeSync}
              className="btn-comic btn-comic-primary text-xs py-2.5 font-black w-full justify-center disabled:opacity-50"
            >
              {isApplyingYtSync ? 'Đang đồng bộ...' : 'Áp dụng & Lưu Mốc Nghe'}
            </button>
          ) : (
            <button
              type="button"
              data-testid="yt-sync-upgrade-btn"
              onClick={() => {
                setIsYtSyncModalOpen(false);
                navigate(isGuest ? '/login' : '/membership');
              }}
              className="btn-comic btn-comic-yellow text-xs py-2.5 font-black w-full justify-center"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {ytSyncAccess.reason === 'quota_exceeded'
                  ? 'Hết lượt đồng bộ — Nâng cấp gói VIP'
                  : isGuest
                    ? 'Đăng nhập / Nâng cấp VIP để áp dụng'
                    : 'Nâng cấp VIP để áp dụng'}
              </span>
            </button>
          )}
        </div>
      </Modal>

      {/* VIP YouTube Sync Paywall Modal */}
      <Modal
        isOpen={Boolean(ytPaywallState?.open)}
        onClose={() => setYtPaywallState(null)}
        title="ĐẶC QUYỀN VIP · ĐỒNG BỘ YOUTUBE"
        showFooter={false}
        size="sm"
      >
        <div className="flex flex-col gap-3" data-testid="yt-sync-paywall-modal">
          <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex items-start gap-2.5">
            <Crown className="w-5 h-5 text-[#8338EC] shrink-0 mt-0.5" strokeWidth={2.5} />
            <div className="flex flex-col gap-1 text-xs">
              <span className="font-black text-[var(--ink-primary)]">
                {ytPaywallState?.reason === 'quota_exceeded'
                  ? 'Đã hết lượt đồng bộ YouTube của gói hiện tại'
                  : ytPaywallState?.reason === 'feature_disabled'
                    ? 'Gói hiện tại chưa bật quyền Đồng bộ YouTube'
                    : 'Mở khóa Đồng bộ YouTube 2 chiều'}
              </span>
              <span className="font-semibold text-[var(--ink-secondary)] leading-relaxed">
                {ytPaywallState?.reason === 'quota_exceeded'
                  ? 'Nâng cấp lên gói VIP 3 Tháng (5.000 lượt) hoặc VIP 1 Năm (Không giới hạn) để tiếp tục mở YouTube đúng giây đang nghe.'
                  : ytPaywallState && ytPaywallState.absSec > 0
                    ? `Nâng cấp VIP để mở YouTube ngay tại mốc ${ytPaywallState.formattedAbs} và đồng bộ 2 chiều giữa YouTube & WaveLink.`
                    : 'Thành viên VIP có thể đồng bộ 2 chiều và mở video YouTube đúng ngay mốc thời gian đang nghe.'}
              </span>
            </div>
          </div>

          <button
            type="button"
            data-testid="yt-paywall-upgrade-cta"
            onClick={() => {
              setYtPaywallState(null);
              navigate(isGuest ? '/login' : '/membership');
            }}
            className="btn-comic btn-comic-yellow text-xs py-2.5 font-black w-full justify-center"
          >
            <Crown className="w-4 h-4" />
            <span>
              {isGuest
                ? 'Đăng nhập để dùng VIP'
                : ytPaywallState?.absSec
                  ? `Nâng cấp VIP — Mở tiếp tại ${ytPaywallState.formattedAbs}`
                  : 'Nâng cấp gói VIP ngay'}
            </span>
          </button>

          {audio.youtubeVideoId && (
            <a
              data-testid="yt-paywall-open-start-link"
              href={`https://www.youtube.com/watch?v=${audio.youtubeVideoId}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setYtPaywallState(null)}
              className="btn-comic text-xs py-2 font-bold w-full justify-center bg-[var(--surface-elevated)]"
            >
              <Youtube className="w-4 h-4 text-[#E63946]" />
              <span>Mở YouTube từ đầu (00:00)</span>
            </a>
          )}
        </div>
      </Modal>
    </div>
  );
};
