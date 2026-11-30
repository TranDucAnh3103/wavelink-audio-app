import type { AudioItem, Episode, ListeningHistoryItem } from '@/types';
import type { LocalProgressSnapshot } from '@/lib/progressSnapshot';

export type UnifiedPlaybackStatus =
  | 'idle'
  | 'loading'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'stopped'
  | 'ended'
  | 'error';

const DEFAULT_EPISODE_DURATION_SEC = 14400;

/**
 * Strips time-range suffixes like `(00:00:00 - 04:00:00)` or `(0-4 tiếng)`
 * for clean Episode List UI rendering (`Tập 1`, `Tập 2`, ...), while preserving
 * numeric episode numbers and any non-range custom suffixes if ever present.
 */
export function formatEpisodeListTitle(
  episode: Pick<Episode, 'episodeNumber' | 'title'> | string | null | undefined,
  fallbackNumber?: number
): string {
  const epNum =
    typeof episode === 'object' && episode !== null
      ? episode.episodeNumber
      : fallbackNumber;
  const rawTitle =
    typeof episode === 'string'
      ? episode
      : typeof episode === 'object' && episode !== null
        ? episode.title || ''
        : '';

  const stripped = rawTitle
    // Remove parenthetical time ranges such as "(00:00:00 - 04:00:00)", "(0-4 tiếng)", "(4-8 tiếng)"
    .replace(/\s*\([^)]*(?:\d{1,2}:\d{2}|tiếng|giờ|hours?|h)[^)]*\)\s*/gi, ' ')
    // Remove trailing separator time ranges such as "- 0-4 tiếng"
    .replace(/\s*[-–·]\s*\d+\s*[-–]\s*\d+\s*(?:tiếng|giờ|hours?|h)\s*$/gi, '')
    .trim();

  if (typeof epNum === 'number' && Number.isFinite(epNum) && epNum > 0) {
    if (!stripped || /^tập\s+\d+$/i.test(stripped)) {
      return `Tập ${epNum}`;
    }
    return stripped;
  }

  return stripped || 'Tập 1';
}

export interface PlaybackContextSources {
  /** Base or enriched AudioItem */
  audio: AudioItem;
  /** Optional full AudioItem (e.g. from library list or query cache with episodes populated) */
  fullAudio?: AudioItem | null;
  /** Latest listening history item matching this audio (if any) */
  historyItem?: ListeningHistoryItem | null;
  /** Scoped local progress snapshot matching this audio (if any) */
  localSnapshot?: LocalProgressSnapshot | null;
  /** Live playerStore state (only applied if liveAudio matches audio.id) */
  livePlayer?: {
    currentAudio?: AudioItem | null;
    currentEpisode?: Episode | null;
    currentTime?: number;
    duration?: number;
    isPlaying?: boolean;
    isBuffering?: boolean;
    playbackError?: string | null;
    playbackStatus?: UnifiedPlaybackStatus;
  } | null;
}

export interface ResolvedAudioPlaybackContext {
  audio: AudioItem;
  episode: Episode;
  episodeId: number;
  episodeNumber: number;
  positionSeconds: number;
  durationSeconds: number;
  progressPercent: number;
  lastListenedAt?: string;
  isCurrentTrack: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  hasError: boolean;
  playbackStatus: UnifiedPlaybackStatus;
}

function getEpisodeDurationSeconds(ep?: Partial<Episode> | null): number {
  if (!ep) return DEFAULT_EPISODE_DURATION_SEC;
  if (typeof ep.duration === 'number' && ep.duration > 0) {
    return ep.duration;
  }
  if (
    typeof ep.endSeconds === 'number' &&
    typeof ep.startSeconds === 'number' &&
    ep.endSeconds > ep.startSeconds
  ) {
    return ep.endSeconds - ep.startSeconds;
  }
  return DEFAULT_EPISODE_DURATION_SEC;
}

function parseTimestampMs(val?: string | number | null): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function findMatchingEpisode(
  episodes: Episode[],
  episodeId?: number | null,
  episodeNumber?: number | null
): Episode | undefined {
  if (!Array.isArray(episodes) || episodes.length === 0) return undefined;
  if (episodeId) {
    const byId = episodes.find((e) => String(e.id) === String(episodeId));
    if (byId) return byId;
  }
  if (episodeNumber) {
    const byNum = episodes.find((e) => Number(e.episodeNumber) === Number(episodeNumber));
    if (byNum) return byNum;
  }
  return undefined;
}

function createSyntheticEpisode(
  audio: AudioItem,
  episodeId?: number | null,
  episodeNumber?: number | null,
  episodeTitle?: string | null,
  positionSeconds = 0,
  progressPercent = 0
): Episode {
  const num = episodeNumber && episodeNumber > 0 ? episodeNumber : 1;
  const blockSize = DEFAULT_EPISODE_DURATION_SEC;
  const startSeconds = (num - 1) * blockSize;
  const totalDur = audio.totalDurationSeconds || num * blockSize;
  const endSeconds = Math.min(totalDur > startSeconds ? totalDur : num * blockSize, num * blockSize);
  const duration = Math.max(1, endSeconds - startSeconds || blockSize);
  return {
    id: episodeId && episodeId > 0 ? episodeId : num,
    audioId: audio.id,
    episodeNumber: num,
    title: episodeTitle || `Tập ${num}`,
    startSeconds,
    endSeconds: startSeconds + duration,
    duration,
    positionSeconds,
    progressPercent,
  };
}

/**
 * Resolves a single authoritative playback context for an AudioItem across
 * live player state, ListeningHistory, scoped local snapshots, and episode metadata.
 * Ensures Hero Section, Continue Listening, and Player Page never drift or reset to Tập 1
 * when valid Listening History / local progress exists for a later episode.
 */
export function resolveAudioPlaybackContext(
  sources: PlaybackContextSources
): ResolvedAudioPlaybackContext {
  const { audio, fullAudio, historyItem, localSnapshot, livePlayer } = sources;

  // Prefer the richer AudioItem when episodes/metadata exist on `fullAudio`
  const mergedAudio: AudioItem =
    fullAudio && String(fullAudio.id) === String(audio.id)
      ? {
          ...audio,
          ...fullAudio,
          episodes:
            fullAudio.episodes && fullAudio.episodes.length > 0
              ? fullAudio.episodes
              : audio.episodes,
        }
      : audio;

  const episodes = Array.isArray(mergedAudio.episodes) ? mergedAudio.episodes : [];
  const isCurrentTrack = Boolean(
    livePlayer?.currentAudio && String(livePlayer.currentAudio.id) === String(mergedAudio.id)
  );

  // 1. Live Player takes top precedence if this audio is currently loaded in playerStore
  if (isCurrentTrack && livePlayer?.currentEpisode) {
    const matchedLiveEp =
      findMatchingEpisode(episodes, livePlayer.currentEpisode.id, livePlayer.currentEpisode.episodeNumber) ||
      livePlayer.currentEpisode;
    const durationSeconds = Math.max(
      1,
      livePlayer.duration || getEpisodeDurationSeconds(matchedLiveEp)
    );
    const positionSeconds = Math.max(
      0,
      Math.min(Math.round(livePlayer.currentTime ?? 0), durationSeconds)
    );
    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round((positionSeconds / durationSeconds) * 100))
    );
    const isPlaying = Boolean(livePlayer.isPlaying);
    const isBuffering = Boolean(livePlayer.isBuffering);
    const hasError = Boolean(livePlayer.playbackError) || livePlayer.playbackStatus === 'error';
    const playbackStatus: UnifiedPlaybackStatus =
      livePlayer.playbackStatus ||
      (hasError ? 'error' : isBuffering ? 'buffering' : isPlaying ? 'playing' : 'paused');

    return {
      audio: mergedAudio,
      episode: matchedLiveEp,
      episodeId: matchedLiveEp.id,
      episodeNumber: matchedLiveEp.episodeNumber,
      positionSeconds,
      durationSeconds,
      progressPercent,
      lastListenedAt: historyItem?.createdAt || mergedAudio.updatedAt,
      isCurrentTrack: true,
      isPlaying,
      isBuffering,
      hasError,
      playbackStatus,
    };
  }

  // 2. Compare AudioItem fields, ListeningHistoryItem, and LocalProgressSnapshot by recency & completeness
  const audioEpId = mergedAudio.currentEpisodeId || 0;
  const audioEpNum = mergedAudio.currentEpisodeNumber || 0;
  const audioPos = mergedAudio.lastPositionSeconds || 0;
  const audioTimeMs = parseTimestampMs(mergedAudio.updatedAt);

  const histEpId = historyItem?.currentEpisodeId || historyItem?.episodeId || 0;
  const histEpNum = historyItem?.currentEpisodeNumber || 0;
  const histPos = historyItem?.lastPositionSeconds ?? 0;
  const histTimeMs = parseTimestampMs(historyItem?.createdAt);

  const snapEpId = localSnapshot?.episodeId || 0;
  const snapEpNum = localSnapshot?.episodeNumber || 0;
  const snapPos = localSnapshot?.positionSeconds || 0;
  const snapTimeMs = localSnapshot?.updatedAt || 0;

  interface Candidate {
    source: 'audio' | 'history' | 'snapshot';
    episodeId: number;
    episodeNumber: number;
    episodeTitle?: string;
    positionSeconds: number;
    progressPercent?: number;
    timestampMs: number;
    lastListenedAt?: string;
  }

  const candidates: Candidate[] = [];

  if (audioEpId > 0 || audioEpNum > 0 || audioPos > 0 || (mergedAudio.progressPercent || 0) > 0) {
    candidates.push({
      source: 'audio',
      episodeId: audioEpId,
      episodeNumber: audioEpNum,
      episodeTitle: mergedAudio.currentEpisodeTitle,
      positionSeconds: audioPos,
      progressPercent: mergedAudio.progressPercent,
      timestampMs: audioTimeMs,
      lastListenedAt: mergedAudio.updatedAt,
    });
  }

  if (historyItem && (histEpId > 0 || histEpNum > 0 || histPos > 0 || (historyItem.progressPercent || 0) > 0)) {
    candidates.push({
      source: 'history',
      episodeId: histEpId,
      episodeNumber: histEpNum,
      episodeTitle: historyItem.currentEpisodeTitle || historyItem.episodeTitle,
      positionSeconds: histPos,
      progressPercent: historyItem.progressPercent,
      timestampMs: histTimeMs,
      lastListenedAt: historyItem.createdAt,
    });
  }

  if (localSnapshot && (snapEpId > 0 || snapEpNum > 0 || snapPos > 0)) {
    candidates.push({
      source: 'snapshot',
      episodeId: snapEpId,
      episodeNumber: snapEpNum,
      positionSeconds: snapPos,
      progressPercent: localSnapshot.progressPercent,
      timestampMs: snapTimeMs,
      lastListenedAt: snapTimeMs > 0 ? new Date(snapTimeMs).toISOString() : undefined,
    });
  }

  // Filter out candidates whose referenced episode was deleted when full `episodes` list is present
  const validCandidates = candidates.filter((cand) => {
    if (episodes.length === 0) return true;
    const matched = findMatchingEpisode(episodes, cand.episodeId, cand.episodeNumber);
    return Boolean(matched);
  });

  // Sort candidates: newest explicit timestamp wins; if tied/missing timestamps, prefer snapshot > history > audio
  // and higher progress/episode so Episode 3 never gets overwritten by default Episode 1!
  const sourcePriority: Record<Candidate['source'], number> = {
    snapshot: 3,
    history: 2,
    audio: 1,
  };

  validCandidates.sort((a, b) => {
    // Only compare timestamps directly if both exist and differ meaningfully (> 1s)
    if (a.timestampMs > 0 && b.timestampMs > 0 && Math.abs(a.timestampMs - b.timestampMs) > 1000) {
      return b.timestampMs - a.timestampMs;
    }
    const aIsDefaultEp1 = (a.episodeNumber || 1) <= 1 && a.positionSeconds <= 0 && (a.progressPercent || 0) <= 0;
    const bIsDefaultEp1 = (b.episodeNumber || 1) <= 1 && b.positionSeconds <= 0 && (b.progressPercent || 0) <= 0;
    if (aIsDefaultEp1 !== bIsDefaultEp1) {
      return aIsDefaultEp1 ? 1 : -1;
    }
    if (a.timestampMs !== b.timestampMs) {
      return b.timestampMs - a.timestampMs;
    }
    return sourcePriority[b.source] - sourcePriority[a.source];
  });

  const winner = validCandidates[0];
  let resolvedEpisode: Episode;

  if (winner) {
    const matched = findMatchingEpisode(episodes, winner.episodeId, winner.episodeNumber);
    resolvedEpisode =
      matched ||
      createSyntheticEpisode(
        mergedAudio,
        winner.episodeId,
        winner.episodeNumber,
        winner.episodeTitle,
        winner.positionSeconds,
        winner.progressPercent || 0
      );
  } else if (episodes.length > 0) {
    // No external candidate won: inspect per-episode progress inside `episodes` before falling back to Tập 1
    const epWithProgress = episodes.find(
      (ep) => (ep.positionSeconds || 0) > 0 || (ep.progressPercent || 0) > 0
    );
    resolvedEpisode = epWithProgress || episodes[0];
  } else {
    resolvedEpisode = createSyntheticEpisode(mergedAudio, 1, 1, 'Tập 1', 0, 0);
  }

  const durationSeconds = Math.max(1, getEpisodeDurationSeconds(resolvedEpisode));
  const rawPos = winner?.positionSeconds ?? resolvedEpisode.positionSeconds ?? 0;
  const positionSeconds = Math.max(0, Math.min(Math.round(rawPos), durationSeconds));
  const computedPercent = Math.min(
    100,
    Math.max(0, Math.round((positionSeconds / durationSeconds) * 100))
  );
  const progressPercent =
    positionSeconds > 0
      ? computedPercent
      : Math.min(100, Math.max(0, Math.round(winner?.progressPercent ?? resolvedEpisode.progressPercent ?? 0)));

  return {
    audio: mergedAudio,
    episode: {
      ...resolvedEpisode,
      positionSeconds,
      progressPercent,
    },
    episodeId: resolvedEpisode.id,
    episodeNumber: resolvedEpisode.episodeNumber || 1,
    positionSeconds,
    durationSeconds,
    progressPercent,
    lastListenedAt: winner?.lastListenedAt || historyItem?.createdAt || mergedAudio.updatedAt,
    isCurrentTrack: false,
    isPlaying: false,
    isBuffering: false,
    hasError: false,
    playbackStatus: 'idle',
  };
}
