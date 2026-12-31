import { filterVocab } from './bunproVocab.js';

export const DRAW_BATCH_SIZE = 5;
export const DAIJI_NUMERALS = ['壱', '弐', '参', '肆', '伍', '陸', '漆', '捌', '玖', '拾'];

export function formatCardOrdinal(index) {
  return DAIJI_NUMERALS[index] || String(index + 1).padStart(2, '0');
}

export function isVerifiedForLearn(entry) {
  return Boolean(
    entry?.content?.status === 'VERIFIED' && entry?.content?.meaningVi?.trim(),
  );
}

export function selectNewWordBatch(
  entries = [],
  filters = {},
  limit = DRAW_BATCH_SIZE,
) {
  const safeLimit = Math.max(0, Number.isInteger(limit) ? limit : DRAW_BATCH_SIZE);
  const allUnlearned = entries.filter((e) => !e.tier);
  const hasNarrowFilter = Boolean(
    (filters.lesson && filters.lesson !== 'all') ||
      (filters.pos && filters.pos !== 'all') ||
      filters.search?.trim(),
  );
  const scopedUnlearned = filterVocab(entries, {
    ...filters,
    tier: 'NEW',
    state: 'all',
  });

  if (scopedUnlearned.length > 0) {
    return {
      cards: scopedUnlearned.slice(0, safeLimit),
      totalUnlearned: allUnlearned.length,
      scopedUnlearnedCount: scopedUnlearned.length,
      scopedByFilter: hasNarrowFilter,
      fallbackUsed: false,
    };
  }

  return {
    cards: allUnlearned.slice(0, safeLimit),
    totalUnlearned: allUnlearned.length,
    scopedUnlearnedCount: 0,
    scopedByFilter: false,
    fallbackUsed: hasNarrowFilter && allUnlearned.length > 0,
  };
}

export function selectAdditionalNewWords(
  entries = [],
  filters = {},
  excludeIds = [],
  limit = DRAW_BATCH_SIZE,
) {
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds);
  const remainingEntries = entries.filter((e) => !e.tier && !excluded.has(e.id));
  return selectNewWordBatch(remainingEntries, filters, limit);
}

export function summarizeDrawResults(cards = [], statuses = {}) {
  let confirmed = 0;
  let skipped = 0;
  for (const card of cards) {
    const status = statuses[card.id];
    if (status === 'confirmed') confirmed += 1;
    else if (status === 'skipped') skipped += 1;
  }
  const total = cards.length;
  const pending = Math.max(0, total - confirmed - skipped);
  return {
    total,
    confirmed,
    skipped,
    pending,
    done: total > 0 && pending === 0,
  };
}
