import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAW_BATCH_SIZE,
  formatCardOrdinal,
  isVerifiedForLearn,
  selectAdditionalNewWords,
  selectNewWordBatch,
  summarizeDrawResults,
} from './vocabDraw.js';

function makeEntry(id, overrides = {}) {
  return {
    id,
    lesson: overrides.lesson ?? 1,
    tier: overrides.tier ?? null,
    learningStatus: overrides.learningStatus ?? (overrides.tier ? 'DUE' : 'NEW'),
    partsOfSpeech: overrides.partsOfSpeech ?? ['NOUN'],
    content: {
      title: overrides.title ?? id,
      reading: overrides.reading ?? '',
      meaningVi: overrides.meaningVi ?? 'nghĩa mẫu',
      meaningEn: overrides.meaningEn ?? 'sample',
      status: overrides.status ?? 'VERIFIED',
    },
  };
}

test('selectNewWordBatch draws first 5 unlearned entries in exact catalog order', () => {
  const entries = [
    makeEntry('w1', { tier: 'BEGINNER' }),
    makeEntry('w2'),
    makeEntry('w3', { tier: 'ADEPT' }),
    makeEntry('w4'),
    makeEntry('w5'),
    makeEntry('w6'),
    makeEntry('w7'),
    makeEntry('w8'),
  ];
  const result = selectNewWordBatch(entries, {}, DRAW_BATCH_SIZE);
  assert.deepEqual(
    result.cards.map((e) => e.id),
    ['w2', 'w4', 'w5', 'w6', 'w7'],
  );
  assert.equal(result.totalUnlearned, 6);
  assert.equal(result.scopedUnlearnedCount, 6);
  assert.equal(result.scopedByFilter, false);
  assert.equal(result.fallbackUsed, false);
});

test('selectNewWordBatch ignores tier and state filters while honoring lesson, pos, and search', () => {
  const entries = [
    makeEntry('l1-n', { lesson: 1, partsOfSpeech: ['NOUN'] }),
    makeEntry('l2-v', { lesson: 2, partsOfSpeech: ['GODAN'], title: '走る', meaningVi: 'chạy' }),
    makeEntry('l2-v-learned', { lesson: 2, tier: 'BEGINNER', partsOfSpeech: ['GODAN'], title: '歩く', meaningVi: 'đi bộ' }),
    makeEntry('l2-n', { lesson: 2, partsOfSpeech: ['NOUN'], title: '靴', meaningVi: 'giày' }),
  ];
  const res = selectNewWordBatch(entries, {
    lesson: '2',
    pos: 'GODAN',
    tier: 'BEGINNER',
    state: 'DUE',
    search: 'chay',
  });
  assert.deepEqual(
    res.cards.map((e) => e.id),
    ['l2-v'],
  );
  assert.equal(res.totalUnlearned, 3);
  assert.equal(res.scopedUnlearnedCount, 1);
  assert.equal(res.scopedByFilter, true);
  assert.equal(res.fallbackUsed, false);
});

test('selectNewWordBatch falls back to all unlearned words when narrow filter has 0 unlearned matches', () => {
  const entries = [
    makeEntry('learned-l1', { lesson: 1, tier: 'BEGINNER' }),
    makeEntry('new-l7-a', { lesson: 7 }),
    makeEntry('new-l7-b', { lesson: 7 }),
  ];
  const res = selectNewWordBatch(entries, { lesson: '1', search: 'không khớp' });
  assert.deepEqual(
    res.cards.map((e) => e.id),
    ['new-l7-a', 'new-l7-b'],
  );
  assert.equal(res.totalUnlearned, 2);
  assert.equal(res.scopedUnlearnedCount, 0);
  assert.equal(res.scopedByFilter, false);
  assert.equal(res.fallbackUsed, true);
});

test('selectNewWordBatch handles fewer than 5 and zero unlearned words cleanly', () => {
  const two = [makeEntry('a'), makeEntry('b'), makeEntry('c', { tier: 'MASTER' })];
  const r2 = selectNewWordBatch(two);
  assert.equal(r2.cards.length, 2);
  assert.equal(r2.totalUnlearned, 2);

  const none = [makeEntry('x', { tier: 'BEGINNER' })];
  const r0 = selectNewWordBatch(none, { lesson: '1' });
  assert.equal(r0.cards.length, 0);
  assert.equal(r0.totalUnlearned, 0);
  assert.equal(r0.fallbackUsed, false);
});

test('isVerifiedForLearn distinguishes verified N5 from draft N4 entries', () => {
  assert.equal(isVerifiedForLearn(makeEntry('n5', { status: 'VERIFIED', meaningVi: 'rơi' })), true);
  assert.equal(isVerifiedForLearn(makeEntry('n4-draft', { status: 'DRAFT', meaningVi: '' })), false);
  assert.equal(isVerifiedForLearn(makeEntry('n4-empty', { status: 'VERIFIED', meaningVi: '   ' })), false);
});

test('summarizeDrawResults counts confirmed, skipped, pending, and done accurately', () => {
  const cards = [makeEntry('a'), makeEntry('b'), makeEntry('c')];
  assert.deepEqual(summarizeDrawResults(cards, {}), {
    total: 3,
    confirmed: 0,
    skipped: 0,
    pending: 3,
    done: false,
  });
  assert.deepEqual(summarizeDrawResults(cards, { a: 'confirmed', b: 'skipped' }), {
    total: 3,
    confirmed: 1,
    skipped: 1,
    pending: 1,
    done: false,
  });
  assert.deepEqual(summarizeDrawResults(cards, { a: 'confirmed', b: 'skipped', c: 'confirmed' }), {
    total: 3,
    confirmed: 2,
    skipped: 1,
    pending: 0,
    done: true,
  });
});

test('selectAdditionalNewWords appends next 5 unlearned entries excluding current hand', () => {
  const entries = Array.from({ length: 12 }, (_, i) => makeEntry(`w${i + 1}`));
  const first = selectNewWordBatch(entries, {}, 5);
  const next = selectAdditionalNewWords(entries, {}, first.cards.map((c) => c.id), 5);
  assert.deepEqual(
    next.cards.map((c) => c.id),
    ['w6', 'w7', 'w8', 'w9', 'w10'],
  );
  const third = selectAdditionalNewWords(
    entries,
    {},
    [...first.cards, ...next.cards].map((c) => c.id),
    5,
  );
  assert.deepEqual(
    third.cards.map((c) => c.id),
    ['w11', 'w12'],
  );
  assert.equal(formatCardOrdinal(0), '壱');
  assert.equal(formatCardOrdinal(5), '陸');
  assert.equal(formatCardOrdinal(9), '拾');
  assert.equal(formatCardOrdinal(10), '11');
});
