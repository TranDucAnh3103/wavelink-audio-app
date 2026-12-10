import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Crown,
  Infinity as InfinityIcon,
  Lock,
  Sparkles,
  Youtube,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import {
  VIP_FEATURE_CATALOG,
  getYouTubeSyncAccess,
  hasVipFeature,
  isActiveVipOrAdmin,
  type VIPFeatureKey,
} from '@/lib/vipFeatures';
import type { MyMembership, User } from '@/types';

export interface PlanDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  user?: User | null;
  membership?: MyMembership | null;
}

export const PlanDetailModal: React.FC<PlanDetailModalProps> = ({
  isOpen,
  onClose,
  user,
  membership,
}) => {
  const navigate = useNavigate();
  const isVipOrAdmin = isActiveVipOrAdmin(user, membership);
  const isAdmin = user?.role === 'ADMIN' || membership?.role === 'ADMIN';
  const ytSync = getYouTubeSyncAccess(user, membership);

  const planName = isAdmin
    ? 'Quản trị viên (Toàn quyền)'
    : membership?.planName || (isVipOrAdmin ? 'Hội viên VIP' : 'Gói Miễn phí');

  const expiresDateText = membership?.vipExpiresAt || user?.vipExpiresAt
    ? new Date(String(membership?.vipExpiresAt || user?.vipExpiresAt)).toLocaleDateString('vi-VN')
    : null;

  const activatedDateText = membership?.vipActivatedAt
    ? new Date(membership.vipActivatedAt).toLocaleDateString('vi-VN')
    : null;

  const catalog = membership?.featureCatalog?.length
    ? membership.featureCatalog
    : VIP_FEATURE_CATALOG;

  const ytPercent =
    ytSync.unlimited || ytSync.quota <= 0
      ? 100
      : Math.min(100, Math.round((ytSync.used / ytSync.quota) * 100));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="CHI TIẾT GÓI HIỆN TẠI"
      showFooter={false}
      size="md"
    >
      <div className="flex flex-col gap-3.5" data-testid="plan-detail-modal-body">
        {/* Header Summary */}
        <div
          className={`card-comic-sm p-3.5 flex items-center justify-between gap-3 ${
            isVipOrAdmin
              ? 'bg-gradient-to-r from-[#8338EC]/15 via-[#FFE600]/20 to-[#3A86FF]/15'
              : 'bg-[var(--surface-elevated)]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border-2 border-[#111113] flex items-center justify-center shrink-0 shadow-comic-sm ${
                isAdmin
                  ? 'bg-[#E63946] text-white'
                  : isVipOrAdmin
                    ? 'bg-[#8338EC] text-[#FFE600]'
                    : 'bg-[#FFE600] text-[#111113]'
              }`}
            >
              <Crown className="w-5 h-5" strokeWidth={2.5} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-black uppercase text-[var(--ink-muted)]">
                Hạng hội viên hiện tại
              </span>
              <span className="font-black text-sm sm:text-base text-[var(--ink-primary)] truncate">
                {planName}
              </span>
              {isVipOrAdmin && !isAdmin && (
                <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                  {activatedDateText ? `Kích hoạt: ${activatedDateText} · ` : ''}
                  {expiresDateText
                    ? `Hết hạn: ${expiresDateText} (còn ${membership?.daysRemaining ?? 0} ngày)`
                    : 'Đang hoạt động'}
                </span>
              )}
            </div>
          </div>
          {membership?.planId && (
            <span className="badge-comic badge-comic-yellow text-[10px] font-black shrink-0">
              {membership.planId}
            </span>
          )}
        </div>

        {/* YouTube Sync Quota Section */}
        <div className="card-comic-sm p-3.5 bg-[var(--surface-elevated)] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Youtube className="w-4 h-4 text-[#E63946]" strokeWidth={2.5} />
              <span className="font-extrabold text-xs uppercase text-[var(--ink-primary)]">
                Lượt đồng bộ YouTube 2 chiều
              </span>
            </div>
            {ytSync.unlimited ? (
              <span className="badge-comic badge-comic-teal text-[10px] font-black inline-flex items-center gap-1">
                <InfinityIcon className="w-3 h-3" /> KHÔNG GIỚI HẠN
              </span>
            ) : ytSync.quota > 0 && hasVipFeature(user, membership, 'yt_sync') ? (
              <span className="font-mono font-black text-xs text-[#3A86FF]">
                {ytSync.used.toLocaleString('vi-VN')} / {ytSync.quota.toLocaleString('vi-VN')} lượt
              </span>
            ) : (
              <span className="badge-comic badge-comic-white text-[10px] font-black inline-flex items-center gap-1">
                <Lock className="w-3 h-3" /> ĐÃ KHÓA
              </span>
            )}
          </div>

          {!ytSync.unlimited && ytSync.quota > 0 && hasVipFeature(user, membership, 'yt_sync') ? (
            <>
              <div className="w-full h-2.5 rounded-full bg-[var(--surface-muted)] border border-[var(--border-ink)] overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    ytSync.remaining === 0 ? 'bg-[#E63946]' : 'bg-[#3A86FF]'
                  }`}
                  style={{ width: `${ytPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-secondary)]">
                <span>Đã dùng: {ytSync.used.toLocaleString('vi-VN')} lượt</span>
                <span className={ytSync.remaining === 0 ? 'text-[#E63946] font-black' : 'text-[#2A9D8F] font-black'}>
                  Còn lại: {ytSync.remaining.toLocaleString('vi-VN')} lượt
                </span>
              </div>
            </>
          ) : (
            <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
              {ytSync.unlimited
                ? 'Gói của bạn được đồng bộ YouTube không giới hạn số lần.'
                : 'Nâng cấp gói VIP có gắn thẻ Đồng bộ YouTube để mở khóa nút đồng bộ & mở đúng mốc thời gian trên YouTube.'}
            </p>
          )}
        </div>

        {/* Executable Feature Tags Checklist */}
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-black uppercase text-[var(--ink-secondary)]">
            Quyền lợi thực thi trên gói
          </span>
          <div className="flex flex-col gap-1.5">
            {catalog.map((feat) => {
              const enabled = hasVipFeature(user, membership, feat.key as VIPFeatureKey);
              return (
                <div
                  key={feat.key}
                  className={`card-comic-sm p-2.5 flex items-start gap-2.5 ${
                    enabled
                      ? 'bg-[var(--surface-card)]'
                      : 'bg-[var(--surface-muted)]/60 opacity-75'
                  }`}
                >
                  {enabled ? (
                    <CheckCircle2 className="w-4 h-4 text-[#2A9D8F] shrink-0 mt-0.5" strokeWidth={2.5} />
                  ) : (
                    <Lock className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" strokeWidth={2.5} />
                  )}
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                      {feat.label}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--ink-muted)] leading-snug">
                      {feat.description}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {!isAdmin && (
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate('/membership');
            }}
            className="btn-comic btn-comic-yellow w-full justify-center text-xs py-2.5 font-black"
          >
            <Sparkles className="w-4 h-4" />
            <span>{isVipOrAdmin ? 'Nâng cấp gói cao hơn / Gia hạn' : 'Nâng cấp VIP ngay'}</span>
          </button>
        )}
      </div>
    </Modal>
  );
};
