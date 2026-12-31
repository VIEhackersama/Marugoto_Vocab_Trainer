import { stageLabel } from './bunproProgress.js';

export const REVIEW_MODE_KEY = 'marugoto_bunpro_vocab_review_mode';
export const ANKI_DIRECTION_KEY = 'marugoto_bunpro_anki_direction';
export const ANKI_FRONT_READING_KEY = 'marugoto_bunpro_anki_front_reading';
export const ANKI_ROUND_LIMIT_KEY = 'marugoto_bunpro_anki_round_limit';
export const ANKI_ROUND_OPTIONS = [10, 20, 30, 0];

export function normalizeRoundLimit(value) {
  if (value === null || value === undefined || value === '') return 20;
  const num = Number(value);
  return ANKI_ROUND_OPTIONS.includes(num) ? num : 20;
}

export function nextRoundStartOnLimitChange(reviewedCount, currentRoundStart, newLimit) {
  const safeReviewed = Math.max(0, Number(reviewedCount) || 0);
  const safeStart = Math.max(0, Math.min(safeReviewed, Number(currentRoundStart) || 0));
  if (newLimit > 0 && safeReviewed - safeStart >= newLimit) {
    return safeReviewed;
  }
  return safeStart;
}

export function computeRoundProgress({
  reviewedCount = 0,
  roundStart = 0,
  roundLimit = 0,
  queueLength = 0,
  totalInitial = 0,
}) {
  const safeReviewed = Math.max(0, reviewedCount);
  const safeStart = Math.max(0, Math.min(safeReviewed, roundStart));
  const roundCount = safeReviewed - safeStart;
  const roundDone = roundLimit > 0 && roundCount >= roundLimit && queueLength > 0;
  const roundAvailable = roundCount + queueLength;
  const progressMax =
    roundLimit > 0
      ? Math.max(1, Math.min(roundLimit, roundAvailable))
      : Math.max(1, totalInitial || safeReviewed + queueLength);
  const progressValue =
    roundLimit > 0
      ? Math.min(roundCount, progressMax)
      : Math.min(safeReviewed, progressMax);
  return { roundCount, roundDone, progressMax, progressValue };
}

const QUEUE_TIERS = [
  { tier: 'BEGINNER', label: 'Beginner', kanji: '初' },
  { tier: 'ADEPT', label: 'Adept', kanji: '中' },
  { tier: 'SEASONED', label: 'Seasoned', kanji: '熟' },
  { tier: 'EXPERT', label: 'Expert', kanji: '達' },
];

export function summarizeQueueTiers(queue = []) {
  const counts = { BEGINNER: 0, ADEPT: 0, SEASONED: 0, EXPERT: 0 };
  for (const entry of queue) {
    const key = counts[entry?.tier] !== undefined ? entry.tier : 'BEGINNER';
    counts[key] += 1;
  }
  return QUEUE_TIERS.map((item) => ({ ...item, count: counts[item.tier] }));
}

export function computeSessionAccuracy(reviewed = []) {
  if (!reviewed.length) return null;
  const passed = reviewed.filter(
    (item) => item.rating === 'GOOD' || item.rating === 'EASY'
  ).length;
  return Math.round((passed / reviewed.length) * 100);
}

export function normalizeReviewMode(value) {
  return value === 'anki' ? 'anki' : 'cloze';
}

export function normalizeAnkiDirection(value) {
  return value === 'VI_TO_JP' ? 'VI_TO_JP' : 'JP_TO_VI';
}

export function formatIntervalSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded} giây`;
  if (rounded < 3600) return `${Math.round(rounded / 60)} phút`;
  if (rounded < 86400) {
    const hours = rounded / 3600;
    const text = Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace(/\.0$/, '');
    return `${text} giờ`;
  }
  if (rounded < 2592000) return `${Math.round(rounded / 86400)} ngày`;
  if (rounded < 31536000) return `${Math.round(rounded / 2592000)} tháng`;
  const years = (rounded / 31536000).toFixed(1).replace(/\.0$/, '');
  return `${years} năm`;
}

const LEGACY_TIERS = ['BEGINNER', 'ADEPT', 'SEASONED', 'EXPERT', 'MASTER'];

export function computeNextAnkiStage(stageBefore, rating) {
  if (!Number.isInteger(stageBefore) || stageBefore < 0 || stageBefore > 11) {
    return null;
  }
  if (rating === 'AGAIN') return Math.max(0, stageBefore - 1);
  if (rating === 'HARD') return stageBefore;
  if (rating === 'EASY') return Math.min(12, stageBefore + 2);
  return Math.min(12, stageBefore + 1);
}

export function computeNextLegacyTier(tierBefore, rating) {
  const foundIndex = LEGACY_TIERS.indexOf(tierBefore);
  const index = foundIndex >= 0 ? foundIndex : 0;
  const next =
    rating === 'AGAIN'
      ? Math.max(0, index - 1)
      : rating === 'HARD'
        ? index
        : Math.min(4, index + 1);
  return LEGACY_TIERS[next];
}

function stageHint(nextStage, intervalSeconds) {
  if (nextStage === 0) return '10 phút';
  if (nextStage === 12) return 'Master';
  return formatIntervalSeconds(intervalSeconds[nextStage - 1]);
}

export function describeAnkiRatings(card, intervalSeconds, options = {}) {
  const { isRerate = false } = options;
  const hasExactStage =
    card?.stage != null &&
    Number.isInteger(card.stage) &&
    card.stage >= 0 &&
    card.stage <= 11 &&
    Array.isArray(intervalSeconds) &&
    intervalSeconds.length === 11;

  const base = [
    { rating: 'AGAIN', label: 'Quên', key: '1', fallbackHint: '10 phút' },
    { rating: 'HARD', label: 'Khó', key: '2', fallbackHint: 'Giữ bậc' },
    { rating: 'GOOD', label: 'Nhớ', key: '3', fallbackHint: 'Tăng bậc' },
    { rating: 'EASY', label: 'Dễ', key: '4', fallbackHint: 'Tăng bậc' },
  ];

  return base.map((item) => {
    if (!hasExactStage) {
      return { ...item, hint: item.fallbackHint, stageText: null };
    }
    const nextStage = computeNextAnkiStage(card.stage, item.rating);
    return {
      ...item,
      hint:
        !isRerate && item.rating === 'AGAIN'
          ? '10 phút'
          : stageHint(nextStage, intervalSeconds),
      stageText: stageLabel(nextStage),
    };
  });
}
