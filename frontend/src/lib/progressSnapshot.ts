import { AudioItem, Episode } from '@/types';
import { formatTime } from '@/lib/utils';

export const LOCAL_PROGRESS_PREFIX = 'wavelink_progress_';
export const LAST_PLAYBACK_SESSION_KEY = 'wavelink_last_playback_session';
export const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const STREAM_URL_CACHE_TTL_MS = 5 * 60 * 1000;
export const STREAM_URL_CACHE_PREFIX = 'wavelink_stream_url_';
const MAX_SNAPSHOT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

let activeSnapshotOwnerOverride: string | null = null;

export function formatSnapshotOwnerKey(userId?: string | number | null): string {
  if (userId === undefined || userId === null || userId === '' || userId === 0 || userId === '0' || userId === 'guest') {
    return 'guest';
  }
  const s = String(userId);
  return s.startsWith('user:') ? s : `user:${s}`;
}

export function setProgressSnapshotOwner(userId?: string | number | null): void {
  activeSnapshotOwnerOverride = userId === undefined ? null : formatSnapshotOwnerKey(userId);
}

export function getActiveSnapshotOwnerKey(): string {
  if (activeSnapshotOwnerOverride) return activeSnapshotOwnerOverride;
  if (typeof localStorage !== 'undefined') {
    try {
      const rawUser = localStorage.getItem('auth_user');
      if (rawUser) {
        const parsed = JSON.parse(rawUser) as { id?: number | string; isGuest?: boolean };
        if (parsed && !parsed.isGuest && parsed.id && Number(parsed.id) > 0) {
          return formatSnapshotOwnerKey(parsed.id);
        }
      }
    } catch {}
  }
  return 'guest';
}

export interface CachedStreamUrlEntry {
  videoId: string;
  streamUrl: string;
  savedAt: number;
  expiresAt?: number;
  quality?: 'saver' | 'standard';
}

export interface LocalEpisodeProgressEntry {
  positionSeconds: number;
  duration: number;
  progressPercent?: number;
  completed?: boolean;
  updatedAt: number;
}

export interface LocalProgressSnapshot {
  audioId: number | string;
  episodeId: number;
  episodeNumber?: number;
  positionSeconds: number;
  duration: number;
  progressPercent?: number;
  updatedAt: number;
  lastListenedAt?: string;
  userId?: string;
  serverSyncedAt?: number;
  episodesById?: Record<string, LocalEpisodeProgressEntry>;
}

export interface LastPlaybackSession {
  audio: AudioItem;
  episode: Episode;
  positionSeconds: number;
  duration: number;
  progressPercent?: number;
  updatedAt: number;
  lastListenedAt?: string;
  userId?: string;
  wasPlaying?: boolean;
  playbackRate?: number;
}

export function saveLocalProgressSnapshot(
  snapshot: LocalProgressSnapshot,
  options?: { allowResetToZero?: boolean }
): void {
  if (typeof localStorage === 'undefined' || !snapshot.audioId || !snapshot.episodeId) return;
  try {
    const ownerKey = snapshot.userId
      ? formatSnapshotOwnerKey(snapshot.userId)
      : getActiveSnapshotOwnerKey();
    const roundedPos = Math.max(0, Math.round(snapshot.positionSeconds));
    const existing = readLocalProgressSnapshot(snapshot.audioId, ownerKey);
    if (
      roundedPos <= 0 &&
      !options?.allowResetToZero &&
      existing &&
      String(existing.episodeId) === String(snapshot.episodeId) &&
      existing.positionSeconds > 5
    ) {
      return;
    }

    const preservedSync =
      snapshot.serverSyncedAt ??
      (existing &&
      existing.episodeId === snapshot.episodeId &&
      existing.positionSeconds === roundedPos
        ? existing.serverSyncedAt
        : undefined);

    const safeDuration = Math.max(1, snapshot.duration || 14400);
    const epKey = String(snapshot.episodeId);
    const prevEpisodesById = existing?.episodesById ? { ...existing.episodesById } : {};
    const prevEpEntry = prevEpisodesById[epKey];
    const shouldKeepPrevEpEntry =
      roundedPos <= 0 &&
      !options?.allowResetToZero &&
      prevEpEntry &&
      prevEpEntry.positionSeconds > 5;

    const finalPos = shouldKeepPrevEpEntry ? prevEpEntry.positionSeconds : roundedPos;
    const computedPercent = shouldKeepPrevEpEntry
      ? prevEpEntry.progressPercent ??
        Math.min(100, Math.max(0, Math.round((finalPos / safeDuration) * 100)))
      : snapshot.progressPercent ??
        Math.min(100, Math.max(0, Math.round((finalPos / safeDuration) * 100)));

    if (!shouldKeepPrevEpEntry) {
      prevEpisodesById[epKey] = {
        positionSeconds: finalPos,
        duration: safeDuration,
        progressPercent: computedPercent,
        completed: computedPercent >= 98,
        updatedAt: snapshot.updatedAt || Date.now(),
      };
    }

    // Giới hạn tối đa 50 tập gần nhất trong snapshot local để tránh phình localStorage
    const epEntries = Object.entries(prevEpisodesById);
    const boundedEpisodesById =
      epEntries.length > 50
        ? Object.fromEntries(
            epEntries
              .sort(([, a], [, b]) => (b.updatedAt || 0) - (a.updatedAt || 0))
              .slice(0, 50)
          )
        : prevEpisodesById;

    localStorage.setItem(
      `${LOCAL_PROGRESS_PREFIX}${snapshot.audioId}`,
      JSON.stringify({
        ...snapshot,
        userId: ownerKey,
        positionSeconds: finalPos,
        progressPercent: computedPercent,
        lastListenedAt: snapshot.lastListenedAt || new Date(snapshot.updatedAt || Date.now()).toISOString(),
        serverSyncedAt: preservedSync,
        episodesById: boundedEpisodesById,
      })
    );
  } catch {}
}

export function markLocalProgressServerSynced(
  audioId: number | string,
  episodeId: number,
  positionSeconds: number
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const existing = readLocalProgressSnapshot(audioId);
    if (!existing) return;
    if (
      String(existing.episodeId) === String(episodeId) &&
      Math.abs(existing.positionSeconds - Math.round(positionSeconds)) <= 5
    ) {
      localStorage.setItem(
        `${LOCAL_PROGRESS_PREFIX}${audioId}`,
        JSON.stringify({
          ...existing,
          serverSyncedAt: Date.now(),
        })
      );
    }
  } catch {}
}

export function readLocalProgressSnapshot(
  audioId: number | string,
  expectedOwnerKey?: string
): LocalProgressSnapshot | null {
  if (typeof localStorage === 'undefined' || !audioId) return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_PROGRESS_PREFIX}${audioId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalProgressSnapshot;
    if (!parsed || typeof parsed.positionSeconds !== 'number' || !parsed.episodeId) return null;
    const activeOwner = expectedOwnerKey || getActiveSnapshotOwnerKey();
    if (parsed.userId && parsed.userId !== activeOwner) {
      return null;
    }
    if (!parsed.userId && activeOwner !== 'guest') {
      return null;
    }
    if (parsed.updatedAt && Date.now() - parsed.updatedAt > MAX_SNAPSHOT_AGE_MS) {
      localStorage.removeItem(`${LOCAL_PROGRESS_PREFIX}${audioId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readLocalEpisodeProgressSnapshot(
  audioId: number | string,
  episodeId: number | string,
  expectedOwnerKey?: string
): LocalEpisodeProgressEntry | null {
  const snap = readLocalProgressSnapshot(audioId, expectedOwnerKey);
  if (!snap || !episodeId) return null;
  const epKey = String(episodeId);
  const byId = snap.episodesById?.[epKey];
  if (byId && typeof byId.positionSeconds === 'number') {
    return byId;
  }
  if (String(snap.episodeId) === epKey) {
    return {
      positionSeconds: snap.positionSeconds,
      duration: snap.duration,
      progressPercent: snap.progressPercent,
      completed: (snap.progressPercent || 0) >= 98,
      updatedAt: snap.updatedAt,
    };
  }
  return null;
}

export function clearAllLocalProgressSnapshots(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LOCAL_PROGRESS_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {}
}

export function removeLocalProgressSnapshots(audioIds: Array<number | string>): void {
  if (typeof localStorage === 'undefined' || !Array.isArray(audioIds) || audioIds.length === 0) {
    return;
  }
  const idSet = new Set(audioIds.map((id) => String(id)));
  try {
    idSet.forEach((id) => {
      localStorage.removeItem(`${LOCAL_PROGRESS_PREFIX}${id}`);
    });
    const rawLast = localStorage.getItem(LAST_PLAYBACK_SESSION_KEY);
    if (rawLast) {
      const parsed = JSON.parse(rawLast) as { audio?: { id?: number | string } };
      if (parsed?.audio?.id !== undefined && idSet.has(String(parsed.audio.id))) {
        localStorage.removeItem(LAST_PLAYBACK_SESSION_KEY);
      }
    }
  } catch {}
}

export function reconcileAudioWithLocalSnapshot(audio: AudioItem): {
  audio: AudioItem;
  needsBackfill: LocalProgressSnapshot | null;
} {
  if (!audio) return { audio, needsBackfill: null };
  const snapshot = readLocalProgressSnapshot(audio.id);
  if (!snapshot || snapshot.positionSeconds <= 0) {
    return { audio, needsBackfill: null };
  }

  const episodes = Array.isArray(audio.episodes) ? audio.episodes : [];
  const matchedEpisode =
    episodes.find((ep) => String(ep.id) === String(snapshot.episodeId)) ||
    (snapshot.episodeNumber
      ? episodes.find((ep) => ep.episodeNumber === snapshot.episodeNumber)
      : undefined);

  if (episodes.length > 0 && !matchedEpisode) {
    return { audio, needsBackfill: null };
  }

  const serverEpNum = audio.currentEpisodeNumber || 1;
  const snapEpNum = matchedEpisode?.episodeNumber || snapshot.episodeNumber || serverEpNum;
  const serverPos = audio.lastPositionSeconds || 0;

  const isHigherEpisode = snapEpNum > serverEpNum;
  const isSameEpisodeAhead =
    snapEpNum === serverEpNum && snapshot.positionSeconds > serverPos + 3;
  const isServerEmpty = serverPos <= 0 && (!audio.progressPercent || audio.progressPercent <= 0);

  if (!isHigherEpisode && !isSameEpisodeAhead && !isServerEmpty) {
    return { audio, needsBackfill: null };
  }

  const targetDur =
    matchedEpisode?.duration ||
    (matchedEpisode ? matchedEpisode.endSeconds - matchedEpisode.startSeconds : 0) ||
    snapshot.duration ||
    14400;
  const clampedPos = Math.max(0, Math.min(Math.round(snapshot.positionSeconds), targetDur));
  const percent = Math.min(100, Math.round((clampedPos / Math.max(1, targetDur)) * 100));

  const updatedEpisodes =
    episodes.length > 0
      ? episodes.map((ep) => {
          if (matchedEpisode && ep.id === matchedEpisode.id) {
            return {
              ...ep,
              positionSeconds: clampedPos,
              progressPercent: percent,
              completed: percent >= 98,
            };
          }
          const savedEp = snapshot.episodesById?.[String(ep.id)];
          if (
            savedEp &&
            savedEp.positionSeconds > 0 &&
            !ep.completed &&
            savedEp.positionSeconds > (ep.positionSeconds || 0) + 3
          ) {
            const epDur = ep.duration || ep.endSeconds - ep.startSeconds || savedEp.duration || 14400;
            const epClamped = Math.max(0, Math.min(Math.round(savedEp.positionSeconds), epDur));
            const epPct = Math.min(100, Math.round((epClamped / Math.max(1, epDur)) * 100));
            return {
              ...ep,
              positionSeconds: epClamped,
              progressPercent: epPct,
              completed: epPct >= 95,
            };
          }
          return ep;
        })
      : audio.episodes;

  const mergedAudio: AudioItem = {
    ...audio,
    episodes: updatedEpisodes,
    lastPositionSeconds: clampedPos,
    progressPercent: percent,
    formattedPosition: formatTime(clampedPos),
    currentEpisodeId: matchedEpisode?.id || snapshot.episodeId,
    currentEpisodeNumber: snapEpNum,
    currentEpisodeTitle: matchedEpisode?.title || audio.currentEpisodeTitle,
  };

  const needsBackfill =
    !snapshot.serverSyncedAt || snapshot.updatedAt > snapshot.serverSyncedAt
      ? {
          ...snapshot,
          positionSeconds: clampedPos,
          progressPercent: percent,
        }
      : null;

  return { audio: mergedAudio, needsBackfill };
}

export function saveLastPlaybackSession(
  audio: AudioItem,
  episode: Episode,
  positionSeconds: number,
  duration: number,
  options?: { allowResetToZero?: boolean; wasPlaying?: boolean; playbackRate?: number; userId?: string | number | null }
): void {
  if (typeof localStorage === 'undefined' || !audio || !episode) return;
  try {
    const ownerKey =
      options?.userId !== undefined
        ? formatSnapshotOwnerKey(options.userId)
        : getActiveSnapshotOwnerKey();
    let safePos = Math.max(0, Math.round(positionSeconds));
    const existing = readLastPlaybackSession({ expectedOwnerKey: ownerKey });
    const sameTrack =
      existing &&
      String(existing.audio.id) === String(audio.id) &&
      String(existing.episode.id) === String(episode.id);
    if (safePos <= 0 && !options?.allowResetToZero && sameTrack && existing.positionSeconds > 5) {
      safePos = existing.positionSeconds;
    }

    const resolvedWasPlaying =
      options?.wasPlaying !== undefined
        ? Boolean(options.wasPlaying)
        : sameTrack
          ? Boolean(existing?.wasPlaying)
          : false;
    const resolvedPlaybackRate =
      options?.playbackRate !== undefined
        ? options.playbackRate
        : sameTrack
          ? existing?.playbackRate
          : undefined;

    const safeDuration = Math.max(1, Math.round(duration || episode.duration || 14400));
    const progressPercent = Math.min(100, Math.max(0, Math.round((safePos / safeDuration) * 100)));
    const now = Date.now();

    // Store compact audio metadata + episodes without oversized description blobs
    const compactAudio: AudioItem = {
      ...audio,
      description: undefined,
      lastPositionSeconds: safePos,
      progressPercent,
      currentEpisodeId: episode.id,
      currentEpisodeNumber: episode.episodeNumber,
      currentEpisodeTitle: episode.title,
    };
    const session: LastPlaybackSession = {
      audio: compactAudio,
      episode: {
        ...episode,
        positionSeconds: safePos,
        progressPercent,
      },
      positionSeconds: safePos,
      duration: safeDuration,
      progressPercent,
      updatedAt: now,
      lastListenedAt: new Date(now).toISOString(),
      userId: ownerKey,
      wasPlaying: resolvedWasPlaying,
      ...(resolvedPlaybackRate ? { playbackRate: resolvedPlaybackRate } : {}),
    };
    localStorage.setItem(LAST_PLAYBACK_SESSION_KEY, JSON.stringify(session));
  } catch {}
}

export function readLastPlaybackSession(options?: {
  maxAgeMs?: number;
  expectedOwnerKey?: string;
}): LastPlaybackSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_PLAYBACK_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastPlaybackSession;
    if (!parsed || !parsed.audio?.id || !parsed.episode?.id) return null;
    const activeOwner = options?.expectedOwnerKey || getActiveSnapshotOwnerKey();
    if (parsed.userId && parsed.userId !== activeOwner) {
      return null;
    }
    if (!parsed.userId && activeOwner !== 'guest') {
      return null;
    }
    const maxAgeMs = options?.maxAgeMs ?? SESSION_RETENTION_MS;
    if (!parsed.updatedAt || Date.now() - parsed.updatedAt >= maxAgeMs) {
      localStorage.removeItem(LAST_PLAYBACK_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearLastPlaybackSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LAST_PLAYBACK_SESSION_KEY);
  } catch {}
}

function readConfiguredStreamQuality(): 'saver' | 'standard' {
  if (typeof localStorage === 'undefined') return 'saver';
  try {
    return localStorage.getItem('wavelink_stream_quality') === 'standard' ? 'standard' : 'saver';
  } catch {
    return 'saver';
  }
}

export function saveCachedStreamUrl(
  videoId: string,
  streamUrl: string,
  expiresAtMs?: number,
  quality?: 'saver' | 'standard'
): void {
  if (typeof localStorage === 'undefined' || !videoId || !streamUrl) return;
  try {
    const entry: CachedStreamUrlEntry = {
      videoId,
      streamUrl,
      savedAt: Date.now(),
      quality: quality ?? readConfiguredStreamQuality(),
      ...(typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs)
        ? { expiresAt: expiresAtMs }
        : {}),
    };
    localStorage.setItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`, JSON.stringify(entry));
  } catch {}
}

export function readCachedStreamUrl(
  videoId: string,
  maxAgeMs = STREAM_URL_CACHE_TTL_MS
): CachedStreamUrlEntry | null {
  if (typeof localStorage === 'undefined' || !videoId) return null;
  try {
    const raw = localStorage.getItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedStreamUrlEntry;
    if (!parsed || !parsed.streamUrl || !parsed.savedAt) {
      localStorage.removeItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`);
      return null;
    }
    const configuredQuality = readConfiguredStreamQuality();
    if ((parsed.quality ?? 'saver') !== configuredQuality) {
      localStorage.removeItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`);
      return null;
    }
    const now = Date.now();
    const expiredByAge = now - parsed.savedAt >= maxAgeMs;
    const expiredByToken =
      typeof parsed.expiresAt === 'number' &&
      Number.isFinite(parsed.expiresAt) &&
      now >= parsed.expiresAt - 60_000;
    if (expiredByAge || expiredByToken) {
      localStorage.removeItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCachedStreamUrl(videoId: string): void {
  if (typeof localStorage === 'undefined' || !videoId) return;
  try {
    localStorage.removeItem(`${STREAM_URL_CACHE_PREFIX}${videoId}`);
  } catch {}
}
