export const MAX_COVER_BASE64_BYTES = 64 * 1024; // 64 KB strict cap for Base64 data URLs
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
] as const;

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i;

/** Calculates exact decoded byte size of a base64 data URL payload. */
export function getDataUrlDecodedBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const b64 = dataUrl.slice(commaIdx + 1).trim();
  if (!b64) return 0;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export interface CoverImageValidationResult {
  ok: boolean;
  value?: string;
  error?: string;
  bytes?: number;
}

/** Validates an image URL or bounded Base64 data URI (<= 64 KB decoded). */
export function validateCoverImageInput(
  raw: string,
  label = 'Hình nền'
): CoverImageValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }

  if (trimmed.toLowerCase().startsWith('data:')) {
    const match = trimmed.match(SAFE_DATA_IMAGE_RE);
    if (!match) {
      return {
        ok: false,
        error: `${label} chỉ hỗ trợ ảnh Base64 định dạng PNG, JPG, WEBP hoặc GIF hợp lệ.`,
      };
    }
    const bytes = getDataUrlDecodedBytes(trimmed);
    if (bytes <= 0) {
      return { ok: false, error: `${label} Base64 không chứa dữ liệu hợp lệ.` };
    }
    if (bytes > MAX_COVER_BASE64_BYTES) {
      const kb = Math.ceil(bytes / 1024);
      return {
        ok: false,
        error: `${label} Base64 vượt quá giới hạn 64KB (hiện tại ${kb}KB). Hãy chọn ảnh nhẹ hơn hoặc dùng link URL.`,
      };
    }
    return { ok: true, value: trimmed, bytes };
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
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        error: `Link ${label.toLowerCase()} chỉ hỗ trợ http://, https:// hoặc ảnh Base64 tối đa 64KB.`,
      };
    }
    return { ok: true, value: trimmed };
  } catch {
    return {
      ok: false,
      error: `Đường dẫn ${label.toLowerCase()} không hợp lệ. Vui lòng nhập URL (https://...) hoặc ảnh Base64 (tối đa 64KB).`,
    };
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Tệp không phải hình ảnh hợp lệ'));
    img.src = src;
  });
}

/**
 * Compresses/resizes a local or pasted image File to a raster Base64 data URL within maxBytes (default 64 KB).
 */
export async function compressImageFileToBase64(
  file: File,
  maxBytes = MAX_COVER_BASE64_BYTES
): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const directCheck = validateCoverImageInput(rawDataUrl, 'Hình nền');
  if (directCheck.ok && file.size <= maxBytes && getDataUrlDecodedBytes(rawDataUrl) <= maxBytes) {
    return rawDataUrl;
  }

  if (typeof document === 'undefined') {
    throw new Error('Ảnh vượt quá giới hạn 64KB');
  }

  const img = await loadImage(rawDataUrl);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ nén ảnh, vui lòng chọn ảnh dưới 64KB hoặc dán URL.');
  }

  const maxDimensions = [960, 720, 560, 420, 320];
  const qualities = [0.82, 0.68, 0.55, 0.42, 0.3];
  const formats: Array<'image/webp' | 'image/jpeg'> = ['image/webp', 'image/jpeg'];

  for (const maxW of maxDimensions) {
    const ratio = img.width > maxW ? maxW / img.width : 1;
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    for (const mime of formats) {
      for (const quality of qualities) {
        const candidate = canvas.toDataURL(mime, quality);
        if (!candidate.toLowerCase().startsWith(`data:${mime};base64,`)) {
          continue;
        }
        if (getDataUrlDecodedBytes(candidate) <= maxBytes) {
          return candidate;
        }
      }
    }
  }

  throw new Error('Ảnh quá lớn, không thể nén xuống dưới 64KB. Vui lòng chọn ảnh nhẹ hơn hoặc nhập URL.');
}
