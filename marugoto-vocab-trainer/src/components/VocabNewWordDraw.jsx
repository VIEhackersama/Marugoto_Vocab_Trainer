import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import {
  DAIJI_NUMERALS,
  DRAW_BATCH_SIZE,
  isVerifiedForLearn,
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
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState('deck'); // 'deck' | 'revealed' | 'stamping' | 'exiting-confirm' | 'exiting-skip' | 'summary'
  const [statuses, setStatuses] = useState({});
  const [detailsMap, setDetailsMap] = useState({});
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
  const actionLock = useRef(false);
  const timersRef = useRef([]);

  const cards = batch.cards;
  const card = phase !== 'summary' ? cards[index] || null : null;
  const summary = useMemo(() => summarizeDrawResults(cards, statuses), [cards, statuses]);
  const remainingInCatalog = useMemo(
    () => entries.filter((e) => !e.tier).length,
    [entries],
  );
  const remainingUndrawn = Math.max(0, cards.length - index - 1);
  const processedCards = useMemo(
    () => cards.filter((c) => statuses[c.id]),
    [cards, statuses],
  );
  const activeDetail = card ? detailsMap[card.id] : null;
  const firstExample = activeDetail?.content?.vocab?.examples?.[0] || null;
  const isRevealed =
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
  }, [batch]);

  // Prefetch full details (example sentences + furigana tokens) for the drawn 5 cards
  useEffect(() => {
    const ver = ++batchVersion.current;
    if (!cards.length) return;
    setDetailsMap({});
    cards.forEach((c) => {
      api(`/api/bunpro/vocab/entries/${c.id}`)
        .then((data) => {
          if (alive.current && ver === batchVersion.current) {
            setDetailsMap((prev) => ({ ...prev, [c.id]: data }));
          }
        })
        .catch(() => {
          // Non-fatal: card still displays title/reading/meaning cleanly without example.
        });
    });
  }, [batch]);

  function startNewBatch() {
    clearTimers();
    actionLock.current = false;
    setBusy(false);
    setError('');
    setStatuses({});
    setIndex(0);
    setPhase('deck');
    setTilt({ x: 0, y: 0, gx: 50, gy: 35 });
    setDealKey((k) => k + 1);
    setBatch(selectNewWordBatch(entries, filters, DRAW_BATCH_SIZE));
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
      if (phase === 'deck' && (e.code === 'Space' || e.key === 'Enter')) {
        if (e.code === 'Space' || (tag !== 'BUTTON' && tag !== 'A')) {
          e.preventDefault();
          revealCurrent();
        }
        return;
      }
      if (phase === 'revealed') {
        if (e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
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
    if (phase !== 'revealed' || prefersReducedMotion()) return;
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

  const sweepClass =
    phase === 'exiting-confirm'
      ? 'is-exit-confirm'
      : phase === 'exiting-skip'
        ? 'is-exit-skip'
        : 'is-deal-in';

  const daijiCurrent = DAIJI_NUMERALS[index] || String(index + 1);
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
                return (
                  <span
                    key={c.id}
                    role="listitem"
                    className={`draw-slot ${st === 'confirmed' ? 'is-confirmed' : st === 'skipped' ? 'is-skipped' : isCurrent ? 'is-active' : ''}`}
                    title={`${c.content.title} — ${st === 'confirmed' ? 'Đã xác nhận' : st === 'skipped' ? 'Để sau' : isCurrent ? 'Đang mở' : 'Chưa rút'}`}
                  >
                    <span>{DAIJI_NUMERALS[i] || i + 1}</span>
                    {st === 'confirmed' && <span className="draw-slot-mark">済</span>}
                    {st === 'skipped' && <span className="draw-slot-mark">未</span>}
                  </span>
                );
              })}
            </div>

            <div className="draw-top-meta">
              <span className="draw-scope-note">
                {batch.scopedByFilter
                  ? `Theo bộ lọc · ${batch.scopedUnlearnedCount} chưa học`
                  : `${level} · còn ${remainingInCatalog} từ chưa học`}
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
                        <span>{DAIJI_NUMERALS[i] || i + 1}</span>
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
                    className={`yamafuda-stack ${phase === 'deck' ? 'is-clickable' : ''}`}
                    aria-label={
                      phase === 'deck'
                        ? `Rút lá thẻ tiếp theo (${remainingUndrawn} lá còn lại)`
                        : `Còn ${remainingUndrawn} lá trong chồng thẻ`
                    }
                    disabled={phase !== 'deck' || busy}
                    onClick={revealCurrent}
                  >
                    {remainingUndrawn >= 3 && <span className="yamafuda-layer layer-3" aria-hidden="true" />}
                    {remainingUndrawn >= 2 && <span className="yamafuda-layer layer-2" aria-hidden="true" />}
                    <span className="yamafuda-layer layer-top" aria-hidden="true">
                      <span className="yamafuda-kamon">新</span>
                    </span>
                  </button>
                ) : (
                  <div className="yamafuda-empty">
                    Lá cuối cùng trong lượt này
                  </div>
                )}
                <p className="draw-deck-caption">
                  Còn <strong>{remainingUndrawn}</strong> lá chờ
                  {phase === 'deck' && <><br />Chạm thẻ để mở lá <strong>{daijiCurrent}</strong></>}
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
                            {daijiCurrent} / {DAIJI_NUMERALS[cards.length - 1] || cards.length}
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

                          {(phase === 'stamping' || phase === 'exiting-confirm') && (
                            <div className="karuta-hanko-seal" aria-hidden="true">
                              <HankoSumiSeal size={78} />
                            </div>
                          )}

                          <div className="karuta-head">
                            <span className="karuta-daiji-pill">
                              <b>{daijiCurrent}</b>
                              <span>{String(index + 1).padStart(2, '0')} / {String(cards.length).padStart(2, '0')}</span>
                            </span>
                            <span>
                              Lesson {String(card.lesson).padStart(2, '0')}
                              {kanjiLesson && <span className="jp-motif" lang="ja"> · 第{kanjiLesson}課</span>}
                            </span>
                          </div>

                          <div className="karuta-word-block">
                            <div className="karuta-word-row">
                              <h2 className="karuta-term" lang="ja" data-testid="draw-card-title">
                                {card.content.title}
                              </h2>
                              <button
                                type="button"
                                className="karuta-audio-btn"
                                aria-label="Nghe phát âm"
                                title="Nghe phát âm (R)"
                                onClick={() => speakWord(card.content.reading || card.content.title)}
                              >
                                <Icon name="audio" size={16} />
                              </button>
                            </div>
                            {card.content.reading && card.content.reading !== card.content.title && (
                              <p className="karuta-reading" lang="ja">{card.content.reading}</p>
                            )}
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
                              {firstExample && (
                                <label className="karuta-furi-toggle">
                                  <input
                                    className="jp-check"
                                    type="checkbox"
                                    checked={furigana}
                                    onChange={(e) => setFurigana(e.target.checked)}
                                  />
                                  Furigana
                                </label>
                              )}
                            </div>
                            {firstExample ? (
                              <>
                                <p className="karuta-example-jp">
                                  <RubySentence example={firstExample} furigana={furigana} />
                                </p>
                                {(firstExample.translationVi || firstExample.translationEn) && (
                                  <p
                                    className="karuta-example-gloss"
                                    lang={firstExample.translationVi ? 'vi' : 'en'}
                                  >
                                    {firstExample.translationVi || firstExample.translationEn}
                                  </p>
                                )}
                              </>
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
                  {phase === 'deck' ? (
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
                  <span><kbd>Space</kbd> Rút thẻ</span>
                  <span><kbd>Enter</kbd> Xác nhận học</span>
                  <span><kbd>S</kbd> Để sau</span>
                  <span><kbd>R</kbd> Phát âm</span>
                </div>
              </div>

              {/* Right Zone: Processed Tray */}
              <aside className="draw-tray-zone" aria-label="Các thẻ đã duyệt trong lượt">
                <div className="draw-zone-head">
                  <span>Đã duyệt ({processedCards.length}/{cards.length})</span>
                  <span>履歴</span>
                </div>
                {processedCards.length > 0 ? (
                  <ul className="draw-tray-list">
                    {processedCards.map((item) => {
                      const confirmed = statuses[item.id] === 'confirmed';
                      return (
                        <li className="draw-tray-item" key={item.id}>
                          <div className="draw-tray-word">
                            <strong lang="ja">{item.content.title}</strong>
                            <small>{item.content.meaningVi || item.content.meaningEn}</small>
                          </div>
                          <span
                            className={`draw-mini-seal ${confirmed ? 'is-confirmed' : 'is-skipped'}`}
                            title={confirmed ? 'Đã xác nhận học (Beginner 1)' : 'Để sau (Chưa học)'}
                          >
                            {confirmed ? '済' : '未'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="draw-tray-empty">
                    Khi bạn xác nhận từng thẻ, từ đó sẽ được đóng dấu <strong>済</strong> và bỏ nhãn “Chưa học”.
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
