'use client';

import React from 'react';

export default function GlobalErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          backgroundColor: '#F6F5F0',
          color: '#111113',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: '380px',
            width: '100%',
            backgroundColor: '#FFFFFF',
            border: '2.5px solid #111113',
            borderRadius: '18px',
            boxShadow: '4px 4px 0 #111113',
            padding: '24px',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              display: 'inline-block',
              backgroundColor: '#FFE600',
              border: '2px solid #111113',
              borderRadius: '8px',
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: 900,
              marginBottom: '12px',
            }}
          >
            WAVELINK KHÔI PHỤC
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 900, margin: '0 0 8px' }}>
            Giao diện vừa gặp gián đoạn
          </h2>
          <p style={{ fontSize: '13px', color: '#4B5563', margin: '0 0 18px', lineHeight: 1.5 }}>
            Hệ thống vừa tự khôi phục để tránh màn hình trắng. Nhấn nút bên dưới để tải lại trang.
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                backgroundColor: '#FFE600',
                color: '#111113',
                border: '2px solid #111113',
                borderRadius: '12px',
                padding: '10px 16px',
                fontSize: '13px',
                fontWeight: 900,
                cursor: 'pointer',
              }}
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/home';
              }}
              style={{
                backgroundColor: '#FFFFFF',
                color: '#111113',
                border: '2px solid #111113',
                borderRadius: '12px',
                padding: '10px 16px',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Về Trang Chủ
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
