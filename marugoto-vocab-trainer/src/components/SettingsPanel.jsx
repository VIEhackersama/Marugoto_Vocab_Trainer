import React from 'react';
import { EXAM_FONTS, displayPreferences } from '../exams/examSession.js';
import { Icon } from './Icon.jsx';

export function SettingsPanel({
  onBackup,
  theme = 'washi',
  onChangeTheme,
  nihonMotifs = true,
  onToggleNihonMotifs,
  examPrefs = displayPreferences(),
  onChangeExamPrefs,
}) {
  const updateExamPrefs = (patch) => {
    onChangeExamPrefs?.((old) => displayPreferences({ ...(old || examPrefs), ...patch }));
  };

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
        <div className="settings-main">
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

          <div className="settings-section" aria-labelledby="settings-exam-heading">
            <h2 id="settings-exam-heading">Bài kiểm tra · Kiểu chữ & furigana</h2>
            <p className="section-description">
              Tùy chỉnh phông chữ tiếng Nhật, cỡ chữ, giãn dòng và hiển thị furigana áp dụng cho toàn bộ phiếu thi.
            </p>

            <label className="settings-row">
              <span>
                <strong>Font chữ tiếng Nhật</strong>
                <small>
                  Áp dụng cho chữ Nhật trong đoạn đọc, câu hỏi, lựa chọn, giải thích và ô trả lời. Chữ Việt giữ font mặc định.
                </small>
              </span>
              <select
                value={examPrefs.font}
                aria-label="Font chữ tiếng Nhật"
                onChange={(event) => updateExamPrefs({ font: event.target.value })}
              >
                {Object.keys(EXAM_FONTS).map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
            </label>

            <label className="settings-row">
              <span>
                <strong>Cỡ chữ bài thi</strong>
                <small>Điều chỉnh kích thước chữ trong nội dung đề và đáp án (16px – 32px).</small>
              </span>
              <div className="settings-range-control">
                <input
                  aria-label="Cỡ chữ bài thi"
                  type="range"
                  min="16"
                  max="32"
                  value={examPrefs.size}
                  onChange={(event) => updateExamPrefs({ size: event.target.value })}
                />
                <output>{examPrefs.size}px</output>
              </div>
            </label>

            <label className="settings-row">
              <span>
                <strong>Giãn dòng bài thi</strong>
                <small>Tăng khoảng cách giữa các dòng để đọc đoạn văn và furigana thoáng hơn.</small>
              </span>
              <div className="settings-range-control">
                <input
                  aria-label="Giãn dòng bài thi"
                  type="range"
                  min="1.5"
                  max="2.2"
                  step="0.1"
                  value={examPrefs.lineHeight}
                  onChange={(event) => updateExamPrefs({ lineHeight: event.target.value })}
                />
                <output>{examPrefs.lineHeight.toFixed(1)}</output>
              </div>
            </label>

            <label className="settings-row">
              <span>
                <strong>Hiện furigana</strong>
                <small>Hiển thị phiên âm kana phía trên chữ Kanji trong bài kiểm tra.</small>
              </span>
              <input
                className="toggle-switch"
                type="checkbox"
                aria-label="Hiện furigana"
                checked={examPrefs.furigana}
                onChange={(event) => updateExamPrefs({ furigana: event.target.checked })}
              />
            </label>

            <div
              className="settings-exam-preview"
              style={{
                '--exam-preview-font': EXAM_FONTS[examPrefs.font],
                fontSize: `${examPrefs.size}px`,
                lineHeight: examPrefs.lineHeight,
              }}
            >
              <span className="settings-exam-preview-ja" lang="ja">
                <ruby>
                  試験{examPrefs.furigana && <rt>しけん</rt>}
                </ruby>
                の文字を読みましょう。
              </span>
            </div>
            <p className="settings-exam-note">
              Font lấy từ máy đang dùng; nếu chưa cài, trình duyệt tự động dùng font tiếng Nhật dự phòng.
            </p>
          </div>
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
