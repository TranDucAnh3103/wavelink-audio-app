import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Equalizer } from '@/components/ui/Equalizer';
import { Modal } from '@/components/ui/Modal';
import { Pagination, getPaginationItems, getPaginationTierForWidth } from '@/components/ui/Pagination';
import { SettingsPage } from '@/views/SettingsPage';
import { useAuthStore } from '@/stores/authStore';
import { usePlayerStore } from '@/stores/playerStore';
import { YT_FALLBACK_STORAGE_KEY } from '@/lib/streamConfig';

describe('UI Primitives', () => {
  describe('Button', () => {
    it('renders text and handles clicks', () => {
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>Click Me</Button>);

      const btn = screen.getByText('Click Me');
      expect(btn).toBeInTheDocument();

      fireEvent.click(btn);
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('renders with variants and disabled state', () => {
      render(
        <Button variant="primary" disabled>
          Disabled Button
        </Button>
      );
      const btn = screen.getByText('Disabled Button');
      expect(btn).toBeDisabled();
      expect(btn).toHaveClass('btn-comic-primary');
    });
  });

  describe('Badge', () => {
    it('renders badge with correct variant classes', () => {
      render(<Badge variant="yellow">TẬP 01</Badge>);
      const badge = screen.getByText('TẬP 01');
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveClass('badge-comic-yellow');
    });
  });

  describe('Equalizer', () => {
    it('renders 5 animated equalizer bars', () => {
      const { container } = render(<Equalizer isPlaying={true} />);
      const bars = container.querySelectorAll('.comic-eq-bar');
      expect(bars.length).toBe(5);
    });
  });

  describe('Modal', () => {
    it('renders modal when open and handles confirm', () => {
      const handleConfirm = vi.fn();
      const handleClose = vi.fn();

      render(
        <Modal
          isOpen={true}
          title="TEST MODAL"
          onClose={handleClose}
          onConfirm={handleConfirm}
          confirmText="Đồng ý"
        >
          <p>Nội dung modal</p>
        </Modal>
      );

      expect(screen.getByText('TEST MODAL')).toBeInTheDocument();
      expect(screen.getByText('Nội dung modal')).toBeInTheDocument();

      const confirmBtn = screen.getByText('Đồng ý');
      fireEvent.click(confirmBtn);
      expect(handleConfirm).toHaveBeenCalledTimes(1);
    });

    it('does not render when isOpen is false', () => {
      render(
        <Modal isOpen={false} title="HIDDEN MODAL" onClose={() => {}}>
          <p>Hidden</p>
        </Modal>
      );
      expect(screen.queryByText('HIDDEN MODAL')).not.toBeInTheDocument();
    });
  });

  describe('Pagination', () => {
    it('renders pagination buttons and handles page changes', () => {
      const handlePageChange = vi.fn();
      render(
        <Pagination
          currentPage={1}
          totalPages={5}
          totalItems={60}
          pageSize={12}
          onPageChange={handlePageChange}
        />
      );

      expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '5' })).toBeInTheDocument();
      expect(screen.getByText('60')).toBeInTheDocument();
      expect(screen.getByText(/mục/)).toBeInTheDocument();

      const nextBtn = screen.getByTitle('Trang sau');
      fireEvent.click(nextBtn);
      expect(handlePageChange).toHaveBeenCalledWith(2);
    });

    it('does not render when totalPages <= 1 and items <= pageSize', () => {
      const { container } = render(
        <Pagination
          currentPage={1}
          totalPages={1}
          totalItems={10}
          pageSize={12}
          onPageChange={() => {}}
        />
      );
      expect(container.firstChild).toBeNull();
    });

    it('renders page 3 button and allows navigating to page 3 directly', () => {
      const handlePageChange = vi.fn();
      render(
        <Pagination
          currentPage={1}
          totalPages={3}
          totalItems={36}
          pageSize={12}
          onPageChange={handlePageChange}
        />
      );

      const page3Btn = screen.getByRole('button', { name: '3' });
      expect(page3Btn).toBeInTheDocument();
      fireEvent.click(page3Btn);
      expect(handlePageChange).toHaveBeenCalledWith(3);
    });

    it('displays page 3 directly from page 1 and page 2 for large page sets (e.g. 10 pages)', () => {
      const handlePageChange = vi.fn();
      const { rerender } = render(
        <Pagination
          currentPage={1}
          totalPages={10}
          totalItems={120}
          pageSize={12}
          onPageChange={handlePageChange}
        />
      );

      // Page 3 must be visible and clickable from page 1
      const page3Btn = screen.getByRole('button', { name: '3' });
      expect(page3Btn).toBeInTheDocument();
      fireEvent.click(page3Btn);
      expect(handlePageChange).toHaveBeenCalledWith(3);

      // From page 2, clicking Next button should navigate to page 3
      rerender(
        <Pagination
          currentPage={2}
          totalPages={10}
          totalItems={120}
          pageSize={12}
          onPageChange={handlePageChange}
        />
      );
      const nextBtn = screen.getByTitle('Trang sau');
      fireEvent.click(nextBtn);
      expect(handlePageChange).toHaveBeenCalledWith(3);
    });

    it('keeps `< số ... [...] ... >` ellipsis pagination on one non-wrapping row on mobile (375px)', () => {
      const originalInnerWidth = window.innerWidth;
      const originalMatchMedia = window.matchMedia;
      try {
        Object.defineProperty(window, 'innerWidth', {
          writable: true,
          configurable: true,
          value: 375,
        });
        Object.defineProperty(window, 'matchMedia', {
          writable: true,
          configurable: true,
          value: vi.fn().mockImplementation((query: string) => ({
            matches: query.includes('639px'),
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          })),
        });

        const handlePageChange = vi.fn();
        const { rerender } = render(
          <Pagination
            currentPage={1}
            totalPages={20}
            totalItems={240}
            pageSize={12}
            onPageChange={handlePageChange}
          />
        );

        const row = screen.getByTestId('pagination-controls-row');
        expect(row.className).toContain('flex-nowrap');
        expect(row.className).toContain('pagination-controls-row');
        expect(row).toHaveAttribute('data-pagination-tier', '1');

        // Mobile hides "Trước"/"Sau" labels while keeping < 1 2 3 4 5 ... 20 >
        expect(screen.queryByText('Trước')).not.toBeInTheDocument();
        expect(screen.queryByText('Sau')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '5' })).toBeInTheDocument();
        expect(screen.getByText('...')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '20' })).toBeInTheDocument();

        // Clicking right ellipsis from page 1 jumps +5 to page 6
        fireEvent.click(screen.getByText('...'));
        expect(handlePageChange).toHaveBeenCalledWith(6);

        rerender(
          <Pagination
            currentPage={10}
            totalPages={20}
            totalItems={240}
            pageSize={12}
            onPageChange={handlePageChange}
          />
        );
        expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '9' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '10' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '11' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '20' })).toBeInTheDocument();
        expect(screen.getAllByText('...')).toHaveLength(2);

        rerender(
          <Pagination
            currentPage={20}
            totalPages={20}
            totalItems={240}
            pageSize={12}
            onPageChange={handlePageChange}
          />
        );
        expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '16' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '20' })).toBeInTheDocument();
        expect(screen.getByText('...')).toBeInTheDocument();
      } finally {
        Object.defineProperty(window, 'innerWidth', {
          writable: true,
          configurable: true,
          value: originalInnerWidth,
        });
        Object.defineProperty(window, 'matchMedia', {
          writable: true,
          configurable: true,
          value: originalMatchMedia,
        });
      }
    });

    it('adapts slot budget cleanly for tight containers and multi-digit totals to never overflow', () => {
      expect(getPaginationItems(1, 20, 7)).toEqual([1, 2, 3, 4, 5, '...', 20]);
      expect(getPaginationItems(10, 20, 7)).toEqual([1, '...', 9, 10, 11, '...', 20]);
      expect(getPaginationItems(20, 20, 7)).toEqual([1, '...', 16, 17, 18, 19, 20]);

      // 5-slot tier keeps start + ellipsis + end without overflowing narrow cards
      expect(getPaginationItems(1, 20, 5)).toEqual([1, 2, 3, '...', 20]);
      expect(getPaginationItems(10, 20, 5)).toEqual([1, '...', 10, '...', 20]);
      expect(getPaginationItems(20, 20, 5)).toEqual([1, '...', 18, 19, 20]);

      // Tier width thresholds factor in digit length of totalPages
      expect(getPaginationTierForWidth(600, 20)).toBe(0);
      expect(getPaginationTierForWidth(360, 20)).toBe(1);
      expect(getPaginationTierForWidth(270, 20)).toBe(2);
      expect(getPaginationTierForWidth(210, 20)).toBe(3);
      expect(getPaginationTierForWidth(320, 1000)).toBe(2);
    });
  });

  describe('SettingsPage YouTube IFrame Backup Toggle', () => {
    it('toggles youtubeFallbackEnabled and persists preference to localStorage', () => {
      localStorage.clear();
      usePlayerStore.getState().reset();
      useAuthStore.setState({
        user: {
          id: 1,
          username: 'AudioTester',
          role: 'USER',
          membership: 'FREE',
          isGuest: false,
        } as any,
        isLoading: false,
        isInitialized: true,
      });

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const toggle = screen.getByTestId('settings-yt-fallback-toggle');
      expect(toggle).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(usePlayerStore.getState().youtubeFallbackEnabled).toBe(false);
      expect(localStorage.getItem(YT_FALLBACK_STORAGE_KEY)).toBe('false');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(usePlayerStore.getState().youtubeFallbackEnabled).toBe(true);
      expect(localStorage.getItem(YT_FALLBACK_STORAGE_KEY)).toBe('true');
    });
  });
});
