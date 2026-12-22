import type { AudioItem } from '@/types';

const LIBRARY_RETURN_STATE_KEY = 'wavelink_library_return_state';
const RETURN_STATE_TTL_MS = 30 * 60 * 1000;

export interface LibraryReturnState {
  page: number;
  scrollY: number;
  audioId: string;
  search: string;
  categoryId: number | null;
  status: string;
  userId: string;
  savedAt: number;
}

export function saveLibraryReturnState(state: LibraryReturnState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(LIBRARY_RETURN_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function peekLibraryReturnState(audioId?: string): LibraryReturnState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(LIBRARY_RETURN_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LibraryReturnState;
    if (!parsed || typeof parsed !== 'object') return null;
    // Explicit returns can follow listening sessions longer than the implicit restore window.
    if (audioId !== undefined) return parsed.audioId === audioId ? parsed : null;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > RETURN_STATE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLibraryReturnState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(LIBRARY_RETURN_STATE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function buildLibraryFocusPath(audio: AudioItem, currentUserId?: number): string {
  const audioId = String(audio.id);
  const params = new URLSearchParams({ focus: audioId });
  const saved = peekLibraryReturnState(audioId);
  if (saved) {
    if (saved.page > 1) params.set('page', String(saved.page));
    if (saved.search) params.set('search', saved.search);
    if (saved.categoryId) params.set('categoryId', String(saved.categoryId));
    if (saved.status !== 'all') params.set('status', saved.status);
    if (saved.userId) params.set('userId', saved.userId);
  } else if (
    currentUserId &&
    currentUserId === audio.createdBy &&
    ['PRIVATE', 'HIDDEN'].includes(String(audio.status || '').toUpperCase())
  ) {
    params.set('userId', String(currentUserId));
  }

  return '/library?' + params.toString();
}
