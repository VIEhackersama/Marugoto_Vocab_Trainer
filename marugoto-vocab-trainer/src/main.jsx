import React, { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createQuizSession,
  normalizeAgainDelaySeconds,
  nextWaitingDueAt,
  recordFirstAttempt,
  releaseDueRepeats,
  removeCurrentQuestion,
  rescheduleWaitingRepeats,
  scheduleAgain,
  secondsUntilNextRepeat,
  selectInitialCards,
} from './quizSession.js';
import {
  extractReading,
  isCardLeech,
} from './dictionary.js';
import {
  parseKanjiReading,
  formatKanjiTerm,
  getTestJapaneseDisplay,
  resolveCardKanjiDetails,
} from './kanji.js';
import { api, getBackupExportUrl, importBackupFile } from './api/client.js';
import { RatingToolbar } from './components/RatingToolbar.jsx';
import { romajiToHiragana, checkTypedAnswer } from './utils/japaneseInput.js';
import { VocabularyEditor } from './components/VocabularyEditor.jsx';
import { AppHeader } from './components/AppHeader.jsx';
import { SettingsPanel } from './components/SettingsPanel.jsx';
import { AgainDelayControl } from './components/AgainDelayControl.jsx';
import { DialogFrame } from './components/DialogFrame.jsx';
import { Icon } from './components/Icon.jsx';
import './styles.css';
import './workspace.css';
import { BunproWorkspace } from './components/BunproWorkspace.jsx';
import { GrammarLearningWorkspace } from './components/GrammarLearningWorkspace.jsx';
import { ExamWorkspace } from './components/ExamWorkspace.jsx';

function normalize(s) {
  return (s || '').normalize('NFKC').replace(/[\u3000\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function shuffled(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function optionKey(entry, direction) {
  const text = direction === 'jp-vi' ? entry.vi : entry.jp;
  return normalize(text).toLocaleLowerCase();
}

function makeOptions(entry, pool, direction) {
  if (pool.length < 5) return [];
  const seen = new Set([optionKey(entry, direction)]);
  const distractors = [];
  for (const candidate of shuffled(pool.filter((card) => card.id !== entry.id))) {
    const key = optionKey(candidate, direction);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    distractors.push(candidate);
    if (distractors.length === 4) break;
  }
  return distractors.length === 4 ? shuffled([entry, ...distractors]) : [];
}

function renderTestJp(cardOrText, kanjiMode = 'ruby') {
  if (!cardOrText) return null;
  const details = resolveCardKanjiDetails(cardOrText);

  if (kanjiMode === 'kanji-only') {
    return (
      <span className="jp-text" lang="ja">
        {details.kanji || details.reading}
      </span>
    );
  }

  if (kanjiMode === 'kana-only') {
    return (
      <span className="jp-text" lang="ja">
        {details.reading}
      </span>
    );
  }

  // kanjiMode === 'ruby' / Furigana
  if (details.hasKanji && details.kanji && details.reading && details.kanji !== details.reading) {
    return (
      <span className="opt-jp-wrapper jp-text" lang="ja">
        <b className="opt-kanji">{details.kanji}</b>
        <span className="opt-kana-sub">（{details.reading}）</span>
      </span>
    );
  }

  return (
    <span className="jp-text" lang="ja">
      {details.reading || details.kanji}
    </span>
  );
}

function renderFlashcardJp(cardOrText, kanjiMode = 'ruby', customFontSize = null) {
  if (!cardOrText) return null;
  const details = resolveCardKanjiDetails(cardOrText);
  const headlineStyle = customFontSize ? { fontSize: `${customFontSize}px` } : undefined;
  const badgeStyle = customFontSize ? { fontSize: `${Math.max(14, Math.round(customFontSize * 0.46))}px` } : undefined;

  if (kanjiMode === 'kanji-only') {
    return (
      <span className="flashcard-jp-term" lang="ja">
        <span className="flashcard-kanji-headline" style={headlineStyle}>{details.kanji || details.reading}</span>
      </span>
    );
  }

  if (kanjiMode === 'kana-only') {
    return (
      <span className="flashcard-jp-term" lang="ja">
        <span className="flashcard-kana-headline" style={headlineStyle}>{details.reading}</span>
      </span>
    );
  }

  // Furigana mode
  if (details.hasKanji && details.kanji && details.reading && details.kanji !== details.reading) {
    return (
      <div className="flashcard-jp-stack" lang="ja">
        <span className="flashcard-kanji-headline" style={headlineStyle}>{details.kanji}</span>
        <span className="flashcard-kana-badge" style={badgeStyle}>（{details.reading}）</span>
      </div>
    );
  }

  return (
    <span className="flashcard-jp-term" lang="ja">
      <span className="flashcard-kanji-headline" style={headlineStyle}>{details.reading || details.kanji}</span>
    </span>
  );
}

let cachedJaVoice = null;
function getJapaneseVoice() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  // 1. Exact ja-JP or ja_JP
  const jaVoices = voices.filter((v) => v.lang === 'ja-JP' || v.lang === 'ja_JP' || v.lang?.toLowerCase() === 'ja');
  if (jaVoices.length > 0) {
    // Prefer natural/local voice if available (e.g. Microsoft Haruka, Ichiro, Sayaka, Google 日本語)
    const preferred = jaVoices.find((v) => /haruka|ichiro|ayumi|sayaka|keiko|google/i.test(v.name)) || jaVoices[0];
    return preferred;
  }
  // 2. Name contains Japanese or 日本語
  const byName = voices.find((v) => /japanese|日本語/i.test(v.name));
  return byName || null;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    cachedJaVoice = getJapaneseVoice();
  };
}

function speakJapanese(text) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const cleanText = (text || '')
      .replace(/[\(（].*?[\)）]/g, '')
      .replace(/[～~・\s]+/g, ' ')
      .trim() || text;
    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'ja-JP';
    utterance.rate = 0.9;
    const voice = cachedJaVoice || getJapaneseVoice();
    if (voice) {
      utterance.voice = voice;
    }
    window.speechSynthesis.speak(utterance);
  } catch (err) {
    console.warn('Speech synthesis error:', err);
  }
}

function App() {
  const [decks, setDecks] = useState([]);
  const [selectedDeckId, setSelectedDeckId] = useState('all');
  const [entries, setEntries] = useState([]);
  const [dueCount, setDueCount] = useState(0);
  const [tab, setTab] = useState('flashcards');
  const [mode, setMode] = useState('jp-vi');
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [flashcardOptions, setFlashcardOptions] = useState([]);
  const [flashcardStatus, setFlashcardStatus] = useState(null);
  const [flashcardSelectedId, setFlashcardSelectedId] = useState(null);
  const [flashcardMessage, setFlashcardMessage] = useState('');
  const [cardSaving, setCardSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Custom vocab state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState(null);
  const [editorKey, setEditorKey] = useState(0);
  const editorRequestRef = useRef(null);
  const [notice, setNotice] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [showFlashcardDisplay, setShowFlashcardDisplay] = useState(false);

  // Backup & Restore state
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupLoading, setBackupLoading] = useState(false);

  // Leech / Difficult cards state
  const [quizLeechOnly, setQuizLeechOnly] = useState(false);
  const [flashcardLeechOnly, setFlashcardLeechOnly] = useState(false);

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

  // Test kanji mode: 'ruby' | 'kanji-only' | 'kana-only'
  const [testKanjiMode, setTestKanjiMode] = useState(() => {
    try {
      return localStorage.getItem('marugoto_test_kanji_mode') || 'ruby';
    } catch {
      return 'ruby';
    }
  });

  function handleSetTestKanjiMode(newMode) {
    setTestKanjiMode(newMode);
    try {
      localStorage.setItem('marugoto_test_kanji_mode', newMode);
    } catch {}
  }

  // Romaji visibility mode: 'always' (luôn hiện) | 'reveal' (khi lật/trả lời) | 'never' (tắt)
  const [romajiMode, setRomajiMode] = useState(() => {
    try {
      return localStorage.getItem('marugoto_romaji_mode') || 'reveal';
    } catch {
      return 'reveal';
    }
  });

  function handleSetRomajiMode(newMode) {
    setRomajiMode(newMode);
    try {
      localStorage.setItem('marugoto_romaji_mode', newMode);
    } catch {}
  }

  // Flashcard study mode: 'flip' | 'test' | 'typed'
  const [studyMode, setStudyMode] = useState(() => {
    try {
      return localStorage.getItem('marugoto_study_mode') || 'flip';
    } catch {
      return 'flip';
    }
  });

  function handleSetStudyMode(newMode) {
    setStudyMode(newMode);
    try {
      localStorage.setItem('marugoto_study_mode', newMode);
    } catch {}
    setRevealed(false);
    setFlashcardStatus(null);
    setFlashcardMessage('');
  }

  // Quiz question type: 'multiple_choice' | 'typed'
  const [quizQuestionType, setQuizQuestionType] = useState(() => {
    try {
      return localStorage.getItem('marugoto_quiz_question_type') || 'multiple_choice';
    } catch {
      return 'multiple_choice';
    }
  });

  function handleSetQuizQuestionType(newType) {
    setQuizQuestionType(newType);
    try {
      localStorage.setItem('marugoto_quiz_question_type', newType);
    } catch {}
  }

  // Flashcard font size state (range: 28px - 68px, default: 46px)
  const [flashcardFontSize, setFlashcardFontSize] = useState(() => {
    try {
      const saved = localStorage.getItem('marugoto_flashcard_font_size');
      const num = parseInt(saved, 10);
      return num >= 28 && num <= 68 ? num : 46;
    } catch {
      return 46;
    }
  });

  function handleAdjustFontSize(delta) {
    setFlashcardFontSize((prev) => {
      const next = Math.max(28, Math.min(68, prev + delta));
      try {
        localStorage.setItem('marugoto_flashcard_font_size', String(next));
      } catch {}
      return next;
    });
  }

  function handleResetFontSize() {
    setFlashcardFontSize(46);
    try {
      localStorage.setItem('marugoto_flashcard_font_size', '46');
    } catch {}
  }

  // Quiz / Test state
  const [quizCount, setQuizCount] = useState(10);
  const [quizSession, setQuizSession] = useState(null);
  const [quizClock, setQuizClock] = useState(Date.now());
  const [quizDone, setQuizDone] = useState(false);
  const [quizMode, setQuizMode] = useState('TEST');
  const [quizStatus, setQuizStatus] = useState(null);
  const [quizSelectedOptionId, setQuizSelectedOptionId] = useState(null);
  const [quizMessage, setQuizMessage] = useState('');
  const [quizSaving, setQuizSaving] = useState(false);

  // Custom in test & timer slider state
  const [includeCustom, setIncludeCustom] = useState(true);
  const [hasTimer, setHasTimer] = useState(true);
  const [disableRepeatTimeout, setDisableRepeatTimeout] = useState(true);
  const [timeLimit, setTimeLimit] = useState(10); // 3 to 30 seconds
  const [againDelaySeconds, setAgainDelaySeconds] = useState(() => {
    try { return normalizeAgainDelaySeconds(localStorage.getItem('marugoto_again_delay_seconds')); }
    catch { return normalizeAgainDelaySeconds(null); }
  });
  useEffect(() => {
    try { localStorage.setItem('marugoto_again_delay_seconds', String(againDelaySeconds)); } catch {}
  }, [againDelaySeconds]);
  const [questionStartTime, setQuestionStartTime] = useState(null);
  const [questionTimeLeft, setQuestionTimeLeft] = useState(10);
  const [autoRating, setAutoRating] = useState(null);
  const [autoRateByResponseTime, setAutoRateByResponseTime] = useState(() => {
    try {
      const saved = localStorage.getItem('marugoto_auto_rate');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  // Typed Recall state
  const [typedInput, setTypedInput] = useState('');
  const [typedFeedback, setTypedFeedback] = useState(null);
  const [quizTypedInput, setQuizTypedInput] = useState('');
  const [autoConvertRomaji, setAutoConvertRomaji] = useState(() => {
    try {
      const saved = localStorage.getItem('marugoto_auto_convert_romaji');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const typedInputRef = useRef(null);
  const quizTypedInputRef = useRef(null);

  const [cardStartTime, setCardStartTime] = useState(Date.now());
  useEffect(() => {
    setCardStartTime(Date.now());
    setTypedInput('');
    setTypedFeedback(null);
  }, [index, tab]);

  useEffect(() => {
    setQuizTypedInput('');
  }, [quizSession?.queue?.[0]?.entry?.id]);

  function calculateResponseRating(elapsedSeconds, limitSeconds = 10) {
    const ratio = elapsedSeconds / limitSeconds;
    if (ratio <= 0.30 && elapsedSeconds <= 3.5) {
      return 'EASY';
    } else if (ratio <= 0.75) {
      return 'GOOD';
    } else {
      return 'HARD';
    }
  }

  const [quizAvailablePool, setQuizAvailablePool] = useState([]);
  const [quizAvailableDue, setQuizAvailableDue] = useState(0);

  const current = entries[index] || null;
  const currentQuestion = quizSession?.queue[0] || null;
  const quizPaused = !['quiz', 'review'].includes(tab) || isModalOpen || isBackupModalOpen || Boolean(confirmation);
  const questionPauseRef = useRef(null);
  const hasFiveChoices = new Set(entries.map((entry) => optionKey(entry, mode))).size >= 5;
  const quizScore = quizSession?.correctFirstTry || 0;
  const quizInitialCompleted = quizSession?.initialCompleted || 0;
  const quizInitialCount = quizSession?.initialCount || 0;
  const pendingRepeatSeconds = quizSession ? secondsUntilNextRepeat(quizSession, quizClock) : 0;

  const isCurrentTimerActive = hasTimer && (!currentQuestion?.repeat || !disableRepeatTimeout);

  async function refreshDecks(scope = selectedDeckId) {
    const pdfDecks = await api('/api/decks');
    setDecks(pdfDecks);
    const pdfDue = pdfDecks.reduce((sum, deck) => sum + deck.dueCount, 0);
    setDueCount(scope === 'all'
      ? pdfDue
      : pdfDecks.find((deck) => deck.id === scope)?.dueCount || 0);
    return pdfDecks;
  }

  async function loadCards(deckId = selectedDeckId, studyDirection = mode, leechOnly = flashcardLeechOnly) {
    const cardType = studyDirection === 'jp-vi' ? 'JP_TO_VI' : 'VI_TO_JP';
    const query = new URLSearchParams({
      deckId,
      mode: 'all',
      includeCustom: deckId === 'all' || deckId === 'custom',
      cardType,
      leechOnly: String(leechOnly),
    });
    const result = await api(`/api/study/cards?${query}`);
    setEntries(result.cards);
    setDueCount(result.dueCount);
    setIndex(0);
    setRevealed(false);
    setFlashcardStatus(null);
    setFlashcardMessage('');
    setFlashcardOptions(result.cards.length >= 5 ? makeOptions(result.cards[0], result.cards, studyDirection) : []);
    return result;
  }

  useEffect(() => {
    async function initialize() {
      try {
        await refreshDecks('all');
        const study = await loadCards('all');
        if (!study.cards.length) setTab('bunpro');
      } catch (loadError) {
        setError(`Không kết nối được backend. Hãy khởi động Spring rồi tải lại trang. ${loadError.message}`);
      } finally {
        setLoading(false);
      }
    }
    initialize();
  }, []);

  useEffect(() => {
    if (current && entries.length >= 5) setFlashcardOptions(makeOptions(current, entries, mode));
    else setFlashcardOptions([]);
  }, [current?.id, entries.length, mode]);

  useEffect(() => {
    if (!quizSession || quizDone) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setQuizClock(now);
      setQuizSession((session) => session ? releaseDueRepeats(session, now) : session);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [Boolean(quizSession), quizDone]);

  useEffect(() => {
    if (quizSession && !quizDone && !quizSession.queue.length && !quizSession.waiting.length) {
      setQuizDone(true);
    }
  }, [quizSession, quizDone]);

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

  async function selectDeck(deckId) {
    setBusy(true);
    setError('');
    setSelectedDeckId(deckId);
    setQuizSession(null);
    setQuizDone(false);
    try {
      await loadCards(deckId, mode);
      await refreshDecks(deckId);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setBusy(false);
    }
  }

  async function recordReview(entry, rating, source, responseMs = null) {
    const result = await api('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId: entry.id,
        rating,
        source,
        responseMs: typeof responseMs === 'number' ? Math.round(responseMs) : null,
        cardType: mode === 'vi-jp' ? 'VI_TO_JP' : 'JP_TO_VI',
      }),
    });
    setEntries((cards) => cards.map((card) => card.id === entry.id
      ? { ...card, dueAt: result.dueAt, reviewCount: result.reviewCount, wrongCount: result.wrongCount }
      : card));
    await refreshDecks();
    return result;
  }

  function advanceCard() {
    setIndex((value) => (value + 1) % Math.max(entries.length, 1));
    setRevealed(false);
    setFlashcardStatus(null);
    setFlashcardSelectedId(null);
    setFlashcardMessage('');
  }

  async function chooseFlashcardOption(option) {
    if (!current || flashcardStatus || cardSaving) return;
    setFlashcardSelectedId(option.id);
    const correct = option.id === current.id;
    setFlashcardStatus(correct ? 'correct' : 'wrong');
    const answerDisplay = mode === 'jp-vi' ? current.vi : getTestJapaneseDisplay(current, testKanjiMode);

    const elapsed = Math.max(0.1, (Date.now() - cardStartTime) / 1000);
    const elapsedMs = Math.round(elapsed * 1000);

    if (correct) {
      const calculatedRating = calculateResponseRating(elapsed, 10);
      setAutoRating(calculatedRating);
      const ratingLabel = calculatedRating === 'EASY' ? 'Easy' : calculatedRating === 'GOOD' ? 'Good' : 'Hard';
      if (autoRateByResponseTime) {
        setFlashcardMessage(`Chính xác! (${elapsed.toFixed(1)}s · Đã tự động lưu: ${ratingLabel})`);
        setCardSaving(true);
        try {
          await recordReview(current, calculatedRating, 'RECALL', elapsedMs);
        } catch (saveError) {
          setError(`Không lưu được lượt ôn: ${saveError.message}`);
        } finally {
          setCardSaving(false);
        }
      } else {
        setFlashcardMessage(`Chính xác! (${elapsed.toFixed(1)}s · Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để tiếp tục)`);
      }
    } else {
      setAutoRating('AGAIN');
      setFlashcardMessage(`Chưa đúng. Đáp án: ${answerDisplay}`);
      setCardSaving(true);
      try {
        await recordReview(current, 'AGAIN', 'RECALL', elapsedMs);
      } catch (saveError) {
        setError(`Không lưu được lượt ôn: ${saveError.message}`);
      } finally {
        setCardSaving(false);
      }
    }
  }

  async function submitFlashcardTypedAnswer(e) {
    if (e) e.preventDefault();
    if (!current || flashcardStatus || cardSaving) return;
    const direction = mode === 'jp-vi' ? 'VI' : 'JP';
    const result = checkTypedAnswer(typedInput, current, direction);
    setTypedFeedback(result);
    setFlashcardStatus(result.isCorrect ? 'correct' : 'wrong');

    const elapsed = Math.max(0.1, (Date.now() - cardStartTime) / 1000);
    const elapsedMs = Math.round(elapsed * 1000);

    if (result.isCorrect) {
      const calculatedRating = calculateResponseRating(elapsed, 10);
      setAutoRating(calculatedRating);
      const ratingLabel = calculatedRating === 'EASY' ? 'Easy' : calculatedRating === 'GOOD' ? 'Good' : 'Hard';
      if (autoRateByResponseTime) {
        setFlashcardMessage(`Chính xác! (${elapsed.toFixed(1)}s · Đã tự động lưu: ${ratingLabel})`);
        setCardSaving(true);
        try {
          await recordReview(current, calculatedRating, 'RECALL', elapsedMs);
        } catch (saveError) {
          setError(`Không lưu được lượt ôn: ${saveError.message}`);
        } finally {
          setCardSaving(false);
        }
      } else {
        setFlashcardMessage(`Chính xác! (${elapsed.toFixed(1)}s · Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để tiếp tục)`);
      }
    } else {
      setAutoRating('AGAIN');
      const expectedStr = direction === 'JP' ? (current.jp || '') : (current.vi || '');
      setFlashcardMessage(`Chưa chính xác. Đáp án đúng: ${expectedStr}`);
      setCardSaving(true);
      try {
        await recordReview(current, 'AGAIN', 'RECALL', elapsedMs);
      } catch (saveError) {
        setError(`Không lưu được lượt ôn: ${saveError.message}`);
      } finally {
        setCardSaving(false);
      }
    }
  }

  async function rateFlashcard(rating) {
    if (!current || cardSaving) return;
    setCardSaving(true);
    try {
      const elapsedMs = Math.max(100, Date.now() - cardStartTime);
      await recordReview(current, rating, flashcardStatus ? 'RECALL' : 'FLASHCARD', elapsedMs);
      advanceCard();
    } catch (saveError) {
      setError(`Không lưu được lượt ôn: ${saveError.message}`);
    } finally {
      setCardSaving(false);
    }
  }

  function askConfirmation(description, confirmLabel = 'Xác nhận', title = 'Xác nhận thao tác') {
    return new Promise(resolve => setConfirmation({ description, confirmLabel, title, resolve }));
  }

  function resolveConfirmation(accepted) {
    confirmation?.resolve(accepted);
    setConfirmation(null);
  }

  function openBackup() {
    setBackupStatus(null);
    setIsBackupModalOpen(true);
  }

  function openEditor(card = null) {
    const open = () => { setEditingCard(card); setEditorKey(key => key + 1); setIsModalOpen(true); };
    if (isModalOpen) editorRequestRef.current?.(open);
    else open();
  }

  function openEditModal(card) { openEditor(card); }

  async function saveVocabulary(input, original) {
    setCardSaving(true);
    try {
      const updated = await api(original ? `/api/decks/cards/${original.id}` : '/api/decks/custom-card', {
        method: original ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      const mergeContent = card => card.id === updated.id ? { ...card, jp: updated.jp, romaji: updated.romaji, vi: updated.vi } : card;
      const merge = card => ({ ...mergeContent(card), ...(card.quizOptions ? { quizOptions: card.quizOptions.map(mergeContent) } : {}) });
      setEntries(cards => original ? cards.map(merge) : cards);
      // Keep the question/options already queued consistent without restarting the session.
      if (original) setQuizSession(session => session ? { ...session,
        queue: session.queue.map(question => ({ ...question, entry: merge(question.entry), options: question.options.map(merge) })),
        waiting: session.waiting.map(item => ({ ...item, entry: merge(item.entry) })),
      } : session);
      // A successful write must not be reported as failed when a follow-up refresh fails.
      try {
        await refreshDecks();
        if (!original && !quizSession) await loadCards();
      } catch { setError('Từ đã được lưu. Chưa tải lại được danh sách; hãy tải lại trang khi kết nối sẵn sàng.'); }
      return updated;
    } finally { setCardSaving(false); }
  }

  async function handleRejectKanji(card) {
    if (!card) return;
    const reading = parseKanjiReading(card.jp).reading || extractReading(card) || card.jp;
    if (!await askConfirmation(`Chuyển “${card.jp}” về Kana “${reading}”? Tiến độ ôn được giữ nguyên.`, 'Chuyển về Kana', 'Gỡ Hán tự')) return;

    try {
      const updated = await api(`/api/decks/cards/${card.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jp: reading,
          romaji: card.romaji || '',
          vi: card.vi,
        }),
      });

      setEntries((prev) => prev.map((c) => (c.id === updated.id ? { ...c, jp: updated.jp, romaji: updated.romaji, vi: updated.vi } : c)));
      if (currentQuestion && currentQuestion.entry.id === card.id) {
        currentQuestion.entry.jp = updated.jp;
      }
      await refreshDecks();
      setQuizMessage(`✓ Đã gỡ Chữ Hán (Flush). Thẻ này đã chuyển về thuần Kana: “${reading}”`);
    } catch (err) {
      setNotice({ message: `Lỗi khi gỡ Chữ Hán: ${err.message}` });
    }
  }

  async function handleSaveSuggestedKanji(card, kanji, reading) {
    if (!card || !kanji) return;
    const finalJp = formatKanjiTerm(kanji, reading, 'ruby');
    try {
      const updated = await api(`/api/decks/cards/${card.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jp: finalJp,
          romaji: card.romaji || '',
          vi: card.vi,
        }),
      });

      setEntries((prev) => prev.map((c) => (c.id === updated.id ? { ...c, jp: updated.jp, romaji: updated.romaji, vi: updated.vi } : c)));
      if (currentQuestion && currentQuestion.entry.id === card.id) {
        currentQuestion.entry.jp = updated.jp;
      }
      await refreshDecks();
      setQuizMessage(`✓ Đã lưu Chữ Hán “${finalJp}” vào cơ sở dữ liệu!`);
    } catch (err) {
      setNotice({ message: `Lỗi khi lưu Chữ Hán: ${err.message}` });
    }
  }

  async function handleApplyHomophoneKanji(card, kanji, reading) {
    return handleSaveSuggestedKanji(card, kanji, reading);
  }


  async function updateQuizSetupPool(scope = selectedDeckId, incCustom = includeCustom, studyDirection = mode, leech = quizLeechOnly) {
    try {
      const inc = scope === 'custom' ? true : incCustom;
      const cardType = studyDirection === 'jp-vi' ? 'JP_TO_VI' : 'VI_TO_JP';
      const query = new URLSearchParams({ deckId: scope, mode: 'all', includeCustom: inc, cardType, leechOnly: String(leech) });
      const result = await api(`/api/study/cards?${query}`);
      setQuizAvailablePool(result.cards);
      setQuizAvailableDue(result.dueCount);
    } catch {
      setQuizAvailablePool(entries);
      setQuizAvailableDue(dueCount);
    }
  }

  useEffect(() => {
    if (tab === 'quiz' || tab === 'review') {
      updateQuizSetupPool(selectedDeckId, includeCustom, mode, quizLeechOnly);
    }
  }, [tab, selectedDeckId, includeCustom, mode, quizLeechOnly]);

  // Question timer effect
  useEffect(() => {
    if (currentQuestion && !quizDone && !quizStatus) {
      const now = Date.now();
      setQuestionStartTime(now);
      setQuestionTimeLeft(timeLimit);
      setAutoRating(null);
    }
  }, [currentQuestion?.entry?.id, currentQuestion?.repeat, quizDone]);

  useEffect(() => {
    if (!currentQuestion || quizDone || quizStatus) { questionPauseRef.current = null; return; }
    const questionKey = `${currentQuestion.entry.id}:${currentQuestion.repeat}`;
    if (quizPaused) {
      if (questionPauseRef.current?.key !== questionKey) questionPauseRef.current = { key: questionKey, startedAt: Date.now() };
    } else {
      if (questionPauseRef.current?.key === questionKey) {
        const pausedMs = Date.now() - questionPauseRef.current.startedAt;
        setQuestionStartTime(start => start ? start + pausedMs : start);
      }
      questionPauseRef.current = null;
    }
  }, [quizPaused, currentQuestion?.entry?.id, currentQuestion?.repeat, quizDone, Boolean(quizStatus)]);

  useEffect(() => {
    if (quizPaused || !currentQuestion || quizDone || quizStatus || !isCurrentTimerActive || !questionStartTime) return undefined;
    const interval = window.setInterval(() => {
      const elapsedSec = (Date.now() - questionStartTime) / 1000;
      const remaining = Math.max(0, timeLimit - elapsedSec);
      setQuestionTimeLeft(remaining);
      if (remaining <= 0) {
        window.clearInterval(interval);
        handleQuizTimeout();
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [quizPaused, currentQuestion?.entry?.id, currentQuestion?.repeat, quizDone, Boolean(quizStatus), isCurrentTimerActive, questionStartTime, timeLimit]);

  // Keyboard shortcuts: Space/Enter to advance & 1..4 keys for options/ratings
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.defaultPrevented || event.isComposing || isModalOpen || isBackupModalOpen || confirmation || event.ctrlKey || event.metaKey || event.altKey || event.target?.isContentEditable || event.target?.tagName === 'SELECT') return;
      if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA')) {
        if (event.key === 'Enter') {
          if ((tab === 'quiz' || tab === 'review') && quizStatus && !quizSaving) {
            event.preventDefault();
            event.target.blur();
            if (quizStatus === 'correct' && !autoRateByResponseTime && autoRating) {
              rateQuiz(autoRating);
            } else {
              advanceQuizQuestion();
            }
            return;
          }
          if (tab === 'flashcards' && flashcardStatus && !cardSaving) {
            event.preventDefault();
            event.target.blur();
            if (flashcardStatus === 'wrong') {
              advanceCard();
            } else {
              rateFlashcard(autoRating || 'GOOD');
            }
            return;
          }
        }
        return;
      }

      // Quiz / Review tab
      if (tab === 'quiz' || tab === 'review') {
        if (quizStatus && !quizSaving) {
          if (event.key === '1') {
            event.preventDefault();
            rateQuiz('AGAIN');
            return;
          }
          if (event.key === '2') {
            event.preventDefault();
            rateQuiz('HARD');
            return;
          }
          if (event.key === '3') {
            event.preventDefault();
            rateQuiz('GOOD');
            return;
          }
          if (event.key === '4') {
            event.preventDefault();
            rateQuiz('EASY');
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (quizStatus === 'correct' && !autoRateByResponseTime && autoRating) {
              rateQuiz(autoRating);
            } else {
              advanceQuizQuestion();
            }
            return;
          }
        }

        if (!quizStatus && currentQuestion?.options?.length && !quizSaving) {
          const num = parseInt(event.key, 10);
          if (num >= 1 && num <= currentQuestion.options.length) {
            event.preventDefault();
            answerQuiz(currentQuestion.options[num - 1]);
          }
        }
        return;
      }

      // Flashcards tab
      if (tab === 'flashcards' && !cardSaving && current) {
        if (!revealed && !flashcardStatus && studyMode === 'test' && flashcardOptions?.length) {
          const num = parseInt(event.key, 10);
          if (num >= 1 && num <= flashcardOptions.length) {
            event.preventDefault();
            chooseFlashcardOption(flashcardOptions[num - 1]);
            return;
          }
        }

        if (revealed || flashcardStatus) {
          if (event.key === '1') {
            event.preventDefault();
            rateFlashcard('AGAIN');
            return;
          }
          if (event.key === '2') {
            event.preventDefault();
            rateFlashcard('HARD');
            return;
          }
          if (event.key === '3') {
            event.preventDefault();
            rateFlashcard('GOOD');
            return;
          }
          if (event.key === '4') {
            event.preventDefault();
            rateFlashcard('EASY');
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (flashcardStatus === 'wrong') {
              advanceCard();
            } else {
              rateFlashcard('GOOD');
            }
            return;
          }
        } else {
          if (event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault();
            setRevealed(true);
            return;
          }
        }

        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setIndex((v) => (v - 1 + Math.max(entries.length, 1)) % Math.max(entries.length, 1));
          setRevealed(false);
          setFlashcardStatus(null);
          setFlashcardSelectedId(null);
          setFlashcardMessage('');
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          advanceCard();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tab, quizStatus, quizSaving, currentQuestion, autoRateByResponseTime, autoRating, cardSaving, current, revealed, flashcardStatus, studyMode, flashcardOptions, entries.length, isModalOpen, isBackupModalOpen, confirmation]);

  function openQuizSetup(kind = 'TEST') {
    if (quizSession && !quizDone) {
      setTab(quizMode === 'DUE' ? 'review' : 'quiz');
      return;
    }
    updateQuizSetupPool(selectedDeckId, includeCustom, mode, quizLeechOnly);
    const available = kind === 'DUE' ? quizAvailableDue : quizAvailablePool.length;
    const requested = Math.floor(Number(quizCount)) || 10;
    setQuizCount(String(Math.max(1, Math.min(requested, Math.max(available, 1)))));
    setQuizSession(null);
    setQuizDone(false);
    setQuizMode(kind);
    setQuizStatus(null);
    setQuizMessage('');
    setTab(kind === 'DUE' ? 'review' : 'quiz');
  }

  async function startQuiz(kind = 'TEST') {
    setBusy(true);
    setError('');
    try {
      const cardType = mode === 'jp-vi' ? 'JP_TO_VI' : 'VI_TO_JP';
      const incCustom = selectedDeckId === 'custom' ? true : includeCustom;
      const query = new URLSearchParams({ deckId: selectedDeckId, mode: 'due', includeCustom: incCustom, cardType, leechOnly: String(quizLeechOnly) });
      const dueCards = (await api(`/api/study/cards?${query}`)).cards;
      if (kind === 'DUE' && !dueCards.length) {
        setError(quizLeechOnly ? 'Hiện không có từ khó nào đến hạn ôn.' : 'Hiện không có thẻ nào đến hạn ôn.');
        return;
      }
      const allQuery = new URLSearchParams({ deckId: selectedDeckId, mode: 'all', includeCustom: incCustom, cardType, leechOnly: String(quizLeechOnly) });
      const allCards = (await api(`/api/study/cards?${allQuery}`)).cards;
      if (!allCards.length) {
        setError('Không có từ khó nào trong phạm vi đã chọn để làm bài kiểm tra.');
        return;
      }
      if (quizQuestionType === 'multiple_choice' && new Set(allCards.map((card) => optionKey(card, mode))).size < 5) {
        setError('Cần ít nhất 5 đáp án khác nhau để tạo đủ lựa chọn trắc nghiệm. Hãy tắt lọc từ khó hoặc chuyển sang hình thức Tự gõ từ (Typed Recall).');
        return;
      }
      const maxCount = kind === 'DUE' ? dueCards.length : allCards.length;
      const requestedCount = Math.max(1, Math.min(maxCount, Math.floor(Number(quizCount)) || 10));
      const selected = selectInitialCards(allCards, dueCards, requestedCount, kind);
      if (!selected.length) {
        setError('Không có thẻ phù hợp để bắt đầu phiên học.');
        return;
      }
      setQuizSession(createQuizSession(selected.map((entry) => ({
        ...entry,
        quizOptions: makeOptions(entry, allCards, mode),
      }))));
      setQuizClock(Date.now());
      setQuizDone(false);
      setQuizMode(kind);
      setQuizStatus(null);
      setQuizSelectedOptionId(null);
      setQuizMessage('');
      setQuizTypedInput('');
      setQuestionStartTime(Date.now());
      setQuestionTimeLeft(timeLimit);
      setAutoRating(null);
    } catch (loadError) {
      setError(`Không tải được câu hỏi: ${loadError.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleQuizTimeout() {
    if (quizPaused || quizDone || quizStatus || quizSaving || !currentQuestion || !isCurrentTimerActive) return;
    setQuizSelectedOptionId(null);
    if (!currentQuestion.repeat) {
      setQuizSession((session) => session
        ? recordFirstAttempt(session, currentQuestion.entry.id, false)
        : session);
    }
    setQuizStatus('wrong');
    const answerDisplay = mode === 'jp-vi' ? currentQuestion.entry.vi : getTestJapaneseDisplay(currentQuestion.entry, testKanjiMode);
    setQuizMessage(`Hết thời gian (${timeLimit}s)! Bạn cần ôn lại từ này. Đáp án: ${answerDisplay}`);
    setQuizSaving(true);
    try {
      await recordReview(currentQuestion.entry, 'AGAIN', 'TEST', timeLimit * 1000);
      setQuizSession((session) => session
        ? scheduleAgain(session, currentQuestion.entry, againDelaySeconds)
        : session);
    } catch (saveError) {
      setError(`Không lưu được lượt ôn: ${saveError.message}`);
    } finally {
      setQuizSaving(false);
    }
  }

  async function answerQuiz(option) {
    if (quizDone || quizStatus || quizSaving || !currentQuestion) return;
    setQuizSelectedOptionId(option.id);
    const correct = option.id === currentQuestion.entry.id;
    if (!currentQuestion.repeat) {
      setQuizSession((session) => session
        ? recordFirstAttempt(session, currentQuestion.entry.id, correct)
        : session);
    }
    setQuizStatus(correct ? 'correct' : 'wrong');
    if (!correct) {
      const answerDisplay = mode === 'jp-vi' ? currentQuestion.entry.vi : getTestJapaneseDisplay(currentQuestion.entry, testKanjiMode);
      setQuizMessage(`Chưa đúng. Đáp án: ${answerDisplay}`);
      setQuizSaving(true);
      try {
        const elapsed = questionStartTime ? Math.max(0.1, (Date.now() - questionStartTime) / 1000) : 1;
        const responseMs = Math.round(elapsed * 1000);
        await recordReview(currentQuestion.entry, 'AGAIN', 'TEST', responseMs);
        setQuizSession((session) => session
          ? scheduleAgain(session, currentQuestion.entry, againDelaySeconds)
          : session);
      } catch (saveError) {
        setError(`Không lưu được lượt ôn: ${saveError.message}`);
        setQuizStatus(null);
        setQuizSelectedOptionId(null);
        setQuizMessage('');
      } finally {
        setQuizSaving(false);
      }
    } else {
      const elapsed = questionStartTime ? Math.max(0.1, (Date.now() - questionStartTime) / 1000) : 1;
      const responseMs = Math.round(elapsed * 1000);
      const calculatedRating = calculateResponseRating(elapsed, timeLimit);
      setAutoRating(calculatedRating);
      const ratingLabel = calculatedRating === 'EASY' ? 'Easy (Dễ)' : calculatedRating === 'GOOD' ? 'Good (Vừa)' : 'Hard (Khó)';
      if (autoRateByResponseTime) {
        setQuizMessage(isCurrentTimerActive
          ? `Chính xác! (${elapsed.toFixed(1)}s · Đã tự động lưu: ${ratingLabel})`
          : `Chính xác! (Đã tự động lưu: ${ratingLabel})`);
        setQuizSaving(true);
        try {
          const source = quizMode === 'DUE' ? 'TEST' : quizMode;
          await recordReview(currentQuestion.entry, calculatedRating, source, responseMs);
        } catch (saveError) {
          setError(`Không lưu được lượt ôn: ${saveError.message}`);
        } finally {
          setQuizSaving(false);
        }
      } else {
        setQuizMessage(isCurrentTimerActive
          ? `Chính xác! (${elapsed.toFixed(1)}s · Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để xác nhận)`
          : `Chính xác! (Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để xác nhận)`);
      }
    }
  }

  async function submitQuizTypedAnswer(e) {
    if (e) e.preventDefault();
    if (quizDone || quizStatus || quizSaving || !currentQuestion) return;
    const direction = mode === 'jp-vi' ? 'VI' : 'JP';
    const result = checkTypedAnswer(quizTypedInput, currentQuestion.entry, direction);
    setTypedFeedback(result);
    const correct = result.isCorrect;

    if (!currentQuestion.repeat) {
      setQuizSession((session) => session
        ? recordFirstAttempt(session, currentQuestion.entry.id, correct)
        : session);
    }
    setQuizStatus(correct ? 'correct' : 'wrong');

    const elapsed = questionStartTime ? Math.max(0.1, (Date.now() - questionStartTime) / 1000) : 1;
    const responseMs = Math.round(elapsed * 1000);

    if (!correct) {
      const answerDisplay = direction === 'VI' ? currentQuestion.entry.vi : getTestJapaneseDisplay(currentQuestion.entry, testKanjiMode);
      setQuizMessage(`Chưa đúng. Đáp án: ${answerDisplay}`);
      setQuizSaving(true);
      try {
        const source = quizMode === 'DUE' ? 'TEST' : quizMode;
        await recordReview(currentQuestion.entry, 'AGAIN', source, responseMs);
        setQuizSession((session) => session
          ? scheduleAgain(session, currentQuestion.entry, againDelaySeconds)
          : session);
      } catch (saveError) {
        setError(`Không lưu được lượt ôn: ${saveError.message}`);
        setQuizStatus(null);
        setQuizMessage('');
      } finally {
        setQuizSaving(false);
      }
    } else {
      const calculatedRating = calculateResponseRating(elapsed, timeLimit);
      setAutoRating(calculatedRating);
      const ratingLabel = calculatedRating === 'EASY' ? 'Easy (Dễ)' : calculatedRating === 'GOOD' ? 'Good (Vừa)' : 'Hard (Khó)';
      if (autoRateByResponseTime) {
        setQuizMessage(isCurrentTimerActive
          ? `Chính xác! (${elapsed.toFixed(1)}s · Đã tự động lưu: ${ratingLabel})`
          : `Chính xác! (Đã tự động lưu: ${ratingLabel})`);
        setQuizSaving(true);
        try {
          const source = quizMode === 'DUE' ? 'TEST' : quizMode;
          await recordReview(currentQuestion.entry, calculatedRating, source, responseMs);
        } catch (saveError) {
          setError(`Không lưu được lượt ôn: ${saveError.message}`);
        } finally {
          setQuizSaving(false);
        }
      } else {
        setQuizMessage(isCurrentTimerActive
          ? `Chính xác! (${elapsed.toFixed(1)}s · Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để xác nhận)`
          : `Chính xác! (Gợi ý: ${ratingLabel} — Bấm 1-4 hoặc Enter để xác nhận)`);
      }
    }
  }

  async function rateQuiz(rating) {
    if (quizSaving || !currentQuestion) return;
    setQuizSaving(true);
    try {
      const source = quizMode === 'DUE' ? 'TEST' : quizMode;
      const elapsed = questionStartTime ? Math.max(0.1, (Date.now() - questionStartTime) / 1000) : 1;
      await recordReview(currentQuestion.entry, rating, source, Math.round(elapsed * 1000));
      advanceQuizQuestion();
    } catch (saveError) {
      setError(`Không lưu được lượt ôn: ${saveError.message}`);
    } finally {
      setQuizSaving(false);
    }
  }

  function advanceQuizQuestion() {
    setQuizSession((session) => session ? removeCurrentQuestion(session) : session);
    setQuizStatus(null);
    setQuizSelectedOptionId(null);
    setQuizMessage('');
    setAutoRating(null);
    setQuizTypedInput('');
    setTypedFeedback(null);
    setQuestionStartTime(Date.now());
    setQuestionTimeLeft(timeLimit);
  }

  function endQuizSession() {
    if (quizStatus === 'wrong') {
      setQuizSession((session) => session ? removeCurrentQuestion(session) : session);
    }
    setQuizDone(true);
    setQuizStatus(null);
    setQuizSelectedOptionId(null);
    setQuizMessage('');
  }

  async function handleConfirmEndSession() {
    if (await askConfirmation('Kết thúc phiên hiện tại? Kết quả các câu đã làm vẫn được lưu.', 'Kết thúc phiên', 'Kết thúc phiên học')) {
      endQuizSession();
    }
  }

  function promptText(entry, kMode = testKanjiMode) {
    return mode === 'jp-vi' ? renderTestJp(entry, kMode) : entry.vi;
  }

  function optionText(entry, kMode = testKanjiMode) {
    return mode === 'jp-vi' ? entry.vi : renderTestJp(entry, kMode);
  }

  function renderRatings(onRate, disabled = false, includeAgain = true) {
    return (
      <RatingToolbar
        onRate={onRate}
        disabled={disabled}
        includeAgain={includeAgain}
        autoRating={autoRating}
        autoRateByResponseTime={autoRateByResponseTime}
      />
    );
  }

  const studyTab = ['flashcards', 'quiz', 'review'].includes(tab);
  const sessionActive = Boolean(quizSession && !quizDone);
  const otherDialogOpen = Boolean(isBackupModalOpen || confirmation);
  const editor = isModalOpen ? <VocabularyEditor key={editorKey} card={editingCard} cards={entries}
    requestRef={editorRequestRef} modal={isModalOpen} suspended={otherDialogOpen} onSave={saveVocabulary} onClose={() => setIsModalOpen(false)} onSpeak={speakJapanese}
    onSaved={(card, keepAdding) => setNotice({ message: keepAdding ? 'Đã lưu từ. Bạn có thể thêm từ tiếp theo.' : 'Đã lưu từ vựng.' })}/> : null;

  function navigate(section) {
    const go = () => setTab(section === 'study' ? (sessionActive ? quizMode === 'DUE' ? 'review' : 'quiz' : 'flashcards') : section);
    if (isModalOpen) editorRequestRef.current?.(() => { setIsModalOpen(false); go(); });
    else go();
  }

  const availableQuizChoices = new Set(quizAvailablePool.map(card => optionKey(card, mode))).size >= 5;
  const canStartQuiz = quizAvailablePool.length > 0 && (quizQuestionType === 'typed' || availableQuizChoices) && (tab !== 'review' || quizAvailableDue > 0);

  return (
    <div className="app">
      <div className="jp-paper-grain jp-motif" aria-hidden="true" />
      <div inert={otherDialogOpen || isModalOpen}>
        <AppHeader section={studyTab ? 'study' : tab} onNavigate={navigate} sessionActive={sessionActive} dueCount={dueCount} theme={theme} onToggleTheme={() => setTheme(t => (t === 'sumi' ? 'washi' : 'sumi'))}/>
      </div>
      <main id="app-main" className={`app-main ${studyTab ? 'study-page' : ''}`} inert={otherDialogOpen || isModalOpen}>
      {studyTab && <div className="study-page-heading"><div><span className="eyebrow">Học và ghi nhớ</span><h1>Học tập</h1></div><div className="study-summary"><b>{entries.length}</b> từ trong phạm vi <span>·</span> <b>{dueCount}</b> đến hạn</div></div>}
      {studyTab && <div className="study-navigation">
        <nav className="tabs" aria-label="Hình thức học">
          <button className={tab === 'flashcards' ? 'active' : ''} aria-current={tab === 'flashcards' ? 'page' : undefined} onClick={() => setTab('flashcards')}>Flashcards</button>
          <button disabled={loading || busy || Boolean(sessionActive && quizMode !== 'TEST')} className={tab === 'quiz' ? 'active' : ''} aria-current={tab === 'quiz' ? 'page' : undefined} onClick={() => openQuizSetup('TEST')}>Kiểm tra</button>
          <button disabled={loading || busy || Boolean(sessionActive && quizMode !== 'DUE')} className={tab === 'review' ? 'active' : ''} aria-current={tab === 'review' ? 'page' : undefined} onClick={() => openQuizSetup('DUE')}>Ôn đến hạn <span>{dueCount}</span></button>
        </nav>
        <div className="study-context"><label htmlFor="deck-select" className="sr-only">Bộ học</label><select id="deck-select" value={selectedDeckId} disabled={busy || loading || sessionActive} onChange={event => selectDeck(event.target.value)}><option value="all">Tất cả bộ</option>{decks.map(deck => <option key={deck.id} value={deck.id}>{deck.title} · {deck.cardCount} từ</option>)}</select><label htmlFor="direction-select" className="sr-only">Chiều học</label><select id="direction-select" value={mode} disabled={sessionActive || busy || loading} onChange={async event => {
          const direction = event.target.value; setMode(direction);
          try { await loadCards(selectedDeckId, direction); await updateQuizSetupPool(selectedDeckId, includeCustom, direction); }
          catch (error) { setError(error.message); }
        }}><option value="jp-vi">Nhật → Việt</option><option value="vi-jp">Việt → Nhật</option></select></div>
      </div>}
      {notice && <div className="workspace-notice" role="status"><Icon name="check" size={17}/><span>{notice.message}</span><button type="button" className="icon-button" aria-label="Ẩn thông báo" onClick={() => setNotice(null)}><Icon name="close" size={16}/></button></div>}
      {error && <div className="feedback bad" role="alert">{error}</div>}
      {sessionActive && !['quiz', 'review'].includes(tab) && <div className="session-return"><span>Phiên học đang tạm dừng · thời gian trả lời được giữ lại</span><button type="button" className="text-button" onClick={() => navigate('study')}>Tiếp tục phiên học <Icon name="arrow" size={15}/></button></div>}
      {loading && <section className="loading-workspace" aria-busy="true" aria-label="Đang tải bộ từ và tiến độ"><div className="skeleton skeleton-title"/><div className="skeleton"/><div className="skeleton"/><div className="skeleton"/><span role="status">Đang tải bộ từ và tiến độ…</span></section>}

      <ExamWorkspace active={tab === 'exams'}/>
      {tab === 'grammar' && <GrammarLearningWorkspace/>}
      {tab === 'bunpro' && <BunproWorkspace/>}

      {!loading && tab === 'settings' && <SettingsPanel sessionActive={sessionActive} theme={theme} onChangeTheme={v => setTheme(v === 'sumi' ? 'sumi' : 'washi')} nihonMotifs={nihonMotifs} onToggleNihonMotifs={setNihonMotifs} preferences={{ kanjiMode: testKanjiMode, romajiMode, studyMode, questionType: quizQuestionType, autoRate: autoRateByResponseTime, fontSize: flashcardFontSize, againDelaySeconds }}
        onBackup={openBackup} onChange={(key, value) => {
          if (key === 'kanjiMode') handleSetTestKanjiMode(value);
          if (key === 'romajiMode') handleSetRomajiMode(value);
          if (key === 'studyMode') handleSetStudyMode(value);
          if (key === 'questionType') handleSetQuizQuestionType(value);
          if (key === 'autoRate') { setAutoRateByResponseTime(value); try { localStorage.setItem('marugoto_auto_rate', String(value)); } catch {} }
          if (key === 'fontSize') { setFlashcardFontSize(value); try { localStorage.setItem('marugoto_flashcard_font_size', String(value)); } catch {} }
          if (key === 'againDelaySeconds') setAgainDelaySeconds(value);
        }}/>}

      {!loading && tab === 'flashcards' && current && (
        <section className={`panel flashcard-panel ${showFlashcardDisplay ? 'show-display' : ''}`}>
          <div className="toolbar flashcard-toolbar">
            <div className="flashcard-toolbar-left">
              <span className="card-counter-badge">{index + 1} / {entries.length}</span>
              <span className="deck-tag-label" title={current.deckTitle}>{current.deckTitle}</span>
              {isCardLeech(current) && (
                <span className="leech-indicator-badge" title="Từ khó: đã trả lời sai ≥3 lần hoặc tỷ lệ quên cao">Từ khó</span>
              )}
              <button
                type="button"
                className="backup-btn"
                style={{
                  padding: '4px 10px',
                  fontSize: '12.5px',
                  background: flashcardLeechOnly ? '#fee2e2' : undefined,
                  borderColor: flashcardLeechOnly ? '#ef4444' : undefined,
                  color: flashcardLeechOnly ? '#b91c1c' : undefined,
                  fontWeight: flashcardLeechOnly ? '700' : '500',
                }}
                onClick={async () => {
                  const next = !flashcardLeechOnly;
                  setFlashcardLeechOnly(next);
                  await loadCards(selectedDeckId, mode, next);
                }}
                title={flashcardLeechOnly ? 'Đang lọc từ khó. Bấm để hiển thị tất cả thẻ.' : 'Bấm để chỉ luyện các từ khó / hay sai.'}
              >
                {flashcardLeechOnly ? 'Từ khó (Bật)' : 'Lọc từ khó'}
              </button>
            </div>

            <button type="button" className="button-secondary display-preferences-toggle" aria-expanded={showFlashcardDisplay} onClick={() => setShowFlashcardDisplay(value => !value)}>Tùy chọn hiển thị</button>
            <div className={`flashcard-toolbar-center ${showFlashcardDisplay ? 'is-open' : ''}`}>
              <div className="quiz-kanji-segmented-group" title="Chế độ hiển thị chữ Hán">
                <button
                  type="button"
                  className={`kanji-seg-pill ${testKanjiMode === 'ruby' ? 'active' : ''}`}
                  onClick={() => handleSetTestKanjiMode('ruby')}
                  title="Hán tự kèm Furigana"
                >
                  Furigana
                </button>
                <button
                  type="button"
                  className={`kanji-seg-pill ${testKanjiMode === 'kanji-only' ? 'active' : ''}`}
                  onClick={() => handleSetTestKanjiMode('kanji-only')}
                  title="Chỉ Chữ Hán (Only Kanji)"
                >
                  Only Kanji
                </button>
                <button
                  type="button"
                  className={`kanji-seg-pill ${testKanjiMode === 'kana-only' ? 'active' : ''}`}
                  onClick={() => handleSetTestKanjiMode('kana-only')}
                  title="Tắt Chữ Hán (Chỉ Kana)"
                >
                  Chỉ Kana
                </button>
              </div>

              <div className="romaji-segmented-group" title="Chế độ hiển thị Romaji">
                <button
                  type="button"
                  className={`romaji-seg-pill ${romajiMode === 'always' ? 'active' : ''}`}
                  onClick={() => handleSetRomajiMode('always')}
                  title="Luôn hiển thị phiên âm Romaji"
                >
                  Romaji: Hiện
                </button>
                <button
                  type="button"
                  className={`romaji-seg-pill ${romajiMode === 'reveal' ? 'active' : ''}`}
                  onClick={() => handleSetRomajiMode('reveal')}
                  title="Chỉ hiện Romaji khi lật thẻ hoặc trả lời"
                >
                  Khi lật thẻ
                </button>
                <button
                  type="button"
                  className={`romaji-seg-pill ${romajiMode === 'never' ? 'active' : ''}`}
                  onClick={() => handleSetRomajiMode('never')}
                  title="Tắt Romaji hoàn toàn"
                >
                  Tắt Romaji
                </button>
              </div>
            </div>

            <div className="flashcard-toolbar-right">
              <div className="study-mode-segmented-group" title="Hình thức học Flashcard">
                <button
                  type="button"
                  className={`study-mode-pill ${studyMode === 'flip' ? 'active' : ''}`}
                  onClick={() => handleSetStudyMode('flip')}
                  title="Thẻ lật truyền thống"
                >
                  Thẻ lật
                </button>
                <button
                  type="button"
                  className={`study-mode-pill ${studyMode === 'test' ? 'active' : ''}`}
                  onClick={() => handleSetStudyMode('test')}
                  title="Trắc nghiệm 1 trong 5"
                >
                  Trắc nghiệm
                </button>
                <button
                  type="button"
                  className={`study-mode-pill ${studyMode === 'typed' ? 'active' : ''}`}
                  onClick={() => handleSetStudyMode('typed')}
                  title="Gõ câu trả lời trực tiếp (Typed Recall)"
                >
                  Gõ từ
                </button>
              </div>

              <div className="font-size-control-group" title="Điều chỉnh cỡ chữ Flashcard (28px - 68px)">
                <button
                  type="button"
                  className="font-size-btn"
                  disabled={flashcardFontSize <= 28}
                  onClick={() => handleAdjustFontSize(-4)}
                  title="Giảm cỡ chữ (A-)"
                  aria-label="Giảm cỡ chữ"
                >
                  A−
                </button>
                <span
                  className="font-size-display-pill"
                  onClick={handleResetFontSize}
                  title="Cỡ chữ hiện tại. Bấm để khôi phục mặc định (46px)"
                >
                  {flashcardFontSize}px
                </span>
                <button
                  type="button"
                  className="font-size-btn"
                  disabled={flashcardFontSize >= 68}
                  onClick={() => handleAdjustFontSize(4)}
                  title="Tăng cỡ chữ (A+)"
                  aria-label="Tăng cỡ chữ"
                >
                  A+
                </button>
              </div>
            </div>
          </div>

          <div
            className="card flashcard-main-card"
            tabIndex={0}
            role="button"
            onClick={() => {
              if (flashcardStatus || cardSaving) return;
              setRevealed((value) => !value);
              setFlashcardMessage('');
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === ' ' || e.key === 'Enter') {
                if (flashcardStatus || cardSaving) return;
                e.preventDefault();
                setRevealed((value) => !value);
              }
            }}
          >
            <div className="label">{mode === 'jp-vi' ? 'Tiếng Nhật' : 'Nghĩa tiếng Việt'}</div>
            <div
              className="term flashcard-term"
              style={{ fontSize: `${flashcardFontSize}px` }}
            >
              {mode === 'jp-vi' ? renderFlashcardJp(current, testKanjiMode, flashcardFontSize) : current.vi}
            </div>

            {mode === 'jp-vi' && romajiMode === 'always' && current.romaji && (
              <div className="flashcard-front-romaji">{current.romaji}</div>
            )}

            {mode === 'jp-vi' && (
              <button
                type="button"
                className="flashcard-speak-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  speakJapanese(current.jp);
                }}
                title="Phát âm từ này (Audio)"
                aria-label="Phát âm tiếng Nhật"
              >
                <Icon name="audio" size={22}/>
              </button>
            )}

            {!revealed ? (
              <div className="tap">Bấm hoặc nhấn Phím cách để lật thẻ</div>
            ) : (
              <div className="answer flashcard-answer">
                <div className="answer-label">{mode === 'jp-vi' ? 'Nghĩa tiếng Việt' : 'Tiếng Nhật'}</div>
                <div
                  className="answer-text"
                  style={{
                    fontSize: mode === 'vi-jp'
                      ? `${flashcardFontSize}px`
                      : `${Math.max(22, Math.round(flashcardFontSize * 0.65))}px`,
                  }}
                >
                  {mode === 'jp-vi' ? current.vi : renderFlashcardJp(current, testKanjiMode, flashcardFontSize)}
                </div>
                {current.romaji && romajiMode !== 'never' && (
                  <small
                    className="answer-romaji"
                    style={{ fontSize: `${Math.max(13, Math.round(flashcardFontSize * 0.34))}px` }}
                  >
                    {current.romaji}
                  </small>
                )}
                {mode === 'vi-jp' && (
                  <button
                    type="button"
                    className="flashcard-speak-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      speakJapanese(current.jp);
                    }}
                    title="Phát âm từ này (Audio)"
                    aria-label="Phát âm tiếng Nhật"
                  >
                    <Icon name="audio" size={22}/>
                  </button>
                )}
              </div>
            )}
          </div>

          {studyMode === 'test' && (
            <div className="manual-test">
              <h3>Recall trực tiếp · chọn 1 trong 5</h3>
              {!hasFiveChoices ? <p>Cần ít nhất 5 đáp án khác nhau theo chiều học này để tạo đủ lựa chọn.</p> : !revealed && (
                <div className="options">
                  {flashcardOptions.map((option) => {
                    const isCorrect = option.id === current.id;
                    const isSelectedWrong = flashcardStatus === 'wrong' && option.id === flashcardSelectedId;
                    const optClass = flashcardStatus
                      ? isCorrect
                        ? 'correct-option'
                        : isSelectedWrong
                          ? 'wrong-option'
                          : ''
                      : '';
                    return (
                      <button
                        disabled={Boolean(flashcardStatus) || cardSaving}
                        className={optClass}
                        key={option.id}
                        onClick={() => chooseFlashcardOption(option)}
                      >
                        {optionText(option)}
                      </button>
                    );
                  })}
                </div>
              )}
              {flashcardMessage && <div className={`feedback ${flashcardStatus === 'correct' ? 'ok' : 'bad'}`}>{flashcardMessage}</div>}
              {flashcardStatus === 'correct' && renderRatings(rateFlashcard, cardSaving, false)}
              {flashcardStatus === 'wrong' && <button className="primary next-button" disabled={cardSaving} onClick={advanceCard}>Tiếp theo</button>}
            </div>
          )}

          {studyMode === 'typed' && (
            <div className="typed-recall-section">
              <div className="typed-recall-header">
                <span className="typed-recall-title">Gõ câu trả lời (Typed Recall)</span>
                {mode === 'vi-jp' && (
                  <label className="typed-convert-toggle">
                    <input
                      type="checkbox"
                      checked={autoConvertRomaji}
                      onChange={(e) => {
                        setAutoConvertRomaji(e.target.checked);
                        try { localStorage.setItem('marugoto_auto_convert_romaji', String(e.target.checked)); } catch {}
                      }}
                    />
                    <span>Chuyển Romaji ➔ Hiragana</span>
                  </label>
                )}
              </div>
              <form onSubmit={submitFlashcardTypedAnswer} className="typed-input-wrapper">
                <input
                  ref={typedInputRef}
                  type="text"
                  className={`typed-input-box ${flashcardStatus === 'correct' ? 'correct' : flashcardStatus === 'wrong' ? 'wrong' : ''}`}
                  placeholder={mode === 'jp-vi' ? 'Nhập nghĩa tiếng Việt...' : 'Nhập tiếng Nhật (hoặc gõ Romaji)...'}
                  value={typedInput}
                  disabled={Boolean(flashcardStatus) || cardSaving}
                  autoFocus
                  onChange={(e) => {
                    let val = e.target.value;
                    if (mode === 'vi-jp' && autoConvertRomaji) {
                      val = romajiToHiragana(val, { isFinal: false });
                    }
                    setTypedInput(val);
                  }}
                />
                <button
                  type="submit"
                  className="typed-submit-btn"
                  disabled={Boolean(flashcardStatus) || cardSaving || !typedInput.trim()}
                >
                  Kiểm tra ↵
                </button>
              </form>

              {mode === 'vi-jp' && typedInput && !flashcardStatus && (
                <div className="typed-hint-bar">
                  <span>Đang nhập:</span>
                  <span className="typed-preview-badge">{romajiToHiragana(typedInput, { isFinal: true })}</span>
                </div>
              )}

              {typedFeedback && (
                <div className={`typed-diff-feedback ${typedFeedback.isCorrect ? 'correct' : 'wrong'}`}>
                  {typedFeedback.isCorrect ? (
                    <div>✓ Chính xác! Bạn đã nhớ từ này.</div>
                  ) : (
                    <div>
                      <div>✗ Chưa đúng: <span className="user-answer">{typedInput}</span></div>
                      <span className="expected-answer">Đáp án đúng: {mode === 'jp-vi' ? current.vi : current.jp}</span>
                    </div>
                  )}
                </div>
              )}

              {flashcardMessage && <div className={`feedback ${flashcardStatus === 'correct' ? 'ok' : 'bad'}`}>{flashcardMessage}</div>}
              {flashcardStatus === 'correct' && renderRatings(rateFlashcard, cardSaving, false)}
              {flashcardStatus === 'wrong' && (
                <button className="primary next-button" disabled={cardSaving} onClick={advanceCard}>
                  Tiếp theo (Phím Space/Enter)
                </button>
              )}
            </div>
          )}

          {studyMode === 'flip' && revealed && !flashcardStatus && (
            <div className="actions">{renderRatings(rateFlashcard, cardSaving)}</div>
          )}
        </section>
      )}

      {!loading && (tab === 'quiz' || tab === 'review') && (
        <section className={`panel ${quizSession && !quizDone ? 'quiz-active-panel' : ''}`}>
          {!quizSession && !quizDone && (
            <>
              <h2>{tab === 'review' ? 'Ôn tập thẻ đến hạn' : 'Tạo bài kiểm tra (Test)'}</h2>
              <div className="setup-scope-badge">
                Phạm vi: <b>{selectedDeckId === 'all' ? 'Tất cả các bộ' : selectedDeckId === 'custom' ? 'Từ vựng tùy chỉnh' : (decks.find((d) => d.id === selectedDeckId)?.title || selectedDeckId)}</b>
                {' · '}<b>{quizAvailableDue || dueCount}</b> thẻ đến hạn {tab === 'quiz' && `(tổng cộng ${quizAvailablePool.length || entries.length} thẻ)`}
              </div>

              <div className="setup-options-container">
                {selectedDeckId !== 'custom' && (
                  <div className="setup-option-card">
                    <label className="setup-option-label" htmlFor="include-custom-toggle">
                      <div className="option-text-group">
                        <span className="option-title">Bao gồm từ vựng tùy chỉnh (Custom)</span>
                        <span className="option-desc">Gộp cả các từ vựng bạn tự tạo vào bài ôn tập này</span>
                      </div>
                      <input
                        id="include-custom-toggle"
                        type="checkbox"
                        className="toggle-switch"
                        checked={includeCustom}
                        onChange={(e) => setIncludeCustom(e.target.checked)}
                      />
                    </label>
                  </div>
                )}

                <div className="setup-option-card">
                  <label className="setup-option-label" htmlFor="quiz-leech-only-toggle">
                    <div className="option-text-group">
                      <span className="option-title">Chỉ luyện các từ khó / hay sai (Leech cards)</span>
                      <span className="option-desc">Lọc riêng các từ bạn đã trả lời sai ≥ 3 lần hoặc có tỷ lệ quên cao để luyện tập chuyên sâu</span>
                    </div>
                    <input
                      id="quiz-leech-only-toggle"
                      type="checkbox"
                      className="toggle-switch"
                      checked={quizLeechOnly}
                      onChange={(e) => {
                        const val = e.target.checked;
                        setQuizLeechOnly(val);
                        updateQuizSetupPool(selectedDeckId, includeCustom, mode, val);
                      }}
                    />
                  </label>
                </div>

                <div className="setup-option-card">
                  <div className="option-text-group" style={{ marginBottom: '10px' }}>
                    <span className="option-title">Hình thức trả lời</span>
                    <span className="option-desc">Chọn làm bài bằng trắc nghiệm hoặc tự gõ câu trả lời (Typed Recall)</span>
                  </div>
                  <div className="study-mode-segmented-group">
                    <button
                      type="button"
                      className={`study-mode-pill ${quizQuestionType === 'multiple_choice' ? 'active' : ''}`}
                      onClick={() => handleSetQuizQuestionType('multiple_choice')}
                    >
                      Trắc nghiệm (1 trong 5)
                    </button>
                    <button
                      type="button"
                      className={`study-mode-pill ${quizQuestionType === 'typed' ? 'active' : ''}`}
                      onClick={() => handleSetQuizQuestionType('typed')}
                    >
                      Tự gõ câu trả lời
                    </button>
                  </div>
                </div>

              </div>
              <AgainDelayControl seconds={againDelaySeconds} onChange={setAgainDelaySeconds} />
              <details className="advanced-study-settings">
                <summary>Hiển thị, thời gian và đánh giá <span>{hasTimer ? `${timeLimit} giây / câu` : 'Không giới hạn thời gian'} · {testKanjiMode === 'ruby' ? 'Furigana' : testKanjiMode === 'kanji-only' ? 'Chỉ Kanji' : 'Chỉ Kana'}</span></summary>
                <div className="setup-options-container">
                <div className="setup-option-card">
                  <div className="option-text-group" style={{ marginBottom: '10px' }}>
                    <span className="option-title">Chế độ hiển thị Romaji</span>
                    <span className="option-desc">Tùy chọn hiển thị phiên âm Romaji trong bài kiểm tra</span>
                  </div>
                  <div className="romaji-segmented-group">
                    <button
                      type="button"
                      className={`romaji-seg-pill ${romajiMode === 'always' ? 'active' : ''}`}
                      onClick={() => handleSetRomajiMode('always')}
                    >
                      Luôn hiện
                    </button>
                    <button
                      type="button"
                      className={`romaji-seg-pill ${romajiMode === 'reveal' ? 'active' : ''}`}
                      onClick={() => handleSetRomajiMode('reveal')}
                    >
                      Chỉ khi trả lời
                    </button>
                    <button
                      type="button"
                      className={`romaji-seg-pill ${romajiMode === 'never' ? 'active' : ''}`}
                      onClick={() => handleSetRomajiMode('never')}
                    >
                      Tắt Romaji
                    </button>
                  </div>
                </div>

                <div className="setup-option-card">
                  <div className="option-text-group" style={{ marginBottom: '10px' }}>
                    <span className="option-title">Chế độ hiển thị Chữ Hán (Kanji)</span>
                    <span className="option-desc">Tùy chọn hiển thị chữ Hán, Furigana hoặc chế độ thử thách Only Kanji trong bài test</span>
                  </div>
                  <div className="kanji-mode-toggle-group">
                    <button
                      type="button"
                      className={`kanji-mode-pill ${testKanjiMode === 'ruby' ? 'active' : ''}`}
                      onClick={() => handleSetTestKanjiMode('ruby')}
                      title="Hiển thị Chữ Hán kèm cách đọc Furigana phía trên"
                    >
                      <span className="pill-title">Hán tự + Furigana</span>
                      <span className="pill-sub">Chữ Hán kèm phiên âm</span>
                    </button>
                    <button
                      type="button"
                      className={`kanji-mode-pill ${testKanjiMode === 'kanji-only' ? 'active' : ''}`}
                      onClick={() => handleSetTestKanjiMode('kanji-only')}
                      title="Chỉ hiển thị Chữ Hán, ẩn hoàn toàn phiên âm để kiểm tra nhớ mặt chữ"
                    >
                      <span className="pill-title">Chỉ Chữ Hán (Only Kanji)</span>
                      <span className="pill-sub">Ẩn cách đọc (Thử thách)</span>
                    </button>
                    <button
                      type="button"
                      className={`kanji-mode-pill ${testKanjiMode === 'kana-only' ? 'active' : ''}`}
                      onClick={() => handleSetTestKanjiMode('kana-only')}
                      title="Tắt chữ Hán, chỉ hiển thị cách đọc Kana thuần túy"
                    >
                      <span className="pill-title">Tắt Chữ Hán (Chỉ Kana)</span>
                      <span className="pill-sub">Thuần Hiragana / Katakana</span>
                    </button>
                  </div>
                </div>

                <div className={`setup-option-card ${hasTimer ? 'active-group' : ''}`}>
                  <label className="setup-option-label" htmlFor="has-timer-toggle">
                    <div className="option-text-group">
                      <span className="option-title">Giới hạn thời gian mỗi từ (Đánh giá FSRS tự động)</span>
                      <span className="option-desc">Tự động chấm mức Dễ / Vừa / Khó dựa trên tốc độ phản xạ của bạn</span>
                    </div>
                    <input
                      id="has-timer-toggle"
                      type="checkbox"
                      className="toggle-switch"
                      checked={hasTimer}
                      onChange={(e) => setHasTimer(e.target.checked)}
                    />
                  </label>

                  {hasTimer && (
                    <div className="timer-config-panel">
                      <div className="slider-header-row">
                        <span className="slider-label">Thời gian làm mỗi câu:</span>
                        <span className="slider-badge">{timeLimit} giây</span>
                      </div>
                      <input
                        type="range"
                        min="3"
                        max="30"
                        step="1"
                        value={timeLimit}
                        onChange={(e) => setTimeLimit(Number(e.target.value))}
                        className="timer-slider"
                      />
                      <div className="slider-ticks">
                        <span>3s (Nhanh)</span>
                        <span>10s (Chuẩn)</span>
                        <span>20s</span>
                        <span>30s (Thong thả)</span>
                      </div>

                      <div className="rating-rules-grid">
                        <div className="rule-pill easy">
                          <span className="rule-badge">Easy</span>
                          <span className="rule-text">≤ 30% (≤ 3.5s)</span>
                        </div>
                        <div className="rule-pill good">
                          <span className="rule-badge">Good</span>
                          <span className="rule-text">30% – 75%</span>
                        </div>
                        <div className="rule-pill hard">
                          <span className="rule-badge">Hard</span>
                          <span className="rule-text">&gt; 75%</span>
                        </div>
                        <div className="rule-pill again">
                          <span className="rule-badge">Again</span>
                          <span className="rule-text">Hết giờ</span>
                        </div>
                      </div>

                      <div className="try-again-sub-option">
                        <label className="setup-option-label" htmlFor="auto-rate-toggle">
                          <div className="option-text-group">
                            <span className="option-sub-title">Tự động chọn mức nhớ theo phản xạ (Mặc định: Bật)</span>
                            <span className="option-desc">Tự động lưu Easy/Good/Hard theo thời gian làm bài để học nhanh. Tắt để xác nhận thủ công hoặc dùng phím 1-4</span>
                          </div>
                          <input
                            id="auto-rate-toggle"
                            type="checkbox"
                            className="toggle-switch small-switch"
                            checked={autoRateByResponseTime}
                            onChange={(e) => {
                              setAutoRateByResponseTime(e.target.checked);
                              try {
                                localStorage.setItem('marugoto_auto_rate', e.target.checked ? 'true' : 'false');
                              } catch {}
                            }}
                          />
                        </label>
                      </div>

                      <div className="try-again-sub-option">
                        <label className="setup-option-label" htmlFor="disable-repeat-toggle">
                          <div className="option-text-group">
                            <span className="option-sub-title">Tắt timeout khi gặp từ cần Try Again</span>
                            <span className="option-desc">Không đếm ngược khi làm lại từ vừa sai để bạn có thời gian suy nghĩ kỹ hơn</span>
                          </div>
                          <input
                            id="disable-repeat-toggle"
                            type="checkbox"
                            className="toggle-switch small-switch"
                            checked={disableRepeatTimeout}
                            onChange={(e) => setDisableRepeatTimeout(e.target.checked)}
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              </details>
              {!canStartQuiz && <div className="setup-availability" role="status">{!quizAvailablePool.length ? 'Không có từ phù hợp trong phạm vi này. Thử đổi bộ hoặc tắt lọc từ khó.' : tab === 'review' && !quizAvailableDue ? 'Không có từ đến hạn ôn trong phạm vi đã chọn.' : 'Trắc nghiệm cần 5 đáp án khác nhau. Chọn Tự gõ từ để học bộ nhỏ.'}</div>}
              <div className="setup-footer-bar">
                <div className="count-selection-group">
                  <label htmlFor="quiz-count-input" className="count-label">Số câu hỏi:</label>
                  <input
                    id="quiz-count-input"
                    className="count-input"
                    type="number"
                    min="1"
                    max={Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length))}
                    value={quizCount}
                    onChange={(event) => setQuizCount(event.target.value)}
                    onBlur={() => {
                      const maxLimit = Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length));
                      const requested = Math.floor(Number(quizCount)) || 10;
                      setQuizCount(String(Math.max(1, Math.min(requested, maxLimit))));
                    }}
                  />
                  <div className="quick-count-chips">
                    {[5, 10, 20].filter((n) => n < Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length))).map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`chip-btn ${Number(quizCount) === n ? 'active' : ''}`}
                        onClick={() => setQuizCount(String(n))}
                      >
                        {n} câu
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`chip-btn ${Number(quizCount) === Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length)) ? 'active' : ''}`}
                      onClick={() => setQuizCount(String(Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length))))}
                    >
                      Tất cả ({Math.max(1, tab === 'review' ? (quizAvailableDue || dueCount) : (quizAvailablePool.length || entries.length))})
                    </button>
                  </div>
                </div>

                <button
                  className="primary start-btn"
                  disabled={busy || !canStartQuiz}
                  onClick={() => startQuiz(tab === 'review' ? 'DUE' : 'TEST')}
                >
                  {busy ? 'Đang chuẩn bị…' : tab === 'review' ? 'Bắt đầu ôn tập →' : 'Bắt đầu kiểm tra →'}
                </button>
              </div>
            </>
          )}

          {currentQuestion && !quizDone && (
            <div className="quiz-session-wrapper">
              <div className="quiz-top-bar">
                <button
                  type="button"
                  className="quiz-exit-action-btn"
                  disabled={quizSaving}
                  onClick={handleConfirmEndSession}
                  title="Dừng phiên làm bài và xem kết quả hiện tại"
                >
                  <span className="exit-icon">✕</span>
                  <span className="exit-label">Kết thúc</span>
                </button>

                <div className="quiz-progress-display">
                  <div className="quiz-badge-wrap">
                    {currentQuestion.repeat ? (
                      <span className="quiz-repeat-badge">Ôn lại thẻ sai</span>
                    ) : (
                      <span className="quiz-step-badge">
                        Câu <b>{quizInitialCompleted + (Object.hasOwn(quizSession.firstAttempts, currentQuestion.entry.id) ? 0 : 1)}</b> / {quizInitialCount}
                      </span>
                    )}
                    <span className="quiz-deck-badge" title={currentQuestion.entry.deckTitle}>
                      {currentQuestion.entry.deckTitle}
                    </span>
                  </div>
                </div>

                <div className="quiz-kanji-segmented-group" title="Chế độ hiển thị chữ Hán">
                  <button
                    type="button"
                    className={`kanji-seg-pill ${testKanjiMode === 'ruby' ? 'active' : ''}`}
                    onClick={() => handleSetTestKanjiMode('ruby')}
                    title="Hiển thị Chữ Hán kèm Furigana"
                  >
                    Furigana
                  </button>
                  <button
                    type="button"
                    className={`kanji-seg-pill ${testKanjiMode === 'kanji-only' ? 'active' : ''}`}
                    onClick={() => handleSetTestKanjiMode('kanji-only')}
                    title="Chỉ Chữ Hán (Only Kanji) - Ẩn phiên âm"
                  >
                    Only Kanji
                  </button>
                  <button
                    type="button"
                    className={`kanji-seg-pill ${testKanjiMode === 'kana-only' ? 'active' : ''}`}
                    onClick={() => handleSetTestKanjiMode('kana-only')}
                    title="Tắt Chữ Hán (Chỉ Kana)"
                  >
                    Chỉ Kana
                  </button>
                </div>
              </div>

              {hasTimer && !quizStatus && (
                isCurrentTimerActive ? (
                  <div className="quiz-timer-container" aria-label="Thời gian còn lại">
                    <div className="quiz-timer-track">
                      <div
                        className={`quiz-timer-bar ${
                          questionTimeLeft / timeLimit > 0.65 ? 'timer-easy' : questionTimeLeft / timeLimit > 0.25 ? 'timer-good' : 'timer-hard'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, (questionTimeLeft / timeLimit) * 100))}%` }}
                      />
                    </div>
                    <div className="quiz-timer-meta">
                      <span className="quiz-timer-readout">
                        <b>{questionTimeLeft.toFixed(1)}s</b> / {timeLimit}s
                      </span>
                      {currentQuestion.repeat && (
                        <button
                          type="button"
                          className="quiz-timer-pause-btn"
                          onClick={() => setDisableRepeatTimeout(true)}
                          title="Tắt timeout cho câu ôn lại này"
                        >
                          Tắt tính giờ cho câu này
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="quiz-timer-paused-notice">
                    <span><b>Chế độ ôn lại:</b> Đã tắt đếm ngược thời gian để bạn suy nghĩ kỹ hơn</span>
                    <button
                      type="button"
                      className="quiz-timer-pause-btn"
                      onClick={() => {
                        setDisableRepeatTimeout(false);
                        setQuestionStartTime(Date.now());
                        setQuestionTimeLeft(timeLimit);
                      }}
                      title="Bật tính giờ cho câu này"
                    >
                      Bật lại tính giờ
                    </button>
                  </div>
                )
              )}

              {mode === 'jp-vi' ? (() => {
                const promptDetails = resolveCardKanjiDetails(currentQuestion.entry);
                return (
                  <div className="quiz-card-hero" lang="ja">
                    {/* Large authentic Kanji */}
                    {promptDetails.hasKanji && testKanjiMode !== 'kana-only' && (
                      <div className="quiz-kanji-headline jp-text">
                        {promptDetails.kanji}
                      </div>
                    )}

                    {/* Clearly separated Kana reading */}
                    {(testKanjiMode === 'ruby' || testKanjiMode === 'kana-only' || !promptDetails.hasKanji) && (
                      <div className={`quiz-kana-pill jp-text ${promptDetails.hasKanji && testKanjiMode !== 'kana-only' ? 'with-kanji' : 'only-kana'}`}>
                        {promptDetails.hasKanji && testKanjiMode !== 'kana-only' ? `（${promptDetails.reading}）` : promptDetails.reading}
                      </div>
                    )}

                    {/* Subtle helper actions row */}
                    <div className="quiz-prompt-toolbar" lang="vi">
                      {promptDetails.isFromCard && (
                        <button
                          type="button"
                          className="quiz-tool-btn danger"
                          onClick={() => handleRejectKanji(currentQuestion.entry)}
                          title="Gỡ bỏ chữ Hán này khỏi cơ sở dữ liệu và chuyển về thuần Kana để tránh nhầm lẫn"
                        >
                          ✕ Gỡ Hán tự
                        </button>
                      )}

                      {promptDetails.isSuggested && (
                        <button
                          type="button"
                          className="quiz-tool-btn success"
                          onClick={() => handleSaveSuggestedKanji(currentQuestion.entry, promptDetails.kanji, promptDetails.reading)}
                          title="Lưu chữ Hán gợi ý này vào thẻ từ trong DB"
                        >
                          Lưu Hán tự “{promptDetails.kanji}”
                        </button>
                      )}

                      <button
                        type="button"
                        className="quiz-tool-btn"
                        onClick={() => openEditModal(currentQuestion.entry)}
                        title="Chỉnh sửa hoặc đổi chữ Hán khác"
                      >
                        {promptDetails.hasKanji ? 'Đổi Hán tự' : '+ Thêm Hán tự'}
                      </button>

                      {promptDetails.homophones?.length > 0 && (
                        <div className="quiz-homophone-strip">
                          <span className="homophone-intro">Đồng âm:</span>
                          {promptDetails.homophones.slice(0, 3).map((h, i) => (
                            <button
                              key={i}
                              type="button"
                              className="homophone-btn"
                              onClick={() => handleApplyHomophoneKanji(currentQuestion.entry, h.kanji, promptDetails.reading)}
                              title={`Đổi sang ${h.kanji} (${h.vi})`}
                            >
                              {h.kanji} <small>({h.vi})</small>
                            </button>
                          ))}
                        </div>
                      )}

                      {mode === 'jp-vi' && currentQuestion.entry.romaji && (romajiMode === 'always' || (romajiMode === 'reveal' && quizStatus)) && (
                        <div className="flashcard-front-romaji">{currentQuestion.entry.romaji}</div>
                      )}
                    </div>
                  </div>
                );
              })() : (
                <div className="quiz-card-hero">
                  <div className="quiz-vietnamese-headline">{currentQuestion.entry.vi}</div>
                </div>
              )}

              {quizQuestionType === 'typed' ? (
                <div className="typed-recall-section" style={{ marginTop: '16px' }}>
                  <div className="typed-recall-header">
                    <span className="typed-recall-title">Gõ câu trả lời</span>
                    {mode === 'vi-jp' && (
                      <label className="typed-convert-toggle">
                        <input
                          type="checkbox"
                          checked={autoConvertRomaji}
                          onChange={(e) => {
                            setAutoConvertRomaji(e.target.checked);
                            try { localStorage.setItem('marugoto_auto_convert_romaji', String(e.target.checked)); } catch {}
                          }}
                        />
                        <span>Chuyển Romaji ➔ Hiragana</span>
                      </label>
                    )}
                  </div>
                  <form onSubmit={submitQuizTypedAnswer} className="typed-input-wrapper">
                    <input
                      ref={quizTypedInputRef}
                      type="text"
                      className={`typed-input-box ${quizStatus === 'correct' ? 'correct' : quizStatus === 'wrong' ? 'wrong' : ''}`}
                      placeholder={mode === 'jp-vi' ? 'Nhập nghĩa tiếng Việt...' : 'Nhập tiếng Nhật (hoặc gõ Romaji)...'}
                      value={quizTypedInput}
                      disabled={Boolean(quizStatus) || quizSaving}
                      aria-label={mode === 'jp-vi' ? 'Nhập nghĩa tiếng Việt...' : 'Nhập tiếng Nhật (hoặc gõ Romaji)...'}
                      autoFocus
                      onChange={(e) => {
                        let val = e.target.value;
                        if (mode === 'vi-jp' && autoConvertRomaji) {
                          val = romajiToHiragana(val, { isFinal: false });
                        }
                        setQuizTypedInput(val);
                      }}
                    />
                    <button
                      type="submit"
                      className="typed-submit-btn"
                      disabled={Boolean(quizStatus) || quizSaving || !quizTypedInput.trim()}
                    >
                      Kiểm tra ↵
                    </button>
                  </form>

                  {mode === 'vi-jp' && quizTypedInput && !quizStatus && (
                    <div className="typed-hint-bar">
                      <span>Đang nhập:</span>
                      <span className="typed-preview-badge">{romajiToHiragana(quizTypedInput, { isFinal: true })}</span>
                    </div>
                  )}

                  {typedFeedback && quizStatus && (
                    <div className={`typed-diff-feedback ${typedFeedback.isCorrect ? 'correct' : 'wrong'}`}>
                      {typedFeedback.isCorrect ? (
                        <div>✓ Chính xác!</div>
                      ) : (
                        <div>
                          <div>✗ Bạn đã nhập: <span className="user-answer">{quizTypedInput}</span></div>
                          <span className="expected-answer">Đáp án đúng: {mode === 'jp-vi' ? currentQuestion.entry.vi : currentQuestion.entry.jp}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="quiz-prompt-heading">
                    <span>Chọn đáp án đúng:</span>
                    <span className="quiz-keyboard-hint">Nhấn phím <b>1</b> – <b>5</b> để chọn nhanh</span>
                  </div>

                  <div className="quiz-options-list" role="radiogroup">
                    {currentQuestion.options.map((option, idx) => {
                      const optDetails = resolveCardKanjiDetails(option);
                      const isCorrect = option.id === currentQuestion.entry.id;
                      const isSelectedWrong = quizStatus === 'wrong' && option.id === quizSelectedOptionId;
                      let cardStateClass = '';
                      if (quizStatus) {
                        if (isCorrect) cardStateClass = 'is-correct';
                        else if (isSelectedWrong) cardStateClass = 'is-wrong';
                        else cardStateClass = 'is-dimmed';
                      }

                      return (
                        <button
                          type="button"
                          disabled={Boolean(quizStatus) || quizSaving}
                          className={`quiz-choice-card ${cardStateClass}`}
                          key={option.id}
                          onClick={() => answerQuiz(option)}
                        >
                          <span className="choice-number">{idx + 1}</span>
                          <div className="choice-text">
                            {mode === 'jp-vi' ? (
                              <span className="choice-vi">{option.vi}</span>
                            ) : (
                              <span className="choice-jp" lang="ja">
                                {testKanjiMode === 'kanji-only' ? (
                                  <b className="opt-kanji jp-text">{optDetails.kanji || optDetails.reading}</b>
                                ) : testKanjiMode === 'kana-only' ? (
                                  <span className="opt-kana-sub jp-text">{optDetails.reading}</span>
                                ) : optDetails.hasKanji && optDetails.kanji !== optDetails.reading ? (
                                  <>
                                    <b className="opt-kanji jp-text">{optDetails.kanji}</b>
                                    <span className="opt-kana-sub jp-text">（{optDetails.reading}）</span>
                                  </>
                                ) : (
                                  <span className="opt-kana-sub jp-text">{optDetails.reading}</span>
                                )}
                              </span>
                            )}
                          </div>
                          {quizStatus && isCorrect && <span className="choice-indicator correct">✓</span>}
                          {quizStatus && isSelectedWrong && <span className="choice-indicator wrong">✕</span>}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {quizStatus && (
                <div className={`quiz-feedback-box ${quizStatus === 'correct' ? 'ok' : 'bad'}`}>
                  <div className="feedback-content-row">
                    <div className="feedback-status-badge">
                      {quizStatus === 'correct' ? '✓ Chính xác!' : '✕ Chưa đúng'}
                    </div>
                    <div className="feedback-msg-text">{quizMessage}</div>
                  </div>

                  {quizStatus === 'correct' && (
                    <div className="feedback-rating-panel">
                      <div className="rating-panel-heading">
                        {autoRateByResponseTime
                          ? 'Đã tự động lưu theo thời gian phản xạ. Bạn có thể chọn mức khác bên dưới nếu muốn đổi (Phím 1-4):'
                          : 'Gợi ý mức nhớ dựa trên thời gian phản xạ. Vui lòng bấm chọn hoặc nhấn phím 1-4 để xác nhận:'}
                      </div>
                      {renderRatings(rateQuiz, quizSaving, false)}
                    </div>
                  )}

                  <div className="feedback-actions-row">
                    <button
                      type="button"
                      className="primary quiz-continue-btn"
                      disabled={quizSaving}
                      onClick={advanceQuizQuestion}
                    >
                      Tiếp theo → <kbd className="shortcut-badge">Space / Enter</kbd>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {quizSession && !quizDone && !currentQuestion && quizSession.waiting.length > 0 && (
            <div className="session-wait">
              <div className="wait-icon"><Icon name="book" size={36}/></div>
              <h2>Đã xong các thẻ ban đầu</h2>
              <p>{quizSession.waiting.length} thẻ Again đang chờ tới bước ôn tiếp theo.</p>
              <div className="countdown">
                {String(Math.floor(pendingRepeatSeconds / 60)).padStart(2, '0')}:{String(pendingRepeatSeconds % 60).padStart(2, '0')}
              </div>
              <p className="wait-sub">Thẻ sẽ tự quay lại hàng đợi khi bộ đếm về 00:00.</p>
              <AgainDelayControl seconds={againDelaySeconds} onChange={setAgainDelaySeconds} disabled={quizSaving}
                onApply={(seconds) => {
                  const now = Date.now();
                  setQuizClock(now);
                  setQuizSession((session) => session ? rescheduleWaitingRepeats(session, seconds, now) : session);
                }} />
              <div className="wait-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={quizSaving}
                  onClick={handleConfirmEndSession}
                >
                  Kết thúc phiên sớm &amp; xem kết quả
                </button>
              </div>
            </div>
          )}

          {quizDone && (
            <div className="quiz-result-card">
              <div className="result-celebration"><Icon name="check" size={40}/></div>
              <h2>{quizMode === 'DUE' ? 'Hoàn thành lượt ôn tập' : 'Kết quả kiểm tra (Test)'}</h2>
              <div className="result-score-container">
                <span className="result-score-main">{quizScore} / {quizInitialCount}</span>
                <span className="result-score-badge">
                  {Math.round((quizScore / Math.max(quizInitialCount, 1)) * 100)}%
                </span>
              </div>
              <p className="result-explanation">
                Điểm số tính theo câu trả lời ở lượt đầu tiên. Tiến độ ôn tập FSRS đã được tự động lưu.
              </p>
              {quizSession?.waiting.length > 0 && (
                <div className="result-alert waiting">
                  {quizSession.waiting.length} thẻ cần ôn lại (Again) đã được lưu và sẽ xuất hiện trong các lượt ôn tới hạn.
                </div>
              )}
              {quizSession?.queue.length > 0 && (
                <div className="result-alert pending">
                  {quizSession.queue.length} thẻ chưa làm vẫn giữ nguyên trạng thái cho lượt sau.
                </div>
              )}
              <div className="result-actions-group">
                <button
                  type="button"
                  className="primary result-btn"
                  onClick={() => { setQuizSession(null); setQuizDone(false); setQuizStatus(null); }}
                >
                  Bắt đầu phiên mới
                </button>
                <button
                  type="button"
                  className="secondary-button result-btn"
                  onClick={() => { setQuizSession(null); setQuizDone(false); setQuizStatus(null); setTab('flashcards'); }}
                >
                  Về Flashcards
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {!loading && tab === 'flashcards' && !current && <section className="workspace-empty"><Icon name="book" size={30}/><h2>{flashcardLeechOnly ? 'Không có từ khó trong phạm vi này' : 'Chưa có từ để học'}</h2><p>{flashcardLeechOnly ? 'Tắt lọc từ khó để xem lại các từ khác.' : 'Các bộ từ Marugoto cũ đã được dọn sạch. Hãy mở Bunpro để tiếp tục học.'}</p><div className="inline-actions">{flashcardLeechOnly && <button className="button-secondary" onClick={async () => { setFlashcardLeechOnly(false); try { await loadCards(selectedDeckId, mode, false); } catch (error) { setError(error.message); } }}>Hiện tất cả từ</button>}<button className="button-primary" onClick={() => navigate('bunpro')}>Mở Bunpro</button></div></section>}
      </main>
      {isModalOpen && <div className="floating-editor"><div className="editor-scrim" onClick={() => editorRequestRef.current?.()}/>{editor}</div>}

      {/* Backup & Restore Modal */}
      {isBackupModalOpen && (
        <DialogFrame label="Sao lưu và khôi phục dữ liệu" busy={backupLoading} suspended={Boolean(confirmation)} onClose={() => setIsBackupModalOpen(false)} className="backup-modal-card">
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
              Toàn bộ các bộ từ, từ vựng tự tạo, thẻ học FSRS và nhật ký ôn tập được lưu trữ cục bộ trên máy tính. Bạn có thể xuất file sao lưu JSON để lưu trữ hoặc chuyển sang máy khác.
            </p>

            <div className="backup-grid">
              <div className="backup-box">
                <h4>Xuất bản sao lưu</h4>
                <p>Tải từ vựng và tiến độ dưới dạng JSON. PDF gốc cần sao chép riêng khi chuyển máy.</p>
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
                <p>Chọn file sao lưu JSON đã tải trước đó để khôi phục lại toàn bộ dữ liệu học tập.</p>
                {sessionActive && <p className="inline-warning">Kết thúc phiên học trước khi khôi phục dữ liệu.</p>}
                <div className="backup-restore-zone">
                  <label className="backup-file-picker-label">
                    <span>{backupLoading ? 'Đang khôi phục dữ liệu...' : 'Chọn file sao lưu (.json)'}</span>
                    <input
                      type="file"
                      aria-label="Chọn file sao lưu (.json)"
                      accept=".json,application/json"
                      disabled={backupLoading || sessionActive}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (!await askConfirmation(`Khôi phục dữ liệu từ “${file.name}”? Các từ và tiến độ có trong file sẽ được cập nhật; các bộ khác vẫn được giữ. App tạo bản sao dữ liệu dự phòng trước khi khôi phục.`, 'Khôi phục', 'Khôi phục dữ liệu')) {
                          e.target.value = '';
                          return;
                        }
                        setBackupLoading(true);
                        setBackupStatus(null);
                        try {
                          const result = await importBackupFile(file);
                          setBackupStatus({ type: 'success', message: result.message || 'Khôi phục thành công!' });
                          setSelectedDeckId('all');
                          setQuizSession(null);
                          setQuizDone(false);
                          try {
                            await refreshDecks('all');
                            await loadCards('all');
                          } catch {
                            setBackupStatus({ type: 'success', message: 'Đã khôi phục dữ liệu. Chưa tải lại được danh sách; hãy tải lại trang.' });
                          }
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
                    <Icon name="check"/>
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

      {confirmation && <DialogFrame label={confirmation.title} onClose={() => resolveConfirmation(false)} className="confirmation-dialog"><h2>{confirmation.title}</h2><p>{confirmation.description}</p><div className="modal-actions"><button type="button" className="button-secondary" onClick={() => resolveConfirmation(false)}>Hủy</button><button type="button" className="button-primary" onClick={() => resolveConfirmation(true)}>{confirmation.confirmLabel}</button></div></DialogFrame>}
      <footer className="app-footer"><span>Marugoto · Học từng từ, nhớ lâu hơn</span><span>Tiến độ ôn FSRS · Dữ liệu trên máy này</span></footer>
    </div>
  );
}

const reactRoot = import.meta.hot?.data.reactRoot || createRoot(document.getElementById('root'));
reactRoot.render(<App />);
if (import.meta.hot) {
  import.meta.hot.data.reactRoot = reactRoot;
  import.meta.hot.accept();
}
