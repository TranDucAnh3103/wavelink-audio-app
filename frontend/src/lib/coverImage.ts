export const MAX_COVER_URL_LENGTH = 2048;

export const WALLPAPER_PRESETS = [
  {
    name: 'Cyber City',
    url: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Manga Studio',
    url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Neon Wave',
    url: 'https://images.unsplash.com/photo-1550684848-fac1c5b4e853?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Galaxy Beats',
    url: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Tokyo Rain',
    url: 'https://images.unsplash.com/photo-1540959733332-eab4deabeeaf?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Shibuya Neon',
    url: 'https://images.unsplash.com/photo-1503899036084-c55de92a49dc?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Sakura Dawn',
    url: 'https://images.unsplash.com/photo-1522383225653-ed111181a951?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Misty Mountains',
    url: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Aurora Night',
    url: 'https://images.unsplash.com/photo-1531366936337-7c912a4589a7?w=800&auto=format&fit=crop&q=80',
  },
  {
    name: 'Lofi Sunset',
    url: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800&auto=format&fit=crop&q=80',
  },
] as const;

export interface CoverImageValidationResult {
  ok: boolean;
  value?: string;
  error?: string;
}

/** Strictly validates cover image URLs (http://, https://, or relative app paths); rejects local file/data URIs. */
export function validateCoverImageInput(
  raw: string,
  label = 'Hình nền'
): CoverImageValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }

  if (trimmed.toLowerCase().startsWith('data:') || trimmed.toLowerCase().startsWith('blob:')) {
    return {
      ok: false,
      error: `${label} chỉ hỗ trợ dán link URL (http:// hoặc https://), không hỗ trợ chọn tệp từ máy hay dữ liệu Base64.`,
    };
  }

  if (trimmed.length > MAX_COVER_URL_LENGTH) {
    return {
      ok: false,
      error: `Link ${label.toLowerCase()} không được vượt quá ${MAX_COVER_URL_LENGTH} ký tự.`,
    };
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { ok: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return {
        ok: false,
        error: `Link ${label.toLowerCase()} chỉ hỗ trợ đường dẫn URL bắt đầu bằng http:// hoặc https://.`,
      };
    }
    return { ok: true, value: trimmed };
  } catch {
    return {
      ok: false,
      error: `Đường dẫn ${label.toLowerCase()} không hợp lệ. Vui lòng dán link URL (https://...).`,
    };
  }
}
