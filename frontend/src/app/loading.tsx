import React from 'react';
import { Loader2 } from 'lucide-react';

export default function AppLoadingPage() {
  return (
    <div className="w-full max-w-6xl mx-auto px-4 md:px-6 min-h-[65vh] flex flex-col items-center justify-center gap-3 fade-in-comic">
      <div className="w-12 h-12 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm">
        <Loader2 className="w-6 h-6 animate-spin" strokeWidth={2.5} />
      </div>
      <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--ink-secondary)]">
        Đang tải nội dung WaveLink...
      </p>
    </div>
  );
}
