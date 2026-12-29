import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/services/api';
import { AudioFilter, AudioItem, Episode, HomeSummaryData, ImportYouTubePayload } from '@/types';
import { useAuthStore } from '@/stores/authStore';
import { usePlayerStore } from '@/stores/playerStore';
import { attachAudioListMeta, audioService, getAudioListMeta } from '@/services/audioService';
import { groupTopAuthors } from '@/lib/seriesGrouping';
import { reconcileAudioWithLocalSnapshot } from '@/lib/progressSnapshot';
import { guestSessionService } from '@/services/guestSessionService';

export function buildHomeSummaryFromCatalog(items: AudioItem[]): HomeSummaryData {
  const byViews = [...items].sort(
    (a, b) =>
      (b.viewCount || 0) - (a.viewCount || 0) ||
      (b.totalDurationSeconds || 0) - (a.totalDurationSeconds || 0)
  );
  const byDuration = [...items]
    .filter((a) => (a.totalDurationSeconds || 0) > 0)
    .sort((a, b) => (b.totalDurationSeconds || 0) - (a.totalDurationSeconds || 0));

  const authorCounts = new Map<string, number>();
  for (const a of items) {
    const key = (a.author || a.channel || '').trim().toLowerCase();
    if (key) authorCounts.set(key, (authorCounts.get(key) || 0) + 1);
  }
  const seriesCandidates = items.filter((a) => {
    const key = (a.author || a.channel || '').trim().toLowerCase();
    return Boolean(key && (authorCounts.get(key) || 0) >= 2);
  });

  return {
    topPopular: byViews.slice(0, 3),
    marathonPicks: byDuration.slice(0, 20),
    seriesCandidates,
    topAuthors: groupTopAuthors(items, 15),
  };
}

export function useHomeSummary(options?: {
  enabled?: boolean;
  initialCatalogAudios?: AudioItem[];
}) {
  const hasInitial = Boolean(
    options?.initialCatalogAudios && options.initialCatalogAudios.length > 0
  );
  const initialData = useMemo(() => {
    if (!hasInitial || !options?.initialCatalogAudios) {
      return undefined;
    }
    return buildHomeSummaryFromCatalog(options.initialCatalogAudios);
  }, [hasInitial, options?.initialCatalogAudios]);

  return useQuery({
    queryKey: ['audios', 'home-summary'],
    enabled: options?.enabled ?? true,
    initialData,
    initialDataUpdatedAt: hasInitial ? 0 : undefined,
    structuralSharing: false,
    staleTime: 0,
    refetchOnMount: true,
    queryFn: async () => {
      const { isLive } = useAuthStore.getState();
      return api.audio.getHomeSummary(isLive);
    },
  });
}

export function useAudios(
  filter: AudioFilter = {},
  options?: { enabled?: boolean; initialData?: AudioItem[]; staleTime?: number }
) {
  const { user } = useAuthStore();
  const initialData =
    options?.initialData && options.initialData.length > 0 ? options.initialData : undefined;

  return useQuery({
    queryKey: ['audios', filter, user?.id || 0],
    enabled: options?.enabled ?? true,
    initialData,
    structuralSharing: false,
    staleTime: options?.staleTime ?? (filter.fields === 'catalog' ? 5 * 60 * 1000 : undefined),
    queryFn: async () => {
      const { isLive, user: latestUser } = useAuthStore.getState();
      const data = await api.audio.getAudios(filter, isLive, latestUser?.id);
      return data;
    },
  });
}

export function useAudio(id: number | string | undefined, initialAudio?: AudioItem | null) {
  const hydratedInitialData = useMemo(() => {
    if (!initialAudio) return undefined;
    if (typeof window === 'undefined') return initialAudio;
    let item = initialAudio;
    try {
      const token = localStorage.getItem('auth_token');
      if (!token) {
        item = guestSessionService.applyGuestProgressToAudio(item);
      }
      item = reconcileAudioWithLocalSnapshot(item).audio;
    } catch {}
    return item;
  }, [initialAudio]);

  return useQuery({
    queryKey: ['audio', id],
    queryFn: async () => {
      if (!id) return null;
      const { isLive } = useAuthStore.getState();
      const data = await audioService.getAudioById(id, isLive);
      return data;
    },
    enabled: Boolean(id),
    initialData: hydratedInitialData,
    initialDataUpdatedAt: hydratedInitialData ? 0 : undefined,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: (failureCount, error) => {
      const status = (error as { response?: { status?: number } } | null)?.response?.status;
      if (status === 404 || status === 403) return false;
      return failureCount < 3;
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 5000),
  });
}

export function useAudioEpisodes(audioId: number | string | undefined) {

  return useQuery({
    queryKey: ['episodes', audioId],
    queryFn: async () => {
      if (!audioId) return [];
      const { isLive } = useAuthStore.getState();
      const data = await api.episode.getEpisodes(audioId, isLive);
      return data;
    },
    enabled: Boolean(audioId),
  });
}

export function useImportQuota() {
  const { user } = useAuthStore();
  return useQuery({
    queryKey: ['import-quota', user?.id, user?.role, user?.membership],
    queryFn: () => {
      const { isLive, user: latestUser } = useAuthStore.getState();
      return api.audio.getImportQuota(isLive, latestUser);
    },
  });
}

export function useImportYouTube() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: ImportYouTubePayload) => {
      const { isLive, user } = useAuthStore.getState();
      return api.audio.importYouTube(payload, isLive, user?.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['import-quota'] });
      queryClient.invalidateQueries({ queryKey: ['tags'] });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
    },
  });
}

export function useToggleFavorite() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (audioId: number | string) => {
      const { isLive } = useAuthStore.getState();
      return api.audio.toggleFavorite(audioId, isLive);
    },
    onMutate: async (audioId) => {
      await queryClient.cancelQueries({ queryKey: ['audio'] });
      await queryClient.cancelQueries({ queryKey: ['audios'] });

      queryClient.setQueriesData({ queryKey: ['audio'] }, (old: any) => {
        if (!old) return old;
        if (String(old.id) === String(audioId)) {
          return { ...old, isFavorite: !old.isFavorite };
        }
        return old;
      });

      queryClient.setQueriesData({ queryKey: ['audios'] }, (old: any) => {
        if (!old) return old;
        if (Array.isArray(old)) {
          const existingMeta = getAudioListMeta(old);
          const mapped = old.map((a) =>
            String(a.id) === String(audioId) ? { ...a, isFavorite: !a.isFavorite } : a
          );
          return attachAudioListMeta(mapped, existingMeta);
        }
        if (old.data && Array.isArray(old.data)) {
          return {
            ...old,
            data: old.data.map((a: any) =>
              String(a.id) === String(audioId) ? { ...a, isFavorite: !a.isFavorite } : a
            ),
          };
        }
        return old;
      });
    },
    onSuccess: (newStatus, audioId) => {
      if (typeof newStatus === 'boolean') {
        queryClient.setQueriesData({ queryKey: ['audio'] }, (old: any) => {
          if (old && String(old.id) === String(audioId)) {
            return { ...old, isFavorite: newStatus };
          }
          return old;
        });
      }
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audio'] });
    },
  });
}

export function useUpdateAudio() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: number | string; data: Partial<AudioItem> }) => {
      const { isLive } = useAuthStore.getState();
      return api.audio.updateAudio(id, data, isLive);
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['audio', id] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['tags'] });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
    },
  });
}

export function useDeleteAudio() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number | string) => {
      const { isLive } = useAuthStore.getState();
      return api.audio.deleteAudio(id, isLive);
    },
    onSuccess: (_, id) => {
      const playerState = usePlayerStore.getState();
      if (playerState.currentAudio && String(playerState.currentAudio.id) === String(id)) {
        playerState.reset();
      }
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['audio', id] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useToggleAudioVisibility() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, nextStatus }: { id: number | string; nextStatus: 'ACTIVE' | 'PRIVATE' }) => {
      const { isLive } = useAuthStore.getState();
      return api.audio.updateAudio(id, { status: nextStatus }, isLive);
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['audio', id] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

export function useMarkAudioCompleted() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ audioId, completed }: { audioId: number | string; completed: boolean }) => {
      const { isLive } = useAuthStore.getState();
      return api.progress.markAudioCompleted(audioId, completed, isLive);
    },
    onSuccess: (_, { audioId }) => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['audio', audioId] });
      queryClient.invalidateQueries({ queryKey: ['audio', String(audioId)] });
      queryClient.invalidateQueries({ queryKey: ['recent-history'] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

export function useRemoveFromListeningHistory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (audioId: number | string) => {
      const { isLive } = useAuthStore.getState();
      return api.progress.removeAudioProgressAndHistory(audioId, isLive);
    },
    onSuccess: (_, audioId) => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['audio', audioId] });
      queryClient.invalidateQueries({ queryKey: ['audio', String(audioId)] });
      queryClient.invalidateQueries({ queryKey: ['recent-history'] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
    },
  });
}

export function useRemoveBatchFromListeningHistory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (audioIds: Array<number | string>) => {
      const { isLive } = useAuthStore.getState();
      return api.progress.removeBatchAudioProgressAndHistory(audioIds, isLive);
    },
    onSuccess: (_, audioIds) => {
      queryClient.invalidateQueries({ queryKey: ['audios'] });
      queryClient.invalidateQueries({ queryKey: ['audios', 'home-summary'] });
      queryClient.invalidateQueries({ queryKey: ['recent-history'] });
      queryClient.invalidateQueries({ queryKey: ['history'] });
      audioIds.forEach((audioId) => {
        queryClient.invalidateQueries({ queryKey: ['audio', audioId] });
        queryClient.invalidateQueries({ queryKey: ['audio', String(audioId)] });
      });
    },
  });
}
