import React from 'react';
import type { Metadata } from 'next';
import { PolicyPage } from '@/pages/PolicyPage';
import { getSiteUrl } from '@/lib/siteConfig';

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  title: 'Chính Sách Bảo Mật & Điều Khoản Sử Dụng | WaveLink Audio',
  description:
    'Chính sách bảo mật dữ liệu người dùng, tích hợp Google OAuth 2.0, điều khoản sử dụng dịch vụ, bản quyền DMCA và chính sách hoàn tiền VIP của WaveLink Audio.',
  alternates: {
    canonical: `${siteUrl}/policy`,
  },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    url: `${siteUrl}/policy`,
    title: 'Chính Sách Bảo Mật & Điều Khoản Sử Dụng | WaveLink Audio',
    description:
      'Thông tin minh bạch về quyền riêng tư, xác thực Google OAuth, bản quyền nội dung và thanh toán VIP trên WaveLink Audio.',
    images: [{ url: '/wavelink-icon.png', width: 512, height: 512, alt: 'WaveLink Policy' }],
  },
};

export default function PolicyRoutePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: 'Chính Sách Bảo Mật & Điều Khoản Sử Dụng | WaveLink Audio',
    url: `${siteUrl}/policy`,
    inLanguage: 'vi-VN',
    isPartOf: {
      '@type': 'WebSite',
      name: 'WaveLink Audio',
      url: `${siteUrl}/home`,
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <PolicyPage />
    </>
  );
}
