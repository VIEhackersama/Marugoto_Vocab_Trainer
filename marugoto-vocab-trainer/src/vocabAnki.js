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

function stageHint(nextStage, intervalSeconds) {
  if (nextStage === 0) return '10 phút';
  if (nextStage === 12) return 'Master';
  return formatIntervalSeconds(intervalSeconds[nextStage - 1]);
}

export function describeAnkiRatings(card, intervalSeconds) {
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
    const nextStage =
      item.rating === 'AGAIN'
        ? Math.max(0, card.stage - 1)
        : item.rating === 'HARD'
          ? card.stage
          : Math.min(12, card.stage + (item.rating === 'EASY' ? 2 : 1));
    return {
      ...item,
      hint: item.rating === 'AGAIN' ? '10 phút' : stageHint(nextStage, intervalSeconds),
      stageText: stageLabel(nextStage),
    };
  });
}
