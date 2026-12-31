import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { filterVocab } from '../bunproVocab.js';
import {
  DRAW_BATCH_SIZE,
  formatCardOrdinal,
  isVerifiedForLearn,
  selectAdditionalNewWords,
  selectNewWordBatch,
  summarizeDrawResults,
} from '../vocabDraw.js';
import { RubySentence, VocabTags, toKanjiLesson } from './BunproVocabDetail.jsx';
import { Icon } from './Icon.jsx';
import './vocab-draw.css';

const AUTO_NEXT_KEY = 'marugoto_draw_auto_next';

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );
}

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

function HankoSumiSeal({ size = 76 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <circle cx="32" cy="32" r="27" stroke="currentColor" strokeWidth="2.4" fill="var(--hanko-tint)" />
      <circle cx="32" cy="32" r="22.5" stroke="currentColor" strokeWidth="0.9" strokeDasharray="2.2 2" />
      <text
        x="32"
        y="41"
        textAnchor="middle"
        fill="currentColor"
        fontFamily="Shippori Mincho, Yu Mincho, Hiragino Mincho ProN, Noto Serif JP, Georgia, serif"
        fontSize="27"
        fontWeight="700"
      >
        済
      </text>
    </svg>
  );
}

export function VocabNewWordDraw({
  level,
  entries,
  filters,
  onConfirmed,
  onGoReview,
  onGoCatalog,
}) {
  const [batch, setBatch] = useState(() =>
    selectNewWordBatch(entries, filters, DRAW_BATCH_SIZE),
  );
  const [batchSeq, setBatchSeq] = useState(0);
  const [index, setIndex] = useState(0);
  const [inspectIndex, setInspectIndex] = useState(null);
  const [inspectJustStamped, setInspectJustStamped] = useState(false);
  const [phase, setPhase] = useState('deck'); // 'deck' | 'revealed' | 'stamping' | 'exiting-confirm' | 'exiting-skip' | 'summary'
  const [statuses, setStatuses] = useState({});
  const [detailsMap, setDetailsMap] = useState({});
  const [exampleIndex, setExampleIndex] = useState(0);
  const [furigana, setFurigana] = useState(true);
  const [dealKey, setDealKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [autoNext, setAutoNext] = useState(() => {
    try {
      return localStorage.getItem(AUTO_NEXT_KEY) === 'on';
    } catch {
      return false;
    }
  });
  const [tilt, setTilt] = useState({ x: 0, y: 0, gx: 50, gy: 35 });

  const alive = useRef(true);
  const batchVersion = useRef(1);
  const fetchedIdsRef = useRef(new Set());
  const actionLock = useRef(false);
  const timersRef = useRef([]);

  const cards = batch.cards;
  const inspecting = inspectIndex !== null && phase !== 'summary';
  const displayIndex = inspecting ? inspectIndex : index;
  const card = phase !== 'summary' ? cards[displayIndex] || null : null;
  const inspectedStatus = inspecting && card ? statuses[card.id] : null;
  const summary = useMemo(() => summarizeDrawResults(cards, statuses), [cards, statuses]);
  const remainingInCatalog = useMemo(
    () => entries.filter((e) => !e.tier).length,
    [entries],
  );
  const liveScopedUnlearned = useMemo(
    () =>
      batch.scopedByFilter
        ? filterVocab(entries, { ...filters, tier: 'NEW', state: 'all' }).length
        : remainingInCatalog,
    [batch.scopedByFilter, entries, filters, remainingInCatalog],
  );
  const additionalBatch = useMemo(
    () =>
      selectAdditionalNewWords(
        entries,
        filters,
        cards.map((c) => c.id),
        DRAW_BATCH_SIZE,
      ),
    [entries, filters, cards],
  );
  const remainingUndrawn = Math.max(0, cards.length - index - 1);
  const processedCards = useMemo(
    () =>
      cards
        .map((c, cardIdx) => ({ card: c, cardIdx }))
        .filter(({ card: c }) => Boolean(statuses[c.id])),
    [cards, statuses],
  );
  const activeDetail = card ? detailsMap[card.id] : null;
  const examples = activeDetail?.content?.vocab?.examples || [];
  const safeExampleIndex = examples.length
    ? Math.min(exampleIndex, examples.length - 1)
    : 0;
  const currentExample = examples[safeExampleIndex] || null;
  const isRevealed =
    inspecting ||
    phase === 'revealed' ||
    phase === 'stamping' ||
    phase === 'exiting-confirm' ||
    phase === 'exiting-skip';

  function scheduleTimer(fn, ms) {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      if (alive.current) fn();
    }, ms);
    timersRef.current.push(id);
  }

  function clearTimers() {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      batchVersion.current++;
      clearTimers();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(AUTO_NEXT_KEY, autoNext ? 'on' : 'off');
    } catch {}
  }, [autoNext]);

  // Auto-deal Card #1 smoothly on entry / new batch
  useEffect(() => {
    if (!cards.length) return;
    const delay = prefersReducedMotion() ? 0 : 120;
    scheduleTimer(() => {
      setPhase((cur) => (cur === 'deck' ? 'revealed' : cur));
    }, delay);
  }, [batchSeq]);

  useEffect(() => {
    setExampleIndex(0);
  }, [card?.id, batchSeq]);

  // Prefetch full details (example sentences + furigana tokens) for any unfetched cards in hand
  useEffect(() => {
    const ver = batchVersion.current;
    if (!cards.length) return;
    cards.forEach((c) => {
      if (fetchedIdsRef.current.has(c.id)) return;
      fetchedIdsRef.current.add(c.id);
      api(`/api/bunpro/vocab/entries/${c.id}`)
        .then((data) => {
          if (alive.current && ver === batchVersion.current) {
            setDetailsMap((prev) => ({ ...prev, [c.id]: data }));
          }
        })
        .catch(() => {
          fetchedIdsRef.current.delete(c.id);
        });
    });
  }, [cards]);

  function startNewBatch() {
    clearTimers();
    actionLock.current = false;
    batchVersion.current++;
    fetchedIdsRef.current = new Set();
    setDetailsMap({});
    setBatchSeq((s) => s + 1);
    setBusy(false);
    setError('');
    setStatuses({});
    setIndex(0);
    setInspectIndex(null);
    setInspectJustStamped(false);
    setPhase('deck');
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    setDealKey((k) => k + 1);
    setBatch(selectNewWordBatch(entries, filters, DRAW_BATCH_SIZE));
  }

  function appendMoreCards() {
    if (busy || !additionalBatch.cards.length) return;
    setError('');
    setBatch((prev) => ({
      ...prev,
      cards: [...prev.cards, ...additionalBatch.cards],
    }));
  }

  function openInspect(cardIdx) {
    if (
      busy ||
      phase === 'summary' ||
      phase === 'stamping' ||
      phase === 'exiting-confirm' ||
      phase === 'exiting-skip'
    ) {
      return;
    }
    setError('');
    setInspectJustStamped(false);
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    if (cardIdx === null || cardIdx === inspectIndex || cardIdx === index) {
      if (inspectIndex !== null) {
        setInspectIndex(null);
        setDealKey((k) => k + 1);
      }
      return;
    }
    if (!cards[cardIdx] || !statuses[cards[cardIdx].id]) return;
    setInspectIndex(cardIdx);
    setDealKey((k) => k + 1);
  }

  async function confirmInspected() {
    if (actionLock.current || !inspecting || !card || statuses[card.id] === 'confirmed') return;
    actionLock.current = true;
    setBusy(true);
    setError('');
    const target = card;
    try {
      const immediateDue = await writeConfirmToBackend(target);
      if (!alive.current) return;
      setStatuses((prev) => ({ ...prev, [target.id]: 'confirmed' }));
      setInspectJustStamped(true);
      onConfirmed?.(target.id, immediateDue);
    } catch (e) {
      if (!alive.current) return;
      setError(e.message || 'Không thể xác nhận từ này. Vui lòng thử lại.');
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function revealCurrent() {
    if (phase !== 'deck' || !card || busy) return;
    setError('');
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    setPhase('revealed');
  }

  function advanceAfterCard(nextIdx) {
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    if (nextIdx >= cards.length) {
      setPhase('summary');
      return;
    }
    setIndex(nextIdx);
    setDealKey((k) => k + 1);
    setPhase('deck');
    if (autoNext) {
      const delay = prefersReducedMotion() ? 0 : 320;
      scheduleTimer(() => {
        setPhase((cur) => (cur === 'deck' ? 'revealed' : cur));
      }, delay);
    }
  }

  async function writeConfirmToBackend(target) {
    if (isVerifiedForLearn(target)) {
      await api(`/api/bunpro/vocab/entries/${target.id}/learn`, {
        method: 'POST',
      });
      return true;
    }
    await api('/api/bunpro/progress/stages', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'VOCAB',
        entryIds: [target.id],
        stage: 1,
      }),
    });
    return false;
  }

  async function confirmCurrent() {
    if (actionLock.current || phase !== 'revealed' || !card) return;
    actionLock.current = true;
    setBusy(true);
    setError('');
    const target = card;
    const currentIdx = index;
    try {
      const immediateDue = await writeConfirmToBackend(target);
      if (!alive.current) return;
      setStatuses((prev) => ({ ...prev, [target.id]: 'confirmed' }));
      onConfirmed?.(target.id, immediateDue);
      setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
      const reduced = prefersReducedMotion();
      if (reduced) {
        setBusy(false);
        actionLock.current = false;
        advanceAfterCard(currentIdx + 1);
        return;
      }
      setPhase('stamping');
      scheduleTimer(() => {
        setPhase('exiting-confirm');
        scheduleTimer(() => {
          setBusy(false);
          actionLock.current = false;
          advanceAfterCard(currentIdx + 1);
        }, 250);
      }, 480);
    } catch (e) {
      if (!alive.current) return;
      setError(e.message || 'Không thể xác nhận từ này. Vui lòng thử lại.');
      setBusy(false);
      actionLock.current = false;
    }
  }

  function skipCurrent() {
    if (actionLock.current || phase !== 'revealed' || !card) return;
    actionLock.current = true;
    setError('');
    const target = card;
    const currentIdx = index;
    setStatuses((prev) => ({ ...prev, [target.id]: 'skipped' }));
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    if (prefersReducedMotion()) {
      actionLock.current = false;
      advanceAfterCard(currentIdx + 1);
      return;
    }
    setPhase('exiting-skip');
    scheduleTimer(() => {
      actionLock.current = false;
      advanceAfterCard(currentIdx + 1);
    }, 230);
  }

  async function confirmFromSummary(target) {
    if (actionLock.current || statuses[target.id] === 'confirmed') return;
    actionLock.current = true;
    setBusy(true);
    setError('');
    try {
      const immediateDue = await writeConfirmToBackend(target);
      if (!alive.current) return;
      setStatuses((prev) => ({ ...prev, [target.id]: 'confirmed' }));
      onConfirmed?.(target.id, immediateDue);
    } catch (e) {
      if (!alive.current) return;
      setError(e.message || 'Không thể xác nhận từ này. Vui lòng thử lại.');
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e) {
      if (busy || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (phase === 'summary') return;
      if ((e.key === 'r' || e.key === 'R') && card && isRevealed) {
        e.preventDefault();
        speakWord(card.content.reading || card.content.title);
        return;
      }
      if (inspecting) {
        if (e.key === 'Escape') {
          e.preventDefault();
          openInspect(null);
        } else if (e.key === '[' && examples.length > 1) {
          e.preventDefault();
          setExampleIndex((i) => Math.max(0, i - 1));
        } else if (e.key === ']' && examples.length > 1) {
          e.preventDefault();
          setExampleIndex((i) => Math.min(examples.length - 1, i + 1));
        } else if (
          e.key === 'Enter' &&
          inspectedStatus !== 'confirmed' &&
          tag !== 'BUTTON' &&
          tag !== 'A'
        ) {
          e.preventDefault();
          confirmInspected();
        }
        return;
      }
      if (phase === 'deck' && (e.code === 'Space' || e.key === 'Enter')) {
        if (e.code === 'Space' || (tag !== 'BUTTON' && tag !== 'A')) {
          e.preventDefault();
          revealCurrent();
        }
        return;
      }
      if (phase === 'revealed') {
        if (e.key === '[' && examples.length > 1) {
          e.preventDefault();
          setExampleIndex((i) => Math.max(0, i - 1));
        } else if (e.key === ']' && examples.length > 1) {
          e.preventDefault();
          setExampleIndex((i) => Math.min(examples.length - 1, i + 1));
        } else if (e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
          e.preventDefault();
          confirmCurrent();
        } else if (e.key === 's' || e.key === 'S' || e.key === 'ArrowRight') {
          e.preventDefault();
          skipCurrent();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function handlePointerMove(e) {
    if ((!inspecting && phase !== 'revealed') || prefersReducedMotion()) return;
    if (e.pointerType !== 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    setTilt({
      x: (px - 0.5) * 7,
      y: (0.5 - py) * 7,
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
    });
  }

  function handlePointerLeave() {
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
  }

  const sweepClass = inspecting
    ? 'is-recall-in'
    : phase === 'exiting-confirm'
      ? 'is-exit-confirm'
      : phase === 'exiting-skip'
        ? 'is-exit-skip'
        : 'is-deal-in';

  const daijiCurrent = formatCardOrdinal(displayIndex);
  const daijiActive = formatCardOrdinal(index);
  const kanjiLesson = card ? toKanjiLesson(card.lesson) : '';

  return (
    <section
      className="draw-desk"
      aria-label="Rút thẻ từ mới"
      data-testid="vocab-draw"
    >
      <div className="jp-wagara-strip jp-motif draw-desk-wagara" aria-hidden="true" />
      <div className="draw-desk-kanji jp-motif" aria-hidden="true">新語</div>

      {!cards.length ? (
        <div className="draw-empty">
          <h2>Tất cả từ {level} đã được kích hoạt</h2>
          <p>Không còn từ nào đang đánh dấu “Chưa học” trong cấp độ {level}.</p>
          <div className="inline-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="button-primary" onClick={onGoReview}>
              Ôn từ ngay
            </button>
            <button type="button" className="button-secondary" onClick={onGoCatalog}>
              Quay lại Kho từ
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="draw-top-bar">
            <div className="draw-slots" role="list" aria-label="Tiến độ 5 thẻ rút">
              {cards.map((c, i) => {
                const st = statuses[c.id];
                const isCurrent = phase !== 'summary' && i === index;
                const isViewing = inspecting && i === inspectIndex;
                const canClick = phase !== 'summary' && (Boolean(st) || (inspecting && isCurrent));
                const slotClass = `draw-slot ${st === 'confirmed' ? 'is-confirmed' : st === 'skipped' ? 'is-skipped' : isCurrent ? 'is-active' : ''} ${isViewing ? 'is-viewing' : ''} ${canClick ? 'is-clickable' : ''}`;
                const titleText = `${c.content.title} — ${st === 'confirmed' ? 'Đã xác nhận (bấm để xem lại)' : st === 'skipped' ? 'Để sau (bấm để xem lại)' : isCurrent ? 'Thẻ đang rút' : 'Chưa rút'}`;
                if (canClick) {
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="listitem"
                      className={slotClass}
                      aria-pressed={isViewing}
                      title={titleText}
                      disabled={busy}
                      onClick={() => openInspect(isCurrent ? null : i)}
                    >
                      <span>{formatCardOrdinal(i)}</span>
                      {st === 'confirmed' && <span className="draw-slot-mark">済</span>}
                      {st === 'skipped' && <span className="draw-slot-mark">未</span>}
                    </button>
                  );
                }
                return (
                  <span
                    key={c.id}
                    role="listitem"
                    className={slotClass}
                    title={titleText}
                  >
                    <span>{formatCardOrdinal(i)}</span>
                    {st === 'confirmed' && <span className="draw-slot-mark">済</span>}
                    {st === 'skipped' && <span className="draw-slot-mark">未</span>}
                  </span>
                );
              })}
            </div>

            <div className="draw-top-meta">
              <span className="draw-unlearned-pill" data-testid="draw-unlearned-count">
                Chưa học ({level}): <strong>{remainingInCatalog.toLocaleString('vi-VN')}</strong>
                {batch.scopedByFilter && (
                  <span className="draw-unlearned-scoped"> · {liveScopedUnlearned} theo bộ lọc</span>
                )}
              </span>
              <label className="draw-auto-toggle">
                <input
                  className="jp-check"
                  type="checkbox"
                  checked={autoNext}
                  onChange={(e) => setAutoNext(e.target.checked)}
                />
                Tự rút thẻ tiếp
              </label>
            </div>
          </div>

          {batch.fallbackUsed && (
            <p className="draw-fallback-note" role="status">
              Bộ lọc hiện tại không còn từ “Chưa học”, nên bàn thẻ lấy 5 từ chưa học đầu tiên của {level}.
            </p>
          )}

          {error && (
            <div className="catalog-error draw-error" role="alert">
              {error}
            </div>
          )}

          {phase === 'summary' ? (
            <div className="draw-summary" data-testid="draw-summary">
              <div className="draw-summary-head">
                <h2>Đã duyệt xong {summary.total} thẻ từ mới</h2>
                <p>
                  Đã xác nhận học <strong>{summary.confirmed}</strong> từ (chuyển sang Beginner 1)
                  {summary.skipped > 0 && (
                    <> · Giữ nguyên “Chưa học” <strong>{summary.skipped}</strong> từ</>
                  )}
                </p>
              </div>

              <div className="draw-summary-grid">
                {cards.map((c, i) => {
                  const isConfirmed = statuses[c.id] === 'confirmed';
                  return (
                    <article
                      key={c.id}
                      className={`draw-summary-card ${isConfirmed ? 'is-confirmed' : 'is-skipped'}`}
                    >
                      <div className="draw-summary-top">
                        <span>{formatCardOrdinal(i)}</span>
                        <span className={`draw-summary-badge ${isConfirmed ? 'is-confirmed' : 'is-skipped'}`}>
                          {isConfirmed ? '済 Beginner 1' : '未 Chưa học'}
                        </span>
                      </div>
                      <h3 className="draw-summary-word" lang="ja">{c.content.title}</h3>
                      <p className="draw-summary-reading" lang="ja">{c.content.reading}</p>
                      <p className="draw-summary-meaning">
                        {c.content.meaningVi || c.content.meaningEn || 'Chưa có nghĩa Việt'}
                      </p>
                      {!isConfirmed && (
                        <button
                          type="button"
                          className="button-secondary"
                          disabled={busy}
                          onClick={() => confirmFromSummary(c)}
                        >
                          Xác nhận học
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="draw-summary-actions">
                {remainingInCatalog > 0 && (
                  <button
                    type="button"
                    className="button-primary"
                    disabled={busy}
                    onClick={startNewBatch}
                    data-testid="draw-next-batch"
                  >
                    <Icon name="cards" size={14} />
                    Rút thêm {Math.min(DRAW_BATCH_SIZE, remainingInCatalog)} từ mới
                  </button>
                )}
                {summary.confirmed > 0 && (
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={onGoReview}
                  >
                    Ôn ngay các từ vừa học
                  </button>
                )}
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={onGoCatalog}
                >
                  Quay lại Kho từ
                </button>
              </div>
            </div>
          ) : (
            <div className="draw-grid">
              {/* Left Zone: Yamafuda Lacquer Deck */}
              <div className="draw-deck-zone" aria-label="Chồng thẻ chờ rút">
                <div className="draw-zone-head">
                  <span>Chồng thẻ</span>
                  <span>山札</span>
                </div>
                {remainingUndrawn > 0 ? (
                  <button
                    type="button"
                    className={`yamafuda-stack ${phase === 'deck' && !inspecting ? 'is-clickable' : ''}`}
                    aria-label={
                      phase === 'deck' && !inspecting
                        ? `Rút lá thẻ tiếp theo (${remainingUndrawn} lá còn lại)`
                        : `Còn ${remainingUndrawn} lá trong chồng thẻ`
                    }
                    disabled={phase !== 'deck' || inspecting || busy}
                    onClick={revealCurrent}
                  >
                    {remainingUndrawn >= 3 && <span className="yamafuda-layer layer-3" aria-hidden="true" />}
                    {remainingUndrawn >= 2 && <span className="yamafuda-layer layer-2" aria-hidden="true" />}
                    <span className="yamafuda-layer layer-top" aria-hidden="true">
                      <span className="yamafuda-kamon">新</span>
                    </span>
                  </button>
                ) : additionalBatch.cards.length > 0 ? (
                  <button
                    type="button"
                    className="yamafuda-add-btn"
                    data-testid="draw-add-more"
                    disabled={busy}
                    onClick={appendMoreCards}
                    aria-label={`Thêm ${additionalBatch.cards.length} thẻ mới tiếp theo vào chồng thẻ`}
                  >
                    <span className="yamafuda-add-icon" aria-hidden="true">
                      <Icon name="plus" size={22} />
                    </span>
                    <span className="yamafuda-add-label">
                      Thêm {additionalBatch.cards.length} thẻ tiếp
                    </span>
                    <span className="yamafuda-add-sub jp-motif" aria-hidden="true">追加・山札</span>
                  </button>
                ) : (
                  <div className="yamafuda-empty">
                    Đã hết từ chưa học
                  </div>
                )}
                <p className="draw-deck-caption">
                  {remainingUndrawn > 0 ? (
                    <>
                      Còn <strong>{remainingUndrawn}</strong> lá chờ
                      {phase === 'deck' && !inspecting && <><br />Chạm thẻ để mở lá <strong>{daijiActive}</strong></>}
                    </>
                  ) : additionalBatch.cards.length > 0 ? (
                    <>
                      Bấm <strong>+</strong> để nối thêm
                      <br />
                      Còn <strong>{remainingInCatalog.toLocaleString('vi-VN')}</strong> từ chưa học
                    </>
                  ) : (
                    <>Còn <strong>0</strong> từ chưa học</>
                  )}
                </p>
              </div>

              {/* Center Zone: 3D Karuta Card Stage */}
              <div className="draw-stage-zone">
                <div
                  key={`${dealKey}-${card?.id}`}
                  className={`karuta-sweep ${sweepClass}`}
                >
                  <div
                    className="karuta-perspective"
                    onPointerMove={handlePointerMove}
                    onPointerLeave={handlePointerLeave}
                  >
                    <div
                      className="karuta-tilt"
                      style={{
                        '--tilt-x': `${tilt.x}deg`,
                        '--tilt-y': `${tilt.y}deg`,
                        '--glare-x': `${tilt.gx}%`,
                        '--glare-y': `${tilt.gy}%`,
                      }}
                    >
                      <div className={`karuta-card ${isRevealed ? 'is-revealed' : ''}`}>
                        {/* BACK FACE (Lacquer Ura) */}
                        <div
                          className="karuta-face karuta-face-back"
                          role="button"
                          tabIndex={phase === 'deck' ? 0 : -1}
                          data-testid="draw-card-back"
                          aria-label={`Lật thẻ thứ ${index + 1}: rút từ mới`}
                          onClick={revealCurrent}
                          onKeyDown={(e) => {
                            if (phase === 'deck' && (e.key === 'Enter' || e.code === 'Space')) {
                              e.preventDefault();
                              revealCurrent();
                            }
                          }}
                        >
                          <div className="karuta-back-wagara" aria-hidden="true" />
                          <div className="karuta-back-frame" aria-hidden="true" />
                          <span className="karuta-back-ordinal">
                            {daijiCurrent} / {formatCardOrdinal(cards.length - 1)}
                          </span>
                          <div className="karuta-back-seal" aria-hidden="true">新</div>
                          <p className="karuta-back-title">新出語彙</p>
                          <span className="karuta-back-cta">
                            Chạm thẻ để rút & lật
                          </span>
                        </div>

                        {/* FRONT FACE (Washi Omote) */}
                        <div
                          className="karuta-face karuta-face-front"
                          data-testid="draw-card-front"
                        >
                          <div className="karuta-inner-frame" aria-hidden="true" />
                          <div className="karuta-sheen" aria-hidden="true" />
                          <div className="jp-shiori is-hanko jp-motif" aria-hidden="true" />
                          <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
                          <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
                          <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
                          <span className="jp-tonbo br jp-motif" aria-hidden="true" />
                          <div className="jp-tategaki jp-motif karuta-tategaki" aria-hidden="true">
                            {`新語札・${level}`}
                          </div>

                          {(phase === 'stamping' ||
                            phase === 'exiting-confirm' ||
                            (inspecting && inspectedStatus === 'confirmed')) && (
                            <div
                              className={`karuta-hanko-seal ${inspecting && !inspectJustStamped ? 'is-settled' : ''}`}
                              aria-hidden="true"
                            >
                              <HankoSumiSeal size={78} />
                            </div>
                          )}

                          <div className="karuta-head">
                            <span className="karuta-daiji-pill">
                              <b>{daijiCurrent}</b>
                              <span>{String(displayIndex + 1).padStart(2, '0')} / {String(cards.length).padStart(2, '0')}</span>
                              {inspecting && (
                                <span className={`karuta-inspect-tag ${inspectedStatus === 'confirmed' ? 'is-confirmed' : 'is-skipped'}`}>
                                  {inspectedStatus === 'confirmed' ? 'Xem lại · Đã học' : 'Xem lại · Chưa học'}
                                </span>
                              )}
                            </span>
                            <span>
                              Lesson {String(card.lesson).padStart(2, '0')}
                              {kanjiLesson && <span className="jp-motif" lang="ja"> · 第{kanjiLesson}課</span>}
                            </span>
                          </div>

                          <div className="karuta-word-block">
                            <h2 className="karuta-term" lang="ja" data-testid="draw-card-title">
                              {card.content.title}
                            </h2>
                            {card.content.reading && card.content.reading !== card.content.title && (
                              <p className="karuta-reading" lang="ja">{card.content.reading}</p>
                            )}
                            <button
                              type="button"
                              className="karuta-audio-btn"
                              aria-label="Nghe phát âm"
                              title="Nghe phát âm (R)"
                              onClick={() => speakWord(card.content.reading || card.content.title)}
                            >
                              <Icon name="audio" size={14} />
                              <span>Phát âm</span>
                            </button>
                          </div>

                          <div className="karuta-hanko-rule" aria-hidden="true" />

                          <div className="karuta-meaning">
                            <p className="karuta-meaning-vi">
                              {card.content.meaningVi || card.content.meaningEn || 'Chưa có bản dịch'}
                            </p>
                            {card.content.meaningVi && card.content.meaningEn && (
                              <p className="karuta-meaning-en" lang="en">{card.content.meaningEn}</p>
                            )}
                            {!!card.partsOfSpeech?.length && <VocabTags tags={card.partsOfSpeech} />}
                          </div>

                          {!isVerifiedForLearn(card) && (
                            <p className="karuta-draft-note">
                              Từ này chưa có nghĩa Việt đã kiểm tra; khi xác nhận sẽ chuyển sang Beginner 1 (chưa vào hàng đợi ôn câu đến khi duyệt nghĩa).
                            </p>
                          )}

                          <div className="karuta-example-box">
                            <div className="karuta-example-head">
                              <span>Ví dụ ngữ cảnh</span>
                              {currentExample && (
                                <div className="karuta-example-controls">
                                  {examples.length > 1 && (
                                    <div
                                      className="karuta-example-nav"
                                      role="group"
                                      aria-label="Chuyển câu ví dụ"
                                    >
                                      <button
                                        type="button"
                                        data-testid="draw-example-prev"
                                        aria-label="Ví dụ trước"
                                        disabled={safeExampleIndex === 0}
                                        onClick={() =>
                                          setExampleIndex((i) => Math.max(0, i - 1))
                                        }
                                      >
                                        ‹
                                      </button>
                                      <span className="karuta-example-counter">
                                        {String(safeExampleIndex + 1).padStart(2, '0')} / {String(examples.length).padStart(2, '0')}
                                      </span>
                                      <button
                                        type="button"
                                        data-testid="draw-example-next"
                                        aria-label="Ví dụ tiếp theo"
                                        disabled={safeExampleIndex >= examples.length - 1}
                                        onClick={() =>
                                          setExampleIndex((i) =>
                                            Math.min(examples.length - 1, i + 1),
                                          )
                                        }
                                      >
                                        ›
                                      </button>
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    className="karuta-example-audio"
                                    aria-label="Nghe câu ví dụ"
                                    title="Nghe câu ví dụ"
                                    onClick={() => speakWord(currentExample.sentence)}
                                  >
                                    <Icon name="audio" size={13} />
                                  </button>
                                  <label className="karuta-furi-toggle">
                                    <input
                                      className="jp-check"
                                      type="checkbox"
                                      checked={furigana}
                                      onChange={(e) => setFurigana(e.target.checked)}
                                    />
                                    Furigana
                                  </label>
                                </div>
                              )}
                            </div>
                            {currentExample ? (
                              <div
                                key={currentExample.id || safeExampleIndex}
                                className="karuta-example-slide"
                              >
                                <p className="karuta-example-jp">
                                  <RubySentence example={currentExample} furigana={furigana} />
                                </p>
                                {(currentExample.translationVi || currentExample.translationEn) && (
                                  <p
                                    className="karuta-example-gloss"
                                    lang={currentExample.translationVi ? 'vi' : 'en'}
                                  >
                                    {currentExample.translationVi || currentExample.translationEn}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className="karuta-example-empty">
                                {activeDetail ? 'Chưa có câu ví dụ.' : 'Đang tải ví dụ…'}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="draw-actions">
                  {inspecting ? (
                    <>
                      <button
                        type="button"
                        className="button-primary"
                        data-testid="draw-inspect-back"
                        disabled={busy}
                        onClick={() => openInspect(null)}
                      >
                        <Icon name="arrowLeft" size={14} />
                        Quay lại thẻ đang rút ({daijiActive})
                      </button>
                      {inspectedStatus !== 'confirmed' && (
                        <button
                          type="button"
                          className="button-secondary"
                          data-testid="draw-inspect-confirm"
                          disabled={busy}
                          onClick={confirmInspected}
                        >
                          {busy ? 'Đang lưu…' : 'Xác nhận học từ này'}
                        </button>
                      )}
                    </>
                  ) : phase === 'deck' ? (
                    <button
                      type="button"
                      className="button-primary"
                      data-testid="draw-reveal"
                      disabled={busy}
                      onClick={revealCurrent}
                    >
                      Rút & lật thẻ {daijiCurrent}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="button-secondary"
                        data-testid="draw-skip"
                        disabled={busy || phase !== 'revealed'}
                        onClick={skipCurrent}
                      >
                        Để sau (giữ Chưa học)
                      </button>
                      <button
                        type="button"
                        className="button-primary"
                        data-testid="draw-confirm"
                        disabled={busy || phase !== 'revealed'}
                        onClick={confirmCurrent}
                      >
                        {busy && phase === 'revealed'
                          ? 'Đang lưu…'
                          : 'Xác nhận học từ này'}
                      </button>
                    </>
                  )}
                </div>

                <div className="draw-shortcuts" aria-hidden="true">
                  {inspecting ? (
                    <>
                      <span><kbd>Esc</kbd> Quay lại thẻ {daijiActive}</span>
                      <span><kbd>R</kbd> Phát âm</span>
                      {examples.length > 1 && <span><kbd>[</kbd><kbd>]</kbd> Đổi ví dụ</span>}
                    </>
                  ) : (
                    <>
                      <span><kbd>Space</kbd> Rút thẻ</span>
                      <span><kbd>Enter</kbd> Xác nhận học</span>
                      <span><kbd>S</kbd> Để sau</span>
                      <span><kbd>R</kbd> Phát âm</span>
                      {examples.length > 1 && <span><kbd>[</kbd><kbd>]</kbd> Đổi ví dụ</span>}
                    </>
                  )}
                </div>
              </div>

              {/* Right Zone: Processed Tray (Mini Japanese Fuda Slips) */}
              <aside className="draw-tray-zone" aria-label="Các thẻ đã duyệt trong lượt">
                <div className="draw-zone-head">
                  <span>Đã duyệt ({processedCards.length}/{cards.length})</span>
                  <span>履歴</span>
                </div>
                {processedCards.length > 0 ? (
                  <ul className="draw-tray-list">
                    {processedCards.map(({ card: item, cardIdx }) => {
                      const confirmed = statuses[item.id] === 'confirmed';
                      const isViewing = inspecting && inspectIndex === cardIdx;
                      return (
                        <li key={item.id} className="draw-tray-entry">
                          <button
                            type="button"
                            data-testid={`draw-tray-card-${cardIdx}`}
                            className={`draw-tray-card ${confirmed ? 'is-confirmed' : 'is-skipped'} ${isViewing ? 'is-viewing' : ''}`}
                            aria-pressed={isViewing}
                            disabled={busy}
                            onClick={() => openInspect(cardIdx)}
                          >
                            <span className="draw-tray-meta">
                              <span className="draw-tray-daiji">{formatCardOrdinal(cardIdx)}</span>
                              <span className="draw-tray-hint">
                                {isViewing ? 'Đang xem' : 'Xem lại ↗'}
                              </span>
                            </span>
                            <div className="draw-tray-body">
                              <div className="draw-tray-word">
                                <strong lang="ja">{item.content.title}</strong>
                                {item.content.reading && item.content.reading !== item.content.title && (
                                  <span className="draw-tray-kana" lang="ja">{item.content.reading}</span>
                                )}
                                <small>{item.content.meaningVi || item.content.meaningEn}</small>
                              </div>
                              <span
                                className={`draw-mini-seal ${confirmed ? 'is-confirmed' : 'is-skipped'}`}
                                title={confirmed ? 'Đã xác nhận học (Beginner 1)' : 'Để sau (Chưa học)'}
                              >
                                {confirmed ? '済' : '未'}
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="draw-tray-empty">
                    Khi bạn xác nhận từng thẻ, từ đó sẽ được đóng dấu <strong>済</strong> và có thể bấm để xem lại bất cứ lúc nào.
                  </p>
                )}
              </aside>
            </div>
          )}
        </>
      )}
    </section>
  );
}
