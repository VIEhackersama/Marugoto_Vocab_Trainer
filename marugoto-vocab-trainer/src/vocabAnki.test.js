import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReviewMode,
  normalizeAnkiDirection,
  normalizeRoundLimit,
  formatIntervalSeconds,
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
