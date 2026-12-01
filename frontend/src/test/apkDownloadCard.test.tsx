import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApkDownloadCard, APK_DOWNLOAD_LINKS } from '@/components/common/ApkDownloadCard';

describe('ApkDownloadCard', () => {
  afterEach(() => {
    delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('renders both Android arm64-v8a and All CPU APK download links in browser/PWA', () => {
    render(<ApkDownloadCard />);

    const arm64Link = screen.getByTestId('apk-download-arm64');
    const allCpuLink = screen.getByTestId('apk-download-allcpu');

    expect(arm64Link).toHaveAttribute('href', APK_DOWNLOAD_LINKS.arm64.url);
    expect(arm64Link).toHaveAttribute('target', '_blank');
    expect(arm64Link).toHaveAttribute('rel', 'noopener noreferrer');

    expect(allCpuLink).toHaveAttribute('href', APK_DOWNLOAD_LINKS.allCpu.url);
    expect(allCpuLink).toHaveAttribute('target', '_blank');
    expect(allCpuLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('hides download card automatically when running inside React Native APK WebView', () => {
    (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView = {
      postMessage: () => {},
    };
    render(<ApkDownloadCard />);

    expect(screen.queryByTestId('apk-download-arm64')).toBeNull();
    expect(screen.queryByTestId('apk-download-allcpu')).toBeNull();
  });
});
