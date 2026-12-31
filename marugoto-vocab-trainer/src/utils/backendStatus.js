export const BACKEND_OFFLINE_EVENT = 'marugoto:backend-offline';
export const BACKEND_RECOVERED_EVENT = 'marugoto:backend-recovered';

export function deriveBackendUiStatus({
  supervisorState,
  directHeartbeatFailures = 0,
  directHeartbeatOk = false,
  nowMs = Date.now(),
  recoveredUntil = 0,
} = {}) {
  const managedBySupervisor = Boolean(supervisorState?.managedBySupervisor);
  const backend = supervisorState?.backend || {};
  const backendState = backend.state || 'unknown';
  const restartCount = Number.isFinite(backend.restartCount) ? backend.restartCount : 0;
  const logTail = typeof backend.logTail === 'string' ? backend.logTail.trim() : '';
  const reason = typeof backend.reason === 'string' ? backend.reason.trim() : '';
  const countdownSec = backend.nextRetryAt
    ? Math.max(0, Math.ceil((backend.nextRetryAt - nowMs) / 1000))
    : 0;

  if (managedBySupervisor) {
    if (directHeartbeatOk && directHeartbeatFailures === 0) {
      if (nowMs < recoveredUntil) {
        return {
          phase: 'recovered',
          tone: 'ok',
          showBanner: true,
          headline: 'Đã kết nối lại máy chủ backend.',
          detail: 'Bạn có thể tiếp tục học bình thường.',
          countdownSec: 0,
          restartCount: 0,
          logTail: '',
          managedBySupervisor,
          canRestartNow: false,
          canRetryConnect: false,
          headerLabel: 'Cục bộ',
          headerTone: 'ok',
        };
      }

      return {
        phase: 'healthy',
        tone: 'ok',
        showBanner: false,
        headline: '',
        detail: '',
        countdownSec: 0,
        restartCount,
        logTail: '',
        managedBySupervisor,
        canRestartNow: false,
        canRetryConnect: false,
        headerLabel: 'Cục bộ',
        headerTone: 'ok',
      };
    }

    if (backendState === 'starting') {
      return {
        phase: 'starting',
        tone: 'warn',
        showBanner: true,
        headline: 'Đang khởi động máy chủ backend…',
        detail: reason || 'Giao diện vẫn mở sẵn. Dữ liệu sẽ tự tải ngay khi backend phản hồi.',
        countdownSec: 0,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: true,
        canRetryConnect: false,
        headerLabel: 'Đang khởi động…',
        headerTone: 'warn',
      };
    }

    if (backendState === 'restarting') {
      return {
        phase: 'restarting',
        tone: 'warn',
        showBanner: true,
        headline:
          restartCount > 0
            ? `Đang tự khởi động lại backend (lần ${restartCount})…`
            : 'Đang tự khởi động lại backend…',
        detail: reason
          ? `${reason} Hệ thống tự khởi động lại chừng nào tab này còn mở.`
          : 'Hệ thống tự khởi động lại chừng nào tab này còn mở.',
        countdownSec: 0,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: false,
        canRetryConnect: false,
        headerLabel: 'Đang kết nối lại…',
        headerTone: 'warn',
      };
    }

    if (backendState === 'checking') {
      return {
        phase: 'checking',
        tone: 'warn',
        showBanner: true,
        headline: 'Đang kiểm tra kết nối máy chủ backend…',
        detail:
          reason ||
          'Backend phản hồi chậm hoặc tạm thời gián đoạn. Hệ thống sẽ tự khởi động lại nếu cần.',
        countdownSec: 0,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: true,
        canRetryConnect: false,
        headerLabel: 'Đang kết nối lại…',
        headerTone: 'warn',
      };
    }

    if (backendState === 'backoff') {
      return {
        phase: 'backoff',
        tone: 'danger',
        showBanner: true,
        headline: reason || 'Máy chủ backend gặp lỗi và đã dừng.',
        detail:
          countdownSec > 0
            ? `Sẽ tự khởi động lại sau ${countdownSec} giây (lần thử ${restartCount}). Hệ thống tự khởi động lại chừng nào tab này còn mở.`
            : `Đang chuẩn bị tự khởi động lại (lần thử ${restartCount})…`,
        countdownSec,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: true,
        canRetryConnect: false,
        headerLabel: 'Đang kết nối lại…',
        headerTone: 'danger',
      };
    }

    if (backendState === 'error') {
      return {
        phase: 'error',
        tone: 'danger',
        showBanner: true,
        headline: reason || 'Máy chủ backend đang gặp lỗi.',
        detail: 'Hệ thống tự khởi động lại chừng nào tab này còn mở.',
        countdownSec: 0,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: true,
        canRetryConnect: false,
        headerLabel: 'Backend ngoại tuyến',
        headerTone: 'danger',
      };
    }

    if (directHeartbeatFailures >= 2) {
      return {
        phase: 'checking',
        tone: 'warn',
        showBanner: true,
        headline: 'Đang kiểm tra kết nối máy chủ backend…',
        detail:
          'Kết nối API tạm thời gián đoạn. Hệ thống sẽ tự khởi động lại nếu backend ngừng phản hồi.',
        countdownSec: 0,
        restartCount,
        logTail,
        managedBySupervisor,
        canRestartNow: true,
        canRetryConnect: true,
        headerLabel: 'Đang kết nối lại…',
        headerTone: 'warn',
      };
    }
  } else if (directHeartbeatFailures >= 2) {
    return {
      phase: 'offline',
      tone: 'danger',
      showBanner: true,
      headline: 'Không kết nối được máy chủ backend (cổng 8080).',
      detail:
        'Hãy kiểm tra logs/backend.log hoặc mở lại ứng dụng bằng start-app.vbs để tự động giám sát và khởi động lại.',
      countdownSec: 0,
      restartCount,
      logTail: '',
      managedBySupervisor: false,
      canRestartNow: false,
      canRetryConnect: true,
      headerLabel: 'Backend ngoại tuyến',
      headerTone: 'danger',
    };
  }

  if (nowMs < recoveredUntil) {
    return {
      phase: 'recovered',
      tone: 'ok',
      showBanner: true,
      headline: 'Đã kết nối lại máy chủ backend.',
      detail: 'Bạn có thể tiếp tục học bình thường.',
      countdownSec: 0,
      restartCount: 0,
      logTail: '',
      managedBySupervisor,
      canRestartNow: false,
      canRetryConnect: false,
      headerLabel: 'Cục bộ',
      headerTone: 'ok',
    };
  }

  return {
    phase: 'healthy',
    tone: 'ok',
    showBanner: false,
    headline: '',
    detail: '',
    countdownSec: 0,
    restartCount,
    logTail: '',
    managedBySupervisor,
    canRestartNow: false,
    canRetryConnect: false,
    headerLabel: 'Cục bộ',
    headerTone: 'ok',
  };
}
