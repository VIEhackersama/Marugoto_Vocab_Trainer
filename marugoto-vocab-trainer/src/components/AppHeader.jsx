import React from 'react';
import { Icon } from './Icon.jsx';

export function AppHeader({
  section,
  onNavigate,
  theme = 'washi',
  onToggleTheme,
  backendHeaderStatus,
}) {
  return (
    <header className="app-header">
      <div className="jp-wagara-strip jp-motif header-wagara" aria-hidden="true" />
      <div className="app-header-inner">
        <a className="skip-link" href="#app-main">
          Đến nội dung chính
        </a>
        <button
          type="button"
          className="brand"
          onClick={() => onNavigate('bunpro')}
          aria-label="Marugoto — mở Bunpro"
        >
          <span className="brand-mark font-ja-serif" lang="ja">
            ま
          </span>
          <span>
            marugoto<small>Vocab trainer</small>
          </span>
        </button>
        <nav aria-label="Điều hướng chính">
          {[
            ['bunpro', 'Bunpro'],
            ['grammar', 'Ngữ pháp'],
            ['exams', 'Bài kiểm tra'],
            ['settings', 'Cài đặt'],
          ].map(([id, label]) => (
            <button
              key={id}
              data-testid={`nav-${id}`}
              type="button"
              aria-current={section === id ? 'page' : undefined}
              onClick={() => onNavigate(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="header-meta">
          <span
            className={`local-indicator${backendHeaderStatus?.tone && backendHeaderStatus.tone !== 'ok' ? ` is-${backendHeaderStatus.tone}` : ''}`}
          >
            {backendHeaderStatus?.tone && backendHeaderStatus.tone !== 'ok' && (
              <span className="local-indicator-dot" aria-hidden="true" />
            )}
            {backendHeaderStatus?.label || 'Cục bộ'}
          </span>
          {onToggleTheme && (
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={onToggleTheme}
              aria-label="Chuyển giao diện sáng tối"
              title={
                theme === 'sumi'
                  ? 'Chuyển sang nền sáng Washi'
                  : 'Chuyển sang nền tối Sumi Night'
              }
            >
              <Icon name={theme === 'sumi' ? 'sun' : 'moon'} size={15} />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
