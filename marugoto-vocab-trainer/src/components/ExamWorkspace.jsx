import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { EXAM_FONTS, ExamSession, displayPreferences, examRequest, isAnswered, remainingTime } from '../exams/examSession.js';
import {
  CATEGORY_LABELS,
  MONDAI_LABELS,
  classifyExamKind,
  filterExams,
  filterHistory,
  summarizeExamHistory,
  summarizeHistoryMetrics,
} from '../exams/examUi.js';
import { Icon } from './Icon.jsx';
import { BACKEND_RECOVERED_EVENT } from '../utils/backendStatus.js';
import './exams.css';

const TYPE_LABEL = { single_choice: 'Trắc nghiệm', fill_blank: 'Điền từ', essay: 'Tự luận' };
const SAVE_LABEL = { saved: 'Đã lưu', pending: 'Chưa lưu', saving: 'Đang lưu…', error: 'Lưu lỗi' };
const date = value => new Date(value).toLocaleString('vi-VN');
const modeLabel = mode => mode === 'per_question' ? 'Ngay từng câu' : 'Sau khi nộp đề';

function resultState(result) {
  if (!result) return null;
  if (result.kind === 'REFERENCE') return { className: 'reference', label: 'Tự luận · tự đối chiếu' };
  if (result.correct) return { className: 'correct', label: 'Đúng' };
  return result.score > 0 ? { className: 'partial', label: 'Đúng một phần' } : { className: 'incorrect', label: 'Chưa đúng' };
}

function download(name, value, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ScoreStamp({ pass }) {
  if (pass) {
    return (
      <svg className="jp-stamp jp-motif" width="54" height="54" viewBox="0 0 64 64" fill="none" style={{ color: 'var(--hanko)' }} aria-hidden="true">
        <circle cx="32" cy="32" r="26" stroke="currentColor" strokeWidth="2" />
        <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="0.9" strokeDasharray="2 2" />
        <text x="32" y="40" textAnchor="middle" fill="currentColor" fontFamily="Shippori Mincho, Yu Mincho, Hiragino Mincho ProN, Noto Serif JP, Georgia, serif" fontSize="25" fontWeight="700">済</text>
      </svg>
    );
  }
  return (
    <svg className="jp-stamp jp-motif" width="46" height="46" viewBox="0 0 56 56" fill="none" style={{ color: 'var(--muted)' }} aria-hidden="true">
      <rect x="6" y="6" width="44" height="44" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="10" y="10" width="36" height="36" rx="1" stroke="currentColor" strokeWidth="0.7" />
      <text x="28" y="36" textAnchor="middle" fill="currentColor" fontFamily="Shippori Mincho, Yu Mincho, Hiragino Mincho ProN, Noto Serif JP, Georgia, serif" fontSize="23" fontWeight="700">復</text>
    </svg>
  );
}

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'lineargradient', 'radialgradient', 'stop',
  'clippath', 'marker', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc',
]);
const ALLOWED_SVG_ATTRS = new Set([
  'xmlns', 'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight',
  'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline',
  'dx', 'dy', 'id', 'offset', 'stop-color', 'stop-opacity',
  'gradientunits', 'gradienttransform', 'clippathunits', 'clip-path',
  'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'markerunits',
  'marker-start', 'marker-mid', 'marker-end', 'preserveaspectratio',
  'role', 'aria-label', 'aria-hidden', 'lang', 'style',
]);
const SAFE_LOCAL_URL = /^url\(#[A-Za-z0-9_.:-]+\)$/;

function sanitizeSvgClient(raw) {
  if (typeof raw !== 'string' || typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return '';
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg' || !root.getAttribute('viewBox')?.trim()) return '';

  const scrub = el => {
    for (const attr of [...el.attributes]) {
      const key = attr.name.toLowerCase();
      const val = (attr.value || '').trim();
      const lower = val.toLowerCase();
      const isSafeXmlns = key === 'xmlns' && el.tagName.toLowerCase() === 'svg' && val === 'http://www.w3.org/2000/svg';
      const unsafe = !isSafeXmlns && (key.startsWith('on')
        || !ALLOWED_SVG_ATTRS.has(key)
        || lower.includes('javascript:')
        || lower.includes('vbscript:')
        || lower.includes('data:')
        || lower.includes('http://')
        || lower.includes('https://')
        || lower.includes('//')
        || lower.includes('<script')
        || lower.includes('@import')
        || lower.includes('expression(')
        || (/url\s*\(/i.test(val) && (key === 'style' || !SAFE_LOCAL_URL.test(val))));
      if (unsafe) el.removeAttribute(attr.name);
    }
    for (const child of [...el.childNodes]) {
      if (child.nodeType === 1) {
        if (!ALLOWED_SVG_TAGS.has(child.tagName.toLowerCase())) child.remove();
        else scrub(child);
      } else if (child.nodeType !== 3) {
        child.remove();
      }
    }
  };
  scrub(root);
  return new XMLSerializer().serializeToString(root);
}

function ExamMediaBlock({ item, furigana, onZoom, compact = false }) {
  if (!item || typeof item !== 'object') return null;
  if (item.kind === 'notice') {
    return (
      <div className={`exam-notice-card${compact ? ' is-compact' : ''}`}>
        {item.title && <div className="exam-notice-title exam-paper"><ExamContent value={item.title} furigana={furigana} /></div>}
        {item.subtitle && <div className="exam-notice-subtitle exam-paper"><ExamContent value={item.subtitle} furigana={furigana} /></div>}
        {item.body && <p className="exam-notice-body exam-paper"><ExamContent value={item.body} furigana={furigana} /></p>}
        {item.fields?.length > 0 && (
          <dl className="exam-notice-fields exam-paper">
            {item.fields.map((field, idx) => (
              <div key={idx}>
                <dt><ExamContent value={field.label} furigana={furigana} /></dt>
                <dd><ExamContent value={field.value} furigana={furigana} /></dd>
              </div>
            ))}
          </dl>
        )}
        {item.footer && <div className="exam-notice-footer exam-paper"><ExamContent value={item.footer} furigana={furigana} /></div>}
      </div>
    );
  }
  if (item.kind === 'table') {
    return (
      <div className={`exam-table-wrap${compact ? ' is-compact' : ''}`}>
        <table className="exam-data-table exam-paper">
          {item.caption && <caption><ExamContent value={item.caption} furigana={furigana} /></caption>}
          {item.headers?.length > 0 && (
            <thead>
              <tr>{item.headers.map((h, hi) => <th key={hi} scope="col"><ExamContent value={h} furigana={furigana} /></th>)}</tr>
            </thead>
          )}
          <tbody>
            {item.rows.map((row, ri) => (
              <tr key={ri}>{row.map((cell, ci) => <td key={ci}><ExamContent value={cell} furigana={furigana} /></td>)}</tr>
            ))}
          </tbody>
        </table>
        {item.note && <p className="exam-table-note exam-paper"><ExamContent value={item.note} furigana={furigana} /></p>}
      </div>
    );
  }
  if (item.kind === 'svg') {
    const safeMarkup = sanitizeSvgClient(item.svg);
    if (!safeMarkup) return null;
    return (
      <figure className={`exam-figure is-svg${compact ? ' is-compact' : ''}`} style={item.maxWidth ? { maxWidth: `${item.maxWidth}px` } : undefined}>
        <div
          className="exam-svg-canvas"
          role="img"
          aria-label={item.alt}
          dangerouslySetInnerHTML={{ __html: safeMarkup }}
        />
        {item.caption && <figcaption className="exam-paper"><ExamContent value={item.caption} furigana={furigana} /></figcaption>}
      </figure>
    );
  }
  if (item.kind === 'image') {
    const imageEl = <img src={item.src} alt={item.alt} loading="lazy" />;
    return (
      <figure className={`exam-figure is-image${compact ? ' is-compact' : ''}`} style={item.maxWidth ? { maxWidth: `${item.maxWidth}px` } : undefined}>
        {compact || !onZoom ? imageEl : (
          <button type="button" className="exam-figure-zoom" onClick={() => onZoom(item)} aria-label={`Phóng to hình: ${item.alt}`}>
            {imageEl}
          </button>
        )}
        {item.caption && <figcaption className="exam-paper"><ExamContent value={item.caption} furigana={furigana} /></figcaption>}
      </figure>
    );
  }
  return null;
}

function ExamMedia({ media, furigana, onZoom, compact = false }) {
  if (!media) return null;
  const items = Array.isArray(media) ? media : [media];
  if (!items.length) return null;
  return (
    <div className={`exam-media-stack${compact ? ' is-compact' : ''}`}>
      {items.map((item, idx) => <ExamMediaBlock key={idx} item={item} furigana={furigana} onZoom={onZoom} compact={compact} />)}
    </div>
  );
}

function StarOrderScratchpad({ question, slots, locked, furigana, onPlace, onClearSlot, onReset }) {
  const filled = slots || [null, null, null, null];
  const nextEmpty = filled.findIndex(v => v == null);
  const byId = Object.fromEntries(question.options.map(o => [o.id, o]));
  return (
    <div className="exam-star-scratchpad" aria-label="Nháp sắp xếp thứ tự 4 mảnh">
      <div className="exam-star-scratchpad-head">
        <span>Nháp xếp thứ tự <strong>（ ★ = ô 3 ）</strong></span>
        <button type="button" className="text-button" disabled={locked || filled.every(v => v == null)} onClick={onReset}>Đặt lại nháp</button>
      </div>
      <div className="exam-star-slots">
        {[0, 1, 2, 3].map(idx => {
          const optId = filled[idx];
          const opt = optId ? byId[optId] : null;
          const isStar = idx === 2;
          return (
            <button
              key={idx}
              type="button"
              disabled={locked || !opt}
              className={`exam-star-slot-btn${isStar ? ' is-star' : ''}${opt ? ' is-filled' : ''}`}
              onClick={() => onClearSlot(idx)}
              title={opt ? 'Bấm để bỏ mảnh này ra khỏi ô' : undefined}
            >
              <span className="exam-star-slot-idx">{isStar ? '★' : idx + 1}</span>
              <span className="exam-star-slot-val exam-paper">
                {opt ? <ExamContent value={opt.text} furigana={furigana} /> : '＿＿'}
              </span>
            </button>
          );
        })}
      </div>
      <div className="exam-star-bank">
        {question.options.map((option, i) => {
          const used = filled.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              disabled={locked || used || nextEmpty === -1}
              className={`button-secondary exam-star-chip${used ? ' is-used' : ''}`}
              onClick={() => onPlace(nextEmpty, option.id)}
            >
              <span className="exam-option-letter">{String.fromCharCode(65 + i)}</span>
              <span className="exam-paper"><ExamContent value={option.text} furigana={furigana} /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExamContent({ value, furigana = false, blank }) {
  if (value == null) return null;
  // Split by script rather than guessing the language of an entire paragraph.
  // Script_Extensions includes Japanese punctuation and the long vowel mark.
  const renderRun = (text, key) => text.split(/([\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]+\p{Mark}*)/u).map((part, i) =>
    part && <span key={`${key}-${i}`} className={i % 2 ? 'exam-text-ja' : 'exam-text-default'} lang={i % 2 ? 'ja' : undefined}>{part}</span>);
  const renderText = (text, key) => blank ? text.split(/(\{\{[A-Za-z0-9][A-Za-z0-9_.:-]*}})/g).map((part, i) =>
    part.startsWith('{{') && part.endsWith('}}') ? <React.Fragment key={`${key}-${i}`}>{blank(part.slice(2, -2))}</React.Fragment> : renderRun(part, `${key}-${i}`)) : renderRun(text, key);
  if (typeof value === 'string') return <>{renderText(value, 'text')}</>;
  return <>{value.map((token, index) => {
    const inner = token.star
      ? <span className="exam-star-slot" aria-label="Vị trí dấu sao">{token.text}</span>
      : token.reading
        ? <ruby lang="ja">{renderRun(token.text, index)}{furigana && <rt>{token.reading}</rt>}</ruby>
        : renderText(token.text, index);
    if (!token.underline && !token.bold) return <React.Fragment key={index}>{inner}</React.Fragment>;
    const cls = [token.underline && 'exam-token-underline', token.bold && 'exam-token-bold'].filter(Boolean).join(' ');
    return <span key={index} className={cls}>{inner}</span>;
  })}</>;
}

function BlankAnswer({ value, state, ...props }) {
  // The hidden copy uses the exact exam font and wraps at the available width.
  // Sharing its grid cell lets the textarea grow in both directions, including
  // during IME composition, without measuring characters or guessing their size.
  return <span className={`exam-blank${state ? ` ${state}` : ''}`}>
    <span className="exam-blank-mirror" aria-hidden="true">{value || '　'}{'\u200b'}</span>
    <textarea {...props} value={value} rows={1} cols={1} aria-invalid={state === 'incorrect' || undefined} />
  </span>;
}

function ExamSummary({ exam, furigana }) {
  return <><h3>{exam.title}</h3>{exam.description && <p className="exam-cover-desc"><ExamContent value={exam.description} furigana={furigana} /></p>}
    <div className="exam-cover-kpis">
      <div><span>Tổng câu</span><strong>{exam.questionCount}</strong></div>
      <div><span>Thời gian</span><strong>{exam.timeLimitMinutes ? `${exam.timeLimitMinutes}p` : 'Tự do'}</strong></div>
      <div><span>Tự chấm / Tự luận</span><strong>{exam.automaticCount} / {exam.essayCount}</strong></div>
    </div>
    <ol className="exam-sections-list">{exam.sections.map((s, idx) => (
      <li key={s.id}>
        <span className="exam-section-idx">{String(idx + 1).padStart(2, '0')}</span>
        <span className="exam-section-name">{s.title}</span>
        <span className="exam-section-count">{s.questionCount} câu</span>
      </li>
    ))}</ol></>;
}

function QuestionFeedback({ question, result, furigana }) {
  if (!result) return null;
  return <div className={`exam-feedback ${result.kind === 'REFERENCE' ? 'reference' : result.correct ? 'correct' : 'incorrect'}`} role="status">
    <strong>{result.kind === 'REFERENCE' ? 'Đáp án tham khảo · không tính điểm' : `${result.correct ? 'Chính xác' : result.score > 0 ? 'Đúng một phần' : 'Chưa đúng'} · ${result.score}/${result.maxScore} điểm`}</strong>
    <div className="exam-paper">
      {question.type === 'single_choice' && <p>Đáp án: <ExamContent value={question.options.find(o => o.id === result.correctOptionId)?.text} furigana={furigana} /></p>}
      {question.type === 'fill_blank' && <ul>{question.blanks.map((b, i) => <li key={b.id}>Ô {i + 1}: <ExamContent value={result.blanks[b.id].acceptedAnswers.join(' / ')} furigana={furigana} /> — {result.blanks[b.id].correct ? 'đúng' : 'chưa đúng'}</li>)}</ul>}
      {result.modelAnswer && <p><ExamContent value={result.modelAnswer} furigana={furigana} /></p>}
      <p><ExamContent value={result.explanation} furigana={furigana} /></p>
    </div>
    {(result.mondai || result.targets?.length > 0) && (
      <div className="exam-feedback-targets">
        {result.mondai && <span className="exam-target-pill is-mondai">{MONDAI_LABELS[result.mondai] || result.mondai}</span>}
        {result.targets?.map((t, i) => (
          <span key={i} className="exam-target-pill">
            {t.kind ? `${t.kind === 'GRAMMAR' ? '文法' : '語彙'}${t.lesson ? ` L${t.lesson}` : ''} · ` : ''}
            {t.surface}{t.reading ? `（${t.reading}）` : ''}
          </span>
        ))}
      </div>
    )}
  </div>;
}

export function ExamWorkspace({ active, displayPrefs }) {
  const [, redraw] = useReducer(n => n + 1, 0);
  const sessionRef = useRef(null);
  if (!sessionRef.current) {
    let storage, draftScope = '';
    try {
      storage = window.localStorage;
      draftScope = sessionStorage.getItem('marugoto_exam_tab') || crypto.randomUUID();
      sessionStorage.setItem('marugoto_exam_tab', draftScope);
    } catch { storage = null; }
    sessionRef.current = new ExamSession({ onChange: redraw, storage, draftScope });
  }
  const session = sessionRef.current;
  const [view, setView] = useState('library'), [exams, setExams] = useState([]), [history, setHistory] = useState([]);
  const [text, setText] = useState(''), [preview, setPreview] = useState(null), [setup, setSetup] = useState(null);
  const [feedbackMode, setFeedbackMode] = useState('on_submit');
  const [libraryQuery, setLibraryQuery] = useState(''), [libraryFilter, setLibraryFilter] = useState('all');
  const [historyFilter, setHistoryFilter] = useState('all'), [mapFilter, setMapFilter] = useState('all');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [confirmSubmit, setConfirmSubmit] = useState(false), [now, setNow] = useState(Date.now());
  const [confirmArchiveId, setConfirmArchiveId] = useState(null);
  const [zoomImage, setZoomImage] = useState(null);
  const [starDrafts, setStarDrafts] = useState({});
  const [fallbackPrefs] = useState(() => {
    try { return displayPreferences(JSON.parse(localStorage.getItem('marugoto_exam_display') || '{}')); } catch { return displayPreferences(); }
  });
  const prefs = displayPrefs || fallbackPrefs;
  const booted = useRef(false), expiryRequest = useRef(false), composing = useRef(false);

  const refreshLibrary = async () => {
    const [definitions, attempts] = await Promise.all([examRequest('/api/exams'), examRequest('/api/exam-attempts')]);
    setExams(definitions); setHistory(attempts);
  };
  const action = async fn => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!zoomImage) return;
    const onKey = e => { if (e.key === 'Escape') setZoomImage(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomImage]);

  const selectAttempt = attempt => {
    session.open(attempt); setView('attempt'); setConfirmSubmit(false); setSetup(null); setMapFilter('all'); setConfirmArchiveId(null); setStarDrafts({});
    try { localStorage.setItem('marugoto_exam_active', attempt.id); } catch {}
  };
  useEffect(() => {
    if (!active) return;
    action(async () => {
      await refreshLibrary();
      if (!booted.current) {
        booted.current = true;
        let id; try { id = localStorage.getItem('marugoto_exam_active'); } catch {}
        if (id) {
          try { selectAttempt(await examRequest(`/api/exam-attempts/${id}`)); }
          catch { try { localStorage.removeItem('marugoto_exam_active'); } catch {} }
        }
      }
    });
  }, [active]);
  const recoveryStateRef = useRef({ active, view, error, examsLength: exams.length, refresh: null });
  recoveryStateRef.current = {
    active,
    view,
    error,
    examsLength: exams.length,
    refresh: () => action(refreshLibrary),
  };
  useEffect(() => {
    const onRecovered = () => {
      const state = recoveryStateRef.current;
      if (state.active && state.view === 'library' && (state.error || state.examsLength === 0)) {
        state.refresh?.();
      }
    };
    window.addEventListener(BACKEND_RECOVERED_EVENT, onRecovered);
    return () => window.removeEventListener(BACKEND_RECOVERED_EVENT, onRecovered);
  }, []);
  useEffect(() => {
    const guard = event => { if (session.dirty || session.busy) { event.preventDefault(); event.returnValue = ''; } };
    const flush = () => { if (document.visibilityState === 'hidden' && !composing.current) session.save().catch(() => {}); };
    window.addEventListener('beforeunload', guard); document.addEventListener('visibilitychange', flush);
    return () => { window.removeEventListener('beforeunload', guard); document.removeEventListener('visibilitychange', flush); };
  }, [session]);

  const attempt = session.attempt;
  const shouldTick = active && view === 'attempt' && attempt?.status === 'IN_PROGRESS' && Boolean(attempt?.deadlineAt);
  useEffect(() => {
    if (!shouldTick) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shouldTick]);
  const expired = attempt?.status === 'IN_PROGRESS' && attempt.deadlineAt && now + session.offset >= attempt.deadlineAt;
  useEffect(() => {
    if (!expired || expiryRequest.current) return;
    expiryRequest.current = true;
    session.pollExpiry().catch(e => setError(e.message)).finally(() => { expiryRequest.current = false; });
  }, [expired, now, session]);

  const switchView = target => action(async () => {
    if (session.dirty) await session.save();
    setView(target); setSetup(null); setConfirmSubmit(false);
    try { localStorage.removeItem('marugoto_exam_active'); } catch {}
    await refreshLibrary();
  });
  const openAttempt = id => action(async () => {
    if (session.dirty) await session.save();
    selectAttempt(await examRequest(`/api/exam-attempts/${id}`));
  });
  const readJson = () => { try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new Error(`JSON không hợp lệ: ${e.message}`); } };
  const updateText = value => { setText(value); setPreview(null); setError(''); };
  const payloadDownload = () => download('bai-lam-ban-nhap.json', JSON.stringify({ attemptId: attempt.id, ...(session.expiredDraft || { answers: session.answers, flagged: session.flagged }) }, null, 2));

  const allQuestions = attempt?.document.sections.flatMap(section => section.questions.map(question => ({ section, question }))) || [];
  const current = Math.max(0, allQuestions.findIndex(({ question }) => question.id === session.currentQuestionId));
  const selectQuestion = index => session.selectQuestion(allQuestions[index].question.id);
  const currentItem = allQuestions[current] || allQuestions[0];
  const submitted = attempt?.status === 'SUBMITTED';
  const paused = attempt?.status === 'PAUSED';
  const disabled = session.busy || session.conflict || expired || submitted || paused;
  const completed = allQuestions.filter(({ question }) => isAnswered(question, session.answers[question.id])).length;

  useEffect(() => {
    if (!active || view !== 'attempt' || !attempt || paused) return;
    function onKeyDown(e) {
      if (!e.altKey || e.ctrlKey || e.metaKey || session.busy || session.conflict) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.key === 'ArrowLeft' && current > 0) {
        e.preventDefault();
        session.selectQuestion(allQuestions[current - 1].question.id);
      } else if (e.key === 'ArrowRight' && current < allQuestions.length - 1) {
        e.preventDefault();
        session.selectQuestion(allQuestions[current + 1].question.id);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, view, attempt, paused, session.busy, session.conflict, current, allQuestions.length]);

  const visibleExams = useMemo(
    () => filterExams(exams, history, { search: libraryQuery, status: libraryFilter }),
    [exams, history, libraryQuery, libraryFilter]
  );
  const activeExam = setup || visibleExams[0] || exams[0] || null;
  const activeExamSummary = useMemo(
    () => activeExam ? summarizeExamHistory(activeExam.id, history) : null,
    [activeExam, history]
  );
  const historyStats = useMemo(() => summarizeHistoryMetrics(history), [history]);
  const visibleHistory = useMemo(() => filterHistory(history, historyFilter), [history, historyFilter]);
  const latestActiveAttempt = useMemo(
    () => [...history].filter(a => a.status !== 'SUBMITTED').sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0] || null,
    [history]
  );

  const paperStyle = { '--exam-font': EXAM_FONTS[prefs.font], '--exam-size': `${prefs.size}px`, '--exam-leading': prefs.lineHeight };
  const draftNotice = session.error || error;
  const passScore = submitted && (!attempt.metrics.maxScore || attempt.metrics.correctPercent >= 70);
  const attemptProgressPct = allQuestions.length ? (completed / allQuestions.length) * 100 : 0;

  return <section className="exam-workspace" hidden={!active} style={paperStyle} aria-label="Bài kiểm tra">
    <div className="exam-heading">
      <div>
        <span className="eyebrow">Đề của bạn</span>
        <h1>Bài kiểm tra</h1>
        <p>Nhập đề JSON, làm bài kiểu phiếu thi và lưu lại từng lượt kiểm tra.</p>
      </div>
      <span className="jp-hero-kanji jp-motif" aria-hidden="true">
        試験<span className="jp-hero-kanji-sub">検定</span>
      </span>
      <div className="exam-heading-meta">
        <strong>{exams.length}</strong>
        <span>đề · {historyStats.total} lượt làm</span>
      </div>
    </div>

    <div className="exam-action-bar">
      <div className="exam-action-group">
        {view === 'library' ? (
          <>
            <button type="button" className="exam-action-btn" disabled={busy || session.busy} onClick={() => switchView('import')}>
              <Icon name="plus" size={14} />
              Nhập JSON
            </button>
            <button type="button" className="button-secondary exam-action-btn" disabled={busy || session.busy} onClick={() => switchView('history')}>
              <Icon name="clock" size={14} />
              Lịch sử
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button-secondary exam-action-btn" disabled={busy || session.busy} onClick={() => switchView('library')}>
              <Icon name="arrowLeft" size={14} />
              Thư viện đề
            </button>
            <span className="exam-view-crumb">
              {view === 'import' ? 'Nhập JSON' : view === 'history' ? 'Lịch sử làm bài' : submitted ? 'Kết quả bài thi' : paused ? 'Đã tạm dừng' : 'Đang làm bài'}
            </span>
            {view !== 'import' && (
              <button type="button" className="button-secondary exam-action-btn" disabled={busy || session.busy} onClick={() => switchView('import')}>
                <Icon name="plus" size={14} />
                Nhập JSON
              </button>
            )}
            {view !== 'history' && (
              <button type="button" className="button-secondary exam-action-btn" disabled={busy || session.busy} onClick={() => switchView('history')}>
                <Icon name="clock" size={14} />
                Lịch sử
              </button>
            )}
          </>
        )}
      </div>
    </div>

    {draftNotice && <div className="exam-error" role="alert">{draftNotice}
      {attempt && (session.dirty || session.expiredDraft) && <button onClick={payloadDownload}>Tải bản nháp</button>}
      {session.conflict && <button onClick={() => action(() => session.refresh())}>Dùng bản đã lưu trên máy chủ</button>}
      {!session.conflict && session.saveStatus === 'error' && <button disabled={session.busy} onClick={() => action(() => session.save())}>Thử lưu lại</button>}
    </div>}
    {notice && <p className="exam-notice" role="status">{notice}</p>}

    {/* VIEW 1: LIBRARY (2-Column Keisen Split Spread) */}
    {view === 'library' && <div key="library" className="view-stage">
      {latestActiveAttempt && (
        <div className="exam-resume-banner">
          <div className="exam-resume-info">
            <span className="exam-resume-tag">{latestActiveAttempt.status === 'PAUSED' ? 'Đang tạm dừng' : 'Đang làm dở'}</span>
            <strong>{latestActiveAttempt.title}</strong>
            <span className="exam-resume-meta">
              {date(latestActiveAttempt.startedAt)}
              {latestActiveAttempt.remainingMs != null ? ` · Còn ${remainingTime(latestActiveAttempt.remainingMs, 0)}` : ''}
            </span>
          </div>
          <button type="button" className="button-secondary" disabled={busy} onClick={() => openAttempt(latestActiveAttempt.id)}>
            {latestActiveAttempt.status === 'PAUSED' ? 'Mở bài tạm dừng →' : 'Tiếp tục bài →'}
          </button>
        </div>
      )}

      {!exams.length ? (
        <div className="exam-empty">
          <h3>Đề đầu tiên bắt đầu từ một file JSON</h3>
          <p>Bạn có thể dùng đề mẫu để thử đầy đủ trắc nghiệm, điền từ, tự luận và đoạn đọc.</p>
          <button onClick={() => switchView('import')}>Mở trang nhập JSON</button>
        </div>
      ) : (
        <div className="exam-library-spread">
          <div className="exam-library-list-pane">
            <div className="exam-library-toolbar">
              <label className="exam-search-label">
                <span className="sr-only">Tìm đề kiểm tra</span>
                <input
                  type="search"
                  placeholder="Tra tên đề, chủ đề…"
                  value={libraryQuery}
                  onChange={e => setLibraryQuery(e.target.value)}
                />
              </label>
              <select aria-label="Lọc trạng thái đề" value={libraryFilter} onChange={e => setLibraryFilter(e.target.value)}>
                <option value="all">Tất cả</option>
                <option value="draft">Đang làm dở</option>
                <option value="done">Đã làm</option>
                <option value="new">Chưa làm</option>
              </select>
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => action(async () => {
                  const synced = await examRequest('/api/exams/sync', undefined, 'POST');
                  setExams(synced);
                  setHistory(await examRequest('/api/exam-attempts'));
                  setNotice(`Đã đồng bộ thư viện (${synced.length} đề).`);
                })}
              >
                Đồng bộ
              </button>
            </div>

            <div className="exam-library-header">
              <h2>Thư viện đề <span>{visibleExams.length}</span></h2>
              <span className="jp-motif font-ja-serif exam-sub-kanji" aria-hidden="true">試験一覧</span>
            </div>

            <div className="exam-library">
              {!visibleExams.length && (
                <div className="exam-list-empty">
                  Không có đề nào khớp bộ lọc.{' '}
                  <button type="button" className="text-button" onClick={() => { setLibraryQuery(''); setLibraryFilter('all'); }}>Xóa lọc</button>
                </div>
              )}
              {visibleExams.map(exam => {
                const kind = classifyExamKind(exam);
                const stats = summarizeExamHistory(exam.id, history);
                const selected = activeExam?.id === exam.id;
                const hasDraft = stats.activeDrafts.length > 0;
                const latestPct = stats.latestSubmitted?.metrics?.maxScore
                  ? stats.latestSubmitted.metrics.correctPercent
                  : null;
                return (
                  <article
                    key={exam.id}
                    className={`exam-list-row ${kind.className} ${hasDraft ? 'has-draft' : ''} ${selected ? 'is-selected' : ''}`}
                    onClick={() => { setSetup(exam); setFeedbackMode('on_submit'); }}
                  >
                    <div className="exam-row-main">
                      <div className="exam-row-top">
                        <span className={`exam-kind-tag ${kind.className}`} lang="ja">{kind.tag}</span>
                        {exam.level && <span className="exam-level-badge">{exam.level}</span>}
                        {exam.hasMedia && <span className="exam-media-badge">Hình/Bảng</span>}
                        <span className="exam-row-version">v{exam.version}</span>
                      </div>
                      <h3>{exam.title}</h3>
                      <p className="exam-row-meta">
                        {exam.questionCount} câu · {exam.timeLimitMinutes ? `${exam.timeLimitMinutes} phút` : 'Tự do'}
                        {exam.essayCount > 0 ? ` · ${exam.essayCount} tự luận` : ''}
                      </p>
                    </div>
                    <div className="exam-row-side">
                      {hasDraft ? (
                        <span className="exam-row-status is-draft">
                          {stats.activeDrafts[0].status === 'PAUSED' ? 'Tạm dừng' : 'Đang làm'}
                        </span>
                      ) : latestPct !== null ? (
                        <span className="exam-row-score">{latestPct}%</span>
                      ) : stats.latestSubmitted ? (
                        <span className="exam-row-status">Đã nộp</span>
                      ) : (
                        <span className="exam-row-status is-new">Chưa làm</span>
                      )}
                      <button
                        type="button"
                        className="text-button exam-row-open"
                        disabled={busy}
                        onClick={e => { e.stopPropagation(); setSetup(exam); setFeedbackMode('on_submit'); }}
                      >
                        Mở đề
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          {activeExam && (
            <aside className="exam-cover-pane exam-setup" aria-label="Thông tin đề đã chọn">
              <div className="jp-wagara-strip jp-motif exam-cover-wagara" aria-hidden="true" />
              <div className="jp-shiori jp-motif" aria-hidden="true" />
              <div className="jp-tategaki jp-motif exam-cover-tategaki" aria-hidden="true">試験要項</div>

              <div className="exam-cover-body" key={activeExam.id}>
                <div className="exam-cover-top">
                  <span className={`exam-kind-tag ${classifyExamKind(activeExam).className}`} lang="ja">
                    {classifyExamKind(activeExam).tag}
                  </span>
                  {activeExam.level && <span className="exam-level-badge">{activeExam.level}</span>}
                  {activeExam.scope && (
                    <span className="exam-scope-badge">
                      {activeExam.scope.mode === 'learned' ? 'Theo bài đã học' : activeExam.scope.mode === 'lessons' ? `Bài ${activeExam.scope.lessons?.join(', ') || ''}` : `Chuẩn ${activeExam.scope.level}`}
                    </span>
                  )}
                  <span className="exam-tag">Phiên bản {activeExam.version}</span>
                </div>

                <ExamSummary exam={activeExam} furigana={prefs.furigana} />
                <div className="exam-hanko-rule" aria-hidden="true" />

                {activeExam.instructions && (
                  <p className="exam-paper exam-cover-instructions">
                    <ExamContent value={activeExam.instructions} furigana={prefs.furigana} />
                  </p>
                )}

                <label className="exam-cover-mode">
                  Hiện đáp án
                  <select aria-label="Thời điểm hiện kết quả" value={feedbackMode} onChange={e => setFeedbackMode(e.target.value)}>
                    <option value="on_submit">Sau khi nộp đề</option>
                    <option value="per_question">Ngay từng câu</option>
                  </select>
                </label>
                <p className="exam-muted exam-cover-note">
                  {feedbackMode === 'per_question'
                    ? 'Mỗi câu chỉ kiểm tra một lần; đáp án sẽ khóa sau khi kiểm tra.'
                    : 'Bạn có thể sửa câu trả lời trước khi nộp. Đáp án được giấu trong suốt lượt làm.'}
                  {' '}Bấm Tạm dừng để lưu bài và dừng đồng hồ trước khi thoát.
                  {activeExam.timeLimitMinutes ? ' Nếu đóng trang khi bài đang chạy, đồng hồ vẫn tiếp tục.' : ''}
                </p>

                <div className="exam-inline">
                  <button
                    disabled={busy}
                    onClick={() => action(async () => selectAttempt(await examRequest(`/api/exams/${activeExam.id}/attempts`, { feedbackMode })))}
                  >
                    Bắt đầu làm bài
                  </button>
                  {activeExamSummary?.activeDrafts.map((draft, i) => (
                    <button className="button-secondary" key={draft.id} disabled={busy} onClick={() => openAttempt(draft.id)}>
                      {draft.status === 'PAUSED' ? 'Mở bài tạm dừng' : 'Tiếp tục bài'}{activeExamSummary.activeDrafts.length > 1 ? ` ${i + 1}` : ''}
                    </button>
                  ))}
                  <a className="exam-export-link" href={`/api/exams/${activeExam.id}/export`} download>Xuất JSON</a>
                  {confirmArchiveId === activeExam.id ? (
                    <span className="exam-archive-confirm">
                      <button
                        type="button"
                        className="exam-danger-btn"
                        disabled={busy}
                        onClick={() => action(async () => {
                          await examRequest(`/api/exams/${activeExam.id}`, undefined, 'DELETE');
                          setConfirmArchiveId(null);
                          setSetup(null);
                          await refreshLibrary();
                          setNotice('Đã ẩn đề khỏi thư viện.');
                        })}
                      >
                        Xác nhận xóa
                      </button>
                      <button type="button" className="text-button" onClick={() => setConfirmArchiveId(null)}>Hủy</button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="text-button exam-archive-btn"
                      disabled={busy || (activeExamSummary?.activeDrafts.length > 0)}
                      title={activeExamSummary?.activeDrafts.length > 0 ? 'Không thể xóa đề khi đang có bài làm dở' : 'Ẩn đề khỏi thư viện'}
                      onClick={() => setConfirmArchiveId(activeExam.id)}
                    >
                      Xóa đề
                    </button>
                  )}
                </div>

                {activeExamSummary && activeExamSummary.recent.length > 0 && (
                  <div className="exam-cover-history">
                    <h4>Lượt gần đây của đề này</h4>
                    <ul>
                      {activeExamSummary.recent.slice(0, 4).map(a => (
                        <li key={a.id}>
                          <span>{date(a.startedAt)}</span>
                          <span className="exam-cover-hist-score">
                            {a.status === 'PAUSED'
                              ? 'Tạm dừng'
                              : a.status === 'IN_PROGRESS'
                                ? 'Đang làm'
                                : a.metrics.maxScore
                                  ? `${a.metrics.score}/${a.metrics.maxScore}`
                                  : 'Đã nộp'}
                          </span>
                          <button type="button" className="text-button" disabled={busy} onClick={() => openAttempt(a.id)}>
                            {a.status === 'SUBMITTED' ? 'Xem' : 'Mở'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </div>}

    {/* VIEW 2: IMPORT JSON (2-Column Keisen Split Spread) */}
    {view === 'import' && (
      <div key="import" className="exam-import-grid view-stage">
        <div className="exam-import-left">
          <h2>Nhập đề từ JSON</h2>
          <p className="exam-muted">Chọn file hoặc dán nội dung. Kiểm tra cấu trúc trước khi lưu vào thư viện.</p>
          <label className="exam-file">
            Chọn file JSON
            <input type="file" accept=".json,application/json" disabled={busy} aria-label="Chọn file đề JSON" onChange={e => {
              const file = e.target.files[0]; if (!file) return;
              action(async () => { updateText(await file.text()); }); e.target.value = '';
            }} />
          </label>
          <label className="exam-json-label">
            Nội dung JSON
            <textarea aria-label="Nội dung đề JSON" className="exam-json" spellCheck="false" value={text} onChange={e => updateText(e.target.value)} placeholder={'{\n  "schemaVersion": 1,\n  "id": "de-cua-ban",\n  ...\n}'} />
          </label>
          <button disabled={busy || !text.trim()} onClick={() => action(async () => { setPreview(null); setPreview(await examRequest('/api/exams/preview', readJson())); })}>Kiểm tra JSON</button>
        </div>
        <aside className="exam-import-right">
          <h2>Sinh đề cho những lần sau</h2>
          <p className="exam-muted">Tải mẫu, schema và prompt để yêu cầu AI sinh đúng định dạng này.</p>
          <div className="exam-resource-links">
            <a href="/exams/library/jlpt-n5-sample-v2.json" download>Tải đề mẫu JLPT N5 v2 (bảng, SVG, ★)</a>
            <a href="/exams/exam-template.json" download>Tải đề JSON mẫu v1</a>
            <a href="/exams/vocab-template.json" download>Tải mẫu từ vựng</a>
            <a href="/exams/exam.schema.json" download>Tải JSON Schema v1/v2</a>
            <a href="/exams/generate-exam-prompt.txt" download>Tải prompt sinh đề</a>
          </div>
          <div className="exam-inline">
            <button className="button-secondary" disabled={busy} onClick={() => action(async () => { const r = await fetch('/exams/exam-template.json'); if (!r.ok) throw new Error('Không tải được đề mẫu.'); updateText(await r.text()); })}>Nạp đề mẫu vào ô nhập</button>
            <button className="button-secondary" disabled={busy} onClick={() => action(async () => { const r = await fetch('/exams/library/jlpt-n5-sample-v2.json'); if (!r.ok) throw new Error('Không tải được đề mẫu v2.'); updateText(await r.text()); })}>Nạp đề N5 v2</button>
            <button className="button-secondary" disabled={busy} onClick={() => action(async () => { const r = await fetch('/exams/generate-exam-prompt.txt'); if (!r.ok) throw new Error('Không tải được prompt.'); const value = await r.text(); try { await navigator.clipboard.writeText(value); setNotice('Đã sao chép prompt sinh đề.'); } catch { download('prompt-sinh-de.txt', value, 'text/plain'); setNotice('Đã tải prompt vì trình duyệt không cho sao chép.'); } })}>Sao chép prompt</button>
          </div>
          <p className="exam-muted exam-import-note">Trắc nghiệm và điền từ được tự chấm. Câu dài hiện đáp án tham khảo, không tính vào điểm tự động.</p>
          {preview && (
            <div className="exam-import-preview">
              <span className="exam-tag">JSON hợp lệ</span>
              <ExamSummary exam={preview} furigana={prefs.furigana} />
              <button disabled={busy} onClick={() => action(async () => {
                const imported = await examRequest('/api/exams/import', readJson());
                await refreshLibrary();
                setSetup(imported);
                setView('library');
                setNotice(imported.reused ? 'Đề này đã có trong thư viện; giữ nguyên lịch sử.' : `Đã nhập đề, phiên bản ${imported.version}.`);
              })}>Lưu đề vào thư viện</button>
            </div>
          )}
        </aside>
      </div>
    )}

    {/* VIEW 3: HISTORY (Keisen Ledger + Filtered Table) */}
    {view === 'history' && (
      <div key="history" className="exam-history-view view-stage">
        <div className="exam-history-ledger">
          <div className="exam-ledger-cell">
            <span>Tổng lượt làm</span>
            <strong>{historyStats.total}</strong>
          </div>
          <div className="exam-ledger-cell is-warn">
            <span>Đang làm / Tạm dừng</span>
            <strong>{historyStats.activeCount}</strong>
          </div>
          <div className="exam-ledger-cell is-ok">
            <span>Điểm trung bình</span>
            <strong>{historyStats.avgPercent === null ? '—' : `${historyStats.avgPercent}%`}</strong>
          </div>
          <div className="exam-history-filters" role="group" aria-label="Lọc lịch sử làm bài">
            {[['all', 'Tất cả'], ['active', 'Đang làm'], ['submitted', 'Đã nộp']].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={historyFilter === id} onClick={() => setHistoryFilter(id)}>{label}</button>
            ))}
          </div>
        </div>

        <div className="exam-panel exam-history-panel">
          {!visibleHistory.length && <p className="exam-muted">Chưa có lượt làm bài phù hợp.</p>}
          <div className="exam-history">
            {visibleHistory.map(a => (
              <article key={a.id} className={`is-${a.status.toLowerCase()}`}>
                <div>
                  <h3>{a.title}</h3>
                  <p>{date(a.startedAt)} · {modeLabel(a.feedbackMode)}</p>
                </div>
                <span className="exam-history-status">
                  {a.status === 'PAUSED'
                    ? `Tạm dừng${a.remainingMs != null ? ` · ${remainingTime(a.remainingMs, 0)}` : ''}`
                    : a.status === 'IN_PROGRESS'
                      ? 'Đang làm'
                      : a.metrics.maxScore
                        ? `${a.metrics.score}/${a.metrics.maxScore} điểm`
                        : 'Tự luận · đã nộp'}
                </span>
                <button disabled={busy} onClick={() => openAttempt(a.id)}>
                  {a.status === 'PAUSED' ? 'Mở bài' : a.status === 'IN_PROGRESS' ? 'Tiếp tục' : 'Xem kết quả'}
                </button>
              </article>
            ))}
          </div>
        </div>
      </div>
    )}

    {/* VIEW 4 & 5: ATTEMPT / RESULT (Sticky JLPT Exam Booklet) */}
    {view === 'attempt' && attempt && currentItem && <div key="attempt" className="view-stage">
      <div className="exam-attempt-bar">
        <div className="jp-wagara-strip jp-motif exam-bar-wagara" aria-hidden="true" />
        <div className="exam-attempt-title">
          <h2>{attempt.document.title}</h2>
          <p>{modeLabel(attempt.feedbackMode)} · {submitted ? `Đã nộp ${date(attempt.submittedAt)}` : `Đã trả lời ${completed}/${allQuestions.length} câu`}</p>
        </div>
        <div className="exam-attempt-status">
          <span role="status" className={`exam-save ${session.saveStatus}`}>{SAVE_LABEL[session.saveStatus]}</span>
          {!submitted && attempt.deadlineAt && <strong className={expired ? 'exam-time-expired' : ''} aria-label="Thời gian còn lại">{remainingTime(attempt.deadlineAt, now + session.offset)}</strong>}
          {paused && attempt.remainingMs != null && <strong aria-label="Thời gian còn lại">{remainingTime(attempt.remainingMs, 0)}</strong>}
          {!submitted && !paused && <button className="button-secondary" disabled={disabled || busy} onClick={() => action(async () => { await session.pause(); setConfirmSubmit(false); await refreshLibrary(); })}>Tạm dừng</button>}
          {!submitted && !paused && <button disabled={disabled || busy} onClick={() => setConfirmSubmit(true)}>Nộp bài</button>}
          {submitted && <button disabled={busy} onClick={() => { setSetup(exams.find(e => e.id === attempt.examId)); setView('library'); }}>Làm lại lượt mới</button>}
        </div>
        {!submitted && (
          <div className="exam-attempt-progress" aria-hidden="true">
            <div style={{ width: `${attemptProgressPct}%` }} />
          </div>
        )}
      </div>

      {paused && (
        <div className="exam-panel exam-paused" role="status">
          <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
          <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
          <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
          <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
          <span className="jp-tonbo br jp-motif" aria-hidden="true" />
          <span className="exam-tag">Đã tạm dừng</span>
          <h3>Bài làm và thời gian đã được lưu</h3>
          <p>Đang ở câu {current + 1}/{allQuestions.length}. Bạn có thể đóng app và mở lại để tiếp tục từ đây.</p>
          <p className="exam-muted">{attempt.remainingMs != null ? `Còn ${remainingTime(attempt.remainingMs, 0)}. Đồng hồ chỉ chạy khi bạn bấm Tiếp tục.` : 'Bài không giới hạn thời gian. Câu trả lời được giữ nguyên khi tạm dừng.'}</p>
          <button disabled={busy || session.busy || session.conflict} onClick={() => action(() => session.resume())}>Tiếp tục làm bài</button>
        </div>
      )}

      {!paused && attempt.document.instructions && (
        <details className="exam-general-instructions">
          <summary>Hướng dẫn làm bài</summary>
          <p className="exam-paper"><ExamContent value={attempt.document.instructions} furigana={prefs.furigana} /></p>
        </details>
      )}

      {submitted && (
        <>
          <div className="exam-result-summary" aria-label="Kết quả bài kiểm tra">
            <div>
              <span>Điểm tự động</span>
              <strong>{attempt.metrics.maxScore ? `${attempt.metrics.score} / ${attempt.metrics.maxScore}` : 'Không có câu tính điểm'}</strong>
            </div>
            <div>
              <span>Đơn vị trả lời đúng</span>
              <strong>{attempt.metrics.correctUnits}/{attempt.metrics.totalUnits}{attempt.metrics.totalUnits > 0 && ` · ${attempt.metrics.correctPercent}%`}</strong>
            </div>
            <div>
              <span>Tự luận đã viết</span>
              <strong>{attempt.metrics.answeredEssays}/{attempt.metrics.essayCount}</strong>
              <small>Không tính trong điểm tự động</small>
            </div>
            <div className="exam-score-stamp-wrap">
              <ScoreStamp pass={passScore} />
            </div>
            {attempt.metrics.maxScore > 0 && (
              <div className="exam-score-track" aria-hidden="true">
                <div className={passScore ? 'is-pass' : 'is-review'} style={{ width: `${attempt.metrics.correctPercent || 0}%` }} />
              </div>
            )}
          </div>
          {attempt.metrics.categories?.length > 0 && (
            <div className="exam-category-scores" aria-label="Điểm theo phần">
              {attempt.metrics.categories.map(cat => (
                <div key={cat.id} className="exam-category-cell">
                  <span lang="ja">{cat.label || CATEGORY_LABELS[cat.id] || cat.id}</span>
                  <strong>{cat.score}/{cat.maxScore}{cat.totalUnits > 0 ? ` · ${cat.correctPercent}%` : ''}</strong>
                </div>
              ))}
            </div>
          )}
          {attempt.diagnosis?.weakTargets?.length > 0 && (
            <div className="exam-diagnosis-strip" aria-label="Điểm kiến thức cần ôn lại">
              <span className="exam-diagnosis-label">Điểm kiến thức cần ôn lại</span>
              <div className="exam-diagnosis-chips">
                {attempt.diagnosis.weakTargets.map((t, idx) => (
                  <button
                    key={t.entryId || `${t.kind}-${t.title}-${idx}`}
                    type="button"
                    className="exam-diagnosis-chip"
                    onClick={() => {
                      const firstNum = t.questionNumbers?.[0];
                      if (firstNum >= 1 && firstNum <= allQuestions.length) selectQuestion(firstNum - 1);
                    }}
                    title={t.meaningVi || t.title}
                  >
                    <span className="exam-diagnosis-kind">{t.kind === 'GRAMMAR' ? '文法' : '語彙'}{t.lesson ? ` L${t.lesson}` : ''}</span>
                    <strong>{t.title}</strong>
                    {t.questionNumbers?.length > 0 && <span className="exam-diagnosis-q">Câu {t.questionNumbers.join(', ')}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {confirmSubmit && !submitted && !paused && (
        <div className="exam-submit-confirm" role="alert">
          <p>Bạn đã trả lời {completed}/{allQuestions.length} câu. Nộp bài sẽ khóa toàn bộ câu trả lời.</p>
          <button disabled={disabled} onClick={() => action(async () => { await session.submit(); setConfirmSubmit(false); await refreshLibrary(); })}>Xác nhận nộp bài</button>
          <button className="button-secondary" disabled={session.busy} onClick={() => setConfirmSubmit(false)}>Tiếp tục làm</button>
        </div>
      )}

      {!paused && (() => {
        const hasContext = Boolean(currentItem.section.passage || currentItem.section.media);
        return (
        <div className="exam-taking-layout">
          <div className="exam-question-body" key={currentItem.question.id}>
            <div className="exam-section-heading"><span>{currentItem.section.title}</span></div>
            <div className={`exam-paper-grid ${hasContext ? 'has-passage' : ''}`}>
              {hasContext && (
                <div className="exam-passage">
                  <div className="exam-passage-head">
                    <h3>{currentItem.section.passage ? 'Đoạn đọc' : 'Tư liệu tham khảo'}</h3>
                    <span className="jp-motif exam-passage-kanji" aria-hidden="true" lang="ja">
                      {currentItem.section.passage ? '読解本文' : '資料・案内'}
                    </span>
                  </div>
                  {currentItem.section.passage && (
                    <div className="exam-paper">
                      <ExamContent value={currentItem.section.passage} furigana={prefs.furigana} />
                    </div>
                  )}
                  {currentItem.section.media && (
                    <ExamMedia media={currentItem.section.media} furigana={prefs.furigana} onZoom={setZoomImage} />
                  )}
                </div>
              )}
              {(() => {
                const q = currentItem.question;
                const result = attempt.results[q.id];
                const locked = disabled || Boolean(result);
                const answer = session.answers[q.id];
                const hasMediaOptions = q.type === 'single_choice' && q.options.some(o => Boolean(o.media));
                const showStarPad = q.type === 'single_choice' && q.mondai === 'star_order' && q.options.length === 4;
                const inputBlank = id => <BlankAnswer aria-label={`Câu ${current + 1}, ô ${q.blanks.findIndex(b => b.id === id) + 1}`} autoComplete="off" spellCheck="false" disabled={locked} value={answer?.[id] || ''} state={result?.blanks?.[id] ? result.blanks[id].correct ? 'correct' : 'incorrect' : undefined}
                  onCompositionStart={() => { composing.current = true; clearTimeout(session.timer); }} onCompositionEnd={e => { composing.current = false; session.edit(q.id, { ...session.answers[q.id], [id]: e.currentTarget.value }); }}
                  onChange={e => { session.edit(q.id, { ...session.answers[q.id], [id]: e.target.value }); if (composing.current) clearTimeout(session.timer); }} />;
                return (
                  <article className="exam-panel exam-question" aria-label={`Câu ${current + 1}`}>
                    <div className="jp-wagara-strip jp-motif exam-wagara" aria-hidden="true" />
                    <div className="exam-inner-frame jp-motif" aria-hidden="true" />
                    <div className="exam-question-spine jp-motif" aria-hidden="true">
                      <div className="jp-tategaki exam-question-tategaki">試験問題</div>
                    </div>
                    <div className="jp-shiori jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo br jp-motif" aria-hidden="true" />
                    <span className="exam-question-watermark jp-motif" aria-hidden="true" lang="ja">
                      {hasContext ? '読' : '問'}
                    </span>
                    <div className="exam-question-heading">
                      <h3>
                        <span className="exam-question-daiji jp-motif" aria-hidden="true" lang="ja">第{String(current + 1).padStart(2, '0')}問</span>
                        Câu {current + 1}<span>{showStarPad ? '★ 並べ替え' : TYPE_LABEL[q.type]}</span>
                      </h3>
                      <button
                        disabled={disabled}
                        className={`button-secondary ${session.flagged.includes(q.id) ? 'is-flagged' : ''}`}
                        aria-pressed={session.flagged.includes(q.id)}
                        onClick={() => session.toggleFlag(q.id)}
                      >
                        {session.flagged.includes(q.id) ? 'Bỏ đánh dấu' : 'Đánh dấu xem lại'}
                      </button>
                    </div>
                    <div className="exam-paper">
                      <div className="exam-prompt">
                        <ExamContent value={q.prompt} furigana={prefs.furigana} blank={q.type === 'fill_blank' ? inputBlank : undefined} />
                        {q.promptTranslationEn && <p className="exam-prompt-translation" lang="en">{q.promptTranslationEn}</p>}
                      </div>
                      {q.media && (
                        <ExamMedia media={q.media} furigana={prefs.furigana} onZoom={setZoomImage} />
                      )}
                      {showStarPad && (
                        <StarOrderScratchpad
                          question={q}
                          slots={starDrafts[q.id]}
                          locked={locked}
                          furigana={prefs.furigana}
                          onPlace={(slotIdx, optId) => {
                            if (slotIdx < 0 || slotIdx > 3) return;
                            const next = [...(starDrafts[q.id] || [null, null, null, null])];
                            next[slotIdx] = optId;
                            setStarDrafts(prev => ({ ...prev, [q.id]: next }));
                            if (slotIdx === 2 && !locked) session.edit(q.id, optId);
                          }}
                          onClearSlot={slotIdx => {
                            const next = [...(starDrafts[q.id] || [null, null, null, null])];
                            next[slotIdx] = null;
                            setStarDrafts(prev => ({ ...prev, [q.id]: next }));
                          }}
                          onReset={() => setStarDrafts(prev => ({ ...prev, [q.id]: [null, null, null, null] }))}
                        />
                      )}
                      {q.type === 'single_choice' && (
                        <fieldset className={`exam-options${hasMediaOptions ? ' has-media-grid' : ''}`} disabled={locked}>
                          <legend className="sr-only">Chọn đáp án câu {current + 1}</legend>
                          {q.options.map((option, i) => (
                            <label key={option.id} className={`${answer === option.id ? 'selected' : ''} ${result?.correctOptionId === option.id ? 'correct' : ''} ${result?.correct === false && answer === option.id ? 'incorrect' : ''}`}>
                              <input type="radio" name={`exam-${attempt.id}-${q.id}`} checked={answer === option.id} onChange={() => session.edit(q.id, option.id)} />
                              <span className="exam-option-letter">{String.fromCharCode(65 + i)}</span>
                              <span className="exam-option-body">
                                {option.media && <ExamMedia media={option.media} furigana={prefs.furigana} compact />}
                                <span className="exam-option-text"><ExamContent value={option.text} furigana={prefs.furigana} /></span>
                              </span>
                            </label>
                          ))}
                        </fieldset>
                      )}
                      {q.type === 'essay' && (
                        <label className="exam-essay-label">
                          <span className="sr-only">Bài viết câu {current + 1}</span>
                          <textarea aria-label={`Bài viết câu ${current + 1}`} disabled={locked} value={answer || ''} placeholder="Viết câu trả lời tại đây…" spellCheck="false"
                            onCompositionStart={() => { composing.current = true; clearTimeout(session.timer); }} onCompositionEnd={e => { composing.current = false; session.edit(q.id, e.currentTarget.value); }}
                            onChange={e => { session.edit(q.id, e.target.value); if (composing.current) clearTimeout(session.timer); }} />
                        </label>
                      )}
                    </div>
                    {!submitted && attempt.feedbackMode === 'per_question' && !result && (
                      <button disabled={locked || busy} onClick={() => action(() => session.check(q.id))}>
                        {q.type === 'essay' ? 'Hoàn tất câu' : 'Kiểm tra câu'}
                      </button>
                    )}
                    {result && <p className="exam-muted exam-locked-note">Câu đã khóa.</p>}
                    <QuestionFeedback question={q} result={result} furigana={prefs.furigana} />
                  </article>
                );
              })()}
            </div>
            <div className="exam-question-footer">
              <button className="button-secondary" disabled={current === 0 || session.busy || session.conflict} onClick={() => selectQuestion(current - 1)}>Câu trước</button>
              <span className="exam-footer-counter">{current + 1} / {allQuestions.length}</span>
              <button className="button-secondary" disabled={current === allQuestions.length - 1 || session.busy || session.conflict} onClick={() => selectQuestion(current + 1)}>Câu tiếp</button>
            </div>
          </div>

          <div className="exam-map-rail">
            <div className="jp-wagara-strip jp-motif exam-bar-wagara" aria-hidden="true" />
            <div className="exam-map-rail-head">
              <h3>Phiếu câu hỏi <span className="exam-map-kanji jp-motif" aria-hidden="true" lang="ja">解答用紙</span></h3>
              <span>{completed}/{allQuestions.length}</span>
            </div>
            <div className="exam-map-filters" role="group" aria-label="Lọc câu trên phiếu">
              {[['all', 'Tất cả'], ['unanswered', 'Chưa làm'], ['flagged', 'Đánh dấu'], ...(submitted ? [['wrong', 'Sai']] : [])].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={mapFilter === id} onClick={() => setMapFilter(id)}>{label}</button>
              ))}
            </div>
            <aside className="exam-question-map" aria-label="Điều hướng câu hỏi">
              <div>
                {allQuestions.map(({ question }, i) => {
                  const state = resultState(attempt.results[question.id]);
                  const answered = isAnswered(question, session.answers[question.id]);
                  const flagged = session.flagged.includes(question.id);
                  const muted =
                    (mapFilter === 'unanswered' && answered) ||
                    (mapFilter === 'flagged' && !flagged) ||
                    (mapFilter === 'wrong' && (!state || !['incorrect', 'partial'].includes(state.className)));
                  const label = `Câu ${i + 1}: ${state ? `${state.label}, đã khóa` : answered ? 'đã trả lời' : 'chưa trả lời'}${flagged ? ', đánh dấu xem lại' : ''}`;
                  return (
                    <button
                      key={question.id}
                      disabled={session.busy || session.conflict}
                      aria-label={label}
                      aria-current={current === i ? 'step' : undefined}
                      className={`${state ? `checked graded-${state.className}` : answered ? 'answered' : ''} ${flagged ? 'flagged' : ''} ${muted ? 'is-muted' : ''}`}
                      title={label}
                      onClick={() => selectQuestion(i)}
                    >
                      {i + 1}
                      {flagged && <sup>*</sup>}
                    </button>
                  );
                })}
              </div>
              <p className="exam-map-legend">
                <span><i className="dot-brand" />Đã làm / đúng</span>
                <span><i className="dot-hanko" />Chưa đúng</span>
                <span><i className="dot-warn" />Một phần</span>
                <span><i className="dot-flag" />Đánh dấu</span>
              </p>
            </aside>
            <div className="exam-map-shortcut-note">
              <kbd>Alt</kbd> + <kbd>← / →</kbd> chuyển câu
            </div>
          </div>
        </div>
        );
      })()}
    </div>}

    {zoomImage && (
      <div className="exam-lightbox" role="dialog" aria-modal="true" aria-label={zoomImage.alt} onClick={() => setZoomImage(null)}>
        <div className="exam-lightbox-panel" onClick={e => e.stopPropagation()}>
          <button type="button" className="button-secondary exam-lightbox-close" onClick={() => setZoomImage(null)}>Đóng</button>
          <img src={zoomImage.src} alt={zoomImage.alt} />
          {zoomImage.caption && <p className="exam-paper"><ExamContent value={zoomImage.caption} furigana={prefs.furigana} /></p>}
        </div>
      </div>
    )}
  </section>;
}
