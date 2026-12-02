'use client';

import React, { useEffect, useState } from 'react';
import { Smartphone, Cpu, Download, ExternalLink } from 'lucide-react';
import { isMobileApp } from '@/lib/mobileBridge';
import { useSiteStatusStore } from '@/stores/siteStatusStore';

export const APK_DOWNLOAD_LINKS = {
  arm64: {
    label: 'Tải APK Android (arm64-v8a)',
    badge: 'Khuyên dùng',
    subtitle: 'Tối ưu máy đời mới · Dung lượng nhẹ',
    fileName: 'wave-link-release_arm64-v8a.apk',
    url: 'https://drive.google.com/file/d/1tvU3PUScK7fw4jBoEocfgmWZVlZ7_aFk/view?usp=drive_link',
  },
  allCpu: {
    label: 'Tải APK All CPU (Universal)',
    badge: 'Đa kiến trúc',
    subtitle: 'Tương thích mọi dòng máy Android',
    fileName: 'wave-link-release_allCPU.apk',
    url: 'https://drive.google.com/file/d/1CZCrG-hRacRNlmGjr-NwdJirc_AYGnS4/view?usp=drive_link',
  },
} as const;

interface ApkDownloadCardProps {
  className?: string;
}

export const ApkDownloadCard: React.FC<ApkDownloadCardProps> = ({ className = '' }) => {
  const [hiddenInsideApk, setHiddenInsideApk] = useState(false);
  const storeArm64Url = useSiteStatusStore((s) => s.apkArm64Url);
  const storeAllCpuUrl = useSiteStatusStore((s) => s.apkAllCpuUrl);
  const arm64Url = storeArm64Url.trim() || APK_DOWNLOAD_LINKS.arm64.url;
  const allCpuUrl = storeAllCpuUrl.trim() || APK_DOWNLOAD_LINKS.allCpu.url;

  useEffect(() => {
    if (isMobileApp()) {
      setHiddenInsideApk(true);
    }
  }, []);

  if (hiddenInsideApk) {
    return null;
  }

  return (
    <section
      id="download-apk"
      aria-label="Tải ứng dụng WaveLink Android APK"
      className={`card-comic p-4 md:p-5 flex flex-col gap-3 ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-[#1D4ED8]" strokeWidth={2.5} />
          <h2 className="font-comic font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)] tracking-tight">
            Tải Ứng Dụng Android (APK)
          </h2>
        </div>
        <span className="badge-comic badge-comic-yellow text-[9px] font-black text-[#111113]">
          GOOGLE DRIVE
        </span>
      </div>

      <p className="text-xs font-medium text-[var(--ink-secondary)] leading-relaxed">
        Cài đặt trực tiếp app WaveLink trên Android để nghe truyện tắt màn hình mượt mà và điều khiển trên màn hình khóa.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <a
          href={arm64Url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="apk-download-arm64"
          className="btn-comic btn-comic-yellow py-2.5 px-3.5 justify-between gap-2.5 text-left"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Download className="w-4 h-4 shrink-0 text-[#111113]" strokeWidth={2.5} />
            <span className="flex flex-col min-w-0">
              <span className="text-xs font-black text-[#111113] truncate">
                {APK_DOWNLOAD_LINKS.arm64.label}
              </span>
              <span className="text-[10px] font-bold text-[#111113]/75 truncate">
                {APK_DOWNLOAD_LINKS.arm64.subtitle}
              </span>
            </span>
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[#111113]" strokeWidth={2.5} />
        </a>

        <a
          href={allCpuUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="apk-download-allcpu"
          className="btn-comic py-2.5 px-3.5 justify-between gap-2.5 text-left bg-[var(--surface-elevated)] hover:bg-[var(--surface-muted)]"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Cpu className="w-4 h-4 shrink-0 text-[#8338EC]" strokeWidth={2.5} />
            <span className="flex flex-col min-w-0">
              <span className="text-xs font-black text-[var(--ink-primary)] truncate">
                {APK_DOWNLOAD_LINKS.allCpu.label}
              </span>
              <span className="text-[10px] font-semibold text-[var(--ink-muted)] truncate">
                {APK_DOWNLOAD_LINKS.allCpu.subtitle}
              </span>
            </span>
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--ink-secondary)]" strokeWidth={2.5} />
        </a>
      </div>
    </section>
  );
};
