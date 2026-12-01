import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApkDownloadCard, APK_DOWNLOAD_LINKS } from '@/components/common/ApkDownloadCard';
import { useSiteStatusStore } from '@/stores/siteStatusStore';

describe('ApkDownloadCard', () => {
  afterEach(() => {
    delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    useSiteStatusStore.setState({ apkArm64Url: '', apkAllCpuUrl: '' });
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

  it('prefers dynamic Google Drive APK URLs configured via admin siteStatusStore over defaults', () => {
    const customArm64 = 'https://drive.google.com/file/d/CUSTOM_ARM64/view?usp=drive_link';
    const customAllCpu = 'https://drive.google.com/file/d/CUSTOM_ALLCPU/view?usp=drive_link';
    useSiteStatusStore.getState().setSiteStatus({
      apkArm64Url: customArm64,
      apkAllCpuUrl: customAllCpu,
    });

    render(<ApkDownloadCard />);

    expect(screen.getByTestId('apk-download-arm64')).toHaveAttribute('href', customArm64);
    expect(screen.getByTestId('apk-download-allcpu')).toHaveAttribute('href', customAllCpu);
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
