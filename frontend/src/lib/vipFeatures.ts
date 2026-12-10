import type { AudioItem, Episode, MyMembership, User } from '@/types';

export type VIPFeatureKey =
  | 'vip_audio'
  | 'unlimited_import'
  | 'yt_sync'
  | 'vip_badge'
  | 'priority_support';

export interface VIPFeatureMeta {
  key: VIPFeatureKey;
  label: string;
  description: string;
}

export const VIP_FEATURE_CATALOG: VIPFeatureMeta[] = [
  {
    key: 'vip_audio',
    label: 'Nghe truyện VIP',
    description: 'Mở khóa toàn bộ tập và truyện độc quyền VIP',
  },
  {
    key: 'unlimited_import',
    label: 'Import không giới hạn',
    description: 'Không giới hạn số lượt nhập link YouTube mỗi ngày',
  },
  {
    key: 'yt_sync',
    label: 'Đồng bộ YouTube 2 chiều',
    description: 'Đồng bộ mốc giờ nghe giữa YouTube & WaveLink và mở YouTube đúng giây đang nghe',
  },
  {
    key: 'vip_badge',
    label: 'Huy hiệu VIP',
    description: 'Hiển thị huy hiệu hội viên VIP trên hồ sơ, cộng đồng và bảng xếp hạng',
  },
  {
    key: 'priority_support',
    label: 'Hỗ trợ ưu tiên',
    description: 'Ưu tiên xử lý phiếu hỗ trợ và phản hồi kỹ thuật',
  },
];

export const DEFAULT_PLAN_FEATURES: Record<string, { features: VIPFeatureKey[]; ytSyncLimit: number }> = {
  VIP_1M: {
    features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge'],
    ytSyncLimit: 1000,
  },
  VIP_3M: {
    features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge', 'priority_support'],
    ytSyncLimit: 5000,
  },
  VIP_1Y: {
    features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge', 'priority_support'],
    ytSyncLimit: -1,
  },
};

export function isActiveVipOrAdmin(user?: User | null, membership?: MyMembership | null): boolean {
  if (user?.role === 'ADMIN') return true;
  if (membership) {
    if (membership.role === 'ADMIN') return true;
    if (membership.isVip) return true;
  }
  if (!user || user.isGuest || user.role === 'GUEST') return false;
  const hasVipRole = user.role === 'VIP' || user.membership === 'VIP';
  if (!hasVipRole) return false;
  if (user.vipExpiresAt) {
    const expMs = new Date(user.vipExpiresAt).getTime();
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

export function hasVipFeature(
  user: User | null | undefined,
  membership: MyMembership | null | undefined,
  featureKey: VIPFeatureKey
): boolean {
  if (user?.role === 'ADMIN' || membership?.role === 'ADMIN') return true;
  if (!isActiveVipOrAdmin(user, membership)) return false;
  if (membership && Array.isArray(membership.features)) {
    return membership.features.includes(featureKey);
  }
  // Fallback only while membership query has not resolved yet for an active VIP account
  return true;
}

export type YouTubeSyncDenyReason = 'ok' | 'vip_required' | 'feature_disabled' | 'quota_exceeded';

export interface YouTubeSyncAccessInfo {
  allowed: boolean;
  reason: YouTubeSyncDenyReason;
  planName: string;
  quota: number;
  used: number;
  remaining: number;
  unlimited: boolean;
}

export function getYouTubeSyncAccess(
  user?: User | null,
  membership?: MyMembership | null
): YouTubeSyncAccessInfo {
  if (user?.role === 'ADMIN' || membership?.role === 'ADMIN') {
    return {
      allowed: true,
      reason: 'ok',
      planName: 'Quản trị viên',
      quota: -1,
      used: 0,
      remaining: -1,
      unlimited: true,
    };
  }

  if (!isActiveVipOrAdmin(user, membership)) {
    return {
      allowed: false,
      reason: 'vip_required',
      planName: 'Miễn phí',
      quota: 0,
      used: 0,
      remaining: 0,
      unlimited: false,
    };
  }

  if (!hasVipFeature(user, membership, 'yt_sync')) {
    return {
      allowed: false,
      reason: 'feature_disabled',
      planName: membership?.planName || 'VIP',
      quota: 0,
      used: membership?.ytSyncUsed ?? 0,
      remaining: 0,
      unlimited: false,
    };
  }

  const unlimited = Boolean(membership?.ytSyncUnlimited || membership?.ytSyncQuota === -1);
  if (unlimited) {
    return {
      allowed: true,
      reason: 'ok',
      planName: membership?.planName || 'Gói 1 Năm',
      quota: -1,
      used: membership?.ytSyncUsed ?? 0,
      remaining: -1,
      unlimited: true,
    };
  }

  if (membership && typeof membership.ytSyncQuota === 'number') {
    const quota = membership.ytSyncQuota;
    const used = membership.ytSyncUsed ?? 0;
    const remaining =
      typeof membership.ytSyncRemaining === 'number'
        ? Math.max(0, membership.ytSyncRemaining)
        : Math.max(0, quota - used);
    if (quota <= 0 || remaining <= 0) {
      return {
        allowed: false,
        reason: 'quota_exceeded',
        planName: membership.planName || 'VIP',
        quota,
        used,
        remaining: 0,
        unlimited: false,
      };
    }
    return {
      allowed: true,
      reason: 'ok',
      planName: membership.planName || 'VIP',
      quota,
      used,
      remaining,
      unlimited: false,
    };
  }

  // Active VIP before membership details hydrate
  return {
    allowed: true,
    reason: 'ok',
    planName: 'VIP',
    quota: -1,
    used: 0,
    remaining: -1,
    unlimited: true,
  };
}

export interface EpisodeAccessFlags {
  isVip: boolean;
  isFreePreview: boolean;
  isLocked: boolean;
}

/**
 * Single source of truth for episode VIP / Free Preview / Locked UI rendering.
 * Prefers server-computed flags (isFreePreview, isVip, isLocked) and falls back cleanly to freeEpisodesCount.
 */
export function getEpisodeAccessFlags(
  audio: Pick<AudioItem, 'isVIPOnly' | 'isVipOnly' | 'freeEpisodesCount'>,
  ep: Pick<Episode, 'episodeNumber' | 'isVip' | 'isFreePreview' | 'isLocked'>,
  canAccessVipAudio: boolean
): EpisodeAccessFlags {
  const isVipAudio = Boolean(audio.isVIPOnly || audio.isVipOnly);
  const freeLimit = audio.freeEpisodesCount !== undefined && audio.freeEpisodesCount !== null
    ? Math.max(0, Number(audio.freeEpisodesCount))
    : 1;

  if (!isVipAudio && !ep.isVip) {
    return { isVip: false, isFreePreview: false, isLocked: false };
  }

  let isFreePreview: boolean;
  let isVip: boolean;
  if (typeof ep.isFreePreview === 'boolean') {
    isFreePreview = ep.isFreePreview;
    isVip = Boolean(ep.isVip);
  } else if (isVipAudio) {
    isFreePreview = freeLimit > 0 && ep.episodeNumber <= freeLimit && !ep.isVip;
    isVip = !isFreePreview;
  } else {
    isFreePreview = false;
    isVip = Boolean(ep.isVip);
  }

  const isLocked =
    typeof ep.isLocked === 'boolean'
      ? ep.isLocked && !canAccessVipAudio
      : isVip && !canAccessVipAudio;

  return { isVip, isFreePreview, isLocked };
}

export function formatYtSyncLimitLabel(limit?: number): string {
  if (limit === -1) return 'Không giới hạn';
  if (!limit || limit <= 0) return 'Không bao gồm';
  return `${limit.toLocaleString('vi-VN')} lượt`;
}
