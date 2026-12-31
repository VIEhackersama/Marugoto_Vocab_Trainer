function foldSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export const CATEGORY_LABELS = {
  moji_goi: '文字・語彙',
  bunpo_dokkai: '文法・読解',
  writing: '記述',
};

export const MONDAI_LABELS = {
  kanji_reading: '漢字読み',
  orthography: '表記',
  context_vocab: '文脈規定',
  paraphrase: '言い換え',
  grammar_choice: '文の文法',
  star_order: '★ 並べ替え',
  text_grammar: '文章の文法',
  reading_short: '短文読解',
  reading_medium: '中文読解',
  info_retrieval: '情報検索',
  vocab_recall: '語彙記述',
  conjugation: '活用',
  writing: '記述',
};

const KIND_BY_EXPLICIT = {
  vocab: { tag: '［語彙］', className: 'kind-vocab', label: 'Từ vựng' },
  grammar: { tag: '［文法］', className: 'kind-grammar', label: 'Ngữ pháp' },
  reading: { tag: '［読解］', className: 'kind-reading', label: 'Đọc hiểu' },
  jlpt_mock: { tag: '［模試］', className: 'kind-mock', label: 'Thi thử JLPT' },
  custom: { tag: '［模擬］', className: 'kind-mock', label: 'Tổng hợp' },
};

export function classifyExamKind(exam) {
  if (exam?.examKind && KIND_BY_EXPLICIT[exam.examKind]) {
    return KIND_BY_EXPLICIT[exam.examKind];
  }
  const haystack = `${exam?.title || ''} ${exam?.sourceId || ''}`.toLowerCase();
  if (/語彙|từ vựng|tu vung|vocab/.test(haystack)) {
    return { tag: '［語彙］', className: 'kind-vocab', label: 'Từ vựng' };
  }
  if (/文法|ngữ pháp|ngu phap|grammar|lesson/.test(haystack)) {
    return { tag: '［文法］', className: 'kind-grammar', label: 'Ngữ pháp' };
  }
  if (/読解|đọc|doc hieu|reading/.test(haystack)) {
    return { tag: '［読解］', className: 'kind-reading', label: 'Đọc hiểu' };
  }
  return { tag: '［模試］', className: 'kind-mock', label: 'Tổng hợp' };
}

function attemptPercent(attempt) {
  const m = attempt?.metrics;
  if (!m || !m.maxScore) return null;
  if (typeof m.correctPercent === 'number' && Number.isFinite(m.correctPercent)) {
    return Math.round(m.correctPercent);
  }
  return Math.round((m.score / m.maxScore) * 100);
}

export function summarizeExamHistory(examId, history = []) {
  const own = history.filter((a) => a.examId === examId);
  const activeDrafts = own.filter((a) => a.status !== 'SUBMITTED');
  const submitted = own
    .filter((a) => a.status === 'SUBMITTED')
    .sort((a, b) => (b.submittedAt || b.startedAt || 0) - (a.submittedAt || a.startedAt || 0));
  const latestSubmitted = submitted[0] || null;
  const percents = submitted.map(attemptPercent).filter((p) => p !== null);
  const bestPercent = percents.length ? Math.max(...percents) : null;
  return {
    attemptCount: own.length,
    activeDrafts,
    latestSubmitted,
    bestPercent,
    recent: [...own].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)),
  };
}

export function summarizeHistoryMetrics(history = []) {
  const total = history.length;
  const activeCount = history.filter((a) => a.status !== 'SUBMITTED').length;
  const submitted = history.filter((a) => a.status === 'SUBMITTED');
  const percents = submitted.map(attemptPercent).filter((p) => p !== null);
  const avgPercent = percents.length
    ? Math.round(percents.reduce((sum, p) => sum + p, 0) / percents.length)
    : null;
  return {
    total,
    activeCount,
    submittedCount: submitted.length,
    avgPercent,
  };
}

export function filterExams(exams = [], history = [], { search = '', status = 'all' } = {}) {
  const needle = foldSearch(search);
  return exams.filter((exam) => {
    if (needle) {
      const desc = typeof exam.description === 'string'
        ? exam.description
        : Array.isArray(exam.description)
          ? exam.description.map((t) => t?.text || '').join('')
          : '';
      const hay = foldSearch(`${exam.title || ''} ${exam.sourceId || ''} ${desc}`);
      if (!hay.includes(needle)) return false;
    }
    if (status === 'all') return true;
    const summary = summarizeExamHistory(exam.id, history);
    if (status === 'draft') return summary.activeDrafts.length > 0;
    if (status === 'done') return Boolean(summary.latestSubmitted);
    if (status === 'new') return summary.attemptCount === 0;
    return true;
  });
}

export function filterHistory(history = [], status = 'all') {
  if (status === 'active') return history.filter((a) => a.status !== 'SUBMITTED');
  if (status === 'submitted') return history.filter((a) => a.status === 'SUBMITTED');
  return history;
}
