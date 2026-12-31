import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('downloadable sample has shared reading, furigana, all question types and valid answer references', async () => {
  const sample = JSON.parse(await readFile(new URL('../../public/exams/exam-template.json', import.meta.url), 'utf8'));
  const schema = JSON.parse(await readFile(new URL('../../public/exams/exam.schema.json', import.meta.url), 'utf8'));
  const prompt = await readFile(new URL('../../public/exams/generate-exam-prompt.txt', import.meta.url), 'utf8');
  const validVersions = schema.properties.schemaVersion.enum || [schema.properties.schemaVersion.const];
  assert.ok(validVersions.includes(sample.schemaVersion));
  assert.ok(sample.sections.some(s => Array.isArray(s.passage) && s.passage.some(t => t.reading)));
  const questions = sample.sections.flatMap(s => s.questions);
  assert.deepEqual(new Set(questions.map(q => q.type)), new Set(['single_choice', 'fill_blank', 'essay']));
  assert.equal(new Set(questions.map(q => q.id)).size, questions.length);
  for (const q of questions) {
    assert.ok(q.explanation);
    if (q.type === 'single_choice') assert.ok(q.options.some(o => o.id === q.correctOptionId));
    if (q.type === 'essay') assert.ok(q.modelAnswer);
    if (q.type === 'fill_blank') {
      const text = typeof q.prompt === 'string' ? q.prompt : q.prompt.map(t => t.text).join('');
      assert.deepEqual([...text.matchAll(/\{\{([^}]+)}}/g)].map(m => m[1]).sort(), q.blanks.map(b => b.id).sort());
      q.blanks.forEach(b => assert.ok(b.acceptedAnswers.length));
    }
    assert.ok(prompt.includes(q.type));
  }
});

test('vocabulary authoring includes full English support and actual kana production', async () => {
  const sample = JSON.parse(await readFile(new URL('../../public/exams/vocab-template.json', import.meta.url), 'utf8'));
  const schema = JSON.parse(await readFile(new URL('../../public/exams/exam.schema.json', import.meta.url), 'utf8'));
  const prompt = await readFile(new URL('../../public/exams/generate-exam-prompt.txt', import.meta.url), 'utf8');
  const questions = sample.sections.flatMap(s => s.questions);
  assert.deepEqual(new Set(questions.map(q => q.type)), new Set(['single_choice', 'fill_blank']));
  for (const kind of ['choice', 'fill', 'essay']) assert.ok(schema.$defs[kind].properties.promptTranslationEn);
  for (const q of questions) {
    assert.equal(typeof q.promptTranslationEn, 'string');
    assert.ok(q.promptTranslationEn.trim());
    assert.equal(typeof q.prompt, 'string'); // No ruby can disclose the tested reading.
    if (q.type === 'fill_blank') {
      assert.ok(q.prompt.includes('{{reading}}'));
      for (const answer of q.blanks[0].acceptedAnswers) {
        assert.match(answer, /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u);
        assert.ok(!q.prompt.includes(answer));
        assert.ok(!q.promptTranslationEn.includes(answer));
      }
    }
  }
  assert.ok(prompt.includes('ĐỀ TẬP TRUNG TỪ VỰNG'));
  assert.ok(prompt.includes('promptTranslationEn'));
});

test('jlpt-n5-sample-v2 passes strict linter against full N5 scope with zero errors and warnings', async () => {
  const { buildExamScope } = await import('../../scripts/exams/lib/examScope.mjs');
  const { lintExamDocument } = await import('../../scripts/exams/lib/examLinter.mjs');
  const scope = await buildExamScope({ level: 'N5', mode: 'full', rootDir: process.cwd() });
  const sampleV2 = JSON.parse(await readFile(new URL('../../public/exams/library/jlpt-n5-sample-v2.json', import.meta.url), 'utf8'));
  const report = lintExamDocument(sampleV2, { scope, rootDir: process.cwd(), enforceQuality: true });
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
  assert.equal(report.stats.schemaVersion, 2);
  assert.equal(report.stats.mediaKinds.svg, 1);
  assert.equal(report.stats.mediaKinds.notice, 1);
  assert.equal(report.stats.mediaKinds.table, 1);
});
