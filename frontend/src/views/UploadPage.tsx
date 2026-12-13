'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Youtube,
  Gauge,
  LogIn,
  Crown,
  AlertTriangle,
  Link2,
  X,
  ClipboardPaste,
  Loader2,
  SearchCheck,
  Check,
  Calculator,
  Gift,
  Lock,
  CheckCheck,
  Info,
  Clock,
  Sparkles,
} from 'lucide-react';
import { useCategories } from '@/hooks/useCategories';
import { useTags } from '@/hooks/useTags';
import { buildPlayerPath, slugifyVietnamese } from '@/lib/slug';
import { useImportYouTube, useImportQuota } from '@/hooks/useAudio';
import { triggerNotificationSync } from '@/hooks/useNotifications';
import { useDelayedFallback } from '@/hooks/useDelayedFallback';
import { useAuthStore } from '@/stores/authStore';
import { api } from '@/services/api';
import { classifyStoryMetadata } from '@/lib/storyClassifier';
import { YouTubePreviewData, AudioItem, StoryClassification } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import {
  extractYouTubeId,
  formatDuration,
  formatTime,
  parseDurationToSec,
  computeLogicalEpisodes,
} from '@/lib/utils';
import {
  extractYouTubeTimestamp,
  MappedEpisodePosition,
  syncAudioToYouTubeTimestamp,
} from '@/lib/youtubeSync';
import { resolveYouTubeDurationViaIframe } from '@/lib/youtubeResolver';
import { UploadSkeleton } from '@/components/common/Skeletons';

export const UploadPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isLive, isLoading, isInitialized } = useAuthStore();
  const { data: categories = [] } = useCategories();
  const { data: existingDbTags = [] } = useTags();
  const importMutation = useImportYouTube();
  const { data: importQuota } = useImportQuota();

  const [url, setUrl] = useState('');
  const [categoryId, setCategoryId] = useState<number>(1);
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [newTagSlugs, setNewTagSlugs] = useState<Set<string>>(new Set());
  const [classifyReasons, setClassifyReasons] = useState<string[]>([]);
  const [isReclassifying, setIsReclassifying] = useState(false);
  const [durationInput, setDurationInput] = useState('');
  const [blockSize, setBlockSize] = useState<number>(14400);
  const [isVipOnly, setIsVipOnly] = useState(false);
  const [freeEpisodesCount, setFreeEpisodesCount] = useState<number>(1);

  const [isChecking, setIsChecking] = useState(false);
  const [previewData, setPreviewData] = useState<YouTubePreviewData | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);

  const [duplicateModalAudio, setDuplicateModalAudio] = useState<AudioItem | null>(null);
  const [successModalAudio, setSuccessModalAudio] = useState<AudioItem | null>(null);
  const [syncedTimestampResult, setSyncedTimestampResult] =
    useState<MappedEpisodePosition | null>(null);

  const isVipOrAdmin = user?.role === 'ADMIN' || user?.role === 'VIP';
  const userRole = user?.role || 'GUEST';

  const checkDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialQueryUrlAppliedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (checkDebounceRef.current) {
        clearTimeout(checkDebounceRef.current);
        checkDebounceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (categories.length > 0 && !categoryId) {
      setCategoryId(categories[0].id);
    }
  }, [categories, categoryId]);

  const applyClassification = (
    cls: StoryClassification | null | undefined,
    fallbackInput: {
      title: string;
      description?: string;
      author?: string;
      keywords?: string[];
      durationSeconds?: number;
    },
    silent = false
  ) => {
    const resolved =
      cls && cls.tags && cls.tags.length > 0
        ? cls
        : classifyStoryMetadata(fallbackInput, categories, existingDbTags);

    if (resolved.categoryId > 0) {
      setCategoryId(resolved.categoryId);
    }

    const nextTags = resolved.tags.map((t) => t.name);
    const dbSlugSet = new Set(existingDbTags.map((t) => (t.slug || slugifyVietnamese(t.name)).toLowerCase()));
    const nextNewSlugs = new Set<string>();
    for (const t of resolved.tags) {
      const slug = (t.slug || slugifyVietnamese(t.name)).toLowerCase();
      if (t.isNew || (existingDbTags.length > 0 && !dbSlugSet.has(slug))) {
        nextNewSlugs.add(slug);
      }
    }

    setTags(nextTags);
    setNewTagSlugs(nextNewSlugs);
    setClassifyReasons(resolved.reasons || []);

    if (!silent && nextTags.length > 0) {
      const newCount = nextNewSlugs.size;
      const suffix = newCount > 0 ? ` (${newCount} thẻ mới sẽ được tạo vào DB)` : '';
      toast.info(
        `Đã gợi ý thể loại "${resolved.categoryName || 'Phù hợp'}" & ${nextTags.length} thẻ tag${suffix}`
      );
    }
  };

  const handleReclassify = async () => {
    if (!previewData) return;
    setIsReclassifying(true);
    try {
      const dur = parseDurationToSec(durationInput, previewData.durationSeconds || 0);
      const res = await api.audio.classifyMetadata(
        {
          title: previewData.title,
          description: previewData.description,
          author: previewData.author,
          keywords: previewData.keywords,
          durationSeconds: dur,
        },
        isLive
      );
      applyClassification(res, {
        title: previewData.title,
        description: previewData.description,
        author: previewData.author,
        keywords: previewData.keywords,
        durationSeconds: dur,
      });
    } finally {
      if (isMountedRef.current) setIsReclassifying(false);
    }
  };

  const checkURL = async (rawUrl: string) => {
    if (!isMountedRef.current) return;
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setPreviewData(null);
      setUrlError(null);
      return;
    }
    const videoId = extractYouTubeId(trimmed);
    if (!videoId) {
      setUrlError('Liên kết YouTube không đúng định dạng');
      setPreviewData(null);
      return;
    }

    setIsChecking(true);
    setUrlError(null);
    try {
      const data = await api.audio.previewYouTube(trimmed, isLive);
      if (!isMountedRef.current) return;
      if (data && data.title) {
        setPreviewData(data);
        applyClassification(data.classification, {
          title: data.title,
          description: data.description,
          author: data.author,
          keywords: data.keywords,
          durationSeconds: data.durationSeconds,
        });
        if (data.formattedDuration && data.durationSeconds > 0) {
          setDurationInput(data.formattedDuration);
        } else if (data.durationSeconds > 0) {
          setDurationInput(formatDuration(data.durationSeconds));
        } else {
          const resolvedDur = await resolveYouTubeDurationViaIframe(videoId);
          if (!isMountedRef.current) return;
          if (resolvedDur === -1) {
            setUrlError('Video YouTube không tồn tại, ở chế độ riêng tư hoặc không thể phát');
            setPreviewData(null);
            setDurationInput('');
            return;
          } else if (resolvedDur > 0) {
            const updatedPreview: YouTubePreviewData = {
              ...data,
              durationSeconds: resolvedDur,
              formattedDuration: formatDuration(resolvedDur),
            };
            setPreviewData(updatedPreview);
            setDurationInput(formatDuration(resolvedDur));
            applyClassification(
              data.classification,
              {
                title: data.title,
                description: data.description,
                author: data.author,
                keywords: data.keywords,
                durationSeconds: resolvedDur,
              },
              true
            );
          }
        }
      } else {
        throw new Error('Video YouTube không tồn tại hoặc bị lỗi phát');
      }
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message?: string; response?: { status?: number } };
      const status = apiErr.status ?? apiErr.response?.status;
      const msg = apiErr.message || 'Video YouTube không thể phát công khai trên WaveLink.';

      // Nếu backend đã xác định chắc chắn video không phát công khai (400: hội viên, xóa, mất kênh, riêng tư, giới hạn),
      // tuyệt đối không fallback qua YouTube Iframe để bypass kiểm duyệt!
      if (
        status === 400 ||
        msg.includes('hội viên') ||
        msg.includes('riêng tư') ||
        msg.includes('đã bị xóa') ||
        msg.includes('không thể phát công khai')
      ) {
        setUrlError(msg);
        setPreviewData(null);
        setDurationInput('');
        return;
      }

      const probeDur = await resolveYouTubeDurationViaIframe(videoId);
      if (!isMountedRef.current) return;
      if (probeDur > 0) {
        const fallbackPreview: YouTubePreviewData = {
          videoId,
          title: 'Audio YouTube - ' + videoId,
          author: 'YouTube Creator',
          durationSeconds: probeDur,
          formattedDuration: formatDuration(probeDur),
          thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
        };
        setPreviewData(fallbackPreview);
        setDurationInput(formatDuration(probeDur));
        setUrlError(null);
        applyClassification(
          null,
          {
            title: fallbackPreview.title,
            author: fallbackPreview.author,
            durationSeconds: probeDur,
          },
          true
        );
      } else {
        setUrlError(msg);
        setPreviewData(null);
        setDurationInput('');
      }
    } finally {
      if (isMountedRef.current) {
        setIsChecking(false);
      }
    }
  };

  const handleUrlChange = (val: string) => {
    setUrl(val);
    setUrlError(null);
    if (checkDebounceRef.current) clearTimeout(checkDebounceRef.current);
    if (val.includes('youtube.com/') || val.includes('youtu.be/')) {
      checkDebounceRef.current = setTimeout(() => {
        checkURL(val);
      }, 400);
    } else if (!val.trim()) {
      setPreviewData(null);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
        checkURL(text);
      }
    } catch {
      toast.error('Không đọc được bộ nhớ tạm, vui lòng dán thủ công');
    }
  };

  const handleAddTag = (explicitTag?: string) => {
    const cleanTag = (explicitTag ?? newTag).trim().replace(/^#+/, '').trim();
    if (!cleanTag) return;
    const targetSlug = slugifyVietnamese(cleanTag);
    const isDuplicate = tags.some(
      (t) => t.toLowerCase() === cleanTag.toLowerCase() || (targetSlug && slugifyVietnamese(t) === targetSlug)
    );
    if (isDuplicate) {
      toast.info(`Thẻ tag "${cleanTag}" đã tồn tại`);
      setNewTag('');
      return;
    }
    const existsInDb = existingDbTags.some(
      (t) => t.slug === targetSlug || t.name.toLowerCase() === cleanTag.toLowerCase()
    );
    if (!existsInDb && existingDbTags.length > 0 && targetSlug) {
      setNewTagSlugs((prev) => new Set(prev).add(targetSlug));
    }
    setTags((prev) => [...prev, cleanTag]);
    setNewTag('');
  };

  const autocompleteTagSuggestions = React.useMemo(() => {
    const q = newTag.trim().toLowerCase();
    if (!q) return [];
    const selectedSlugs = new Set(tags.map((t) => slugifyVietnamese(t)));
    return existingDbTags
      .filter((t) => !selectedSlugs.has(t.slug) && (t.name.toLowerCase().includes(q) || t.slug.includes(q)))
      .slice(0, 6);
  }, [newTag, existingDbTags, tags]);

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const calculatedTotalSec = parseDurationToSec(durationInput, previewData?.durationSeconds || 0);
  const computedEpisodes = computeLogicalEpisodes(calculatedTotalSec, blockSize);
  const calculatedEpisodeCount = computedEpisodes.length;
  const detectedYoutubeTimestamp = extractYouTubeTimestamp(url);
  const previewMappedEpisode =
    detectedYoutubeTimestamp !== null && detectedYoutubeTimestamp > 0 && computedEpisodes.length > 0
      ? computedEpisodes.find(
          (ep) =>
            detectedYoutubeTimestamp >= ep.startSeconds &&
            detectedYoutubeTimestamp < ep.endSeconds
        ) || computedEpisodes[computedEpisodes.length - 1]
      : null;

  useEffect(() => {
    if (initialQueryUrlAppliedRef.current) return;
    const queryUrl = searchParams.get('url');
    if (queryUrl && queryUrl.trim()) {
      initialQueryUrlAppliedRef.current = true;
      setUrl(queryUrl.trim());
      void checkURL(queryUrl.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const isQuotaExceeded =
    !isVipOrAdmin && !user?.isGuest && Boolean(importQuota && importQuota.canImport === false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (user?.isGuest) {
      toast.error('Khách vãng lai chưa thể nhập link. Vui lòng đăng nhập hoặc tạo tài khoản!');
      navigate('/login');
      return;
    }
    if (isQuotaExceeded) {
      toast.error(
        'Bạn đã dùng hết hạn mức 5 lượt import hôm nay. Vui lòng nâng cấp VIP để tiếp tục không giới hạn!'
      );
      navigate('/membership');
      return;
    }
    if (!url.trim()) {
      toast.error('Vui lòng nhập liên kết YouTube');
      return;
    }
    if (urlError) {
      toast.error(urlError);
      return;
    }
    if (!previewData) {
      toast.error('Video YouTube không hợp lệ hoặc không tồn tại! Vui lòng kiểm tra lại liên kết.');
      return;
    }

    let dur = parseDurationToSec(durationInput, previewData?.durationSeconds || 0);
    if (previewData && previewData.durationSeconds > 0) {
      if (dur <= 0 || Math.abs(dur - previewData.durationSeconds) < 60) {
        dur = previewData.durationSeconds;
      }
    }
    if (dur <= 0) {
      const vid = extractYouTubeId(url.trim());
      if (vid) {
        try {
          dur = await resolveYouTubeDurationViaIframe(vid);
        } catch {}
      }
    }

    try {
      toast.info('Đang nhập và phân chia tập logic...');
      const result = await importMutation.mutateAsync({
        url: url.trim(),
        description: previewData.description,
        keywords: previewData.keywords,
        categoryId,
        tags,
        blockSizeSeconds: blockSize,
        durationSeconds: dur,
        isVipOnly,
        freeEpisodesCount: isVipOnly ? freeEpisodesCount : 1,
      });

      if (
        detectedYoutubeTimestamp !== null &&
        detectedYoutubeTimestamp > 0 &&
        result.audio
      ) {
        try {
          const mapped = await syncAudioToYouTubeTimestamp(
            result.audio,
            detectedYoutubeTimestamp,
            isLive
          );
          setSyncedTimestampResult(mapped);
          queryClient.invalidateQueries({ queryKey: ['audio'] });
          queryClient.invalidateQueries({ queryKey: ['audios'] });
        } catch {
          setSyncedTimestampResult(null);
        }
      } else {
        setSyncedTimestampResult(null);
      }

      if (result.duplicate) {
        setDuplicateModalAudio(result.audio);
      } else {
        setSuccessModalAudio(result.audio);
        triggerNotificationSync(true);
      }
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Lỗi khi nhập audio');
    }
  };

  const isAuthBlocking =
    !user &&
    (isLoading ||
      (!isInitialized &&
        Boolean(typeof localStorage !== 'undefined' && localStorage.getItem('auth_token'))));
  const showSkeletonFallback = useDelayedFallback(isAuthBlocking, 180);

  if (showSkeletonFallback) {
    return <UploadSkeleton />;
  }

  return (
    <div className="w-full max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2 fade-in-comic">
      {/* 1. Header Banner */}
      <div className="card-comic p-4 bg-[#FFE600] text-[#111113] flex flex-col gap-1 border-2 border-[#111113]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
              <Youtube className="w-5 h-5 text-[#E63946]" strokeWidth={2.5} />
            </div>
            <h1 className="font-comic font-extrabold text-base md:text-lg uppercase text-[#111113] tracking-tight">
              Nhập Nguồn YouTube
            </h1>
          </div>
          <span className="badge-comic badge-comic-white text-[9px] font-black">
            100% POLICY COMPLIANT
          </span>
        </div>
        <p className="text-xs font-bold text-[#111113]/80 mt-0.5">
          Hệ thống máy phát ảo MP3: Không tải tệp về server, trực tiếp phát luồng từ Google CDN.
        </p>
      </div>

      {/* 2. Quota Status Card */}
      <div className="card-comic-sm p-3.5 bg-[var(--surface-card)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] flex items-center justify-center text-[var(--ink-primary)] shrink-0">
            <Gauge className="w-5 h-5" strokeWidth={2.25} />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-[10px] font-extrabold uppercase text-[var(--ink-muted)]">
              {user?.isGuest ? 'Quyền hạn: Khách vãng lai' : `Hạn mức của bạn (${userRole})`}
            </span>
            <span className="text-xs font-bold text-[var(--ink-primary)]">
              {user?.isGuest
                ? 'Khách chưa thể nhập link — vui lòng đăng nhập'
                : isVipOrAdmin
                  ? 'Không giới hạn lượt import'
                  : `Miễn phí: Đã dùng ${importQuota?.todayImportCount ?? 0}/5 hôm nay (còn ${importQuota?.remaining ?? 5} lượt)`}
            </span>
          </div>
        </div>
        {user?.isGuest ? (
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="btn-comic btn-comic-primary text-[11px] py-1.5 px-3 font-bold"
          >
            <LogIn className="w-3.5 h-3.5" strokeWidth={2.5} />
            <span>Đăng Nhập</span>
          </button>
        ) : !isVipOrAdmin ? (
          <button
            type="button"
            onClick={() => navigate('/membership')}
            className="btn-comic btn-comic-purple text-[11px] py-1.5 px-3"
          >
            <Crown className="w-3.5 h-3.5" strokeWidth={2.5} />
            <span>Lên VIP</span>
          </button>
        ) : (
          <span className="badge-comic badge-comic-teal text-[9px]">UNLIMITED</span>
        )}
      </div>

      {/* Quota Exceeded Warning */}
      {isQuotaExceeded && (
        <div className="card-comic-sm p-3.5 bg-[#FFF1F2] dark:bg-[#2F161A] border-2 border-[#E63946] flex items-center justify-between gap-3 shadow-comic-sm flex-wrap">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-[#E63946] shrink-0" strokeWidth={2.5} />
            <span className="text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5] leading-snug">
              Bạn đã dùng hết hạn mức 5 lượt import hôm nay. Vui lòng nâng cấp VIP để tiếp tục không giới hạn!
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/membership')}
            className="btn-comic btn-comic-purple text-[11px] py-1.5 px-3 shrink-0"
          >
            <Crown className="w-3.5 h-3.5" strokeWidth={2.5} />
            <span>Lên VIP Ngay</span>
          </button>
        </div>
      )}

      {/* 3. Responsive 2-Column Form Workspace */}
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: URL, Duration & Category/Tags */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          <div className="card-comic p-4 flex flex-col gap-3">
            <label
              className="font-extrabold text-xs uppercase text-[var(--ink-primary)] flex items-center justify-between"
              htmlFor="yt-url-input"
            >
              <span>
                YouTube URL (Video, Shorts, Music...) <span className="text-[#E63946]">*</span>
              </span>
            </label>
            <div className="flex flex-col gap-2">
              <div className="relative w-full">
                <Link2
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none z-10"
                  strokeWidth={2.5}
                />
                <input
                  id="yt-url-input"
                  type="text"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={url}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  className="input-comic pl-9 pr-9 text-xs font-mono font-bold w-full"
                  required
                />
                {url && (
                  <button
                    type="button"
                    onClick={() => handleUrlChange('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center border border-[var(--border-ink)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-muted)] z-10 text-[var(--ink-primary)] cursor-pointer"
                    title="Xóa URL"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2.5} />
                  </button>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  className="btn-comic text-xs py-1.5 px-3 shrink-0"
                  title="Dán từ Clipboard"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" strokeWidth={2.25} />
                  <span>Dán</span>
                </button>
                <button
                  type="button"
                  onClick={() => checkURL(url)}
                  disabled={isChecking || !url.trim()}
                  className="btn-comic btn-comic-yellow text-xs py-1.5 px-3.5 shrink-0"
                  title="Kiểm tra link YouTube"
                >
                  {isChecking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <SearchCheck className="w-3.5 h-3.5" strokeWidth={2.5} />
                  )}
                  <span>Kiểm tra</span>
                </button>
              </div>
            </div>

            {detectedYoutubeTimestamp !== null && detectedYoutubeTimestamp > 0 && (
              <div
                data-testid="upload-yt-timestamp-badge"
                className="card-comic-sm p-2.5 bg-[var(--surface-accent-soft)] border-2 border-[#2A9D8F] flex items-center gap-2 text-xs font-bold text-[var(--ink-primary)] fade-in-comic"
              >
                <Clock className="w-4 h-4 text-[#2A9D8F] shrink-0" strokeWidth={2.5} />
                <span>
                  Phát hiện mốc đang xem trên YouTube:{' '}
                  <strong className="font-mono">
                    {formatTime(detectedYoutubeTimestamp, detectedYoutubeTimestamp >= 3600)}
                  </strong>
                  {previewMappedEpisode &&
                    ` → Tự động lưu vào Tập ${previewMappedEpisode.episodeNumber} (${formatTime(
                      detectedYoutubeTimestamp - previewMappedEpisode.startSeconds,
                      previewMappedEpisode.durationSeconds >= 3600
                    )})`}
                </span>
              </div>
            )}

            {urlError && (
              <div className="card-comic-sm p-3 bg-[#FEE2E2] dark:bg-[#2F161A] flex items-center gap-2.5 border-2 border-[#E63946] text-[#B91C1C] dark:text-[#FCA5A5] fade-in-comic">
                <AlertTriangle className="w-5 h-5 shrink-0 text-[#E63946]" strokeWidth={2.5} />
                <div className="flex flex-col text-xs font-bold">
                  <span>{urlError}</span>
                  <span className="text-[10px] font-semibold opacity-80 mt-0.5">
                    Vui lòng kiểm tra lại liên kết YouTube hoặc thử một video hợp lệ khác.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Category & Tags Card */}
          <div className="card-comic p-4 flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label
                className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                htmlFor="category-select"
              >
                Thể Loại Truyện
              </label>
              <select
                id="category-select"
                value={categoryId}
                onChange={(e) => setCategoryId(parseInt(e.target.value, 10))}
                className="input-comic text-xs font-bold"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="font-extrabold text-xs uppercase text-[var(--ink-primary)]">
                  Thẻ Tag (Phân loại · {tags.length}/12)
                </label>
                {previewData && (
                  <button
                    type="button"
                    data-testid="upload-reclassify-btn"
                    onClick={handleReclassify}
                    disabled={isReclassifying}
                    className="btn-comic btn-comic-teal text-[10px] py-1 px-2.5 font-black"
                  >
                    <Sparkles className={`w-3 h-3 ${isReclassifying ? 'animate-spin' : ''}`} />
                    <span>{isReclassifying ? 'Đang phân tích...' : 'Tự động chọn Thể loại & Tag'}</span>
                  </button>
                )}
              </div>
              {classifyReasons.length > 0 && (
                <span className="text-[10px] font-semibold text-[#2A9D8F]">
                  Nhận diện theo: {classifyReasons.slice(0, 3).join(' · ')}
                </span>
              )}
              <div className="flex flex-wrap items-center gap-1.5 min-h-[28px]">
                {tags.length === 0 ? (
                  <span className="text-[var(--ink-muted)] text-[11px] italic">
                    Chưa có tag nào (tự động nhận diện 3–12 thẻ khi nhập link YouTube)
                  </span>
                ) : (
                  tags.map((tag) => {
                    const isNewTag = newTagSlugs.has(slugifyVietnamese(tag).toLowerCase());
                    return (
                      <span
                        key={tag}
                        className="badge-comic badge-comic-yellow text-[10px] py-1 px-2 flex items-center gap-1"
                      >
                        #{tag}
                        {isNewTag && (
                          <span className="px-1 py-0 rounded bg-[#2A9D8F] text-white text-[8px] font-black uppercase">
                            Mới
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveTag(tag);
                          }}
                          className="font-black hover:text-[#E63946] ml-0.5 leading-none focus:outline-none cursor-pointer"
                          title={`Xóa thẻ #${tag}`}
                          aria-label={`Xóa thẻ #${tag}`}
                        >
                          ×
                        </button>
                      </span>
                    );
                  })
                )}
              </div>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="text"
                  placeholder="Thêm tag mới hoặc tìm tag sẵn có..."
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  className="input-comic text-xs py-1.5 px-3 flex-1"
                />
                <button
                  type="button"
                  onClick={() => handleAddTag()}
                  className="btn-comic text-xs py-1.5 px-3"
                >
                  + Thêm
                </button>
              </div>
              {autocompleteTagSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-bold text-[var(--ink-muted)]">Tag có sẵn:</span>
                  {autocompleteTagSuggestions.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleAddTag(t.name)}
                      className="badge-comic badge-comic-white text-[10px] py-0.5 px-2 hover:bg-[#FFE600] cursor-pointer"
                    >
                      + #{t.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* VIP Only Option (Admin only) */}
            {user?.role === 'ADMIN' && (
            <div className="flex flex-col gap-2 pt-2.5 border-t border-[var(--border-ink)]/25">
              <div className="flex items-center gap-2">
                <input
                  id="vip-only-checkbox"
                  type="checkbox"
                  checked={isVipOnly}
                  onChange={(e) => setIsVipOnly(e.target.checked)}
                  className="w-4 h-4 border-2 border-[var(--border-ink)] rounded accent-[#8338EC] cursor-pointer"
                />
                <label
                  htmlFor="vip-only-checkbox"
                  className="text-xs font-bold text-[var(--ink-primary)] cursor-pointer flex items-center gap-1.5"
                >
                  <span>Độc quyền dành riêng cho thành viên VIP</span>
                  <span className="badge-comic badge-comic-purple text-[8px] py-0 px-1.5">
                    <Crown className="w-2.5 h-2.5" /> VIP
                  </span>
                </label>
              </div>

              {isVipOnly && (
                <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex flex-col gap-1.5 ml-0 sm:ml-6">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="text-xs font-black text-[var(--ink-primary)] flex items-center gap-1">
                        <Gift className="w-3.5 h-3.5 text-[#E63946]" strokeWidth={2.5} />
                        <span>Số tập cho xem/nghe thử FREE:</span>
                      </span>
                      <span className="text-[10px] font-medium text-[var(--ink-secondary)]">
                        Mặc định là 1 tập. Nhập 0 để khóa toàn bộ, hoặc 2+ tập cho độc giả nghe thử.
                      </span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      value={freeEpisodesCount}
                      onChange={(e) =>
                        setFreeEpisodesCount(Math.max(0, parseInt(e.target.value, 10) || 0))
                      }
                      className="input-comic text-xs py-1.5 px-2 w-20 text-center font-black"
                    />
                  </div>
                </div>
              )}
            </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Preview + Duration / Episode Splitting + Submit */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {/* Live Preview Box */}
          <div className="card-comic p-4 flex flex-col gap-3">
            <span className="font-extrabold text-xs uppercase text-[var(--ink-primary)]">
              Xem Trước Video
            </span>
            {previewData ? (
              <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex items-center gap-3 fade-in-comic">
                <img
                  src={previewData.thumbnailUrl}
                  alt={previewData.title}
                  className="w-16 h-20 rounded-lg border border-[var(--border-ink)] object-cover bg-[#111113] shrink-0 shadow-comic-sm"
                />
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="font-extrabold text-xs text-[var(--ink-primary)] line-clamp-2 leading-tight">
                    {previewData.title}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--ink-secondary)] truncate mt-1">
                    Kênh: {previewData.author}
                  </span>
                  <span className="badge-comic badge-comic-teal text-[9px] mt-1.5 w-max">
                    <Check className="w-2.5 h-2.5" strokeWidth={3} /> Hợp lệ (Ready)
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-xl border-2 border-dashed border-[var(--border-ink)]/40 bg-[var(--surface-elevated)] text-center flex flex-col items-center gap-1.5">
                <Youtube className="w-7 h-7 text-[var(--ink-muted)]" strokeWidth={1.75} />
                <span className="text-xs font-bold text-[var(--ink-secondary)]">
                  Dán link YouTube để xem trước thông tin & phân tập
                </span>
              </div>
            )}
          </div>

          {/* Duration & Block Size Card */}
          <div className="card-comic p-4 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                  htmlFor="yt-duration-input"
                >
                  Thời Lượng Video
                </label>
                <span className="text-[10px] font-bold text-[var(--ink-muted)]">
                  {previewData?.formattedDuration ? (
                    <span className="badge-comic badge-comic-teal text-[9px]">
                      <Check className="w-2.5 h-2.5" strokeWidth={3} /> {previewData.formattedDuration}
                    </span>
                  ) : (
                    'Tự động nhận diện'
                  )}
                </span>
              </div>
              <input
                id="yt-duration-input"
                type="text"
                placeholder="Tự động nhận diện khi nhập URL (hoặc để trống)..."
                value={durationInput}
                onChange={(e) => setDurationInput(e.target.value)}
                className="input-comic text-xs font-mono font-bold"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                htmlFor="block-size-select"
              >
                Khối Phân Tách Tập (Block Size)
              </label>
              <select
                id="block-size-select"
                value={blockSize}
                onChange={(e) => setBlockSize(parseInt(e.target.value, 10))}
                className="input-comic text-xs font-bold"
              >
                <option value={14400}>4 Giờ / Tập (Khuyên dùng cho truyện dài)</option>
                <option value={7200}>2 Giờ / Tập</option>
                <option value={3600}>1 Giờ / Tập</option>
                <option value={1800}>30 Phút / Tập</option>
              </select>
            </div>

            <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex flex-col gap-2 mt-1">
              <div className="flex items-center justify-between text-xs font-bold text-[var(--ink-primary)] border-b border-[var(--border-ink)]/20 pb-1.5 flex-wrap gap-1">
                <span className="flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-[#3A86FF]" strokeWidth={2.5} />
                  <span>Công Thức Phân Tập Động:</span>
                </span>
                <span className="badge-comic badge-comic-red text-[10px]">
                  {calculatedEpisodeCount > 0
                    ? `${calculatedEpisodeCount} tập (Tổng: ${formatDuration(calculatedTotalSec)})`
                    : `Tự động phân tập (${Math.round(blockSize / 3600)}h/tập)`}
                </span>
              </div>
              <div className="flex flex-col gap-1 max-h-44 overflow-y-auto no-scrollbar text-[11px] font-mono">
                {computedEpisodes.length > 0 ? (
                  computedEpisodes.map((ep) => (
                    <div
                      key={ep.episodeNumber}
                      className="flex items-center justify-between p-1.5 bg-[var(--surface-card)] rounded-lg border border-[var(--border-ink)]/40"
                    >
                      <span className="font-bold text-[var(--ink-primary)]">
                        Tập {ep.episodeNumber}: {ep.formattedRange}
                      </span>
                      <span className="text-[var(--ink-secondary)] text-[10px] font-sans font-semibold">
                        {ep.formattedHours}
                      </span>
                    </div>
                  ))
                ) : (
                  <span className="text-[var(--ink-muted)] italic font-sans">
                    Hệ thống sẽ tự động bóc tách thời lượng và phân tập từ YouTube (
                    {Math.round(blockSize / 3600)}h/tập) khi bạn xác nhận...
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <button
            id="submit-import-btn"
            type="submit"
            disabled={importMutation.isPending || isQuotaExceeded || !previewData || Boolean(urlError)}
            className={`btn-comic ${
              isQuotaExceeded || !previewData || Boolean(urlError)
                ? 'bg-[var(--surface-muted)] text-[var(--ink-muted)] cursor-not-allowed'
                : 'btn-comic-primary'
            } text-sm py-3 px-4 font-black shadow-comic-md w-full`}
          >
            {importMutation.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang xử lý phân tập...</span>
              </>
            ) : isQuotaExceeded ? (
              <>
                <Lock className="w-4 h-4" />
                <span>Đã Hết Lượt Import Hôm Nay (5/5)</span>
              </>
            ) : !previewData || urlError ? (
              <>
                <AlertTriangle className="w-4 h-4" />
                <span>Vui lòng kiểm tra link YouTube hợp lệ</span>
              </>
            ) : (
              <>
                <CheckCheck className="w-4 h-4" strokeWidth={2.5} />
                <span>Xác Nhận & Phân Tập Tự Động</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Duplicate Video Modal */}
      <Modal
        isOpen={Boolean(duplicateModalAudio)}
        onClose={() => setDuplicateModalAudio(null)}
        title="TRUYỆN ĐÃ CÓ TRONG THƯ VIỆN"
        confirmText="Nghe Ngay"
        cancelText="Về Thư Viện"
        onConfirm={() => {
          if (duplicateModalAudio) {
            navigate(
              buildPlayerPath(
                duplicateModalAudio,
                detectedYoutubeTimestamp && detectedYoutubeTimestamp > 0
                  ? { t: detectedYoutubeTimestamp }
                  : undefined
              )
            );
          }
        }}
      >
        <div className="flex flex-col items-center text-center gap-2.5 py-1">
          <div className="w-11 h-11 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm">
            <Info className="w-5 h-5" strokeWidth={2.5} />
          </div>
          <h4 className="font-extrabold text-xs sm:text-sm text-[var(--ink-primary)] uppercase leading-tight line-clamp-2">
            {duplicateModalAudio?.title}
          </h4>
          <p className="text-[11px] sm:text-xs font-semibold text-[var(--ink-secondary)] leading-snug">
            Video này đã có trên hệ thống với{' '}
            <strong>
              {duplicateModalAudio?.totalEpisodes || duplicateModalAudio?.episodes?.length || 1} tập logic
            </strong>{' '}
            ({duplicateModalAudio?.formattedDuration || 'chuẩn'}). Bạn không cần phân tập lại!
          </p>
          {(syncedTimestampResult ||
            (detectedYoutubeTimestamp !== null && detectedYoutubeTimestamp > 0)) && (
            <span className="badge-comic badge-comic-teal text-[10px] font-bold">
              Đã đồng bộ mốc nghe YouTube:{' '}
              {syncedTimestampResult
                ? `${syncedTimestampResult.formattedAbsolute} → Tập ${syncedTimestampResult.episode.episodeNumber} (${syncedTimestampResult.formattedEpisodePos})`
                : formatTime(detectedYoutubeTimestamp || 0, true)}
            </span>
          )}
        </div>
      </Modal>

      {/* Success Import Modal */}
      <Modal
        isOpen={Boolean(successModalAudio)}
        onClose={() => setSuccessModalAudio(null)}
        title="NHẬP THÀNH CÔNG!"
        confirmText="Phát Ngay"
        cancelText="Về Thư Viện"
        onConfirm={() => {
          if (successModalAudio) {
            navigate(
              buildPlayerPath(
                successModalAudio,
                detectedYoutubeTimestamp && detectedYoutubeTimestamp > 0
                  ? { t: detectedYoutubeTimestamp }
                  : undefined
              )
            );
          }
        }}
      >
        <div className="flex flex-col items-center text-center gap-2.5 py-1">
          <div className="w-11 h-11 rounded-2xl border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shadow-comic-sm">
            <Check className="w-5 h-5" strokeWidth={3} />
          </div>
          <h4 className="font-extrabold text-xs sm:text-sm text-[var(--ink-primary)] uppercase leading-tight line-clamp-2">
            {successModalAudio?.title}
          </h4>
          <p className="text-[11px] sm:text-xs font-semibold text-[var(--ink-secondary)] leading-snug">
            Đã tự động cắt thành{' '}
            <strong>
              {successModalAudio?.totalEpisodes || successModalAudio?.episodes?.length || 1} tập logic
            </strong>{' '}
            chuẩn 100% YouTube ToS.
          </p>
          {(syncedTimestampResult ||
            (detectedYoutubeTimestamp !== null && detectedYoutubeTimestamp > 0)) && (
            <span className="badge-comic badge-comic-teal text-[10px] font-bold">
              Đã đồng bộ mốc nghe YouTube:{' '}
              {syncedTimestampResult
                ? `${syncedTimestampResult.formattedAbsolute} → Tập ${syncedTimestampResult.episode.episodeNumber} (${syncedTimestampResult.formattedEpisodePos})`
                : formatTime(detectedYoutubeTimestamp || 0, true)}
            </span>
          )}
        </div>
      </Modal>
    </div>
  );
};
