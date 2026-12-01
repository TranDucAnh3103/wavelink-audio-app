import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  MAX_COVER_BASE64_BYTES,
  validateCoverImageInput,
} from '@/lib/coverImage';
import { userService } from '@/services/userService';
import { useAuthStore } from '@/stores/authStore';
import { ProfilePage } from '@/views/ProfilePage';

describe('Cover Image 64KB Validation & Profile Cover Editing Anytime', () => {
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

  it('validates cover URLs and enforces 64KB limit on base64 images', () => {
    expect(validateCoverImageInput('')).toEqual({ ok: true, value: '' });
    expect(validateCoverImageInput('https://example.com/bg.jpg')).toEqual({
      ok: true,
      value: 'https://example.com/bg.jpg',
    });

    const smallB64 = btoa('a'.repeat(512));
    const validDataUri = `data:image/png;base64,${smallB64}`;
    expect(validateCoverImageInput(validDataUri).ok).toBe(true);

    const oversizeB64 = btoa('a'.repeat(MAX_COVER_BASE64_BYTES + 10));
    const oversizeDataUri = `data:image/jpeg;base64,${oversizeB64}`;
    const oversizeResult = validateCoverImageInput(oversizeDataUri);
    expect(oversizeResult.ok).toBe(false);
    if (!oversizeResult.ok) {
      expect(oversizeResult.error).toContain('64KB');
    }

    expect(validateCoverImageInput('data:image/svg+xml;base64,PHN2Zz4=').ok).toBe(false);
    expect(validateCoverImageInput('javascript:alert(1)').ok).toBe(false);
  });

  it('allows updating coverUrl in offline mode via userService and directly from ProfilePage', async () => {
    const ok = await userService.updateProfile(
      { coverUrl: 'https://example.com/my-wallpaper.jpg' },
      undefined,
      false
    );
    expect(ok).toBe(true);
    const saved = JSON.parse(localStorage.getItem('auth_user') || '{}');
    expect(saved.coverUrl).toBe('https://example.com/my-wallpaper.jpg');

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

    const editCoverBtn = screen.getByTestId('profile-edit-cover-btn');
    fireEvent.click(editCoverBtn);

    const urlInput = screen.getByLabelText('Đường dẫn ảnh hình nền');
    const smallDataUri = `data:image/webp;base64,${btoa('test-webp-bytes')}`;
    fireEvent.change(urlInput, { target: { value: smallDataUri } });

    fireEvent.click(screen.getByRole('button', { name: 'Áp Dụng' }));

    await waitFor(() => {
      const updated = JSON.parse(localStorage.getItem('auth_user') || '{}');
      expect(updated.coverUrl).toBe(smallDataUri);
    });
  });
});
