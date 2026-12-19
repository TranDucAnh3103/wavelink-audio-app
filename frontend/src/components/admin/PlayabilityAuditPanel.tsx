'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Play,
  ShieldAlert,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/services/api';
import { toast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { cn } from '@/lib/utils';
import { errMessage } from '@/lib/adminFormat';
import type { AuditPlayabilityFailedItem, AuditPlayabilityResponse } from '@/types/admin';

interface PlayabilityAuditPanelProps {
  isOpen: boolean;
  counts?: Record<string, number>;
  onClose: () => void;
  onHideOrShow: (ids: number[], action: 'hide' | 'show') => Promise<boolean>;
  onDeleteIds: (ids: number[]) => Promise<boolean>;
  onAfterAudit: () => void;
}

type AuditScope = 'all' | 'active' | 'unchecked' | 'failed';
type AuditMode = 'fast' | 'deep';

interface PartStatus {
  checked: number;
  ok: number;
  failed: number;
  inconclusive: number;
}

const REASON_META: Record<string, { label: string; badgeClass: string }> = {
  MEMBERS_ONLY: {
    label: 'Khóa hội viên',
    badgeClass: 'badge-comic-purple',
  },
  DELETED_OR_LOST: {
    label: 'Bị xóa / Mất kênh',
    badgeClass: 'badge-comic-red',
  },
  PRIVATE: {
    label: 'Riêng tư',
    badgeClass: 'badge-comic-red',
  },
  RESTRICTED: {
    label: 'Bị giới hạn',
    badgeClass: 'badge-comic-yellow text-[#111113]',
  },
  STREAM_FAILED: {
    label: 'Lỗi luồng',
    badgeClass: 'badge-comic-red',
  },
};

function getReasonMeta(code: string) {
  return (
    REASON_META[code] || {
      label: 'Lỗi phát',
      badgeClass: 'badge-comic-red',
    }
  );
}

export const PlayabilityAuditPanel: React.FC<PlayabilityAuditPanelProps> = ({
  isOpen,
  counts,
  onClose,
  onHideOrShow,
  onDeleteIds,
  onAfterAudit,
}) => {
  const [scope, setScope] = useState<AuditScope>('all');
  const [partSize, setPartSize] = useState<number>(25);
  const [mode, setMode] = useState<AuditMode>('fast');

  const [knownTotalAudios, setKnownTotalAudios] = useState<number | null>(null);
  const [partResults, setPartResults] = useState<Record<number, PartStatus>>({});
  const [failedMap, setFailedMap] = useState<Record<number, AuditPlayabilityFailedItem>>({});
  const [runningPart, setRunningPart] = useState<number | null>(null);
  const [isScanningAll, setIsScanningAll] = useState(false);
  const stopScanRef = useRef(false);

  const [reasonFilter, setReasonFilter] = useState<string>('ALL');
  const [selectedFailedIds, setSelectedFailedIds] = useState<Set<number>>(new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<number[] | null>(null);

  const estimatedTotal = useMemo(() => {
    if (knownTotalAudios !== null) return knownTotalAudios;
    if (!counts) return 0;
    if (scope === 'active') return counts.active ?? 0;
    if (scope === 'failed') return counts.failed ?? 0;
    return counts.all ?? 0;
  }, [knownTotalAudios, counts, scope]);

  const totalParts = useMemo(() => {
    if (estimatedTotal <= 0) return 1;
    return Math.max(1, Math.ceil(estimatedTotal / partSize));
  }, [estimatedTotal, partSize]);

  const partNumbers = useMemo(
    () => Array.from({ length: totalParts }, (_, i) => i + 1),
    [totalParts]
  );

  const failedList = useMemo(
    () => Object.values(failedMap).sort((a, b) => a.part - b.part || a.id - b.id),
    [failedMap]
  );
  const actionableSelectedIds = failedList.filter((item) => selectedFailedIds.has(item.id)).map((item) => item.id);

  const reasonCounts = useMemo(() => {
    const map: Record<string, number> = { ALL: failedList.length };
    for (const item of failedList) {
      map[item.reasonCode] = (map[item.reasonCode] || 0) + 1;
    }
    return map;
  }, [failedList]);

  const visibleFailedList = useMemo(() => {
    if (reasonFilter === 'ALL') return failedList;
    return failedList.filter((item) => item.reasonCode === reasonFilter);
  }, [failedList, reasonFilter]);

  if (!isOpen) return null;

  const resetProgress = (nextScope?: AuditScope, nextSize?: number) => {
    stopScanRef.current = true;
    setIsScanningAll(false);
    setRunningPart(null);
    setKnownTotalAudios(null);
    setPartResults({});
    setFailedMap({});
    setSelectedFailedIds(new Set());
    setReasonFilter('ALL');
    if (nextScope !== undefined) setScope(nextScope);
    if (nextSize !== undefined) setPartSize(nextSize);
  };

  const applyChunkResponse = (res: AuditPlayabilityResponse, updateTotal: boolean) => {
    if (updateTotal) setKnownTotalAudios(res.totalAudios);
    setPartResults((prev) => ({
      ...prev,
      [res.part]: {
        checked: res.checked,
        ok: res.ok,
        failed: res.failed,
        inconclusive: res.inconclusive ?? 0,
      },
    }));

    setFailedMap((prev) => {
      const next = { ...prev };
      // Clear stale items previously recorded for this exact part
      for (const key of Object.keys(next)) {
        if (next[Number(key)]?.part === res.part) {
          delete next[Number(key)];
        }
      }
      for (const item of res.failedItems || []) {
        next[item.id] = item;
      }
      return next;
    });
  };

  const runSinglePart = async (part: number, afterId?: number): Promise<AuditPlayabilityResponse | null> => {
    setRunningPart(part);
    try {
      const res = await api.admin.auditPlayability({
        part,
        partSize,
        scope,
        mode,
        ...(afterId !== undefined && { afterId }),
      });
      applyChunkResponse(res, afterId === undefined || part === 1);
      onAfterAudit();
      return res;
    } catch (err) {
      toast.error(errMessage(err, `Lỗi khi kiểm tra Phần ${part}`));
      return null;
    } finally {
      setRunningPart(null);
    }
  };

  const handleCheckPartClick = async (part: number) => {
    if (runningPart !== null || isScanningAll) return;
    const res = await runSinglePart(part);
    if (res) {
      toast.success(
        `Phần ${res.part}: ${res.ok} phát tốt, ${res.failed} lỗi, ${res.inconclusive ?? 0} chưa xác minh`
      );
    }
  };

  const handleCheckNextPart = async () => {
    if (runningPart !== null || isScanningAll) return;
    const nextUnchecked = partNumbers.find((p) => !partResults[p]) ?? 1;
    const res = await runSinglePart(nextUnchecked);
    if (res) {
      toast.success(
        `Phần ${res.part}/${Math.max(1, res.totalParts)}: ${res.ok} tốt, ${res.failed} lỗi, ${res.inconclusive ?? 0} chưa xác minh`
      );
    }
  };

  const handleScanAllParts = async () => {
    if (runningPart !== null || isScanningAll) return;
    stopScanRef.current = false;
    setIsScanningAll(true);
    setPartResults({});
    setFailedMap({});
    setSelectedFailedIds(new Set());
    let currentPart = 1;
    let totalFoundFailed = 0;
    let totalInconclusive = 0;
    let afterId: number | undefined = 0;

    try {
      while (!stopScanRef.current) {
        const res = await runSinglePart(currentPart, afterId);
        if (!res) return;
        totalFoundFailed += res.failed;
        totalInconclusive += res.inconclusive ?? 0;
        if (res.nextAfterId === null || res.checked === 0) {
          break;
        }
        if (res.nextAfterId === undefined && currentPart >= res.totalParts) break;
        afterId = res.nextAfterId;
        currentPart += 1;
      }
      if (!stopScanRef.current) {
        toast.success(`Hoàn tất quét: ${totalFoundFailed} audio lỗi, ${totalInconclusive} chưa xác minh`);
      } else {
        toast.info('Đã dừng quét theo yêu cầu');
      }
    } finally {
      setIsScanningAll(false);
    }
  };

  const handleStopScan = () => {
    stopScanRef.current = true;
  };

  const toggleFailedSelect = (id: number) => {
    setSelectedFailedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = visibleFailedList.map((i) => i.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedFailedIds.has(id));
    setSelectedFailedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleHideOrShow = async (ids: number[], action: 'hide' | 'show') => {
    if (ids.length === 0) return;
    const ok = await onHideOrShow(ids, action);
    if (ok) {
      const nextStatus = action === 'hide' ? 'HIDDEN' : 'ACTIVE';
      setFailedMap((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          if (next[id]) {
            next[id] = { ...next[id], status: nextStatus };
          }
        }
        return next;
      });
      setSelectedFailedIds(new Set());
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteIds || confirmDeleteIds.length === 0) return false;
    const ok = await onDeleteIds(confirmDeleteIds);
    if (ok) {
      setFailedMap((prev) => {
        const next = { ...prev };
        for (const id of confirmDeleteIds) {
          delete next[id];
        }
        return next;
      });
      setSelectedFailedIds((prev) => {
        const next = new Set(prev);
        for (const id of confirmDeleteIds) {
          next.delete(id);
        }
        return next;
      });
      setConfirmDeleteIds(null);
      return true;
    }
    return false;
  };

  const checkedPartCount = Object.keys(partResults).length;
  const activeFailedIds = visibleFailedList.filter((i) => i.status !== 'HIDDEN').map((i) => i.id);

  return (
    <section
      data-testid="playability-audit-panel"
      aria-label="Kiểm tra khả năng phát công khai theo từng phần"
      className="card-comic p-4 flex flex-col gap-3.5 bg-[var(--surface-card)]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-[var(--border-ink)]/20">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert className="w-5 h-5 text-[#E63946] shrink-0" strokeWidth={2.5} />
          <div className="min-w-0">
            <h2 className="font-comic font-black text-sm uppercase text-[var(--ink-primary)]">
              Kiểm tra audio lỗi phát theo phần
            </h2>
            <p className="text-xs font-semibold text-[var(--ink-muted)]">
              Phát hiện video khóa hội viên, video bị xóa/mất kênh YouTube, riêng tư hoặc lỗi luồng phát trên WaveLink.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bảng kiểm tra lỗi phát"
          className="btn-comic w-9 h-9 p-0 justify-center shrink-0 focus-visible:ring-2 focus-visible:ring-[#3A86FF]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Config controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs font-bold text-[var(--ink-secondary)]">
          <span>Phạm vi kiểm tra</span>
          <select
            value={scope}
            disabled={isScanningAll || runningPart !== null}
            onChange={(e) => resetProgress(e.target.value as AuditScope, undefined)}
            aria-label="Phạm vi kiểm tra"
            className="input-comic text-xs font-bold min-h-[40px] cursor-pointer"
          >
            <option value="all">Tất cả kho ({counts?.all ?? estimatedTotal})</option>
            <option value="active">Đang hiện ({counts?.active ?? 0})</option>
            <option value="unchecked">Chưa kiểm tra</option>
            <option value="failed">Chỉ audio đang lỗi ({counts?.failed ?? 0})</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-[var(--ink-secondary)]">
          <span>Số audio mỗi phần</span>
          <select
            value={partSize}
            disabled={isScanningAll || runningPart !== null}
            onChange={(e) => resetProgress(undefined, Number(e.target.value))}
            aria-label="Số audio mỗi phần"
            className="input-comic text-xs font-bold min-h-[40px] cursor-pointer"
          >
            <option value={20}>20 audio / phần</option>
            <option value={25}>25 audio / phần</option>
            <option value={30}>30 audio / phần</option>
            <option value={50}>50 audio / phần</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-[var(--ink-secondary)]">
          <span>Mức độ kiểm tra</span>
          <select
            value={mode}
            disabled={isScanningAll || runningPart !== null}
            onChange={(e) => setMode(e.target.value as AuditMode)}
            aria-label="Mức độ kiểm tra"
            className="input-comic text-xs font-bold min-h-[40px] cursor-pointer"
          >
            <option value="fast">Nhanh (YouTube Innertube + oEmbed)</option>
            <option value="deep">Chuyên sâu (Kèm trích xuất luồng phát)</option>
          </select>
        </label>
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="audit-next-part-btn"
          disabled={isScanningAll || runningPart !== null}
          onClick={handleCheckNextPart}
          className="btn-comic btn-comic-yellow text-xs py-2 px-3 min-h-[40px] font-black disabled:opacity-60"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>
            {runningPart !== null && !isScanningAll
              ? `Đang kiểm tra Phần ${runningPart}...`
              : 'Kiểm tra phần tiếp theo'}
          </span>
        </button>

        {!isScanningAll ? (
          <button
            type="button"
            data-testid="audit-scan-all-btn"
            disabled={runningPart !== null}
            onClick={handleScanAllParts}
            className="btn-comic btn-comic-teal text-xs py-2 px-3 min-h-[40px] font-black disabled:opacity-60"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Quét lần lượt tất cả ({totalParts} phần)</span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="audit-stop-scan-btn"
            onClick={handleStopScan}
            className="btn-comic btn-comic-red text-xs py-2 px-3 min-h-[40px] font-black"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Dừng quét (Đang ở Phần {runningPart ?? 1}/{totalParts})</span>
          </button>
        )}

        <span className="text-xs font-bold text-[var(--ink-muted)] ml-auto tabular-nums">
          Đã quét {checkedPartCount}/{totalParts} phần · Phát hiện {failedList.length} lỗi
        </span>
      </div>

      {/* Chunk / Part chips */}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-extrabold text-[var(--ink-secondary)]">
          Chọn từng phần để kiểm tra ({estimatedTotal} audio chia thành {totalParts} phần):
        </span>
        <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto py-0.5">
          {partNumbers.map((p) => {
            const st = partResults[p];
            const isBusy = runningPart === p;
            const startIdx = (p - 1) * partSize + 1;
            const endIdx = estimatedTotal > 0 ? Math.min(estimatedTotal, p * partSize) : p * partSize;
            const chipTone = isBusy
              ? 'btn-comic-yellow'
              : st
                ? st.failed > 0
                  ? 'btn-comic-red'
                  : st.inconclusive > 0
                    ? 'btn-comic-yellow'
                    : 'btn-comic-teal'
                : '';

            return (
              <button
                key={p}
                type="button"
                data-testid={`audit-part-btn-${p}`}
                disabled={isScanningAll || runningPart !== null}
                onClick={() => handleCheckPartClick(p)}
                title={`Kiểm tra Phần ${p} (audio ${startIdx}–${endIdx})`}
                className={cn(
                  'btn-comic text-[11px] py-1 px-2.5 min-h-[36px] font-extrabold tabular-nums disabled:opacity-70',
                  chipTone
                )}
              >
                <span>
                  P{p} ({startIdx}–{endIdx})
                </span>
                {isBusy && <span>…</span>}
                {!isBusy && st && st.failed === 0 && st.inconclusive === 0 && (
                  <span className="inline-flex items-center gap-0.5">
                    <CheckCircle2 className="w-3 h-3" /> OK
                  </span>
                )}
                {!isBusy && st && st.failed > 0 && (
                  <span className="inline-flex items-center gap-0.5">
                    <AlertTriangle className="w-3 h-3" /> {st.failed} lỗi
                  </span>
                )}
                {!isBusy && st && st.inconclusive > 0 && (
                  <span>{st.inconclusive} chưa xác minh</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Failed list section */}
      {failedList.length > 0 && (
        <div
          data-testid="audit-failed-list"
          className="flex flex-col gap-2.5 pt-2 border-t border-[var(--border-ink)]/20"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-comic font-black text-xs uppercase text-[#E63946] flex items-center gap-1.5">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>Danh sách audio lỗi xem ({failedList.length})</span>
            </h3>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeFailedIds.length > 0 && (
                <button
                  type="button"
                  data-testid="audit-hide-all-failed-btn"
                  onClick={() => handleHideOrShow(activeFailedIds, 'hide')}
                  className="btn-comic text-xs py-1.5 px-2.5 min-h-[36px]"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Ẩn tất cả đang hiện ({activeFailedIds.length})</span>
                </button>
              )}
              {actionableSelectedIds.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleHideOrShow(actionableSelectedIds, 'hide')}
                    className="btn-comic text-xs py-1.5 px-2.5 min-h-[36px]"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Ẩn đã chọn ({actionableSelectedIds.length})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="audit-delete-selected-btn"
                    onClick={() => setConfirmDeleteIds(actionableSelectedIds)}
                    className="btn-comic btn-comic-red text-xs py-1.5 px-2.5 min-h-[36px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa đã chọn ({actionableSelectedIds.length})</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Reason filter chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'ALL', label: 'Tất cả lỗi' },
              { key: 'MEMBERS_ONLY', label: 'Khóa hội viên' },
              { key: 'DELETED_OR_LOST', label: 'Bị xóa / Mất kênh' },
              { key: 'PRIVATE', label: 'Riêng tư' },
              { key: 'RESTRICTED', label: 'Bị giới hạn' },
              { key: 'STREAM_FAILED', label: 'Lỗi luồng' },
            ]
              .filter((r) => r.key === 'ALL' || (reasonCounts[r.key] || 0) > 0)
              .map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setReasonFilter(r.key)}
                  className={cn(
                    'btn-comic text-[11px] py-1 px-2.5 min-h-[34px]',
                    reasonFilter === r.key && 'btn-comic-yellow'
                  )}
                >
                  <span>{r.label}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {reasonCounts[r.key] || 0}
                  </span>
                </button>
              ))}

            <button
              type="button"
              onClick={toggleSelectAllVisible}
              className="btn-comic text-[11px] py-1 px-2.5 min-h-[34px] ml-auto"
            >
              {visibleFailedList.length > 0 &&
              visibleFailedList.every((i) => selectedFailedIds.has(i.id))
                ? 'Bỏ chọn hết'
                : 'Chọn tất cả danh sách'}
            </button>
          </div>

          {/* Failed rows */}
          <div className="flex flex-col gap-2 max-h-96 overflow-y-auto pr-0.5">
            {visibleFailedList.map((item) => {
              const meta = getReasonMeta(item.reasonCode);
              const isHidden = item.status === 'HIDDEN';
              return (
                <div
                  key={item.id}
                  data-testid={`audit-failed-row-${item.id}`}
                  className={cn(
                    'flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)]',
                    selectedFailedIds.has(item.id) && 'ring-2 ring-[#8338EC]'
                  )}
                >
                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedFailedIds.has(item.id)}
                      onChange={() => toggleFailedSelect(item.id)}
                      aria-label={`Chọn ${item.title}`}
                      className="w-5 h-5 accent-[#8338EC] shrink-0 mt-1 cursor-pointer"
                    />
                    <img
                      src={item.thumbnailUrl || '/wavelink-icon.png'}
                      alt=""
                      loading="lazy"
                      className="w-12 h-12 rounded-lg border-2 border-[var(--border-ink)] object-cover shrink-0 bg-[#111113]"
                    />
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={cn('badge-comic text-[10px] py-0 px-1.5 font-black', meta.badgeClass)}>
                          {item.reasonCode === 'MEMBERS_ONLY' ? (
                            <Lock className="w-2.5 h-2.5" />
                          ) : (
                            <AlertTriangle className="w-2.5 h-2.5" />
                          )}
                          {meta.label}
                        </span>
                        <span className="badge-comic badge-comic-white text-[10px] py-0 px-1.5 font-bold">
                          Phần {item.part}
                        </span>
                        {isHidden ? (
                          <span className="badge-comic badge-comic-white text-[10px] py-0 px-1.5">
                            Đã ẩn
                          </span>
                        ) : (
                          <span className="badge-comic badge-comic-yellow text-[10px] py-0 px-1.5 text-[#111113]">
                            Đang hiện
                          </span>
                        )}
                      </div>
                      <p className="font-extrabold text-xs text-[var(--ink-primary)] truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] font-semibold text-[var(--ink-muted)] truncate">
                        {item.author || 'Chưa rõ'} · ID: {item.youtubeVideoId}
                      </p>
                      <p className="text-[11px] font-bold text-[#E63946] dark:text-[#FCA5A5]">
                        {item.reason}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    <a
                      href={item.youtubeUrl || `https://www.youtube.com/watch?v=${item.youtubeVideoId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Mở ${item.title} trên YouTube`}
                      title="Kiểm tra trực tiếp trên YouTube"
                      className="btn-comic text-xs py-1.5 px-2.5 min-h-[38px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>YouTube</span>
                    </a>
                    <button
                      type="button"
                      data-testid={`audit-toggle-hide-${item.id}`}
                      onClick={() => handleHideOrShow([item.id], isHidden ? 'show' : 'hide')}
                      className="btn-comic text-xs py-1.5 px-2.5 min-h-[38px]"
                    >
                      {isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      <span>{isHidden ? 'Hiện' : 'Ẩn'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`audit-delete-${item.id}`}
                      onClick={() => setConfirmDeleteIds([item.id])}
                      aria-label={`Xóa ${item.title}`}
                      className="btn-comic btn-comic-red text-xs py-1.5 px-2.5 min-h-[38px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(confirmDeleteIds && confirmDeleteIds.length > 0)}
        onClose={() => setConfirmDeleteIds(null)}
        title="Xóa audio lỗi"
        confirmText="Xóa vĩnh viễn"
        isDanger
        size="sm"
        onConfirm={handleConfirmDelete}
      >
        <p className="text-sm font-semibold">
          Xóa {confirmDeleteIds?.length || 0} audio lỗi khỏi kho? Toàn bộ tập, tiến độ và lịch sử liên quan sẽ bị xóa vĩnh viễn.
        </p>
      </Modal>
    </section>
  );
};
