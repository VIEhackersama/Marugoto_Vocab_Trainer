import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildExamScope, parseLessonsSpec } from '../../scripts/exams/lib/examScope.mjs';
import { lintExamDocument } from '../../scripts/exams/lib/examLinter.mjs';

test('parseLessonsSpec parses ranges and individual lessons', () => {
  assert.deepEqual(parseLessonsSpec('1-3, 5, 2'), [1, 2, 3, 5]);
  assert.throws(() => parseLessonsSpec('5-2'));
});

test('buildExamScope reads learned progress from SQLite read-only and separates priority vs mastered', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'exam-scope-test-'));
  const dbPath = path.join(dir, 'trainer.db');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE bunpro_vocab_cards (entry_id TEXT PRIMARY KEY, tier TEXT, stage INTEGER, review_count INTEGER, wrong_count INTEGER, due_at INTEGER);
      CREATE TABLE bunpro_grammar_cards (entry_id TEXT PRIMARY KEY, tier TEXT, stage INTEGER, review_count INTEGER, wrong_count INTEGER, due_at INTEGER);
    `);
    db.prepare('INSERT INTO bunpro_vocab_cards VALUES (?,?,?,?,?,?)')
      .run('bunpro-vocab-628fe497425e9e4df18cde26', 'BEGINNER', 2, 3, 1, Date.now() - 1000); // 私
    db.prepare('INSERT INTO bunpro_vocab_cards VALUES (?,?,?,?,?,?)')
      .run('bunpro-vocab-4de45ba55e775c3aaf062824', 'SEASONED', 8, 10, 0, Date.now() + 86400000); // 本
    db.prepare('INSERT INTO bunpro_grammar_cards VALUES (?,?,?,?,?,?)')
      .run('bunpro-grammar-777328e0427f3190d0e0e40f', 'ADEPT', 4, 2, 0, Date.now() + 86400000); // だ
    db.close();

    const scope = await buildExamScope({ level: 'N5', mode: 'learned', dbPath, rootDir: process.cwd() });
    assert.equal(scope.summary.allowedVocab, 2);
    assert.equal(scope.summary.allowedGrammar, 1);
    assert.equal(scope.summary.priorityTargets, 2);
    assert.equal(scope.summary.masteredContext, 1);
    assert.ok(scope.allowedKanji.includes('私'));
    assert.ok(scope.allowedKanji.includes('本'));
    assert.ok(scope.forbiddenGrammar.some(g => g.level === 'N4'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lintExamDocument catches kanji leaks, reading leaks on underlined targets, SVG XSS, length bias, and key imbalance', () => {
  const scope = {
    allowedKanji: ['私'],
    allowedEntryIds: ['v1'],
    catalogEntryIds: ['v1'],
  };
  const baseQ = (id, correct) => ({
    id,
    type: 'single_choice',
    mondai: 'grammar_choice',
    difficulty: 'basic',
    prompt: 'テスト',
    options: [
      { id: 'a', text: 'い' },
      { id: 'b', text: 'ろ' },
      { id: 'c', text: 'は' },
      { id: 'd', text: 'に' },
    ],
    correctOptionId: correct,
    explanation: 'giải thích',
  });
  const doc = {
    schemaVersion: 2,
    id: 'bad-exam',
    title: 'Bad Exam',
    sections: [
      {
        id: 's1',
        title: 'Part 1',
        questions: [
          {
            id: 'q1',
            type: 'single_choice',
            mondai: 'kanji_reading',
            difficulty: 'basic',
            prompt: [{ text: '会議で' }, { text: '病院', reading: 'びょういん', underline: true }],
            media: { kind: 'svg', alt: 'bad', svg: '<svg viewBox="0 0 10 10" onload="x()"><script>1</script></svg>' },
            options: [
              { id: 'a', text: 'これはとてもながいせいかいのぶんです' },
              { id: 'b', text: 'みじかい' },
              { id: 'c', text: 'ふつう' },
              { id: 'd', text: 'ちがう' },
            ],
            correctOptionId: 'a',
            explanation: 'giải thích',
          },
          ...Array.from({ length: 7 }, (_, i) => baseQ(`q${i + 2}`, 'a')),
        ],
      },
    ],
  };

  const report = lintExamDocument(doc, { scope, rootDir: process.cwd(), enforceQuality: true });
  assert.equal(report.valid, false);
  assert.ok(report.errors.some(e => e.includes('reading vào từ gạch chân')));
  assert.ok(report.errors.some(e => e.includes('Kanji ngoài phạm vi')));
  assert.ok(report.errors.some(e => e.includes('script') || e.includes('onload')));
  assert.ok(report.errors.some(e => e.includes('Phân bố đáp án')));
  assert.ok(report.warnings.some(w => w.includes('dài hơn nhiều')));
  assert.ok(report.warnings.some(w => w.includes('"basic"')));
});
