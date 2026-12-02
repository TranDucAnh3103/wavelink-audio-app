import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { usePlayerStore } from '@/stores/playerStore';
import { useAuthStore } from '@/stores/authStore';
import { audioService } from '@/services/audioService';
import { api } from '@/services/api';
import { initMobileBridge } from '@/lib/mobileBridge';
import { toast } from '@/components/ui/Toast';
import {
  buildGoogleOAuthUrl,
  GOOGLE_CLIENT_ID,
  isMobileOAuthState,
  MOBILE_OAUTH_STATE_LINK,
  MOBILE_OAUTH_STATE_LOGIN,
  parseGoogleOAuthHash,
  startMobileGoogleOAuth,
} from '@/lib/googleOAuth';
import type { AudioItem } from '@/types';

function createMockAudioElement(initialDuration = 7200) {
  const el = document.createElement('audio');
  let backingTime = 0;
  let backingPaused = true;

  el.load = vi.fn();
  el.play = vi.fn().mockImplementation(async () => {
    backingPaused = false;
  });
  el.pause = vi.fn().mockImplementation(() => {
    backingPaused = true;
  });

  Object.defineProperty(el, 'currentTime', {
    configurable: true,
    get: () => backingTime,
    set: (val: number) => {
      backingTime = val;
    },
  });
  Object.defineProperty(el, 'duration', {
    configurable: true,
    get: () => initialDuration,
  });
  Object.defineProperty(el, 'readyState', {
    configurable: true,
    get: () => 4,
  });
  Object.defineProperty(el, 'paused', {
    configurable: true,
    get: () => backingPaused,
  });

  return {
    el,
    setBackingTime: (t: number) => {
      backingTime = t;
    },
    setBackingPaused: (p: boolean) => {
      backingPaused = p;
    },
  };
}

function makeMultiEpAudio(overrides: Partial<AudioItem> = {}): AudioItem {
  return {
    id: 700,
    youtubeVideoId: 'vid_sleep_700',
    youtubeUrl: 'https://www.youtube.com/watch?v=vid_sleep_700',
    title: 'Đấu Phá Thương Khung',
    author: 'Thiên Tằm Thổ Đậu',
    categoryId: 1,
    thumbnailUrl: 'https://example.com/700.jpg',
    totalDurationSeconds: 7200,
    formattedDuration: '02:00:00',
    totalEpisodes: 2,
    status: 'ACTIVE',
    episodes: [
      {
        id: 7001,
        episodeNumber: 1,
        title: 'Tập 1',
        startSeconds: 0,
        endSeconds: 3600,
        duration: 3600,
      },
      {
        id: 7002,
        episodeNumber: 2,
        title: 'Tập 2',
        startSeconds: 3600,
        endSeconds: 7200,
        duration: 3600,
      },
    ],
    ...overrides,
  };
}

describe('Sleep Timer End-of-Episode Resume, Auto-Next & Mobile OAuth', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({
      user: { id: 10, username: 'tester', role: 'USER', membership: 'FREE', isGuest: false },
      token: 'tok',
      isLoading: false,
      isInitialized: true,
      isLive: true,
    });
    usePlayerStore.getState().reset();
  });

  afterEach(() => {
    delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    usePlayerStore.getState().reset();
  });

  it('advances to Tập 2 (instead of resetting Tập 1 to 0) when pressing Play after sleepTimer end_of_episode stops Tập 1', async () => {
    const { el, setBackingTime, setBackingPaused } = createMockAudioElement(7200);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_sleep_700',
      videoId: 'vid_sleep_700',
      streamPath: '/stream/vid_sleep_700?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_sleep_700?st=tok',
      expiresAt: '2026-12-03T00:00:00Z',
    });

    const audio = makeMultiEpAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().play(audio, audio.episodes![0], 3590);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingTime(3600);
    setBackingPaused(false);

    usePlayerStore.getState().setSleepTimerEndOfEpisode();
    expect(usePlayerStore.getState().sleepTimerMode).toBe('end_of_episode');

    // Episode 1 finishes -> sleep timer pauses right at end of Episode 1
    usePlayerStore.getState().handleEpisodeComplete();
    const afterSleepStop = usePlayerStore.getState();
    expect(afterSleepStop.isPlaying).toBe(false);
    expect(afterSleepStop.sleepTimerMode).toBeNull();
    expect(afterSleepStop.currentEpisode?.episodeNumber).toBe(1);
    expect(afterSleepStop.currentTime).toBe(3600);

    // User clicks Play / Tiếp tục -> MUST transition to Tập 2 at 0 (not reset Tập 1 to 0)
    usePlayerStore.getState().togglePlay();
    await Promise.resolve();

    const afterContinue = usePlayerStore.getState();
    expect(afterContinue.isPlaying).toBe(true);
    expect(afterContinue.currentEpisode?.id).toBe(7002);
    expect(afterContinue.currentEpisode?.episodeNumber).toBe(2);
    expect(afterContinue.currentTime).toBe(0);
    expect(el.currentTime).toBe(3600);
  });

  it('auto-advances from Tập 1 to Tập 2 even if <audio> paused at end boundary, and keeps Tập 2 playing', async () => {
    const { el, setBackingTime, setBackingPaused } = createMockAudioElement(7200);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_auto_701',
      videoId: 'vid_sleep_700',
      streamPath: '/stream/vid_sleep_700?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_sleep_700?st=tok',
      expiresAt: '2026-12-03T00:00:00Z',
    });

    const audio = makeMultiEpAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().play(audio, audio.episodes![0], 3598);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));

    // Simulate boundary reached while <audio> paused cleanly
    setBackingTime(3600);
    setBackingPaused(true);
    (el.play as ReturnType<typeof vi.fn>).mockClear();

    el.dispatchEvent(new Event('timeupdate'));

    const state = usePlayerStore.getState();
    expect(state.currentEpisode?.id).toBe(7002);
    expect(state.currentEpisode?.episodeNumber).toBe(2);
    expect(state.currentAudio?.currentEpisodeNumber).toBe(2);
    expect(state.currentTime).toBe(0);
    expect(state.isPlaying).toBe(true);
    expect(el.play).toHaveBeenCalled();
  });

  it('hydrates episodes while playing when started from a lite AudioItem without episodes, and advances at Tập 1 end', async () => {
    const { el, setBackingTime, setBackingPaused } = createMockAudioElement(7200);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_hyd_702',
      videoId: 'vid_sleep_700',
      streamPath: '/stream/vid_sleep_700?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_sleep_700?st=tok',
      expiresAt: '2026-12-03T00:00:00Z',
    });

    const fullAudio = makeMultiEpAudio();
    const fetchSpy = vi.spyOn(api.audio, 'getAudioById').mockResolvedValue(fullAudio);

    const liteAudio: AudioItem = {
      ...fullAudio,
      episodes: undefined,
      totalEpisodes: 2,
      totalDurationSeconds: 3600,
    };

    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().play(liteAudio);

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(700));
    await vi.waitFor(() => expect(usePlayerStore.getState().currentAudio?.episodes).toHaveLength(2));

    el.dispatchEvent(new Event('loadedmetadata'));
    setBackingTime(3600);
    setBackingPaused(false);
    usePlayerStore.getState().handleEpisodeComplete();

    const after = usePlayerStore.getState();
    expect(after.currentEpisode?.episodeNumber).toBe(2);
    expect(after.isPlaying).toBe(true);
  });

  it('replays from 0 when pressing Play after finishing the LAST episode', async () => {
    const { el } = createMockAudioElement(7200);
    vi.spyOn(audioService, 'getStreamToken').mockResolvedValue({
      streamToken: 'tok_last_703',
      videoId: 'vid_sleep_700',
      streamPath: '/stream/vid_sleep_700?st=tok',
      streamUrl: 'https://stream.example.com/stream/vid_sleep_700?st=tok',
      expiresAt: '2026-12-03T00:00:00Z',
    });

    const audio = makeMultiEpAudio();
    usePlayerStore.getState().setAudioElement(el);
    usePlayerStore.getState().setEngineMode('stream');
    usePlayerStore.getState().play(audio, audio.episodes![1], 3600);
    await Promise.resolve();
    el.dispatchEvent(new Event('loadedmetadata'));

    usePlayerStore.getState().pause();
    usePlayerStore.setState({ currentTime: 3600, duration: 3600 });

    usePlayerStore.getState().togglePlay();
    await Promise.resolve();

    const st = usePlayerStore.getState();
    expect(st.currentEpisode?.episodeNumber).toBe(2);
    expect(st.currentTime).toBe(0);
    expect(st.isPlaying).toBe(true);
  });

  it('builds mobile Google OAuth URLs, posts native browser event, parses deep-link hash, and logs in via mobileBridge', async () => {
    const postMessageMock = vi.fn();
    (window as unknown as { ReactNativeWebView: { postMessage: typeof postMessageMock } }).ReactNativeWebView = {
      postMessage: postMessageMock,
    };

    const started = startMobileGoogleOAuth('login');
    expect(started).toBe(true);
    expect(postMessageMock).toHaveBeenCalledTimes(1);
    const posted = JSON.parse(postMessageMock.mock.calls[0][0]);
    expect(posted.type).toBe('WAVELINK_GOOGLE_OAUTH_START');
    expect(posted.payload.clientId).toBe(GOOGLE_CLIENT_ID);
    expect(posted.payload.mode).toBe('login');
    expect(posted.payload.url).toContain('accounts.google.com/o/oauth2/v2/auth');
    expect(posted.payload.url).toContain(`state=${MOBILE_OAUTH_STATE_LOGIN}`);
    expect(posted.payload.url).toContain('prompt=select_account');

    const linkUrl = buildGoogleOAuthUrl('link', true, 'https://wavelink-audio-app.zhost.education');
    expect(linkUrl).toContain(`state=${MOBILE_OAUTH_STATE_LINK}`);

    const parsed = parseGoogleOAuthHash(
      `#access_token=ya29.test&id_token=header.payload.sig&state=${MOBILE_OAUTH_STATE_LOGIN}`
    );
    expect(parsed).toMatchObject({
      accessToken: 'ya29.test',
      idToken: 'header.payload.sig',
      state: MOBILE_OAUTH_STATE_LOGIN,
    });
    expect(isMobileOAuthState(parsed?.state)).toBe(true);

    const googleLoginSpy = vi.spyOn(api.auth, 'googleLogin').mockResolvedValue({
      token: 'jwt_mobile_google',
      user: { id: 55, username: 'GoogleMobileUser', role: 'USER', membership: 'FREE', isGuest: false },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          name: 'GoogleMobileUser',
          email: 'mobile@gmail.com',
          picture: 'https://example.com/avatar.png',
          sub: 'g_55',
        }),
      })
    );

    const cleanup = initMobileBridge();
    window.__wavelinkMobileDispatch?.('googleOAuthCallback', {
      accessToken: 'ya29.test',
      state: MOBILE_OAUTH_STATE_LOGIN,
    });

    await vi.waitFor(() => expect(googleLoginSpy).toHaveBeenCalledTimes(1));
    expect(useAuthStore.getState().user?.username).toBe('GoogleMobileUser');
    expect(useAuthStore.getState().token).toBe('jwt_mobile_google');
    cleanup();
    vi.unstubAllGlobals();
  });

  it('handles native Google credential/cancel/error callbacks and keepAliveTick while preserving isPlaying during loading transitions', async () => {
    const postMessageMock = vi.fn();
    (window as unknown as { ReactNativeWebView: { postMessage: typeof postMessageMock } }).ReactNativeWebView = {
      postMessage: postMessageMock,
    };

    const infoSpy = vi.spyOn(toast, 'info').mockImplementation(() => '');
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
    const googleLoginSpy = vi.spyOn(api.auth, 'googleLogin').mockResolvedValue({
      token: 'jwt_native_picker',
      user: { id: 88, username: 'NativePickerUser', role: 'USER', membership: 'FREE', isGuest: false },
    });

    const payloadJson = JSON.stringify({
      name: 'NativePickerUser',
      email: 'picker@gmail.com',
      picture: 'https://example.com/native.png',
      sub: 'native_sub_88',
    });
    const fakeIdToken = `hdr.${btoa(payloadJson).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.sig`;

    const cleanup = initMobileBridge();

    // 1. Cancelled & Error native Google sign-in feedback
    window.__wavelinkMobileDispatch?.('googleOAuthCallback', {
      error: 'cancelled',
      state: MOBILE_OAUTH_STATE_LOGIN,
    });
    expect(infoSpy).toHaveBeenCalledWith('Đã hủy chọn tài khoản Google');

    window.__wavelinkMobileDispatch?.('googleOAuthCallback', {
      error: 'DEVELOPER_ERROR',
      state: MOBILE_OAUTH_STATE_LOGIN,
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('DEVELOPER_ERROR'));

    // 2. Credential login directly via Google ID Token from Credential Manager
    window.__wavelinkMobileDispatch?.('googleOAuthCallback', {
      credential: fakeIdToken,
      state: MOBILE_OAUTH_STATE_LOGIN,
    });
    await vi.waitFor(() => expect(googleLoginSpy).toHaveBeenCalledTimes(1));
    expect(useAuthStore.getState().user?.username).toBe('NativePickerUser');

    // 3. keepAliveTick dispatch + loading transition retains isPlaying=true for Foreground Service
    const origKeepAlive = usePlayerStore.getState().handleKeepAliveTick;
    const keepAliveSpy = vi.fn();
    usePlayerStore.setState({ handleKeepAliveTick: keepAliveSpy });
    try {
      window.__wavelinkMobileDispatch?.('keepAliveTick');
      expect(keepAliveSpy).toHaveBeenCalledTimes(1);
    } finally {
      usePlayerStore.setState({ handleKeepAliveTick: origKeepAlive });
    }

    postMessageMock.mockClear();
    usePlayerStore.setState({
      currentAudio: makeMultiEpAudio(),
      currentEpisode: makeMultiEpAudio().episodes![0],
      isPlaying: false,
      playbackStatus: 'loading',
      isExplicitlyPaused: false,
    });

    const playbackPosts = postMessageMock.mock.calls
      .map((call) => JSON.parse(call[0]))
      .filter((msg) => msg.type === 'WAVELINK_PLAYBACK_STATE');
    expect(playbackPosts.length).toBeGreaterThan(0);
    expect(playbackPosts[playbackPosts.length - 1].payload.isPlaying).toBe(true);

    cleanup();
  });
});
