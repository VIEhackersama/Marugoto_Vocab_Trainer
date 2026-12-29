import { SRS_STAGES, stageLabel, progressLabel } from '../bunproProgress.js';
import React, { Suspense, lazy, useState } from 'react';
import { toKanjiLesson } from './BunproVocabDetail.jsx';

const ContentEditor = lazy(() =>
  import('./BunproContentEditor.jsx').then((m) => ({
    default: m.ContentEditor,
  })),
);

export function GrammarExamples({ sentences = [] }) {
  return <section className="vocab-examples"><h3>Câu luyện tập · {String(sentences.length).padStart(2, '0')}</h3>{!sentences.length && <p className="catalog-coverage">Chưa có câu luyện tập. Có thể thêm trong Chỉnh sửa.</p>}{sentences.map((s, i) => <article className="vocab-example" key={s.id}><span className="vocab-example-index">{String(i + 1).padStart(2, '0')}</span><div className="vocab-example-body"><span className="eyebrow">{s.status === 'VERIFIED' ? 'Đã kiểm tra' : 'Cần kiểm tra'}</span><p lang="ja" className="vocab-sentence">{s.sentence}</p><p lang="ja" className="catalog-reading">{s.reading}</p><p>{s.translationVi}</p><p className="catalog-coverage">{s.explanationVi}</p></div></article>)}</section>;
}

export function GrammarSourceExamples({ source }) {
  if (!source?.examples?.length) return null;
  return <section className="vocab-examples"><h3>Ví dụ gốc Bunpro · {String(source.examples.length).padStart(2, '0')}</h3>
    <p className="catalog-coverage">Bản dịch tiếng Anh từ nguồn · cần đối chiếu độ đầy đủ.</p>
    {source.examples.map((s, i) => <article className="vocab-example" key={s.id}>
      <span className="vocab-example-index">{String(i + 1).padStart(2, '0')}</span>
      <div className="vocab-example-body">
        {s.type === 'explanation' && <span className="eyebrow">trong giải thích</span>}
        <p lang="ja" className="vocab-sentence">{s.tokens?.length ? s.tokens.map((t,j) => t.reading ? <ruby key={j}>{t.text}<rt>{t.reading}</rt></ruby> : <React.Fragment key={j}>{t.text}</React.Fragment>) : s.sentence}</p>
        <p lang="ja" className="catalog-reading">{s.reading}</p><p lang="en" className="vocab-meaning-en">{s.translationEn}</p>
        {s.notes && <p className="catalog-coverage">{s.notes}</p>}
      </div>
    </article>)}
  </section>;
}

export function BunproGrammarDetail({ entry, busy, onClose, onAssign, onLearn, onSave }) {
  const [editing, setEditing] = useState(false), [tier, setTier] = useState(String(entry.stage ?? 1));
  const c = entry.content;
  const ready = c.status === 'VERIFIED' && c.meaningVi?.trim() && c.structure?.trim() && c.explanationVi?.trim();
  const kanjiLesson = toKanjiLesson(entry.lesson);
  return <aside className="catalog-detail vocab-detail" aria-label={`Chi tiết ${c.title}`}>
    <div className="jp-wagara-strip jp-motif detail-wagara" aria-hidden="true" />
    <span className="jp-tonbo tl jp-motif" aria-hidden="true" />
    <span className="jp-tonbo tr jp-motif" aria-hidden="true" />
    <span className="jp-tonbo bl jp-motif" aria-hidden="true" />
    <span className="jp-tonbo br jp-motif" aria-hidden="true" />
    <div className="detail-spine jp-motif" aria-hidden="true">
      <div className="jp-tategaki detail-tategaki">
        {kanjiLesson ? `文法帳・第${kanjiLesson}課` : '文法帳'}
      </div>
    </div>
    <div className="jp-shiori jp-motif" aria-hidden="true" />
    <span className="detail-kanji-watermark jp-motif" aria-hidden="true" lang="ja">文</span>
    <div className="vocab-detail-inner">
    <div className="catalog-detail-top"><span>Lesson {String(entry.lesson).padStart(2, '0')} · {progressLabel(entry)}</span><button className="text-button" disabled={busy} onClick={onClose}>Đóng</button></div>
    <div className="detail-headword">
      <h2 lang="ja">{c.title}</h2>
      <p className="catalog-reading" lang="ja">{c.reading}</p>
    </div>
    <div className="vocab-dict-pos"><span lang="ja">［文法］</span></div>
    <div className="detail-hanko-rule" aria-hidden="true" />
    {editing ? (
      <Suspense fallback={<p className="catalog-loading" role="status">Đang tải trình chỉnh sửa…</p>}>
        <ContentEditor entry={entry} busy={busy} onCancel={() => setEditing(false)} onSave={async content => { if (await onSave(entry.id, content)) setEditing(false); }} />
      </Suspense>
    ) : <>
      <p className="vocab-meaning-vi">{c.meaningVi || 'Chưa có nghĩa Việt'}</p><p lang="en" className="vocab-meaning-en">{c.meaningEn}</p>
      <h3>Cấu trúc</h3><p className="grammar-structure" lang="ja">{c.structure || 'Chưa có cấu trúc'}</p><h3>Cách dùng{!c.explanationVi && c.grammarSource?.explanationEn ? ' · bản gốc tiếng Anh' : ''}</h3><p className="grammar-explanation" lang={c.explanationVi ? 'vi' : 'en'}>{c.explanationVi || c.grammarSource?.explanationEn || 'Chưa có giải thích'}</p>
      {c.status !== 'VERIFIED' && <p className="catalog-coverage">Cần kiểm tra nội dung trước khi học</p>}
      <div className="detail-srs-box">
        <div className="vocab-tier-control"><label>Mức học<select value={tier} disabled={busy} onChange={e => setTier(e.target.value)}>{SRS_STAGES.map(t => <option key={t} value={t}>{stageLabel(t)}</option>)}</select></label><button className="button-secondary" disabled={busy} onClick={() => onAssign([entry.id], tier)}>Gán mức</button></div>
        <div className="inline-actions catalog-detail-actions"><button className="button-secondary" disabled={busy} onClick={() => setEditing(true)}>Chỉnh sửa</button>{!entry.tier && <button className="button-primary" disabled={busy || !ready} onClick={() => onLearn(entry.id)}>Chọn học mẫu này</button>}</div>
      </div>
      <GrammarSourceExamples source={c.grammarSource} />
      <GrammarExamples sentences={c.sentences} /><a href={entry.sourceUrl} target="_blank" rel="noreferrer">Xem nguồn Bunpro ↗</a>
    </>}
    </div>
  </aside>;
}
