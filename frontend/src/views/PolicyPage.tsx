'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  FileText,
  Scale,
  CreditCard,
  Smartphone,
  Mail,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  ChevronDown,
  Globe,
  type LucideIcon,
} from 'lucide-react';
import { getSiteUrl } from '@/lib/siteConfig';

interface PolicySectionMeta {
  id: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
}

const POLICY_SECTIONS: PolicySectionMeta[] = [
  {
    id: 'privacy',
    label: '1. Chính sách Bảo mật & Dữ liệu',
    shortLabel: 'Bảo mật',
    icon: Lock,
  },
  {
    id: 'google-oauth',
    label: '2. Xác thực Google OAuth 2.0',
    shortLabel: 'Google OAuth',
    icon: ShieldCheck,
  },
  {
    id: 'terms',
    label: '3. Điều khoản Sử dụng Dịch vụ',
    shortLabel: 'Điều khoản',
    icon: FileText,
  },
  {
    id: 'copyright',
    label: '4. Bản quyền & Nội dung YouTube (DMCA)',
    shortLabel: 'Bản quyền DMCA',
    icon: Scale,
  },
  {
    id: 'billing',
    label: '5. Gói VIP, Thanh toán & Hoàn tiền',
    shortLabel: 'VIP & Hoàn tiền',
    icon: CreditCard,
  },
  {
    id: 'mobile-pwa',
    label: '6. PWA, Cookie & Ứng dụng Android',
    shortLabel: 'PWA & Android',
    icon: Smartphone,
  },
  {
    id: 'contact',
    label: '7. Liên hệ & Hỗ trợ Pháp lý',
    shortLabel: 'Liên hệ',
    icon: Mail,
  },
];

const LAST_UPDATED = '14/12/2026';

export const PolicyPage: React.FC = () => {
  const [activeId, setActiveId] = useState<string>(POLICY_SECTIONS[0].id);
  const tocNavRef = useRef<HTMLElement | null>(null);
  const siteUrl = getSiteUrl();

  useEffect(() => {
    document.title = 'Chính Sách Bảo Mật & Điều Khoản Sử Dụng | WaveLink Audio';
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const sectionElements = POLICY_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => Boolean(el)
    );
    if (sectionElements.length === 0) return;

    const supportsScrollTargetGroup =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('scroll-target-group: auto');

    if (supportsScrollTargetGroup && tocNavRef.current) {
      const syncFromNative = () => {
        const currentLink = tocNavRef.current?.querySelector('a:target-current');
        const href = currentLink?.getAttribute('href');
        if (href && href.startsWith('#')) {
          setActiveId(href.slice(1));
        }
      };
      document.addEventListener('scrollend', syncFromNative, { passive: true });
      return () => {
        document.removeEventListener('scrollend', syncFromNative);
      };
    }

    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
          }
        }
      },
      { rootMargin: '-25% 0px -60% 0px', threshold: 0 }
    );

    sectionElements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const handleTocClick = (id: string) => {
    setActiveId(id);
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 md:px-6 pb-28 md:pb-16 pt-2 flex flex-col gap-5">
      {/* Top Breadcrumb & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/home"
          className="btn-comic text-xs py-2 px-3 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={2.5} />
          <span>Về Trang Chủ</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <span className="badge-comic badge-comic-yellow text-[10px]">
            CẬP NHẬT: {LAST_UPDATED}
          </span>
          <span className="badge-comic badge-comic-white text-[10px]">
            PRIVACY &amp; TERMS
          </span>
        </div>
      </div>

      {/* Hero Summary Card */}
      <header className="card-comic p-5 sm:p-7 flex flex-col gap-4 bg-[var(--surface-card)]">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm shrink-0">
              <ShieldCheck className="w-6 h-6" strokeWidth={2.5} />
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="font-comic font-black text-2xl sm:text-3xl tracking-tight text-[var(--ink-primary)] text-balance">
                Chính Sách Bảo Mật &amp; Điều Khoản Sử Dụng
              </h1>
              <p className="text-xs sm:text-sm font-semibold text-[var(--ink-secondary)] max-w-2xl leading-relaxed">
                Tài liệu công bố chính thức về cách <strong>WaveLink Audio</strong> (
                <span className="font-mono text-[11px] sm:text-xs">{siteUrl}</span>) thu thập, sử
                dụng, bảo vệ dữ liệu người dùng, tích hợp Google OAuth 2.0, xử lý bản quyền nội
                dung và giao dịch hội viên VIP.
              </p>
            </div>
          </div>
        </div>

        {/* Mobile/Tablet Quick Jump Pills */}
        <nav
          aria-label="Mục lục nhanh chính sách"
          className="flex lg:hidden items-center gap-2 overflow-x-auto no-scrollbar pt-1 pb-0.5"
        >
          {POLICY_SECTIONS.map((sec) => {
            const isActive = activeId === sec.id;
            return (
              <a
                key={sec.id}
                href={`#${sec.id}`}
                onClick={() => handleTocClick(sec.id)}
                aria-current={isActive ? 'true' : undefined}
                className={`shrink-0 px-3 py-1.5 rounded-lg border-2 text-xs font-extrabold transition-colors min-h-[36px] inline-flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm'
                    : 'bg-[var(--surface-elevated)] text-[var(--ink-secondary)] border-[var(--border-ink)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <span>{sec.shortLabel}</span>
              </a>
            );
          })}
        </nav>
      </header>

      {/* Main Layout: Sticky TOC + Read-optimized Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Sticky Scrollspy Table of Contents */}
        <aside className="hidden lg:block lg:col-span-4 sticky top-24">
          <div className="card-comic p-4 flex flex-col gap-3">
            <h2 className="font-comic font-black text-base text-[var(--ink-primary)] border-b-2 border-[var(--border-ink)] pb-2">
              Mục Lục Tài Liệu
            </h2>
            <nav
              ref={tocNavRef}
              aria-label="Mục lục chính sách WaveLink"
              className="policy-scrollspy-nav flex flex-col gap-1"
            >
              {POLICY_SECTIONS.map((sec) => {
                const Icon = sec.icon;
                const isActive = activeId === sec.id;
                return (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    onClick={() => handleTocClick(sec.id)}
                    aria-current={isActive ? 'true' : undefined}
                    className={`policy-toc-link flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 text-xs font-bold transition-colors ${
                      isActive
                        ? 'target-current bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm font-black'
                        : 'border-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={2.25} />
                    <span className="leading-snug">{sec.label}</span>
                  </a>
                );
              })}
            </nav>

            <div className="pt-2 border-t-2 border-dashed border-[var(--border-ink)]/30 flex flex-col gap-2">
              <p className="text-[11px] font-semibold text-[var(--ink-muted)] leading-relaxed">
                Áp dụng cho nền tảng Web, PWA và ứng dụng Android WaveLink Audio.
              </p>
              <Link
                to="/settings"
                className="btn-comic btn-comic-primary text-xs py-2 w-full justify-center"
              >
                <Mail className="w-3.5 h-3.5" strokeWidth={2.25} />
                <span>Gửi Yêu Cầu Hỗ Trợ</span>
              </Link>
            </div>
          </div>
        </aside>

        {/* Policy Body Sections (max-w ~65-75ch for optimal Read mode) */}
        <div className="lg:col-span-8 flex flex-col gap-5 max-w-[75ch]">
          {/* Section 1: Privacy Policy */}
          <section
            id="privacy"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <Lock className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                1. Chính Sách Bảo Mật &amp; Dữ Liệu Người Dùng
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              WaveLink Audio tôn trọng quyền riêng tư của người dùng và cam kết chỉ thu thập lượng dữ
              liệu tối thiểu cần thiết để vận hành trình phát audio, đồng bộ tiến trình nghe và bảo
              vệ tài khoản của bạn.
            </p>

            <div className="flex flex-col gap-2">
              <h3 className="font-comic font-extrabold text-sm sm:text-base text-[var(--ink-primary)]">
                1.1. Thông tin chúng tôi thu thập
              </h3>
              <ul className="list-disc pl-5 flex flex-col gap-1.5 text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
                <li>
                  <strong className="text-[var(--ink-primary)]">Thông tin tài khoản:</strong> Tên
                  đăng nhập, tên hiển thị, địa chỉ email (khi đăng ký hoặc liên kết Google), ảnh đại
                  diện và mã định danh tài khoản. Mật khẩu truyền thống được băm một chiều bảo mật
                  trên máy chủ, không lưu dưới dạng văn bản thuần.
                </li>
                <li>
                  <strong className="text-[var(--ink-primary)]">Dữ liệu sử dụng &amp; tiến trình nghe:</strong>{' '}
                  Danh sách audio yêu thích, tập đang nghe, mốc thời gian dừng gần nhất (giây), tốc
                  độ phát ưu tiên và lịch sử đóng góp liên kết YouTube công khai.
                </li>
                <li>
                  <strong className="text-[var(--ink-primary)]">Thông tin giao dịch VIP:</strong> Mã
                  đơn hàng, gói dịch vụ, thời hạn hiệu lực và trạng thái thanh toán do cổng{' '}
                  <strong className="text-[var(--ink-primary)]">PayOS / VietQR</strong> phản hồi.
                  WaveLink không lưu trữ số thẻ ngân hàng, mã PIN hay thông tin đăng nhập ngân hàng
                  của bạn.
                </li>
                <li>
                  <strong className="text-[var(--ink-primary)]">Dữ liệu kỹ thuật cơ bản:</strong>{' '}
                  Tùy chọn giao diện (Light Paper / Dark Ink), cài đặt thông báo và hàng đợi đồng bộ
                  ngoại tuyến (Offline Queue) trong bộ nhớ trình duyệt.
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="font-comic font-extrabold text-sm sm:text-base text-[var(--ink-primary)]">
                1.2. Mục đích sử dụng &amp; cam kết không chia sẻ trái phép
              </h3>
              <ul className="list-disc pl-5 flex flex-col gap-1.5 text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
                <li>
                  Đồng bộ chính xác tập và giây đang nghe giữa điện thoại, máy tính bảng và máy tính.
                </li>
                <li>
                  Xác thực đăng nhập an toàn, kích hoạt quyền lợi gói VIP và xử lý yêu cầu hỗ trợ /
                  hoàn tiền.
                </li>
                <li>
                  WaveLink <strong className="text-[var(--ink-primary)]">không bán, cho thuê hoặc trao đổi</strong>{' '}
                  dữ liệu cá nhân của bạn cho bên thứ ba phục vụ quảng cáo thương mại.
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="font-comic font-extrabold text-sm sm:text-base text-[var(--ink-primary)]">
                1.3. Quyền kiểm soát dữ liệu của bạn
              </h3>
              <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
                Bạn có quyền xem, chỉnh sửa tên hiển thị, ảnh đại diện, ảnh bìa hoặc xóa bộ nhớ
                tạm cục bộ bất cứ lúc nào tại trang{' '}
                <Link to="/settings" className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4">
                  Cài đặt (/settings)
                </Link>
                . Nếu muốn yêu cầu xóa vĩnh viễn tài khoản và dữ liệu cá nhân liên quan, vui lòng gửi
                yêu cầu hỗ trợ trong mục Cài đặt hoặc qua kênh liên hệ ở Mục 7.
              </p>
            </div>
          </section>

          {/* Section 2: Google OAuth 2.0 Disclosure */}
          <section
            id="google-oauth"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <ShieldCheck className="w-5 h-5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                2. Tích Hợp Đăng Nhập Google (Google OAuth 2.0)
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              WaveLink cung cấp tính năng đăng nhập và liên kết tài khoản qua Google OAuth 2.0 để
              giúp người dùng truy cập nhanh chóng và an toàn hơn.
            </p>

            <div className="rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-accent-soft)] p-4 flex flex-col gap-2">
              <p className="text-xs sm:text-sm font-extrabold text-[var(--ink-primary)]">
                Phạm vi quyền (Scopes) WaveLink yêu cầu từ Google:
              </p>
              <ul className="list-disc pl-5 flex flex-col gap-1 text-xs sm:text-sm font-semibold text-[var(--ink-secondary)]">
                <li>
                  <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--surface-card)] border border-[var(--border-ink)]">
                    openid
                  </code>
                  : Xác thực định danh duy nhất (<span className="font-mono text-xs">sub</span>) của
                  tài khoản Google.
                </li>
                <li>
                  <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--surface-card)] border border-[var(--border-ink)]">
                    profile
                  </code>
                  : Lấy tên hiển thị và ảnh đại diện Google để hiển thị trên hồ sơ và phòng chat cộng
                  đồng.
                </li>
                <li>
                  <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--surface-card)] border border-[var(--border-ink)]">
                    email
                  </code>
                  : Lấy địa chỉ email để định danh tài khoản, liên kết đăng nhập một chạm và nhận
                  biên lai/hỗ trợ thanh toán PayOS khi nâng cấp VIP.
                </li>
              </ul>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              WaveLink <strong>không</strong> yêu cầu quyền truy cập Google Drive, Gmail, Danh bạ
              hay quản lý kênh YouTube cá nhân của bạn thông qua Google OAuth. Việc sử dụng thông tin
              nhận được từ Google API tuân thủ chính sách{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4 inline-flex items-center gap-1"
              >
                <span>Google API Services User Data Policy</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
              , bao gồm các yêu cầu về Limited Use.
            </p>
          </section>

          {/* Section 3: Terms of Service */}
          <section
            id="terms"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <FileText className="w-5 h-5 text-[#8338EC] dark:text-[#C084FC] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                3. Điều Khoản Sử Dụng Dịch Vụ
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              Khi truy cập và sử dụng nền tảng WaveLink tại{' '}
              <span className="font-mono text-xs">{siteUrl}</span> hoặc qua ứng dụng Android/PWA, bạn
              đồng ý tuân thủ các quy định sau:
            </p>

            <ul className="list-disc pl-5 flex flex-col gap-2 text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              <li>
                <strong className="text-[var(--ink-primary)]">Sử dụng đúng mục đích:</strong>{' '}
                WaveLink phục vụ nhu cầu nghe sách nói, podcast, talkshow và nội dung âm thanh hợp
                pháp từ liên kết YouTube công khai. Nghiêm cấm hành vi khai thác API tự động (bot,
                scrape hàng loạt), tấn công làm gián đoạn dịch vụ hoặc phát tán mã độc.
              </li>
              <li>
                <strong className="text-[var(--ink-primary)]">Tài khoản &amp; Chế độ Khách:</strong>{' '}
                Chế độ Khách (Guest) cho phép nghe thử ngay lập tức; tuy nhiên để đồng bộ tiến trình
                lâu dài đa thiết bị và nâng cấp VIP, người dùng nên đăng ký tài khoản hoặc đăng nhập
                Google. Bạn có trách nhiệm bảo mật thông tin đăng nhập của mình.
              </li>
              <li>
                <strong className="text-[var(--ink-primary)]">Hạn mức sử dụng hợp lý:</strong> Tài
                khoản miễn phí có hạn mức nhập liên kết YouTube tối đa 5 lượt/ngày (theo cấu hình
                hệ thống). Tài khoản VIP được mở rộng quyền lợi không giới hạn lượt nhập và truy cập
                nội dung gắn nhãn VIP.
              </li>
              <li>
                <strong className="text-[var(--ink-primary)]">Quy tắc Cộng đồng:</strong> Tại mục{' '}
                <Link to="/community" className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4">
                  Cộng đồng (/community)
                </Link>
                , nghiêm cấm ngôn từ thù ghét, spam quảng cáo, lừa đảo hoặc chia sẻ liên kết độc hại.
                Ban quản trị có quyền ẩn bình luận hoặc khóa tài khoản vi phạm nghiêm trọng.
              </li>
            </ul>
          </section>

          {/* Section 4: Copyright & YouTube Content Policy */}
          <section
            id="copyright"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <Scale className="w-5 h-5 text-[#C81E2B] dark:text-[#F87171] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                4. Bản Quyền Nội Dung &amp; Cơ Chế Khiếu Nại (DMCA)
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              WaveLink hoạt động như một trình lập chỉ mục và giao diện phát lại thông minh từ các
              liên kết YouTube công khai do người dùng hoặc quản trị viên đóng góp. Hệ thống{' '}
              <strong className="text-[var(--ink-primary)]">
                không lưu trữ vĩnh viễn tệp âm thanh/video bản quyền
              </strong>{' '}
              lên máy chủ lưu trữ để phân phối lại dưới dạng tải về trái phép.
            </p>

            <div className="rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] p-4 flex flex-col gap-2">
              <h3 className="font-comic font-extrabold text-sm text-[var(--ink-primary)]">
                Quy trình tiếp nhận &amp; xử lý gỡ bỏ nội dung vi phạm bản quyền
              </h3>
              <p className="text-xs sm:text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
                Nếu bạn là chủ sở hữu bản quyền hoặc đại diện hợp pháp phát hiện liên kết hoặc mô tả
                audio trên WaveLink xâm phạm quyền sở hữu trí tuệ của mình, vui lòng gửi yêu cầu kèm
                đường dẫn liên quan qua mục{' '}
                <strong className="text-[var(--ink-primary)]">
                  Gửi Khiếu Nại / Bản quyền nội dung (DMCA)
                </strong>{' '}
                tại{' '}
                <Link to="/settings" className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4">
                  Cài đặt
                </Link>
                . Chúng tôi sẽ rà soát và gỡ bỏ hoặc vô hiệu hóa liên kết vi phạm trong vòng{' '}
                <strong className="text-[var(--ink-primary)]">24–48 giờ làm việc</strong>.
              </p>
            </div>
          </section>

          {/* Section 5: VIP Billing & Refund Policy */}
          <section
            id="billing"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <CreditCard className="w-5 h-5 text-[#B45309] dark:text-[#FBBF24] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                5. Gói Hội Viên VIP, Thanh Toán PayOS &amp; Hoàn Tiền
              </h2>
            </div>

            <ul className="list-disc pl-5 flex flex-col gap-2 text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              <li>
                <strong className="text-[var(--ink-primary)]">Cổng thanh toán:</strong> Các gói
                nâng cấp VIP tại{' '}
                <Link to="/membership" className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4">
                  Gói VIP (/membership)
                </Link>{' '}
                được thanh toán qua mã VietQR thông qua cổng thanh toán{' '}
                <strong className="text-[var(--ink-primary)]">PayOS</strong>. Thời hạn VIP được
                kích hoạt tự động ngay sau khi hệ thống nhận được xác nhận giao dịch hợp lệ.
              </li>
              <li>
                <strong className="text-[var(--ink-primary)]">Chính sách hoàn tiền:</strong> Hoàn
                tiền <strong className="text-[var(--ink-primary)]">100% trong vòng 7 ngày đầu</strong>{' '}
                kể từ thời điểm thanh toán nếu người dùng gặp lỗi kỹ thuật nghiêm trọng từ phía hệ
                thống WaveLink mà đội ngũ hỗ trợ không thể khắc phục được.
              </li>
              <li>
                <strong className="text-[var(--ink-primary)]">Hủy gói &amp; hỗ trợ đơn hàng:</strong>{' '}
                Người dùng có thể gửi yêu cầu kiểm tra đơn hàng, khiếu nại giao dịch hoặc yêu cầu
                hoàn tiền trực tiếp trong trang{' '}
                <Link to="/settings" className="text-[#1D4ED8] dark:text-[#60A5FA] font-bold underline underline-offset-4">
                  Cài đặt
                </Link>{' '}
                (mục Yêu cầu Hoàn tiền / Hỗ trợ). Thời gian phản hồi tiêu chuẩn trong vòng 24 giờ.
              </li>
            </ul>
          </section>

          {/* Section 6: PWA, Local Storage & Android App */}
          <section
            id="mobile-pwa"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-3.5 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <Smartphone className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                6. Bộ Nhớ Cục Bộ, PWA &amp; Ứng Dụng Android
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              Để đảm bảo phát nhạc mượt mà ngay cả khi tắt màn hình hoặc mạng chập chờn, WaveLink sử
              dụng một số cơ chế lưu trữ và quyền thiết bị chuẩn mực:
            </p>

            {/* Native HTML <details> disclosures for Find-in-Page & Accessibility */}
            <div className="flex flex-col gap-2.5">
              <details className="group rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] open:bg-[var(--surface-card)] transition-colors">
                <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer font-extrabold text-xs sm:text-sm text-[var(--ink-primary)] list-none select-none">
                  <span>Bộ nhớ cục bộ (localStorage) &amp; Service Worker Cache</span>
                  <ChevronDown className="w-4 h-4 shrink-0 transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="px-4 pb-3.5 pt-1 text-xs sm:text-sm font-medium text-[var(--ink-secondary)] leading-relaxed border-t border-[var(--border-ink)]/20">
                  Lưu phiên đăng nhập, giao diện Sáng/Tối, danh sách tập vừa nghe và hàng đợi đồng
                  bộ ngoại tuyến để bạn có thể mở lại ứng dụng tức thì. Bạn có thể xóa cache bất kỳ
                  lúc nào trong Cài đặt mà không làm mất dữ liệu tài khoản trên đám mây.
                </div>
              </details>

              <details className="group rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] open:bg-[var(--surface-card)] transition-colors">
                <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer font-extrabold text-xs sm:text-sm text-[var(--ink-primary)] list-none select-none">
                  <span>Quyền phát nền &amp; Thông báo trên ứng dụng Android APK</span>
                  <ChevronDown className="w-4 h-4 shrink-0 transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="px-4 pb-3.5 pt-1 text-xs sm:text-sm font-medium text-[var(--ink-secondary)] leading-relaxed border-t border-[var(--border-ink)]/20">
                  Ứng dụng Android WaveLink chỉ sử dụng dịch vụ chạy nền (Foreground Media Service)
                  để giữ luồng âm thanh không bị ngắt khi khóa màn hình và hiển thị điều khiển phát
                  (Phát/Tạm dừng/Tua) trên thanh thông báo. Ứng dụng không thu thập vị trí GPS, danh
                  bạ hay tệp tin riêng tư trên điện thoại.
                </div>
              </details>

              <details className="group rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] open:bg-[var(--surface-card)] transition-colors">
                <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer font-extrabold text-xs sm:text-sm text-[var(--ink-primary)] list-none select-none">
                  <span>Thông báo đẩy trình duyệt (Web Push Notifications)</span>
                  <ChevronDown className="w-4 h-4 shrink-0 transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="px-4 pb-3.5 pt-1 text-xs sm:text-sm font-medium text-[var(--ink-secondary)] leading-relaxed border-t border-[var(--border-ink)]/20">
                  Chỉ kích hoạt khi bạn chủ động cho phép trong trình duyệt và bật trong mục Thông
                  báo của Cài đặt. Bạn có thể tắt quyền nhận từng loại thông báo (Audio mới, VIP, Hệ
                  thống) bất kỳ lúc nào.
                </div>
              </details>
            </div>
          </section>

          {/* Section 7: Contact & Legal Support */}
          <section
            id="contact"
            tabIndex={-1}
            className="card-comic p-5 sm:p-6 flex flex-col gap-4 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div className="flex items-center gap-2.5 border-b-2 border-[var(--border-ink)] pb-2.5">
              <Mail className="w-5 h-5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" strokeWidth={2.5} />
              <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)]">
                7. Thông Tin Liên Hệ &amp; Tiếp Nhận Hỗ Trợ
              </h2>
            </div>

            <p className="text-sm font-medium text-[var(--ink-secondary)] leading-relaxed">
              Mọi thắc mắc về Chính sách Bảo mật, Điều khoản Sử dụng, yêu cầu xóa dữ liệu tài khoản,
              báo cáo bản quyền DMCA hoặc hỗ trợ giao dịch VIP, vui lòng liên hệ với đội ngũ vận
              hành WaveLink Audio qua các kênh chính thức dưới đây:
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] p-3.5 flex flex-col gap-1">
                <span className="text-[11px] font-black uppercase text-[var(--ink-muted)] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                  Trang web chính thức
                </span>
                <a
                  href={siteUrl}
                  className="text-xs sm:text-sm font-extrabold text-[#1D4ED8] dark:text-[#60A5FA] break-all underline underline-offset-4"
                >
                  {siteUrl}
                </a>
              </div>

              <div className="rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] p-3.5 flex flex-col gap-1">
                <span className="text-[11px] font-black uppercase text-[var(--ink-muted)] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" aria-hidden="true" />
                  Cổng tiếp nhận Ticket 24/7
                </span>
                <Link
                  to="/settings"
                  className="text-xs sm:text-sm font-extrabold text-[#1D4ED8] dark:text-[#60A5FA] underline underline-offset-4"
                >
                  Cài đặt &rarr; Khiếu nại / Hoàn tiền / DMCA
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Link to="/settings" className="btn-comic btn-comic-yellow text-xs py-2.5 px-4">
                <Mail className="w-4 h-4" strokeWidth={2.5} />
                <span>Mở Cài Đặt &amp; Gửi Hỗ Trợ</span>
              </Link>
              <Link to="/login" className="btn-comic text-xs py-2.5 px-4">
                <span>Đăng Nhập / Tài Khoản</span>
              </Link>
              <Link to="/home" className="btn-comic text-xs py-2.5 px-4">
                <span>Khám Phá Kho Audio</span>
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
