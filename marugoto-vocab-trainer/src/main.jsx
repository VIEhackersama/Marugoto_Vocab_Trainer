import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getBackupExportUrl, importBackupFile } from './api/client.js';
import { AppHeader } from './components/AppHeader.jsx';
import { DialogFrame } from './components/DialogFrame.jsx';
import { Icon } from './components/Icon.jsx';
import { BunproWorkspace } from './components/BunproWorkspace.jsx';
import './styles.css';
import './workspace.css';

const GrammarLearningWorkspace = lazy(() =>
  import('./components/GrammarLearningWorkspace.jsx').then((m) => ({
    default: m.GrammarLearningWorkspace,
  })),
);
const ExamWorkspace = lazy(() =>
  import('./components/ExamWorkspace.jsx').then((m) => ({
    default: m.ExamWorkspace,
  })),
);
const SettingsPanel = lazy(() =>
  import('./components/SettingsPanel.jsx').then((m) => ({
    default: m.SettingsPanel,
  })),
);

function WorkspaceFallback() {
  return (
    <div className="workspace-loading" role="status">
      Đang tải…
    </div>
  );
}

function App() {
  const [tab, setTab] = useState('bunpro');
  const [visitedExams, setVisitedExams] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    if (tab === 'exams') setVisitedExams(true);
  }, [tab]);

  // UI theme ('washi' | 'sumi') & toggleable Japanese cultural motifs
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('marugoto_theme') === 'sumi' ? 'sumi' : 'washi';
    } catch {
      return 'washi';
    }
  });
  const [nihonMotifs, setNihonMotifs] = useState(() => {
    try {
      return localStorage.getItem('marugoto_nihon_motifs') !== 'off';
    } catch {
      return true;
    }
  });

  // Backup & Restore dialog state
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  useEffect(() => {
    if (theme === 'sumi') document.documentElement.dataset.theme = 'sumi';
    else delete document.documentElement.dataset.theme;
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', theme === 'sumi' ? '#151816' : '#f6f4ee');
    try { localStorage.setItem('marugoto_theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    if (!nihonMotifs) document.documentElement.dataset.motifs = 'off';
    else delete document.documentElement.dataset.motifs;
    try { localStorage.setItem('marugoto_nihon_motifs', nihonMotifs ? 'on' : 'off'); } catch {}
  }, [nihonMotifs]);

  // Lifecycle heartbeat & automatic shutdown on tab close
  useEffect(() => {
    // Duplicated browser tabs copy sessionStorage; each page needs its own ID.
    const tabId = 'tab_' + crypto.randomUUID();

    const sendHeartbeat = () => {
      fetch(`/api/lifecycle/heartbeat?tabId=${encodeURIComponent(tabId)}`, { method: 'POST' }).catch(() => {});
    };

    sendHeartbeat();
    const interval = window.setInterval(sendHeartbeat, 3000);

    const handleTabClose = (event) => {
      if (event.persisted) return; // A page in the back/forward cache is still open.
      const url = `/api/lifecycle/close?tabId=${encodeURIComponent(tabId)}`;
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url);
      } else {
        fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
      }
    };

    window.addEventListener('pagehide', handleTabClose);
    window.addEventListener('pageshow', sendHeartbeat);
    window.addEventListener('focus', sendHeartbeat);
    document.addEventListener('visibilitychange', sendHeartbeat);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', handleTabClose);
      window.removeEventListener('pageshow', sendHeartbeat);
      window.removeEventListener('focus', sendHeartbeat);
      document.removeEventListener('visibilitychange', sendHeartbeat);
    };
  }, []);

  function askConfirmation(description, confirmLabel = 'Xác nhận', title = 'Xác nhận thao tác') {
    return new Promise((resolve) => setConfirmation({ description, confirmLabel, title, resolve }));
  }

  function resolveConfirmation(accepted) {
    confirmation?.resolve(accepted);
    setConfirmation(null);
  }

  function openBackup() {
    setBackupStatus(null);
    setIsBackupModalOpen(true);
  }

  const otherDialogOpen = Boolean(isBackupModalOpen || confirmation);

  return (
    <div className="app">
      <div className="jp-paper-grain jp-motif" aria-hidden="true" />
      <div className="jp-bg-kanji jp-motif" aria-hidden="true">日々精進</div>
      <div inert={otherDialogOpen || undefined}>
        <AppHeader
          section={tab}
          onNavigate={setTab}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'sumi' ? 'washi' : 'sumi'))}
        />
      </div>

      <main id="app-main" className="app-main" inert={otherDialogOpen || undefined}>
        <div className="tab-stage" hidden={tab !== 'bunpro'}>
          <BunproWorkspace key={`bunpro-${dataVersion}`} />
        </div>
        {visitedExams && (
          <Suspense fallback={tab === 'exams' ? <WorkspaceFallback /> : null}>
            <ExamWorkspace key={`exams-${dataVersion}`} active={tab === 'exams'} />
          </Suspense>
        )}
        {tab === 'grammar' && (
          <div className="tab-stage">
            <Suspense fallback={<WorkspaceFallback />}>
              <GrammarLearningWorkspace key={`grammar-${dataVersion}`} />
            </Suspense>
          </div>
        )}
        {tab === 'settings' && (
          <div className="tab-stage">
            <Suspense fallback={<WorkspaceFallback />}>
              <SettingsPanel
                theme={theme}
                onChangeTheme={(v) => setTheme(v === 'sumi' ? 'sumi' : 'washi')}
                nihonMotifs={nihonMotifs}
                onToggleNihonMotifs={setNihonMotifs}
                onBackup={openBackup}
              />
            </Suspense>
          </div>
        )}
      </main>

      {isBackupModalOpen && (
        <DialogFrame
          label="Sao lưu và khôi phục dữ liệu"
          busy={backupLoading}
          suspended={Boolean(confirmation)}
          onClose={() => setIsBackupModalOpen(false)}
          className="backup-modal-card"
        >
          <div className="modal-header">
            <h3>Sao lưu và khôi phục dữ liệu</h3>
            <button
              type="button"
              className="close-btn"
              aria-label="Đóng sao lưu"
              disabled={backupLoading}
              onClick={() => setIsBackupModalOpen(false)}
            >
              ×
            </button>
          </div>

          <p className="backup-modal-desc">
            Toàn bộ kho từ vựng Bunpro, ngữ pháp, đề kiểm tra và lịch sử ôn tập
            được lưu trữ cục bộ trên máy tính. Bạn có thể xuất file sao lưu JSON
            để lưu trữ hoặc chuyển sang máy khác.
          </p>

          <div className="backup-grid">
            <div className="backup-box">
              <h4>Xuất bản sao lưu</h4>
              <p>Tải dữ liệu Bunpro, bài kiểm tra và tiến độ dưới dạng JSON.</p>
              <a
                href={getBackupExportUrl()}
                className="download-btn"
                download
                onClick={() => {
                  setBackupStatus({ type: 'success', message: 'Đang tải file sao lưu JSON về máy...' });
                }}
              >
                Tải xuống bản sao lưu (.json)
              </a>
            </div>

            <div className="backup-box">
              <h4>Khôi phục dữ liệu</h4>
              <p>Chọn file sao lưu JSON đã tải trước đó để khôi phục dữ liệu.</p>
              <div className="backup-restore-zone">
                <label className="backup-file-picker-label">
                  <span>{backupLoading ? 'Đang khôi phục dữ liệu...' : 'Chọn file sao lưu (.json)'}</span>
                  <input
                    type="file"
                    aria-label="Chọn file sao lưu (.json)"
                    accept=".json,application/json"
                    disabled={backupLoading}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (
                        !(await askConfirmation(
                          `Khôi phục dữ liệu từ “${file.name}”? Các mục và tiến độ có trong file sẽ được cập nhật. App tạo bản sao dữ liệu dự phòng trước khi khôi phục.`,
                          'Khôi phục',
                          'Khôi phục dữ liệu'
                        ))
                      ) {
                        e.target.value = '';
                        return;
                      }
                      setBackupLoading(true);
                      setBackupStatus(null);
                      try {
                        const result = await importBackupFile(file);
                        setBackupStatus({ type: 'success', message: result.message || 'Khôi phục thành công!' });
                        setDataVersion((v) => v + 1);
                      } catch (err) {
                        setBackupStatus({ type: 'error', message: `Lỗi khôi phục: ${err.message}` });
                      } finally {
                        setBackupLoading(false);
                        e.target.value = '';
                      }
                    }}
                  />
                </label>

                <div className="backup-safety-notice">
                  <Icon name="check" />
                  <div>
                    <b>Bảo vệ dữ liệu:</b> Hệ thống luôn tự động tạo một file CSDL dự phòng (<code>.bak</code>) trước mỗi lần khôi phục.
                  </div>
                </div>
              </div>
            </div>
          </div>

          {backupStatus && (
            <div className={`backup-result-box ${backupStatus.type}`}>
              {backupStatus.type === 'success' ? '✓ ' : '! '}
              {backupStatus.message}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={backupLoading}
              onClick={() => setIsBackupModalOpen(false)}
            >
              Đóng
            </button>
          </div>
        </DialogFrame>
      )}

      {confirmation && (
        <DialogFrame
          label={confirmation.title}
          onClose={() => resolveConfirmation(false)}
          className="confirmation-dialog"
        >
          <h2>{confirmation.title}</h2>
          <p>{confirmation.description}</p>
          <div className="modal-actions">
            <button type="button" className="button-secondary" onClick={() => resolveConfirmation(false)}>
              Hủy
            </button>
            <button type="button" className="button-primary" onClick={() => resolveConfirmation(true)}>
              {confirmation.confirmLabel}
            </button>
          </div>
        </DialogFrame>
      )}

      <footer className="app-footer">
        <span>Marugoto · Học từng từ, nhớ lâu hơn</span>
        <span>Tiến độ ôn SRS · Dữ liệu trên máy này</span>
      </footer>
    </div>
  );
}

const reactRoot = import.meta.hot?.data.reactRoot || createRoot(document.getElementById('root'));
reactRoot.render(<App />);
if (import.meta.hot) {
  import.meta.hot.data.reactRoot = reactRoot;
  import.meta.hot.accept();
}
