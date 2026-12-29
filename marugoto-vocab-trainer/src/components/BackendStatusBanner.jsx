import React, { useEffect, useState } from 'react';

export function BackendStatusBanner({
  status,
  restartingNow = false,
  onRestartNow,
  onRetryConnect,
  onReloadData,
  onDismissRecovered,
}) {
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    if (!status.logTail) setShowLog(false);
  }, [status.logTail]);

  if (!status.showBanner) return null;

  const isPulsing =
    status.phase === 'starting' ||
    status.phase === 'checking' ||
    status.phase === 'restarting';

  return (
    <section
      className={`backend-status-banner is-${status.tone}`}
      role={status.tone === 'danger' ? 'alert' : 'status'}
      aria-live="polite"
      data-testid="backend-status-banner"
    >
      <div className="backend-status-banner-inner">
        <div className="backend-status-copy">
          <span
            className={`backend-status-dot${isPulsing ? ' is-pulsing' : ''}`}
            aria-hidden="true"
          />
          <div className="backend-status-text">
            <strong>{status.headline}</strong>
            {status.detail && <span>{status.detail}</span>}
          </div>
        </div>

        <div className="backend-status-actions">
          {status.canRestartNow && (
            <button
              type="button"
              className="button-secondary backend-banner-btn"
              disabled={restartingNow}
              onClick={onRestartNow}
            >
              {restartingNow ? 'Đang gửi lệnh…' : 'Khởi động lại ngay'}
            </button>
          )}
          {status.canRetryConnect && (
            <button
              type="button"
              className="button-secondary backend-banner-btn"
              onClick={onRetryConnect}
            >
              Thử kết nối lại
            </button>
          )}
          {status.logTail && (
            <button
              type="button"
              className="text-button backend-banner-link"
              aria-expanded={showLog}
              onClick={() => setShowLog((open) => !open)}
            >
              {showLog ? 'Ẩn nhật ký' : 'Xem nhật ký lỗi'}
            </button>
          )}
          {status.phase === 'recovered' && (
            <>
              <button
                type="button"
                className="button-secondary backend-banner-btn"
                onClick={onReloadData}
              >
                Tải lại dữ liệu
              </button>
              <button
                type="button"
                className="backend-banner-dismiss"
                aria-label="Đóng thông báo"
                onClick={onDismissRecovered}
              >
                ×
              </button>
            </>
          )}
        </div>
      </div>

      {showLog && status.logTail && (
        <div className="backend-banner-log-wrap">
          <div className="backend-banner-log-head">logs/backend.log</div>
          <pre className="backend-banner-log">{status.logTail}</pre>
        </div>
      )}
    </section>
  );
}
