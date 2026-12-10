import { describe, it, expect } from 'vitest';
import { getRelatedAudios, filterRelatedAudios } from '@/lib/relatedAudios';
import { extractSeriesBaseTitle, extractSeriesPartInfo } from '@/lib/seriesGrouping';
import { AudioItem } from '@/types';

function makeAudio(
  id: number,
  title: string,
  options: {
    author?: string;
    categoryId?: number;
    categoryName?: string;
    tags?: string[];
    viewCount?: number;
    createdAt?: string;
  } = {}
): AudioItem {
  return {
    id,
    youtubeVideoId: `vid-${id}`,
    youtubeUrl: `https://youtube.com/watch?v=vid-${id}`,
    title,
    author: options.author ?? 'Thỏ Con Audio',
    categoryId: options.categoryId ?? 1,
    categoryName: options.categoryName ?? 'Đô Thị',
    tags: options.tags ?? [],
    thumbnailUrl: `https://img.youtube.com/vi/vid-${id}/hqdefault.jpg`,
    totalDurationSeconds: 7200,
    formattedDuration: '2h 00m',
    totalEpisodes: 5,
    viewCount: options.viewCount ?? 100,
    createdAt: options.createdAt ?? `2026-01-${String((id % 28) + 1).padStart(2, '0')}T00:00:00Z`,
  };
}

describe('Related Audios Upgraded Engine', () => {
  it('ranks all 5 parts of a series (both larger and smaller) in circular continuation order', () => {
    const parts: AudioItem[] = [
      makeAudio(101, '[Full] Trọng Sinh Đô Thị Tu Tiên - Phần 1', { tags: ['Full', 'Trọng Sinh'], viewCount: 900 }),
      makeAudio(102, 'Trọng Sinh Đô Thị Tu Tiên - Phần 2', { tags: ['Full', 'Trọng Sinh'], viewCount: 800 }),
      makeAudio(103, 'Trọng Sinh Đô Thị Tu Tiên - Phần 3', { tags: ['Full', 'Trọng Sinh'], viewCount: 700 }),
      makeAudio(104, 'Trọng Sinh Đô Thị Tu Tiên - Phần 4', { tags: ['Full', 'Trọng Sinh'], viewCount: 600 }),
      makeAudio(105, 'Trọng Sinh Đô Thị Tu Tiên - Phần 5 (End)', { tags: ['Full', 'Trọng Sinh'], viewCount: 500 }),
      makeAudio(201, 'Truyện Đô Thị Khác Siêu Hot', { tags: ['Full', 'Trọng Sinh'], viewCount: 99999 }),
    ];

    // Viewing Part 3 -> [4, 5, 1, 2]
    const fromPart3 = getRelatedAudios(parts[2], parts);
    const seriesFrom3 = filterRelatedAudios(fromPart3, 'series');
    expect(seriesFrom3.map((m) => m.audio.id)).toEqual([104, 105, 101, 102]);
    expect(seriesFrom3.map((m) => m.partRelation)).toEqual(['next', 'later', 'earlier', 'prev']);
    expect(fromPart3[0].primaryLabel).toBe('Cùng bộ');
    expect(fromPart3[4].audio.id).toBe(201);

    // Viewing Part 5 -> all smaller parts [1, 2, 3, 4], Part 4 marked prev
    const fromPart5 = getRelatedAudios(parts[4], parts);
    const seriesFrom5 = filterRelatedAudios(fromPart5, 'series');
    expect(seriesFrom5.map((m) => m.audio.id)).toEqual([101, 102, 103, 104]);
    expect(seriesFrom5[3].partRelation).toBe('prev');

    // Viewing Part 1 -> [2, 3, 4, 5], Part 2 marked next
    const fromPart1 = getRelatedAudios(parts[0], parts);
    const seriesFrom1 = filterRelatedAudios(fromPart1, 'series');
    expect(seriesFrom1.map((m) => m.audio.id)).toEqual([102, 103, 104, 105]);
    expect(seriesFrom1[0].partRelation).toBe('next');
  });

  it('handles Vietnamese YouTube title decorations, subtitles, channel suffixes, and tone variants', () => {
    const catalog: AudioItem[] = [
      makeAudio(1, '【Full】Đại Phụng Đả Canh Nhân - Phần 1: Khởi Đầu | KinN Truyện Audio', {
        author: 'KinN Truyện Audio',
        categoryId: 2,
        categoryName: 'Tiên Hiệp',
      }),
      makeAudio(2, 'Full Bộ | Đại Phụng Đả Canh Nhân P.2', {
        author: 'KinN Truyện Audio',
        categoryId: 2,
        categoryName: 'Tiên Hiệp',
      }),
      makeAudio(3, 'Full---Đại Phụng Đả Canh Nhân (Phần 3/5) - Trường An Bí Ẩn', {
        author: 'KinN Truyện Audio',
        categoryId: 2,
        categoryName: 'Tiên Hiệp',
      }),
      makeAudio(4, 'Đại Phụng Đả Canh Nhân Part 4 of 5', {
        author: 'KinN Truyện Audio',
        categoryId: 2,
        categoryName: 'Tiên Hiệp',
      }),
      makeAudio(5, 'ĐẠI PHỤNG ĐẢ CANH NHÂN - Phần 5 (Hết)', {
        author: 'KinN Truyện Audio',
        categoryId: 2,
        categoryName: 'Tiên Hiệp',
      }),
    ];

    const matches = getRelatedAudios(catalog[2], catalog);
    const seriesMatches = filterRelatedAudios(matches, 'series');
    expect(seriesMatches.map((m) => m.audio.id)).toEqual([4, 5, 1, 2]);

    // Tone variant Hòa vs Hoà
    const toneA = makeAudio(10, 'Thái Cổ Hòa Thần - Phần 1', { author: 'Kênh A' });
    const toneB = makeAudio(11, 'Thái Cổ Hoà Thần - Phần 2', { author: 'Kênh A' });
    const toneMatches = getRelatedAudios(toneA, [toneA, toneB]);
    expect(toneMatches).toHaveLength(1);
    expect(toneMatches[0].isSameSeries).toBe(true);
    expect(toneMatches[0].partNumber).toBe(2);
  });

  it('infers implicit Part 1, supports chapter range series, and ignores Full N Tập counts', () => {
    const implicitCatalog: AudioItem[] = [
      makeAudio(1, 'Vạn Cổ Thần Đế', { author: 'Audio A' }),
      makeAudio(2, 'Vạn Cổ Thần Đế - Phần 2', { author: 'Audio A' }),
      makeAudio(3, 'Vạn Cổ Thần Đế - Phần 3', { author: 'Audio A' }),
      makeAudio(4, 'Vạn Cổ Thần Đế - Phần 4', { author: 'Audio A' }),
    ];

    const fromPart2 = filterRelatedAudios(getRelatedAudios(implicitCatalog[1], implicitCatalog), 'series');
    expect(fromPart2.map((m) => m.audio.id)).toEqual([3, 4, 1]);
    expect(fromPart2[2].partNumber).toBe(1);
    expect(fromPart2[2].partRelation).toBe('prev');

    const rangeCatalog: AudioItem[] = [
      makeAudio(11, 'Phàm Nhân Tu Tiên - Tập 1-50', { author: 'Audio B' }),
      makeAudio(12, 'Phàm Nhân Tu Tiên - Tập 51-100', { author: 'Audio B' }),
      makeAudio(13, 'Phàm Nhân Tu Tiên - Tập 101-150', { author: 'Audio B' }),
      makeAudio(14, 'Phàm Nhân Tu Tiên - Tập 151-200', { author: 'Audio B' }),
    ];
    const fromRange2 = filterRelatedAudios(getRelatedAudios(rangeCatalog[1], rangeCatalog), 'series');
    expect(fromRange2.map((m) => m.audio.id)).toEqual([13, 14, 11]);

    // Full 700 Tập must NOT be parsed as partNumber=700
    expect(extractSeriesPartInfo('Full 700 Tập | HÓA THÀNH THẦN THỤ').partNumber).toBeNull();
    expect(extractSeriesBaseTitle('Full 700 Tập | HÓA THÀNH THẦN THỤ')).toBe('HÓA THÀNH THẦN THỤ');
  });

  it('suppresses generic genre phrases and generic tags like Full from causing false matches', () => {
    const cur = makeAudio(1, 'Xuyên Không Cao Võ Mỗi Giây Tăng Một Năm Tu Vi, Ta Vô Địch Chư Thiên', {
      author: 'Thỏ Con Audio',
      categoryId: 10,
      categoryName: 'Xuyên Không',
      tags: ['Full', 'Cao Võ'],
    });
    const unrelatedDiffCat = makeAudio(
      2,
      'Full - Xuyên Không Cao Võ - Ta Có Thể Rút Thiên Phú Từ Tương Lai',
      {
        author: 'KinN Truyện Audio',
        categoryId: 99,
        categoryName: 'Huyền Huyễn',
        tags: ['Full', 'Truyện Audio'],
      }
    );
    const sameCatOnly = makeAudio(3, 'Full Bộ | Xuyên Không Kích Hoạt Hệ Thống Lãnh Chúa', {
      author: 'KinN Truyện Audio',
      categoryId: 10,
      categoryName: 'Xuyên Không',
      tags: ['Full'],
    });

    const matches = getRelatedAudios(cur, [cur, unrelatedDiffCat, sameCatOnly]);
    expect(matches.some((m) => m.audio.id === 2)).toBe(false);
    expect(matches).toHaveLength(1);
    expect(matches[0].audio.id).toBe(3);
    expect(matches[0].primaryLabel).toBe('Cùng thể loại');
    expect(matches[0].isSameSeries).toBe(false);
    expect(matches[0].reasons).toEqual(['category']);
  });
});
