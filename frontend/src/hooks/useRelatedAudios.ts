import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type { RelatedAudioMatch } from '@/lib/relatedAudios';

export function useRelatedAudios(
  audioId: number | string | undefined,
  options?: { enabled?: boolean; limit?: number }
) {
  const isLive = useAuthStore((s) => s.isLive);
  const limit = options?.limit ?? 60;

  return useQuery<RelatedAudioMatch[] | null>({
    queryKey: ['audios', 'related', audioId ? String(audioId) : '', limit],
    enabled: Boolean(options?.enabled ?? true) && isLive && Boolean(audioId),
    staleTime: 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!audioId) return null;
      return api.audio.getRelatedAudios(audioId, true, limit);
    },
  });
}
