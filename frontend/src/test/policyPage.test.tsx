import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PolicyPage } from '@/views/PolicyPage';
import { AuthPage } from '@/views/AuthPage';
import { SidebarNav } from '@/components/layout/SidebarNav';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

describe('/policy route & PolicyPage', () => {
  beforeEach(() => {
    document.title = 'WaveLink';
  });

  it('renders PolicyPage with all 7 policy sections, accessible TOC, and disclosures', () => {
    render(
      <MemoryRouter initialEntries={['/policy']}>
        <Routes>
          <Route path="/policy" element={<PolicyPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Chính Sách Bảo Mật & Điều Khoản Sử Dụng/i })
    ).toBeInTheDocument();

    expect(screen.getByRole('heading', { level: 2, name: /1\. Chính Sách Bảo Mật/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /2\. Tích Hợp Đăng Nhập Google/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /3\. Điều Khoản Sử Dụng Dịch Vụ/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /4\. Bản Quyền Nội Dung/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /5\. Gói Hội Viên VIP/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /6\. Bộ Nhớ Cục Bộ/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /7\. Thông Tin Liên Hệ/i })).toBeInTheDocument();

    const tocNav = screen.getByRole('navigation', { name: 'Mục lục chính sách WaveLink' });
    expect(tocNav.querySelectorAll('a')).toHaveLength(7);
    expect(document.title).toContain('Chính Sách Bảo Mật & Điều Khoản Sử Dụng');
  });

  it('exposes /policy link on AuthPage and SidebarNav for user and validator discovery', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/login']}>
          <SidebarNav />
          <AuthPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const policyLinks = screen
      .getAllByRole('link')
      .filter((el) => el.getAttribute('href') === '/policy');
    expect(policyLinks.length).toBeGreaterThanOrEqual(2);
  });

  it('exports Next.js metadata with canonical URL for /policy', async () => {
    const mod = await import('@/app/policy/page');
    expect(mod.metadata.alternates?.canonical).toContain('/policy');
    expect(mod.metadata.openGraph?.url).toContain('/policy');
  });
});
