/**
 * sleepTimerWorker.ts
 * Quản lý bộ đếm thời gian hẹn giờ ngủ chạy ngầm (Background Sleep Timer).
 * Sử dụng Web Worker riêng biệt để không bị hệ điều hành / trình duyệt bóp nghẹt (throttle)
 * khi tab trình duyệt ở chế độ nền hoặc tắt màn hình.
 */

let workerInstance: Worker | null = null;
let fallbackInterval: ReturnType<typeof setInterval> | null = null;

export function startBackgroundSleepTimer(
  endTimestamp: number,
  onExpire: () => void,
  onPreFade?: () => void,
  preFadeLeadMs = 5000
): void {
  stopBackgroundSleepTimer();

  if (typeof window === 'undefined') return;

  const leadMs = Math.max(0, Math.floor(preFadeLeadMs));

  // Thử khởi tạo Web Worker từ inline Blob
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const code = `
        let targetTs = ${endTimestamp};
        let preFadeTs = targetTs - ${leadMs};
        let preFadeSent = false;
        let timer = setInterval(function() {
          const now = Date.now();
          if (!preFadeSent && now >= preFadeTs && now < targetTs) {
            preFadeSent = true;
            postMessage('PRE_FADE');
          }
          if (now >= targetTs) {
            clearInterval(timer);
            postMessage('EXPIRED');
          }
        }, 250);
      `;
      const blob = new Blob([code], { type: 'application/javascript' });
      const workerUrl = URL.createObjectURL(blob);
      try {
        workerInstance = new Worker(workerUrl);
      } finally {
        URL.revokeObjectURL(workerUrl);
      }

      workerInstance.onmessage = (event) => {
        if (event.data === 'PRE_FADE') {
          onPreFade?.();
          return;
        }
        if (event.data === 'EXPIRED') {
          stopBackgroundSleepTimer();
          onExpire();
        }
      };

      workerInstance.onerror = () => {
        // Fallback sang setInterval nếu Worker bị chặn
        stopBackgroundSleepTimer();
        startFallbackInterval(endTimestamp, onExpire, onPreFade, leadMs);
      };

      return;
    } catch {
      // Worker blocked by CSP or environment -> Fallback
    }
  }

  startFallbackInterval(endTimestamp, onExpire, onPreFade, leadMs);
}

function startFallbackInterval(
  endTimestamp: number,
  onExpire: () => void,
  onPreFade?: () => void,
  preFadeLeadMs = 5000
): void {
  const preFadeTs = endTimestamp - Math.max(0, Math.floor(preFadeLeadMs));
  let preFadeSent = false;
  fallbackInterval = setInterval(() => {
    const now = Date.now();
    if (onPreFade && !preFadeSent && now >= preFadeTs && now < endTimestamp) {
      preFadeSent = true;
      onPreFade();
    }
    if (now >= endTimestamp) {
      stopBackgroundSleepTimer();
      onExpire();
    }
  }, 250);
}

export function stopBackgroundSleepTimer(): void {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {}
    workerInstance = null;
  }
  if (fallbackInterval) {
    clearInterval(fallbackInterval);
    fallbackInterval = null;
  }
}
