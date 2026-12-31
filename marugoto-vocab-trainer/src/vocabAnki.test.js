import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReviewMode,
  normalizeAnkiDirection,
  normalizeRoundLimit,
  nextRoundStartOnLimitChange,
  computeRoundProgress,
  formatIntervalSeconds,
  computeNextAnkiStage,
  computeNextLegacyTier,
  describeAnkiRatings,
  summarizeQueueTiers,
  computeSessionAccuracy,
} from './vocabAnki.js';

const SAMPLE_INTERVALS = [
  14400, // stage 1: 4h
  28800, // stage 2: 8h
  86400, // stage 3: 1d
  172800, // stage 4: 2d
  345600, // stage 5: 4d
  691200, // stage 6: 8d
  1209600, // stage 7: 14d
  2592000, // stage 8: 1m (30d)
  5184000, // stage 9: 2m
  10368000, // stage 10: 4m
  20736000, // stage 11: 8m
];

test('normalizeReviewMode and normalizeAnkiDirection default safely', () => {
  assert.equal(normalizeReviewMode('anki'), 'anki');
  assert.equal(normalizeReviewMode('cloze'), 'cloze');
  assert.equal(normalizeReviewMode(''), 'cloze');
  assert.equal(normalizeReviewMode(null), 'cloze');
  assert.equal(normalizeReviewMode('unknown'), 'cloze');

  assert.equal(normalizeAnkiDirection('VI_TO_JP'), 'VI_TO_JP');
  assert.equal(normalizeAnkiDirection('JP_TO_VI'), 'JP_TO_VI');
  assert.equal(normalizeAnkiDirection(undefined), 'JP_TO_VI');
  assert.equal(normalizeAnkiDirection('INVALID'), 'JP_TO_VI');
});

test('formatIntervalSeconds formats Vietnamese Anki durations cleanly', () => {
  assert.equal(formatIntervalSeconds(45), '45 giây');
  assert.equal(formatIntervalSeconds(600), '10 phút');
  assert.equal(formatIntervalSeconds(14400), '4 giờ');
  assert.equal(formatIntervalSeconds(5400), '1.5 giờ');
  assert.equal(formatIntervalSeconds(86400), '1 ngày');
  assert.equal(formatIntervalSeconds(345600), '4 ngày');
  assert.equal(formatIntervalSeconds(2592000), '1 tháng');
  assert.equal(formatIntervalSeconds(15552000), '6 tháng');
  assert.equal(formatIntervalSeconds(31536000), '1 năm');
  assert.equal(formatIntervalSeconds(47304000), '1.5 năm');
  assert.equal(formatIntervalSeconds(-5), '—');
});

test('describeAnkiRatings matches BunproProgress stage rules across boundaries', () => {
  const s0 = describeAnkiRatings({ stage: 0 }, SAMPLE_INTERVALS);
  assert.deepEqual(
    s0.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', 'Beginner 0'],
      ['HARD', '10 phút', 'Beginner 0'],
      ['GOOD', '4 giờ', 'Beginner 1'],
      ['EASY', '8 giờ', 'Beginner 2'],
    ]
  );

  const s1 = describeAnkiRatings({ stage: 1 }, SAMPLE_INTERVALS);
  assert.deepEqual(
    s1.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', 'Beginner 0'],
      ['HARD', '4 giờ', 'Beginner 1'],
      ['GOOD', '8 giờ', 'Beginner 2'],
      ['EASY', '1 ngày', 'Beginner 3'],
    ]
  );

  const s5 = describeAnkiRatings({ stage: 5 }, SAMPLE_INTERVALS);
  assert.deepEqual(
    s5.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', 'Adept 1'],
      ['HARD', '4 ngày', 'Adept 2'],
      ['GOOD', '8 ngày', 'Adept 3'],
      ['EASY', '14 ngày', 'Seasoned 1'],
    ]
  );

  const s10 = describeAnkiRatings({ stage: 10 }, SAMPLE_INTERVALS);
  assert.deepEqual(
    s10.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', 'Seasoned 3'],
      ['HARD', '4 tháng', 'Expert 1'],
      ['GOOD', '8 tháng', 'Expert 2'],
      ['EASY', 'Master', 'Master'],
    ]
  );

  const s11 = describeAnkiRatings({ stage: 11 }, SAMPLE_INTERVALS);
  assert.deepEqual(
    s11.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', 'Expert 1'],
      ['HARD', '8 tháng', 'Expert 2'],
      ['GOOD', 'Master', 'Master'],
      ['EASY', 'Master', 'Master'],
    ]
  );

  const legacy = describeAnkiRatings({ stage: null }, SAMPLE_INTERVALS);
  assert.deepEqual(
    legacy.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '10 phút', null],
      ['HARD', 'Giữ bậc', null],
      ['GOOD', 'Tăng bậc', null],
      ['EASY', 'Tăng bậc', null],
    ]
  );

  const noIntervals = describeAnkiRatings({ stage: 5 }, null);
  assert.equal(noIntervals[2].hint, 'Tăng bậc');
  assert.equal(noIntervals[2].stageText, null);
});

test('normalizeRoundLimit, summarizeQueueTiers, and computeSessionAccuracy handle session stats', () => {
  assert.equal(normalizeRoundLimit('10'), 10);
  assert.equal(normalizeRoundLimit(20), 20);
  assert.equal(normalizeRoundLimit('30'), 30);
  assert.equal(normalizeRoundLimit('0'), 0);
  assert.equal(normalizeRoundLimit('99'), 20);
  assert.equal(normalizeRoundLimit(null), 20);
  assert.equal(normalizeRoundLimit('abc'), 20);

  const summary = summarizeQueueTiers([
    { tier: 'BEGINNER' },
    { tier: 'BEGINNER' },
    { tier: 'ADEPT' },
    { tier: 'SEASONED' },
    { tier: 'EXPERT' },
    { tier: null },
  ]);
  assert.deepEqual(
    summary.map((item) => [item.tier, item.kanji, item.count]),
    [
      ['BEGINNER', '初', 3],
      ['ADEPT', '中', 1],
      ['SEASONED', '熟', 1],
      ['EXPERT', '達', 1],
    ]
  );

  assert.equal(computeSessionAccuracy([]), null);
  assert.equal(
    computeSessionAccuracy([
      { rating: 'GOOD' },
      { rating: 'EASY' },
      { rating: 'HARD' },
      { rating: 'AGAIN' },
    ]),
    50
  );
  assert.equal(computeSessionAccuracy([{ rating: 'GOOD' }]), 100);
});

test('nextRoundStartOnLimitChange and computeRoundProgress keep session flowing on mid-round target changes', () => {
  // User reviewed 23 cards on "All" (roundStart=0) and clicks 20 -> starts fresh 20-card round from card 24
  const nextStart = nextRoundStartOnLimitChange(23, 0, 20);
  assert.equal(nextStart, 23);
  assert.deepEqual(
    computeRoundProgress({
      reviewedCount: 23,
      roundStart: nextStart,
      roundLimit: 20,
      queueLength: 202,
      totalInitial: 225,
    }),
    { roundCount: 0, roundDone: false, progressMax: 20, progressValue: 0 }
  );

  // User reviewed 5 cards (below new limit 20) -> keeps current baseline
  assert.equal(nextRoundStartOnLimitChange(5, 0, 20), 0);
  assert.deepEqual(
    computeRoundProgress({
      reviewedCount: 5,
      roundStart: 0,
      roundLimit: 20,
      queueLength: 50,
      totalInitial: 55,
    }),
    { roundCount: 5, roundDone: false, progressMax: 20, progressValue: 5 }
  );

  // Reaching the new 20-card goal finishes the round cleanly
  assert.deepEqual(
    computeRoundProgress({
      reviewedCount: 43,
      roundStart: 23,
      roundLimit: 20,
      queueLength: 182,
      totalInitial: 225,
    }),
    { roundCount: 20, roundDone: true, progressMax: 20, progressValue: 20 }
  );

  // Switching to "All" (0) immediately clears roundDone
  assert.equal(nextRoundStartOnLimitChange(43, 23, 0), 23);
  assert.deepEqual(
    computeRoundProgress({
      reviewedCount: 43,
      roundStart: 23,
      roundLimit: 0,
      queueLength: 182,
      totalInitial: 225,
    }),
    { roundCount: 20, roundDone: false, progressMax: 225, progressValue: 43 }
  );
});

test('computeNextAnkiStage, computeNextLegacyTier, and describeAnkiRatings support re-rating', () => {
  assert.equal(computeNextAnkiStage(0, 'AGAIN'), 0);
  assert.equal(computeNextAnkiStage(0, 'HARD'), 0);
  assert.equal(computeNextAnkiStage(0, 'GOOD'), 1);
  assert.equal(computeNextAnkiStage(0, 'EASY'), 2);
  assert.equal(computeNextAnkiStage(1, 'AGAIN'), 0);
  assert.equal(computeNextAnkiStage(5, 'AGAIN'), 4);
  assert.equal(computeNextAnkiStage(5, 'HARD'), 5);
  assert.equal(computeNextAnkiStage(5, 'GOOD'), 6);
  assert.equal(computeNextAnkiStage(5, 'EASY'), 7);
  assert.equal(computeNextAnkiStage(11, 'GOOD'), 12);
  assert.equal(computeNextAnkiStage(11, 'EASY'), 12);
  assert.equal(computeNextAnkiStage(null, 'GOOD'), null);
  assert.equal(computeNextAnkiStage(12, 'AGAIN'), null);

  assert.equal(computeNextLegacyTier('BEGINNER', 'AGAIN'), 'BEGINNER');
  assert.equal(computeNextLegacyTier('BEGINNER', 'GOOD'), 'ADEPT');
  assert.equal(computeNextLegacyTier('ADEPT', 'AGAIN'), 'BEGINNER');
  assert.equal(computeNextLegacyTier('ADEPT', 'HARD'), 'ADEPT');
  assert.equal(computeNextLegacyTier('EXPERT', 'EASY'), 'MASTER');
  assert.equal(computeNextLegacyTier('MASTER', 'GOOD'), 'MASTER');
  assert.equal(computeNextLegacyTier(null, 'GOOD'), 'ADEPT');

  const rerateS5 = describeAnkiRatings({ stage: 5 }, SAMPLE_INTERVALS, { isRerate: true });
  assert.deepEqual(
    rerateS5.map((r) => [r.rating, r.hint, r.stageText]),
    [
      ['AGAIN', '2 ngày', 'Adept 1'],
      ['HARD', '4 ngày', 'Adept 2'],
      ['GOOD', '8 ngày', 'Adept 3'],
      ['EASY', '14 ngày', 'Seasoned 1'],
    ]
  );

  const rerateS1 = describeAnkiRatings({ stage: 1 }, SAMPLE_INTERVALS, { isRerate: true });
  assert.equal(rerateS1[0].hint, '10 phút');
  assert.equal(rerateS1[0].stageText, 'Beginner 0');

  const rerateS0 = describeAnkiRatings({ stage: 0 }, SAMPLE_INTERVALS, { isRerate: true });
  assert.equal(rerateS0[0].hint, '10 phút');
  assert.equal(rerateS0[0].stageText, 'Beginner 0');

  const rerateS11 = describeAnkiRatings({ stage: 11 }, SAMPLE_INTERVALS, { isRerate: true });
  assert.equal(rerateS11[0].hint, '4 tháng');
  assert.equal(rerateS11[2].hint, 'Master');

  const rerateNull = describeAnkiRatings({ stage: null }, SAMPLE_INTERVALS, { isRerate: true });
  assert.equal(rerateNull[0].stageText, null);
  assert.equal(rerateNull[0].hint, '10 phút');
});
