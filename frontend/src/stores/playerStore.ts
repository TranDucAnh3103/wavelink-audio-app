import { create } from 'zustand';
import { AudioItem, Episode } from '@/types';
import { api } from '@/services/api';
import { API_BASE } from '@/lib/axiosClient';
import { rateCoordinator, RateSyncStatus } from '@/lib/playbackRateCoordinator';
import { playerLogger } from '@/lib/playerLogger';
import { useAuthStore } from '@/stores/authStore';
import { toast } from '@/components/ui/Toast';
import {
  pingBackgroundAudioKeepalive,
  startBackgroundAudio,
  stopBackgroundAudio,
} from '@/lib/backgroundAudioKeeper';
import { startBackgroundSleepTimer, stopBackgroundSleepTimer } from '@/lib/sleepTimerWorker';
import { startMediaSessionKeeper, stopMediaSessionKeeper } from '@/lib/mediaSessionWorker';
import { queryClient } from '@/lib/queryClient';
import { formatTime } from '@/lib/utils';
import type { UnifiedPlaybackStatus } from '@/lib/playbackContext';
import { AudioEngineType } from '@/lib/audio/AudioEngine';
import { HtmlAudioEngine } from '@/lib/audio/HtmlAudioEngine';
import { YouTubeEngine } from '@/lib/audio/YouTubeEngine';
import {
  getAudioEngineMode,
  getYouTubeFallbackEnabled,
  setStoredYouTubeFallbackEnabled,
  isIOSDevice,
  isVideoStreamFailed,
  clearVideoStreamFailed,
} from '@/lib/streamConfig';
import { isStandalonePwa, isMobileDevice, isMobileWebView } from '@/lib/mobileBridge';
import { progressService } from '@/services/progressService';
import {
  clearLastPlaybackSession,
  markLocalProgressServerSynced,
  readCachedStreamUrl,
  readLastPlaybackSession,
  readLocalEpisodeProgressSnapshot,
  readLocalProgressSnapshot,
  saveLastPlaybackSession,
  saveLocalProgressSnapshot,
} from '@/lib/progressSnapshot';

function shouldPreferDirectStream(): boolean {
  return isStandalonePwa() || isMobileDevice() || isMobileWebView();
}

// Global engine instances
declare global {
  interface Window {
    onYouTubeIframeAPIReady?: () => void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    YT?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    __playerStore?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    __measureProgressionRate?: any;
    __WAVELINK_ENGINE__?: AudioEngineType;
  }
}

export const htmlAudioEngine = new HtmlAudioEngine((audioId, episodeId, episodeNumber) =>
  api.audio.getStreamToken(audioId, episodeId, episodeNumber)
);
export const youtubeAudioEngine = new YouTubeEngine();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ytPlayerInstance: any = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let sleepTimeout: ReturnType<typeof setTimeout> | null = null;
let sleepPreFadeTimeout: ReturnType<typeof setTimeout> | null = null;
let seekDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let progressDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let sleepFadeTimer: ReturnType<typeof setInterval> | null = null;
let sleepYtRestoreTimer: ReturnType<typeof setTimeout> | null = null;
let sleepFadeMode: 'duration' | 'end_of_episode' | 'fallback' | null = null;
let sleepFadeStartedForEndTs: number | null = null;
let currentFadedVolume: number | null = null;
let endOfEpisodeFadeWindowMs = 5000;

const SLEEP_FADE_DURATION_MS = 5000;
const SLEEP_FADE_TICK_MS = 100;

let currentPlayerUserId: number | string | null = null;
let isAdvancingEpisode = false;
let lastLocalSaveTs = 0;
let lastLocalSavedPos = -1;
let lastServerSaveAt = 0;
let lastServerSavedPos = -1;
let lastStreamMediaSessionTs = 0;
let lastResumeOrSeekAt = 0;
let pendingHydratedStreamPreload: { videoId: string; autoplay: boolean } | null = null;
let lastHtmlTimeUiUpdateAt = 0;
let ytTrackSwitchUntil = 0;
let streamPreloadTimer: ReturnType<typeof setTimeout> | null = null;
let slowStreamFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let episodeAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingStreamPreloadOpts: {
  audioId: number | string;
  videoId: string;
  episodeId?: number;
  episodeNumber?: number;
  startSeconds: number;
  playbackRate: number;
} | null = null;
let activeSwapSeq = 0;

function clearHybridTimers() {
  activeSwapSeq++;
  if (streamPreloadTimer) {
    clearTimeout(streamPreloadTimer);
    streamPreloadTimer = null;
  }
  if (slowStreamFallbackTimer) {
    clearTimeout(slowStreamFallbackTimer);
    slowStreamFallbackTimer = null;
  }
  if (episodeAdvanceTimer) {
    clearTimeout(episodeAdvanceTimer);
    episodeAdvanceTimer = null;
  }
  pendingStreamPreloadOpts = null;
}

function flushPendingStreamPreload() {
  if (streamPreloadTimer) {
    clearTimeout(streamPreloadTimer);
    streamPreloadTimer = null;
  }
  const opts = pendingStreamPreloadOpts;
  pendingStreamPreloadOpts = null;
  if (!opts || !htmlAudioEngine.isReady()) return;
  const store = usePlayerStore.getState();
  if (
    !store.currentAudio ||
    store.currentAudio.youtubeVideoId !== opts.videoId ||
    !store.isPlaying ||
    store.isExplicitlyPaused
  ) {
    return;
  }
  void htmlAudioEngine.load({
    ...opts,
    autoplay: false,
    silentPreload: true,
  });
}

async function performStreamSwap(videoId: string): Promise<boolean> {
  const store = usePlayerStore.getState();
  if (
    !store.currentAudio ||
    store.currentAudio.youtubeVideoId !== videoId ||
    store.activeEngine !== 'youtube' ||
    !store.isSwappingToStream ||
    !store.isPlaying ||
    store.isExplicitlyPaused ||
    !htmlAudioEngine.isReady()
  ) {
    return false;
  }

  const swapSeq = ++activeSwapSeq;
  const epStart = store.currentEpisode?.startSeconds || 0;
  let liveAbsSec = epStart + (store.currentTime || 0);
  if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
    try {
      const loadedId = ytPlayerInstance.getVideoData?.()?.video_id;
      if (!loadedId || loadedId === videoId) {
        const ytTime = ytPlayerInstance.getCurrentTime();
        if (typeof ytTime === 'number' && Number.isFinite(ytTime) && ytTime >= 0) {
          liveAbsSec = ytTime;
        }
      }
    } catch {}
  }

  const rate = store.playbackRate || 1.0;
  const swapped = await htmlAudioEngine.commitSwapFromYouTube(liveAbsSec, rate, () => {
    youtubeAudioEngine.pause();
  });

  if (swapSeq !== activeSwapSeq) {
    return false;
  }

  const latest = usePlayerStore.getState();
  if (!swapped) {
    // Restore YouTube playback cleanly if <audio> play() was blocked
    if (
      latest.currentAudio?.youtubeVideoId === videoId &&
      latest.isPlaying &&
      !latest.isExplicitlyPaused
    ) {
      void youtubeAudioEngine.play();
      usePlayerStore.setState({ isSwappingToStream: false });
    }
    return false;
  }

  if (
    latest.currentAudio?.youtubeVideoId !== videoId ||
    latest.isExplicitlyPaused ||
    !latest.isPlaying
  ) {
    htmlAudioEngine.pause();
    return false;
  }

  const epPos = Math.max(0, Math.round(liveAbsSec - epStart));
  usePlayerStore.setState({
    activeEngine: 'stream',
    playbackStatus: 'playing',
    isSwappingToStream: false,
    isBuffering: false,
    isRetrying: false,
    retryAttempt: 0,
    playbackError: null,
    bufferingStartedAt: null,
    currentTime: epPos,
    confirmedPlaybackRate: rate,
    rateSyncStatus: 'synced',
  });
  if (typeof window !== 'undefined') {
    window.__WAVELINK_ENGINE__ = 'stream';
  }
  startBackgroundAudio({ engine: 'stream' });
  startMediaSessionKeeper(onWorkerMediaTick);
  updateMediaSession(true, latest.currentAudio, latest.currentEpisode, epPos, latest.duration, rate);
  return true;
}

export function setCurrentPlayerUserId(userId?: number | string | null) {
  currentPlayerUserId = userId !== undefined ? userId : null;
}

export function getStoredPlaybackRate(userId?: number | string | null): number {
  if (typeof localStorage === 'undefined') return 1.0;
  try {
    const targetId = userId !== undefined && userId !== null ? userId : currentPlayerUserId;
    if (targetId !== undefined && targetId !== null) {
      const userSaved = localStorage.getItem(`comic_audio_user_speed_${targetId}`);
      if (userSaved) {
        const parsed = parseFloat(userSaved);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
    }
    const currentSaved = localStorage.getItem('comic_audio_current_speed');
    if (currentSaved) {
      const parsed = parseFloat(currentSaved);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    const defaultSaved = localStorage.getItem('wavelink_default_playback_rate');
    if (defaultSaved) {
      const parsed = parseFloat(defaultSaved);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    const wavelinkSaved = localStorage.getItem('wavelink_playback_rate');
    if (wavelinkSaved) {
      const parsed = parseFloat(wavelinkSaved);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    const globalSaved = localStorage.getItem('comic_audio_preferred_playback_rate');
    if (globalSaved) {
      const parsed = parseFloat(globalSaved);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
  } catch {}
  return 1.0;
}

export function persistUserPlaybackRate(rate: number, userId?: number | string | null) {
  if (typeof localStorage === 'undefined') return;
  try {
    const rateStr = String(rate);
    localStorage.setItem('comic_audio_preferred_playback_rate', rateStr);
    localStorage.setItem('comic_audio_current_speed', rateStr);
    localStorage.setItem('wavelink_default_playback_rate', rateStr);
    localStorage.setItem('wavelink_playback_rate', rateStr);
    const targetId = userId !== undefined && userId !== null ? userId : currentPlayerUserId;
    if (targetId !== undefined && targetId !== null) {
      localStorage.setItem(`comic_audio_user_speed_${targetId}`, rateStr);
    }
  } catch {}
}

const VOLUME_STORAGE_KEY = 'wavelink_app_volume';
const LAST_VOLUME_STORAGE_KEY = 'wavelink_last_nonzero_volume';

export function getStoredVolume(): number {
  if (typeof localStorage === 'undefined') return 1.0;
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const parsed = parseFloat(raw);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {}
  return 1.0;
}

function getStoredLastNonZeroVolume(): number {
  if (typeof localStorage === 'undefined') return 1.0;
  try {
    const raw = localStorage.getItem(LAST_VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const parsed = parseFloat(raw);
      if (Number.isFinite(parsed) && parsed > 0.01 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {}
  return 1.0;
}

function persistAppVolume(volume: number) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    if (volume > 0.01) {
      localStorage.setItem(LAST_VOLUME_STORAGE_KEY, String(volume));
    }
  } catch {}
}

export function enforcePlaybackRate(rate: number) {
  const state = usePlayerStore.getState();
  if (isStreamEngineActive(state)) {
    htmlAudioEngine.setRate(rate);
    return;
  }
  rateCoordinator.setDesiredRate(rate, 'enforcePlaybackRate');
}

export async function measureProgressionRate(durationMs: number = 3000): Promise<{
  calculatedRate: number;
  deltaVideoSec: number;
  deltaWallSec: number;
  desiredRate: number;
  confirmedRate: number;
}> {
  const store = usePlayerStore.getState();
  const useStream = isStreamEngineActive(store);

  if (!useStream && (!ytPlayerInstance || typeof ytPlayerInstance.getCurrentTime !== 'function')) {
    throw new Error('Player is not active or getCurrentTime is unavailable');
  }

  const readTime = () => (useStream ? htmlAudioEngine.getTime() : ytPlayerInstance.getCurrentTime());

  const startTime = performance.now();
  const startVideoTime = readTime();

  await new Promise((r) => setTimeout(r, durationMs));

  const endTime = performance.now();
  const endVideoTime = readTime();

  const deltaWallSec = (endTime - startTime) / 1000;
  const deltaVideoSec = endVideoTime - startVideoTime;
  const calculatedRate = deltaVideoSec / deltaWallSec;

  const result = {
    calculatedRate: Math.round(calculatedRate * 100) / 100,
    deltaVideoSec: Math.round(deltaVideoSec * 1000) / 1000,
    deltaWallSec: Math.round(deltaWallSec * 1000) / 1000,
    desiredRate: store.playbackRate,
    confirmedRate: store.confirmedPlaybackRate,
  };

  playerLogger.log({
    instanceId: useStream ? 'html-audio' : rateCoordinator.getInstanceId(),
    action: 'MEASURE_PROGRESSION_RATE',
    desiredRate: result.desiredRate,
    confirmedRate: result.confirmedRate,
    details: result,
  });

  return result;
}

interface PlayerState {
  currentAudio: AudioItem | null;
  currentEpisode: Episode | null;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackStatus: UnifiedPlaybackStatus;
  playbackSessionId: number;
  isSwappingToStream: boolean;
  isRetrying: boolean;
  retryAttempt: number;
  playbackError: string | null;
  bufferingStartedAt: number | null;
  isExplicitlyPaused: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  confirmedPlaybackRate: number;
  rateSyncStatus: RateSyncStatus;
  volume: number;
  isMuted: boolean;
  activeEngine: AudioEngineType;
  youtubeFallbackEnabled: boolean;
  isYtReady: boolean;
  sleepTimerMode: 'duration' | 'end_of_episode' | null;
  sleepTimerMinutes: number | null;
  sleepTimerEndTimestamp: number | null;
  isSeeking: boolean;
  isSeekLocked: boolean;

  // Actions
  setSeekLocked: (locked: boolean) => void;
  toggleSeekLock: () => boolean;
  setAudioElement: (el: HTMLAudioElement | null) => void;
  setEngineMode: (mode: AudioEngineType) => void;
  setYouTubeFallbackEnabled: (enabled: boolean) => void;
  fallbackToYouTube: (reason?: string) => void;
  play: (audio: AudioItem, episode?: Episode | null, seekSeconds?: number | null) => void;
  togglePlay: () => void;
  pause: () => void;
  resume: () => void;
  retryPlayback: () => void;
  handleBackgroundTransition: () => void;
  handleForegroundResume: () => void;
  handleKeepAliveTick: () => void;
  seekTo: (seconds: number) => void;
  skipSeconds: (delta: number) => void;
  nextEpisode: () => void;
  prevEpisode: () => void;
  setPlaybackRate: (rate: number, userId?: number | string | null) => void;
  syncUserPlaybackRate: (userId?: number | string | null) => void;
  cycleSpeed: (userId?: number | string | null) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setSleepTimer: (minutes: number | null) => void;
  setSleepTimerEndOfEpisode: () => void;
  checkSleepTimer: () => boolean;
  hydrateLastPlaybackSession: () => void;
  syncHydratedAudio: (audio: AudioItem | null | undefined) => void;
  flushProgress: () => void;
  close: () => void;
  reset: () => void;
  setYtReady: (ready: boolean) => void;
  setYtInstance: (instance: unknown | null, instanceId?: string) => void;
  handleEpisodeComplete: () => void;
}

function isStreamEngineActive(state: Pick<PlayerState, 'activeEngine'>): boolean {
  return state.activeEngine === 'stream' && htmlAudioEngine.isReady();
}

function isEpisodeVipBlocked(audio: AudioItem, episode: Episode): boolean {
  const currentUser = useAuthStore.getState().user;
  const isVipOrAdmin =
    currentUser?.role === 'VIP' || currentUser?.role === 'ADMIN' || currentUser?.membership === 'VIP';
  if (isVipOrAdmin) return false;
  const isVipAudio = Boolean(audio.isVIPOnly || audio.isVipOnly || episode.isVip);
  if (!isVipAudio) return false;
  const freeLimit = audio.freeEpisodesCount !== undefined ? audio.freeEpisodesCount : 1;
  return freeLimit === 0 || episode.episodeNumber > freeLimit || Boolean(episode.isLocked);
}

const inFlightEpisodeHydrations = new Set<string>();

function findEpisodeIndex(episodes: Episode[] | undefined, target: Episode | null | undefined): number {
  if (!Array.isArray(episodes) || episodes.length === 0 || !target) return -1;
  const byId = episodes.findIndex((e) => String(e.id) === String(target.id));
  if (byId !== -1) return byId;
  if (target.episodeNumber !== undefined && target.episodeNumber !== null) {
    return episodes.findIndex((e) => e.episodeNumber === target.episodeNumber);
  }
  return -1;
}

function findNextEpisode(audio: AudioItem | null, currentEpisode: Episode | null): Episode | null {
  if (!audio || !Array.isArray(audio.episodes) || audio.episodes.length === 0) return null;
  const idx = findEpisodeIndex(audio.episodes, currentEpisode);
  if (idx !== -1 && idx + 1 < audio.episodes.length) {
    return audio.episodes[idx + 1];
  }
  return null;
}

function isEpisodeAtEnd(currentTime: number, duration: number): boolean {
  return duration > 0 && currentTime >= Math.max(1, duration - 5);
}

function ensureAudioEpisodesHydrated(audio: AudioItem): void {
  const expectedCount = audio.totalEpisodes || 0;
  const currentCount = audio.episodes?.length || 0;
  if (expectedCount <= currentCount || currentCount > 1) return;
  const key = String(audio.id);
  if (inFlightEpisodeHydrations.has(key)) return;
  inFlightEpisodeHydrations.add(key);
  void api.audio
    .getAudioById(audio.id)
    .then((fullAudio) => {
      if (fullAudio && Array.isArray(fullAudio.episodes) && fullAudio.episodes.length > 0) {
        usePlayerStore.getState().syncHydratedAudio(fullAudio);
      }
    })
    .catch(() => {})
    .finally(() => {
      inFlightEpisodeHydrations.delete(key);
    });
}

function advanceOrReplayFromEpisodeEnd(state: PlayerState): boolean {
  const { currentAudio, currentEpisode, currentTime, duration } = state;
  if (!currentAudio || !currentEpisode || !isEpisodeAtEnd(currentTime, duration)) {
    return false;
  }

  const nextEp = findNextEpisode(currentAudio, currentEpisode);
  if (nextEp) {
    if (isEpisodeVipBlocked(currentAudio, nextEp)) {
      const currentUser = useAuthStore.getState().user;
      htmlAudioEngine.pause();
      usePlayerStore.setState({ isPlaying: false, isExplicitlyPaused: true });
      if (!currentUser || currentUser.isGuest || currentUser.role === 'GUEST') {
        toast.info('Bạn đã nghe xong các tập miễn phí. Tập tiếp theo là tập VIP, vui lòng đăng nhập để nghe tiếp!');
        navigateToAppRoute('/login');
      } else {
        toast.error('Tập tiếp theo chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để tiếp tục nghe!');
        navigateToAppRoute('/membership');
      }
      return true;
    }
    usePlayerStore.getState().play(currentAudio, nextEp, 0);
    return true;
  }

  const expectedCount = currentAudio.totalEpisodes || 0;
  const loadedCount = currentAudio.episodes?.length || 0;
  if (expectedCount > loadedCount) {
    const startSessionId = state.playbackSessionId;
    usePlayerStore.setState({
      isPlaying: true,
      isBuffering: true,
      playbackStatus: 'loading',
      isExplicitlyPaused: false,
      playbackError: null,
    });
    void api.audio
      .getAudioById(currentAudio.id)
      .then((fullAudio) => {
        const latest = usePlayerStore.getState();
        if (
          latest.playbackSessionId !== startSessionId ||
          !latest.currentAudio ||
          String(latest.currentAudio.id) !== String(currentAudio.id) ||
          latest.isExplicitlyPaused
        ) {
          return;
        }
        const mergedAudio = fullAudio?.episodes?.length
          ? { ...latest.currentAudio, ...fullAudio, episodes: fullAudio.episodes }
          : latest.currentAudio;
        if (fullAudio?.episodes?.length) {
          latest.syncHydratedAudio(fullAudio);
        }
        const resolvedNext = findNextEpisode(mergedAudio, latest.currentEpisode || currentEpisode);
        if (resolvedNext) {
          if (isEpisodeVipBlocked(mergedAudio, resolvedNext)) {
            latest.pause();
            toast.error('Tập tiếp theo chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói!');
            navigateToAppRoute('/membership');
            return;
          }
          latest.play(mergedAudio, resolvedNext, 0);
        } else {
          latest.play(mergedAudio, latest.currentEpisode || currentEpisode, 0);
        }
      })
      .catch(() => {
        const latest = usePlayerStore.getState();
        if (latest.playbackSessionId === startSessionId && !latest.isExplicitlyPaused) {
          latest.play(currentAudio, currentEpisode, 0);
        }
      });
    return true;
  }

  usePlayerStore.getState().play(currentAudio, currentEpisode, 0);
  return true;
}

const initialStoredRate = getStoredPlaybackRate();
rateCoordinator.setDesiredRate(initialStoredRate, 'store_module_init');
const initialStoredVolume = getStoredVolume();
let lastNonZeroVolume = initialStoredVolume > 0.01 ? initialStoredVolume : getStoredLastNonZeroVolume();
htmlAudioEngine.setVolume(initialStoredVolume);
youtubeAudioEngine.setVolume(initialStoredVolume);

function getInitialSleepTimer(): {
  mode: 'duration' | 'end_of_episode' | null;
  minutes: number | null;
  endTimestamp: number | null;
} {
  if (typeof localStorage === 'undefined') {
    return { mode: null, minutes: null, endTimestamp: null };
  }
  try {
    const savedMode = localStorage.getItem('wavelink_sleep_timer_mode');
    if (savedMode === 'end_of_episode') {
      localStorage.removeItem('wavelink_sleep_timer_end');
      return { mode: 'end_of_episode', minutes: null, endTimestamp: null };
    }
    const savedEnd = localStorage.getItem('wavelink_sleep_timer_end');
    if (savedEnd) {
      const endTs = parseInt(savedEnd, 10);
      const remainingMs = endTs - Date.now();
      if (!isNaN(endTs) && remainingMs > 0) {
        const remainingMinutes = Math.max(1, Math.round(remainingMs / 60000));
        return { mode: 'duration', minutes: remainingMinutes, endTimestamp: endTs };
      } else {
        localStorage.removeItem('wavelink_sleep_timer_end');
        localStorage.removeItem('wavelink_sleep_timer_mode');
      }
    }
  } catch {}
  return { mode: null, minutes: null, endTimestamp: null };
}

function getEffectiveUserVolume(
  state: Pick<PlayerState, 'volume' | 'isMuted'> = usePlayerStore.getState()
): number {
  if (state.isMuted) return 0;
  return Math.max(0, Math.min(1, Number.isFinite(state.volume) ? state.volume : 1));
}

function applyEnginePlaybackVolume(volume: number): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
  htmlAudioEngine.setVolume(clamped);
  youtubeAudioEngine.setVolume(clamped);
}

function getCurrentTargetEngineVolume(): number {
  return currentFadedVolume !== null ? currentFadedVolume : getEffectiveUserVolume();
}

function cancelScheduledYouTubeVolumeRestore(): void {
  if (sleepYtRestoreTimer) {
    clearTimeout(sleepYtRestoreTimer);
    sleepYtRestoreTimer = null;
  }
}

function restoreUserEngineVolumeAfterPause(): void {
  const targetVol = getEffectiveUserVolume();
  htmlAudioEngine.setVolume(targetVol);
  cancelScheduledYouTubeVolumeRestore();
  // Delay restoring YouTube IFrame volume briefly after pauseVideo() so async postMessage cannot pop audio
  sleepYtRestoreTimer = setTimeout(() => {
    sleepYtRestoreTimer = null;
    if (!usePlayerStore.getState().isPlaying) {
      youtubeAudioEngine.setVolume(getEffectiveUserVolume());
    }
  }, 300);
}

function computeSleepFadeGainRatio(
  remainingMs: number,
  windowMs = SLEEP_FADE_DURATION_MS
): number {
  const safeWindow = Math.max(1, windowMs);
  const linear = Math.max(0, Math.min(1, remainingMs / safeWindow));
  if (linear <= 0) return 0;
  // Perceptual ease-out curve so human ears experience a smooth 5s drop from loud to quiet
  return Math.pow(linear, 1.8);
}

function clearSleepFadeState(restoreVolume = true): void {
  if (sleepFadeTimer) {
    clearInterval(sleepFadeTimer);
    sleepFadeTimer = null;
  }
  const wasFading = sleepFadeMode !== null || currentFadedVolume !== null;
  if (sleepFadeMode === 'end_of_episode') {
    endOfEpisodeFadeWindowMs = SLEEP_FADE_DURATION_MS;
  }
  sleepFadeMode = null;
  sleepFadeStartedForEndTs = null;
  currentFadedVolume = null;
  if (restoreVolume && wasFading) {
    const state = usePlayerStore.getState();
    if (state.isPlaying && !state.isExplicitlyPaused) {
      cancelScheduledYouTubeVolumeRestore();
      applyEnginePlaybackVolume(getEffectiveUserVolume(state));
    } else {
      restoreUserEngineVolumeAfterPause();
    }
  }
}

function clearAllSleepTimers(restoreVolume = true): void {
  if (sleepTimeout) {
    clearTimeout(sleepTimeout);
    sleepTimeout = null;
  }
  if (sleepPreFadeTimeout) {
    clearTimeout(sleepPreFadeTimeout);
    sleepPreFadeTimeout = null;
  }
  cancelScheduledYouTubeVolumeRestore();
  stopBackgroundSleepTimer();
  clearSleepFadeState(restoreVolume);
}

function finishSleepTimerPause(
  toastMessage = 'Đã tự động tắt audio theo hẹn giờ ngủ.'
): void {
  clearAllSleepTimers(false);
  usePlayerStore.getState().pause();
  restoreUserEngineVolumeAfterPause();
  stopBackgroundAudio();
  stopMediaSessionKeeper();
  toast.info(toastMessage);
}

function startDurationSleepFade(endTimestamp: number, customWindowMs?: number): void {
  const store = usePlayerStore.getState();
  if (
    store.sleepTimerMode !== 'duration' ||
    store.sleepTimerEndTimestamp !== endTimestamp ||
    !store.isPlaying ||
    store.isExplicitlyPaused
  ) {
    return;
  }
  const remainingAtStart = endTimestamp - Date.now();
  if (remainingAtStart <= 0) {
    return;
  }
  if (sleepFadeMode === 'duration' && sleepFadeStartedForEndTs === endTimestamp) {
    return;
  }
  if (sleepFadeTimer) {
    clearInterval(sleepFadeTimer);
    sleepFadeTimer = null;
  }
  cancelScheduledYouTubeVolumeRestore();

  const fadeWindowMs = Math.max(
    100,
    Math.min(SLEEP_FADE_DURATION_MS, customWindowMs ?? SLEEP_FADE_DURATION_MS)
  );
  sleepFadeMode = 'duration';
  sleepFadeStartedForEndTs = endTimestamp;

  const applyDurationFadeStep = () => {
    const latest = usePlayerStore.getState();
    if (latest.sleepTimerMode !== 'duration' || latest.sleepTimerEndTimestamp !== endTimestamp) {
      clearSleepFadeState(true);
      return;
    }
    if (!latest.isPlaying || latest.isExplicitlyPaused) {
      clearSleepFadeState(true);
      return;
    }
    const remainingMs = Math.max(0, endTimestamp - Date.now());
    const ratio = computeSleepFadeGainRatio(remainingMs, fadeWindowMs);
    const targetVol = getEffectiveUserVolume(latest) * ratio;
    currentFadedVolume = targetVol;
    applyEnginePlaybackVolume(targetVol);
    if (remainingMs <= 0) {
      expireSleepTimerNow();
    }
  };

  applyDurationFadeStep();
  if (sleepFadeMode === 'duration') {
    sleepFadeTimer = setInterval(applyDurationFadeStep, SLEEP_FADE_TICK_MS);
  }
}

function startFallbackSleepFadeAndPause(fadeDurationMs = SLEEP_FADE_DURATION_MS): void {
  if (sleepFadeTimer) {
    clearInterval(sleepFadeTimer);
    sleepFadeTimer = null;
  }
  cancelScheduledYouTubeVolumeRestore();
  sleepFadeMode = 'fallback';
  const fadeEndAt = Date.now() + Math.max(100, fadeDurationMs);

  const applyFallbackStep = () => {
    const latest = usePlayerStore.getState();
    if (!latest.isPlaying || latest.isExplicitlyPaused || latest.sleepTimerMode !== null) {
      if (sleepFadeMode === 'fallback') {
        clearSleepFadeState(true);
      }
      return;
    }
    const remainingMs = Math.max(0, fadeEndAt - Date.now());
    const ratio = computeSleepFadeGainRatio(remainingMs, fadeDurationMs);
    const targetVol = getEffectiveUserVolume(latest) * ratio;
    currentFadedVolume = targetVol;
    applyEnginePlaybackVolume(targetVol);
    if (remainingMs <= 0) {
      finishSleepTimerPause();
    }
  };

  applyFallbackStep();
  if (sleepFadeMode === 'fallback') {
    sleepFadeTimer = setInterval(applyFallbackStep, SLEEP_FADE_TICK_MS);
  }
}

function expireSleepTimerNow() {
  const store = usePlayerStore.getState();
  const targetEndTs = store.sleepTimerEndTimestamp;
  const alreadyFaded =
    targetEndTs !== null &&
    targetEndTs !== undefined &&
    sleepFadeStartedForEndTs === targetEndTs;

  if (sleepTimeout) {
    clearTimeout(sleepTimeout);
    sleepTimeout = null;
  }
  if (sleepPreFadeTimeout) {
    clearTimeout(sleepPreFadeTimeout);
    sleepPreFadeTimeout = null;
  }
  stopBackgroundSleepTimer();
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('wavelink_sleep_timer_end');
    localStorage.removeItem('wavelink_sleep_timer_mode');
  }
  usePlayerStore.setState({
    sleepTimerMode: null,
    sleepTimerMinutes: null,
    sleepTimerEndTimestamp: null,
  });

  if (
    !alreadyFaded &&
    store.isPlaying &&
    !store.isExplicitlyPaused &&
    getEffectiveUserVolume(store) > 0.01
  ) {
    startFallbackSleepFadeAndPause(SLEEP_FADE_DURATION_MS);
    return;
  }

  finishSleepTimerPause();
}

function scheduleDurationSleepTimer(endTimestamp: number): void {
  clearAllSleepTimers(true);
  const delayMs = Math.max(0, endTimestamp - Date.now());
  sleepTimeout = setTimeout(expireSleepTimerNow, delayMs);
  startBackgroundSleepTimer(
    endTimestamp,
    expireSleepTimerNow,
    () => startDurationSleepFade(endTimestamp),
    SLEEP_FADE_DURATION_MS
  );
  if (delayMs > SLEEP_FADE_DURATION_MS) {
    sleepPreFadeTimeout = setTimeout(
      () => startDurationSleepFade(endTimestamp),
      delayMs - SLEEP_FADE_DURATION_MS
    );
  } else if (delayMs > 0) {
    startDurationSleepFade(endTimestamp, delayMs);
  }
}

function syncEndOfEpisodeSleepFade(absTimeOverride?: number, mediaDurOverride?: number): void {
  const store = usePlayerStore.getState();
  if (
    store.sleepTimerMode !== 'end_of_episode' ||
    !store.isPlaying ||
    store.isExplicitlyPaused ||
    !store.currentAudio ||
    !store.currentEpisode ||
    store.isSeeking
  ) {
    if (sleepFadeMode === 'end_of_episode') {
      clearSleepFadeState(true);
    }
    return;
  }

  const ep = store.currentEpisode;
  const startSec = ep.startSeconds || 0;
  let endSec = ep.endSeconds || startSec + store.duration;
  let absTime: number | null =
    typeof absTimeOverride === 'number' && Number.isFinite(absTimeOverride)
      ? absTimeOverride
      : null;

  if (isStreamEngineActive(store)) {
    if (
      htmlAudioEngine.getLoadedVideoId() !== store.currentAudio.youtubeVideoId ||
      htmlAudioEngine.isLoading()
    ) {
      return;
    }
    if (absTime === null) {
      absTime = htmlAudioEngine.getTime();
    }
    const resolvedDur =
      mediaDurOverride && mediaDurOverride > 0
        ? mediaDurOverride
        : htmlAudioEngine.getDuration();
    if (resolvedDur > startSec + 5 && endSec > resolvedDur) {
      endSec = Math.round(resolvedDur);
    }
  } else if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
    try {
      const loadedVid =
        typeof ytPlayerInstance.getVideoData === 'function'
          ? ytPlayerInstance.getVideoData()?.video_id
          : null;
      if (loadedVid && loadedVid !== store.currentAudio.youtubeVideoId) {
        return;
      }
      if (absTime === null) {
        absTime = Number(ytPlayerInstance.getCurrentTime());
      }
    } catch {
      return;
    }
  } else if (absTime === null) {
    absTime = startSec + Math.max(0, store.currentTime || 0);
  }

  if (absTime === null || !Number.isFinite(absTime) || !(endSec > startSec)) {
    return;
  }

  const triggerAbsTime = Math.max(startSec, endSec - 0.5);
  const rate = Math.max(0.25, store.playbackRate || 1);
  const wallRemainingMs = ((triggerAbsTime - absTime) / rate) * 1000;

  if (wallRemainingMs > SLEEP_FADE_DURATION_MS) {
    if (sleepFadeMode === 'end_of_episode') {
      clearSleepFadeState(true);
    }
    return;
  }

  if (sleepFadeMode === 'end_of_episode') {
    return;
  }

  if (sleepFadeTimer) {
    clearInterval(sleepFadeTimer);
    sleepFadeTimer = null;
  }
  cancelScheduledYouTubeVolumeRestore();

  const fadeWindowMs = Math.max(
    100,
    Math.min(SLEEP_FADE_DURATION_MS, endOfEpisodeFadeWindowMs)
  );
  sleepFadeMode = 'end_of_episode';

  const applyEndOfEpisodeFadeStep = () => {
    const latest = usePlayerStore.getState();
    if (
      latest.sleepTimerMode !== 'end_of_episode' ||
      !latest.isPlaying ||
      latest.isExplicitlyPaused ||
      !latest.currentAudio ||
      !latest.currentEpisode ||
      latest.isSeeking
    ) {
      if (sleepFadeMode === 'end_of_episode') {
        clearSleepFadeState(true);
      }
      return;
    }

    const curEp = latest.currentEpisode;
    const curStart = curEp.startSeconds || 0;
    let curEnd = curEp.endSeconds || curStart + latest.duration;
    let curAbs = curStart + Math.max(0, latest.currentTime || 0);

    if (isStreamEngineActive(latest)) {
      if (
        htmlAudioEngine.getLoadedVideoId() !== latest.currentAudio.youtubeVideoId ||
        htmlAudioEngine.isLoading()
      ) {
        return;
      }
      curAbs = htmlAudioEngine.getTime();
      const dur = htmlAudioEngine.getDuration();
      if (dur > curStart + 5 && curEnd > dur) {
        curEnd = Math.round(dur);
      }
    } else if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
      try {
        curAbs = Number(ytPlayerInstance.getCurrentTime()) || curAbs;
      } catch {}
    }

    const curRate = Math.max(0.25, latest.playbackRate || 1);
    const curTriggerAbs = Math.max(curStart, curEnd - 0.5);
    const remMs = Math.max(0, ((curTriggerAbs - curAbs) / curRate) * 1000);

    if (remMs > SLEEP_FADE_DURATION_MS) {
      clearSleepFadeState(true);
      return;
    }

    const ratio = computeSleepFadeGainRatio(remMs, fadeWindowMs);
    const targetVol = getEffectiveUserVolume(latest) * ratio;
    currentFadedVolume = targetVol;
    applyEnginePlaybackVolume(targetVol);
  };

  applyEndOfEpisodeFadeStep();
  if (sleepFadeMode === 'end_of_episode') {
    sleepFadeTimer = setInterval(applyEndOfEpisodeFadeStep, SLEEP_FADE_TICK_MS);
  }
}

function syncSleepTimerFadeAtNow(): void {
  const store = usePlayerStore.getState();
  if (
    store.sleepTimerMode === 'duration' &&
    store.sleepTimerEndTimestamp &&
    store.isPlaying &&
    !store.isExplicitlyPaused
  ) {
    const remainingMs = store.sleepTimerEndTimestamp - Date.now();
    if (remainingMs <= 0) {
      expireSleepTimerNow();
    } else if (remainingMs <= SLEEP_FADE_DURATION_MS) {
      startDurationSleepFade(store.sleepTimerEndTimestamp, remainingMs);
    }
    return;
  }
  if (store.sleepTimerMode === 'end_of_episode') {
    syncEndOfEpisodeSleepFade();
  }
}

const initialSleepTimer = getInitialSleepTimer();
if (initialSleepTimer.endTimestamp) {
  scheduleDurationSleepTimer(initialSleepTimer.endTimestamp);
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  currentAudio: null,
  currentEpisode: null,
  isPlaying: false,
  isBuffering: false,
  playbackStatus: 'idle',
  playbackSessionId: 0,
  isSwappingToStream: false,
  isRetrying: false,
  retryAttempt: 0,
  playbackError: null,
  bufferingStartedAt: null,
  isExplicitlyPaused: true,
  currentTime: 0,
  duration: 14400,
  playbackRate: initialStoredRate,
  confirmedPlaybackRate: initialStoredRate,
  rateSyncStatus: 'synced',
  volume: initialStoredVolume,
  isMuted: initialStoredVolume <= 0.001,
  activeEngine: getAudioEngineMode(),
  youtubeFallbackEnabled: getYouTubeFallbackEnabled(),
  isYtReady: false,
  sleepTimerMode: initialSleepTimer.mode,
  sleepTimerMinutes: initialSleepTimer.minutes,
  sleepTimerEndTimestamp: initialSleepTimer.endTimestamp,
  isSeeking: false,
  isSeekLocked:
    typeof localStorage !== 'undefined' && localStorage.getItem('wavelink_seek_locked') === 'true',

  setSeekLocked: (isSeekLocked: boolean) => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('wavelink_seek_locked', String(isSeekLocked));
      } catch {}
    }
    set({ isSeekLocked });
  },
  toggleSeekLock: () => {
    const nextVal = !get().isSeekLocked;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('wavelink_seek_locked', String(nextVal));
      } catch {}
    }
    set({ isSeekLocked: nextVal });
    return nextVal;
  },
  setYtReady: (isYtReady: boolean) => set({ isYtReady }),

  hydrateLastPlaybackSession: () => {
    if (get().currentAudio) return;
    const session = readLastPlaybackSession();
    if (!session) return;
    const latestSnap = readLocalProgressSnapshot(session.audio.id);
    let targetEpisode = session.episode;
    let targetPos = session.positionSeconds;
    let targetDur = session.duration || targetEpisode.duration || 14400;

    if (latestSnap && latestSnap.updatedAt >= session.updatedAt && latestSnap.positionSeconds > 0) {
      const matchedEp =
        session.audio.episodes?.find((ep) => String(ep.id) === String(latestSnap.episodeId)) ||
        session.episode;
      if (matchedEp) {
        targetEpisode = matchedEp;
        targetDur =
          matchedEp.duration || (matchedEp.endSeconds - matchedEp.startSeconds) || latestSnap.duration || 14400;
        targetPos = Math.max(0, Math.min(latestSnap.positionSeconds, targetDur));
      }
    }

    const restoredRate = session.playbackRate || get().playbackRate || getStoredPlaybackRate() || 1.0;
    rateCoordinator.setDesiredRate(restoredRate, 'hydrate_session');

    const canUseStream =
      getAudioEngineMode() === 'stream' &&
      session.audio.streamStatus !== 'FAILED' &&
      !isVideoStreamFailed(session.audio.youtubeVideoId);
    // Restore listening context in paused state; never auto-play unexpectedly on reopen
    const shouldAutoResume = false;

    if (canUseStream) {
      const absStart = (targetEpisode.startSeconds || 0) + targetPos;
      set({
        currentAudio: {
          ...session.audio,
          lastPositionSeconds: targetPos,
          currentEpisodeId: targetEpisode.id,
          currentEpisodeNumber: targetEpisode.episodeNumber,
          currentEpisodeTitle: targetEpisode.title,
        },
        currentEpisode: {
          ...targetEpisode,
          positionSeconds: targetPos,
        },
        currentTime: targetPos,
        duration: targetDur,
        playbackRate: restoredRate,
        confirmedPlaybackRate: restoredRate,
        rateSyncStatus: 'synced',
        activeEngine: 'stream',
        playbackStatus: 'paused',
        isPlaying: false,
        isBuffering: false,
        isSwappingToStream: false,
        isExplicitlyPaused: true,
        playbackError: null,
      });

      if (typeof window !== 'undefined') {
        window.__WAVELINK_ENGINE__ = 'stream';
      }

      if (htmlAudioEngine.isReady()) {
        pendingHydratedStreamPreload = null;
        void htmlAudioEngine.load({
          audioId: session.audio.id,
          videoId: session.audio.youtubeVideoId,
          episodeId: targetEpisode.id,
          episodeNumber: targetEpisode.episodeNumber,
          startSeconds: absStart,
          autoplay: false,
          playbackRate: restoredRate,
          preloadAuto: false,
          suppressAutoplayBlockedToast: true,
        });
      } else {
        pendingHydratedStreamPreload = {
          videoId: session.audio.youtubeVideoId,
          autoplay: false,
        };
      }
      updateMediaSession(false, session.audio, targetEpisode, targetPos, targetDur, restoredRate);
      return;
    }

    pendingHydratedStreamPreload = null;
    set({
      currentAudio: {
        ...session.audio,
        lastPositionSeconds: targetPos,
        currentEpisodeId: targetEpisode.id,
        currentEpisodeNumber: targetEpisode.episodeNumber,
        currentEpisodeTitle: targetEpisode.title,
      },
      playbackStatus: 'paused',
      currentEpisode: {
        ...targetEpisode,
        positionSeconds: targetPos,
      },
      currentTime: targetPos,
      duration: targetDur,
      playbackRate: restoredRate,
      isPlaying: false,
      isBuffering: false,
      isExplicitlyPaused: true,
    });
  },

  syncHydratedAudio: (audio: AudioItem | null | undefined) => {
    if (!audio) return;
    const state = get();
    if (!state.currentAudio || String(state.currentAudio.id) !== String(audio.id)) {
      return;
    }

    const incomingEpisodes = Array.isArray(audio.episodes) ? audio.episodes : [];
    const currentEpisodes = Array.isArray(state.currentAudio.episodes) ? state.currentAudio.episodes : [];
    const shouldMergeEpisodes = incomingEpisodes.length > currentEpisodes.length;

    if (shouldMergeEpisodes) {
      const matchedEp =
        incomingEpisodes.find(
          (e) =>
            (state.currentEpisode && String(e.id) === String(state.currentEpisode.id)) ||
            (state.currentEpisode && e.episodeNumber === state.currentEpisode.episodeNumber)
        ) || state.currentEpisode;
      const mergedDur =
        matchedEp?.duration ||
        (matchedEp ? matchedEp.endSeconds - matchedEp.startSeconds : 0) ||
        state.duration;
      set({
        currentAudio: {
          ...state.currentAudio,
          ...audio,
          episodes: incomingEpisodes,
          totalEpisodes: Math.max(audio.totalEpisodes || 0, incomingEpisodes.length),
          currentEpisodeId: state.currentEpisode?.id || audio.currentEpisodeId,
          currentEpisodeNumber: state.currentEpisode?.episodeNumber || audio.currentEpisodeNumber,
          currentEpisodeTitle: state.currentEpisode?.title || audio.currentEpisodeTitle,
          lastPositionSeconds: state.currentTime,
        },
        ...(matchedEp
          ? {
              currentEpisode: {
                ...matchedEp,
                positionSeconds: state.currentTime,
              },
              duration: mergedDur,
            }
          : {}),
      });
    }

    const refreshedState = get();
    if (refreshedState.isPlaying || !refreshedState.isExplicitlyPaused) {
      return;
    }
    if (
      isStreamEngineActive(refreshedState) &&
      htmlAudioEngine.getLoadedVideoId() === audio.youtubeVideoId
    ) {
      return;
    }

    const incomingEp =
      audio.episodes?.find(
        (e) =>
          (audio.currentEpisodeId && String(e.id) === String(audio.currentEpisodeId)) ||
          (audio.currentEpisodeNumber && e.episodeNumber === audio.currentEpisodeNumber)
      ) ||
      audio.episodes?.[0] ||
      refreshedState.currentEpisode;
    const incomingPos = audio.lastPositionSeconds || 0;
    if (!incomingEp || incomingPos <= 0) return;

    const currentEpNum = refreshedState.currentEpisode?.episodeNumber || 1;
    const incomingEpNum = incomingEp.episodeNumber || audio.currentEpisodeNumber || 1;
    if (
      incomingEpNum > currentEpNum ||
      (incomingEpNum === currentEpNum && incomingPos > (refreshedState.currentTime || 0) + 3)
    ) {
      const nextDur =
        incomingEp.duration ||
        (incomingEp.endSeconds - incomingEp.startSeconds) ||
        refreshedState.duration ||
        14400;
      const clampedPos = Math.max(0, Math.min(incomingPos, nextDur));
      set({
        currentAudio: {
          ...audio,
          lastPositionSeconds: clampedPos,
          currentEpisodeId: incomingEp.id,
          currentEpisodeNumber: incomingEpNum,
          currentEpisodeTitle: incomingEp.title,
        },
        currentEpisode: {
          ...incomingEp,
          positionSeconds: clampedPos,
        },
        currentTime: clampedPos,
        duration: nextDur,
      });
    }
  },

  flushProgress: () => {
    flushProgressWithKeepalive();
  },

  setAudioElement: (el: HTMLAudioElement | null) => {
    htmlAudioEngine.attachElement(el);
    if (el) {
      const state = get();
      htmlAudioEngine.setVolume(getCurrentTargetEngineVolume());
      const pending =
        pendingHydratedStreamPreload &&
        state.currentAudio &&
        pendingHydratedStreamPreload.videoId === state.currentAudio.youtubeVideoId
          ? pendingHydratedStreamPreload
          : null;
      const shouldResumePlay = Boolean(state.isPlaying && !state.isExplicitlyPaused);
      if (
        state.activeEngine === 'stream' &&
        state.currentAudio &&
        (pending || shouldResumePlay)
      ) {
        const videoId = state.currentAudio.youtubeVideoId;
        if (pending) {
          pendingHydratedStreamPreload = null;
        }
        if (
          htmlAudioEngine.getLoadedVideoId() !== videoId &&
          !htmlAudioEngine.isLoadingVideo(videoId)
        ) {
          const startSec = (state.currentEpisode?.startSeconds || 0) + (state.currentTime || 0);
          const autoplay = pending ? pending.autoplay : shouldResumePlay;
          void htmlAudioEngine.load({
            audioId: state.currentAudio.id,
            videoId,
            episodeId: state.currentEpisode?.id,
            episodeNumber: state.currentEpisode?.episodeNumber,
            startSeconds: startSec,
            autoplay,
            playbackRate: state.playbackRate || 1.0,
            preloadAuto: autoplay,
            suppressAutoplayBlockedToast: Boolean(pending),
          });
          if (autoplay) {
            startPolling();
            startHeartbeat();
            startBackgroundAudio({ engine: 'stream' });
            startMediaSessionKeeper(onWorkerMediaTick);
          }
        }
      }
    }
  },

  setEngineMode: (mode: AudioEngineType) => {
    if (mode === get().activeEngine) return;
    if (mode === 'youtube') {
      htmlAudioEngine.stop();
    } else {
      youtubeAudioEngine.stop();
    }
    set({ activeEngine: mode });
    if (typeof window !== 'undefined') {
      window.__WAVELINK_ENGINE__ = mode;
    }
  },

  setYouTubeFallbackEnabled: (enabled: boolean) => {
    setStoredYouTubeFallbackEnabled(enabled);
    set({ youtubeFallbackEnabled: enabled });

    if (!enabled) {
      clearHybridTimers();
      const st = get();
      if (st.activeEngine === 'youtube' && st.currentAudio && htmlAudioEngine.isReady()) {
        const livePos = getLivePlaybackPositionSeconds();
        youtubeAudioEngine.stop();
        clearVideoStreamFailed(st.currentAudio.youtubeVideoId);
        if (st.isPlaying && !st.isExplicitlyPaused) {
          get().play(st.currentAudio, st.currentEpisode, livePos);
        } else {
          set({
            activeEngine: 'stream',
            isSwappingToStream: false,
            currentTime: livePos,
          });
          if (typeof window !== 'undefined') {
            window.__WAVELINK_ENGINE__ = 'stream';
          }
        }
      }
    }
  },

  fallbackToYouTube: (reason?: string) => {
    const state = get();
    clearHybridTimers();
    htmlAudioEngine.stop();
    stopBackgroundAudio();
    stopMediaSessionKeeper();

    const allowYtFallback = state.youtubeFallbackEnabled || getAudioEngineMode() === 'youtube';
    const isBackground = typeof document !== 'undefined' && document.hidden;

    if (!allowYtFallback || (isBackground && (shouldPreferDirectStream() || getAudioEngineMode() === 'stream'))) {
      const streamErrorMsg = !allowYtFallback
        ? reason && !reason.includes('trình phát dự phòng')
          ? reason
          : 'Không thể tải luồng Audio từ YouTube. Chạm Thử lại hoặc bật Dự phòng YouTube IFrame trong Cài đặt.'
        : reason || 'Kết nối phát nền bị gián đoạn. Chạm Thử lại để tiếp tục đúng vị trí.';
      set({
        activeEngine: 'stream',
        playbackStatus: 'error',
        isPlaying: false,
        isBuffering: false,
        isSwappingToStream: false,
        isRetrying: false,
        retryAttempt: 0,
        bufferingStartedAt: null,
        playbackError: streamErrorMsg,
      });
      if (typeof window !== 'undefined') {
        window.__WAVELINK_ENGINE__ = 'stream';
      }
      updateMediaSession(
        false,
        state.currentAudio,
        state.currentEpisode,
        state.currentTime,
        state.duration,
        state.playbackRate
      );
      return;
    }

    const canPlayYouTube = Boolean(state.currentAudio && ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function');
    set({
      activeEngine: 'youtube',
      playbackStatus: canPlayYouTube && state.isPlaying && !state.isExplicitlyPaused ? 'loading' : 'error',
      ...(canPlayYouTube ? {} : { isPlaying: false, playbackError: reason || 'Không thể phát nguồn âm thanh.' }),
      isBuffering: false,
      isSwappingToStream: false,
      isRetrying: false,
      retryAttempt: 0,
      bufferingStartedAt: null,
    });
    if (typeof window !== 'undefined') {
      window.__WAVELINK_ENGINE__ = 'youtube';
    }
    if (reason) {
      toast.info(reason);
    }

    if (canPlayYouTube && state.currentAudio && state.isPlaying && !state.isExplicitlyPaused && ytPlayerInstance) {
      const startSec = (state.currentEpisode?.startSeconds || 0) + (state.currentTime || 0);
      void youtubeAudioEngine.load({
        audioId: state.currentAudio.id,
        videoId: state.currentAudio.youtubeVideoId,
        episodeId: state.currentEpisode?.id,
        episodeNumber: state.currentEpisode?.episodeNumber,
        startSeconds: startSec,
        autoplay: true,
        playbackRate: state.playbackRate || 1.0,
      });
      startPolling();
      startBackgroundAudio({ engine: get().activeEngine === 'stream' ? 'stream' : 'youtube' });
      startMediaSessionKeeper(onWorkerMediaTick);
    }
  },

  setYtInstance: (instance: unknown | null, instanceId: string = 'yt-player-host') => {
    if (!instance) {
      ytPlayerInstance = null;
      youtubeAudioEngine.attachPlayer(null, instanceId);
      set({ isYtReady: false });
      return;
    }

    ytPlayerInstance = instance;
    youtubeAudioEngine.attachPlayer(instance, instanceId);

    // Compatibility: if no HTML5 <audio> element is mounted (e.g., legacy unit tests or youtube mode),
    // switch activeEngine to 'youtube' so setYtInstance tests execute the YouTube coordinator path.
    const updates: Partial<PlayerState> = { isYtReady: true };
    if (!htmlAudioEngine.isReady() && (get().youtubeFallbackEnabled || getAudioEngineMode() === 'youtube')) {
      updates.activeEngine = 'youtube';
    }
    set(updates);

    const currentRate = get().playbackRate || getStoredPlaybackRate() || 1.0;
    rateCoordinator.setDesiredRate(currentRate, 'setYtInstance');
    if (currentRate !== 1.0) {
      rateCoordinator.enforceRateWithRetries(currentRate, 'yt_instance_ready');
    }
    youtubeAudioEngine.setVolume(getCurrentTargetEngineVolume());

    const state = get();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const player = instance as any;
    if (
      state.activeEngine === 'youtube' &&
      state.currentAudio &&
      state.isPlaying &&
      player &&
      typeof player.loadVideoById === 'function'
    ) {
      const ep = state.currentEpisode;
      const startSec = (ep?.startSeconds || 0) + (state.currentTime || 0);
      try {
        player.loadVideoById({
          videoId: state.currentAudio.youtubeVideoId,
          startSeconds: startSec,
        });
        player.playVideo();
      } catch (err) {
        console.warn('Error loading pending video on yt ready:', err);
      }
    }
  },

  play: (audio: AudioItem, episode = null, seekSeconds = null) => {
    if (!audio) return;

    cancelScheduledYouTubeVolumeRestore();
    if (sleepFadeMode === 'end_of_episode' || sleepFadeMode === 'fallback') {
      clearSleepFadeState(true);
    } else {
      applyEnginePlaybackVolume(getCurrentTargetEngineVolume());
    }

    // 1. Lưu lại tiến trình của tập trước nếu đang đổi sang tập khác hoặc truyện khác
    const prevAudio = get().currentAudio;
    const prevEp = get().currentEpisode;
    const prevTime = get().currentTime;
    const prevDur = get().duration;
    if (prevAudio && prevEp && (prevAudio.id !== audio.id || (episode && prevEp.id !== episode.id))) {
      saveProgressFor(prevAudio, prevEp, prevTime, prevDur);
    }

    // 2. Xác định tập mục tiêu cần phát
    let targetEpisode = episode;
    if (!targetEpisode && audio.episodes && audio.episodes.length > 0) {
      if (audio.currentEpisodeId) {
        targetEpisode = audio.episodes.find((e) => e.id === audio.currentEpisodeId) || null;
      }
      if (!targetEpisode && audio.currentEpisodeNumber) {
        targetEpisode = audio.episodes.find((e) => e.episodeNumber === audio.currentEpisodeNumber) || null;
      }
      if (!targetEpisode) {
        targetEpisode =
          audio.episodes.find((e) => !e.completed && (e.progressPercent || 0) < 95) || audio.episodes[0];
      }
    }

    if (!targetEpisode) {
      targetEpisode = {
        id: audio.currentEpisodeId || 1,
        episodeNumber: audio.currentEpisodeNumber || 1,
        title: audio.currentEpisodeTitle || 'Tập 1',
        startSeconds: 0,
        endSeconds: audio.totalDurationSeconds || 14400,
        duration: audio.totalDurationSeconds || 14400,
      };
    }

    // Kiểm tra quyền hạn VIP
    const currentUser = useAuthStore.getState().user;
    if (isEpisodeVipBlocked(audio, targetEpisode)) {
      if (isStreamEngineActive(get())) {
        htmlAudioEngine.pause();
      } else if (ytPlayerInstance && typeof ytPlayerInstance.pauseVideo === 'function') {
        try {
          ytPlayerInstance.pauseVideo();
        } catch {}
      }
      stopPolling();
      stopHeartbeat();
      set({ isPlaying: false });
      if (!currentUser || currentUser.isGuest || currentUser.role === 'GUEST') {
        toast.info('Tập VIP yêu cầu đăng nhập tài khoản. Vui lòng đăng nhập để nghe!');
        navigateToAppRoute('/login');
      } else {
        toast.error('Tập này chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói để tiếp tục nghe!');
        navigateToAppRoute('/membership');
      }
      return;
    }

    const duration =
      targetEpisode.duration || (targetEpisode.endSeconds - targetEpisode.startSeconds) || 14400;

    // 3. Xác định vị trí phát (seekSeconds)
    let posInEp = 0;
    if (seekSeconds !== null && seekSeconds !== undefined) {
      posInEp = seekSeconds;
    } else {
      if (
        prevAudio &&
        prevEp &&
        String(prevAudio.id) === String(audio.id) &&
        String(prevEp.id) === String(targetEpisode.id) &&
        prevTime > 0
      ) {
        posInEp = prevTime;
      }
      if (
        posInEp <= 0 &&
        audio.lastPositionSeconds &&
        (audio.currentEpisodeNumber === targetEpisode.episodeNumber ||
          audio.currentEpisodeId === targetEpisode.id ||
          !audio.currentEpisodeNumber)
      ) {
        posInEp = audio.lastPositionSeconds;
      } else if (posInEp <= 0 && targetEpisode.positionSeconds) {
        posInEp = targetEpisode.positionSeconds;
      }

      const localEpSnap = readLocalEpisodeProgressSnapshot(audio.id, targetEpisode.id);
      if (localEpSnap && localEpSnap.positionSeconds > 0) {
        if (posInEp <= 0 || localEpSnap.positionSeconds > posInEp + 3) {
          posInEp = localEpSnap.positionSeconds;
        }
      } else {
        const localSnap = readLocalProgressSnapshot(audio.id);
        if (localSnap && localSnap.positionSeconds > 0) {
          const matchesEpisode =
            String(localSnap.episodeId) === String(targetEpisode.id) ||
            (localSnap.episodeNumber !== undefined &&
              localSnap.episodeNumber === targetEpisode.episodeNumber);
          if (matchesEpisode && (posInEp <= 0 || localSnap.positionSeconds > posInEp + 3)) {
            posInEp = localSnap.positionSeconds;
          }
        }
      }
    }
    lastResumeOrSeekAt = Date.now();
    const epWasCompleted =
      Boolean(targetEpisode.completed) || (targetEpisode.progressPercent || 0) >= 98;
    const isAtEpisodeEnd = posInEp >= Math.max(1, duration - 5);
    const shouldResetCompletedEpisode =
      seekSeconds === 0 || (epWasCompleted && isAtEpisodeEnd);
    if (shouldResetCompletedEpisode) {
      posInEp = 0;
    }
    const currentTime = Math.max(0, Math.min(posInEp, duration));
    const absoluteStart = (targetEpisode.startSeconds || 0) + currentTime;

    const activeRate = get().playbackRate || getStoredPlaybackRate() || 1.0;

    // Nếu người dùng bấm lại đúng audio/tập đang bị kẹt tải -> ép tải lại ngay
    const isSameSelectionStuck =
      prevAudio &&
      prevEp &&
      String(prevAudio.id) === String(audio.id) &&
      String(prevEp.id) === String(targetEpisode.id) &&
      (seekSeconds === null || seekSeconds === undefined || Math.abs(seekSeconds - prevTime) <= 2) &&
      get().isPlaying &&
      !get().isExplicitlyPaused &&
      (get().isBuffering ||
        Boolean(get().playbackError) ||
        (isStreamEngineActive(get()) && htmlAudioEngine.isPaused()));

    if (isSameSelectionStuck) {
      get().retryPlayback();
      return;
    }

    clearHybridTimers();

    const configuredMode = getAudioEngineMode();
    const allowYtFallback = get().youtubeFallbackEnabled || configuredMode === 'youtube';
    if (!allowYtFallback) {
      clearVideoStreamFailed(audio.youtubeVideoId);
    }

    const canUseStream =
      configuredMode === 'stream' &&
      htmlAudioEngine.isReady() &&
      (!allowYtFallback ||
        (audio.streamStatus !== 'FAILED' && !isVideoStreamFailed(audio.youtubeVideoId)));

    const isForeground = typeof document === 'undefined' || !document.hidden;
    const hasYouTubeReady = Boolean(
      ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function'
    );
    const sameStreamAlreadyLoaded =
      canUseStream && htmlAudioEngine.getLoadedVideoId() === audio.youtubeVideoId;

    // Hybrid swap: phát tức thì bằng YouTube IFrame khi đổi sang video mới ở foreground trên desktop (khi bật dự phòng YT).
    // Trên mobile / Android Chrome PWA hoặc khi đã có Direct Stream cache hoặc khi tắt dự phòng YT: ưu tiên phát thẳng <audio>.
    const hasCachedOrActiveStream =
      sameStreamAlreadyLoaded ||
      htmlAudioEngine.isLoadingVideo(audio.youtubeVideoId) ||
      Boolean(readCachedStreamUrl(audio.youtubeVideoId));
    const preferDirectStream =
      !allowYtFallback || shouldPreferDirectStream() || hasCachedOrActiveStream;
    const useHybridInstantPlay =
      allowYtFallback &&
      canUseStream &&
      !sameStreamAlreadyLoaded &&
      hasYouTubeReady &&
      isForeground &&
      !preferDirectStream;

    const targetEngine: AudioEngineType = useHybridInstantPlay
      ? 'youtube'
      : canUseStream
        ? 'stream'
        : 'youtube';

    if (targetEngine === 'stream') {
      youtubeAudioEngine.stop();
    } else if (!useHybridInstantPlay) {
      htmlAudioEngine.stop();
    } else if (prevAudio?.youtubeVideoId !== audio.youtubeVideoId) {
      htmlAudioEngine.stop();
    }

    if (seekDebounceTimer) {
      clearTimeout(seekDebounceTimer);
      seekDebounceTimer = null;
    }

    const nextSessionId = get().playbackSessionId + 1;

    set({
      currentAudio: audio,
      currentEpisode: targetEpisode,
      currentTime,
      duration,
      isPlaying: true,
      isBuffering: true,
      playbackStatus: 'loading',
      playbackSessionId: nextSessionId,
      isSwappingToStream: useHybridInstantPlay,
      isRetrying: false,
      retryAttempt: 0,
      playbackError: null,
      bufferingStartedAt: Date.now(),
      isSeeking: false,
      isExplicitlyPaused: false,
      playbackRate: activeRate,
      activeEngine: targetEngine,
      ...(targetEngine === 'stream'
        ? { confirmedPlaybackRate: activeRate, rateSyncStatus: 'synced' as RateSyncStatus }
        : {}),
    });

    if (typeof window !== 'undefined') {
      window.__WAVELINK_ENGINE__ = targetEngine;
    }

    if (targetEngine === 'stream' && htmlAudioEngine.isReady()) {
      if (!sameStreamAlreadyLoaded) {
        htmlAudioEngine.primeUserGesture();
      }
      void htmlAudioEngine.load({
        audioId: audio.id,
        videoId: audio.youtubeVideoId,
        episodeId: targetEpisode.id,
        episodeNumber: targetEpisode.episodeNumber,
        startSeconds: absoluteStart,
        autoplay: true,
        playbackRate: activeRate,
      });

      // Trên Desktop khi bật dự phòng YT: nếu stream tải quá 8s ở foreground, tạm phát YT chất lượng thấp
      // và vẫn tiếp tục preload <audio> ở nền để tự swap lại. Trên Mobile/PWA tắt hẳn timer này để tiết kiệm 4G.
      if (
        allowYtFallback &&
        !shouldPreferDirectStream() &&
        !sameStreamAlreadyLoaded &&
        !hasCachedOrActiveStream &&
        isForeground
      ) {
        slowStreamFallbackTimer = setTimeout(() => {
          slowStreamFallbackTimer = null;
          const st = get();
          if (
            !st.youtubeFallbackEnabled ||
            st.playbackSessionId !== nextSessionId ||
            st.currentAudio?.youtubeVideoId !== audio.youtubeVideoId ||
            st.activeEngine !== 'stream' ||
            !st.isPlaying ||
            st.isExplicitlyPaused ||
            !htmlAudioEngine.isLoading()
          ) {
            return;
          }
          const fg = typeof document === 'undefined' || !document.hidden;
          if (fg && ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function') {
            htmlAudioEngine.convertToSilentPreload();
            const livePos = (st.currentEpisode?.startSeconds || 0) + (st.currentTime || 0);
            rateCoordinator.onVideoLoaded(audio.youtubeVideoId);
            set({
              activeEngine: 'youtube',
              isSwappingToStream: true,
              isBuffering: true,
              playbackStatus: 'buffering',
              bufferingStartedAt: st.bufferingStartedAt ?? Date.now(),
            });
            if (typeof window !== 'undefined') {
              window.__WAVELINK_ENGINE__ = 'youtube';
            }
            try {
              ytPlayerInstance.setPlaybackQuality?.('small');
              ytPlayerInstance.loadVideoById({
                videoId: audio.youtubeVideoId,
                startSeconds: livePos,
              });
              ytPlayerInstance.playVideo();
            } catch {}
            startBackgroundAudio({ engine: 'youtube' });
          }
        }, 8000);
      }

      startPolling(); // Used for sleep timer check in stream mode
      startHeartbeat();
      startBackgroundAudio({ engine: 'stream' });
      startMediaSessionKeeper(onWorkerMediaTick);
    } else {
      if (useHybridInstantPlay) {
        htmlAudioEngine.primeUserGesture();
      }
      rateCoordinator.onVideoLoaded(audio.youtubeVideoId);

      if (prevAudio?.youtubeVideoId !== audio.youtubeVideoId) {
        ytTrackSwitchUntil = Date.now() + 2500;
      }

      if (ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function') {
        try {
          ytPlayerInstance.loadVideoById({
            videoId: audio.youtubeVideoId,
            startSeconds: absoluteStart,
          });
          ytPlayerInstance.playVideo();
        } catch (err) {
          console.warn('YouTube playVideo call error:', err);
        }
      }

      if (useHybridInstantPlay) {
        pendingStreamPreloadOpts = {
          audioId: audio.id,
          videoId: audio.youtubeVideoId,
          episodeId: targetEpisode.id,
          episodeNumber: targetEpisode.episodeNumber,
          startSeconds: absoluteStart,
          playbackRate: activeRate,
        };
        streamPreloadTimer = setTimeout(() => {
          flushPendingStreamPreload();
        }, 450);
      }

      startPolling();
      startHeartbeat();
      startBackgroundAudio({ engine: 'youtube' });
      startMediaSessionKeeper(onWorkerMediaTick);
    }

    // Lưu ngay vị trí bắt đầu của tập mới để ghi nhận tập đang nghe mới nhất
    saveProgressFor(audio, targetEpisode, currentTime, duration, {
      allowResetToZero: shouldResetCompletedEpisode,
    });
    updateMediaSession(true, audio, targetEpisode, currentTime, duration, activeRate);
    ensureAudioEpisodesHydrated(audio);
    syncSleepTimerFadeAtNow();
  },

  togglePlay: () => {
    const state = get();
    const { isPlaying, currentAudio } = state;
    if (!currentAudio) return;

    const nextPlaying = !isPlaying;

    if (nextPlaying && (state.playbackError || state.playbackStatus === 'error')) {
      get().retryPlayback();
      return;
    }

    if (nextPlaying) {
      lastResumeOrSeekAt = Date.now();
      if (advanceOrReplayFromEpisodeEnd(state)) {
        return;
      }
    }

    if (isStreamEngineActive(state)) {
      if (nextPlaying) {
        if (htmlAudioEngine.getLoadedVideoId() !== currentAudio.youtubeVideoId) {
          htmlAudioEngine.primeUserGesture();
          get().play(currentAudio, state.currentEpisode, state.currentTime);
          return;
        }
        cancelScheduledYouTubeVolumeRestore();
        applyEnginePlaybackVolume(getCurrentTargetEngineVolume());
        const targetAbsPos =
          (state.currentEpisode?.startSeconds || 0) + Math.max(0, state.currentTime || 0);
        void htmlAudioEngine.play(targetAbsPos);
      } else {
        clearSleepFadeState(true);
        htmlAudioEngine.pause();
      }
      set({
        isPlaying: nextPlaying,
        playbackStatus: nextPlaying ? 'playing' : 'paused',
        playbackError: nextPlaying ? null : state.playbackError,
        isExplicitlyPaused: !nextPlaying,
        ...(!nextPlaying ? { isBuffering: false, bufferingStartedAt: null } : {}),
      });
      if (nextPlaying) {
        startPolling();
        startHeartbeat();
        startBackgroundAudio({ engine: 'stream' });
        startMediaSessionKeeper(onWorkerMediaTick);
        syncSleepTimerFadeAtNow();
      } else {
        saveCurrentProgress();
        stopPolling();
        stopHeartbeat();
        stopBackgroundAudio();
        stopMediaSessionKeeper();
      }
      updateMediaSession(nextPlaying, currentAudio, state.currentEpisode, state.currentTime, state.duration, state.playbackRate);
      return;
    }

    if (!nextPlaying) {
      clearSleepFadeState(true);
      clearHybridTimers();
      if (state.isSwappingToStream) {
        htmlAudioEngine.stop();
      }
    } else {
      const loadedVid =
        ytPlayerInstance && typeof ytPlayerInstance.getVideoData === 'function'
          ? ytPlayerInstance.getVideoData()?.video_id
          : null;
      const ytState =
        ytPlayerInstance && typeof ytPlayerInstance.getPlayerState === 'function'
          ? ytPlayerInstance.getPlayerState()
          : undefined;
      const ytNeedsLoad =
        !ytPlayerInstance ||
        (loadedVid && loadedVid !== currentAudio.youtubeVideoId) ||
        ytState === undefined ||
        ytState === -1 ||
        ytState === 0 ||
        (!loadedVid && ytState === 5);
      if (ytNeedsLoad) {
        get().play(currentAudio, state.currentEpisode, state.currentTime);
        return;
      }
      if (state.currentTime > 3 && typeof ytPlayerInstance.getCurrentTime === 'function') {
        try {
          const epStart = state.currentEpisode?.startSeconds || 0;
          const ytCur = ytPlayerInstance.getCurrentTime();
          if (typeof ytCur === 'number' && ytCur - epStart <= 2) {
            ytPlayerInstance.seekTo?.(epStart + state.currentTime, true);
          }
        } catch {}
      }
    }

    if (ytPlayerInstance) {
      try {
        if (isPlaying) {
          ytPlayerInstance.pauseVideo();
        } else {
          ytPlayerInstance.playVideo();
          rateCoordinator.applyRate('togglePlay_resume');
        }
      } catch {
        // Fallback
      }
    }

    set({
      isPlaying: nextPlaying,
      playbackStatus: nextPlaying ? 'playing' : 'paused',
      playbackError: nextPlaying ? null : state.playbackError,
      isExplicitlyPaused: !nextPlaying,
      ...(!nextPlaying ? { isBuffering: false, isSwappingToStream: false, bufferingStartedAt: null } : {}),
    });
    if (nextPlaying) {
      const allowYtFallback = get().youtubeFallbackEnabled || getAudioEngineMode() === 'youtube';
      if (
        getAudioEngineMode() === 'stream' &&
        htmlAudioEngine.isReady() &&
        (!allowYtFallback ||
          (currentAudio.streamStatus !== 'FAILED' &&
            !isVideoStreamFailed(currentAudio.youtubeVideoId)))
      ) {
        get().resume();
        return;
      }
      startPolling();
      startHeartbeat();
      startBackgroundAudio({ engine: get().activeEngine === 'stream' ? 'stream' : 'youtube' });
      startMediaSessionKeeper(onWorkerMediaTick);
      cancelScheduledYouTubeVolumeRestore();
      applyEnginePlaybackVolume(getCurrentTargetEngineVolume());
      syncSleepTimerFadeAtNow();
    } else {
      saveCurrentProgress();
      stopPolling();
      stopHeartbeat();
      stopBackgroundAudio();
      stopMediaSessionKeeper();
    }
    updateMediaSession(nextPlaying, currentAudio, get().currentEpisode, get().currentTime, get().duration, get().playbackRate);
  },

  pause: () => {
    const state = get();
    const livePos = getLivePlaybackPositionSeconds();
    clearSleepFadeState(true);
    clearHybridTimers();
    saveCurrentProgress();
    if (isStreamEngineActive(state)) {
      htmlAudioEngine.pause();
      set({
        isPlaying: false,
        playbackStatus: 'paused',
        isBuffering: false,
        isSwappingToStream: false,
        isRetrying: false,
        bufferingStartedAt: null,
        isExplicitlyPaused: true,
        currentTime: livePos,
      });
      stopPolling();
      stopHeartbeat();
      stopBackgroundAudio();
      stopMediaSessionKeeper();
      updateMediaSession(false, state.currentAudio, state.currentEpisode, livePos, state.duration, state.playbackRate);
      return;
    }

    if (state.isSwappingToStream) {
      htmlAudioEngine.stop();
    }
    if (ytPlayerInstance) {
      try {
        ytPlayerInstance.pauseVideo();
      } catch {
        // Ignore
      }
    }
    set({
      isPlaying: false,
      playbackStatus: 'paused',
      isBuffering: false,
      isSwappingToStream: false,
      isRetrying: false,
      bufferingStartedAt: null,
      isExplicitlyPaused: true,
      currentTime: livePos,
    });
    stopPolling();
    stopHeartbeat();
    stopBackgroundAudio();
    stopMediaSessionKeeper();
    updateMediaSession(false, get().currentAudio, get().currentEpisode, livePos, get().duration, get().playbackRate);
  },

  resume: () => {
    const state = get();
    if (state.currentAudio && (state.playbackError || state.playbackStatus === 'error')) {
      get().retryPlayback();
      return;
    }
    lastResumeOrSeekAt = Date.now();
    if (advanceOrReplayFromEpisodeEnd(state)) {
      return;
    }
    if (state.currentAudio) {
      const configuredMode = getAudioEngineMode();
      const allowYtFallback = state.youtubeFallbackEnabled || configuredMode === 'youtube';
      const canRecoverStream =
        state.activeEngine === 'youtube' &&
        configuredMode === 'stream' &&
        htmlAudioEngine.isReady() &&
        (!allowYtFallback || state.currentAudio.streamStatus !== 'FAILED') &&
        (typeof navigator === 'undefined' || navigator.onLine !== false);

      if (canRecoverStream) {
        clearVideoStreamFailed(state.currentAudio.youtubeVideoId);
        get().play(state.currentAudio, state.currentEpisode, state.currentTime);
        return;
      }

      if (isStreamEngineActive(state)) {
        if (htmlAudioEngine.getLoadedVideoId() !== state.currentAudio.youtubeVideoId) {
          htmlAudioEngine.primeUserGesture();
          get().play(state.currentAudio, state.currentEpisode, state.currentTime);
          return;
        }
        const targetAbsPos =
          (state.currentEpisode?.startSeconds || 0) + Math.max(0, state.currentTime || 0);
        void htmlAudioEngine.play(targetAbsPos);
        set({
          isPlaying: true,
          playbackStatus: 'playing',
          isExplicitlyPaused: false,
          playbackError: null,
        });
        startPolling();
        startHeartbeat();
        startBackgroundAudio({ engine: 'stream' });
        startMediaSessionKeeper(onWorkerMediaTick);
        cancelScheduledYouTubeVolumeRestore();
        applyEnginePlaybackVolume(getCurrentTargetEngineVolume());
        syncSleepTimerFadeAtNow();
        updateMediaSession(true, state.currentAudio, state.currentEpisode, state.currentTime, state.duration, state.playbackRate);
        return;
      }
    }

    if (ytPlayerInstance) {
      try {
        const loadedVid =
          typeof ytPlayerInstance.getVideoData === 'function'
            ? ytPlayerInstance.getVideoData()?.video_id
            : null;
        const ytState =
          typeof ytPlayerInstance.getPlayerState === 'function'
            ? ytPlayerInstance.getPlayerState()
            : undefined;
        const ytNeedsLoad =
          (loadedVid && state.currentAudio && loadedVid !== state.currentAudio.youtubeVideoId) ||
          ytState === undefined ||
          ytState === -1 ||
          ytState === 0 ||
          (!loadedVid && ytState === 5);
        if (ytNeedsLoad && state.currentAudio) {
          get().play(state.currentAudio, state.currentEpisode, state.currentTime);
          return;
        }
        if (state.currentTime > 3 && typeof ytPlayerInstance.getCurrentTime === 'function') {
          const epStart = state.currentEpisode?.startSeconds || 0;
          const ytCur = ytPlayerInstance.getCurrentTime();
          if (typeof ytCur === 'number' && ytCur - epStart <= 2) {
            ytPlayerInstance.seekTo?.(epStart + state.currentTime, true);
          }
        }
        ytPlayerInstance.playVideo();
        rateCoordinator.applyRate('resume_playback');
      } catch {
        // Ignore
      }
    }
    set({ isPlaying: true, playbackStatus: 'playing', isExplicitlyPaused: false, playbackError: null });
    startPolling();
    startHeartbeat();
    startBackgroundAudio({ engine: get().activeEngine === 'stream' ? 'stream' : 'youtube' });
    startMediaSessionKeeper(onWorkerMediaTick);
    cancelScheduledYouTubeVolumeRestore();
    applyEnginePlaybackVolume(getCurrentTargetEngineVolume());
    syncSleepTimerFadeAtNow();
    updateMediaSession(true, get().currentAudio, get().currentEpisode, get().currentTime, get().duration, get().playbackRate);
  },

  retryPlayback: () => {
    const state = get();
    const { currentAudio, currentEpisode } = state;
    if (!currentAudio) return;

    clearHybridTimers();
    clearVideoStreamFailed(currentAudio.youtubeVideoId);

    const ep = currentEpisode || currentAudio.episodes?.[0] || null;
    let livePos = getLivePlaybackPositionSeconds();
    if (livePos <= 0 && ep) {
      const snap = readLocalProgressSnapshot(currentAudio.id);
      if (
        snap &&
        snap.positionSeconds > 0 &&
        (String(snap.episodeId) === String(ep.id) ||
          (snap.episodeNumber !== undefined && snap.episodeNumber === ep.episodeNumber))
      ) {
        livePos = snap.positionSeconds;
      }
    }
    lastResumeOrSeekAt = Date.now();
    const absStart = (ep?.startSeconds || 0) + Math.max(0, livePos);
    const rate = state.playbackRate || getStoredPlaybackRate() || 1.0;

    set({
      currentTime: livePos,
      isPlaying: true,
      isBuffering: true,
      playbackStatus: 'loading',
      playbackSessionId: state.playbackSessionId + 1,
      isRetrying: true,
      retryAttempt: 1,
      playbackError: null,
      bufferingStartedAt: Date.now(),
      isExplicitlyPaused: false,
    });

    const configuredMode = getAudioEngineMode();
    const allowYtFallback = state.youtubeFallbackEnabled || configuredMode === 'youtube';
    if (
      configuredMode === 'stream' &&
      htmlAudioEngine.isReady() &&
      (!allowYtFallback || currentAudio.streamStatus !== 'FAILED')
    ) {
      youtubeAudioEngine.stop();
      set({ activeEngine: 'stream', isSwappingToStream: false });
      if (typeof window !== 'undefined') {
        window.__WAVELINK_ENGINE__ = 'stream';
      }
      htmlAudioEngine.primeUserGesture();
      void htmlAudioEngine.load({
        audioId: currentAudio.id,
        videoId: currentAudio.youtubeVideoId,
        episodeId: ep?.id,
        episodeNumber: ep?.episodeNumber,
        startSeconds: absStart,
        autoplay: true,
        playbackRate: rate,
        forceReload: true,
      });
      startPolling();
      startHeartbeat();
      startBackgroundAudio({ engine: 'stream' });
      startMediaSessionKeeper(onWorkerMediaTick);
    } else if (allowYtFallback && ytPlayerInstance && typeof ytPlayerInstance.loadVideoById === 'function') {
      htmlAudioEngine.stop();
      set({ activeEngine: 'youtube', isSwappingToStream: false });
      if (typeof window !== 'undefined') {
        window.__WAVELINK_ENGINE__ = 'youtube';
      }
      rateCoordinator.onVideoLoaded(currentAudio.youtubeVideoId);
      try {
        ytPlayerInstance.loadVideoById({
          videoId: currentAudio.youtubeVideoId,
          startSeconds: absStart,
        });
        ytPlayerInstance.playVideo();
      } catch {}
      startPolling();
      startHeartbeat();
      startBackgroundAudio({ engine: 'youtube' });
      startMediaSessionKeeper(onWorkerMediaTick);
    } else if (!allowYtFallback) {
      set({
        activeEngine: 'stream',
        isPlaying: false,
        isBuffering: false,
        isRetrying: false,
        playbackStatus: 'error',
        playbackError: 'Chưa sẵn sàng phát thẻ Audio. Vui lòng thử lại hoặc bật Dự phòng YouTube IFrame.',
      });
      updateMediaSession(false, currentAudio, ep, livePos, state.duration, rate);
      return;
    }
    updateMediaSession(true, currentAudio, ep, livePos, state.duration, rate);
  },

  handleBackgroundTransition: () => {
    const store = get();
    if (store.currentAudio && store.currentEpisode) {
      saveCurrentProgress();
      flushProgressWithKeepalive();
    }
    if (!store.isPlaying || store.isExplicitlyPaused || !store.currentAudio) return;

    // If we are in hybrid swap mode when screen turns off, flush preload immediately and swap if ready!
    if (store.activeEngine === 'youtube' && store.isSwappingToStream) {
      flushPendingStreamPreload();
      if (htmlAudioEngine.isPreloadedFor(store.currentAudio.youtubeVideoId)) {
        void performStreamSwap(store.currentAudio.youtubeVideoId);
      }
    } else if (isStreamEngineActive(store)) {
      htmlAudioEngine.checkHealth();
      updateMediaSession(
        true,
        store.currentAudio,
        store.currentEpisode,
        getLivePlaybackPositionSeconds(),
        store.duration,
        store.playbackRate
      );
    }
  },

  handleForegroundResume: () => {
    const store = get();
    if (!store.currentAudio) return;

    if (store.activeEngine === 'youtube' && store.isSwappingToStream) {
      if (htmlAudioEngine.isPreloadedFor(store.currentAudio.youtubeVideoId)) {
        void performStreamSwap(store.currentAudio.youtubeVideoId);
        return;
      }
    }

    if (isStreamEngineActive(store)) {
      const livePos = getLivePlaybackPositionSeconds();
      if (livePos !== store.currentTime) {
        set({ currentTime: livePos });
      }
      if (store.isPlaying && !store.isExplicitlyPaused) {
        htmlAudioEngine.checkHealth();
        if (htmlAudioEngine.isPaused() && !htmlAudioEngine.isLoading()) {
          void htmlAudioEngine.play();
        }
      }
      updateMediaSession(
        store.isPlaying,
        store.currentAudio,
        store.currentEpisode,
        livePos,
        store.duration,
        store.playbackRate
      );
      return;
    }

    if (store.isPlaying && !store.isExplicitlyPaused) {
      setTimeout(() => {
        if (usePlayerStore.getState().activeEngine !== 'youtube') return;
        if (ytPlayerInstance && typeof ytPlayerInstance.getPlayerState === 'function') {
          try {
            const state = ytPlayerInstance.getPlayerState();
            if (state === 2 || state === -1) {
              ytPlayerInstance.playVideo();
              rateCoordinator.applyRate('visibility_resume');
            }
          } catch {}
        }
      }, 300);
    }
  },

  handleKeepAliveTick: () => {
    const store = get();
    if (!store.isPlaying || store.isExplicitlyPaused || !store.currentAudio) return;

    onWorkerMediaTick();

    const latest = get();
    if (
      isStreamEngineActive(latest) &&
      latest.isPlaying &&
      !latest.isExplicitlyPaused &&
      htmlAudioEngine.isPaused() &&
      !htmlAudioEngine.isLoading()
    ) {
      if (checkStreamEpisodeBoundary(htmlAudioEngine.getTime())) {
        return;
      }
      void htmlAudioEngine.play();
    }
  },

  seekTo: (seconds: number) => {
    const state = get();
    const { currentEpisode, duration, currentAudio } = state;
    if (!currentEpisode) return;

    const currentUser = useAuthStore.getState().user;
    const isVipOrAdmin = currentUser?.role === 'VIP' || currentUser?.role === 'ADMIN' || currentUser?.membership === 'VIP';
    const isVipAudio = Boolean(currentAudio?.isVIPOnly || currentAudio?.isVipOnly || currentEpisode.isVip);

    let maxAllowed = duration;
    if (isVipAudio && !isVipOrAdmin) {
      maxAllowed = Math.min(duration, (currentEpisode.endSeconds - currentEpisode.startSeconds) || duration);
    }

    const clamped = Math.max(0, Math.min(seconds, maxAllowed));
    lastResumeOrSeekAt = Date.now();
    set({ currentTime: clamped, isSeeking: true });

    if (seekDebounceTimer) clearTimeout(seekDebounceTimer);
    if (sleepFadeMode === 'end_of_episode') {
      clearSleepFadeState(true);
    }
    seekDebounceTimer = setTimeout(() => {
      set({ isSeeking: false });
      if (get().sleepTimerMode === 'end_of_episode') {
        syncEndOfEpisodeSleepFade();
      }
    }, 1200);

    const absoluteTarget = (currentEpisode.startSeconds || 0) + clamped;

    if (isStreamEngineActive(state)) {
      htmlAudioEngine.seek(absoluteTarget);
      updateMediaSession(state.isPlaying, currentAudio, currentEpisode, clamped, duration, state.playbackRate);
    } else {
      if (state.isSwappingToStream) {
        if (pendingStreamPreloadOpts) {
          pendingStreamPreloadOpts.startSeconds = absoluteTarget;
        }
        htmlAudioEngine.updatePendingStartSeconds(absoluteTarget);
      }
      if (ytPlayerInstance && typeof ytPlayerInstance.seekTo === 'function') {
        try {
          ytPlayerInstance.seekTo(absoluteTarget, true);
          rateCoordinator.applyRate('seekTo_complete');
        } catch (err) {
          console.warn('YouTube seekTo error:', err);
        }
      }
    }

    debouncedSaveProgress(clamped === 0);
  },

  skipSeconds: (delta: number) => {
    get().seekTo(get().currentTime + delta);
  },

  nextEpisode: () => {
    const { currentAudio, currentEpisode, currentTime, duration } = get();
    if (!currentAudio || !currentAudio.episodes) return;
    if (currentEpisode) {
      saveProgressFor(currentAudio, currentEpisode, currentTime, duration);
    }
    const eps = currentAudio.episodes;
    const currentIndex = findEpisodeIndex(eps, currentEpisode);
    if (currentIndex !== -1 && currentIndex + 1 < eps.length) {
      const nextEp = eps[currentIndex + 1];
      if (isEpisodeVipBlocked(currentAudio, nextEp)) {
        toast.error('Tập tiếp theo chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói!');
        return;
      }
      get().play(currentAudio, nextEp, undefined);
    }
  },

  prevEpisode: () => {
    const { currentAudio, currentEpisode, currentTime, duration } = get();
    if (!currentAudio || !currentAudio.episodes) return;
    if (currentEpisode) {
      saveProgressFor(currentAudio, currentEpisode, currentTime, duration);
    }
    const eps = currentAudio.episodes;
    const currentIndex = findEpisodeIndex(eps, currentEpisode);
    if (currentIndex > 0) {
      get().play(currentAudio, eps[currentIndex - 1], undefined);
    } else {
      get().seekTo(0);
    }
  },

  setPlaybackRate: (rate: number, userId?: number | string | null) => {
    const numRate = parseFloat(String(rate)) || 1.0;
    const targetUserId = userId || currentPlayerUserId;
    if (targetUserId) {
      currentPlayerUserId = targetUserId;
    }

    persistUserPlaybackRate(numRate, targetUserId);
    rateCoordinator.setDesiredRate(numRate, 'user_action');

    const state = get();
    if (isStreamEngineActive(state)) {
      htmlAudioEngine.setRate(numRate);
      set({
        playbackRate: numRate,
        confirmedPlaybackRate: numRate,
        rateSyncStatus: 'synced',
      });
      updateMediaSession(
        state.isPlaying,
        state.currentAudio,
        state.currentEpisode,
        state.currentTime,
        state.duration,
        numRate
      );
      if (state.sleepTimerMode === 'end_of_episode') {
        syncEndOfEpisodeSleepFade();
      }
      return;
    }

    set({
      playbackRate: numRate,
      confirmedPlaybackRate: rateCoordinator.getConfirmedRate(),
      rateSyncStatus: rateCoordinator.getSyncStatus(),
    });
    if (state.sleepTimerMode === 'end_of_episode') {
      syncEndOfEpisodeSleepFade();
    }
  },

  syncUserPlaybackRate: (userId?: number | string | null) => {
    const targetUserId = userId !== undefined ? userId : currentPlayerUserId;
    if (targetUserId !== undefined && targetUserId !== null) {
      currentPlayerUserId = targetUserId;
    }

    const effectiveRate = getStoredPlaybackRate(targetUserId);

    rateCoordinator.setDesiredRate(effectiveRate, 'user_account_sync');
    const state = get();
    if (isStreamEngineActive(state)) {
      htmlAudioEngine.setRate(effectiveRate);
      set({
        playbackRate: effectiveRate,
        confirmedPlaybackRate: effectiveRate,
        rateSyncStatus: 'synced',
      });
      persistUserPlaybackRate(effectiveRate, targetUserId);
      return;
    }

    set({
      playbackRate: effectiveRate,
      confirmedPlaybackRate: rateCoordinator.getConfirmedRate(),
      rateSyncStatus: rateCoordinator.getSyncStatus(),
    });
    persistUserPlaybackRate(effectiveRate, targetUserId);
  },

  cycleSpeed: (userId?: number | string | null) => {
    const speeds = [0.75, 1.0, 1.25, 1.5, 2.0];
    const current = get().playbackRate || 1.0;
    const currentIndex = speeds.findIndex((s) => Math.abs(s - current) < 0.05);
    const nextIndex = currentIndex === -1 ? 1 : (currentIndex + 1) % speeds.length;
    get().setPlaybackRate(speeds[nextIndex], userId || currentPlayerUserId);
  },

  setVolume: (volume: number) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
    if (clamped > 0.01) {
      lastNonZeroVolume = clamped;
    }
    persistAppVolume(clamped);
    htmlAudioEngine.setVolume(clamped);
    youtubeAudioEngine.setVolume(clamped);
    set({
      volume: clamped,
      isMuted: clamped <= 0.001,
    });
  },

  toggleMute: () => {
    const { volume, isMuted, setVolume } = get();
    if (isMuted || volume <= 0.001) {
      const restore = lastNonZeroVolume > 0.01 ? lastNonZeroVolume : 1.0;
      setVolume(restore);
    } else {
      lastNonZeroVolume = volume;
      setVolume(0);
    }
  },

  setSleepTimer: (minutes: number | null) => {
    clearAllSleepTimers(true);

    if (!minutes || minutes <= 0) {
      set({ sleepTimerMode: null, sleepTimerMinutes: null, sleepTimerEndTimestamp: null });
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('wavelink_sleep_timer_end');
        localStorage.removeItem('wavelink_sleep_timer_mode');
      }
      return;
    }

    const endTimestamp = Date.now() + minutes * 60 * 1000;
    set({
      sleepTimerMode: 'duration',
      sleepTimerMinutes: minutes,
      sleepTimerEndTimestamp: endTimestamp,
    });
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('wavelink_sleep_timer_mode', 'duration');
      localStorage.setItem('wavelink_sleep_timer_end', String(endTimestamp));
    }

    scheduleDurationSleepTimer(endTimestamp);
  },

  setSleepTimerEndOfEpisode: () => {
    clearAllSleepTimers(true);
    endOfEpisodeFadeWindowMs = SLEEP_FADE_DURATION_MS;

    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('wavelink_sleep_timer_end');
      localStorage.setItem('wavelink_sleep_timer_mode', 'end_of_episode');
    }

    set({
      sleepTimerMode: 'end_of_episode',
      sleepTimerMinutes: null,
      sleepTimerEndTimestamp: null,
    });
    const st = get();
    if (st.currentEpisode && st.duration > 0) {
      const rate = Math.max(0.25, st.playbackRate || 1);
      const startSec = st.currentEpisode.startSeconds || 0;
      const endSec = st.currentEpisode.endSeconds || startSec + st.duration;
      const absNow = isStreamEngineActive(st)
        ? htmlAudioEngine.getTime()
        : startSec + Math.max(0, st.currentTime || 0);
      const remMs = ((Math.max(startSec, endSec - 0.5) - absNow) / rate) * 1000;
      if (remMs > 0 && remMs < SLEEP_FADE_DURATION_MS) {
        endOfEpisodeFadeWindowMs = Math.max(100, remMs);
      }
    }
    syncEndOfEpisodeSleepFade();
  },

  checkSleepTimer: () => {
    const store = get();
    if (store.sleepTimerMode === 'duration' && store.sleepTimerEndTimestamp) {
      const remainingMs = store.sleepTimerEndTimestamp - Date.now();
      if (remainingMs <= 0) {
        expireSleepTimerNow();
        return true;
      }
      if (remainingMs <= SLEEP_FADE_DURATION_MS && store.isPlaying && !store.isExplicitlyPaused) {
        startDurationSleepFade(store.sleepTimerEndTimestamp, remainingMs);
      }
      return false;
    }
    if (store.sleepTimerMode === 'end_of_episode') {
      syncEndOfEpisodeSleepFade();
    }
    return false;
  },

  close: () => {
    const state = get();
    const { currentAudio, currentEpisode, duration } = state;
    clearHybridTimers();
    let currentPos = state.currentTime;

    if (isStreamEngineActive(state)) {
      const absTime = htmlAudioEngine.getTime();
      const startSec = currentEpisode?.startSeconds || 0;
      const epPos = Math.round(absTime - startSec);
      if (absTime > 0 && epPos >= 0) {
        currentPos = epPos;
      }
      htmlAudioEngine.pause();
    } else if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
      try {
        const absTime = ytPlayerInstance.getCurrentTime();
        const startSec = currentEpisode?.startSeconds || 0;
        const epPos = Math.round(absTime - startSec);
        if (epPos >= 0) {
          currentPos = epPos;
        }
      } catch {}
    }

    if (currentAudio && currentEpisode) {
      saveProgressFor(currentAudio, currentEpisode, currentPos, duration);
    }

    htmlAudioEngine.stop();
    youtubeAudioEngine.stop();
    stopPolling();
    stopHeartbeat();
    stopBackgroundAudio();
    stopMediaSessionKeeper();
    clearAllSleepTimers(true);
    if (seekDebounceTimer) {
      clearTimeout(seekDebounceTimer);
      seekDebounceTimer = null;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('wavelink_sleep_timer_end');
      localStorage.removeItem('wavelink_sleep_timer_mode');
    }
    clearLastPlaybackSession();
    set({
      currentAudio: null,
      currentEpisode: null,
      isPlaying: false,
      isBuffering: false,
      playbackStatus: 'stopped',
      playbackSessionId: get().playbackSessionId + 1,
      isSwappingToStream: false,
      isRetrying: false,
      retryAttempt: 0,
      playbackError: null,
      bufferingStartedAt: null,
      isSeeking: false,
      isExplicitlyPaused: true,
      currentTime: currentPos,
      sleepTimerMode: null,
      sleepTimerMinutes: null,
      sleepTimerEndTimestamp: null,
    });
    updateMediaSession(false, null, null);
  },

  reset: () => {
    clearHybridTimers();
    pendingHydratedStreamPreload = null;
    htmlAudioEngine.stop();
    if (ytPlayerInstance) {
      try {
        ytPlayerInstance.pauseVideo?.();
        ytPlayerInstance.seekTo?.(0, true);
      } catch {
        // Ignore
      }
    }
    stopPolling();
    stopHeartbeat();
    stopBackgroundAudio();
    stopMediaSessionKeeper();
    clearAllSleepTimers(true);
    if (seekDebounceTimer) {
      clearTimeout(seekDebounceTimer);
      seekDebounceTimer = null;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('wavelink_sleep_timer_end');
      localStorage.removeItem('wavelink_sleep_timer_mode');
    }
    clearLastPlaybackSession();
    const storedRate = getStoredPlaybackRate();
    rateCoordinator.setDesiredRate(storedRate, 'store_reset');
    set({
      currentAudio: null,
      currentEpisode: null,
      isPlaying: false,
      isBuffering: false,
      playbackStatus: 'idle',
      playbackSessionId: get().playbackSessionId + 1,
      isSwappingToStream: false,
      isRetrying: false,
      retryAttempt: 0,
      playbackError: null,
      bufferingStartedAt: null,
      isSeeking: false,
      isExplicitlyPaused: true,
      currentTime: 0,
      playbackRate: storedRate,
      confirmedPlaybackRate: storedRate,
      rateSyncStatus: 'synced',
      youtubeFallbackEnabled: getYouTubeFallbackEnabled(),
      sleepTimerMode: null,
      sleepTimerMinutes: null,
      sleepTimerEndTimestamp: null,
    });
    updateMediaSession(false, null, null);
  },

  handleEpisodeComplete: () => {
    const state = get();
    const { currentAudio, currentEpisode, duration } = state;
    if (!currentAudio || !currentEpisode) return;

    saveProgressFor(currentAudio, currentEpisode, duration, duration);

    if (state.sleepTimerMode === 'end_of_episode') {
      clearAllSleepTimers(true);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('wavelink_sleep_timer_end');
        localStorage.removeItem('wavelink_sleep_timer_mode');
      }
      set({
        sleepTimerMode: null,
        sleepTimerMinutes: null,
        sleepTimerEndTimestamp: null,
      });
      get().pause();
      restoreUserEngineVolumeAfterPause();
      // Giữ currentTime = duration trên tập vừa hết để lần bấm Phát/Nghe tiếp chuyển sang tập sau thay vì reset về 0
      set({
        currentTime: duration,
        isPlaying: false,
        playbackStatus: 'paused',
        isBuffering: false,
        isExplicitlyPaused: true,
      });
      stopBackgroundAudio();
      stopMediaSessionKeeper();
      updateMediaSession(false, currentAudio, currentEpisode, duration, duration, state.playbackRate);
      toast.info(`Đã tự động tắt audio vì đã hết Tập ${currentEpisode.episodeNumber}.`);
      return;
    }

    const currentUser = useAuthStore.getState().user;
    const nextEp = findNextEpisode(currentAudio, currentEpisode);
    if (nextEp) {
      if (isEpisodeVipBlocked(currentAudio, nextEp)) {
        if (isStreamEngineActive(state)) {
          htmlAudioEngine.pause();
        } else if (ytPlayerInstance && typeof ytPlayerInstance.pauseVideo === 'function') {
          try {
            ytPlayerInstance.pauseVideo();
          } catch {}
        }
        stopPolling();
        stopHeartbeat();
        set({ isPlaying: false, playbackStatus: 'paused', isExplicitlyPaused: true });
        if (!currentUser || currentUser.isGuest || currentUser.role === 'GUEST') {
          toast.info('Bạn đã nghe xong các tập miễn phí. Tập tiếp theo là tập VIP, vui lòng đăng nhập để nghe tiếp!');
          navigateToAppRoute('/login');
        } else {
          toast.error('Bạn đã nghe xong phần nghe thử. Tập tiếp theo chỉ dành riêng cho thành viên VIP. Vui lòng nâng cấp gói!');
          navigateToAppRoute('/membership');
        }
        return;
      }

      // Stream mode: seamless virtual chapter transition without pausing or reloading <audio> src
      if (isStreamEngineActive(state)) {
        const nextDur = nextEp.duration || (nextEp.endSeconds - nextEp.startSeconds) || 14400;
        const targetStart = nextEp.startSeconds || 0;
        lastResumeOrSeekAt = Date.now();
        set({
          currentAudio: {
            ...currentAudio,
            currentEpisodeId: nextEp.id,
            currentEpisodeNumber: nextEp.episodeNumber,
            currentEpisodeTitle: nextEp.title,
            lastPositionSeconds: 0,
            progressPercent: 0,
          },
          currentEpisode: {
            ...nextEp,
            positionSeconds: 0,
          },
          currentTime: 0,
          duration: nextDur,
          isPlaying: true,
          isBuffering: false,
          playbackStatus: 'playing',
          isExplicitlyPaused: false,
          playbackError: null,
        });
        const curTime = htmlAudioEngine.getTime();
        const needsSeek = Math.abs(curTime - targetStart) > 2;
        if (needsSeek) {
          htmlAudioEngine.seek(targetStart);
        }
        if (htmlAudioEngine.isPaused()) {
          void htmlAudioEngine.play(needsSeek ? targetStart : undefined);
        }
        startPolling();
        startHeartbeat();
        startBackgroundAudio({ engine: 'stream' });
        saveProgressFor(currentAudio, nextEp, 0, nextDur, { allowResetToZero: true });
        updateMediaSession(true, currentAudio, nextEp, 0, nextDur, state.playbackRate);
        return;
      }

      if (episodeAdvanceTimer) {
        clearTimeout(episodeAdvanceTimer);
        episodeAdvanceTimer = null;
      }
      get().play(currentAudio, nextEp, 0);
    } else if ((currentAudio.totalEpisodes || 0) > (currentAudio.episodes?.length || 0)) {
      const completeSessionId = state.playbackSessionId;
      set({
        isPlaying: true,
        isBuffering: true,
        playbackStatus: 'loading',
        isExplicitlyPaused: false,
      });
      void api.audio
        .getAudioById(currentAudio.id)
        .then((fullAudio) => {
          const latest = get();
          if (
            latest.playbackSessionId !== completeSessionId ||
            !latest.currentAudio ||
            String(latest.currentAudio.id) !== String(currentAudio.id) ||
            latest.isExplicitlyPaused
          ) {
            return;
          }
          const mergedAudio = fullAudio?.episodes?.length
            ? { ...latest.currentAudio, ...fullAudio, episodes: fullAudio.episodes }
            : latest.currentAudio;
          if (fullAudio?.episodes?.length) {
            latest.syncHydratedAudio(fullAudio);
          }
          const resolvedNext = findNextEpisode(mergedAudio, currentEpisode);
          if (resolvedNext) {
            if (isEpisodeVipBlocked(mergedAudio, resolvedNext)) {
              latest.pause();
              toast.error('Bạn đã nghe xong phần nghe thử. Tập tiếp theo chỉ dành riêng cho thành viên VIP.');
              navigateToAppRoute('/membership');
              return;
            }
            latest.play(mergedAudio, resolvedNext, 0);
          } else {
            latest.pause();
          }
        })
        .catch(() => {
          const latest = get();
          if (latest.playbackSessionId === completeSessionId) {
            latest.pause();
          }
        });
    } else {
      get().pause();
    }
  },
}));

function checkStreamEpisodeBoundary(absTime: number, mediaDur?: number): boolean {
  const store = usePlayerStore.getState();
  if (
    !isStreamEngineActive(store) ||
    !store.currentAudio ||
    !store.currentEpisode ||
    !store.isPlaying ||
    store.isExplicitlyPaused ||
    store.isSeeking ||
    isAdvancingEpisode ||
    htmlAudioEngine.getLoadedVideoId() !== store.currentAudio.youtubeVideoId
  ) {
    return false;
  }
  const ep = store.currentEpisode;
  const startSec = ep.startSeconds || 0;
  let endSec = ep.endSeconds || startSec + store.duration;
  const resolvedDur =
    mediaDur && mediaDur > 0 ? mediaDur : htmlAudioEngine.getDuration();
  if (resolvedDur > startSec + 5 && endSec > resolvedDur) {
    endSec = Math.round(resolvedDur);
  }
  if (endSec > startSec && absTime >= endSec - 0.5) {
    isAdvancingEpisode = true;
    try {
      if (isEpisodeVipBlocked(store.currentAudio, ep)) {
        htmlAudioEngine.pause();
        htmlAudioEngine.seek(endSec);
      }
      store.handleEpisodeComplete();
      return true;
    } finally {
      setTimeout(() => {
        isAdvancingEpisode = false;
      }, 600);
    }
  }
  return false;
}

// Wire HTML5 AudioEngine event listeners once at module initialization
htmlAudioEngine.on('time', (absTime, mediaDur) => {
  const store = usePlayerStore.getState();
  if (!isStreamEngineActive(store) || !store.currentAudio || !store.currentEpisode) return;
  if (htmlAudioEngine.getLoadedVideoId() !== store.currentAudio.youtubeVideoId) return;

  const ep = store.currentEpisode;
  const startSec = ep.startSeconds || 0;

  // Update real duration if single-episode audio reports an accurate media duration
  const totalEps = store.currentAudio.episodes?.length || 1;
  if (totalEps <= 1 && mediaDur > 0 && Math.abs(mediaDur - store.duration) > 2) {
    usePlayerStore.setState({ duration: Math.round(mediaDur) });
  }

  if (!store.isSeeking) {
    const epPos = Math.max(0, Math.round(absTime - startSec));
    if (epPos <= 2 && store.currentTime > 5) {
      const expectedAbs = startSec + store.currentTime;
      const enginePending = htmlAudioEngine.getPendingStartSeconds();
      if (
        store.isBuffering ||
        htmlAudioEngine.isLoading() ||
        enginePending > startSec + 3 ||
        Date.now() - lastResumeOrSeekAt < 6000
      ) {
        if (!htmlAudioEngine.isLoading() && Math.abs(absTime - expectedAbs) > 4) {
          htmlAudioEngine.seek(expectedAbs);
        }
        return;
      }
    }
    const now = Date.now();
    const isTabHidden = typeof document !== 'undefined' && document.hidden;
    const minIntervalMs = isTabHidden ? 2000 : 500;

    if (
      epPos !== store.currentTime &&
      (now - lastHtmlTimeUiUpdateAt >= minIntervalMs || Math.abs(epPos - store.currentTime) >= 2)
    ) {
      lastHtmlTimeUiUpdateAt = now;
      usePlayerStore.setState({ currentTime: epPos });
    }

    if (now - lastLocalSaveTs >= 2000 && Math.abs(epPos - lastLocalSavedPos) >= 2) {
      lastLocalSaveTs = now;
      lastLocalSavedPos = epPos;
      saveLocalSnapshot(store.currentAudio, ep, epPos, store.duration);
    }

    // Push live playback progress to server every 10s when position changed >= 4s
    // without triggering invalidation refetches on periodic saves.
    if (
      store.isPlaying &&
      now - lastServerSaveAt >= 10000 &&
      Math.abs(epPos - lastServerSavedPos) >= 4
    ) {
      saveProgressFor(store.currentAudio, ep, epPos, store.duration, { isPeriodic: true });
    }

    if (now - lastStreamMediaSessionTs >= 3000 && store.isPlaying) {
      lastStreamMediaSessionTs = now;
      updateMediaSession(true, store.currentAudio, ep, epPos, store.duration, store.playbackRate);
    }
  }

  syncEndOfEpisodeSleepFade(absTime, mediaDur);
  checkStreamEpisodeBoundary(absTime, mediaDur);
});

htmlAudioEngine.on('state', (engineState) => {
  const store = usePlayerStore.getState();
  if (!isStreamEngineActive(store)) return;

  if (engineState === 'playing') {
    usePlayerStore.setState({
      isPlaying: true,
      isBuffering: false,
      playbackStatus: 'playing',
      isRetrying: false,
      retryAttempt: 0,
      playbackError: null,
      bufferingStartedAt: null,
      isSeeking: false,
    });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'playing';
    }
  } else if (engineState === 'buffering' || engineState === 'loading') {
    usePlayerStore.setState({
      isBuffering: true,
      playbackStatus: engineState,
      bufferingStartedAt: store.bufferingStartedAt ?? Date.now(),
    });
  } else if (engineState === 'paused') {
    usePlayerStore.setState({
      isPlaying: false,
      isBuffering: false,
      playbackStatus: 'paused',
      bufferingStartedAt: null,
    });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'paused';
    }
  }
});

htmlAudioEngine.on('readyForSwap', (videoId) => {
  void performStreamSwap(videoId);
});

htmlAudioEngine.on('retrying', (attempt) => {
  const store = usePlayerStore.getState();
  if (!isStreamEngineActive(store)) return;
  usePlayerStore.setState({
    isBuffering: true,
    isRetrying: true,
    retryAttempt: attempt,
    bufferingStartedAt: store.bufferingStartedAt ?? Date.now(),
  });
});

htmlAudioEngine.on('rate', (rate) => {
  const store = usePlayerStore.getState();
  if (isStreamEngineActive(store)) {
    usePlayerStore.setState({ confirmedPlaybackRate: rate, rateSyncStatus: 'synced' });
  }
});

htmlAudioEngine.on('ended', () => {
  const store = usePlayerStore.getState();
  if (
    !isAdvancingEpisode &&
    isStreamEngineActive(store) &&
    store.isPlaying &&
    !store.isExplicitlyPaused &&
    store.currentAudio &&
    htmlAudioEngine.getLoadedVideoId() === store.currentAudio.youtubeVideoId
  ) {
    isAdvancingEpisode = true;
    try {
      store.handleEpisodeComplete();
    } finally {
      setTimeout(() => {
        isAdvancingEpisode = false;
      }, 600);
    }
  }
});

htmlAudioEngine.on('error', (err) => {
  const store = usePlayerStore.getState();
  if (err.code === 'PRELOAD_FAILED') {
    usePlayerStore.setState({ isSwappingToStream: false });
    return;
  }
  if (err.code === 'VIP_FORBIDDEN') {
    store.pause();
    usePlayerStore.setState({
      playbackStatus: 'error',
      playbackError: err.message,
    });
    toast.error(err.message);
    return;
  }
  if (err.shouldFallbackToYouTube && store.activeEngine === 'stream') {
    store.fallbackToYouTube(err.message);
  } else if (!err.fatal) {
    toast.info(err.message);
  } else {
    usePlayerStore.setState({
      isPlaying: false,
      isBuffering: false,
      isRetrying: false,
      playbackStatus: 'error',
      playbackError: err.message,
    });
  }
});

// Đăng ký listener từ coordinator vào store để đồng bộ trạng thái confirmedPlaybackRate (YouTube mode)
rateCoordinator.subscribe({
  onDesiredRateChange: (rate) => {
    usePlayerStore.setState({ playbackRate: rate });
  },
  onConfirmedRateChange: (rate, status) => {
    const store = usePlayerStore.getState();
    if (!isStreamEngineActive(store)) {
      usePlayerStore.setState({ confirmedPlaybackRate: rate, rateSyncStatus: status });
    }
  },
});

function getLivePlaybackPositionSeconds(): number {
  const store = usePlayerStore.getState();
  const { currentAudio, currentEpisode, currentTime, duration } = store;
  if (!currentAudio || !currentEpisode) return currentTime || 0;

  const startSec = currentEpisode.startSeconds || 0;
  const maxDur = duration || currentEpisode.duration || 14400;
  const storedTime = Math.max(0, currentTime || 0);

  if (
    isStreamEngineActive(store) &&
    htmlAudioEngine.getLoadedVideoId() === currentAudio.youtubeVideoId &&
    !htmlAudioEngine.isLoading()
  ) {
    const absTime = htmlAudioEngine.getTime();
    if (absTime > 0 || (startSec === 0 && storedTime <= 2)) {
      const epPos = Math.round(absTime - startSec);
      if (epPos >= 0 && !(epPos <= 2 && storedTime > 3)) {
        return Math.min(epPos, maxDur);
      }
    }
  } else if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
    try {
      const loadedVid =
        typeof ytPlayerInstance.getVideoData === 'function'
          ? ytPlayerInstance.getVideoData()?.video_id
          : null;
      const ytState =
        typeof ytPlayerInstance.getPlayerState === 'function'
          ? ytPlayerInstance.getPlayerState()
          : undefined;
      if (!loadedVid || loadedVid === currentAudio.youtubeVideoId) {
        const absTime = ytPlayerInstance.getCurrentTime();
        if (
          typeof absTime === 'number' &&
          (absTime > 0 || (startSec === 0 && storedTime <= 2 && ytState === 1))
        ) {
          const epPos = Math.round(absTime - startSec);
          if (epPos >= 0 && !(epPos <= 2 && storedTime > 3)) {
            return Math.min(epPos, maxDur);
          }
        }
      }
    } catch {}
  }

  return storedTime;
}

function onWorkerMediaTick() {
  const store = usePlayerStore.getState();
  if (!store.isPlaying || store.isExplicitlyPaused || !store.currentAudio) return;

  pingBackgroundAudioKeepalive();

  if (store.checkSleepTimer()) {
    return;
  }

  if (
    store.activeEngine === 'youtube' &&
    store.isSwappingToStream &&
    htmlAudioEngine.isPreloadedFor(store.currentAudio.youtubeVideoId)
  ) {
    void performStreamSwap(store.currentAudio.youtubeVideoId);
  }

  const now = Date.now();
  if (isStreamEngineActive(store)) {
    htmlAudioEngine.checkHealth();
    if (checkStreamEpisodeBoundary(htmlAudioEngine.getTime())) {
      return;
    }
    if (
      usePlayerStore.getState().isPlaying &&
      !usePlayerStore.getState().isExplicitlyPaused &&
      htmlAudioEngine.isPaused() &&
      !htmlAudioEngine.isLoading()
    ) {
      void htmlAudioEngine.play();
    }
    const latestStreamStore = usePlayerStore.getState();
    const livePos = getLivePlaybackPositionSeconds();
    if (
      latestStreamStore.currentAudio &&
      latestStreamStore.currentEpisode &&
      now - lastLocalSaveTs >= 2000 &&
      Math.abs(livePos - lastLocalSavedPos) >= 2
    ) {
      lastLocalSaveTs = now;
      lastLocalSavedPos = livePos;
      saveLocalSnapshot(
        latestStreamStore.currentAudio,
        latestStreamStore.currentEpisode,
        livePos,
        latestStreamStore.duration
      );
    }
    if (
      latestStreamStore.currentAudio &&
      latestStreamStore.currentEpisode &&
      now - lastServerSaveAt >= 10000 &&
      Math.abs(livePos - lastServerSavedPos) >= 4
    ) {
      saveProgressFor(
        latestStreamStore.currentAudio,
        latestStreamStore.currentEpisode,
        livePos,
        latestStreamStore.duration,
        {
          isPeriodic: true,
        }
      );
    }
    updateMediaSession(
      true,
      latestStreamStore.currentAudio,
      latestStreamStore.currentEpisode,
      livePos,
      latestStreamStore.duration,
      latestStreamStore.playbackRate
    );
    return;
  }

  let currentPos = store.currentTime;
  if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
    try {
      const ytState =
        typeof ytPlayerInstance.getPlayerState === 'function'
          ? ytPlayerInstance.getPlayerState()
          : 1;
      const absTime = ytPlayerInstance.getCurrentTime();
      const startSec = store.currentEpisode?.startSeconds || 0;
      const endSec = store.currentEpisode?.endSeconds || store.duration;
      const epPos = Math.round(absTime - startSec);
      const isTransientZero = epPos === 0 && store.currentTime > 3 && (store.isBuffering || ytState !== 1);
      if (epPos >= 0 && !isTransientZero) {
        currentPos = epPos;
        usePlayerStore.setState({ currentTime: epPos });
      }
      if (
        !store.isSeeking &&
        !isAdvancingEpisode &&
        Date.now() >= ytTrackSwitchUntil &&
        absTime >= endSec - 0.5 &&
        endSec > startSec
      ) {
        isAdvancingEpisode = true;
        try {
          if (isEpisodeVipBlocked(store.currentAudio, store.currentEpisode!)) {
            try {
              ytPlayerInstance.pauseVideo?.();
              ytPlayerInstance.seekTo?.(endSec, true);
            } catch {}
          }
          store.handleEpisodeComplete();
        } finally {
          setTimeout(() => {
            isAdvancingEpisode = false;
          }, 600);
        }
        return;
      }
    } catch {}
  }

  if (now - lastLocalSaveTs >= 2000 && Math.abs(currentPos - lastLocalSavedPos) >= 2 && store.currentEpisode) {
    lastLocalSaveTs = now;
    lastLocalSavedPos = currentPos;
    saveLocalSnapshot(store.currentAudio, store.currentEpisode, currentPos, store.duration);
  }
  if (now - lastServerSaveAt >= 10000 && Math.abs(currentPos - lastServerSavedPos) >= 4 && store.currentEpisode) {
    saveProgressFor(store.currentAudio, store.currentEpisode, currentPos, store.duration, {
      isPeriodic: true,
    });
  }

  // Re-enforce playback rate on each worker tick to catch background rate resets
  if (ytPlayerInstance && typeof ytPlayerInstance.getPlaybackRate === 'function') {
    try {
      const actualRate = ytPlayerInstance.getPlaybackRate();
      const desiredRate = store.playbackRate || 1.0;
      if (desiredRate !== 1.0 && Math.abs(actualRate - desiredRate) > 0.05) {
        rateCoordinator.enforceRateWithRetries(desiredRate, 'worker_tick_rate_check');
      }
    } catch {}
  }

  updateMediaSession(
    true,
    store.currentAudio,
    store.currentEpisode,
    currentPos,
    store.duration,
    store.playbackRate
  );
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(pollIntervalHandler, 1000);
}

let watchdogDesyncCounter = 0;
let mediaSessionSyncCounter = 0;

function pollIntervalHandler() {
  const store = usePlayerStore.getState();
  if (!store.isPlaying) {
    watchdogDesyncCounter = 0;
    return;
  }

  // Kiểm tra sleep timer theo mốc thời gian tuyệt đối & fade cuối giờ ngủ
  if (store.checkSleepTimer()) {
    return;
  }

  // Stream mode relies on native <audio> timeupdate + boundary guard (important when screen locks / backgrounded).
  if (isStreamEngineActive(store)) {
    checkStreamEpisodeBoundary(htmlAudioEngine.getTime());
    return;
  }

  if (
    store.activeEngine === 'youtube' &&
    store.isSwappingToStream &&
    store.currentAudio &&
    htmlAudioEngine.isPreloadedFor(store.currentAudio.youtubeVideoId)
  ) {
    void performStreamSwap(store.currentAudio.youtubeVideoId);
  }

  if (ytPlayerInstance && typeof ytPlayerInstance.getCurrentTime === 'function') {
    try {
      const ytState = typeof ytPlayerInstance.getPlayerState === 'function' ? ytPlayerInstance.getPlayerState() : null;
      if (ytState === 1 && !rateCoordinator.isBusyApplying()) {
        const actualRate = ytPlayerInstance.getPlaybackRate();
        const targetRate = store.playbackRate || 1.0;

        if (typeof actualRate === 'number' && Math.abs(actualRate - targetRate) > 0.05) {
          watchdogDesyncCounter++;
          if (watchdogDesyncCounter >= 2) {
            watchdogDesyncCounter = 0;
            rateCoordinator.applyRate('watchdog_poll_desync');
          }
        } else {
          watchdogDesyncCounter = 0;
        }
      } else {
        watchdogDesyncCounter = 0;
      }
    } catch {}

    if (store.isSeeking) return;

    try {
      const loadedId =
        typeof ytPlayerInstance.getVideoData === 'function'
          ? ytPlayerInstance.getVideoData()?.video_id
          : null;
      if (
        loadedId &&
        store.currentAudio?.youtubeVideoId &&
        loadedId !== store.currentAudio.youtubeVideoId
      ) {
        return;
      }

      const ytStateForPos =
        typeof ytPlayerInstance.getPlayerState === 'function'
          ? ytPlayerInstance.getPlayerState()
          : 1;
      const absTime = ytPlayerInstance.getCurrentTime();
      const startSec = store.currentEpisode?.startSeconds || 0;
      const endSec = store.currentEpisode?.endSeconds || store.duration;

      const epPos = Math.round(absTime - startSec);
      const isTransientZero =
        epPos <= 2 &&
        store.currentTime > 3 &&
        (store.isBuffering || ytStateForPos !== 1 || Date.now() - lastResumeOrSeekAt < 6000);
      if (epPos >= 0 && !isTransientZero) {
        usePlayerStore.setState({ currentTime: epPos });
        const nowYt = Date.now();
        if (
          store.currentAudio &&
          store.currentEpisode &&
          nowYt - lastLocalSaveTs >= 2000 &&
          Math.abs(epPos - lastLocalSavedPos) >= 2
        ) {
          lastLocalSaveTs = nowYt;
          lastLocalSavedPos = epPos;
          saveLocalSnapshot(store.currentAudio, store.currentEpisode, epPos, store.duration);
        }
        if (
          store.currentAudio &&
          store.currentEpisode &&
          nowYt - lastServerSaveAt >= 10000 &&
          Math.abs(epPos - lastServerSavedPos) >= 4
        ) {
          saveProgressFor(store.currentAudio, store.currentEpisode, epPos, store.duration, {
            isPeriodic: true,
          });
        }
      }

      mediaSessionSyncCounter++;
      if (mediaSessionSyncCounter >= 3) {
        mediaSessionSyncCounter = 0;
        updateMediaSession(
          true,
          store.currentAudio,
          store.currentEpisode,
          epPos,
          store.duration,
          store.playbackRate
        );
      }

      if (
        !store.isSeeking &&
        !isAdvancingEpisode &&
        Date.now() >= ytTrackSwitchUntil &&
        absTime >= endSec - 0.5 &&
        endSec > startSec
      ) {
        isAdvancingEpisode = true;
        try {
          if (isEpisodeVipBlocked(store.currentAudio!, store.currentEpisode!)) {
            try {
              ytPlayerInstance.pauseVideo();
              ytPlayerInstance.seekTo(endSec, true);
            } catch {}
          }
          store.handleEpisodeComplete();
        } finally {
          setTimeout(() => {
            isAdvancingEpisode = false;
          }, 600);
        }
        return;
      }
    } catch {
      // Ignore
    }
  } else {
    // Local fallback tick
    const next = store.currentTime + 1 * (store.playbackRate || 1);
    if (next >= store.duration) {
      store.handleEpisodeComplete();
    } else {
      usePlayerStore.setState({ currentTime: next });
    }
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    const { currentAudio, currentEpisode, duration } = usePlayerStore.getState();
    if (!currentAudio || !currentEpisode) return;
    const now = Date.now();
    const livePos = getLivePlaybackPositionSeconds();
    if (now - lastServerSaveAt >= 25000 && Math.abs(livePos - lastServerSavedPos) >= 4) {
      saveProgressFor(currentAudio, currentEpisode, livePos, duration, { isPeriodic: true });
    }
  }, 30000);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function debouncedSaveProgress(allowResetToZero = false) {
  if (progressDebounceTimer) clearTimeout(progressDebounceTimer);
  progressDebounceTimer = setTimeout(() => {
    saveCurrentProgress(allowResetToZero);
  }, 500);
}

function navigateToAppRoute(path: string) {
  if (typeof window === 'undefined') return;
  const isTestEnv = typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
  if (isTestEnv || window.location.hash.startsWith('#/')) {
    window.location.hash = `#${path}`;
  } else {
    window.location.assign(path);
  }
}

function saveLocalSnapshot(
  audio: AudioItem,
  episode: Episode,
  currentTime: number,
  duration: number,
  options?: { allowResetToZero?: boolean }
) {
  if (!audio || !episode) return;
  const dur = duration || episode.duration || (episode.endSeconds - episode.startSeconds) || 14400;
  const percent = Math.min(100, Math.round((currentTime / Math.max(1, dur)) * 100));
  const storeState = usePlayerStore.getState();
  saveLocalProgressSnapshot(
    {
      audioId: audio.id,
      episodeId: episode.id,
      episodeNumber: episode.episodeNumber,
      positionSeconds: currentTime,
      duration: dur,
      progressPercent: percent,
      updatedAt: Date.now(),
    },
    options
  );
  saveLastPlaybackSession(audio, episode, currentTime, dur, {
    ...options,
    wasPlaying: storeState.isPlaying && !storeState.isExplicitlyPaused,
    playbackRate: storeState.playbackRate,
  });
}

function patchCachedAudioProgress(
  audio: AudioItem,
  episode: Episode,
  currentTime: number,
  percent: number,
  overallPercent: number,
  isCompleted: boolean,
  resetCompleted = false
) {
  try {
    const isAudioCompleted = overallPercent >= 98;
    const applyPatch = (old: AudioItem | null | undefined): AudioItem | null | undefined => {
      if (!old || String(old.id) !== String(audio.id)) return old;
      const updatedEpisodes = Array.isArray(old.episodes)
        ? old.episodes.map((ep) =>
            String(ep.id) === String(episode.id)
              ? {
                  ...ep,
                  positionSeconds: currentTime,
                  progressPercent: percent,
                  completed: resetCompleted && !isCompleted ? false : isCompleted || ep.completed,
                }
              : ep
          )
        : old.episodes;
      return {
        ...old,
        lastPositionSeconds: currentTime,
        progressPercent: overallPercent,
        completedAll: old.completedAll || isAudioCompleted,
        formattedPosition: formatTime(currentTime),
        currentEpisodeId: episode.id,
        currentEpisodeNumber: episode.episodeNumber,
        currentEpisodeTitle: episode.title,
        episodes: updatedEpisodes,
      };
    };
    queryClient.setQueryData(['audio', String(audio.id)], applyPatch);
    queryClient.setQueryData(['audio', audio.id], applyPatch);

    // Keep paginated/catalog audio lists & recent listening history synchronized immediately
    queryClient.setQueriesData({ queryKey: ['audios'] }, (old: unknown) => {
      if (!Array.isArray(old)) return old;
      return old.map((item) => {
        if (!item || typeof item !== 'object' || String((item as AudioItem).id) !== String(audio.id)) {
          return item;
        }
        return applyPatch(item as AudioItem) || item;
      });
    });

    queryClient.setQueriesData({ queryKey: ['recent-history'] }, (old: unknown) => {
      if (!Array.isArray(old)) return old;
      const nowIso = new Date().toISOString();
      let matched = false;
      const updated = old.map((entry: Record<string, unknown>) => {
        if (String(entry?.audioId) === String(audio.id)) {
          matched = true;
          return {
            ...entry,
            episodeId: episode.id,
            currentEpisodeId: episode.id,
            currentEpisodeNumber: episode.episodeNumber,
            currentEpisodeTitle: episode.title,
            episodeTitle: episode.title,
            lastPositionSeconds: currentTime,
            formattedPosition: formatTime(currentTime),
            progressPercent: overallPercent,
            createdAt: nowIso,
          };
        }
        return entry;
      });
      if (!matched) {
        return [
          {
            audioId: audio.id,
            episodeId: episode.id,
            title: audio.title,
            thumbnailUrl: audio.thumbnailUrl,
            currentEpisodeId: episode.id,
            currentEpisodeNumber: episode.episodeNumber,
            currentEpisodeTitle: episode.title,
            episodeTitle: episode.title,
            lastPositionSeconds: currentTime,
            formattedPosition: formatTime(currentTime),
            progressPercent: overallPercent,
            createdAt: nowIso,
          },
          ...updated,
        ];
      }
      return updated;
    });
  } catch {}
}

let lastHistoryTrackKey = '';
let lastHistoryPositionSec = 0;

function saveProgressFor(
  audio: AudioItem,
  episode: Episode,
  currentTime: number,
  duration: number,
  options?: { allowResetToZero?: boolean; isPeriodic?: boolean }
) {
  if (!audio || !episode) return;

  if (currentTime <= 0 && !options?.allowResetToZero) {
    const existingEp = readLocalEpisodeProgressSnapshot(audio.id, episode.id);
    if (existingEp && existingEp.positionSeconds > 5) {
      return;
    }
    const existing = readLocalProgressSnapshot(audio.id);
    if (
      existing &&
      String(existing.episodeId) === String(episode.id) &&
      existing.positionSeconds > 5
    ) {
      return;
    }
  }

  const dur = duration || episode.duration || (episode.endSeconds - episode.startSeconds) || 14400;
  const percent = Math.min(100, Math.round((currentTime / dur) * 100));
  const isCompleted = percent >= 98;
  const resetCompleted = Boolean(options?.allowResetToZero) && !isCompleted;

  const totalAudioDur =
    audio.totalDurationSeconds ||
    (Array.isArray(audio.episodes) && audio.episodes.length > 0
      ? Math.max(...audio.episodes.map((e) => e.endSeconds || 0))
      : dur) ||
    dur;
  const absPos = Math.max(0, (episode.startSeconds || 0) + currentTime);
  const overallPercent = Math.min(
    100,
    Math.round((absPos / Math.max(1, totalAudioDur)) * 10000) / 100
  );

  audio.lastPositionSeconds = currentTime;
  audio.progressPercent = overallPercent;
  if (overallPercent >= 98) {
    audio.completedAll = true;
  }
  audio.formattedPosition = formatTime(currentTime);
  audio.currentEpisodeId = episode.id;
  audio.currentEpisodeNumber = episode.episodeNumber;
  audio.currentEpisodeTitle = episode.title;
  episode.positionSeconds = currentTime;
  episode.progressPercent = percent;
  if (isCompleted) {
    episode.completed = true;
  } else if (resetCompleted) {
    episode.completed = false;
  }
  if (Array.isArray(audio.episodes)) {
    const matchedEp = audio.episodes.find((e) => String(e.id) === String(episode.id));
    if (matchedEp) {
      matchedEp.positionSeconds = currentTime;
      matchedEp.progressPercent = percent;
      if (isCompleted) {
        matchedEp.completed = true;
      } else if (resetCompleted) {
        matchedEp.completed = false;
      }
    }
  }

  saveLocalSnapshot(audio, episode, currentTime, dur, options);
  patchCachedAudioProgress(
    audio,
    episode,
    currentTime,
    percent,
    overallPercent,
    isCompleted,
    resetCompleted
  );

  lastServerSaveAt = Date.now();
  lastServerSavedPos = currentTime;

  api.progress.updateProgress({
    audioId: audio.id,
    episodeId: episode.id,
    positionSeconds: currentTime,
    progressPercent: percent,
    completed: isCompleted,
    ...(options?.allowResetToZero ? { forceReset: true } : {}),
  });

  const trackKey = `${audio.id}:${episode.id}`;
  const isSameTrackKey = lastHistoryTrackKey === trackKey;
  let deltaSeconds = 0;
  if (isSameTrackKey) {
    const diff = Math.floor(currentTime - lastHistoryPositionSec);
    if (diff > 0 && diff <= 300) {
      deltaSeconds = diff;
    }
  } else {
    deltaSeconds = Math.min(Math.floor(currentTime), 120);
  }
  lastHistoryTrackKey = trackKey;
  lastHistoryPositionSec = currentTime;

  const prevDuration = episode.startSeconds || 0;
  const accumulatedDuration = prevDuration + currentTime;
  const hasAuthToken =
    typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('auth_token'));

  const didRecordHistory = deltaSeconds >= 10 || (!hasAuthToken && !isSameTrackKey);
  if (didRecordHistory) {
    api.history.recordHistory({
      audioId: audio.id,
      episodeId: episode.id,
      durationListened: Math.max(deltaSeconds, 1),
      totalDurationListened: accumulatedDuration,
      audio,
      episode,
      positionSeconds: currentTime,
      progressPercent: percent,
    });
  }

  if (!options?.isPeriodic) {
    try {
      const isTabHidden = typeof document !== 'undefined' && document.hidden;
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      if (!isTabHidden) {
        queryClient.invalidateQueries({ queryKey: ['audio'] });
      }
      if (didRecordHistory) {
        queryClient.invalidateQueries({ queryKey: ['history'] });
        queryClient.invalidateQueries({ queryKey: ['recent-history'] });
      }
    } catch {}
  }
}

function saveCurrentProgress(allowResetToZero = false) {
  const { currentAudio, currentEpisode, duration } = usePlayerStore.getState();
  if (!currentAudio || !currentEpisode) return;
  const livePos = getLivePlaybackPositionSeconds();
  saveProgressFor(currentAudio, currentEpisode, livePos, duration, { allowResetToZero });
}

function flushProgressWithKeepalive() {
  const { currentAudio, currentEpisode, duration, isPlaying, isExplicitlyPaused, playbackRate } =
    usePlayerStore.getState();
  if (!currentAudio || !currentEpisode) return;
  const livePos = getLivePlaybackPositionSeconds();
  if (livePos <= 0) {
    const existingEp = readLocalEpisodeProgressSnapshot(currentAudio.id, currentEpisode.id);
    if (existingEp && existingEp.positionSeconds > 5) {
      return;
    }
    const existing = readLocalProgressSnapshot(currentAudio.id);
    if (
      existing &&
      String(existing.episodeId) === String(currentEpisode.id) &&
      existing.positionSeconds > 5
    ) {
      return;
    }
  }
  const dur = duration || currentEpisode.duration || (currentEpisode.endSeconds - currentEpisode.startSeconds) || 14400;
  const percent = Math.min(100, Math.round((livePos / Math.max(1, dur)) * 100));
  saveLocalProgressSnapshot({
    audioId: currentAudio.id,
    episodeId: currentEpisode.id,
    episodeNumber: currentEpisode.episodeNumber,
    positionSeconds: livePos,
    duration: dur,
    progressPercent: percent,
    updatedAt: Date.now(),
  });
  saveLastPlaybackSession(currentAudio, currentEpisode, livePos, dur, {
    wasPlaying: isPlaying && !isExplicitlyPaused,
    playbackRate,
  });

  const payload = {
    audioId: currentAudio.id,
    episodeId: currentEpisode.id,
    positionSeconds: livePos,
    progressPercent: percent,
    completed: percent >= 98,
  };

  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    if (token) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        progressService.enqueueOfflineProgress(payload);
        return;
      }
      if (typeof fetch === 'function') {
        void fetch(`${API_BASE}/progress`, {
          method: 'PUT',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        })
          .then((res) => {
            if (res && res.ok) {
              markLocalProgressServerSynced(currentAudio.id, currentEpisode.id, livePos);
            } else {
              progressService.enqueueOfflineProgress(payload);
            }
          })
          .catch(() => {
            progressService.enqueueOfflineProgress(payload);
          });
      } else {
        progressService.enqueueOfflineProgress(payload);
      }
    }
  } catch {
    progressService.enqueueOfflineProgress(payload);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    flushProgressWithKeepalive();
  });
  window.addEventListener('pagehide', () => {
    flushProgressWithKeepalive();
  });
  document.addEventListener('freeze', () => {
    flushProgressWithKeepalive();
  });
  document.addEventListener('resume', () => {
    const store = usePlayerStore.getState();
    store.handleForegroundResume();
  });
  window.addEventListener('online', () => {
    const store = usePlayerStore.getState();
    if (!store.currentAudio || store.isExplicitlyPaused) return;
    if (store.playbackError || store.playbackStatus === 'error' || !store.isPlaying) {
      store.retryPlayback();
    } else if (store.isBuffering) {
      store.handleForegroundResume();
    }
  });
  window.__playerStore = usePlayerStore;
  window.__measureProgressionRate = measureProgressionRate;

  document.addEventListener('visibilitychange', () => {
    const store = usePlayerStore.getState();
    if (document.visibilityState === 'hidden') {
      store.handleBackgroundTransition();
      return;
    }

    if (document.visibilityState === 'visible') {
      store.handleForegroundResume();
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'AUDIO_KEEPALIVE_ACK') {
        // SW alive ACK
      }
    });
  }
}

function updateMediaSession(
  playing: boolean,
  audio: AudioItem | null,
  episode: Episode | null,
  currentTime?: number,
  duration?: number,
  playbackRate?: number
) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  if (!audio) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    (['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'previoustrack', 'nexttrack', 'seekto'] as const).forEach(
      (action) => {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {}
      }
    );
    return;
  }

  navigator.mediaSession.metadata = new MediaMetadata({
    title: episode?.title || audio.title,
    artist: audio.author || 'WaveLink Audio',
    album: audio.title,
    artwork: [
      { src: audio.thumbnailUrl || '/wavelink-icon.png', sizes: '512x512', type: 'image/png' },
      { src: audio.thumbnailUrl || '/wavelink-icon.png', sizes: '192x192', type: 'image/png' },
    ],
  });

  navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';

  if ('setPositionState' in navigator.mediaSession && duration && duration > 0) {
    try {
      const curPos = Math.max(0, Math.min(currentTime || 0, duration));
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: playbackRate || 1.0,
        position: curPos,
      });
    } catch {}
  }

  try {
    navigator.mediaSession.setActionHandler('play', () => {
      usePlayerStore.getState().resume();
    });
  } catch {}

  try {
    navigator.mediaSession.setActionHandler('pause', () => {
      usePlayerStore.getState().pause();
    });
  } catch {}

  try {
    navigator.mediaSession.setActionHandler('stop', () => {
      usePlayerStore.getState().pause();
    });
  } catch {}

  const ios = isIOSDevice();
  try {
    navigator.mediaSession.setActionHandler(
      'seekbackward',
      ios
        ? null
        : (details) => {
            const skipSec = details.seekOffset ?? 10;
            usePlayerStore.getState().skipSeconds(-skipSec);
          }
    );
  } catch {}

  try {
    navigator.mediaSession.setActionHandler(
      'seekforward',
      ios
        ? null
        : (details) => {
            const skipSec = details.seekOffset ?? 30;
            usePlayerStore.getState().skipSeconds(skipSec);
          }
    );
  } catch {}

  try {
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      usePlayerStore.getState().prevEpisode();
    });
  } catch {}

  try {
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      usePlayerStore.getState().nextEpisode();
    });
  } catch {}

  try {
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime != null) {
        usePlayerStore.getState().seekTo(details.seekTime);
      }
    });
  } catch {}
}
