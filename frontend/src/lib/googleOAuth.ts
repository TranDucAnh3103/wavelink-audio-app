import { useAuthStore } from '@/stores/authStore';
import { api } from '@/services/api';

export const GOOGLE_CLIENT_ID =
  '1843465297-bbnnggqpe1s5r82gtvi2h0kli7fves7c.apps.googleusercontent.com';

export const MOBILE_OAUTH_STATE_LOGIN = 'wavelink_mobile_login';
export const MOBILE_OAUTH_STATE_LINK = 'wavelink_mobile_link';
export const WEB_OAUTH_STATE_LOGIN = 'wavelink_web_login';
export const WEB_OAUTH_STATE_LINK = 'wavelink_web_link';

export interface ParsedGoogleOAuthHash {
  accessToken?: string;
  idToken?: string;
  state?: string;
  error?: string;
  rawHash: string;
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function buildGoogleOAuthUrl(
  mode: 'login' | 'link',
  isMobileNative: boolean,
  origin?: string
): string {
  const redirectOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://wavelink-audio-app.zhost.education');
  const state = isMobileNative
    ? mode === 'link'
      ? MOBILE_OAUTH_STATE_LINK
      : MOBILE_OAUTH_STATE_LOGIN
    : mode === 'link'
      ? WEB_OAUTH_STATE_LINK
      : WEB_OAUTH_STATE_LOGIN;
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  return (
    `https://accounts.google.com/o/oauth2/v2/auth` +
    `?client_id=${encodeURIComponent(GOOGLE_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectOrigin)}` +
    `&response_type=token%20id_token` +
    `&scope=${encodeURIComponent('openid profile email')}` +
    `&nonce=${encodeURIComponent(nonce)}` +
    `&state=${encodeURIComponent(state)}` +
    `&prompt=select_account`
  );
}

export function startMobileGoogleOAuth(mode: 'login' | 'link' = 'login'): boolean {
  if (typeof window === 'undefined' || !window.ReactNativeWebView?.postMessage) {
    return false;
  }
  const authUrl = buildGoogleOAuthUrl(mode, true);
  window.ReactNativeWebView.postMessage(
    JSON.stringify({
      type: 'WAVELINK_GOOGLE_OAUTH_START',
      payload: { clientId: GOOGLE_CLIENT_ID, mode, url: authUrl },
    })
  );
  return true;
}

export function parseGoogleOAuthHash(rawHash: string): ParsedGoogleOAuthHash | null {
  if (!rawHash) return null;
  const trimmed = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!trimmed || trimmed.startsWith('/')) return null;

  const params = new URLSearchParams(trimmed);
  const accessToken = params.get('access_token') || undefined;
  const idToken = params.get('id_token') || undefined;
  const state = params.get('state') || undefined;
  const error = params.get('error') || undefined;

  if (!accessToken && !idToken && !error) {
    return null;
  }

  return {
    accessToken,
    idToken,
    state,
    error,
    rawHash: trimmed,
  };
}

export function isMobileOAuthState(state?: string): boolean {
  return state === MOBILE_OAUTH_STATE_LOGIN || state === MOBILE_OAUTH_STATE_LINK;
}

async function resolveGoogleIdentity(payload: {
  credential?: string;
  accessToken?: string;
}): Promise<{ name: string; email: string; picture: string; sub: string }> {
  let name = '';
  let email = '';
  let picture = '';
  let sub = '';

  if (payload.credential) {
    const claims = decodeJwtPayload(payload.credential);
    if (claims) {
      name = String(claims.name || '');
      email = String(claims.email || '');
      picture = String(claims.picture || '');
      sub = String(claims.sub || '');
    }
  }

  if ((!name || !picture || !email || !sub) && payload.accessToken) {
    try {
      const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${payload.accessToken}` },
      });
      if (res.ok) {
        const info = (await res.json()) as Record<string, unknown>;
        name = String(info.name || name);
        email = String(info.email || email);
        picture = String(info.picture || picture);
        sub = String(info.sub || sub);
      }
    } catch {
      // Backend will also verify token directly if browser profile fetch is blocked
    }
  }

  return { name, email, picture, sub };
}

export async function completeGoogleOAuthLogin(payload: {
  credential?: string;
  accessToken?: string;
}): Promise<{ name: string }> {
  const { name, email, picture, sub } = await resolveGoogleIdentity(payload);
  await useAuthStore.getState().loginWithGoogle({
    credential: payload.credential,
    accessToken: payload.accessToken,
    name,
    email,
    picture,
    googleId: sub,
  });
  return { name };
}

export async function completeGoogleOAuthLink(payload: {
  credential?: string;
  accessToken?: string;
}): Promise<void> {
  const { email, picture, sub } = await resolveGoogleIdentity(payload);
  const { isLive, refreshUser } = useAuthStore.getState();
  await api.user.linkGoogle(
    {
      googleId: sub,
      avatarUrl: picture,
      email,
    },
    isLive
  );
  await refreshUser();
}
