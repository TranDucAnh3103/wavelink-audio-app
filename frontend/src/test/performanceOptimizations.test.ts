import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  startBackgroundAudio,
  stopBackgroundAudio,
  isBackgroundAudioRunning,
} from '@/lib/backgroundAudioKeeper';
import { audioService, getAudioListMeta } from '@/services/audioService';
import { axiosClient } from '@/lib/axiosClient';

describe('Performance & Power Optimizations', () => {
  const originalWakeLock = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');

  beforeEach(() => {
    stopBackgroundAudio();
    localStorage.clear();
  });

  afterEach(() => {
    stopBackgroundAudio();
    vi.restoreAllMocks();
    if (originalWakeLock) {
      Object.defineProperty(navigator, 'wakeLock', originalWakeLock);
    } else {
      // @ts-expect-error test cleanup
      delete navigator.wakeLock;
    }
  });

  it('stream mode does not spawn silent <audio> anchor or request WakeLock by default', () => {
    const requestWakeLock = vi.fn().mockResolvedValue({ release: vi.fn() });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestWakeLock },
    });

    startBackgroundAudio({ engine: 'stream' });

    expect(isBackgroundAudioRunning()).toBe(true);
    expect(document.getElementById('wl-native-audio-anchor')).toBeNull();
    expect(requestWakeLock).not.toHaveBeenCalled();

    stopBackgroundAudio();
    expect(isBackgroundAudioRunning()).toBe(false);
  });

  it('attaches pagination meta from server response via getAudioListMeta without changing array return type', async () => {
    vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
      data: {
        success: true,
        data: [
          {
            id: 1,
            youtubeVideoId: 'vid001',
            youtubeUrl: 'https://youtube.com/watch?v=vid001',
            title: 'Sample Audio',
            author: 'Author',
            thumbnailUrl: '',
            totalDurationSeconds: 3600,
            formattedDuration: '1h 00m',
            categoryId: 1,
            categoryName: 'Chung',
            tags: [],
            status: 'ACTIVE',
            isVipOnly: false,
            episodes: [],
          },
        ],
        meta: {
          total: 48,
          page: 2,
          limit: 12,
          totalPages: 4,
        },
      },
    } as never);

    const items = await audioService.getAudios({ page: 2, limit: 12 }, true);
    expect(Array.isArray(items)).toBe(true);
    expect(items).toHaveLength(1);

    const meta = getAudioListMeta(items);
    expect(meta).toEqual({
      total: 48,
      page: 2,
      limit: 12,
      totalPages: 4,
    });
  });

  it('closes AudioContext when stopBackgroundAudio is called after youtube keepalive', () => {
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const suspendSpy = vi.fn().mockResolvedValue(undefined);
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    class MockAudioContext {
      state = 'running';
      sampleRate = 48000;
      currentTime = 0;
      destination = {};
      createBuffer = vi.fn().mockReturnValue({});
      createBufferSource = vi.fn().mockReturnValue({
        buffer: null,
        loop: false,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
      });
      createGain = vi.fn().mockReturnValue({
        gain: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      close = closeSpy;
      suspend = suspendSpy;
      resume = resumeSpy;
    }
    const origAC = window.AudioContext;
    (window as unknown as { AudioContext: typeof MockAudioContext }).AudioContext = MockAudioContext;

    try {
      startBackgroundAudio({ engine: 'youtube' });
      expect(isBackgroundAudioRunning()).toBe(true);
      stopBackgroundAudio();
      expect(isBackgroundAudioRunning()).toBe(false);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.AudioContext = origAC;
    }
  });

  it('falls back cleanly to full catalog when /audios/home-summary rejects with normalized ApiError HTTP 500', async () => {
    const getSpy = vi.spyOn(axiosClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/audios/home-summary')) {
        throw {
          status: 500,
          message: 'Error 1055 (42000): incompatible with sql_mode=only_full_group_by',
        };
      }
      if (url.includes('fields=catalog')) {
        return {
          data: {
            success: true,
            data: [
              {
                id: 189,
                youtubeVideoId: 'vid189',
                youtubeUrl: 'https://youtube.com/watch?v=vid189',
                title: 'Full Bộ Phổ Biến 2 Lượt Xem',
                author: 'Kênh Audio A',
                totalDurationSeconds: 100000,
                formattedDuration: '27h 46m',
                totalEpisodes: 5,
                viewCount: 2,
                categoryId: 1,
                categoryName: 'Tiên Hiệp',
                tags: [],
              },
              {
                id: 263,
                youtubeVideoId: 'vid263',
                youtubeUrl: 'https://youtube.com/watch?v=vid263',
                title: 'Trùng Sinh Cày Xuyên Đêm 149 Tiếng',
                author: 'Kênh Audio A',
                totalDurationSeconds: 538422,
                formattedDuration: '149h 33m',
                totalEpisodes: 10,
                viewCount: 1,
                categoryId: 1,
                categoryName: 'Trọng Sinh',
                tags: [],
              },
              {
                id: 10,
                youtubeVideoId: 'vid10',
                youtubeUrl: 'https://youtube.com/watch?v=vid10',
                title: 'Đấu Phá Thương Khung - Phần 1',
                author: 'Tác Giả Bộ Truyện',
                totalDurationSeconds: 36000,
                formattedDuration: '10h 00m',
                totalEpisodes: 3,
                viewCount: 0,
                categoryId: 1,
                categoryName: 'Huyền Huyễn',
                tags: [],
              },
              {
                id: 11,
                youtubeVideoId: 'vid11',
                youtubeUrl: 'https://youtube.com/watch?v=vid11',
                title: 'Đấu Phá Thương Khung - Phần 2',
                author: 'Tác Giả Bộ Truyện',
                totalDurationSeconds: 36000,
                formattedDuration: '10h 00m',
                totalEpisodes: 3,
                viewCount: 0,
                categoryId: 1,
                categoryName: 'Huyền Huyễn',
                tags: [],
              },
            ],
          },
        } as never;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const summary = await audioService.getHomeSummary(true);

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(summary.topPopular[0]?.id).toBe(189);
    expect(summary.topPopular[0]?.viewCount).toBe(2);
    expect(summary.marathonPicks[0]?.id).toBe(263);
    expect(summary.marathonPicks[0]?.totalDurationSeconds).toBe(538422);
    expect(summary.seriesCandidates).toHaveLength(4);
  });
});
