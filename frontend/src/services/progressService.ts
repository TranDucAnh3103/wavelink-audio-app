import { axiosClient } from '@/lib/axiosClient';
import { ProgressPayload } from '@/types';
import { localDb } from './localDb';
import { formatTime } from '@/lib/utils';
import { guestSessionService } from './guestSessionService';
import {
  markLocalProgressServerSynced,
  removeLocalProgressSnapshots,
} from '@/lib/progressSnapshot';

const OFFLINE_QUEUE_KEY = 'offline_progress_queue';

// Giữ thứ tự tuần tự cho từng (audioId:episodeId) để tránh PUT /progress đến server sai thứ tự
const trackRequestChains = new Map<string, Promise<void>>();
let offlineSyncListenerBound = false;

function runSerializedTrackUpdate(trackKey: string, task: () => Promise<void>): Promise<void> {
  const prev = trackRequestChains.get(trackKey) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(task)
    .finally(() => {
      if (trackRequestChains.get(trackKey) === next) {
        trackRequestChains.delete(trackKey);
      }
    });
  trackRequestChains.set(trackKey, next);
  return next;
}

export const progressService = {
  async updateProgress(payload: ProgressPayload, isLive = true): Promise<void> {
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;

    // Nếu chưa đăng nhập / là khách: lưu tạm vào sessionStorage, không gửi lên DB
    if (!token) {
      guestSessionService.saveGuestProgress(payload);

      // Cập nhật local memory để đồng bộ hiển thị ngay lập tức
      const db = localDb.get();
      const audio = db.audios.find((a) => String(a.id) === String(payload.audioId));
      if (audio) {
        audio.lastPositionSeconds = payload.positionSeconds;
        audio.formattedPosition = formatTime(payload.positionSeconds);
        audio.currentEpisodeId = payload.episodeId;
        const ep = audio.episodes?.find((e) => String(e.id) === String(payload.episodeId));
        if (ep) {
          ep.positionSeconds = payload.positionSeconds;
          ep.progressPercent = Math.min(100, Math.round(payload.progressPercent));
          ep.completed =
            payload.completed !== undefined
              ? Boolean(payload.completed)
              : payload.progressPercent >= 98;
          audio.currentEpisodeNumber = ep.episodeNumber;
          audio.currentEpisodeTitle = ep.title;
        }
        const totalDur = audio.totalDurationSeconds || ep?.duration || 0;
        const overallPct =
          totalDur > 0
            ? Math.min(100, Math.round((((ep?.startSeconds || 0) + payload.positionSeconds) / totalDur) * 10000) / 100)
            : Math.min(100, Math.round(payload.progressPercent));
        audio.progressPercent = overallPct;
        if (overallPct >= 98) audio.completedAll = true;
        localDb.save();
      }
      return;
    }

    if (isLive && isOnline) {
      const trackKey = `${payload.audioId}:${payload.episodeId}`;
      await runSerializedTrackUpdate(trackKey, async () => {
        try {
          await axiosClient.put('/progress', payload);
          markLocalProgressServerSynced(payload.audioId, payload.episodeId, payload.positionSeconds);
        } catch (err) {
          console.warn('updateProgress live API failed, saving to offline queue', err);
          this.enqueueOfflineProgress(payload);
        }
      });
    } else {
      this.enqueueOfflineProgress(payload);
    }

    // Always update local storage
    const db = localDb.get();
    const audio = db.audios.find((a) => String(a.id) === String(payload.audioId));
    if (audio) {
      audio.lastPositionSeconds = payload.positionSeconds;
      audio.formattedPosition = formatTime(payload.positionSeconds);
      audio.currentEpisodeId = payload.episodeId;
      const ep = audio.episodes?.find((e) => String(e.id) === String(payload.episodeId));
      if (ep) {
        ep.positionSeconds = payload.positionSeconds;
        ep.progressPercent = Math.min(100, Math.round(payload.progressPercent));
        if (payload.progressPercent >= 98) ep.completed = true;
        audio.currentEpisodeNumber = ep.episodeNumber;
        audio.currentEpisodeTitle = ep.title;
      }
      const totalDur = audio.totalDurationSeconds || ep?.duration || 0;
      const overallPct =
        totalDur > 0
          ? Math.min(100, Math.round((((ep?.startSeconds || 0) + payload.positionSeconds) / totalDur) * 10000) / 100)
          : Math.min(100, Math.round(payload.progressPercent));
      audio.progressPercent = overallPct;
      if (overallPct >= 98) audio.completedAll = true;
      localDb.save();
    }
  },

  enqueueOfflineProgress(payload: ProgressPayload): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const q: ProgressPayload[] = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
      const idx = q.findIndex(
        (item) =>
          String(item.audioId) === String(payload.audioId) &&
          String(item.episodeId) === String(payload.episodeId)
      );
      if (idx !== -1) {
        const existing = q[idx];
        const keepHigherExisting =
          !payload.forceReset &&
          payload.positionSeconds <= 5 &&
          (existing.positionSeconds || 0) > 15;
        q[idx] = keepHigherExisting ? existing : payload;
      } else {
        q.push(payload);
      }
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q));
    } catch (err) {
      console.warn('enqueueOfflineProgress error:', err);
    }
  },

  async syncOfflineQueue(): Promise<number> {
    if (typeof localStorage === 'undefined') return 0;
    try {
      const qStr = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!qStr) return 0;
      const q: ProgressPayload[] = JSON.parse(qStr);
      if (!Array.isArray(q) || q.length === 0) return 0;

      let syncedCount = 0;
      const remaining: ProgressPayload[] = [];
      for (let i = 0; i < q.length; i++) {
        const item = q[i];
        try {
          await axiosClient.put('/progress', item);
          markLocalProgressServerSynced(item.audioId, item.episodeId, item.positionSeconds);
          syncedCount++;
        } catch (err) {
          remaining.push(...q.slice(i));
          console.warn('syncOfflineQueue partial failure, keeping remaining items:', err);
          break;
        }
      }

      if (remaining.length === 0) {
        localStorage.removeItem(OFFLINE_QUEUE_KEY);
      } else {
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
      }
      return syncedCount;
    } catch (err) {
      console.warn('syncOfflineQueue failed, will retry later:', err);
      return 0;
    }
  },

  initOfflineSyncListener(): void {
    if (typeof window !== 'undefined') {
      if (!offlineSyncListenerBound) {
        offlineSyncListenerBound = true;
        window.addEventListener('online', () => {
          void this.syncOfflineQueue();
        });
      }
      if (navigator.onLine) {
        void this.syncOfflineQueue();
      }
    }
  },

  async removeAudioProgressAndHistory(audioId: number | string, isLive = true): Promise<void> {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    if (token && isLive) {
      await axiosClient.delete(`/progress/${audioId}`);
    }
    guestSessionService.removeGuestAudioData(audioId);
    removeLocalProgressSnapshots([audioId]);

    if (typeof localStorage !== 'undefined') {
      try {
        const qStr = localStorage.getItem(OFFLINE_QUEUE_KEY);
        if (qStr) {
          const q: ProgressPayload[] = JSON.parse(qStr);
          const filtered = q.filter((item) => String(item.audioId) !== String(audioId));
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(filtered));
        }
      } catch {}
    }
  },

  async removeBatchAudioProgressAndHistory(
    audioIds: Array<number | string>,
    isLive = true
  ): Promise<void> {
    const uniqueIds = Array.from(
      new Set(
        audioIds
          .map((id) => Number(id))
          .filter((num) => Number.isFinite(num) && num > 0)
      )
    );
    if (uniqueIds.length === 0) return;

    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    if (token && isLive) {
      await axiosClient.post('/history/batch-delete', { audioIds: uniqueIds });
    }
    guestSessionService.removeGuestAudioDataBatch(uniqueIds);
    removeLocalProgressSnapshots(uniqueIds);

    if (typeof localStorage !== 'undefined') {
      try {
        const idSet = new Set(uniqueIds.map((id) => String(id)));
        const qStr = localStorage.getItem(OFFLINE_QUEUE_KEY);
        if (qStr) {
          const q: ProgressPayload[] = JSON.parse(qStr);
          const filtered = q.filter((item) => !idSet.has(String(item.audioId)));
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(filtered));
        }
      } catch {}
    }
  },

  async markAudioCompleted(audioId: number | string, completed = true, isLive = true): Promise<void> {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
    if (token && isLive) {
      await axiosClient.post(`/progress/${audioId}/complete`, { completed });
    }
    guestSessionService.setGuestAudioCompleted(audioId, completed);
  },
};
