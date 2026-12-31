import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { progressLabel } from '../bunproProgress.js';
import { summarizeQueueTiers } from '../vocabAnki.js';
import { VocabExamples } from './BunproVocabDetail.jsx';
import './vocab-anki.css';
import './vocab-cloze.css';

const formatDue = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function DueTime({ at }) {
  return <time dateTime={at}>{formatDue.format(new Date(at))}</time>;
}

function RubyText({ text, reading }) {
  return reading && reading !== text ? <ruby>{text}<rp>(</rp><rt>{reading}</rt><rp>)</rp></ruby> : text;
}

function Sentence({ segments, furigana }) {
  return segments.map((s, i) => {
    if (s.target && !s.text) return <span key={i} className="cloze-gap" aria-label="Chỗ trống">＿＿＿</span>;
    const text = <RubyText text={s.text} reading={furigana ? s.reading : ''} />;
    return s.target ? <mark key={i}>{text}</mark> : <React.Fragment key={i}>{text}</React.Fragment>;
  });
}

function SumieVignettes() {
  return (
    <>
      <svg className="jp-motif cloze-sumie cloze-sumie-light" viewBox="0 0 340 220" fill="none" aria-hidden="true">
        <circle cx="242" cy="78" r="24" fill="#b84a39" fillOpacity="0.65" />
        <path d="M18 202 C 90 198, 138 164, 174 114 C 179 107, 185 107, 190 114 C 228 165, 276 198, 336 204" stroke="#1e2623" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M159 132 C 168 128, 175 135, 182 129 C 190 135, 196 128, 204 132" stroke="#1e2623" strokeWidth="0.9" strokeLinecap="round" />
        <path d="M22 208 H 320" stroke="#1f4e43" strokeWidth="0.7" strokeDasharray="4 6" />
        <path d="M332 48 C 306 58, 286 72, 268 88" stroke="#1f4e43" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M294 64 C 288 54, 282 48, 274 44 M294 64 C 286 60, 278 58, 270 58 M312 55 C 308 44, 304 38, 298 34 M278 78 C 272 70, 264 66, 258 64" stroke="#1f4e43" strokeWidth="0.9" strokeLinecap="round" />
      </svg>
      <svg className="jp-motif cloze-sumie cloze-sumie-dark" viewBox="0 0 320 230" fill="none" aria-hidden="true">
        <path d="M232 44 A 24 24 0 1 0 256 76 A 18 18 0 1 1 232 44 Z" stroke="#eceae2" strokeWidth="1.2" />
        <path d="M276 220 C 274 176, 270 132, 262 88 C 258 68, 254 50, 248 34" stroke="#5bb896" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M266 138 C 252 130, 238 128, 224 132 M269 162 C 282 150, 294 146, 306 148 M261 98 C 246 92, 234 94, 222 100 M256 76 C 268 68, 280 68, 292 72" stroke="#5bb896" strokeWidth="1" strokeLinecap="round" />
        <path d="M40 202 Q 80 188, 120 202 T 200 202 T 280 202" stroke="#98a39d" strokeWidth="0.85" strokeLinecap="round" />
        <path d="M74 214 Q 114 202, 154 214 T 234 214" stroke="#98a39d" strokeWidth="0.7" strokeLinecap="round" />
      </svg>
    </>
  );
}

function CompletionStamp({ correct }) {
  if (correct) {
    return (
      <svg className="jp-stamp jp-motif" width="56" height="56" viewBox="0 0 64 64" fill="none" style={{ color: 'var(--hanko)' }} aria-hidden="true">
        <circle cx="32" cy="32" r="26" stroke="currentColor" strokeWidth="2" />
        <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="0.9" strokeDasharray="2 2" />
        <text x="32" y="40" textAnchor="middle" fill="currentColor" fontFamily="Shippori Mincho, Yu Mincho, Hiragino Mincho ProN, Noto Serif JP, Georgia, serif" fontSize="25" fontWeight="700">済</text>
      </svg>
    );
  }
  return (
    <svg className="jp-stamp jp-motif" width="48" height="48" viewBox="0 0 56 56" fill="none" style={{ color: 'var(--muted)' }} aria-hidden="true">
      <rect x="6" y="6" width="44" height="44" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="10" y="10" width="36" height="36" rx="1" stroke="currentColor" strokeWidth="0.7" />
      <text x="28" y="36" textAnchor="middle" fill="currentColor" fontFamily="Shippori Mincho, Yu Mincho, Hiragino Mincho ProN, Noto Serif JP, Georgia, serif" fontSize="23" fontWeight="700">復</text>
    </svg>
  );
}

export function VocabClozeReview({ level, onChanged, dueEntries = [] }) {
  const [queue, setQueue] = useState(null), [index, setIndex] = useState(0);
  const [schedule, setSchedule] = useState(null), [scheduleError, setScheduleError] = useState('');
  const [scheduleAttempt, setScheduleAttempt] = useState(0);
  const [selectedCount, setSelectedCount] = useState(null);
  const [results, setResults] = useState([]), [feedback, setFeedback] = useState(null);
  const [answer, setAnswer] = useState(''), [hinted, setHinted] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [furigana, setFurigana] = useState(true), [examples, setExamples] = useState(null);
  const [pending, setPending] = useState(null), [conflict, setConflict] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  const lock = useRef(false), composing = useRef(false), imeEnter = useRef(false), input = useRef(null);
  const card = queue?.[index];
  const countInput = selectedCount ?? schedule?.roundSize ?? '';
  const count = Number(countInput);
  const canChooseCount = !scheduleError && schedule?.dueCount > 0;
  const countValid = canChooseCount && Number.isInteger(count) && count > 0 && count <= schedule.dueCount;

  const tierSummary = useMemo(() => summarizeQueueTiers(dueEntries), [dueEntries]);
  const dueDisplay = schedule?.dueCount ?? dueEntries.length;
  const correctCount = useMemo(() => results.filter(r => r.correct).length, [results]);
  const accuracy = results.length > 0 ? Math.round((correctCount / results.length) * 100) : null;
  const recentResults = useMemo(() => [...results].reverse(), [results]);

  useEffect(() => {
    if (card) return;
    const controller = new AbortController();
    let timer;
    async function loadSchedule() {
      let delay = 60_000;
      try {
        const current = await api('/api/bunpro/vocab/cloze/schedule?level=' + level, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSchedule(current); setScheduleError('');
        setSelectedCount(previous => current.dueCount > 0 && Number(previous) > current.dueCount ? String(current.dueCount) : previous);
        if (current.nextDueAt) delay = Math.max(250, Math.min(delay, Date.parse(current.nextDueAt) - Date.parse(current.serverNow)));
      } catch (e) {
        if (controller.signal.aborted) return;
        setScheduleError(e.message);
      }
      timer = setTimeout(loadSchedule, delay);
    }
    loadSchedule();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [level, card, queue, scheduleAttempt]);

  useEffect(() => {
    if (retryMessage && !busy) input.current?.focus();
  }, [retryMessage, busy]);

  async function run(action) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e.message); }
    finally { lock.current = false; setBusy(false); }
  }

  function resetCard() {
    setFeedback(null); setAnswer(''); setHinted(false); setPending(null);
    setExamples(null); setConflict(false); setRetryMessage(''); composing.current = false; imeEnter.current = false;
  }
  function start() {
    if (!countValid) return;
    return run(async () => {
      const cards = await api('/api/bunpro/vocab/cloze/session?' + new URLSearchParams({ level, limit: String(count) }));
      resetCard(); setResults([]); setIndex(0); setNotice(''); setQueue(cards);
    });
  }
  function next() {
    if (index + 1 === queue.length) setSchedule(null);
    resetCard(); setIndex(i => i + 1); setNotice(''); setError('');
  }
  async function synchronize() {
    const current = await api('/api/bunpro/vocab/cloze/' + card.entryId + '/question');
    resetCard();
    if (current) setQueue(old => old.map((item, i) => i === index ? current : item));
    else {
      if (index + 1 === queue.length) setSchedule(null);
      setIndex(i => i + 1);
    }
    setNotice(current ? 'Tiến độ đã thay đổi. Đã tải lại câu hiện tại.' : 'Từ này hiện đã rời hàng đợi ôn.');
    await onChanged();
  }

  function submit(reveal) {
    if (composing.current || (!reveal && !pending && !answer.trim())) return;
    return run(async () => {
      const body = pending || { requestId: crypto.randomUUID(), exampleId: card.exampleId, version: card.version,
        revision: card.revision, answer: reveal ? '' : answer.trim(), hinted, reveal };
      setPending(body);
      let result;
      try {
        result = await api('/api/bunpro/vocab/cloze/' + card.entryId + '/answers', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
      } catch (e) {
        if (e.status === 422) {
          setPending(null);
          setRetryMessage(e.message);
          return;
        }
        if (e.status !== 409) throw e;
        setConflict(true);
        await synchronize();
        return;
      }
      setPending(null); setRetryMessage(''); setFeedback(result); setNotice('');
      setResults(old => [...old, result]);
      await onChanged(result.progress);
    });
  }
  function showExamples() {
    return run(async () => {
      const detail = await api('/api/bunpro/vocab/entries/' + card.entryId);
      setExamples(detail.content.vocab);
    });
  }

  const panelState = feedback ? (feedback.correct ? 'is-correct' : 'is-missed') : '';

  const rail = (
    <aside className="anki-rail cloze-rail" aria-label="Thông tin phiên ôn theo câu">
      <div className="anki-rail-section">
        <div className="anki-rail-heading">
          <span>Phiên ôn</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">進捗</span>
        </div>
        <div className="anki-kpi-grid">
          <div className="anki-kpi-cell">
            <span>Đã ôn</span>
            <strong>{results.length}</strong>
          </div>
          <div className="anki-kpi-cell is-due">
            <span>Còn hạn</span>
            <strong>{dueDisplay}</strong>
          </div>
          <div className="anki-kpi-cell">
            <span>Chính xác</span>
            <strong>{accuracy === null ? '—' : `${accuracy}%`}</strong>
          </div>
        </div>
        {card && (
          <div className="anki-front-meta" style={{ marginTop: 0 }}>
            Lượt hiện tại: {String(index + 1).padStart(2, '0')} / {String(queue.length).padStart(2, '0')} · {level}
          </div>
        )}
      </div>

      <div className="anki-rail-section">
        <div className="anki-rail-heading">
          <span>Hàng đợi đến hạn</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">階級</span>
        </div>
        <div className="anki-tier-list">
          {tierSummary.map(item => {
            const pct = dueEntries.length > 0 ? (item.count / dueEntries.length) * 100 : 0;
            return (
              <div className={`anki-tier-row ${item.count === 0 ? 'is-zero' : ''}`} key={item.tier}>
                <div className="anki-tier-meta">
                  <span className="anki-tier-name">
                    <span>{item.label}</span>
                    <span className="jp-kanji-sub jp-motif" aria-hidden="true">{item.kanji}</span>
                  </span>
                  <span className="anki-tier-count">{item.count}</span>
                </div>
                <div className="anki-tier-bar" aria-hidden="true">
                  <div className={`anki-tier-fill tier-${item.tier.toLowerCase()}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="anki-rail-section anki-rail-grow">
        <div className="anki-rail-heading">
          <span>Vừa ôn</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">履歴</span>
        </div>
        {recentResults.length > 0 ? (
          <ul className="anki-recent-list" aria-label="Từ vừa ôn trong lượt này">
            {recentResults.map(r => (
              <li key={`${r.progress.entryId}-${r.progress.revision}`}>
                <span className="anki-recent-word" lang="ja">{r.title}</span>
                <span className={`anki-summary-badge ${r.correct ? 'rating-good' : 'rating-again'}`}>
                  {r.correct ? 'Đúng' : 'Ôn lại'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="anki-recent-empty">
            Các từ bạn trả lời trong lượt này sẽ hiển thị tại đây.
          </p>
        )}

        <div className="cloze-rules-note">
          <div className="cloze-rule-row"><span>Điền đúng</span><strong>Tăng 1 bậc</strong></div>
          <div className="cloze-rule-row"><span>Dùng gợi ý</span><strong>Giữ bậc</strong></div>
          <div className="cloze-rule-row"><span>Chưa nhớ</span><strong>Giảm bậc · 10 phút</strong></div>
        </div>
      </div>
    </aside>
  );

  return <section className="cloze-review" aria-label="Ôn từ theo câu" data-testid="vocab-cloze">
    {error && <p className="catalog-error" role="alert">{error}</p>}
    {notice && <p className="catalog-notice" role="status">{notice}</p>}
    <div className="cloze-desk">
      {card && <progress aria-label="Tiến độ phiên" value={index + Number(!!feedback)} max={queue.length} />}
      {!card ? <div className="cloze-panel cloze-session">
        <div className="jp-wagara-strip jp-motif cloze-wagara" aria-hidden="true" />
        <div className="cloze-inner-frame jp-motif" aria-hidden="true" />
        <span className="cloze-kanji-watermark jp-motif" aria-hidden="true" lang="ja">文脈</span>
        <SumieVignettes />
        <div className="cloze-spine jp-motif" aria-hidden="true">
          <div className="jp-tategaki cloze-tategaki">日々の練習・文脈</div>
        </div>
        <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
        <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
        <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
        <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
        <span className="jp-tonbo br jp-motif" aria-hidden="true" />
        <div className="cloze-stage-body">
          <span className="cloze-eyebrow jp-motif" lang="ja">日々の文脈練習 · {level}</span>
          <h2>{queue?.length ? 'Đã xong lượt ôn' : 'Ôn từ theo câu'}</h2>
          <div className="cloze-hanko-rule" aria-hidden="true" />
          {scheduleError ? <p className="catalog-error" role="alert">{scheduleError} <button type="button" className="text-button"
            onClick={() => setScheduleAttempt(attempt => attempt + 1)}>Tải lại lịch ôn</button></p>
            : schedule ? <p className="cloze-schedule-line" data-testid="cloze-schedule" role="status">{schedule.dueCount
              ? `${schedule.dueCount} từ ${level} đến hạn ôn`
              : schedule.nextDueAt ? <>Từ {level} tiếp theo đến hạn lúc <DueTime at={schedule.nextDueAt} /></>
              : `Chưa có từ ${level} đến hạn ôn.`}</p>
            : <p role="status">Đang lấy lịch ôn…</p>}
          {results.length > 0 && <ul className="cloze-summary" data-testid="cloze-summary">{results.map(r => <li key={r.progress.entryId}>
            <span lang="ja"><RubyText text={r.title} reading={r.reading} /></span><span>{r.meaning}</span><small>{r.progress.dueAt
              ? <>Ôn tiếp lúc <DueTime at={r.progress.dueAt} /></> : progressLabel(r.progress)}</small>
          </li>)}</ul>}
          {(queue !== null || canChooseCount) && <form className="cloze-round cloze-setup-card" onSubmit={e => { e.preventDefault(); start(); }}>
            {canChooseCount && <div className="cloze-round-size">
              <label htmlFor="cloze-count">Số từ mỗi lượt</label>
              <input id="cloze-count" data-testid="cloze-count" type="number" inputMode="numeric" required
                min={1} max={schedule.dueCount} step={1} value={countInput} disabled={busy}
                aria-invalid={!countValid} aria-describedby={countValid ? undefined : 'cloze-count-range'}
                onChange={e => setSelectedCount(e.target.value)} />
              <div className="cloze-presets" role="group" aria-label="Chọn nhanh số từ">
                {[5, 10, 20].filter(n => n < schedule.dueCount).map(n => (
                  <button
                    key={n}
                    type="button"
                    className="cloze-preset-btn"
                    aria-pressed={countValid && count === n}
                    disabled={busy}
                    onClick={() => setSelectedCount(String(n))}
                  >
                    {n}
                  </button>
                ))}
                <button type="button" className="button-secondary" data-testid="cloze-all" disabled={busy}
                  onClick={() => setSelectedCount(String(schedule.dueCount))}>Tất cả</button>
              </div>
              {!countValid && <small id="cloze-count-range">Nhập số nguyên từ 1 đến {schedule.dueCount}.</small>}
            </div>}
            <div className="inline-actions">{queue !== null && <button type="button" className="button-secondary" data-testid="cloze-finish"
              disabled={busy} onClick={() => { setQueue(null); setResults([]); setNotice(''); setError(''); }}>Xong</button>}
              {canChooseCount && <button type="submit" className="button-primary" disabled={busy || !countValid} data-testid="cloze-start">
                {busy ? 'Đang lấy câu…' : `${queue?.length ? 'Ôn thêm' : 'Ôn'}${countValid ? ' ' + count : ''} từ`}</button>}
            </div>
          </form>}
        </div>
      </div> : <div className={`cloze-panel ${panelState}`}>
        <div className="jp-wagara-strip jp-motif cloze-wagara" aria-hidden="true" />
        <div className="cloze-inner-frame jp-motif" aria-hidden="true" />
        <span className="cloze-kanji-watermark is-card jp-motif" aria-hidden="true" lang="ja">文</span>
        <SumieVignettes />
        <div className="cloze-spine jp-motif" aria-hidden="true">
          <div className="jp-tategaki cloze-tategaki">日々の練習・文脈</div>
        </div>
        <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
        <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
        <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
        <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
        <span className="jp-tonbo br jp-motif" aria-hidden="true" />
        <div className="cloze-toolbar"><span>{String(index + 1).padStart(2, '0')} / {String(queue.length).padStart(2, '0')} · {level}</span>
          <label className="cloze-furi-toggle"><input className="jp-check" type="checkbox" checked={furigana} onChange={e => setFurigana(e.target.checked)} /> Furigana</label></div>
        <div className="cloze-stage-body">
          <div key={card.exampleId} className="cloze-prompt-enter">
            {card.adapted && <small className="cloze-adapted-note">Câu biên soạn</small>}
            <p className="cloze-sentence" data-testid="cloze-sentence" lang="ja"><Sentence segments={feedback?.segments || card.segments} furigana={furigana} /></p>
            <p className="cloze-translation" data-testid="cloze-translation" lang="en">{card.translationEn}</p>
          </div>
          {feedback ? <div className="cloze-feedback" role="status">
            <div className="cloze-stamp-wrap"><CompletionStamp correct={feedback.correct} /></div>
            <div className="cloze-feedback-main">
              <strong className="cloze-feedback-title">{feedback.correct ? 'Đúng' : 'Cần ôn lại'} · <span lang="ja">{feedback.title}（{feedback.reading}）</span></strong>
              <p className="cloze-feedback-meaning">{feedback.meaning}</p>
              <p className="catalog-coverage" data-testid="cloze-next-due">{progressLabel(feedback.progress)}{feedback.progress.dueAt &&
                <> · Ôn tiếp lúc <DueTime at={feedback.progress.dueAt} /></>}</p>
            </div>
            <div className="inline-actions"><button className="button-primary" onClick={next} disabled={busy} data-testid="cloze-next">
              {index + 1 === queue.length ? 'Kết thúc phiên' : 'Tiếp tục'}</button>
              {!examples && <button className="text-button" disabled={busy} onClick={showExamples}>Xem các ví dụ</button>}</div>
            {examples && <VocabExamples data={examples} />}
          </div> : <form onSubmit={e => { e.preventDefault(); if (!imeEnter.current) submit(false); }}>
            <label htmlFor="vocab-cloze-answer">Nhập từ gốc hoặc dạng dùng trong câu</label>
            <div className="cloze-input-row"><input key={card.exampleId} ref={input} id="vocab-cloze-answer" data-testid="cloze-answer"
              autoFocus lang="ja" autoComplete="off" spellCheck={false} maxLength={250}
              placeholder="Kana hoặc kanji" value={answer} disabled={busy || !!pending}
              aria-invalid={Boolean(retryMessage)} aria-describedby={retryMessage ? 'cloze-retry-message' : undefined}
              onChange={e => { setAnswer(e.target.value); setRetryMessage(''); }} onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={e => { imeEnter.current = e.key === 'Enter' && (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229); }}
              onKeyUp={() => { imeEnter.current = false; }} onBlur={() => { imeEnter.current = false; }} />
              <button className="button-primary" data-testid="cloze-check" disabled={busy || conflict || (!pending && !answer.trim())}>
                {busy ? 'Đang kiểm tra…' : pending ? 'Gửi lại' : 'Kiểm tra'}</button></div>
            {retryMessage && <p id="cloze-retry-message" className="catalog-error" role="status">{retryMessage}</p>}
            {conflict && <button type="button" className="button-secondary" disabled={busy} onClick={() => run(synchronize)}>Đồng bộ lại thẻ</button>}
            {hinted && <p role="status" className="cloze-hint">{card.hint}</p>}
            <div className="cloze-tools"><button type="button" className="text-button" data-testid="cloze-hint" disabled={busy || hinted || !!pending}
              onClick={() => { setHinted(true); input.current?.focus(); }}>Gợi ý</button>
              <button type="button" className="text-button" data-testid="cloze-reveal" disabled={busy || !!pending} onClick={() => submit(true)}>Chưa nhớ</button></div>
          </form>}
        </div>
      </div>}
      {rail}
    </div>
  </section>;
}
