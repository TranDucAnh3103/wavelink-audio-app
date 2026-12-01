import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { buildHomeSummaryFromAudios } from '@/lib/seriesGrouping';
import { AudioItem } from '@/types';

export function useHomeSummary(options?: { initialCatalogAudios?: AudioItem[] }) {
  const hasInitialCatalog = Boolean(
    options?.initialCatalogAudios && options.initialCatalogAudios.length > 0
  );

  const initialData = useMemo(
    () =>
      hasInitialCatalog && options?.initialCatalogAudios
        ? buildHomeSummaryFromAudios(options.initialCatalogAudios)
        : undefined,
    [hasInitialCatalog, options?.initialCatalogAudios]
  );

  return useQuery({
    queryKey: ['audios', 'home-summary'],
    initialData,
    initialDataUpdatedAt: hasInitialCatalog ? 0 : undefined,
    enabled: true,
    structuralSharing: false,
    staleTime: 0,
    refetchOnMount: true,
    queryFn: async () => {
      const { useAuthStore } = await import('@/stores/authStore');
      const { isLive } = useAuthStore.getState();
      return api.audio.getHomeSummary(isLive);
    },
  });
}
