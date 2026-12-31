import { existsSync } from 'node:fs';
import path from 'node:path';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const BLANK_RE = /\{\{([A-Za-z0-9][A-Za-z0-9_.:-]{0,119})}}/g;
const ASSET_IMAGE_RE = /^\/exams\/assets\/[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*\.(?:png|jpg|jpeg|webp|svg)$/;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const SAFE_LOCAL_URL_RE = /^url\(#[A-Za-z0-9_.:-]+\)$/;
const HAN_RE = /\p{Script=Han}/gu;

const LEVELS = new Set(['N5', 'N4', 'MIXED']);
const EXAM_KINDS = new Set(['jlpt_mock', 'vocab', 'grammar', 'reading', 'custom']);
const SCOPE_MODES = new Set(['learned', 'lessons', 'full']);
const CATEGORIES = new Set(['moji_goi', 'bunpo_dokkai', 'writing']);
const MONDAI = new Set([
  'kanji_reading', 'orthography', 'context_vocab', 'paraphrase',
  'grammar_choice', 'star_order', 'text_grammar',
  'reading_short', 'reading_medium', 'info_retrieval',
  'vocab_recall', 'conjugation', 'writing',
]);
const DIFFICULTIES = new Set(['basic', 'contextual', 'trap']);
const TARGET_KINDS = new Set(['VOCAB', 'GRAMMAR']);
const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'lineargradient', 'radialgradient', 'stop',
  'clippath', 'marker', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc',
]);
const ALLOWED_SVG_ATTRS = new Set([
  'xmlns', 'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight',
  'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline',
  'dx', 'dy', 'id', 'offset', 'stop-color', 'stop-opacity',
  'gradientunits', 'gradienttransform', 'clippathunits', 'clip-path',
  'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'markerunits',
  'marker-start', 'marker-mid', 'marker-end', 'preserveaspectratio',
  'role', 'aria-label', 'aria-hidden', 'lang', 'style',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function plainText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(t => (typeof t?.text === 'string' ? t.text : '')).join('');
  return '';
}

function checkFields(obj, pathStr, allowed, errors) {
  if (!isPlainObject(obj)) {
    errors.push(`${pathStr}: Cần một object.`);
    return false;
  }
  const set = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!set.has(key)) errors.push(`${pathStr}.${key}: Trường không được hỗ trợ.`);
  }
  return true;
}

function checkId(val, pathStr, errors) {
  if (typeof val !== 'string' || !ID_RE.test(val) || val === 'constructor' || val === 'prototype') {
    errors.push(`${pathStr}: ID không hợp lệ.`);
  }
}

function checkText(val, pathStr, errors, maxLen = 200000) {
  if (typeof val !== 'string' || !val.trim() || val.length > maxLen) {
    errors.push(`${pathStr}: Cần chuỗi không trống, tối đa ${maxLen} ký tự.`);
  }
}

function checkInt(val, pathStr, min, max, errors) {
  if (!Number.isInteger(val) || val < min || val > max) {
    errors.push(`${pathStr}: Cần số nguyên ${min}–${max}.`);
  }
}

function checkArray(val, pathStr, min, max, errors) {
  if (!Array.isArray(val) || val.length < min || val.length > max) {
    errors.push(`${pathStr}: Cần mảng có ${min}–${max} phần tử.`);
    return false;
  }
  return true;
}

function checkContent(node, pathStr, v2, errors) {
  if (typeof node === 'string') {
    checkText(node, pathStr, errors);
    return;
  }
  if (!checkArray(node, pathStr, 1, 10000, errors)) return;
  const allowed = v2 ? ['text', 'reading', 'underline', 'bold', 'star'] : ['text', 'reading'];
  node.forEach((tok, i) => {
    const p = `${pathStr}[${i}]`;
    if (!checkFields(tok, p, allowed, errors)) return;
    checkText(tok.text, `${p}.text`, errors);
    if ('reading' in tok) checkText(tok.reading, `${p}.reading`, errors);
    if (v2) {
      for (const flag of ['underline', 'bold', 'star']) {
        if (flag in tok && typeof tok[flag] !== 'boolean') {
          errors.push(`${p}.${flag}: Cần giá trị true/false.`);
        }
      }
    }
  });
}

function validateSvgMarkup(raw, pathStr, errors) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 64000) {
    errors.push(`${pathStr}: Nội dung SVG trống hoặc vượt 64.000 ký tự.`);
    return;
  }
  if (/<!DOCTYPE|<!ENTITY|<\?xml|<!--|<!\[CDATA\[/i.test(raw)) {
    errors.push(`${pathStr}: Không cho phép DOCTYPE, ENTITY, khai báo XML, comment hoặc CDATA trong SVG.`);
    return;
  }
  const trimmed = raw.trim();
  if (!/^<svg\b/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    errors.push(`${pathStr}: SVG phải bắt đầu bằng <svg> và kết thúc bằng </svg>.`);
    return;
  }
  const openRoot = trimmed.match(/^<svg\b([^>]*)>/i);
  if (!openRoot || !/\bviewBox\s*=\s*(?:"[^"]*\S[^"]*"|'[^']*\S[^']*')/i.test(openRoot[1])) {
    errors.push(`${pathStr}: Thẻ <svg> bắt buộc có thuộc tính viewBox.`);
  }
  // Ensure there is only a single top-level SVG tag and all tags/attrs belong to whitelist.
  const tagRe = /<\s*(\/?)\s*([A-Za-z][A-Za-z0-9:_-]*)([^>]*?)(\/?)>/g;
  let depth = 0;
  let closedRootAtEnd = false;
  let match;
  while ((match = tagRe.exec(trimmed)) !== null) {
    const [, closing, name, attrsRaw, selfClose] = match;
    const tagLower = name.toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(tagLower)) {
      errors.push(`${pathStr}: Thẻ SVG không được phép: <${name}>.`);
      continue;
    }
    if (closing) {
      depth--;
      if (depth === 0 && match.index + match[0].length === trimmed.length) closedRootAtEnd = true;
      continue;
    }
    if (depth === 0 && match.index > 0) {
      errors.push(`${pathStr}: SVG chỉ được có duy nhất một thẻ gốc <svg>.`);
    }
    // Check attributes
    const attrRe = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attrMatch;
    while ((attrMatch = attrRe.exec(attrsRaw)) !== null) {
      const attrName = attrMatch[1];
      const attrVal = (attrMatch[2] ?? attrMatch[3] ?? '').trim();
      const key = attrName.toLowerCase();
      const lower = attrVal.toLowerCase();
      if (key.startsWith('on')) {
        errors.push(`${pathStr}: Không cho phép thuộc tính sự kiện trong SVG: ${attrName}.`);
      } else if (!ALLOWED_SVG_ATTRS.has(key)) {
        errors.push(`${pathStr}: Thuộc tính SVG không được phép: ${attrName}.`);
      }
      if (key === 'xmlns') {
        if (tagLower !== 'svg' || attrVal !== 'http://www.w3.org/2000/svg') {
          errors.push(`${pathStr}: Thuộc tính xmlns trên SVG chỉ nhận http://www.w3.org/2000/svg.`);
        }
        continue;
      }
      if (/javascript:|vbscript:|data:|http:\/\/|https:\/\/|\/\/|<script|@import|expression\(/i.test(lower)) {
        errors.push(`${pathStr}: Giá trị thuộc tính SVG không an toàn (${attrName}).`);
      }
      if (/url\s*\(/i.test(attrVal) && (key === 'style' || !SAFE_LOCAL_URL_RE.test(attrVal))) {
        errors.push(`${pathStr}: SVG chỉ cho phép url(#id) nội bộ.`);
      }
    }
    if (!selfClose) depth++;
  }
  if (depth !== 0 || !closedRootAtEnd) {
    errors.push(`${pathStr}: Cấu trúc thẻ SVG không cân bằng.`);
  }
}

function validateMediaBlock(m, pathStr, rootDir, errors) {
  if (!isPlainObject(m)) {
    errors.push(`${pathStr}: Media cần một object.`);
    return;
  }
  const kind = m.kind;
  if (kind === 'notice') {
    checkFields(m, pathStr, ['kind', 'title', 'subtitle', 'body', 'fields', 'footer'], errors);
    if (!('title' in m) && !('body' in m) && !('fields' in m)) {
      errors.push(`${pathStr}: Thông báo cần ít nhất title, body hoặc fields.`);
    }
    for (const k of ['title', 'subtitle', 'body', 'footer']) {
      if (k in m) checkContent(m[k], `${pathStr}.${k}`, true, errors);
    }
    if ('fields' in m && checkArray(m.fields, `${pathStr}.fields`, 1, 20, errors)) {
      m.fields.forEach((f, i) => {
        const fp = `${pathStr}.fields[${i}]`;
        if (!checkFields(f, fp, ['label', 'value'], errors)) return;
        checkContent(f.label, `${fp}.label`, true, errors);
        checkContent(f.value, `${fp}.value`, true, errors);
      });
    }
  } else if (kind === 'table') {
    checkFields(m, pathStr, ['kind', 'caption', 'headers', 'rows', 'note'], errors);
    if ('caption' in m) checkContent(m.caption, `${pathStr}.caption`, true, errors);
    if ('note' in m) checkContent(m.note, `${pathStr}.note`, true, errors);
    if (!checkArray(m.rows, `${pathStr}.rows`, 1, 30, errors)) return;
    let cols = -1;
    m.rows.forEach((row, ri) => {
      const rp = `${pathStr}.rows[${ri}]`;
      if (!checkArray(row, rp, 1, 8, errors)) return;
      if (cols === -1) cols = row.length;
      if (row.length !== cols) errors.push(`${rp}: Số cột không khớp (${row.length} != ${cols}).`);
      row.forEach((cell, ci) => checkContent(cell, `${rp}[${ci}]`, true, errors));
    });
    if ('headers' in m && cols > 0 && checkArray(m.headers, `${pathStr}.headers`, cols, cols, errors)) {
      m.headers.forEach((h, hi) => checkContent(h, `${pathStr}.headers[${hi}]`, true, errors));
    }
  } else if (kind === 'svg') {
    checkFields(m, pathStr, ['kind', 'svg', 'alt', 'caption', 'maxWidth'], errors);
    checkText(m.svg, `${pathStr}.svg`, errors, 64000);
    checkText(m.alt, `${pathStr}.alt`, errors, 1000);
    if ('caption' in m) checkContent(m.caption, `${pathStr}.caption`, true, errors);
    if ('maxWidth' in m) checkInt(m.maxWidth, `${pathStr}.maxWidth`, 120, 900, errors);
    if (typeof m.svg === 'string') validateSvgMarkup(m.svg, `${pathStr}.svg`, errors);
  } else if (kind === 'image') {
    checkFields(m, pathStr, ['kind', 'src', 'alt', 'caption', 'maxWidth'], errors);
    checkText(m.src, `${pathStr}.src`, errors, 500000);
    checkText(m.alt, `${pathStr}.alt`, errors, 1000);
    if ('caption' in m) checkContent(m.caption, `${pathStr}.caption`, true, errors);
    if ('maxWidth' in m) checkInt(m.maxWidth, `${pathStr}.maxWidth`, 120, 900, errors);
    if (typeof m.src === 'string') {
      if (ASSET_IMAGE_RE.test(m.src)) {
        if (rootDir) {
          const assetFile = path.join(rootDir, 'public', ...m.src.slice(1).split('/'));
          if (!existsSync(assetFile)) {
            errors.push(`${pathStr}.src: Không tìm thấy file ảnh trên ổ đĩa (${assetFile}).`);
          }
        }
      } else if (!DATA_IMAGE_RE.test(m.src)) {
        errors.push(`${pathStr}.src: Ảnh chỉ nhận đường dẫn /exams/assets/... hoặc data:image/(png|jpeg|webp);base64,...`);
      }
    }
  } else {
    errors.push(`${pathStr}.kind: Chỉ nhận notice, table, svg, image.`);
  }
}

function validateMedia(node, pathStr, allowArray, rootDir, errors) {
  if (allowArray && Array.isArray(node)) {
    if (!checkArray(node, pathStr, 1, 4, errors)) return;
    node.forEach((item, i) => validateMediaBlock(item, `${pathStr}[${i}]`, rootDir, errors));
    return;
  }
  validateMediaBlock(node, pathStr, rootDir, errors);
}

function scanKanjiLeaks(content, pathStr, allowedKanji, errors) {
  if (!allowedKanji) return;
  const checkStr = (text, p) => {
    if (typeof text !== 'string') return;
    const unknown = [...new Set(text.match(HAN_RE) || [])].filter(ch => !allowedKanji.has(ch));
    if (unknown.length > 0) {
      errors.push(`${p}: Kanji ngoài phạm vi scope chưa gắn furigana reading: ${unknown.join(', ')}`);
    }
  };
  if (typeof content === 'string') checkStr(content, pathStr);
  else if (Array.isArray(content)) {
    content.forEach((tok, i) => {
      if (tok && typeof tok.text === 'string' && !tok.reading) {
        checkStr(tok.text, `${pathStr}[${i}]`);
      }
    });
  }
}

function scanMediaKanji(media, pathStr, allowedKanji, errors) {
  if (!media || !allowedKanji) return;
  const list = Array.isArray(media) ? media : [media];
  list.forEach((m, i) => {
    const mp = Array.isArray(media) ? `${pathStr}[${i}]` : pathStr;
    if (!isPlainObject(m)) return;
    if (m.kind === 'notice') {
      for (const k of ['title', 'subtitle', 'body', 'footer']) {
        if (k in m) scanKanjiLeaks(m[k], `${mp}.${k}`, allowedKanji, errors);
      }
      if (Array.isArray(m.fields)) {
        m.fields.forEach((f, fi) => {
          scanKanjiLeaks(f?.label, `${mp}.fields[${fi}].label`, allowedKanji, errors);
          scanKanjiLeaks(f?.value, `${mp}.fields[${fi}].value`, allowedKanji, errors);
        });
      }
    } else if (m.kind === 'table') {
      if ('caption' in m) scanKanjiLeaks(m.caption, `${mp}.caption`, allowedKanji, errors);
      if ('note' in m) scanKanjiLeaks(m.note, `${mp}.note`, allowedKanji, errors);
      if (Array.isArray(m.headers)) m.headers.forEach((h, hi) => scanKanjiLeaks(h, `${mp}.headers[${hi}]`, allowedKanji, errors));
      if (Array.isArray(m.rows)) m.rows.forEach((r, ri) => Array.isArray(r) && r.forEach((c, ci) => scanKanjiLeaks(c, `${mp}.rows[${ri}][${ci}]`, allowedKanji, errors)));
    } else if (m.kind === 'svg' || m.kind === 'image') {
      if ('caption' in m) scanKanjiLeaks(m.caption, `${mp}.caption`, allowedKanji, errors);
    }
  });
}

export function lintExamDocument(doc, { scope = null, rootDir = process.cwd(), enforceQuality = true } = {}) {
  const errors = [];
  const warnings = [];
  const stats = {
    schemaVersion: doc?.schemaVersion ?? null,
    questionCount: 0,
    singleChoiceCount: 0,
    fillBlankCount: 0,
    essayCount: 0,
    mediaCount: 0,
    mediaKinds: {},
    mondaiCounts: {},
    difficultyCounts: {},
    answerDistribution: [0, 0, 0, 0],
    targetCount: 0,
  };

  if (!isPlainObject(doc)) {
    return { valid: false, errors: ['$: Cần một object JSON.'], warnings, stats };
  }
  checkInt(doc.schemaVersion, '$.schemaVersion', 1, 2, errors);
  const v2 = doc.schemaVersion === 2;
  checkFields(
    doc,
    '$',
    v2
      ? ['schemaVersion', 'id', 'title', 'description', 'instructions', 'timeLimitMinutes', 'level', 'examKind', 'scope', 'sections']
      : ['schemaVersion', 'id', 'title', 'description', 'instructions', 'timeLimitMinutes', 'sections'],
    errors
  );
  checkId(doc.id, '$.id', errors);
  checkText(doc.title, '$.title', errors);
  for (const k of ['description', 'instructions']) if (k in doc) checkContent(doc[k], `$.${k}`, v2, errors);
  if ('timeLimitMinutes' in doc) checkInt(doc.timeLimitMinutes, '$.timeLimitMinutes', 1, 1440, errors);
  if (v2) {
    if ('level' in doc && !LEVELS.has(doc.level)) errors.push('$.level: Giá trị không hợp lệ.');
    if ('examKind' in doc && !EXAM_KINDS.has(doc.examKind)) errors.push('$.examKind: Giá trị không hợp lệ.');
    if ('scope' in doc) {
      if (checkFields(doc.scope, '$.scope', ['mode', 'level', 'lessons', 'note'], errors)) {
        if (!SCOPE_MODES.has(doc.scope.mode)) errors.push('$.scope.mode: Giá trị không hợp lệ.');
        if (!LEVELS.has(doc.scope.level)) errors.push('$.scope.level: Giá trị không hợp lệ.');
        if ('lessons' in doc.scope && checkArray(doc.scope.lessons, '$.scope.lessons', 1, 200, errors)) {
          doc.scope.lessons.forEach((l, i) => checkInt(l, `$.scope.lessons[${i}]`, 1, 200, errors));
        }
        if ('note' in doc.scope) checkText(doc.scope.note, '$.scope.note', errors);
      }
    }
  }

  const allowedKanji = scope?.allowedKanji ? new Set(scope.allowedKanji) : null;
  const allowedEntryIds = scope?.allowedEntryIds ? new Set(scope.allowedEntryIds) : null;
  const catalogEntryIds = scope?.catalogEntryIds ? new Set(scope.catalogEntryIds) : null;

  const sectionIds = new Set();
  const questionIds = new Set();
  const targetFreq = new Map();
  const mc4Positions = [];

  const countMedia = m => {
    if (!m) return;
    const list = Array.isArray(m) ? m : [m];
    for (const item of list) {
      if (!isPlainObject(item)) continue;
      stats.mediaCount++;
      stats.mediaKinds[item.kind] = (stats.mediaKinds[item.kind] || 0) + 1;
    }
  };

  if (checkArray(doc.sections, '$.sections', 1, 100, errors)) {
    doc.sections.forEach((s, si) => {
      const sp = `$.sections[${si}]`;
      if (!checkFields(s, sp, v2 ? ['id', 'title', 'instructions', 'category', 'passage', 'media', 'questions'] : ['id', 'title', 'instructions', 'passage', 'questions'], errors)) return;
      checkId(s.id, `${sp}.id`, errors);
      checkText(s.title, `${sp}.title`, errors);
      if (sectionIds.has(s.id)) errors.push(`${sp}.id: ID phần thi bị trùng.`);
      sectionIds.add(s.id);
      for (const k of ['instructions', 'passage']) if (k in s) checkContent(s[k], `${sp}.${k}`, v2, errors);
      if (v2) {
        if ('category' in s && !CATEGORIES.has(s.category)) errors.push(`${sp}.category: Giá trị không hợp lệ.`);
        if ('media' in s) {
          validateMedia(s.media, `${sp}.media`, true, rootDir, errors);
          countMedia(s.media);
          scanMediaKanji(s.media, `${sp}.media`, allowedKanji, errors);
        }
      }
      if ('passage' in s) scanKanjiLeaks(s.passage, `${sp}.passage`, allowedKanji, errors);

      if (!checkArray(s.questions, `${sp}.questions`, 1, 1000, errors)) return;
      s.questions.forEach((q, qi) => {
        const qp = `${sp}.questions[${qi}]`;
        if (!isPlainObject(q)) {
          errors.push(`${qp}: Cần một object.`);
          return;
        }
        stats.questionCount++;
        const type = q.type;
        if (type === 'single_choice') {
          stats.singleChoiceCount++;
          checkFields(q, qp, v2 ? ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'options', 'correctOptionId', 'points', 'media', 'mondai', 'difficulty', 'targets'] : ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'options', 'correctOptionId', 'points'], errors);
        } else if (type === 'fill_blank') {
          stats.fillBlankCount++;
          checkFields(q, qp, v2 ? ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'blanks', 'media', 'mondai', 'difficulty', 'targets'] : ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'blanks'], errors);
        } else if (type === 'essay') {
          stats.essayCount++;
          checkFields(q, qp, v2 ? ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'modelAnswer', 'media', 'mondai', 'difficulty', 'targets'] : ['id', 'type', 'prompt', 'promptTranslationEn', 'explanation', 'modelAnswer'], errors);
        } else {
          errors.push(`${qp}.type: Chỉ nhận single_choice, fill_blank, essay.`);
          return;
        }
        checkId(q.id, `${qp}.id`, errors);
        if (questionIds.has(q.id)) errors.push(`${qp}.id: ID câu hỏi bị trùng trong đề.`);
        questionIds.add(q.id);
        checkContent(q.prompt, `${qp}.prompt`, v2, errors);
        checkContent(q.explanation, `${qp}.explanation`, v2, errors);
        if ('promptTranslationEn' in q) checkText(q.promptTranslationEn, `${qp}.promptTranslationEn`, errors);
        if ('points' in q) checkInt(q.points, `${qp}.points`, 1, 100000, errors);

        if (v2) {
          if ('media' in q) {
            validateMedia(q.media, `${qp}.media`, true, rootDir, errors);
            countMedia(q.media);
            scanMediaKanji(q.media, `${qp}.media`, allowedKanji, errors);
          }
          if ('mondai' in q) {
            if (!MONDAI.has(q.mondai)) errors.push(`${qp}.mondai: Giá trị không hợp lệ.`);
            else stats.mondaiCounts[q.mondai] = (stats.mondaiCounts[q.mondai] || 0) + 1;
          }
          if ('difficulty' in q) {
            if (!DIFFICULTIES.has(q.difficulty)) errors.push(`${qp}.difficulty: Giá trị không hợp lệ.`);
            else stats.difficultyCounts[q.difficulty] = (stats.difficultyCounts[q.difficulty] || 0) + 1;
          }
          if ('targets' in q && checkArray(q.targets, `${qp}.targets`, 1, 5, errors)) {
            q.targets.forEach((t, ti) => {
              const tp = `${qp}.targets[${ti}]`;
              if (!checkFields(t, tp, ['entryId', 'kind', 'surface', 'reading', 'lesson'], errors)) return;
              checkText(t.surface, `${tp}.surface`, errors);
              if ('entryId' in t) {
                checkId(t.entryId, `${tp}.entryId`, errors);
                stats.targetCount++;
                targetFreq.set(t.entryId, (targetFreq.get(t.entryId) || 0) + 1);
                if (catalogEntryIds && !catalogEntryIds.has(t.entryId)) {
                  errors.push(`${tp}.entryId: Không tồn tại trong catalog Bunpro (${t.entryId}).`);
                } else if (allowedEntryIds && !allowedEntryIds.has(t.entryId)) {
                  errors.push(`${tp}.entryId: Mục "${t.surface}" (${t.entryId}) nằm ngoài scope đã chọn.`);
                }
              }
              if ('kind' in t && !TARGET_KINDS.has(t.kind)) errors.push(`${tp}.kind: Giá trị không hợp lệ.`);
              if ('reading' in t) checkText(t.reading, `${tp}.reading`, errors);
              if ('lesson' in t) checkInt(t.lesson, `${tp}.lesson`, 1, 200, errors);
            });
          }
          if (['kanji_reading', 'orthography'].includes(q.mondai) && Array.isArray(q.prompt)) {
            if (q.prompt.some(tok => tok?.underline === true && 'reading' in tok)) {
              errors.push(`${qp}.prompt: Không gắn reading vào từ gạch chân đang kiểm tra cách đọc/chữ viết.`);
            }
          }
        }
        scanKanjiLeaks(q.prompt, `${qp}.prompt`, allowedKanji, errors);

        if (type === 'single_choice') {
          if (!checkArray(q.options, `${qp}.options`, 2, 20, errors)) return;
          const optIds = new Set();
          q.options.forEach((o, oi) => {
            const op = `${qp}.options[${oi}]`;
            if (!checkFields(o, op, v2 ? ['id', 'text', 'media'] : ['id', 'text'], errors)) return;
            checkId(o.id, `${op}.id`, errors);
            checkContent(o.text, `${op}.text`, v2, errors);
            if (v2 && 'media' in o) {
              validateMedia(o.media, `${op}.media`, false, rootDir, errors);
              countMedia(o.media);
              scanMediaKanji(o.media, `${op}.media`, allowedKanji, errors);
            }
            if (optIds.has(o.id)) errors.push(`${op}.id: ID lựa chọn bị trùng.`);
            optIds.add(o.id);
            if (q.mondai !== 'orthography') {
              scanKanjiLeaks(o.text, `${op}.text`, allowedKanji, errors);
            }
          });
          checkId(q.correctOptionId, `${qp}.correctOptionId`, errors);
          if (!optIds.has(q.correctOptionId)) {
            errors.push(`${qp}.correctOptionId: Không tìm thấy lựa chọn đúng.`);
          } else if (enforceQuality && v2) {
            const correctIdx = q.options.findIndex(o => o.id === q.correctOptionId);
            if (q.options.length === 4 && correctIdx >= 0 && correctIdx < 4) {
              stats.answerDistribution[correctIdx]++;
              mc4Positions.push({ qId: q.id, pos: correctIdx });
            }
            // Length bias heuristic: avoid making the right answer obviously longer.
            const correctLen = plainText(q.options[correctIdx]?.text).trim().length;
            const distractorLens = q.options.filter((_, idx) => idx !== correctIdx).map(o => plainText(o.text).trim().length);
            if (distractorLens.length > 0 && correctLen > 0) {
              const avgDistractor = distractorLens.reduce((a, b) => a + b, 0) / distractorLens.length;
              if (avgDistractor > 0 && correctLen > avgDistractor * 1.8 && correctLen - avgDistractor >= 6) {
                warnings.push(`${qp}: Đáp án đúng dài hơn nhiều so với nhiễu (${correctLen} vs TB ${avgDistractor.toFixed(1)} ký tự) — dễ lộ đáp án.`);
              }
            }
          }
        } else if (type === 'fill_blank') {
          if (!checkArray(q.blanks, `${qp}.blanks`, 1, 100, errors)) return;
          const blankIds = new Set();
          q.blanks.forEach((b, bi) => {
            const bp = `${qp}.blanks[${bi}]`;
            if (!checkFields(b, bp, ['id', 'acceptedAnswers', 'points'], errors)) return;
            checkId(b.id, `${bp}.id`, errors);
            if (blankIds.has(b.id)) errors.push(`${bp}.id: ID chỗ trống bị trùng.`);
            blankIds.add(b.id);
            if (checkArray(b.acceptedAnswers, `${bp}.acceptedAnswers`, 1, 100, errors)) {
              b.acceptedAnswers.forEach((a, ai) => checkText(a, `${bp}.acceptedAnswers[${ai}]`, errors));
            }
            if ('points' in b) checkInt(b.points, `${bp}.points`, 1, 100000, errors);
          });
          const parts = typeof q.prompt === 'string' ? [q.prompt] : Array.isArray(q.prompt) ? q.prompt.map(t => String(t?.text || '')) : [];
          const found = [];
          for (const part of parts) {
            for (const m of part.matchAll(BLANK_RE)) found.push(m[1]);
            const rest = part.replace(BLANK_RE, '');
            if (rest.includes('{{') || rest.includes('}}')) {
              errors.push(`${qp}.prompt: Placeholder sai hoặc bị chia giữa các token.`);
            }
          }
          const foundSet = new Set(found);
          if (found.length !== blankIds.size || foundSet.size !== blankIds.size || [...blankIds].some(id => !foundSet.has(id))) {
            errors.push(`${qp}.prompt: Mỗi chỗ trống cần đúng một placeholder {{id}} tương ứng.`);
          }
          if (Array.isArray(q.prompt)) {
            for (const tok of q.prompt) {
              if (tok && typeof tok.text === 'string' && tok.text.includes('{{')) {
                if ('reading' in tok) errors.push(`${qp}.prompt: Không gắn reading vào token chứa chỗ trống.`);
                if (v2 && tok.star === true) errors.push(`${qp}.prompt: Không gắn star vào token chứa chỗ trống.`);
              }
            }
          }
        } else {
          checkContent(q.modelAnswer, `${qp}.modelAnswer`, v2, errors);
        }
      });
    });
  }

  if (stats.questionCount > 1000) {
    errors.push('$.sections: Tối đa 1.000 câu hỏi mỗi đề.');
  }

  if (enforceQuality && v2) {
    if (mc4Positions.length >= 8) {
      const counts = stats.answerDistribution;
      const letters = ['A', 'B', 'C', 'D'];
      for (let i = 0; i < 4; i++) {
        const ratio = counts[i] / mc4Positions.length;
        if (counts[i] === 0 || ratio > 0.45) {
          errors.push(`$.sections: Phân bố đáp án A/B/C/D bị lệch (${letters.map((l, idx) => `${l}:${counts[idx]}`).join(' ')}).`);
          break;
        }
      }
      let streak = 1;
      for (let i = 1; i < mc4Positions.length; i++) {
        if (mc4Positions[i].pos === mc4Positions[i - 1].pos) {
          streak++;
          if (streak >= 4) {
            errors.push(`$.sections: Lặp cùng vị trí đáp án ${letters[mc4Positions[i].pos]} liên tiếp >= 4 câu tại ${mc4Positions[i].qId}.`);
            break;
          }
        } else streak = 1;
      }
    }
    const diffTotal = Object.values(stats.difficultyCounts).reduce((a, b) => a + b, 0);
    if (diffTotal >= 8) {
      const basicRatio = (stats.difficultyCounts.basic || 0) / diffTotal;
      if (basicRatio > 0.45) {
        warnings.push(`$.sections: Tỷ lệ câu "basic" quá cao (${Math.round(basicRatio * 100)}%). Nên giữ <= 45% để đề sát độ khó JLPT.`);
      }
    }
    for (const [entryId, count] of targetFreq.entries()) {
      if (count > 2) {
        warnings.push(`$.sections: Mục tiêu ${entryId} bị hỏi lặp ${count} lần trong cùng đề.`);
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings, stats };
}
