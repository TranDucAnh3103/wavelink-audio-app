'use client';

import React, { useState, useEffect } from 'react';
import { Landmark, Tag, RotateCcw, Save, Plus, X, Lock, Trash2, ShieldCheck, Check, Youtube, Infinity as InfinityIcon } from 'lucide-react';
import {
  useMembershipPackages,
  usePaymentInfo,
  useUpdatePackages,
  useResetPackages,
} from '@/hooks/useMembership';
import { VIP_FEATURE_CATALOG, DEFAULT_PLAN_FEATURES, type VIPFeatureKey } from '@/lib/vipFeatures';
import { useDelayedFallback } from '@/hooks/useDelayedFallback';
import { MembershipPackage } from '@/types';
import { toast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { cn, formatVND } from '@/lib/utils';
import { errMessage } from '@/lib/adminFormat';
import { AdminVipSkeleton } from '@/components/common/Skeletons';
import { AdminPage, Field, PageTitle } from '@/components/admin/AdminUI';

type VipTab = 'packages' | 'bank';

const PACKAGE_ID_REGEX = /^[A-Z0-9_-]{2,30}$/;

type EditablePackage = Omit<MembershipPackage, 'priceVND' | 'durationDays' | 'originalCost'> & {
  priceVND: number | '';
  durationDays: number | '';
  originalCost: number | '';
  isNew?: boolean;
};

function toEditablePackages(list: MembershipPackage[]): EditablePackage[] {
  return list.map((p) => {
    const def = DEFAULT_PLAN_FEATURES[p.id?.toUpperCase()] || {
      features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge'] as VIPFeatureKey[],
      ytSyncLimit: (p.durationDays || 30) >= 360 ? -1 : (p.durationDays || 30) >= 85 ? 5000 : 1000,
    };
    return {
      ...p,
      priceVND: p.priceVND || p.amount || 0,
      durationDays: p.durationDays || 30,
      originalCost: p.originalCost || 0,
      perks: Array.isArray(p.perks) ? [...p.perks] : [],
      features: Array.isArray(p.features) ? [...p.features] : [...def.features],
      ytSyncLimit: typeof p.ytSyncLimit === 'number' ? p.ytSyncLimit : def.ytSyncLimit,
    };
  });
}

export const AdminVipPage: React.FC = () => {
  const { data: serverPackages = [], isLoading: pkgsLoading } = useMembershipPackages();
  const { data: serverPaymentInfo, isLoading: payLoading } = usePaymentInfo();

  const updatePackages = useUpdatePackages();
  const resetPackages = useResetPackages();

  const [tab, setTab] = useState<VipTab>('packages');
  const [resetOpen, setResetOpen] = useState(false);
  const [packages, setPackages] = useState<EditablePackage[]>([]);

  useEffect(() => {
    if (serverPackages.length > 0) {
      setPackages(toEditablePackages(serverPackages));
    }
  }, [serverPackages]);

  const showSkeleton = useDelayedFallback(
    (pkgsLoading || payLoading) && serverPackages.length === 0,
    180
  );

  const updateField = (index: number, field: keyof EditablePackage, val: unknown) =>
    setPackages((prev) => prev.map((pkg, idx) => (idx === index ? { ...pkg, [field]: val } : pkg)));

  const updateNumericField = (
    index: number,
    field: 'priceVND' | 'durationDays' | 'originalCost',
    raw: string
  ) => {
    if (raw === '') {
      updateField(index, field, '');
      return;
    }
    const parsed = Math.floor(Number(raw));
    if (Number.isNaN(parsed) || parsed < 0) return;
    setPackages((prev) =>
      prev.map((pkg, idx) =>
        idx === index
          ? {
              ...pkg,
              [field]: parsed,
              ...(field === 'priceVND' ? { amount: parsed } : {}),
            }
          : pkg
      )
    );
  };

  const addPackage = () => {
    if (packages.length >= 20) {
      toast.error('Tối đa 20 gói VIP trong hệ thống');
      return;
    }
    const existingIds = new Set(packages.map((p) => p.id.toUpperCase()));
    let seq = packages.length + 1;
    let nextId = `VIP_CUSTOM_${seq}`;
    while (existingIds.has(nextId)) {
      seq += 1;
      nextId = `VIP_CUSTOM_${seq}`;
    }
    setPackages((prev) => [
      ...prev,
      {
        id: nextId,
        name: `Gói VIP Mới ${seq}`,
        priceVND: 99000,
        amount: 99000,
        durationDays: 60,
        originalCost: 0,
        discount: '',
        description: 'Gói hội viên VIP tùy chỉnh',
        features: ['vip_audio', 'unlimited_import', 'yt_sync', 'vip_badge'],
        ytSyncLimit: 1000,
        perks: ['Mở khóa 100% truyện độc quyền VIP'],
        isNew: true,
      },
    ]);
  };

  const togglePackageFeature = (pkgIndex: number, key: VIPFeatureKey) => {
    setPackages((prev) =>
      prev.map((pkg, idx) => {
        if (idx !== pkgIndex) return pkg;
        const curr = Array.isArray(pkg.features) ? pkg.features : [];
        const has = curr.includes(key);
        const nextFeatures = has ? curr.filter((k) => k !== key) : [...curr, key];
        let nextLimit = typeof pkg.ytSyncLimit === 'number' ? pkg.ytSyncLimit : 1000;
        if (key === 'yt_sync') {
          nextLimit = has ? 0 : (nextLimit <= 0 && nextLimit !== -1 ? 1000 : nextLimit);
        }
        return { ...pkg, features: nextFeatures, ytSyncLimit: nextLimit };
      })
    );
  };

  const removePackage = (index: number) => {
    if (packages.length <= 1) {
      toast.error('Phải có ít nhất 1 gói VIP trong hệ thống');
      return;
    }
    setPackages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updatePerk = (pkgIndex: number, perkIndex: number, val: string) =>
    setPackages((prev) =>
      prev.map((pkg, i) =>
        i === pkgIndex
          ? { ...pkg, perks: (pkg.perks || []).map((p, j) => (j === perkIndex ? val : p)) }
          : pkg
      )
    );

  const addPerk = (pkgIndex: number) => {
    const currentCount = packages[pkgIndex]?.perks?.length || 0;
    if (currentCount >= 20) {
      toast.error('Mỗi gói chỉ được tối đa 20 đặc quyền');
      return;
    }
    setPackages((prev) =>
      prev.map((pkg, i) =>
        i === pkgIndex ? { ...pkg, perks: [...(pkg.perks || []), ''] } : pkg
      )
    );
  };

  const removePerk = (pkgIndex: number, perkIndex: number) =>
    setPackages((prev) =>
      prev.map((pkg, i) =>
        i === pkgIndex
          ? { ...pkg, perks: (pkg.perks || []).filter((_, j) => j !== perkIndex) }
          : pkg
      )
    );

  const savePackages = async () => {
    if (packages.length === 0) {
      toast.error('Danh sách gói VIP không được để trống');
      return;
    }
    if (packages.length > 20) {
      toast.error('Tối đa 20 gói VIP trong hệ thống');
      return;
    }

    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const sanitized: MembershipPackage[] = [];

    for (let i = 0; i < packages.length; i++) {
      const p = packages[i];
      const cleanId = (p.id || '').trim().toUpperCase();
      const cleanName = (p.name || '').trim();
      const cleanDesc = (p.description || '').trim();
      const cleanDiscount = (p.discount || '').trim();
      const price = p.priceVND === '' ? 0 : Number(p.priceVND) || 0;
      const days = p.durationDays === '' ? 0 : Number(p.durationDays) || 0;
      const orig = p.originalCost === '' ? 0 : Number(p.originalCost) || 0;

      if (!PACKAGE_ID_REGEX.test(cleanId)) {
        toast.error(`Mã gói thứ ${i + 1} chỉ được gồm 2–30 ký tự A-Z, 0-9, '_' hoặc '-'`);
        return;
      }
      if (cleanName.length < 2 || cleanName.length > 100) {
        toast.error(`Tên gói "${cleanId}" phải từ 2 đến 100 ký tự`);
        return;
      }
      if (seenIds.has(cleanId)) {
        toast.error(`Mã gói "${cleanId}" bị trùng`);
        return;
      }
      if (seenNames.has(cleanName.toLowerCase())) {
        toast.error(`Tên gói "${cleanName}" bị trùng`);
        return;
      }
      seenIds.add(cleanId);
      seenNames.add(cleanName.toLowerCase());

      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        toast.error(`Gói "${cleanName}" phải có thời hạn từ 1 đến 3.650 ngày`);
        return;
      }
      if (!Number.isInteger(price) || price < 2000 || price > 100_000_000) {
        toast.error(`Gói "${cleanName}" phải có giá từ 2.000đ đến 100.000.000đ`);
        return;
      }
      if (!Number.isInteger(orig) || orig < 0 || orig > 500_000_000) {
        toast.error(`Giá gốc của gói "${cleanName}" không hợp lệ`);
        return;
      }
      if (orig > 0 && orig < price) {
        toast.error(`Giá gốc của gói "${cleanName}" không được nhỏ hơn giá bán`);
        return;
      }
      if (cleanDesc.length > 300) {
        toast.error(`Mô tả của gói "${cleanName}" tối đa 300 ký tự`);
        return;
      }
      if (cleanDiscount.length > 80) {
        toast.error(`Nhãn ưu đãi của gói "${cleanName}" tối đa 80 ký tự`);
        return;
      }

      const cleanPerks = (p.perks || []).map((x) => x.trim()).filter(Boolean);
      if (cleanPerks.some((x) => x.length > 200)) {
        toast.error(`Mỗi đặc quyền của gói "${cleanName}" tối đa 200 ký tự`);
        return;
      }

      const cleanFeatures = Array.isArray(p.features) ? p.features : [];
      const hasYtSync = cleanFeatures.includes('yt_sync');
      const ytSyncLimit = hasYtSync
        ? typeof p.ytSyncLimit === 'number'
          ? p.ytSyncLimit
          : 1000
        : 0;

      sanitized.push({
        id: cleanId,
        name: cleanName,
        priceVND: price,
        amount: price,
        durationDays: days,
        originalCost: orig,
        discount: cleanDiscount,
        description: cleanDesc,
        perks: cleanPerks,
        features: cleanFeatures,
        ytSyncLimit,
      });
    }

    try {
      await updatePackages.mutateAsync(sanitized);
      toast.success('Đã lưu cấu hình gói VIP');
    } catch (err) {
      toast.error(errMessage(err, 'Không thể lưu gói VIP'));
    }
  };

  const confirmReset = async () => {
    try {
      await resetPackages.mutateAsync();
      toast.success('Đã khôi phục gói mặc định');
      return true;
    } catch (err) {
      toast.error(errMessage(err, 'Không thể khôi phục mặc định'));
      return false;
    }
  };

  if (showSkeleton) {
    return (
      <AdminPage active="vip">
        <AdminVipSkeleton />
      </AdminPage>
    );
  }

  const payosActive = Boolean(serverPaymentInfo?.payosConfigured);

  return (
    <AdminPage active="vip">
      <PageTitle
        title="Gói VIP"
        action={
          tab === 'packages' ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={addPackage}
                className="btn-comic text-xs py-2 px-2.5 min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Thêm gói</span>
              </button>
              <button
                type="button"
                onClick={() => setResetOpen(true)}
                disabled={resetPackages.isPending}
                aria-label="Khôi phục mặc định"
                className="btn-comic text-xs py-2 px-2.5 min-h-[40px]"
              >
                <RotateCcw className="w-4 h-4" />
                <span className="hidden sm:inline">Mặc định</span>
              </button>
              <button
                type="button"
                onClick={savePackages}
                disabled={updatePackages.isPending}
                className="btn-comic btn-comic-yellow text-xs py-2 px-3 min-h-[40px]"
              >
                <Save className="w-4 h-4" />
                <span>{updatePackages.isPending ? 'Đang lưu...' : 'Lưu'}</span>
              </button>
            </div>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] max-w-md">
        <button
          type="button"
          onClick={() => setTab('packages')}
          className={cn(
            'py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]',
            tab === 'packages'
              ? 'bg-[#FFE600] text-[#111113] border-2 border-[#111113]'
              : 'text-[var(--ink-secondary)]'
          )}
        >
          <Tag className="w-4 h-4" /> Bảng giá ({packages.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('bank')}
          className={cn(
            'py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]',
            tab === 'bank'
              ? 'bg-[#FFE600] text-[#111113] border-2 border-[#111113]'
              : 'text-[var(--ink-secondary)]'
          )}
        >
          <Landmark className="w-4 h-4" /> PayOS (Chỉ xem)
        </button>
      </div>

      {tab === 'packages' ? (
        <div className="flex flex-col gap-4">
          {packages.map((pkg, pIdx) => {
            const displayPrice = pkg.priceVND === '' ? 0 : Number(pkg.priceVND) || 0;
            return (
              <div key={`${pIdx}-${pkg.isNew ? 'new' : pkg.id}`} className="card-comic p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-ink)]/25">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="badge-comic badge-comic-yellow text-[10px] font-black shrink-0">
                      {pkg.id || 'MÃ GÓI'}
                    </span>
                    <span className="font-extrabold text-sm text-[var(--ink-primary)] truncate">
                      {pkg.name || 'Gói chưa đặt tên'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-black text-sm text-[#E63946]">
                      {formatVND(displayPrice)}
                    </span>
                    {packages.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removePackage(pIdx)}
                        aria-label={`Xóa gói ${pkg.name || pkg.id}`}
                        className="w-8 h-8 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] flex items-center justify-center text-[#E63946] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="Mã gói (A-Z, 0-9, _)">
                    <input
                      type="text"
                      value={pkg.id}
                      maxLength={30}
                      onChange={(e) =>
                        updateField(
                          pIdx,
                          'id',
                          e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                        )
                      }
                      className="input-comic text-sm font-mono font-bold min-h-[42px]"
                    />
                  </Field>
                  <Field label="Tên gói">
                    <input
                      type="text"
                      value={pkg.name}
                      maxLength={100}
                      onChange={(e) => updateField(pIdx, 'name', e.target.value)}
                      className="input-comic text-sm font-bold min-h-[42px]"
                    />
                  </Field>
                  <Field label="Giá bán (VNĐ, tối thiểu 2.000đ)">
                    <input
                      type="number"
                      min={2000}
                      max={100000000}
                      value={pkg.priceVND}
                      onChange={(e) => updateNumericField(pIdx, 'priceVND', e.target.value)}
                      className="input-comic text-sm font-mono font-bold min-h-[42px]"
                    />
                  </Field>
                  <Field label="Thời hạn (1–3.650 ngày)">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={pkg.durationDays}
                      onChange={(e) => updateNumericField(pIdx, 'durationDays', e.target.value)}
                      className="input-comic text-sm font-mono font-bold min-h-[42px]"
                    />
                  </Field>
                  <Field label="Giá gốc (VNĐ, 0 nếu không giảm)">
                    <input
                      type="number"
                      min={0}
                      max={500000000}
                      value={pkg.originalCost}
                      onChange={(e) => updateNumericField(pIdx, 'originalCost', e.target.value)}
                      className="input-comic text-sm font-mono font-bold min-h-[42px]"
                    />
                  </Field>
                  <Field label="Nhãn ưu đãi">
                    <input
                      type="text"
                      value={pkg.discount || ''}
                      maxLength={80}
                      onChange={(e) => updateField(pIdx, 'discount', e.target.value)}
                      className="input-comic text-sm font-bold min-h-[42px]"
                    />
                  </Field>
                  <div className="md:col-span-3">
                    <Field label="Mô tả">
                      <input
                        type="text"
                        value={pkg.description}
                        maxLength={300}
                        onChange={(e) => updateField(pIdx, 'description', e.target.value)}
                        className="input-comic text-sm min-h-[42px]"
                      />
                    </Field>
                  </div>
                </div>

                {/* Executable RBAC Feature Tags & YouTube Sync Quota */}
                <div className="flex flex-col gap-2.5 pt-2 border-t border-[var(--border-ink)]/20">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-extrabold uppercase text-[var(--ink-secondary)]">
                      Thẻ quyền lợi thực thi (RBAC)
                    </span>
                    <span className="text-[10px] font-semibold text-[var(--ink-muted)]">
                      Gắn thẻ nào → gói có quyền thực tế đó ngay lập tức
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {VIP_FEATURE_CATALOG.map((feat) => {
                      const active = (pkg.features || []).includes(feat.key);
                      return (
                        <button
                          key={feat.key}
                          type="button"
                          data-testid={`pkg-${pIdx}-feature-${feat.key}`}
                          aria-pressed={active}
                          onClick={() => togglePackageFeature(pIdx, feat.key)}
                          title={feat.description}
                          className={cn(
                            'badge-comic text-[11px] py-1 px-2.5 font-extrabold cursor-pointer inline-flex items-center gap-1 transition-all',
                            active
                              ? 'badge-comic-teal'
                              : 'badge-comic-white opacity-65 hover:opacity-100'
                          )}
                        >
                          {active && <Check className="w-3 h-3" strokeWidth={3} />}
                          <span>{feat.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {(pkg.features || []).includes('yt_sync') && (
                    <div className="card-comic-sm p-2.5 bg-[var(--surface-elevated)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2">
                        <Youtube className="w-4 h-4 text-[#E63946] shrink-0" />
                        <div className="flex flex-col">
                          <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                            Giới hạn lượt đồng bộ YouTube
                          </span>
                          <span className="text-[10px] font-semibold text-[var(--ink-muted)]">
                            Ví dụ: 1 tháng = 1.000 · 3 tháng = 5.000 · 1 năm = Không giới hạn
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-xs font-extrabold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pkg.ytSyncLimit === -1}
                            onChange={(e) =>
                              updateField(pIdx, 'ytSyncLimit', e.target.checked ? -1 : 1000)
                            }
                            className="w-4 h-4 accent-[#2A9D8F]"
                          />
                          <InfinityIcon className="w-3.5 h-3.5 text-[#2A9D8F]" />
                          <span>Không giới hạn</span>
                        </label>
                        {pkg.ytSyncLimit !== -1 && (
                          <input
                            type="number"
                            min={0}
                            max={1000000}
                            value={pkg.ytSyncLimit ?? 1000}
                            onChange={(e) =>
                              updateField(
                                pIdx,
                                'ytSyncLimit',
                                Math.max(0, Math.min(1000000, parseInt(e.target.value, 10) || 0))
                              )
                            }
                            aria-label="Số lượt đồng bộ YouTube"
                            className="input-comic text-xs font-mono font-black w-28 py-1.5 px-2.5 text-right"
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border-ink)]/20">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase text-[var(--ink-secondary)]">
                      Đặc quyền ({pkg.perks?.length || 0}/20)
                    </span>
                    <button
                      type="button"
                      onClick={() => addPerk(pIdx)}
                      className="btn-comic text-xs py-1 px-2.5 min-h-[34px]"
                    >
                      <Plus className="w-3.5 h-3.5" /> Thêm
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {(pkg.perks || []).map((perk, perkIdx) => (
                      <div key={perkIdx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={perk}
                          maxLength={200}
                          onChange={(e) => updatePerk(pIdx, perkIdx, e.target.value)}
                          className="input-comic text-xs py-2 flex-1 min-h-[40px]"
                        />
                        <button
                          type="button"
                          onClick={() => removePerk(pIdx, perkIdx)}
                          aria-label="Xóa đặc quyền"
                          className="w-10 h-10 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] flex items-center justify-center text-[#E63946] shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card-comic p-4 flex flex-col gap-3.5 max-w-2xl" data-testid="admin-payos-readonly-panel">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2A9D8F]" strokeWidth={2.5} />
              <span className="font-extrabold text-sm uppercase text-[var(--ink-primary)]">
                Thông Tin Ngân Hàng &amp; PayOS
              </span>
            </div>
            <span
              className={cn(
                'badge-comic text-[10px] font-black',
                payosActive ? 'badge-comic-teal' : 'badge-comic-yellow'
              )}
            >
              {payosActive ? 'PAYOS ĐANG HOẠT ĐỘNG' : 'CHẾ ĐỘ DEV (KHÔNG PHẢI PAYOS LIVE)'}
            </span>
          </div>

          <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex items-start gap-2.5 text-xs font-semibold text-[var(--ink-primary)]">
            <Lock className="w-4 h-4 text-[#E63946] shrink-0 mt-0.5" strokeWidth={2.5} />
            <span className="leading-relaxed">
              Ngân hàng và số tài khoản thanh toán thuộc quyền quản lý của cổng <strong>payOS</strong> (cấu hình trên PayOS Merchant Dashboard / biến môi trường máy chủ) nên <strong>không thể chỉnh sửa</strong> tại trang quản trị.
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Ngân hàng (PayOS)">
              <input
                type="text"
                value={
                  payosActive
                    ? 'Tự động theo ngân hàng liên kết payOS'
                    : serverPaymentInfo?.bankName || 'MB Bank (Quân Đội)'
                }
                readOnly
                disabled
                className="input-comic text-sm font-bold min-h-[44px] opacity-75 cursor-not-allowed"
              />
            </Field>
            <Field label="Số tài khoản (PayOS)">
              <input
                type="text"
                value={
                  payosActive
                    ? 'Tài khoản ảo (VA) do payOS cấp theo từng đơn'
                    : serverPaymentInfo?.accountNumber || '0987654321'
                }
                readOnly
                disabled
                className="input-comic text-sm font-mono font-bold min-h-[44px] opacity-75 cursor-not-allowed"
              />
            </Field>
            <Field label="Chủ tài khoản (PayOS)">
              <input
                type="text"
                value={
                  payosActive
                    ? 'Theo tài khoản Merchant payOS'
                    : serverPaymentInfo?.accountName || 'COMIC AUDIO HUB'
                }
                readOnly
                disabled
                className="input-comic text-sm font-bold uppercase min-h-[44px] opacity-75 cursor-not-allowed"
              />
            </Field>
            <Field label="Thời hạn mỗi đơn QR">
              <input
                type="text"
                value="15 phút (tự hủy nếu chưa thanh toán)"
                readOnly
                disabled
                className="input-comic text-sm font-mono font-bold min-h-[44px] opacity-75 cursor-not-allowed"
              />
            </Field>
          </div>
        </div>
      )}

      <Modal
        isOpen={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Khôi phục gói mặc định"
        confirmText="Khôi phục"
        isDanger
        size="sm"
        onConfirm={confirmReset}
      >
        <p className="text-sm font-semibold">
          Toàn bộ bảng giá và đặc quyền gói VIP sẽ quay về cấu hình mặc định.
        </p>
      </Modal>
    </AdminPage>
  );
};
