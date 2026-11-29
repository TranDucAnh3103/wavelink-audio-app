import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';
import { getSiteUrl } from '@/lib/siteConfig';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  title: 'WaveLink - Nền Tảng Nghe Audio Từ Video YouTube Tắt Màn Hình',
  description:
    'Thưởng thức sách nói, podcast, bài giảng, âm nhạc trọn vẹn từ video YouTube mà không cần bật sáng màn hình. Tự động hẹn giờ tắt nhạc, trải nghiệm mượt mà, tiện lợi.',
  alternates: {
    canonical: `${siteUrl}/home`,
  },
};

export default function RootHomePage() {
  permanentRedirect('/home');
}
