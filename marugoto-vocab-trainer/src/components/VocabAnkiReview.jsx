import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { progressLabel } from '../bunproProgress.js';
import {
  ANKI_DIRECTION_KEY,
  ANKI_FRONT_READING_KEY,
  ANKI_ROUND_LIMIT_KEY,
  ANKI_ROUND_OPTIONS,
  computeNextAnkiStage,
  computeNextLegacyTier,
  computeRoundProgress,
  computeSessionAccuracy,
  describeAnkiRatings,
  nextRoundStartOnLimitChange,
  normalizeAnkiDirection,
  normalizeRoundLimit,
  summarizeQueueTiers,
} from '../vocabAnki.js';
import { toKanjiLesson, VocabExamples, VocabTags } from './BunproVocabDetail.jsx';
import { Icon } from './Icon.jsx';
import './vocab-anki.css';

const formatDue = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const RATING_LABELS = { AGAIN: 'Quên', HARD: 'Khó', GOOD: 'Nhớ', EASY: 'Dễ' };

function speakWord(text) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ja-JP';
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore browser speech synthesis failures cleanly.
  }
}

function AnkiSumieVignettes() {
  return (
    <>
      <svg className="jp-motif anki-sumie anki-sumie-light" viewBox="0 0 340 220" fill="none" aria-hidden="true">
        <circle cx="242" cy="78" r="24" fill="#b84a39" fillOpacity="0.65" />
        <path d="M18 202 C 90 198, 138 164, 174 114 C 179 107, 185 107, 190 114 C 228 165, 276 198, 336 204" stroke="#1e2623" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M159 132 C 168 128, 175 135, 182 129 C 190 135, 196 128, 204 132" stroke="#1e2623" strokeWidth="0.9" strokeLinecap="round" />
        <path d="M22 208 H 320" stroke="#1f4e43" strokeWidth="0.7" strokeDasharray="4 6" />
        <path d="M332 48 C 306 58, 286 72, 268 88" stroke="#1f4e43" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M294 64 C 288 54, 282 48, 274 44 M294 64 C 286 60, 278 58, 270 58 M312 55 C 308 44, 304 38, 298 34 M278 78 C 272 70, 264 66, 258 64" stroke="#1f4e43" strokeWidth="0.9" strokeLinecap="round" />
      </svg>
      <svg className="jp-motif anki-sumie anki-sumie-dark" viewBox="0 0 320 230" fill="none" aria-hidden="true">
        <path d="M232 44 A 24 24 0 1 0 256 76 A 18 18 0 1 1 232 44 Z" stroke="#eceae2" strokeWidth="1.2" />
        <path d="M276 220 C 274 176, 270 132, 262 88 C 258 68, 254 50, 248 34" stroke="#5bb896" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M266 138 C 252 130, 238 128, 224 132 M269 162 C 282 150, 294 146, 306 148 M261 98 C 246 92, 234 94, 222 100 M256 76 C 268 68, 280 68, 292 72" stroke="#5bb896" strokeWidth="1" strokeLinecap="round" />
        <path d="M40 202 Q 80 188, 120 202 T 200 202 T 280 202" stroke="#98a39d" strokeWidth="0.85" strokeLinecap="round" />
        <path d="M74 214 Q 114 202, 154 214 T 234 214" stroke="#98a39d" strokeWidth="0.7" strokeLinecap="round" />
      </svg>
    </>
  );
}

export function VocabAnkiReview({ level, onChanged }) {
  const [queue, setQueue] = useState([]);
  const [totalInitial, setTotalInitial] = useState(0);
  const [reviewed, setReviewed] = useState([]);
  const [roundStart, setRoundStart] = useState(0);
  const [inspectIndex, setInspectIndex] = useState(null);
  const [revealed, setRevealed] = useState(false);
  const [direction, setDirection] = useState(() => {
    try {
      return normalizeAnkiDirection(localStorage.getItem(ANKI_DIRECTION_KEY));
    } catch {
      return 'JP_TO_VI';
    }
  });
  const [showFrontReading, setShowFrontReading] = useState(() => {
    try {
      return localStorage.getItem(ANKI_FRONT_READING_KEY) === 'on';
    } catch {
      return false;
    }
  });
  const [roundLimit, setRoundLimit] = useState(() => {
    try {
      return normalizeRoundLimit(localStorage.getItem(ANKI_ROUND_LIMIT_KEY));
    } catch {
      return 20;
    }
  });
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showExamples, setShowExamples] = useState(false);
  const [intervals, setIntervals] = useState(null);
  const [nextDueAt, setNextDueAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const alive = useRef(false);
  const version = useRef(0);
  const detailVersion = useRef(0);
  const lock = useRef(false);
  const requestId = useRef(null);
  const liveRevealedRef = useRef(false);

  const { roundCount, roundDone, progressMax, progressValue } = computeRoundProgress({
    reviewedCount: reviewed.length,
    roundStart,
    roundLimit,
    queueLength: queue.length,
    totalInitial,
  });
  const card = !roundDone ? queue[0] || null : null;
  const inspectItem = inspectIndex !== null ? reviewed[inspectIndex] || null : null;
  const inspecting = Boolean(inspectItem);
  const activeCard = inspectItem ? inspectItem.baseCard : card;
  const ratings = describeAnkiRatings(activeCard, intervals, { isRerate: inspecting });
  const tierSummary = useMemo(() => summarizeQueueTiers(queue), [queue]);
  const accuracy = useMemo(() => computeSessionAccuracy(reviewed), [reviewed]);
  const indexedReviewed = useMemo(
    () => reviewed.map((item, idx) => ({ ...item, reviewIndex: idx })),
    [reviewed]
  );
  const roundReviewed = useMemo(() => indexedReviewed.slice(roundStart), [indexedReviewed, roundStart]);
  const summaryItems = roundReviewed.length > 0 ? roundReviewed : indexedReviewed;
  const recentReviewed = useMemo(() => [...indexedReviewed].reverse(), [indexedReviewed]);
  const kanjiLesson = activeCard?.lesson != null ? toKanjiLesson(activeCard.lesson) : '';

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      version.current++;
      detailVersion.current++;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_DIRECTION_KEY, direction);
    } catch {}
  }, [direction]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_FRONT_READING_KEY, showFrontReading ? 'on' : 'off');
    } catch {}
  }, [showFrontReading]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_ROUND_LIMIT_KEY, String(roundLimit));
    } catch {}
  }, [roundLimit]);

  async function loadSchedule(currentVersion) {
    try {
      const sched = await api(`/api/bunpro/vocab/cloze/schedule?level=${level}`);
      if (alive.current && currentVersion === version.current) {
        setNextDueAt(sched?.nextDueAt || null);
      }
    } catch {
      if (alive.current && currentVersion === version.current) setNextDueAt(null);
    }
  }

  async function load(resetSummary = false) {
    const currentVersion = ++version.current;
    setLoading(true);
    if (resetSummary) {
      setReviewed([]);
      setRoundStart(0);
      setTotalInitial(0);
      setInspectIndex(null);
      liveRevealedRef.current = false;
    }
    try {
      const [cards, intervalData] = await Promise.all([
        api(`/api/bunpro/vocab/queue?level=${level}`),
        api('/api/bunpro/progress/intervals?kind=VOCAB').catch(() => null),
      ]);
      if (!alive.current || currentVersion !== version.current) return;
      setQueue(cards);
      if (intervalData?.seconds) setIntervals(intervalData.seconds);
      if (resetSummary) setTotalInitial(cards.length);
      else setTotalInitial((prev) => Math.max(prev, cards.length));
      if (!cards.length) await loadSchedule(currentVersion);
      else setNextDueAt(null);
    } catch (e) {
      if (alive.current && currentVersion === version.current) setError(e.message);
    } finally {
      if (alive.current && currentVersion === version.current) setLoading(false);
    }
  }

  useEffect(() => {
    setError('');
    setNotice('');
    setInspectIndex(null);
    liveRevealedRef.current = false;
    setRevealed(false);
    setShowExamples(false);
    setDetail(null);
    load(true);
  }, [level]);

  useEffect(() => {
    detailVersion.current++;
    if (!inspecting) {
      setRevealed(false);
      setShowExamples(false);
      setDetail(null);
      setDetailLoading(false);
    }
    requestId.current = card ? crypto.randomUUID() : null;
  }, [card?.id, card?.revision]);

  function closeInspect() {
    detailVersion.current++;
    setInspectIndex(null);
    setRevealed(liveRevealedRef.current);
    setShowExamples(false);
    setDetail(null);
    setDetailLoading(false);
  }

  function openInspect(idx) {
    if (busy) return;
    if (idx === null || idx === inspectIndex) {
      closeInspect();
      return;
    }
    if (!reviewed[idx]?.baseCard) return;
    if (inspectIndex === null) {
      liveRevealedRef.current = revealed;
    }
    detailVersion.current++;
    setInspectIndex(idx);
    setRevealed(true);
    setShowExamples(false);
    setDetail(null);
    setDetailLoading(false);
    setNotice('');
  }

  async function toggleExamples() {
    if (!activeCard) return;
    if (showExamples) {
      setShowExamples(false);
      return;
    }
    setShowExamples(true);
    if (detail?.id === activeCard.id) return;
    const currentVersion = ++detailVersion.current;
    setDetailLoading(true);
    try {
      const data = await api(`/api/bunpro/vocab/entries/${activeCard.id}`);
      if (alive.current && currentVersion === detailVersion.current) setDetail(data);
    } catch (e) {
      if (alive.current && currentVersion === detailVersion.current) setError(e.message);
    } finally {
      if (alive.current && currentVersion === detailVersion.current) setDetailLoading(false);
    }
  }

  async function rate(rating) {
    if (lock.current || !card) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const currentCard = card;
    try {
      const result = await api(`/api/bunpro/vocab/entries/${currentCard.id}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: requestId.current || crypto.randomUUID(),
          rating,
          direction,
          revision: currentCard.revision,
        }),
      });
      if (!alive.current) return;
      setReviewed((old) => [
        ...old,
        {
          entryId: currentCard.id,
          baseCard: currentCard,
          title: currentCard.content.title,
          reading: currentCard.content.reading,
          meaningVi: currentCard.content.meaningVi,
          rating,
          progress: result,
        },
      ]);
      const remaining = queue.filter((item) => item.id !== currentCard.id);
      setQueue(remaining);
      setRevealed(false);
      setShowExamples(false);
      setDetail(null);
      await onChanged?.(result);
      if (remaining.length === 0) {
        await load(false);
      }
    } catch (e) {
      if (!alive.current) return;
      if (e.status === 409) {
        setNotice('Tiến độ thẻ đã thay đổi; đã tải lại hàng đợi.');
        await onChanged?.();
        await load(false);
      } else {
        setError(e.message);
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function reRateReviewed(idx, newRating) {
    if (lock.current || busy) return;
    const target = reviewed[idx];
    if (!target?.baseCard) return;
    if (newRating === target.rating) {
      closeInspect();
      setNotice(`Giữ nguyên đánh giá ${RATING_LABELS[newRating]} cho "${target.title}".`);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const nextStage = computeNextAnkiStage(target.baseCard.stage, newRating);
      if (nextStage !== null) {
        await api('/api/bunpro/progress/stages', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'VOCAB',
            entryIds: [target.entryId],
            stage: nextStage,
          }),
        });
      } else {
        const nextTier = computeNextLegacyTier(target.baseCard.tier, newRating);
        await api('/api/bunpro/vocab/tiers', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entryIds: [target.entryId],
            tier: nextTier,
          }),
        });
      }
      const refreshed = await api(`/api/bunpro/vocab/entries/${target.entryId}`);
      if (!alive.current) return;
      const updatedProgress = {
        entryId: target.entryId,
        tier: refreshed.tier,
        stage: refreshed.stage,
        dueAt: refreshed.dueAt,
        reviewCount: refreshed.reviewCount,
        wrongCount: refreshed.wrongCount,
        revision: refreshed.revision,
      };
      setReviewed((old) =>
        old.map((item, i) =>
          i === idx
            ? { ...item, rating: newRating, progress: updatedProgress }
            : item
        )
      );
      await onChanged?.(updatedProgress);
      if (!alive.current) return;
      closeInspect();
      setNotice(`Đã đổi "${target.title}" → ${RATING_LABELS[newRating]} (${progressLabel(updatedProgress)}).`);
    } catch (e) {
      if (!alive.current) return;
      setError(e.message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function handleRate(rating) {
    if (inspecting) reRateReviewed(inspectIndex, rating);
    else rate(rating);
  }

  function startNextRound() {
    setRoundStart(reviewed.length);
    setInspectIndex(null);
    liveRevealedRef.current = false;
    setRevealed(false);
    setShowExamples(false);
    setDetail(null);
    setNotice('');
  }

  function selectRoundLimit(opt) {
    setRoundLimit(opt);
    setRoundStart((prev) => nextRoundStartOnLimitChange(reviewed.length, prev, opt));
  }

  useEffect(() => {
    function onKeyDown(e) {
      if (!activeCard || busy || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (inspecting && e.key === 'Escape') {
        e.preventDefault();
        closeInspect();
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        speakWord(activeCard.content.reading || activeCard.content.title);
        return;
      }
      const keyMap = { '1': 'AGAIN', '2': 'HARD', '3': 'GOOD', '4': 'EASY' };
      if (keyMap[e.key]) {
        e.preventDefault();
        handleRate(keyMap[e.key]);
        return;
      }
      if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        setRevealed((prev) => !prev);
        return;
      }
      if (!revealed && e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        setRevealed(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function handleFrontClick(e) {
    if (revealed || busy) return;
    if (e.target.closest('button, a, input, select, label')) return;
    setRevealed(true);
  }

  const rail = (
    <aside className="anki-rail" aria-label="Thông tin phiên ôn Anki">
      <div className="anki-rail-section">
        <div className="anki-rail-heading">
          <span>Phiên ôn</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">進捗</span>
        </div>
        <div className="anki-kpi-grid">
          <div className="anki-kpi-cell">
            <span>Đã ôn</span>
            <strong>{reviewed.length}</strong>
          </div>
          <div className="anki-kpi-cell is-due">
            <span>Còn hạn</span>
            <strong>{queue.length}</strong>
          </div>
          <div className="anki-kpi-cell">
            <span>Chính xác</span>
            <strong>{accuracy === null ? '—' : `${accuracy}%`}</strong>
          </div>
        </div>
        <span className="anki-limit-label">Mục tiêu mỗi lượt</span>
        <div className="anki-limit-group" role="group" aria-label="Mục tiêu mỗi lượt">
          {ANKI_ROUND_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              data-testid={`anki-limit-${opt === 0 ? 'all' : opt}`}
              aria-pressed={roundLimit === opt}
              onClick={() => selectRoundLimit(opt)}
            >
              {opt === 0 ? 'Tất cả' : opt}
            </button>
          ))}
        </div>
      </div>

      <div className="anki-rail-section">
        <div className="anki-rail-heading">
          <span>Hàng đợi đến hạn</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">階級</span>
        </div>
        <div className="anki-tier-list">
          {tierSummary.map((item) => {
            const pct = queue.length > 0 ? (item.count / queue.length) * 100 : 0;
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
          <span>Vừa ôn {recentReviewed.length > 0 ? `(${recentReviewed.length})` : ''}</span>
          <span className="anki-rail-heading-ja jp-motif" aria-hidden="true">履歴</span>
        </div>
        {recentReviewed.length > 0 ? (
          <>
            <p className="anki-recent-caption">Bấm thẻ bất kỳ để xem lại hoặc sửa mức đánh giá.</p>
            <div className="anki-recent-list" role="list" aria-label="Chồng thẻ vừa ôn trong lượt này">
              {recentReviewed.map((item) => {
                const isViewing = inspectIndex === item.reviewIndex;
                return (
                  <button
                    key={`${item.entryId}-${item.reviewIndex}`}
                    type="button"
                    role="listitem"
                    data-testid={`anki-recent-card-${item.reviewIndex}`}
                    aria-pressed={isViewing}
                    disabled={busy}
                    className={`anki-recent-card is-${item.rating.toLowerCase()} ${isViewing ? 'is-viewing' : ''}`}
                    onClick={() => openInspect(item.reviewIndex)}
                  >
                    <div className="anki-recent-meta">
                      <span className="anki-recent-ordinal">#{String(item.reviewIndex + 1).padStart(2, '0')}</span>
                      <span className="anki-recent-hint">{isViewing ? 'Đang xem' : 'Sửa lại'}</span>
                    </div>
                    <div className="anki-recent-body">
                      <div className="anki-recent-word-col">
                        <div className="anki-recent-word-line">
                          <strong lang="ja">{item.title}</strong>
                          {item.reading && item.reading !== item.title && (
                            <span className="anki-recent-kana" lang="ja">{item.reading}</span>
                          )}
                        </div>
                        <small>{item.meaningVi}</small>
                      </div>
                      <span className={`anki-summary-badge rating-${item.rating.toLowerCase()}`}>
                        {RATING_LABELS[item.rating]}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <p className="anki-recent-empty">
            Các từ bạn đánh giá trong lượt này sẽ hiển thị tại đây.
          </p>
        )}

        <div className="anki-shortcuts" aria-hidden="true">
          <span><kbd>Space</kbd> Lật thẻ</span>
          <span><kbd>1–4</kbd> Đánh giá</span>
          <span><kbd>R</kbd> Phát âm</span>
          {inspecting && <span><kbd>Esc</kbd> Quay lại</span>}
        </div>
      </div>
    </aside>
  );

  const ratingsButtons = (
    <div className="anki-ratings" role="group" aria-label={inspecting ? 'Sửa đánh giá mức nhớ' : 'Đánh giá mức nhớ'}>
      {ratings.map((item) => {
        const isCurrent = inspecting && inspectItem.rating === item.rating;
        return (
          <button
            key={item.rating}
            type="button"
            data-testid={`anki-rate-${item.rating.toLowerCase()}`}
            aria-pressed={inspecting ? isCurrent : undefined}
            className={`anki-rate-btn rating-${item.rating.toLowerCase()} ${isCurrent ? 'is-current' : ''}`}
            disabled={busy}
            onClick={() => handleRate(item.rating)}
          >
            <span className="anki-rate-top">
              <span>{item.label}</span>
              <kbd>{item.key}</kbd>
            </span>
            <span className="anki-rate-hint">{item.hint}</span>
            {item.stageText && <span className="anki-rate-stage">{item.stageText}</span>}
            {isCurrent && <span className="anki-rate-current">Đang chọn</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <section className="anki-review" aria-label="Ôn từ theo thẻ Anki" data-testid="vocab-anki">
      {error && (
        <div className="catalog-error" role="alert">
          {error}
          <button type="button" className="text-button" disabled={busy} onClick={() => { setError(''); load(false); }}>
            Tải lại hàng đợi
          </button>
        </div>
      )}
      {notice && <p className="catalog-notice" role="status">{notice}</p>}

      {loading ? (
        <div className="anki-desk is-single">
          <div className="anki-stage anki-empty" role="status">
            <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
            <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
            <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
            <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
            <span className="jp-tonbo br jp-motif" aria-hidden="true" />
            <p>Đang tải hàng đợi {level}…</p>
          </div>
        </div>
      ) : (
        <div className="anki-desk">
          <progress aria-label="Tiến độ lượt ôn Anki" value={progressValue} max={progressMax} />
          <div className={`anki-stage ${activeCard ? 'has-fuda' : ''}`}>
            <AnkiSumieVignettes />

            {!activeCard ? (
              <>
                <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
                <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
                <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
                <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
                <span className="jp-tonbo br jp-motif" aria-hidden="true" />
                <div className="jp-tategaki jp-motif anki-tategaki" aria-hidden="true">暗記カード・復習</div>

                <div className="anki-empty anki-summary" style={{ position: 'relative', zIndex: 1 }}>
                  <h2>
                    {roundDone
                      ? `Hoàn thành lượt ${summaryItems.length} thẻ`
                      : summaryItems.length > 0
                        ? 'Đã xong lượt ôn Anki'
                        : 'Đã hết từ đến hạn'}
                  </h2>
                  <p data-testid="anki-empty-status" role="status">
                    {roundDone
                      ? `Còn ${queue.length} từ ${level} đang chờ ôn. Nghỉ ngắn, bấm thẻ bên dưới để sửa đánh giá, hoặc tiếp tục lượt mới ngay.`
                      : nextDueAt
                        ? `Từ ${level} tiếp theo đến hạn lúc ${formatDue.format(new Date(nextDueAt))}.`
                        : `Chưa có từ ${level} nào đang đến hạn ôn.`}
                  </p>
                  {summaryItems.length > 0 && (
                    <ul className="anki-summary-list" data-testid="anki-summary">
                      {summaryItems.map((item) => (
                        <li key={`${item.entryId}-${item.reviewIndex}`}>
                          <button
                            type="button"
                            className="anki-summary-row-btn"
                            disabled={busy}
                            onClick={() => openInspect(item.reviewIndex)}
                          >
                            <span className="anki-summary-term" lang="ja">
                              {item.title}
                              {item.reading && item.reading !== item.title ? `（${item.reading}）` : ''}
                            </span>
                            <span className="anki-summary-meaning">{item.meaningVi}</span>
                            <span className={`anki-summary-badge rating-${item.rating.toLowerCase()}`}>
                              {RATING_LABELS[item.rating]}
                            </span>
                            <small className="anki-summary-due">
                              {item.progress.dueAt
                                ? formatDue.format(new Date(item.progress.dueAt))
                                : progressLabel(item.progress)}
                            </small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="anki-empty-actions">
                    {roundDone && (
                      <button type="button" className="button-primary" disabled={busy} onClick={startNextRound}>
                        Ôn tiếp lượt mới
                      </button>
                    )}
                    <button type="button" className="button-secondary" disabled={busy} onClick={() => load(true)}>
                      Kiểm tra từ đến hạn
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="anki-card-stage">
                <div className="anki-toolbar">
                  <div className="anki-toolbar-meta">
                    {inspecting ? (
                      <>
                        <span className="anki-toolbar-mode">Đang xem lại thẻ vừa ôn</span>
                        <span className="anki-toolbar-sep">·</span>
                        <span>{level}</span>
                        <span className="anki-toolbar-sep">·</span>
                        <span>Từ mức gốc: {progressLabel(activeCard)}</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {roundLimit > 0
                            ? `${String(Math.min(roundCount + 1, progressMax)).padStart(2, '0')} / ${String(progressMax).padStart(2, '0')}`
                            : `Còn ${queue.length}`}
                        </span>
                        <span className="anki-toolbar-sep">·</span>
                        <span>{level}</span>
                        <span className="anki-toolbar-sep">·</span>
                        <span>{progressLabel(activeCard)}</span>
                      </>
                    )}
                  </div>
                  <div className="anki-toolbar-controls">
                    {direction === 'JP_TO_VI' && (
                      <label className="anki-kana-toggle">
                        <input
                          className="jp-check"
                          type="checkbox"
                          checked={showFrontReading}
                          onChange={(e) => setShowFrontReading(e.target.checked)}
                        />
                        Hiện kana
                      </label>
                    )}
                    <select
                      aria-label="Chiều ôn Anki"
                      value={direction}
                      disabled={busy}
                      onChange={(e) => {
                        setDirection(normalizeAnkiDirection(e.target.value));
                        if (!inspecting) setRevealed(false);
                      }}
                    >
                      <option value="JP_TO_VI">Nhật → Việt</option>
                      <option value="VI_TO_JP">Việt → Nhật</option>
                    </select>
                  </div>
                </div>

                <div className="anki-stage-center">
                  <article
                    key={inspecting ? `inspect-${inspectIndex}-${activeCard.id}` : activeCard.id}
                    className={`anki-fuda ${revealed ? 'is-open' : ''} ${inspecting ? 'is-inspecting is-recall-in' : 'is-deal-in'}`}
                    data-testid="anki-fuda"
                  >
                    <div className="anki-fuda-frame" aria-hidden="true" />
                    <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
                    <span className="jp-tonbo br jp-motif" aria-hidden="true" />
                    <div className="jp-tategaki jp-motif anki-fuda-tategaki" aria-hidden="true">
                      {`暗記札・${level}`}
                    </div>

                    <div className="anki-fuda-head">
                      <span className="anki-fuda-badge">
                        <b>
                          {inspecting
                            ? `#${String(inspectIndex + 1).padStart(2, '0')}`
                            : roundLimit > 0
                              ? `${String(Math.min(roundCount + 1, progressMax)).padStart(2, '0')} / ${String(progressMax).padStart(2, '0')}`
                              : `Còn ${queue.length}`}
                        </b>
                        <span className="anki-fuda-stage">{progressLabel(activeCard)}</span>
                        {inspecting && (
                          <span className={`anki-inspect-tag rating-${inspectItem.rating.toLowerCase()}`}>
                            Đã chấm: {RATING_LABELS[inspectItem.rating]} → {progressLabel(inspectItem.progress)}
                          </span>
                        )}
                      </span>
                      {activeCard.lesson != null && (
                        <span>
                          Lesson {String(activeCard.lesson).padStart(2, '0')}
                          {kanjiLesson && <span className="jp-motif" lang="ja"> · 第{kanjiLesson}課</span>}
                        </span>
                      )}
                    </div>

                    <div className={`anki-front ${revealed ? 'is-compact' : 'is-clickable'}`} onClick={handleFrontClick}>
                      {direction === 'JP_TO_VI' ? (
                        <>
                          <h2 className="anki-term-jp" lang="ja" data-testid="anki-front-prompt">
                            {activeCard.content.title}
                          </h2>
                          {showFrontReading && activeCard.content.reading && activeCard.content.reading !== activeCard.content.title && (
                            <p className="anki-front-reading" lang="ja">{activeCard.content.reading}</p>
                          )}
                          {!revealed && (
                            <button
                              type="button"
                              className="anki-audio-btn anki-audio-pill"
                              aria-label="Nghe phát âm"
                              title="Nghe phát âm (R)"
                              onClick={() => speakWord(activeCard.content.reading || activeCard.content.title)}
                            >
                              <Icon name="audio" size={14} />
                              <span>Phát âm</span>
                              <kbd>R</kbd>
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <h2 className="anki-term-vi" data-testid="anki-front-prompt">
                            {activeCard.content.meaningVi}
                          </h2>
                          {activeCard.content.meaningEn && (
                            <p className="anki-front-en" lang="en">{activeCard.content.meaningEn}</p>
                          )}
                        </>
                      )}
                    </div>

                    <div
                      id={`anki-back-${activeCard.id}`}
                      className={`anki-answer-collapse ${revealed ? 'is-open' : ''}`}
                      aria-hidden={!revealed}
                      inert={!revealed ? true : undefined}
                    >
                      <div className="anki-answer-clip">
                        <div className="anki-back" data-testid="anki-back">
                          <div className="anki-answer-head">
                            <p className="anki-answer-jp" lang="ja">{activeCard.content.title}</p>
                            {activeCard.content.reading && activeCard.content.reading !== activeCard.content.title && (
                              <p className="anki-answer-reading" lang="ja">{activeCard.content.reading}</p>
                            )}
                            <button
                              type="button"
                              className="anki-audio-btn"
                              aria-label="Nghe phát âm đáp án"
                              title="Nghe phát âm (R)"
                              onClick={() => speakWord(activeCard.content.reading || activeCard.content.title)}
                            >
                              <Icon name="audio" size={15} />
                            </button>
                          </div>
                          {!!activeCard.partsOfSpeech?.length && <VocabTags tags={activeCard.partsOfSpeech} />}
                          <div className="anki-hanko-rule" aria-hidden="true" />
                          <p className="anki-meaning-vi">{activeCard.content.meaningVi}</p>
                          {activeCard.content.meaningEn && <p className="anki-meaning-en" lang="en">{activeCard.content.meaningEn}</p>}

                          {activeCard.exampleCount > 0 && (
                            <div className="anki-extra-actions">
                              <button type="button" className="text-button" disabled={busy} onClick={toggleExamples}>
                                {showExamples ? 'Ẩn ví dụ' : `Xem ví dụ (${activeCard.exampleCount})`}
                              </button>
                            </div>
                          )}

                          {showExamples && (
                            <div className="anki-examples-wrap">
                              {detailLoading ? (
                                <p className="catalog-coverage" role="status">Đang tải ví dụ…</p>
                              ) : detail?.content?.vocab ? (
                                <VocabExamples data={detail.content.vocab} />
                              ) : (
                                <p className="catalog-coverage">Chưa tải được ví dụ.</p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>

                  <div className={`anki-action-dock ${revealed ? 'is-open' : ''}`}>
                    <div className="anki-reveal-bar">
                      <div className="anki-reveal-row">
                        {inspecting && (
                          <button
                            type="button"
                            className="button-secondary anki-return-btn"
                            data-testid="anki-return-live"
                            disabled={busy}
                            onClick={closeInspect}
                          >
                            ← Quay lại phiên ôn <kbd>Esc</kbd>
                          </button>
                        )}
                        <button
                          type="button"
                          className={`${revealed ? 'button-secondary' : 'button-primary'} anki-reveal-btn`}
                          data-testid={revealed ? 'anki-hide' : 'anki-reveal'}
                          aria-expanded={revealed}
                          aria-controls={`anki-back-${activeCard.id}`}
                          disabled={busy}
                          onClick={() => setRevealed((prev) => !prev)}
                        >
                          {revealed ? 'Ẩn đáp án' : 'Hiện đáp án'}
                        </button>
                      </div>
                      <span className="anki-shortcut-note">
                        {inspecting
                          ? 'Chọn mức 1–4 bên dưới để sửa lại kết quả SRS · Esc để quay lại'
                          : revealed
                            ? 'Nhấn Space để thu gọn · Phím 1–4 để đánh giá nhanh'
                            : 'Nhấn Space/Enter để lật thẻ · Phím 1–4 để đánh giá ngay'}
                      </span>
                    </div>

                    {ratingsButtons}
                  </div>
                </div>
              </div>
            )}
          </div>

          {rail}
        </div>
      )}
    </section>
  );
}
