import React from 'react';
import {
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Crown,
  Disc3,
  Film,
  Flame,
  Gauge,
  Headphones,
  Heart,
  Link2,
  ListMusic,
  Lock,
  MessageSquare,
  Moon,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Settings,
  Share2,
  ShieldAlert,
  Sparkles,
  Tag,
  UploadCloud,
  Users,
  Wallet,
  X,
  Youtube,
} from 'lucide-react';

/**
 * Shared non-interactive skeleton primitives.
 * Static UI frames, headings, labels, icons, and action buttons render immediately;
 * ONLY dynamic/fetched data uses `.skeleton-shimmer` + `animate-pulse`.
 */
const Shimmer: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`skeleton-shimmer animate-pulse border-2 border-[var(--border-ink)]/15 rounded-lg ${className}`}
    aria-hidden="true"
  />
);

export const HomeSkeleton: React.FC = () => (
  <div
    data-testid="home-skeleton"
    className="w-full max-w-6xl mx-auto px-4 md:px-6 flex flex-col gap-6 pb-36 md:pb-28 pt-2 overflow-x-clip"
    aria-busy="true"
    aria-label="Đang tải trang chủ"
  >
    {/* Title placeholder matching h1 height across mobile (2 lines) and desktop (1 line) */}
    <div className="flex flex-col gap-1.5">
      <Shimmer className="h-5 sm:h-7 w-full max-w-xl" />
      <Shimmer className="h-5 w-2/3 sm:hidden" />
    </div>

    {/* Greeting Manga Bubble */}
    <section className="manga-bubble flex items-center justify-between gap-3 relative min-w-0">
      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[11px] font-black uppercase text-[var(--ink-secondary)] tracking-wider flex-wrap">
          <span>Xin chào,</span>
          <Shimmer className="h-3.5 w-24" />
        </div>
        <span className="text-sm sm:text-base font-extrabold text-[var(--ink-primary)] leading-snug">
          Hôm nay bạn muốn cày bộ truyện hay podcast nào?
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Shimmer className="hidden sm:block h-5 w-16 rounded-md" />
        <Shimmer className="h-5 w-12 rounded-md" />
        <div
          className="w-7 h-7 rounded-lg border-2 border-[var(--border-ink)]/25 bg-[var(--surface-card)] flex items-center justify-center shrink-0 text-[var(--ink-muted)] opacity-60"
          aria-hidden="true"
        >
          <X className="w-3.5 h-3.5" />
        </div>
      </div>
    </section>

    {/* Full-width Hero Featured Carousel */}
    <section className="flex flex-col gap-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Flame className="w-4 h-4 text-[#E63946] shrink-0" strokeWidth={2.5} />
          <h2 className="font-comic font-extrabold text-sm uppercase text-[var(--ink-primary)] tracking-tight truncate">
            Top Phổ Biến Nhất
          </h2>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 opacity-65" aria-hidden="true">
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] shadow-comic-sm flex items-center justify-center">
            <ChevronLeft className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-1 px-0.5">
            <span className="w-4 h-2.5 rounded-full bg-[#FFE600] border-2 border-[#111113]" />
            <span className="w-3 h-2.5 rounded-full bg-[var(--surface-muted)] border-2 border-[#111113]/50" />
            <span className="w-3 h-2.5 rounded-full bg-[var(--surface-muted)] border-2 border-[#111113]/50" />
          </div>
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-card)] shadow-comic-sm flex items-center justify-center">
            <ChevronRight className="w-4 h-4" />
          </div>
        </div>
      </div>

      <div className="card-comic p-0 overflow-hidden">
        <div className="w-full p-3.5 sm:p-4 flex flex-col gap-3">
          <div className="w-full aspect-[16/9] sm:aspect-[21/9] rounded-xl border-2 border-[var(--border-ink)] skeleton-shimmer animate-pulse" />
          <div className="flex flex-col gap-1.5 min-w-0">
            <Shimmer className="h-5 sm:h-6 w-11/12 sm:w-2/3" />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Shimmer className="h-3.5 w-36 max-w-full" />
              <Shimmer className="h-3.5 w-24" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t-2 border-[var(--border-ink)]/30">
            <button
              type="button"
              disabled
              className="btn-comic text-xs h-9 px-3 opacity-70 cursor-default whitespace-nowrap"
            >
              <ListMusic className="w-3.5 h-3.5 shrink-0" />
              <span>Danh sách tập</span>
            </button>
            <button
              type="button"
              disabled
              className="btn-comic btn-comic-primary text-xs h-9 px-4 opacity-70 cursor-default whitespace-nowrap"
            >
              <Play className="w-4 h-4 fill-current shrink-0" />
              <span>Nghe Ngay</span>
            </button>
          </div>
        </div>
      </div>
    </section>

    {/* Category Filter Strip */}
    <section className="flex flex-col gap-2.5 min-w-0">
      <div className="flex items-center gap-1.5">
        <Tag className="w-4 h-4 text-[#3A86FF] shrink-0" strokeWidth={2.5} />
        <h2 className="font-comic font-extrabold text-sm uppercase text-[var(--ink-primary)] tracking-tight">
          Khám Phá Thể Loại
        </h2>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto pb-1.5 no-scrollbar flex-nowrap lg:flex-wrap">
        <span className="btn-comic btn-comic-yellow text-xs py-1.5 px-3 shrink-0 pointer-events-none">
          Tất cả
        </span>
        {[88, 104, 80, 96, 92, 76].map((w, idx) => (
          <div
            key={idx}
            style={{ width: w }}
            className="h-8 rounded-xl border-2 border-[var(--border-ink)]/20 skeleton-shimmer animate-pulse shrink-0"
          />
        ))}
      </div>
    </section>

    {/* Tabs + Audio Cards Shelf (horizontal scroll on mobile, 3/4/5-col grid on sm/md/lg) */}
    <section className="flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 bg-[var(--surface-muted)] p-1 rounded-xl border-2 border-[var(--border-ink)] shadow-comic-sm">
          <span className="btn-comic btn-comic-yellow text-xs py-1 px-3 font-black pointer-events-none">
            Mới Cập Nhật
          </span>
          <span className="px-3 py-1 rounded-lg text-xs font-black text-[var(--ink-secondary)]">
            Phổ Biến
          </span>
        </div>
        <span className="text-xs font-extrabold text-[var(--ink-muted)] flex items-center gap-0.5">
          <span>Xem tất cả</span>
          <ChevronRight className="w-4 h-4" />
        </span>
      </div>

      <div className="flex overflow-x-auto sm:overflow-visible sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 pb-2 no-scrollbar">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="w-36 sm:w-auto flex flex-col gap-2 shrink-0">
            <div className="card-comic w-full aspect-[3/4] overflow-hidden skeleton-shimmer animate-pulse" />
            <div className="flex flex-col gap-1">
              <Shimmer className="h-3.5 w-11/12" />
              <Shimmer className="h-3 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    </section>
  </div>
);

export const LibraryListSkeleton: React.FC = () => (
  <div
    className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5"
    aria-busy="true"
    aria-label="Đang tải danh sách thư viện"
  >
    {[1, 2, 3, 4, 5, 6].map((i) => (
      <div key={i} className="card-comic p-3.5 flex flex-col justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-20 h-24 rounded-xl border-2 border-[var(--border-ink)]/20 skeleton-shimmer animate-pulse shrink-0" />
          <div className="flex-1 min-w-0 flex flex-col justify-between h-24">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Shimmer className="h-4 w-16 rounded-md" />
                  <Shimmer className="h-4 w-10 rounded-md" />
                </div>
                <div
                  className="w-7 h-7 rounded-lg border-2 border-[var(--border-ink)]/20 bg-[var(--surface-muted)] flex items-center justify-center text-[var(--ink-muted)] opacity-55 shrink-0"
                  aria-hidden="true"
                >
                  <Heart className="w-3.5 h-3.5" />
                </div>
              </div>
              <Shimmer className="h-4 w-5/6" />
              <div className="flex items-center gap-1 text-[11px] text-[var(--ink-muted)] font-semibold">
                <span>Tác giả:</span>
                <Shimmer className="h-3 w-24" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Shimmer className="h-3.5 w-16" />
              <Shimmer className="h-4 w-14 rounded-md" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-2 border-t-2 border-[var(--border-ink)]/10">
          <Shimmer className="h-2 flex-1 rounded-full" />
          <button
            type="button"
            disabled
            className="btn-comic text-[10px] py-1 px-2.5 opacity-65 cursor-default shrink-0"
          >
            <ListMusic className="w-3 h-3" />
            <span>Tập</span>
          </button>
          <button
            type="button"
            disabled
            className="btn-comic btn-comic-primary text-[10px] py-1 px-2.5 opacity-65 cursor-default shrink-0"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>Nghe</span>
          </button>
        </div>
      </div>
    ))}
  </div>
);

export const PlayerSkeleton: React.FC = () => (
  <div
    className="max-w-6xl mx-auto px-4 md:px-6 flex flex-col pb-40 md:pb-28 gap-4 pt-2"
    aria-busy="true"
    aria-label="Đang tải trình phát"
  >
    {/* Top Nav + Share / Favorite */}
    <div className="flex items-center justify-between gap-2">
      <button
        type="button"
        disabled
        className="btn-comic text-xs py-1.5 px-3 opacity-80 cursor-default"
      >
        <ChevronLeft className="w-4 h-4" />
        <span>Quay lại</span>
      </button>
      <div className="flex items-center gap-2">
        <div
          className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-primary)] flex items-center justify-center text-[var(--ink-muted)] opacity-70"
          aria-hidden="true"
        >
          <Share2 className="w-4 h-4" />
        </div>
        <div
          className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-primary)] flex items-center justify-center text-[var(--ink-muted)] opacity-70"
          aria-hidden="true"
        >
          <Heart className="w-4 h-4" />
        </div>
      </div>
    </div>

    {/* Mobile Tab Switcher */}
    <div className="grid grid-cols-2 lg:hidden gap-2">
      <div className="btn-comic btn-comic-yellow text-xs py-2 justify-center pointer-events-none">
        <span>Trình Phát</span>
      </div>
      <div className="btn-comic text-xs py-2 justify-center opacity-75 pointer-events-none">
        <span>Danh Sách Tập</span>
      </div>
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Column: Cover + Playback Console + Description */}
      <div className="lg:col-span-7 flex flex-col gap-4">
        {/* Audio Header Card */}
        <div className="card-comic p-3.5 md:p-5 flex flex-col gap-3">
          <div className="w-full aspect-[21/9] sm:aspect-[16/9] max-h-40 sm:max-h-56 rounded-xl border-2 border-[var(--border-ink)] skeleton-shimmer animate-pulse" />
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Shimmer className="h-5 w-20 rounded-md" />
              <Shimmer className="h-5 w-16 rounded-md" />
            </div>
            <Shimmer className="h-6 w-11/12" />
            <Shimmer className="h-5 w-2/3" />
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <Shimmer className="h-4 w-44" />
            <button
              type="button"
              disabled
              className="btn-comic btn-comic-yellow text-xs py-1.5 px-3 opacity-70 cursor-default"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Đồng bộ YT</span>
            </button>
          </div>
        </div>

        {/* Playback Console Card */}
        <div className="card-comic p-4 md:p-5 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <Shimmer className="h-5 w-28 rounded-md" />
            <Shimmer className="h-4 w-24" />
          </div>
          <Shimmer className="h-3.5 w-full rounded-full" />
          <div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
            <span>00:00</span>
            <span>0%</span>
            <span>00:00</span>
          </div>
          <div className="flex items-center justify-center gap-5 py-1">
            <div
              className="w-11 h-11 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] flex items-center justify-center text-[var(--ink-muted)] opacity-70"
              aria-hidden="true"
            >
              <Moon className="w-4 h-4" />
            </div>
            <div
              className="w-16 h-16 rounded-full border-2 border-[#111113] bg-[#FF006E]/75 text-white flex items-center justify-center shadow-comic-sm opacity-75"
              aria-hidden="true"
            >
              <Play className="w-7 h-7 fill-current ml-0.5" />
            </div>
            <div
              className="w-11 h-11 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] flex items-center justify-center text-[var(--ink-muted)] opacity-70"
              aria-hidden="true"
            >
              <Lock className="w-4 h-4" />
            </div>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {['1x', '-10s', '+10s', 'Tập sau'].map((label) => (
              <div
                key={label}
                className="btn-comic text-xs py-2 justify-center bg-[var(--surface-muted)] opacity-70 pointer-events-none"
              >
                {label}
              </div>
            ))}
          </div>
        </div>

        {/* Independent Latest Listening Timestamp Card */}
        <div className="card-comic p-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-bold uppercase text-[var(--ink-muted)]">
                Mốc nghe gần nhất
              </span>
              <Shimmer className="h-4 w-28" />
            </div>
          </div>
          <button
            type="button"
            disabled
            className="btn-comic text-[11px] py-1 px-2.5 opacity-65 cursor-default shrink-0"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>Nghe tiếp</span>
          </button>
        </div>

        {/* Independent Video Description Card */}
        <div className="card-comic p-4 flex flex-col gap-2">
          <span className="font-display font-black text-xs uppercase text-[var(--ink-primary)]">
            Mô tả video
          </span>
          <Shimmer className="h-3.5 w-full" />
          <Shimmer className="h-3.5 w-11/12" />
          <Shimmer className="h-3.5 w-3/4" />
        </div>
      </div>

      {/* Right Column: Episode List */}
      <div className="hidden lg:flex lg:col-span-5 card-comic p-4 flex-col gap-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[var(--border-ink)]/15">
          <div className="flex items-center gap-2">
            <ListMusic className="w-4 h-4 text-[var(--ink-primary)]" />
            <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
              Danh sách tập
            </h2>
            <Shimmer className="h-5 w-12 rounded-md" />
          </div>
          <div
            className="w-8 h-8 rounded-lg border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] flex items-center justify-center text-[var(--ink-muted)] opacity-70"
            aria-hidden="true"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </div>
        </div>

        <div className="input-comic flex items-center gap-2 text-xs text-[var(--ink-muted)] opacity-75">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span>Tìm kiếm tập (số tập hoặc tên tập)...</span>
        </div>

        <div className="flex flex-col gap-2">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="card-comic-sm px-3 py-2.5 min-h-[58px] flex items-center gap-3"
            >
              <Shimmer className="w-9 h-9 rounded-lg shrink-0" />
              <div className="flex-1 flex flex-col gap-1.5">
                <Shimmer className="h-3.5 w-4/5" />
                <Shimmer className="h-3 w-28" />
              </div>
              <Shimmer className="h-5 w-14 rounded-md shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
);

export const NotificationsSkeleton: React.FC = () => (
  <div
    className="max-w-4xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2"
    aria-busy="true"
    aria-label="Đang tải thông báo"
  >
    {/* Yellow Header Banner */}
    <div className="card-comic p-4 md:p-5 bg-[#FFE600] text-[#111113] flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-11 h-11 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
          <Bell className="w-5 h-5" strokeWidth={2.5} />
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display font-black text-lg md:text-xl uppercase tracking-tight">
              Hộp Thư Thông Báo
            </h1>
            <Shimmer className="h-5 w-16 rounded-md bg-white/70" />
          </div>
          <p className="text-xs font-bold opacity-80">
            Cập nhật tin tức hội viên, tập truyện mới và hệ thống máy chủ
          </p>
        </div>
      </div>
    </div>

    {/* Quick Actions Row */}
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <div className="flex items-center gap-2">
        <button type="button" disabled className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default">
          <span>Đọc tất cả</span>
        </button>
        <button type="button" disabled className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default">
          <span>Xóa tất cả</span>
        </button>
      </div>
      <button type="button" disabled className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default">
        <Settings className="w-3.5 h-3.5" />
        <span>Cài đặt nhận tin</span>
      </button>
    </div>

    {/* Static Filter Chips */}
    <div className="flex items-center gap-2 overflow-x-auto pb-1">
      {['Tất cả', 'Chưa đọc', 'Audio mới', 'VIP', 'Hệ thống'].map((label, idx) => (
        <span
          key={label}
          className={`btn-comic text-xs py-1.5 px-3 shrink-0 pointer-events-none ${
            idx === 0 ? 'btn-comic-yellow' : 'opacity-80'
          }`}
        >
          {label}
        </span>
      ))}
    </div>

    {/* Notification Cards */}
    <div className="flex flex-col gap-2.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="card-comic-sm p-3.5 flex items-start gap-3">
          <Shimmer className="w-9 h-9 rounded-xl shrink-0" />
          <div className="flex-1 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Shimmer className="h-4 w-48" />
              <Shimmer className="h-3 w-16" />
            </div>
            <Shimmer className="h-3.5 w-11/12" />
            <Shimmer className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const MembershipSkeleton: React.FC = () => (
  <div
    className="max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-5 pt-2"
    aria-busy="true"
    aria-label="Đang tải gói hội viên"
  >
    {/* Static Purple VIP Hero Banner */}
    <div className="card-comic p-5 md:p-6 bg-[#8338EC] text-white shadow-comic-lg flex flex-col gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="badge-comic badge-comic-yellow text-[10px] font-black">VIP PASS</span>
        <span className="badge-comic badge-comic-white text-[10px] font-black text-[#111113]">
          THANH TOÁN TỰ ĐỘNG QUA PAYOS
        </span>
      </div>
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm shrink-0">
          <Crown className="w-6 h-6" strokeWidth={2.5} />
        </div>
        <div>
          <h1 className="font-display font-black text-xl md:text-2xl uppercase tracking-tight">
            Gói Hội Viên VIP
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-white/90">
            Mở khóa không giới hạn lượt nhập YouTube, tốc độ xử lý ưu tiên và quyền lợi cộng đồng.
          </p>
        </div>
      </div>
    </div>

    {/* Package Selection Card */}
    <div className="card-comic p-4 md:p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b-2 border-[var(--border-ink)]/15">
        <h2 className="font-display font-black text-sm md:text-base uppercase text-[var(--ink-primary)]">
          Chọn Gói Hội Viên Phù Hợp
        </h2>
        <span className="badge-comic badge-comic-yellow text-[10px] font-black">
          VIETQR • PAYOS 24/7
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {[1, 2, 3].map((i) => (
          <div key={i} className="card-comic-sm p-4 flex flex-col justify-between gap-3">
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <Shimmer className="w-10 h-10 rounded-xl shrink-0" />
                <Shimmer className="h-5 w-20 rounded-md" />
              </div>
              <Shimmer className="h-5 w-32" />
              <Shimmer className="h-3.5 w-full" />
              <Shimmer className="h-3.5 w-4/5" />
            </div>
            <div className="pt-2 border-t-2 border-[var(--border-ink)]/10 flex items-end justify-between">
              <Shimmer className="h-7 w-28" />
              <Shimmer className="h-4 w-16" />
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled
        className="btn-comic btn-comic-primary w-full py-3 justify-center text-sm opacity-70 cursor-default"
      >
        <Crown className="w-4 h-4" />
        <span>Chọn gói để thanh toán</span>
      </button>
    </div>
  </div>
);

export const CommunityListSkeleton: React.FC<{ count?: number }> = ({ count = 5 }) => (
  <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Đang tải bảng xếp hạng">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="card-comic-sm p-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <Shimmer className="w-8 h-8 rounded-lg shrink-0" />
          <Shimmer className="w-9 h-9 rounded-full shrink-0" />
          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <Shimmer className="h-4 w-36 max-w-full" />
            <Shimmer className="h-3 w-24" />
          </div>
        </div>
        <Shimmer className="h-6 w-20 rounded-lg shrink-0" />
      </div>
    ))}
  </div>
);

export const ProfileSkeleton: React.FC = () => (
  <div
    className="max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2"
    aria-busy="true"
    aria-label="Đang tải hồ sơ"
  >
    {/* Hero Profile Card */}
    <div className="card-comic p-0 overflow-hidden">
      <div className="h-24 sm:h-32 w-full skeleton-shimmer animate-pulse border-b-2 border-[var(--border-ink)]" />
      <div className="p-4 md:p-6 flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex items-end gap-3.5">
            <div className="-mt-12 sm:-mt-14 w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--surface-primary)] skeleton-shimmer animate-pulse shrink-0 shadow-comic-sm" />
            <div className="flex flex-col gap-1.5 pb-1">
              <Shimmer className="h-6 w-40" />
              <Shimmer className="h-3.5 w-48" />
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {['Sửa Tên', 'Đổi Mật Khẩu', 'Đăng Xuất Tài Khoản'].map((label) => (
              <button
                key={label}
                type="button"
                disabled
                className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 4 KPI Bento Tiles */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[
            { label: 'Thời lượng đã cày', icon: Clock },
            { label: 'Đang theo dõi', icon: Heart },
            { label: 'Truyện đã nhập', icon: Disc3 },
            { label: 'Hạn mức Import', icon: Gauge },
          ].map(({ label, icon: Icon }) => (
            <div key={label} className="card-comic-sm p-3 flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase text-[var(--ink-muted)]">
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </div>
              <Shimmer className="h-6 w-20" />
            </div>
          ))}
        </div>
      </div>
    </div>

    {/* VIP Orders & History Card */}
    <div className="card-comic p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--border-ink)]/15 flex-wrap">
        <div className="flex items-center gap-2">
          <Crown className="w-4 h-4 text-[#8338EC]" />
          <span className="font-display font-black text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
            Đơn Hàng &amp; Lịch Sử VIP
          </span>
        </div>
        <span className="text-xs font-extrabold text-[var(--ink-muted)]">Xem các gói VIP →</span>
      </div>
      <div className="flex flex-col gap-2">
        {[1, 2].map((i) => (
          <div key={i} className="card-comic-sm p-3 flex items-center justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <Shimmer className="h-4 w-36" />
              <Shimmer className="h-3 w-28" />
            </div>
            <Shimmer className="h-6 w-20 rounded-md" />
          </div>
        ))}
      </div>
    </div>

    {/* 2-Column Activity Panels */}
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2 pb-2.5 border-b-2 border-[var(--border-ink)]/15">
          <Headphones className="w-4 h-4 text-[#3A86FF]" />
          <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
            Nhật Ký Cày Truyện Của Bạn
          </span>
        </div>
        <div className="flex flex-col gap-2.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card-comic-sm p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Shimmer className="w-11 h-12 rounded-lg shrink-0" />
                  <div className="flex flex-col gap-1.5 flex-1">
                    <Shimmer className="h-3.5 w-4/5" />
                    <Shimmer className="h-3 w-2/3" />
                  </div>
                </div>
                <button
                  type="button"
                  disabled
                  className="btn-comic btn-comic-primary text-[10px] py-1.5 px-3 opacity-65 cursor-default shrink-0"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Nghe tiếp</span>
                </button>
              </div>
              <Shimmer className="h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>

      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--border-ink)]/15 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0">
              <Disc3 className="w-3.5 h-3.5" strokeWidth={2.5} />
            </div>
            <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
              Truyện Do Bạn Nhập
            </span>
          </div>
          <span className="badge-comic badge-comic-blue text-[9px] font-bold">
            Xem trong Thư Viện →
          </span>
        </div>
        <div className="flex flex-col gap-2.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card-comic-sm p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-1">
                <Shimmer className="w-11 h-12 rounded-lg shrink-0" />
                <div className="flex flex-col gap-1.5 flex-1">
                  <Shimmer className="h-3.5 w-3/4" />
                  <Shimmer className="h-3 w-1/2" />
                </div>
              </div>
              <Shimmer className="h-6 w-16 rounded-md shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
);

export const SettingsSkeleton: React.FC = () => (
  <div
    className="max-w-5xl mx-auto px-4 md:px-6 flex flex-col gap-5 pt-2 pb-36 md:pb-28"
    aria-busy="true"
    aria-label="Đang tải cài đặt"
  >
    {/* Static Yellow Header Banner */}
    <div className="card-comic p-4 md:p-5 bg-[#FFE600] text-[#111113] flex items-center gap-3">
      <div className="w-11 h-11 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
        <Settings className="w-5 h-5" strokeWidth={2.5} />
      </div>
      <div>
        <h1 className="font-display font-black text-lg md:text-xl uppercase tracking-tight">
          Cài Đặt Hệ Thống &amp; Tài Khoản
        </h1>
        <p className="text-xs font-bold opacity-80">
          Giao diện, tốc độ phát mặc định, hồ sơ, thông báo và hỗ trợ
        </p>
      </div>
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* 1. Theme Mode */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-[#FF006E]" />
          <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
            Chế Độ Hiển Thị Giao Diện
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {['Giấy Trắng', 'Dark Ink', 'Hệ Thống'].map((m) => (
            <div key={m} className="btn-comic text-xs py-2 justify-center opacity-75 pointer-events-none">
              {m}
            </div>
          ))}
        </div>
      </div>

      {/* 2. Default Speed */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-[#3A86FF]" />
          <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
            Tốc Độ Phát Mặc Định
          </h2>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {['0.5x', '0.75x', '1x', '1.25x', '1.5x', '1.75x', '2x'].map((spd) => (
            <div key={spd} className="btn-comic text-xs py-1.5 px-2.5 opacity-75 pointer-events-none">
              {spd}
            </div>
          ))}
        </div>
      </div>

      {/* 3. Account Profile */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
          Hồ Sơ &amp; Hình Nền Tài Khoản
        </h2>
        <div className="flex items-center gap-3">
          <Shimmer className="w-12 h-12 rounded-xl shrink-0" />
          <div className="flex flex-col gap-1.5 flex-1">
            <Shimmer className="h-4 w-36" />
            <Shimmer className="h-3.5 w-48" />
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {['Đổi Tên Hiển Thị', 'Đổi Hình Nền', 'Đổi Mật Khẩu Đăng Nhập'].map((label) => (
            <button
              key={label}
              type="button"
              disabled
              className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Google Account */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
          Liên Kết Google Account
        </h2>
        <Shimmer className="h-10 w-full rounded-xl" />
        <Shimmer className="h-9 w-40 rounded-xl" />
      </div>

      {/* 5. VIP Membership */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Crown className="w-4 h-4 text-[#8338EC]" />
          <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
            Hội Viên VIP &amp; Thanh Toán
          </h2>
        </div>
        <Shimmer className="h-14 w-full rounded-xl" />
      </div>

      {/* 7 & 8 placed cleanly in 2-col grid matching SettingsPage */}
      <div className="card-comic p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#E63946]" />
          <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
            Khiếu Nại &amp; Hỗ Trợ Kỹ Thuật
          </h2>
        </div>
        <Shimmer className="h-14 w-full rounded-xl" />
      </div>

      {/* 6. Notification Preferences */}
      <div className="card-comic p-4 flex flex-col gap-3 lg:col-span-2">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#2A9D8F]" />
          <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
            Cài Đặt Thông Báo &amp; Nhận Tin Ngoài App
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Shimmer className="h-14 w-full rounded-xl" />
          <Shimmer className="h-14 w-full rounded-xl" />
        </div>
      </div>

      {/* 8. System & Cache */}
      <div className="card-comic p-4 flex flex-col gap-3 lg:col-span-2">
        <h2 className="font-display font-black text-sm uppercase text-[var(--ink-primary)]">
          Hệ Thống &amp; Bộ Nhớ Tạm
        </h2>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" disabled className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default">
            Kiểm tra trạng thái máy chủ
          </button>
          <button type="button" disabled className="btn-comic text-xs py-1.5 px-3 opacity-70 cursor-default">
            Xóa bộ nhớ đệm cục bộ
          </button>
        </div>
      </div>
    </div>
  </div>
);

export const AdminTableSkeleton: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Đang tải danh sách quản trị">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className="card-comic-sm p-3.5 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <Shimmer className="w-11 h-11 rounded-xl shrink-0" />
          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Shimmer className="h-4 w-44 max-w-full" />
              <Shimmer className="h-4 w-16 rounded-md" />
            </div>
            <Shimmer className="h-3 w-64 max-w-full" />
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Shimmer className="h-8 w-20 rounded-xl" />
          <Shimmer className="h-8 w-8 rounded-xl" />
        </div>
      </div>
    ))}
  </div>
);

export const UploadSkeleton: React.FC = () => (
  <div
    className="max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2"
    aria-busy="true"
    aria-label="Đang tải trang nhập nguồn"
  >
    {/* Yellow Header Banner */}
    <div className="card-comic p-4 md:p-5 bg-[#FFE600] text-[#111113] flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
          <Youtube className="w-6 h-6 text-[#FF0000]" strokeWidth={2.5} />
        </div>
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display font-black text-lg md:text-xl uppercase tracking-tight">
              Nhập Nguồn YouTube
            </h1>
            <span className="badge-comic badge-comic-white text-[9px] font-black">
              100% POLICY COMPLIANT
            </span>
          </div>
          <p className="text-xs font-bold opacity-80">
            Phân tách video dài thành từng tập audio nghe nền mượt mà trên mọi thiết bị
          </p>
        </div>
      </div>
    </div>

    {/* Quota Status Card */}
    <div className="card-comic-sm p-3.5 flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-2.5">
        <Gauge className="w-4 h-4 text-[#8338EC]" />
        <Shimmer className="h-4 w-52" />
      </div>
      <Shimmer className="h-7 w-28 rounded-xl" />
    </div>

    {/* 12-Col Form Grid matching UploadPage */}
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <div className="lg:col-span-7 flex flex-col gap-4">
        <div className="card-comic p-4 flex flex-col gap-3">
          <label className="font-display font-black text-xs uppercase text-[var(--ink-primary)]">
            YouTube URL (Video, Shorts, Music...) *
          </label>
          <div className="flex items-center gap-2">
            <div className="input-comic flex-1 text-xs text-[var(--ink-muted)] opacity-75">
              https://youtube.com/watch?v=...
            </div>
            <button type="button" disabled className="btn-comic text-xs py-2 px-3 opacity-70 cursor-default">
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Dán</span>
            </button>
            <button type="button" disabled className="btn-comic btn-comic-yellow text-xs py-2 px-3 opacity-70 cursor-default">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Kiểm tra</span>
            </button>
          </div>
          <Shimmer className="h-10 w-full rounded-xl" />
        </div>

        <div className="card-comic p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-black text-xs uppercase text-[var(--ink-primary)]">
              Thể Loại Truyện
            </span>
            <button type="button" disabled className="btn-comic text-[11px] py-1 px-2.5 opacity-70 cursor-default">
              <Plus className="w-3 h-3" />
              <span>Thêm</span>
            </button>
          </div>
          <Shimmer className="h-10 w-full rounded-xl" />
          <span className="font-display font-black text-xs uppercase text-[var(--ink-primary)] pt-1">
            Thẻ Tag (Phân loại)
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {[72, 86, 68, 92].map((w, idx) => (
              <div
                key={idx}
                style={{ width: w }}
                className="h-7 rounded-lg border-2 border-[var(--border-ink)]/15 skeleton-shimmer animate-pulse"
                aria-hidden="true"
              />
            ))}
          </div>
        </div>
      </div>

      <div className="lg:col-span-5 flex flex-col gap-4">
        <div className="card-comic p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#FF006E]" />
            <span className="font-display font-black text-xs uppercase text-[var(--ink-primary)]">
              Xem Trước Video
            </span>
          </div>
          <div className="w-full aspect-video rounded-xl border-2 border-[var(--border-ink)]/20 skeleton-shimmer animate-pulse" />
        </div>

        <div className="card-comic p-4 flex flex-col gap-3">
          <span className="font-display font-black text-xs uppercase text-[var(--ink-primary)]">
            Thời Lượng Video &amp; Phân Tách Tập
          </span>
          <Shimmer className="h-10 w-full rounded-xl" />
          <Shimmer className="h-12 w-full rounded-xl" />
          <button
            type="button"
            disabled
            className="btn-comic btn-comic-primary w-full py-2.5 justify-center text-xs opacity-70 cursor-default"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Xác Nhận &amp; Phân Tập Tự Động</span>
          </button>
        </div>
      </div>
    </div>
  </div>
);

/**
 * Rendered directly inside <AdminPage active="overview"> (AdminTabs is already rendered above).
 */
export const AdminOverviewSkeleton: React.FC = () => (
  <div className="flex flex-col gap-4" aria-busy="true" aria-label="Đang tải tổng quan quản trị">
    {/* PageTitle */}
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h1 className="font-display font-black text-xl md:text-2xl uppercase text-[var(--ink-primary)] tracking-tight">
        Tổng quan
      </h1>
      <div className="flex gap-2">
        <button type="button" disabled className="btn-comic text-xs py-2 px-3 min-h-[40px] opacity-70 cursor-default">
          <Bell className="w-4 h-4" />
          <span className="hidden sm:inline">Thông báo</span>
        </button>
        <button
          type="button"
          disabled
          className="btn-comic btn-comic-yellow text-xs py-2 px-3 min-h-[40px] opacity-70 cursor-default"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} />
          <span>Thêm audio</span>
        </button>
      </div>
    </div>

    {/* 8 StatTiles */}
    <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {[
        { label: 'Người dùng', icon: Users, tone: 'bg-[#3A86FF] text-white' },
        { label: 'VIP hoạt động', icon: Crown, tone: 'bg-[#8338EC] text-white' },
        { label: 'Doanh thu 30 ngày', icon: Wallet, tone: 'bg-[#2A9D8F] text-white' },
        { label: 'Giờ nghe', icon: Headphones, tone: 'bg-[#FFE600] text-[#111113]' },
        { label: 'Audio', icon: BookOpen, tone: 'bg-[#F4A261] text-[#111113]' },
        { label: 'Tập', icon: Scissors, tone: 'bg-[#2A9D8F] text-white' },
        { label: 'Yêu thích', icon: Heart, tone: 'bg-[#E63946] text-white' },
        { label: 'Tin nhắn', icon: MessageSquare, tone: 'bg-[#3A86FF] text-white' },
      ].map(({ label, icon: Icon, tone }) => (
        <div key={label} className="card-comic-sm p-3.5 flex items-center justify-between gap-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-[11px] font-extrabold uppercase text-[var(--ink-muted)] truncate">
              {label}
            </span>
            <Shimmer className="h-6 w-20" />
          </div>
          <div
            className={`w-9 h-9 rounded-xl border-2 border-[#111113] flex items-center justify-center shrink-0 ${tone}`}
          >
            <Icon className="w-4 h-4" strokeWidth={2.5} />
          </div>
        </div>
      ))}
    </section>

    {/* 3 Charts (14 ngày) */}
    <section className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      {['Doanh thu 14 ngày', 'Người dùng mới 14 ngày', 'Thời lượng nghe 14 ngày'].map((title) => (
        <div key={title} className="card-comic p-4 flex flex-col gap-3">
          <h2 className="font-extrabold text-xs uppercase text-[var(--ink-muted)]">{title}</h2>
          <div className="h-24 flex items-end gap-1 pt-2">
            {[40, 65, 35, 80, 55, 70, 45, 90, 60, 75, 50, 85, 65, 95].map((pct, i) => (
              <div
                key={i}
                style={{ height: `${pct}%` }}
                className="flex-1 rounded-t-sm skeleton-shimmer animate-pulse border border-[var(--border-ink)]/15"
              />
            ))}
          </div>
        </div>
      ))}
    </section>

    {/* 3 Lists */}
    <section className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      {['Nghe nhiều nhất', 'Người dùng mới', 'Đơn hàng gần đây'].map((title) => (
        <div key={title} className="card-comic p-4 flex flex-col gap-2.5">
          <h2 className="font-extrabold text-xs uppercase text-[var(--ink-muted)]">{title}</h2>
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="card-comic-sm p-2.5 flex items-center justify-between gap-2">
              <Shimmer className="h-4 w-3/5" />
              <Shimmer className="h-4 w-12" />
            </div>
          ))}
        </div>
      ))}
    </section>
  </div>
);

/**
 * Rendered directly inside <AdminPage active="vip"> (AdminTabs is already rendered above).
 */
export const AdminVipSkeleton: React.FC = () => (
  <div className="flex flex-col gap-4" aria-busy="true" aria-label="Đang tải cấu hình gói VIP">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h1 className="font-display font-black text-xl md:text-2xl uppercase text-[var(--ink-primary)] tracking-tight">
        Gói VIP
      </h1>
      <div className="flex gap-2">
        <button type="button" disabled className="btn-comic text-xs py-2 px-2.5 min-h-[40px] opacity-70 cursor-default">
          <RotateCcw className="w-4 h-4" />
          <span className="hidden sm:inline">Mặc định</span>
        </button>
        <button
          type="button"
          disabled
          className="btn-comic btn-comic-yellow text-xs py-2 px-3 min-h-[40px] opacity-70 cursor-default"
        >
          <Save className="w-4 h-4" />
          <span>Lưu</span>
        </button>
      </div>
    </div>

    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] max-w-md">
      <div className="py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 min-h-[40px] bg-[#FFE600] text-[#111113] border-2 border-[#111113]">
        Bảng giá
      </div>
      <div className="py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 min-h-[40px] text-[var(--ink-secondary)] opacity-75">
        VietQR
      </div>
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {[1, 2, 3].map((i) => (
        <div key={i} className="card-comic p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[var(--border-ink)]/15">
            <Shimmer className="h-5 w-24" />
            <Shimmer className="h-6 w-16 rounded-md" />
          </div>
          <Shimmer className="h-9 w-full rounded-xl" />
          <Shimmer className="h-9 w-full rounded-xl" />
          <Shimmer className="h-16 w-full rounded-xl" />
        </div>
      ))}
    </div>
  </div>
);
