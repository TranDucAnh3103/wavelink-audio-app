import axios from 'axios';
import { axiosClient } from '@/lib/axiosClient';
import { AudioItem, AudioFilter, HomeSummaryData, YouTubePreviewData, ImportYouTubePayload, ImportResult, ImportQuota, User, StreamTokenResponse, StreamQuality, StoryClassification } from '@/types';
import { getStreamQuality, isIOSDevice } from '@/lib/streamConfig';
import { localDb, isMockAudio } from './localDb';
import { extractYouTubeId, formatTime, formatDuration } from '@/lib/utils';
import { slugifyVietnamese } from '@/lib/slug';
import { classifyStoryMetadata, ClassifyStoryInput } from '@/lib/storyClassifier';
import { guestSessionService } from './guestSessionService';
import { progressService } from './progressService';
import { reconcileAudioWithLocalSnapshot } from '@/lib/progressSnapshot';
import { buildHomeSummaryFromAudios } from '@/lib/seriesGrouping';
import type { RelatedAudioMatch } from '@/lib/relatedAudios';
import { useAuthStore } from '@/stores/authStore';

export interface AudioListPaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const audioListMetaMap = new WeakMap<AudioItem[], AudioListPaginationMeta>();
const audioListMetaByFilterKey = new Map<string, AudioListPaginationMeta>();
const MAX_AUDIO_META_CACHE = 40;

export function buildAudioListMetaKey(
  filter: AudioFilter = {},
  currentUserId?: number | string | null
): string {
  const normalizedSearch = filter.search
    ? extractYouTubeId(filter.search) || filter.search
    : '';
  return JSON.stringify({
    search: normalizedSearch,
    categoryId: filter.categoryId ?? null,
    status: filter.status ?? null,
    my: Boolean(filter.my || filter.status === 'my'),
    userId: filter.userId ? String(filter.userId) : filter.createdBy ? String(filter.createdBy) : '',
    tag: filter.tag || '',
    sort: filter.sort || '',
    page: filter.page && !filter.all ? Number(filter.page) : null,
    limit: filter.all ? 0 : (filter.limit || filter.pageSize || null),
    all: Boolean(filter.all),
    fields: filter.fields || 'lite',
    uid: currentUserId || 0,
  });
}

function storeAudioListMetaByKey(key: string, meta: AudioListPaginationMeta): void {
  if (audioListMetaByFilterKey.has(key)) {
    audioListMetaByFilterKey.delete(key);
  } else if (audioListMetaByFilterKey.size >= MAX_AUDIO_META_CACHE) {
    const oldestKey = audioListMetaByFilterKey.keys().next().value;
    if (oldestKey !== undefined) {
      audioListMetaByFilterKey.delete(oldestKey);
    }
  }
  audioListMetaByFilterKey.set(key, meta);
}

export function attachAudioListMeta(
  list: AudioItem[],
  meta: AudioListPaginationMeta | undefined
): AudioItem[] {
  if (meta) {
    audioListMetaMap.set(list, meta);
  }
  return list;
}

export function getAudioListMeta(
  list: AudioItem[] | undefined | null,
  filter?: AudioFilter,
  currentUserId?: number | string | null
): AudioListPaginationMeta | undefined {
  if (list) {
    const direct = audioListMetaMap.get(list);
    if (direct) return direct;
  }
  if (filter) {
    return audioListMetaByFilterKey.get(buildAudioListMetaKey(filter, currentUserId));
  }
  return undefined;
}

/**
 * Ranks in-progress ("listening") audios by cumulative listened duration combined with
 * recency decay (7-day half-life) so long-listened + recent stories appear first.
 */
export function sortListeningAudiosByDurationAndRecency(list: AudioItem[]): AudioItem[] {
  if (!Array.isArray(list) || list.length <= 1) return list;

  const guestProgs = guestSessionService.getAllGuestProgress();
  const guestHist = guestSessionService.getGuestHistory();
  const localHist = localDb.get().recentHistory || [];

  const maxUpdatedByAudio = new Map<number, number>();
  for (const p of guestProgs) {
    const id = Number(p.audioId);
    const prev = maxUpdatedByAudio.get(id) || 0;
    if ((p.updatedAt || 0) > prev) {
      maxUpdatedByAudio.set(id, p.updatedAt || 0);
    }
  }

  const histSecByAudio = new Map<number, number>();
  const addHistoryItems = (items: Array<{ audioId?: number; durationListened?: number; totalDurationListened?: number; createdAt?: string }>) => {
    for (const h of items) {
      const id = Number(h.audioId || 0);
      if (!id) continue;
      const dur = Number(h.totalDurationListened || h.durationListened || 0);
      const prevDur = histSecByAudio.get(id) || 0;
      if (dur > prevDur) {
        histSecByAudio.set(id, dur);
      }
      if (h.createdAt) {
        const ts = Date.parse(h.createdAt);
        if (Number.isFinite(ts)) {
          const prevTs = maxUpdatedByAudio.get(id) || 0;
          if (ts > prevTs) maxUpdatedByAudio.set(id, ts);
        }
      }
    }
  };
  addHistoryItems(guestHist);
  addHistoryItems(localHist);

  const nowMs = Date.now();
  const scoreFor = (a: AudioItem) => {
    const id = Number(a.id);
    const epPosSum = (a.episodes || []).reduce((acc, ep) => acc + (ep.positionSeconds || 0), 0);
    const estimatedFromPct =
      a.progressPercent && a.totalDurationSeconds
        ? Math.round((a.progressPercent / 100) * a.totalDurationSeconds)
        : 0;
    const listenedSec = Math.max(
      histSecByAudio.get(id) || 0,
      epPosSum,
      a.lastPositionSeconds || 0,
      estimatedFromPct
    );

    const fallbackTs = Date.parse(a.updatedAt || a.createdAt || '');
    const lastMs = maxUpdatedByAudio.get(id) || (Number.isFinite(fallbackTs) ? fallbackTs : 0);
    const ageDays = lastMs > 0 ? Math.max(0, (nowMs - lastMs) / 86_400_000) : 3650;
    const score = listenedSec / (1 + ageDays / 7);
    return { score, lastMs, listenedSec };
  };

  return [...list].sort((a, b) => {
    const ma = scoreFor(a);
    const mb = scoreFor(b);
    if (Math.abs(mb.score - ma.score) > 1e-6) return mb.score - ma.score;
    if (mb.lastMs !== ma.lastMs) return mb.lastMs - ma.lastMs;
    if (mb.listenedSec !== ma.listenedSec) return mb.listenedSec - ma.listenedSec;
    return Number(b.id) - Number(a.id);
  });
}

export const audioService = {
  async getHomeSummary(isLive = true): Promise<HomeSummaryData> {
    if (isLive) {
      try {
        const res = await axiosClient.get<{ success: boolean; data: HomeSummaryData }>('/audios/home-summary');
        if (res.data.success && res.data.data) {
          return {
            topPopular: Array.isArray(res.data.data.topPopular) ? res.data.data.topPopular : [],
            marathonPicks: Array.isArray(res.data.data.marathonPicks) ? res.data.data.marathonPicks : [],
            seriesCandidates: Array.isArray(res.data.data.seriesCandidates) ? res.data.data.seriesCandidates : [],
            topAuthors: Array.isArray(res.data.data.topAuthors) ? res.data.data.topAuthors : [],
          };
        }
      } catch (err) {
        const normalizedStatus = (err as { status?: unknown } | null)?.status;
        const status =
          typeof normalizedStatus === 'number'
            ? normalizedStatus
            : axios.isAxiosError(err)
              ? err.response?.status
              : undefined;
        // Fallback to lightweight full catalog on any HTTP error (404/405/500/501/502/503) so
        // Hero, Marathon, and Multi-part Series remain accurate even if /home-summary fails or is stale.
        if (typeof status === 'number' && status >= 400) {
          try {
            const fullCatalog = await audioService.getAudios({ all: true, fields: 'catalog' }, true);
            if (fullCatalog.length > 0) {
              return buildHomeSummaryFromAudios(fullCatalog);
            }
          } catch {
            // Fall through to local fallback
          }
        }
        console.warn('getHomeSummary live API failed, fallback to local', err);
      }
    }

    const db = localDb.get();
    const list = [...(db.audios || [])].filter((a) => !isMockAudio(a));
    return buildHomeSummaryFromAudios(list);
  },

  async getAudios(filter: AudioFilter = {}, isLive = true, currentUserId?: number): Promise<AudioItem[]> {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    const normalizedSearch = filter.search
      ? extractYouTubeId(filter.search) || filter.search
      : '';

    if (isLive) {
      try {
        const params = new URLSearchParams();
        params.append('fields', filter.fields || 'lite');
        if (normalizedSearch) params.append('search', normalizedSearch);
        if (filter.categoryId) params.append('categoryId', String(filter.categoryId));
        if (filter.status) params.append('status', filter.status);
        if (filter.tag) params.append('tag', filter.tag);
        if (filter.page && !filter.all) params.append('page', String(filter.page));
        if (filter.all) {
          params.append('all', 'true');
          params.append('limit', '0');
        } else if (filter.limit || filter.pageSize) {
          params.append('limit', String(filter.limit || filter.pageSize));
        } else if (!filter.page) {
          // Khi lấy toàn bộ danh sách để client-side phân trang (hoặc thư viện):
          // Chỉ định rõ all=true và limit=0 để không bị giới hạn mặc định ở 20 bản ghi
          params.append('all', 'true');
          params.append('limit', '0');
        }
        if (filter.my || filter.status === 'my') params.append('status', 'my');
        if (filter.userId) params.append('userId', String(filter.userId));
        else if (filter.createdBy) params.append('createdBy', String(filter.createdBy));
        if (filter.sort) params.append('sort', filter.sort);

        const res = await axiosClient.get<{
          success: boolean;
          data: AudioItem[];
          meta?: AudioListPaginationMeta;
        }>(`/audios?${params.toString()}`);
        if (res.data.success && Array.isArray(res.data.data)) {
          const map = new Map<number | string, AudioItem>();
          for (const item of res.data.data) {
            if (!map.has(item.id)) map.set(item.id, item);
          }
          let list = Array.from(map.values());

          // Nếu là khách (chưa đăng nhập): ghép tiến trình từ sessionStorage/localStorage
          if (!token) {
            list = guestSessionService.applyGuestProgressToAudios(list);
            if (filter.status === 'listening') {
              list = sortListeningAudiosByDurationAndRecency(
                list.filter((a) => (a.progressPercent || 0) > 0 && (a.progressPercent || 0) < 95)
              );
            } else if (filter.status === 'completed') {
              list = list.filter((a) => (a.progressPercent || 0) >= 95);
            }
          }

          list = list.map((item) => reconcileAudioWithLocalSnapshot(item).audio);

          if (res.data.meta) {
            audioListMetaMap.set(list, res.data.meta);
            storeAudioListMetaByKey(buildAudioListMetaKey(filter, currentUserId), res.data.meta);
          }

          return list;
        }
      } catch (err) {
        console.warn('getAudios live API failed, fallback to local', err);
      }
    }

    // Local DB fallback: DO NOT fallback to fake mock audios! Return empty array [] or only real cached user audios (no fake sample data)
    const db = localDb.get();
    let list = [...(db.audios || [])].filter((a) => !isMockAudio(a));

    if (!token) {
      list = guestSessionService.applyGuestProgressToAudios(list);
    }

    if (filter.status === 'my' || filter.my) {
      list = list.filter((a) => a.createdBy && a.createdBy === currentUserId);
    }
    if (filter.userId || filter.createdBy) {
      const targetUID = String(filter.userId || filter.createdBy);
      list = list.filter((a) => a.createdBy && String(a.createdBy) === targetUID);
    }
    if (normalizedSearch) {
      const q = normalizedSearch.toLowerCase();
      list = list.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.author.toLowerCase().includes(q) ||
          (a.tags && a.tags.some((t) => t.toLowerCase().includes(q))) ||
          (a.youtubeVideoId && a.youtubeVideoId.toLowerCase().includes(q))
      );
    }
    if (filter.categoryId) {
      list = list.filter((a) => a.categoryId === filter.categoryId);
    }
    if (filter.tag) {
      list = list.filter((a) => a.tags && a.tags.includes(filter.tag!));
    }
    if (filter.status === 'listening') {
      list = list.filter((a) => (a.progressPercent || 0) > 0 && (a.progressPercent || 0) < 95);
    } else if (filter.status === 'completed') {
      list = list.filter((a) => (a.progressPercent || 0) >= 95);
    } else if (filter.status === 'favorite') {
      list = list.filter((a) => a.isFavorite);
    }

    if (filter.sort === 'popular') {
      list.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    } else if (filter.status === 'listening') {
      list = sortListeningAudiosByDurationAndRecency(list);
    } else {
      list.sort((a, b) => Number(b.id) - Number(a.id));
    }

    const seenIds = new Set<number | string>();
    return list.filter((a) => {
      if (seenIds.has(a.id)) return false;
      seenIds.add(a.id);
      return true;
    });
  },

  async getAudioById(id: number | string, isLive = true): Promise<AudioItem | null> {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    const user = useAuthStore.getState().user;
    const isVipOrAdmin = user?.role === 'VIP' || user?.role === 'ADMIN' || user?.membership === 'VIP';

    const enrichAudioEpisodes = (audioItem: AudioItem): AudioItem => {
      if (audioItem.episodes && audioItem.episodes.length > 0) {
        const isVipAudio = Boolean(audioItem.isVIPOnly || audioItem.isVipOnly);
        const freeLimit = audioItem.freeEpisodesCount !== undefined ? audioItem.freeEpisodesCount : 1;
        audioItem.episodes = audioItem.episodes.map((ep) => {
          const epIsVip = isVipAudio || Boolean(ep.isVip);
          const isLocked = epIsVip && !isVipOrAdmin && (ep.episodeNumber > freeLimit || freeLimit === 0);
          return {
            ...ep,
            isVip: epIsVip,
            isLocked,
          };
        });
      }
      return audioItem;
    };

    let transientError: unknown = null;

    if (isLive) {
      try {
        const res = await axiosClient.get<{ success: boolean; data: AudioItem }>(`/audios/${id}`);
        if (res.data.success && res.data.data) {
          let item = res.data.data;
          if (!token) {
            item = guestSessionService.applyGuestProgressToAudio(item);
          }
          const reconciled = reconcileAudioWithLocalSnapshot(item);
          item = reconciled.audio;
          if (reconciled.needsBackfill && token) {
            const snap = reconciled.needsBackfill;
            const numericAudioId = Number(snap.audioId);
            if (Number.isFinite(numericAudioId) && numericAudioId > 0) {
              void progressService
                .updateProgress(
                  {
                    audioId: numericAudioId,
                    episodeId: snap.episodeId,
                    positionSeconds: snap.positionSeconds,
                    progressPercent: snap.progressPercent || 0,
                    completed: (snap.progressPercent || 0) >= 95,
                  },
                  isLive
                )
                .catch(() => {});
            }
          }
          return enrichAudioEpisodes(item);
        }
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (status !== 404) {
          transientError = err;
        }
        console.warn('getAudioById live API failed, fallback to local', err);
      }
    }

    const db = localDb.get();
    let item = db.audios.find((a) => String(a.id) === String(id));
    if (item && isMockAudio(item)) {
      return null;
    }
    if (item) {
      if (!token) {
        item = guestSessionService.applyGuestProgressToAudio(item);
      }
      return enrichAudioEpisodes(item);
    }

    if (transientError) {
      throw transientError;
    }
    return null;
  },

  async updateAudio(id: number | string, data: Partial<AudioItem>, isLive = true): Promise<AudioItem | null> {
    if (isLive) {
      const res = await axiosClient.put<{ success: boolean; data: AudioItem }>(`/audios/${id}`, data);
      if (res.data.success && res.data.data) {
        return res.data.data;
      }
      throw new Error('Không thể cập nhật audio');
    }

    const db = localDb.get();
    const audio = db.audios.find((a) => String(a.id) === String(id));
    if (audio && !isMockAudio(audio)) {
      Object.assign(audio, data);
      if (data.isVipOnly !== undefined || data.isVIPOnly !== undefined) {
        const flag = Boolean(data.isVipOnly || data.isVIPOnly);
        audio.isVIPOnly = flag;
        audio.isVipOnly = flag;
        if (audio.episodes) {
          audio.episodes = audio.episodes.map((ep) => ({
            ...ep,
            isVip: flag,
          }));
        }
      }
      localDb.save();
      return audio;
    }
    return null;
  },

  async deleteAudio(id: number | string, isLive = true): Promise<boolean> {
    if (isLive) {
      const res = await axiosClient.delete<{ success: boolean }>(`/audios/${id}`);
      if (res.data.success) return true;
      throw new Error('Không thể xóa audio');
    }

    const db = localDb.get();
    db.audios = db.audios.filter((a) => String(a.id) !== String(id));
    localDb.save();
    return true;
  },

  async refreshAudio(id: number | string, isLive = true): Promise<AudioItem | null> {
    if (isLive) {
      const res = await axiosClient.post<{ success: boolean; data: AudioItem }>(`/audios/${id}/refresh`);
      if (res.data.success && res.data.data) {
        return res.data.data;
      }
      throw new Error('Không thể làm mới thông tin audio từ YouTube');
    }
    return this.getAudioById(id, isLive);
  },

  async toggleFavorite(audioId: number | string, isLive = true): Promise<boolean> {
    if (isLive) {
      try {
        const res = await axiosClient.post<{ success: boolean; data: { isFavorite: boolean } }>(
          `/favorites/${audioId}/toggle`
        );
        if (res.data.success && res.data.data) {
          return res.data.data.isFavorite;
        }
      } catch (err) {
        console.warn('toggleFavorite live API failed', err);
      }
    }

    const db = localDb.get();
    const audio = db.audios.find((a) => String(a.id) === String(audioId));
    if (audio && !isMockAudio(audio)) {
      audio.isFavorite = !audio.isFavorite;
      localDb.save();
      return audio.isFavorite;
    }
    return false;
  },

  async previewYouTube(url: string, isLive = true): Promise<YouTubePreviewData | null> {
    const videoId = extractYouTubeId(url);
    if (!videoId) return null;

    if (isLive) {
      try {
        const res = await axiosClient.get<{ success: boolean; data: Partial<YouTubePreviewData>; error?: { message?: string } }>(
          `/audios/preview-youtube?url=${encodeURIComponent(url)}`
        );
        if (res.data.success && res.data.data && res.data.data.title) {
          return {
            videoId: res.data.data.videoId || videoId,
            title: res.data.data.title,
            author: res.data.data.author || 'YouTube Creator',
            durationSeconds: res.data.data.durationSeconds || 0,
            formattedDuration: res.data.data.formattedDuration || '',
            thumbnailUrl: res.data.data.thumbnailUrl || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
            description: res.data.data.description,
            keywords: res.data.data.keywords,
            classification: res.data.data.classification,
          };
        }
      } catch (err: unknown) {
        const apiErr = err as { status?: number; message?: string; response?: { status?: number } };
        const status = apiErr.status ?? apiErr.response?.status;
        if (
          status === 400 ||
          (apiErr.message &&
            (apiErr.message.includes('không tồn tại') ||
              apiErr.message.includes('không thể phát') ||
              apiErr.message.includes('hội viên') ||
              apiErr.message.includes('riêng tư') ||
              apiErr.message.includes('đã bị xóa')))
        ) {
          throw err;
        }
        console.warn('previewYouTube live backend failed, fallback to noembed', err);
      }
    }

    try {
      const res = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`);
      if (res.ok) {
        const json = await res.json();
        if (json.title && !json.error) {
          return {
            videoId,
            title: json.title,
            author: json.author_name || 'YouTube Creator',
            durationSeconds: 0,
            formattedDuration: '',
            thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
          };
        }
      }
    } catch {
      // Ignore
    }

    // Tuyệt đối cấm trả về dummy data cho link không tồn tại hoặc link rác
    throw new Error('Video YouTube không tồn tại, ở chế độ riêng tư hoặc không thể phát');
  },

  async classifyMetadata(
    input: ClassifyStoryInput,
    isLive = true
  ): Promise<StoryClassification> {
    if (isLive) {
      try {
        const res = await axiosClient.post<{ success: boolean; data: StoryClassification }>(
          '/audios/classify',
          input
        );
        if (res.data.success && res.data.data) {
          return res.data.data;
        }
      } catch (err) {
        console.warn('classifyMetadata live API error, fallback to local classifier', err);
      }
    }
    const db = localDb.get();
    return classifyStoryMetadata(input, db.categories || [], db.tags || []);
  },

  async reclassifyAudio(
    id: number | string,
    payload: {
      title?: string;
      description?: string;
      author?: string;
      keywords?: string[];
      durationSeconds?: number;
      applyCategory?: boolean;
      applyTags?: boolean;
      mergeExisting?: boolean;
    } = {},
    isLive = true
  ): Promise<{ audio: AudioItem | null; classification: StoryClassification }> {
    if (isLive) {
      const res = await axiosClient.post<{
        success: boolean;
        data: { audio: AudioItem; classification: StoryClassification };
      }>(`/audios/${id}/reclassify`, payload);
      if (res.data.success && res.data.data) {
        return res.data.data;
      }
      throw new Error('Không thể tự động phân loại lại audio');
    }

    const db = localDb.get();
    const audio = db.audios.find((a) => String(a.id) === String(id)) || null;
    const cls = classifyStoryMetadata(
      {
        title: payload.title || audio?.title || '',
        description: payload.description || audio?.description || '',
        author: payload.author || audio?.author || '',
        keywords: payload.keywords,
        durationSeconds: payload.durationSeconds || audio?.totalDurationSeconds || 0,
        existingTags: payload.mergeExisting !== false ? audio?.tags || [] : [],
      },
      db.categories || [],
      db.tags || []
    );

    if (audio) {
      if (payload.applyCategory !== false && cls.categoryId > 0) {
        audio.categoryId = cls.categoryId;
        audio.categoryName = cls.categoryName;
      }
      if (payload.applyTags !== false) {
        audio.tags = cls.tags.map((t) => t.name);
        cls.tags.forEach((st) => {
          if (!db.tags.some((existing) => existing.slug === st.slug)) {
            db.tags.push({ id: Date.now() + Math.floor(Math.random() * 1000), name: st.name, slug: st.slug });
          }
        });
      }
      localDb.save();
    }
    return { audio, classification: cls };
  },

  async importYouTube(payload: ImportYouTubePayload, isLive = true, currentUserId?: number): Promise<ImportResult> {
    const videoId = extractYouTubeId(payload.url);
    if (!videoId) throw new Error('URL YouTube không hợp lệ!');

    const duration = payload.durationSeconds && payload.durationSeconds > 0 ? payload.durationSeconds : 0;
    const blockSize = payload.blockSizeSeconds || 14400;

    if (isLive) {
      try {
        const res = await axiosClient.post<{
          success: boolean;
          data: { audio?: AudioItem; duplicate?: boolean } | AudioItem;
          error?: { message?: string };
        }>('/audios/import-youtube', {
          url: payload.url,
          description: payload.description,
          keywords: payload.keywords,
          categoryId: payload.categoryId,
          tags: payload.tags || [],
          autoClassify: payload.autoClassify,
          durationSeconds: duration,
          blockSizeSeconds: blockSize,
          isVipOnly: payload.isVipOnly,
          freeEpisodesCount: payload.freeEpisodesCount,
        });

        if (res.data.success) {
          const raw = res.data.data as Record<string, unknown>;
          const audio = (raw.audio || raw) as AudioItem;
          const duplicate = Boolean(raw.duplicate);
          return { duplicate, audio };
        } else {
          throw new Error(res.data.error?.message || 'Lỗi nhập URL YouTube');
        }
      } catch (err: unknown) {
        const apiErr = err as { status?: number; message?: string; name?: string; response?: { status?: number } };
        const status = apiErr.status ?? apiErr.response?.status;
        if (
          status === 400 ||
          (apiErr.message &&
            (apiErr.message.includes('không tồn tại') ||
              apiErr.message.includes('không thể phát') ||
              apiErr.message.includes('hội viên') ||
              apiErr.message.includes('riêng tư') ||
              apiErr.message.includes('đã bị xóa')))
        ) {
          throw err;
        }
        const msg = (err as Error).message || '';
        const isQuotaErr =
          apiErr.name === 'QuotaExceededError' ||
          msg.includes('QuotaExceededError') ||
          msg.includes('exceeded the quota');
        console.warn('importYouTube live API error, fallback to local:', err);
        if (!isQuotaErr && msg && !msg.includes('Network Error') && !msg.includes('timeout')) throw err;
      }
    }

    // Local fallback
    const user = useAuthStore.getState().user;
    const isVipOrAdmin = user?.role === 'VIP' || user?.role === 'ADMIN' || user?.membership === 'VIP';

    if (!isVipOrAdmin && user && !user.isGuest) {
      const todayStr = new Date().toISOString().split('T')[0];
      const quotaKey = `yt_import_quota_${user.id}`;
      let count = 0;
      try {
        const saved = localStorage.getItem(quotaKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.date === todayStr) {
            count = Number(parsed.count) || 0;
          }
        }
      } catch {}

      if (count >= 5) {
        throw new Error('Bạn đã dùng hết lượt nhập link miễn phí hôm nay (5 lượt/ngày). Vui lòng nâng cấp VIP để không giới hạn.');
      }

      try {
        localStorage.setItem(quotaKey, JSON.stringify({ date: todayStr, count: count + 1 }));
      } catch {
        // Ignore storage quota error
      }
    }

    const db = localDb.get();
    const exists = db.audios.find((a) => a.youtubeVideoId === videoId && !isMockAudio(a));
    if (exists) {
      return { duplicate: true, audio: exists };
    }

    let preview: YouTubePreviewData | null = null;
    try {
      preview = await this.previewYouTube(payload.url, isLive);
    } catch (err) {
      if (duration > 0) {
        preview = {
          videoId,
          title: 'Audio mới nhập - ' + videoId,
          author: 'YouTube Creator',
          durationSeconds: duration,
          formattedDuration: formatDuration(duration),
          thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
        };
      } else {
        throw err;
      }
    }

    if (!preview) {
      throw new Error('Video YouTube không tồn tại hoặc không thể phát');
    }

    const finalDuration = duration > 0 ? duration : (preview.durationSeconds > 0 ? preview.durationSeconds : (payload.blockSizeSeconds || 14400));
    const offlineCls = classifyStoryMetadata(
      {
        title: preview.title,
        description: preview.description,
        author: preview.author,
        keywords: preview.keywords,
        durationSeconds: finalDuration,
        existingTags: payload.tags,
      },
      db.categories || [],
      db.tags || []
    );
    const resolvedCatId = payload.categoryId > 0 ? payload.categoryId : offlineCls.categoryId;
    const cat = db.categories.find((c) => c.id === resolvedCatId) || { id: resolvedCatId || 1, name: offlineCls.categoryName || 'Tiên Hiệp', slug: offlineCls.categorySlug || 'tien-hiep' };
    const finalTags = payload.tags.length > 0 && !payload.autoClassify ? payload.tags : offlineCls.tags.map((t) => t.name);
    finalTags.forEach((tagName) => {
      const slug = slugifyVietnamese(tagName);
      if (slug && !db.tags.some((t) => t.slug === slug)) {
        db.tags.push({ id: Date.now() + Math.floor(Math.random() * 1000), name: tagName, slug });
      }
    });
    const isVip = Boolean(payload.isVipOnly);
    const rawEpisodes = localDb.generateEpisodes(finalDuration, blockSize, Date.now(), isVip);
    const totalEps = rawEpisodes.length;
    const episodes = rawEpisodes.map((ep) => {
      return {
        ...ep,
        isVip,
        isLocked: isVip && !isVipOrAdmin && ep.episodeNumber > 1,
      };
    });

    const newAudio: AudioItem = {
      id: Date.now(),
      youtubeVideoId: videoId,
      youtubeUrl: payload.url,
      title: preview.title,
      author: preview.author,
      channel: preview.author,
      categoryId: cat.id,
      categoryName: cat.name,
      tags: finalTags,
      thumbnailUrl: preview.thumbnailUrl,
      totalDurationSeconds: finalDuration,
      formattedDuration: formatDuration(finalDuration),
      totalEpisodes: episodes.length,
      status: 'ACTIVE',
      currentEpisodeNumber: 1,
      currentEpisodeTitle: episodes[0]?.title || 'Tập 1',
      lastPositionSeconds: 0,
      formattedPosition: '00:00:00',
      progressPercent: 0,
      isFavorite: false,
      isVIPOnly: payload.isVipOnly,
      isVipOnly: payload.isVipOnly,
      createdBy: currentUserId || user?.id,
      episodes,
    };

    db.audios.unshift(newAudio);
    if (db.systemStats.totalAudios) db.systemStats.totalAudios++;
    localDb.save();

    return { duplicate: false, audio: newAudio };
  },

  async getImportQuota(isLive = true, currentUser?: User | null): Promise<ImportQuota> {
    const user = currentUser || useAuthStore.getState().user;

    if (isLive) {
      try {
        const res = await axiosClient.get<{ success: boolean; data: ImportQuota }>('/audios/quota');
        if (res.data.success && res.data.data) {
          return res.data.data;
        }
      } catch (err) {
        console.warn('getImportQuota live API failed, fallback to local', err);
      }
    }

    if (!user || user.isGuest || user.role === 'GUEST') {
      return {
        isGuest: true,
        isVipOrAdmin: false,
        todayImportCount: 0,
        maxImportsPerDay: 5,
        remaining: 0,
        canImport: false,
        reason: 'Khách vãng lai không thể nhập link. Vui lòng đăng nhập hoặc nâng cấp tài khoản.',
      };
    }

    const isVipOrAdmin = user.role === 'VIP' || user.role === 'ADMIN' || user.membership === 'VIP';
    if (isVipOrAdmin) {
      return {
        isGuest: false,
        isVipOrAdmin: true,
        todayImportCount: 0,
        maxImportsPerDay: 5,
        remaining: 999999,
        canImport: true,
      };
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const quotaKey = `yt_import_quota_${user.id}`;
    let count = 0;
    try {
      const saved = localStorage.getItem(quotaKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.date === todayStr) {
          count = Number(parsed.count) || 0;
        }
      }
    } catch {}

    const remaining = Math.max(0, 5 - count);
    return {
      isGuest: false,
      isVipOrAdmin: false,
      todayImportCount: count,
      maxImportsPerDay: 5,
      remaining,
      canImport: count < 5,
      reason: count >= 5 ? 'Bạn đã dùng hết lượt nhập link miễn phí hôm nay (5 lượt/ngày).' : undefined,
    };
  },

  async getStreamToken(
    audioId: number | string,
    episodeId?: number,
    episodeNumber?: number,
    options?: { quality?: StreamQuality; preferM4a?: boolean }
  ): Promise<StreamTokenResponse> {
    const quality = options?.quality || getStreamQuality();
    const preferM4a = options?.preferM4a ?? isIOSDevice();
    const res = await axiosClient.post<{ success: boolean; data: StreamTokenResponse; error?: { message?: string } }>(
      `/audios/${audioId}/stream-token`,
      {
        episodeId: episodeId || 0,
        episodeNumber: episodeNumber || 0,
        quality,
        preferM4a,
      }
    );
    if (res.data.success && res.data.data) {
      return res.data.data;
    }
    throw new Error(res.data.error?.message || 'Không thể lấy liên kết phát âm thanh');
  },

  async checkStream(audioId: number | string): Promise<{
    audioId: number;
    streamStatus: 'UNKNOWN' | 'OK' | 'FAILED';
    audioMime?: string;
    durationSeconds?: number;
    error?: string;
  }> {
    const res = await axiosClient.post<{
      success: boolean;
      data: {
        audioId: number;
        streamStatus: 'UNKNOWN' | 'OK' | 'FAILED';
        audioMime?: string;
        durationSeconds?: number;
        error?: string;
      };
    }>(`/audios/${audioId}/check-stream`, undefined, { timeout: 35000 });
    return res.data.data;
  },

  async getRelatedAudios(
    id: number | string,
    isLive = true,
    limit = 60
  ): Promise<RelatedAudioMatch[] | null> {
    if (!isLive || !id) return null;
    try {
      const res = await axiosClient.get<{
        success: boolean;
        data: RelatedAudioMatch[];
      }>(`/audios/${id}/related?limit=${limit}`);
      if (res.data.success && Array.isArray(res.data.data)) {
        return res.data.data;
      }
      return null;
    } catch (err) {
      console.warn('getRelatedAudios live API failed, fallback to catalog', err);
      return null;
    }
  },
};
