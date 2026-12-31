import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const HAN_RE = /\p{Script=Han}/gu;

export function parseLessonsSpec(spec = '') {
  const result = new Set();
  const trimmed = String(spec || '').trim();
  if (!trimmed) return [];
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const range = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 200) {
        throw new Error(`Khoảng bài không hợp lệ: "${token}".`);
      }
      for (let i = start; i <= end; i++) result.add(i);
    } else if (/^\d+$/.test(token)) {
      const n = Number(token);
      if (n < 1 || n > 200) throw new Error(`Số bài không hợp lệ: "${token}".`);
      result.add(n);
    } else {
      throw new Error(`Cú pháp bài học không hợp lệ: "${token}". Dùng dạng "1-5" hoặc "1,2,4".`);
    }
  }
  return [...result].sort((a, b) => a - b);
}

function resolveDbPath(rootDir, explicitDbPath) {
  if (explicitDbPath) return path.resolve(explicitDbPath);
  for (const candidate of [
    path.join(rootDir, 'backend', 'data', 'trainer.db'),
    path.join(rootDir, 'data', 'trainer.db'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function extractHan(entries) {
  const chars = new Set();
  for (const entry of entries) {
    const text = entry.title || '';
    for (const ch of text.match(HAN_RE) || []) chars.add(ch);
  }
  return [...chars].sort();
}

function compactEntry(entry, progress = null) {
  const item = {
    entryId: entry.id,
    kind: entry.kind,
    level: entry.level,
    lesson: entry.lesson,
    position: entry.position,
    title: entry.content?.title || '',
    reading: entry.content?.reading || '',
    meaningVi: entry.content?.meaningVi || '',
    meaningEn: entry.content?.meaningEn || '',
  };
  if (entry.kind === 'GRAMMAR') {
    item.structure = entry.content?.structure || '';
  }
  if (progress) {
    item.stage = progress.stage;
    item.tier = progress.tier;
    item.reviewCount = progress.reviewCount;
    item.wrongCount = progress.wrongCount;
    item.dueAt = progress.dueAt;
  }
  return item;
}

function loadProgressMap(dbPath) {
  const map = new Map();
  if (!dbPath || !existsSync(dbPath)) return { map, dbUsed: null };
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    for (const table of ['bunpro_vocab_cards', 'bunpro_grammar_cards']) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
      if (!exists) continue;
      const rows = db.prepare(`SELECT entry_id, tier, stage, review_count, wrong_count, due_at FROM ${table}`).all();
      for (const row of rows) {
        map.set(row.entry_id, {
          tier: row.tier,
          stage: row.stage == null ? null : Number(row.stage),
          reviewCount: Number(row.review_count || 0),
          wrongCount: Number(row.wrong_count || 0),
          dueAt: row.due_at == null ? null : Number(row.due_at),
        });
      }
    }
    return { map, dbUsed: dbPath };
  } finally {
    db?.close();
  }
}

async function loadCatalog(rootDir, level) {
  const file = path.join(rootDir, 'backend', 'src', 'main', 'resources', 'bunpro', `${level.toLowerCase()}.json`);
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  return Array.isArray(parsed.entries) ? parsed.entries : [];
}

export async function buildExamScope({
  level = 'N5',
  mode = 'full',
  lessonsSpec = '',
  lessons = null,
  dbPath = null,
  rootDir = process.cwd(),
  nowMs = Date.now(),
} = {}) {
  const normalizedLevel = String(level || 'N5').toUpperCase();
  if (!['N5', 'N4'].includes(normalizedLevel)) {
    throw new Error(`Level không hợp lệ: "${level}". Chỉ hỗ trợ N5 hoặc N4.`);
  }
  const normalizedMode = String(mode || 'full').toLowerCase();
  if (!['learned', 'lessons', 'full'].includes(normalizedMode)) {
    throw new Error(`Mode không hợp lệ: "${mode}". Chỉ hỗ trợ learned, lessons hoặc full.`);
  }
  const selectedLessons = Array.isArray(lessons) && lessons.length > 0
    ? [...new Set(lessons.map(Number))].sort((a, b) => a - b)
    : parseLessonsSpec(lessonsSpec);
  if (normalizedMode === 'lessons' && selectedLessons.length === 0) {
    throw new Error('Mode "lessons" yêu cầu truyền --lessons (ví dụ: 1-5 hoặc 1,2,4).');
  }

  const n5Entries = await loadCatalog(rootDir, 'N5');
  const n4Entries = await loadCatalog(rootDir, 'N4');
  const targetCatalog = normalizedLevel === 'N5' ? n5Entries : n4Entries;
  const lessonSet = new Set(selectedLessons);

  const resolvedDb = normalizedMode === 'learned' ? resolveDbPath(rootDir, dbPath) : null;
  const { map: progressMap, dbUsed } = normalizedMode === 'learned' ? loadProgressMap(resolvedDb) : { map: new Map(), dbUsed: null };

  const targetPool = [];
  const masteredContext = [];
  const allowedContext = [];
  const allowedIds = new Set();

  if (normalizedMode === 'learned') {
    for (const entry of targetCatalog) {
      const prog = progressMap.get(entry.id);
      if (!prog) continue;
      allowedIds.add(entry.id);
      const compact = compactEntry(entry, prog);
      const isPriority = prog.wrongCount > 0 || prog.stage == null || prog.stage <= 6 || (prog.dueAt != null && prog.dueAt <= nowMs);
      if (isPriority) targetPool.push(compact);
      else masteredContext.push(compact);
      allowedContext.push(compact);
    }
    if (normalizedLevel === 'N4') {
      for (const entry of n5Entries) {
        if (!progressMap.has(entry.id)) continue;
        allowedIds.add(entry.id);
        allowedContext.push(compactEntry(entry, progressMap.get(entry.id)));
      }
    }
  } else if (normalizedMode === 'lessons') {
    for (const entry of targetCatalog) {
      if (!lessonSet.has(entry.lesson)) continue;
      allowedIds.add(entry.id);
      const compact = compactEntry(entry);
      targetPool.push(compact);
      allowedContext.push(compact);
    }
    if (normalizedLevel === 'N4') {
      for (const entry of n5Entries) {
        allowedIds.add(entry.id);
        allowedContext.push(compactEntry(entry));
      }
    }
  } else {
    for (const entry of targetCatalog) {
      allowedIds.add(entry.id);
      const compact = compactEntry(entry);
      targetPool.push(compact);
      allowedContext.push(compact);
    }
    if (normalizedLevel === 'N4') {
      for (const entry of n5Entries) {
        allowedIds.add(entry.id);
        allowedContext.push(compactEntry(entry));
      }
    }
  }

  const forbiddenGrammar = [];
  if (normalizedLevel === 'N5') {
    for (const entry of n4Entries) {
      if (entry.kind !== 'GRAMMAR') continue;
      forbiddenGrammar.push({
        entryId: entry.id,
        level: 'N4',
        lesson: entry.lesson,
        title: entry.content?.title || '',
        structure: entry.content?.structure || '',
      });
    }
  }
  if (normalizedMode === 'lessons') {
    const maxLesson = Math.max(...selectedLessons);
    for (const entry of targetCatalog) {
      if (entry.kind === 'GRAMMAR' && entry.lesson > maxLesson) {
        forbiddenGrammar.push({
          entryId: entry.id,
          level: normalizedLevel,
          lesson: entry.lesson,
          title: entry.content?.title || '',
          structure: entry.content?.structure || '',
        });
      }
    }
  }

  const allowedVocab = allowedContext.filter(e => e.kind === 'VOCAB');
  const allowedGrammar = allowedContext.filter(e => e.kind === 'GRAMMAR');
  const catalogEntryIds = [...n5Entries, ...n4Entries].map(e => e.id);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    level: normalizedLevel,
    mode: normalizedMode,
    lessons: selectedLessons,
    dbSource: dbUsed ? path.relative(rootDir, dbUsed).replaceAll('\\', '/') : null,
    summary: {
      priorityTargets: targetPool.length,
      priorityVocab: targetPool.filter(e => e.kind === 'VOCAB').length,
      priorityGrammar: targetPool.filter(e => e.kind === 'GRAMMAR').length,
      masteredContext: masteredContext.length,
      allowedVocab: allowedVocab.length,
      allowedGrammar: allowedGrammar.length,
      allowedKanjiCount: extractHan(allowedContext).length,
      forbiddenGrammarCount: forbiddenGrammar.length,
    },
    allowedKanji: extractHan(allowedContext),
    allowedEntryIds: [...allowedIds].sort(),
    catalogEntryIds,
    priorityTargets: targetPool,
    masteredContext,
    allowedGrammar: allowedGrammar.map(g => ({
      entryId: g.entryId,
      level: g.level,
      lesson: g.lesson,
      title: g.title,
      structure: g.structure,
      meaningVi: g.meaningVi,
    })),
    forbiddenGrammar,
  };
}
