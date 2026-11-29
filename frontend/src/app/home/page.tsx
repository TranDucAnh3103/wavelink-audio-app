import React from 'react';
import type { Metadata } from 'next';
import { HomePage } from '@/pages/HomePage';
import { getSiteUrl } from '@/lib/siteConfig';
import { fetchServerHomeData } from '@/lib/serverAudio';
import { buildPlayerPath } from '@/lib/slug';

const siteUrl = getSiteUrl();

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Trang Chủ | WaveLink Audio',
  description:
    'Khám phá kho audio, sách nói, podcast, talkshow tổng hợp từ video YouTube phong phú trên WaveLink.',
  alternates: {
    canonical: `${siteUrl}/home`,
  },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    url: `${siteUrl}/home`,
    title: 'Trang Chủ | WaveLink Audio',
    description:
      'Khám phá kho audio, sách nói, podcast, talkshow tổng hợp từ video YouTube phong phú trên WaveLink.',
    images: [{ url: '/wavelink-icon.png', width: 512, height: 512, alt: 'WaveLink Audio' }],
  },
};

export default async function HomeRoutePage() {
  const homeData = await fetchServerHomeData();
  const featuredItems = (homeData.catalogAudios.length > 0 ? homeData.catalogAudios : homeData.audios).slice(0, 10);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
        url: `${siteUrl}/home`,
        name: 'WaveLink Audio',
        description: 'Nghe Audio Từ Video YouTube Không Bị Gián Đoạn',
        potentialAction: [
          {
            '@type': 'SearchAction',
            target: {
              '@type': 'EntryPoint',
              urlTemplate: `${siteUrl}/library?search={search_term_string}`,
            },
            'query-input': 'required name=search_term_string',
          },
        ],
      },
      {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: 'WaveLink Audio',
        url: `${siteUrl}/home`,
        logo: `${siteUrl}/wavelink-icon.png`,
      },
      ...(featuredItems.length > 0
        ? [
            {
              '@type': 'ItemList',
              name: 'Audio & Podcast Nổi Bật trên WaveLink',
              itemListElement: featuredItems.map((item, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                url: `${siteUrl}${buildPlayerPath(item)}`,
                name: item.title,
              })),
            },
          ]
        : []),
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <HomePage
        initialAudios={homeData.audios}
        initialCatalogAudios={homeData.catalogAudios}
        initialCategories={homeData.categories}
        initialStats={homeData.stats}
      />
    </>
  );
}
