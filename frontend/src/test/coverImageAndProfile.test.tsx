import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WALLPAPER_PRESETS,
  validateCoverImageInput,
} from '@/lib/coverImage';
import { userService } from '@/services/userService';
import { useAuthStore } from '@/stores/authStore';
import { ProfilePage } from '@/views/ProfilePage';

describe('Cover URL-Only Validation & 10-Wallpaper Presets', () => {
  beforeEach(() => {
    localStorage.clear();
    const initialUser = {
      id: 88,
      username: 'cover_user',
      email: 'cover@example.com',
      role: 'USER' as const,
      membership: 'FREE' as const,
      isGuest: false,
      coverUrl: '',
    };
    localStorage.setItem('auth_user', JSON.stringify(initialUser));
    useAuthStore.setState({
      user: initialUser,
      token: 'offline-token',
      isLive: false,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('strictly validates URL-only cover inputs and provides 10 distinct presets', () => {
    expect(WALLPAPER_PRESETS).toHaveLength(10);
    expect(new Set(WALLPAPER_PRESETS.map((p) => p.url)).size).toBe(10);

    expect(validateCoverImageInput('')).toEqual({ ok: true, value: '' });
    expect(validateCoverImageInput('https://example.com/bg.jpg')).toEqual({
      ok: true,
      value: 'https://example.com/bg.jpg',
    });

    const dataUriResult = validateCoverImageInput(`data:image/png;base64,${btoa('abc')}`);
    expect(dataUriResult.ok).toBe(false);
    expect(validateCoverImageInput('blob:https://example.com/123').ok).toBe(false);
    expect(validateCoverImageInput('javascript:alert(1)').ok).toBe(false);
    expect(validateCoverImageInput('not-a-valid-url').ok).toBe(false);
  });

  it('renders URL-only input without local file picker and lets user select from 10 presets', async () => {
    const ok = await userService.updateProfile(
      { coverUrl: 'https://example.com/my-wallpaper.jpg' },
      undefined,
      false
    );
    expect(ok).toBe(true);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/profile']}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByTestId('profile-edit-cover-btn'));

    expect(screen.queryByRole('button', { name: /Chọn ảnh từ máy/i })).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^wallpaper-preset-/)).toHaveLength(10);

    const tenthPreset = WALLPAPER_PRESETS[9];
    fireEvent.click(screen.getByRole('button', { name: tenthPreset.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp Dụng' }));

    await waitFor(() => {
      const updated = JSON.parse(localStorage.getItem('auth_user') || '{}');
      expect(updated.coverUrl).toBe(tenthPreset.url);
    });
  });
});
