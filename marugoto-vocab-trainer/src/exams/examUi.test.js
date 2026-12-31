import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExamKind,
  summarizeExamHistory,
  summarizeHistoryMetrics,
  filterExams,
  filterHistory,
} from './examUi.js';

const EXAMS = [
  { id: 'e1', sourceId: 'vocab-01', title: '語彙テスト 01 · Từ vựng N5', description: '60 câu trắc nghiệm' },
  { id: 'e2', sourceId: 'lesson-9', title: '文法テスト · Lesson 9', description: 'Ngữ pháp so sánh' },
  { id: 'e3', sourceId: 'reading-1', title: '読解練習 1', description: [{ text: 'Đọc hiểu' }] },
  { id: 'e4', sourceId: 'mock-a', title: 'Đề tổng hợp tháng 10', description: 'Luyện tập' },
];

const HISTORY = [
  { id: 'a1', examId: 'e1', status: 'SUBMITTED', startedAt: 100, submittedAt: 200, metrics: { score: 8, maxScore: 10, correctPercent: 80 } },
  { id: 'a2', examId: 'e1', status: 'SUBMITTED', startedAt: 300, submittedAt: 400, metrics: { score: 6, maxScore: 10, correctPercent: 60 } },
  { id: 'a3', examId: 'e2', status: 'PAUSED', startedAt: 500, metrics: { score: 0, maxScore: 10, correctPercent: 0 } },
  { id: 'a4', examId: 'e4', status: 'IN_PROGRESS', startedAt: 600, metrics: { score: 0, maxScore: 0, correctPercent: 0 } },
];

test('classifyExamKind maps Japanese and Vietnamese exam labels cleanly', () => {
  assert.equal(classifyExamKind(EXAMS[0]).tag, '［語彙］');
  assert.equal(classifyExamKind(EXAMS[0]).className, 'kind-vocab');
  assert.equal(classifyExamKind(EXAMS[1]).tag, '［文法］');
  assert.equal(classifyExamKind(EXAMS[1]).className, 'kind-grammar');
  assert.equal(classifyExamKind(EXAMS[2]).tag, '［読解］');
  assert.equal(classifyExamKind(EXAMS[3]).tag, '［模試］');
  assert.equal(classifyExamKind({ title: 'Test bất kỳ', examKind: 'vocab' }).className, 'kind-vocab');
  assert.equal(classifyExamKind({ title: 'Test bất kỳ', examKind: 'grammar' }).className, 'kind-grammar');
  assert.equal(classifyExamKind({ title: 'Test bất kỳ', examKind: 'reading' }).className, 'kind-reading');
  assert.equal(classifyExamKind({ title: 'Test bất kỳ', examKind: 'jlpt_mock' }).tag, '［模試］');
});

test('summarizeExamHistory and summarizeHistoryMetrics compute accurate stats', () => {
  const s1 = summarizeExamHistory('e1', HISTORY);
  assert.equal(s1.attemptCount, 2);
  assert.equal(s1.activeDrafts.length, 0);
  assert.equal(s1.latestSubmitted.id, 'a2');
  assert.equal(s1.bestPercent, 80);

  const s2 = summarizeExamHistory('e2', HISTORY);
  assert.equal(s2.activeDrafts.length, 1);
  assert.equal(s2.latestSubmitted, null);
  assert.equal(s2.bestPercent, null);

  const overall = summarizeHistoryMetrics(HISTORY);
  assert.deepEqual(overall, {
    total: 4,
    activeCount: 2,
    submittedCount: 2,
    avgPercent: 70,
  });
});

test('filterExams supports accentless Vietnamese, Japanese, and status filters', () => {
  assert.deepEqual(filterExams(EXAMS, HISTORY, { search: 'tu vung' }).map((e) => e.id), ['e1']);
  assert.deepEqual(filterExams(EXAMS, HISTORY, { search: '読解' }).map((e) => e.id), ['e3']);
  assert.deepEqual(filterExams(EXAMS, HISTORY, { status: 'draft' }).map((e) => e.id), ['e2', 'e4']);
  assert.deepEqual(filterExams(EXAMS, HISTORY, { status: 'done' }).map((e) => e.id), ['e1']);
  assert.deepEqual(filterExams(EXAMS, HISTORY, { status: 'new' }).map((e) => e.id), ['e3']);
});

test('filterHistory partitions active and submitted attempts', () => {
  assert.equal(filterHistory(HISTORY, 'all').length, 4);
  assert.deepEqual(filterHistory(HISTORY, 'active').map((a) => a.id), ['a3', 'a4']);
  assert.deepEqual(filterHistory(HISTORY, 'submitted').map((a) => a.id), ['a1', 'a2']);
});
