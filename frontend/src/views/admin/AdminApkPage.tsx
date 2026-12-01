'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Smartphone, Cpu, Save, RotateCcw, ExternalLink, AlertTriangle } from 'lucide-react';
import { api } from '@/services/api';
import { toast } from '@/components/ui/Toast';
import { APK_DOWNLOAD_LINKS } from '@/components/common/ApkDownloadCard';
import { useSiteStatusStore } from '@/stores/siteStatusStore';
import { errMessage } from '@/lib/adminFormat';
import type { ApkLinksConfig } from '@/types/admin';
import { AdminPage, Field, PageTitle, Spinner } from '@/components/admin/AdminUI';

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host);
  } catch {
    return false;
  }
}

function isDriveUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.hostname === 'drive.google.com' || parsed.hostname.endsWith('.drive.google.com');
  } catch {
    return false;
  }
}

export const AdminApkPage: React.FC = () => {
  const [arm64Url, setArm64Url] = useState<string>(APK_DOWNLOAD_LINKS.arm64.url);
  const [allCpuUrl, setAllCpuUrl] = useState<string>(APK_DOWNLOAD_LINKS.allCpu.url);
  const [defaultArm64Url, setDefaultArm64Url] = useState<string>(APK_DOWNLOAD_LINKS.arm64.url);
  const [defaultAllCpuUrl, setDefaultAllCpuUrl] = useState<string>(APK_DOWNLOAD_LINKS.allCpu.url);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadLinks = useCallback(() => {
    setLoading(true);
    api.admin
      .apkLinks()
      .then((res: ApkLinksConfig) => {
        const defArm = res.defaultArm64Url || APK_DOWNLOAD_LINKS.arm64.url;
        const defAll = res.defaultAllCpuUrl || APK_DOWNLOAD_LINKS.allCpu.url;
        setDefaultArm64Url(defArm);
        setDefaultAllCpuUrl(defAll);
        setArm64Url(res.apkArm64Url || defArm);
        setAllCpuUrl(res.apkAllCpuUrl || defAll);
      })
      .catch((err) => toast.error(errMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedArm64 = arm64Url.trim();
    const trimmedAllCpu = allCpuUrl.trim();

    if (!isValidHttpUrl(trimmedArm64)) {
      toast.error('Link APK arm64-v8a phải là URL http/https hợp lệ');
      return;
    }
    if (!isValidHttpUrl(trimmedAllCpu)) {
      toast.error('Link APK All CPU phải là URL http/https hợp lệ');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.admin.updateApkLinks({
        apkArm64Url: trimmedArm64,
        apkAllCpuUrl: trimmedAllCpu,
      });
      setArm64Url(updated.apkArm64Url);
      setAllCpuUrl(updated.apkAllCpuUrl);
      if (updated.defaultArm64Url) setDefaultArm64Url(updated.defaultArm64Url);
      if (updated.defaultAllCpuUrl) setDefaultAllCpuUrl(updated.defaultAllCpuUrl);

      useSiteStatusStore.getState().setSiteStatus({
        apkArm64Url: updated.apkArm64Url,
        apkAllCpuUrl: updated.apkAllCpuUrl,
      });
      toast.success('Đã lưu 2 link tải APK');
    } catch (err) {
      toast.error(errMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setArm64Url(defaultArm64Url);
    setAllCpuUrl(defaultAllCpuUrl);
    toast.info('Đã điền lại link mặc định — bấm Lưu link tải APK để áp dụng');
  };

  const arm64IsCustom = arm64Url.trim() !== defaultArm64Url.trim();
  const allCpuIsCustom = allCpuUrl.trim() !== defaultAllCpuUrl.trim();

  return (
    <AdminPage active="apk">
      <PageTitle title="Link tải APK Android" />
      <p className="text-xs font-semibold text-[var(--ink-secondary)] -mt-2">
        Chỉnh 2 liên kết Google Drive tải ứng dụng Android thay vì dữ liệu mặc định
      </p>

      {loading ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
          <form onSubmit={handleSave} className="lg:col-span-3 card-comic p-4 md:p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-1.5 text-xs font-black uppercase text-[var(--ink-primary)]">
                  <Smartphone className="w-4 h-4 text-[#1D4ED8]" />
                  <span>{APK_DOWNLOAD_LINKS.arm64.fileName}</span>
                </span>
                <span
                  className={`badge-comic text-[10px] py-0 px-2 ${
                    arm64IsCustom ? 'badge-comic-yellow' : 'badge-comic-white'
                  }`}
                >
                  {arm64IsCustom ? 'Tùy chỉnh' : 'Mặc định'}
                </span>
              </div>

              <Field label="Link Google Drive APK (arm64-v8a · Khuyên dùng)">
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    required
                    data-testid="admin-apk-arm64-input"
                    value={arm64Url}
                    onChange={(e) => setArm64Url(e.target.value)}
                    placeholder="https://drive.google.com/file/d/.../view?usp=drive_link"
                    className="input-comic text-xs font-mono min-h-[44px] flex-1"
                  />
                  {isValidHttpUrl(arm64Url) && (
                    <a
                      href={arm64Url.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Mở link kiểm tra"
                      className="btn-comic px-3 min-h-[44px] text-xs shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở link</span>
                    </a>
                  )}
                </div>
              </Field>

              {arm64Url.trim() !== '' && isValidHttpUrl(arm64Url) && !isDriveUrl(arm64Url) && (
                <p className="text-[11px] font-bold text-[#B45309] flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Link hiện không trỏ về drive.google.com (vẫn có thể lưu nếu dùng host khác).</span>
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t-2 border-dashed border-[var(--border-ink)]/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-1.5 text-xs font-black uppercase text-[var(--ink-primary)]">
                  <Cpu className="w-4 h-4 text-[#8338EC]" />
                  <span>{APK_DOWNLOAD_LINKS.allCpu.fileName}</span>
                </span>
                <span
                  className={`badge-comic text-[10px] py-0 px-2 ${
                    allCpuIsCustom ? 'badge-comic-yellow' : 'badge-comic-white'
                  }`}
                >
                  {allCpuIsCustom ? 'Tùy chỉnh' : 'Mặc định'}
                </span>
              </div>

              <Field label="Link Google Drive APK (allCPU · Universal mọi máy)">
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    required
                    data-testid="admin-apk-allcpu-input"
                    value={allCpuUrl}
                    onChange={(e) => setAllCpuUrl(e.target.value)}
                    placeholder="https://drive.google.com/file/d/.../view?usp=drive_link"
                    className="input-comic text-xs font-mono min-h-[44px] flex-1"
                  />
                  {isValidHttpUrl(allCpuUrl) && (
                    <a
                      href={allCpuUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Mở link kiểm tra"
                      className="btn-comic px-3 min-h-[44px] text-xs shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở link</span>
                    </a>
                  )}
                </div>
              </Field>

              {allCpuUrl.trim() !== '' && isValidHttpUrl(allCpuUrl) && !isDriveUrl(allCpuUrl) && (
                <p className="text-[11px] font-bold text-[#B45309] flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Link hiện không trỏ về drive.google.com (vẫn có thể lưu nếu dùng host khác).</span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={saving}
                data-testid="admin-apk-save-btn"
                className="btn-comic btn-comic-primary text-sm py-2.5 px-5 min-h-[44px]"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Đang lưu...' : 'Lưu link tải APK'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                data-testid="admin-apk-reset-btn"
                onClick={handleResetDefaults}
                className="btn-comic text-xs py-2.5 px-4 min-h-[44px] bg-[var(--surface-elevated)]"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Khôi phục link mặc định</span>
              </button>
            </div>
          </form>

          <div className="lg:col-span-2 card-comic p-4 md:p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-comic font-extrabold text-xs uppercase text-[var(--ink-primary)]">
                Xem trước nút tải ngoài trang chủ
              </h3>
              <span className="badge-comic badge-comic-yellow text-[9px]">LIVE PREVIEW</span>
            </div>

            <p className="text-xs font-medium text-[var(--ink-secondary)]">
              Sau khi bấm Lưu, người dùng truy cập Trang chủ & Cài đặt sẽ tải trực tiếp qua 2 liên kết dưới đây.
            </p>

            <a
              href={isValidHttpUrl(arm64Url) ? arm64Url.trim() : '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-comic btn-comic-yellow py-2.5 px-3.5 justify-between gap-2 text-left"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-black text-[#111113] truncate">
                  {APK_DOWNLOAD_LINKS.arm64.label}
                </span>
                <span className="text-[10px] font-mono font-semibold text-[#111113]/75 truncate">
                  {arm64Url}
                </span>
              </span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[#111113]" />
            </a>

            <a
              href={isValidHttpUrl(allCpuUrl) ? allCpuUrl.trim() : '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-comic py-2.5 px-3.5 justify-between gap-2 text-left bg-[var(--surface-elevated)]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-black text-[var(--ink-primary)] truncate">
                  {APK_DOWNLOAD_LINKS.allCpu.label}
                </span>
                <span className="text-[10px] font-mono font-semibold text-[var(--ink-muted)] truncate">
                  {allCpuUrl}
                </span>
              </span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--ink-secondary)]" />
            </a>
          </div>
        </div>
      )}
    </AdminPage>
  );
};
