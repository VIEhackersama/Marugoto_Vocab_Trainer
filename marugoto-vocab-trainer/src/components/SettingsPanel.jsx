import React from 'react';
import { Icon } from './Icon.jsx';

export function SettingsPanel({
  onBackup,
  theme = 'washi',
  onChangeTheme,
  nihonMotifs = true,
  onToggleNihonMotifs,
}) {
  return (
    <section className="settings-page" aria-labelledby="settings-heading">
      <div className="workspace-heading">
        <div>
          <span className="eyebrow">Hiển thị và dữ liệu học</span>
          <h1 id="settings-heading">Cài đặt</h1>
        </div>
        <span className="jp-hero-kanji jp-motif" aria-hidden="true">
          設定<span className="jp-hero-kanji-sub">環境</span>
        </span>
      </div>
      <div className="settings-layout">
        <div className="settings-section">
          <h2>Giao diện</h2>
          <p className="section-description">
            Thay đổi nền sáng/tối hoặc chi tiết trang trí Nhật bất cứ lúc nào.
          </p>
          <label className="settings-row">
            <span>
              <strong>Giao diện màu</strong>
              <small>
                Washi mô phỏng giấy Nhật ấm; Sumi Night dùng nền mực than dịu mắt
                khi học tối.
              </small>
            </span>
            <select
              value={theme}
              aria-label="Giao diện màu"
              onChange={(event) => onChangeTheme?.(event.target.value)}
            >
              <option value="washi">Washi (Sáng · giấy Nhật ấm)</option>
              <option value="sumi">Sumi Night (Tối · mực than dịu mắt)</option>
            </select>
          </label>
          <label className="settings-row">
            <span>
              <strong>Chi tiết văn hóa Nhật</strong>
              <small>
                Bật/tắt họa tiết wagara, chữ dọc tategaki, ruy-băng shiori, dấu
                triện 済/復, góc tonbo và nét vẽ sumi-e.
              </small>
            </span>
            <input
              className="toggle-switch"
              type="checkbox"
              checked={nihonMotifs}
              onChange={(event) => onToggleNihonMotifs?.(event.target.checked)}
            />
          </label>
        </div>
        <aside className="settings-data">
          <Icon name="book" size={24} />
          <h2>Dữ liệu của bạn</h2>
          <p>
            Kho từ vựng Bunpro, ngữ pháp, đề kiểm tra và toàn bộ lịch sử ôn tập
            được lưu trên máy này.
          </p>
          <button type="button" className="button-primary" onClick={onBackup}>
            Sao lưu & khôi phục
          </button>
          <div className="settings-data-note">
            File JSON lưu toàn bộ tiến độ Bunpro và bài kiểm tra. Hệ thống tự
            động tạo bản sao dự phòng (<code>.bak</code>) trước khi khôi phục.
          </div>
        </aside>
      </div>
    </section>
  );
}
