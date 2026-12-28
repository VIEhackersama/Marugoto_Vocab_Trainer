import React from 'react';
import { Icon } from './Icon.jsx';

export function AppHeader({
  section,
  onNavigate,
  sessionActive,
  dueCount,
  theme = 'washi',
  onToggleTheme,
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
            ['study', 'Học tập'],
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
              {id === 'study' && dueCount > 0 && (
                <span className="nav-count">{dueCount}</span>
              )}
              {id === 'study' && sessionActive && (
                <span className="session-dot" title="Phiên học đang diễn ra" />
              )}
            </button>
          ))}
        </nav>
        <div className="header-meta">
          <span className="local-indicator">Cục bộ</span>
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
