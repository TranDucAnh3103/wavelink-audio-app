/**
 * Tự động xác định Domain URL của trang web:
 * 1. Biến môi trường tùy chỉnh NEXT_PUBLIC_SITE_URL (ưu tiên cao nhất nếu có domain riêng)
 * 2. Biến VERCEL_URL được Vercel tự động cấp (ví dụ: wavelink-audio-app.vercel.app)
 * 3. Fallback mặc định
 */
export const getSiteUrl = (): string => {
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');
  }

  if (process.env.NEXT_PUBLIC_VERCEL_URL) {
    return `https://${process.env.NEXT_PUBLIC_VERCEL_URL.replace(/\/+$/, '')}`;
  }

  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL.replace(/\/+$/, '')}`;
  }

  if (typeof window !== 'undefined' && window.location.origin) {
    return window.location.origin;
  }

  return 'https://wavelink-audio-app.zhost.education';
};

/**
 * Ensures there is exactly one <link rel="canonical"> element in <head>
 * pointing to the current canonical route (resolving "/" to "/home").
 */
export function syncDocumentCanonicalUrl(pathOrHref: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const trimmed = /^https?:\/\//i.test(pathOrHref)
    ? pathOrHref.replace(/\/+$/, '')
    : (pathOrHref.replace(/\/+$/, '') || '/');
  const cleanPath = trimmed === '/' ? '/home' : trimmed;
  const normalizedHref = /^https?:\/\//i.test(cleanPath)
    ? cleanPath
    : `${window.location.origin}${cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`}`;

  const links = Array.from(document.querySelectorAll('link[rel="canonical"]')) as HTMLLinkElement[];
  let primary = links[0];
  if (!primary) {
    primary = document.createElement('link');
    primary.rel = 'canonical';
    document.head.appendChild(primary);
  }
  primary.href = normalizedHref;
  for (let i = 1; i < links.length; i += 1) {
    links[i].remove();
  }

  const ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) {
    ogUrl.setAttribute('content', normalizedHref);
  }
}
