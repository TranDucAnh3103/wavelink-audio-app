'use client';

import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { isMobileApp } from '@/lib/mobileBridge';
import {
  completeGoogleOAuthLink,
  completeGoogleOAuthLogin,
  isMobileOAuthState,
  MOBILE_OAUTH_STATE_LINK,
  parseGoogleOAuthHash,
  WEB_OAUTH_STATE_LINK,
} from '@/lib/googleOAuth';
import { toast } from '@/components/ui/Toast';

export const GoogleOAuthCallbackHandler: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileHandoffUrl, setMobileHandoffUrl] = useState<string | null>(null);
  const [processingMessage, setProcessingMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;

    const parsed = parseGoogleOAuthHash(window.location.hash);
    if (!parsed) return;

    // Dọn hash trên thanh địa chỉ ngay để tránh xử lý lặp lại khi điều hướng
    const cleanUrl = window.location.pathname + window.location.search;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {}

    // Nếu user vừa đăng nhập trên trình duyệt mặc định của điện thoại (Android Custom Tabs / Chrome),
    // chuyển token ngược lại vào app WaveLink qua intent / deep link wavelink://oauth-callback?...
    if (!isMobileApp() && isMobileOAuthState(parsed.state)) {
      const customSchemeUrl = `wavelink://oauth-callback?${parsed.rawHash}`;
      const isAndroid =
        typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
      const handoffHref = isAndroid
        ? `intent://oauth-callback?${parsed.rawHash}#Intent;scheme=wavelink;package=com.wavelink.mobile;end`
        : customSchemeUrl;
      setMobileHandoffUrl(handoffHref);
      try {
        window.location.href = handoffHref;
      } catch {
        try {
          window.location.href = customSchemeUrl;
        } catch {}
      }
      return;
    }

    if (parsed.error) {
      toast.error('Đăng nhập Google đã bị hủy: ' + parsed.error);
      return;
    }

    const isLinkFlow =
      parsed.state === WEB_OAUTH_STATE_LINK || parsed.state === MOBILE_OAUTH_STATE_LINK;

    if (isLinkFlow) {
      setProcessingMessage('Đang liên kết tài khoản Google...');
      void completeGoogleOAuthLink({
        credential: parsed.idToken,
        accessToken: parsed.accessToken,
      })
        .then(() => {
          toast.success('Đã liên kết tài khoản Google thành công!');
          if (!location.pathname.startsWith('/settings')) {
            navigate('/settings', { replace: true });
          }
        })
        .catch((err: unknown) => {
          toast.error((err as Error).message || 'Liên kết Google thất bại');
        })
        .finally(() => {
          setProcessingMessage(null);
        });
      return;
    }

    setProcessingMessage('Đang đăng nhập bằng Google...');
    void completeGoogleOAuthLogin({
      credential: parsed.idToken,
      accessToken: parsed.accessToken,
    })
      .then(({ name }) => {
        toast.success(`Chào mừng ${name || 'bạn'} đến với WaveLink!`);
        if (location.pathname === '/login' || location.pathname === '/register') {
          navigate('/home', { replace: true });
        }
      })
      .catch((err: unknown) => {
        toast.error((err as Error).message || 'Đăng nhập Google thất bại');
      })
      .finally(() => {
        setProcessingMessage(null);
      });
  }, [location.pathname, navigate]);

  if (mobileHandoffUrl) {
    return (
      <div className="fixed inset-0 z-[99995] bg-[var(--surface-bg)]/95 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="card-comic max-w-sm w-full p-6 bg-[var(--surface-card)] text-center flex flex-col items-center gap-3.5">
          <span className="badge-comic badge-comic-yellow text-[10px] font-black text-[#111113]">
            ĐÃ CHỌN TÀI KHOẢN GOOGLE
          </span>
          <h2 className="font-comic font-black text-base uppercase text-[var(--ink-primary)]">
            Quay lại ứng dụng WaveLink
          </h2>
          <p className="text-xs font-medium text-[var(--ink-secondary)] leading-relaxed">
            Nếu ứng dụng WaveLink chưa tự động mở lại, vui lòng bấm nút bên dưới để hoàn tất đăng nhập.
          </p>
          <a
            href={mobileHandoffUrl}
            className="btn-comic btn-comic-yellow w-full justify-center py-2.5 px-4 text-xs font-black text-[#111113]"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Mở lại ứng dụng WaveLink</span>
          </a>
          <button
            type="button"
            onClick={() => setMobileHandoffUrl(null)}
            className="btn-comic w-full justify-center py-2 px-4 text-xs font-bold"
          >
            <X className="w-3.5 h-3.5" />
            <span>Tiếp tục dùng trình duyệt</span>
          </button>
        </div>
      </div>
    );
  }

  if (processingMessage) {
    return (
      <div className="fixed inset-0 z-[99994] bg-[var(--surface-bg)]/85 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="card-comic px-6 py-5 bg-[var(--surface-card)] flex items-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-[#1D4ED8]" />
          <span className="text-xs font-extrabold text-[var(--ink-primary)]">{processingMessage}</span>
        </div>
      </div>
    );
  }

  return null;
};
