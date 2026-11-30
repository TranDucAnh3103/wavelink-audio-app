import React from 'react';

export interface WaveLinkLogoProps {
  /** 'mark' = icon vector, 'lockup' = icon + wordmark, 'animated' = kèm nhịp sóng chuyển động */
  variant?: 'mark' | 'lockup' | 'animated';
  /** Kích thước biểu tượng: xs (24px), sm (32px), md (40px), lg (56px), xl (88px) */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** Nhãn phụ trạng thái (VD: "Trực tuyến", "Ngoại tuyến") cho Sidebar desktop */
  subtitle?: string;
  /** Trạng thái kết nối server */
  isLive?: boolean;
  /** Hiển thị pill trạng thái LIVE / OFF cạnh wordmark trên mobile header */
  showLiveBadge?: boolean;
  /** Ẩn chữ ở tablet thu gọn (Sidebar 76px) và hiện ở lg+ */
  responsiveWordmark?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<WaveLinkLogoProps['size']>, number> = {
  xs: 24,
  sm: 32,
  md: 40,
  lg: 56,
  xl: 88,
};

/**
 * Biểu tượng nhận diện thương hiệu WaveLink độc bản theo ngôn ngữ Neo-Comic UI:
 * Khung tem Vàng Điện (#FFE600) bóng mực cứng (#111113), chữ W sóng âm phát sóng Đỏ (#C81E2B)
 * kết hợp nút Play Xanh Hoàng Gia (#1D4ED8) cân đối, sắc nét ở mọi kích thước.
 */
export const WaveLinkMarkSvg: React.FC<{
  px?: number;
  animated?: boolean;
  className?: string;
}> = ({ px = 40, animated = false, className = '' }) => (
  <svg
    width={px}
    height={px}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 overflow-visible ${animated ? 'wl-logo-animated' : ''} ${className}`}
  >
    {/* Hard Neo-Comic Ink Shadow Plate */}
    <rect x="9.5" y="9.5" width="49" height="49" rx="14" fill="#111113" />

    {/* Primary Volt-Yellow Comic Stamp Tile */}
    <rect
      x="5"
      y="5"
      width="49"
      height="49"
      rx="14"
      fill="#FFE600"
      stroke="#111113"
      strokeWidth="3"
    />

    {/* Acoustic Signal Emitter Dot above center crest */}
    <circle
      cx="23.5"
      cy="14.5"
      r="2.6"
      fill="#C81E2B"
      stroke="#111113"
      strokeWidth="1.6"
      className={animated ? 'wl-mark-dot' : undefined}
    />

    {/* Signature Acoustic "W" Waveform */}
    <path
      d="M12.5 22.5L18 38.5L23.5 23.5L29 38.5L34.5 22.5"
      stroke="#111113"
      strokeWidth="4.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={animated ? 'wl-mark-wave' : undefined}
    />

    {/* Interlocking Royal-Blue Play / Link Arrowhead */}
    <path
      d="M38.5 22L48 30.5L38.5 39Z"
      fill="#1D4ED8"
      stroke="#111113"
      strokeWidth="2.4"
      strokeLinejoin="round"
      className={animated ? 'wl-mark-play' : undefined}
    />
  </svg>
);

export const WaveLinkLogo: React.FC<WaveLinkLogoProps> = ({
  variant = 'lockup',
  size = 'md',
  subtitle,
  isLive = true,
  showLiveBadge = false,
  responsiveWordmark = false,
  className = '',
}) => {
  const px = SIZE_MAP[size];
  const isAnimated = variant === 'animated';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none min-w-0 ${className}`}>
      <WaveLinkMarkSvg
        px={px}
        animated={isAnimated}
        className="transition-transform duration-200 group-hover:-translate-y-0.5"
      />

      {variant !== 'mark' && (
        <span
          className={`${
            responsiveWordmark ? 'hidden lg:flex' : 'flex'
          } flex-col min-w-0 leading-none`}
        >
          <span className="font-comic font-black text-sm sm:text-base uppercase tracking-tight text-[var(--ink-primary)] leading-none flex items-center gap-1.5">
            <span className="inline-flex items-baseline">
              <span>Wave</span>
              <span className="text-[#1D4ED8] dark:text-[#60A5FA]">Link</span>
            </span>

            {showLiveBadge && (
              <span
                title={isLive ? 'Kết nối máy chủ ổn định' : 'Đang ở chế độ ngoại tuyến'}
                className={`inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded-full border border-[#111113] leading-none ${
                  isLive ? 'bg-[#0F766E] text-white' : 'bg-[#F4A261] text-[#111113]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                {isLive ? 'LIVE' : 'OFF'}
              </span>
            )}
          </span>

          {subtitle && (
            <span className="text-[10px] font-bold text-[var(--ink-muted)] mt-1 flex items-center gap-1.5 leading-none">
              <span
                className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                  isLive ? 'bg-[#0F766E] dark:bg-[#2A9D8F]' : 'bg-[#F4A261]'
                }`}
              />
              <span className="truncate">{subtitle}</span>
            </span>
          )}
        </span>
      )}
    </span>
  );
};
