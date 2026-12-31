---
name: jlpt-exam-generator
description: Generates authentic JLPT N5/N4 Japanese exams (schemaVersion 2) with strict Bunpro scope control, inline visual media (notice cards, tables, sanitized SVG diagrams, and zero-text generated images), underline/star-order formatting, Bunpro target diagnostics, automated linting, and direct publish into Marugoto Vocab Trainer's exam library. Activate whenever the user asks to create, generate, draft, or design a Japanese test, JLPT mock exam, vocab quiz, grammar test, or reading test for this app.
---

# JLPT Exam Generator (Exam Engine v2 · Marugoto Vocab Trainer)

You are generating exams for **Marugoto Vocab Trainer** using `schemaVersion: 2`. Never guess what is "in N5/N4" from memory and never hand-skip validation. Follow the 4-step closed loop below.

## Step 1 — Extract Ground-Truth Scope Pack
Always generate a scope pack first from the bundled Bunpro catalog and (when using `learned`) the local SQLite progress DB (`backend/data/trainer.db`):

```powershell
# 1) Based on what the user has actually learned in Bunpro SRS (prioritizes weak/due/Beginner-Adept items)
npm run exams:scope -- --level N5 --mode learned --out tmp/scope.json

# 2) Restricted to specific lessons
npm run exams:scope -- --level N5 --mode lessons --lessons 1-6 --out tmp/scope.json

# 3) Full JLPT level
npm run exams:scope -- --level N5 --mode full --out tmp/scope.json
```

Read the generated summary (`priorityTargets`, `masteredContext`, `allowedGrammar`, `forbiddenGrammar`, `allowedKanji`).
- If `--mode learned` returns fewer than 15 vocab or 5 grammar items, inform the user before widening to `--mode lessons` or `--mode full`.
- Treat `forbiddenGrammar` as a hard ban inside passages, prompts, and options.

## Step 2 — Blueprint Mondai & Difficulty Matrix
Target a balanced JLPT difficulty mix (do NOT make every question trivial recall):
- **25% `basic`**: Clean standard recognition/production.
- **50% `contextual`**: Natural sentences or 2-turn A/B dialogues (`A「…」 B「…」`).
- **25% `trap`**: High-confusion JLPT distinctions (long vowels, `っ`, rendaku, `に` vs `で`, `は` vs `が`, `～てから` vs `～まえに`, godan exceptions like `行く → 行って`).

Cover the authentic JLPT Mondai types (`mondai` field) appropriate to the user's request:
1. `kanji_reading` (`漢字読み`): Sentence with **underlined** Kanji (`{"text":"...","underline":true}`) — **NEVER attach `reading` to the underlined token**. Distractors must target length (`う/い`), small kana (`ゃ/ゅ/ょ/っ`), or voicing (`だ/た`).
2. `orthography` (`表記`): Sentence with **underlined** hiragana/katakana (`{"text":"...","underline":true}`) asking for the right Kanji/katakana. Distractors must be visually/phonetically similar Kanji.
3. `context_vocab` (`文脈規定`): Fill blank in context. All 4 options MUST share the **same part of speech and semantic field** (e.g., 4 verbs of motion, never 3 unrelated nouns).
4. `paraphrase` (`言い換え類義`): Underlined phrase/sentence; choose the closest equivalent phrasing.
5. `grammar_choice` (`文の文法 1`): Particles, conjugation, or sentence-final expressions in natural context or A/B dialogue.
6. `star_order` (`文の文法 2 — ★ 並べ替え`): Include a `{"text":"★","star":true}` token in `prompt` alongside 3 `＿＿` blanks and 4 clause chunks in `options`. `correctOptionId` is the chunk that lands in the `★` slot. Confirm there is **only one** grammatically natural ordering.
7. `text_grammar` (`文章の文法`): Short passage in `section.passage` with numbered bold blanks (`[ 1 ]`, `[ 2 ]`) checking cohesion, tense, and conjunctions.
8. `reading_short` / `reading_medium` / `info_retrieval` (`読解・情報検索`): Use `section.passage` and/or `section.media`.

Additional rules:
- Set `category` on each section (`"moji_goi"`, `"bunpo_dokkai"`, `"writing"`).
- Link every question to real `entryId`s from the scope pack via `targets: [{ "entryId": "...", "kind": "VOCAB"|"GRAMMAR", "surface": "...", "lesson": N }]` so post-submit Bunpro weakness diagnosis works automatically.
- Balance `correctOptionId` evenly across A/B/C/D (no letter > 45%, no 4 identical answers in a row) and match option lengths (never make the right answer noticeably longer).
- For **vocabulary-focused exams** (`examKind: "vocab"`), follow the `promptTranslationEn` + kana-recall rules in `public/exams/generate-exam-prompt.txt` (do NOT leak target kanji/reading inside prompts/translations).
- Write `explanation` in clear Vietnamese explaining why the answer is right AND why the tempting distractors fail.

## Step 3 — Choose the Right Visual Media (`media`)
Never ask an image generator to render Japanese text, flyers, or timetables (AI image models garble kanji). Use the 3 channels below:
1. **`kind: "notice"` or `kind: "table"`** (preferred for `情報検索`): Announcements, memos, opening hours, bus/train schedules, menus, price lists. Inside `notice`/`table`, every text field accepts rich content tokens so furigana and exam fonts work seamlessly.
2. **`kind: "svg"`** (inline sanitized SVG with `viewBox`): Spatial diagrams (`上・下・中・右・左・隣`), room layouts, street maps, clock faces, weekly calendars, simple icons. Keep SVGs clean (`stroke="currentColor"`, subtle theme-safe fills, no `<script>`, no `on*`, no `<foreignObject>`, no external URLs). Always provide accurate `alt` text.
3. **`kind: "image"`**: Only for realistic situational scenes, people/actions, or 2×2 picture-choice options. Invoke the `image-generator` subagent with a **strict zero-text brief** ("no text, no letters, no Japanese characters, no labels"), copy the saved file into `public/exams/assets/<exam-id>/<file>.webp` (or `.png`/`.jpg`), and reference `src: "/exams/assets/<exam-id>/<file>.webp"`.

## Step 4 — Lint & Direct Publish into the App
Write the draft JSON to `tmp/<exam-id>.json`, then run:

```powershell
npm run exams:publish -- tmp/<exam-id>.json --scope tmp/scope.json
```

`exams:publish` runs `examLinter` strictly (Schema v2 parity, SVG security, asset existence on disk, Kanji-outside-scope leak check, `kanji_reading` ruby leak check, option length bias, A/B/C/D balance, and Bunpro `entryId` verification).
- Fix **every error and warning** until `exams:publish` exits `0`.
- It writes the validated JSON to both `public/exams/library/<id>.json` and `backend/data/exams/<id>.json`, where the running backend auto-syncs it into the **Thư viện đề** tab without manual copy-paste.
- Clean up temporary draft files if no longer needed (keep `public/exams/library/<id>.json` and any referenced `public/exams/assets/<exam-id>/` files).
