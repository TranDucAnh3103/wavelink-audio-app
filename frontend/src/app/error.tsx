'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

export default function AppRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Next.js route error boundary:', error);
  }, [error]);

  return (
    <div className="w-full min-h-[65vh] flex items-center justify-center px-4 py-8">
      <div className="card-comic max-w-md w-full p-6 bg-[var(--surface-card)] text-center flex flex-col items-center gap-3.5">
        <div className="w-14 h-14 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm">
          <AlertTriangle className="w-7 h-7" strokeWidth={2.5} />
        </div>
        <h2 className="font-comic font-black text-lg uppercase text-[var(--ink-primary)]">
          Không thể tải giao diện trang
        </h2>
        <p className="text-xs font-semibold text-[var(--ink-secondary)] leading-relaxed">
          Dữ liệu phản hồi chưa đầy đủ hoặc kết nối vừa gián đoạn. Vui lòng thử tải lại để tiếp tục.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="btn-comic btn-comic-yellow text-xs py-2.5 px-4 text-[#111113] font-black"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Thử lại</span>
          </button>
          <a
            href="/home"
            className="btn-comic text-xs py-2.5 px-4 font-extrabold"
          >
            <Home className="w-4 h-4" />
            <span>Về Trang Chủ</span>
          </a>
        </div>
      </div>
    </div>
  );
}
