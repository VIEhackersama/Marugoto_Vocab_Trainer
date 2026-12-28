"""Rebuild the offline annotations with Python 3.12+ and the sibling requirements.txt.

Run generate.py from any directory. Ambiguous examples are listed in tmp/cloze-review.jsonl;
publishing requires a source-bound decision in reviewed.json for every unresolved case.
Java loads the generated resource directly and does not require Python or a tokenizer.
"""
import argparse
from collections import Counter
from typing import NamedTuple, TypedDict, NotRequired
from dataclasses import dataclass
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote

from sudachipy import dictionary, tokenizer

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "backend/src/main/resources/bunpro"
KANA = re.compile(r"[ぁ-ゖゝゞー]+")
SPLIT = tokenizer.Tokenizer.SplitMode.A


class Content(TypedDict):
    title: str
    reading: str


class Furigana(TypedDict):
    text: str
    reading: str


class SourceExample(TypedDict):
    sourceId: str
    sentence: str
    translation: str
    reading: str | None
    furigana: list[Furigana]


class Override(TypedDict):
    hash: str
    spans: list[tuple[int, int, str]]
    join: NotRequired[bool]
    sentence: NotRequired[str]
    translationEn: NotRequired[str]


type ReadingRange = tuple[int, int, str]
type Boundaries = tuple[int, int]


def hira(text: str) -> str:
    return "".join(chr(ord(c) - 96) if "ァ" <= c <= "ヶ" else c
                   for c in unicodedata.normalize("NFKC", text))


def fingerprint(text: str) -> str:
    return sha256(text.encode("utf-8")).hexdigest()[:24]


class SourceMarkup(HTMLParser):
    """Keep original character coordinates, ruby readings and emphasis in the captured paragraphs."""
    def __init__(self, markup: str) -> None:
        super().__init__()
        self.paragraphs: dict[str, tuple[list[ReadingRange], list[Boundaries]]] = {}
        self.active = False
        self.feed(markup)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "p":
            self.active = True
            self.text = ""
            self.hidden = 0
            self.ruby = None
            self.rt = False
            self.ranges = []
            self.strong = []
            self.starts = []
        elif self.active:
            if tag == "ruby":
                self.ruby = (len(self.text), "")
            elif tag in {"rp", "rt"}:
                self.hidden += 1
                self.rt = tag == "rt"
            elif tag == "strong":
                self.starts.append(len(self.text))

    def handle_data(self, text: str) -> None:
        if self.active:
            if not self.hidden:
                self.text += text
            elif self.rt and self.ruby is not None:
                self.ruby = (self.ruby[0], self.ruby[1] + text)

    def handle_endtag(self, tag: str) -> None:
        if not self.active:
            return
        if tag == "p":
            self.paragraphs[self.text] = (self.ranges, self.strong)
            self.active = False
        elif tag == "ruby" and self.ruby is not None:
            self.ranges.append((self.ruby[0], len(self.text), hira(self.ruby[1])))
            self.ruby = None
        elif tag in {"rp", "rt"}:
            self.hidden -= 1
            self.rt = False
        elif tag == "strong" and self.starts:
            self.strong.append((self.starts.pop(), len(self.text)))


@dataclass(frozen=True)
class Piece:
    start: int
    end: int
    text: str
    base: str
    reading: str
    pos: str
    subtype: str


class Headword(NamedTuple):
    title: str
    reading: str
    forms: set[str]
    tokens: list[Piece]


def pieces(engine: tokenizer.Tokenizer, text: str) -> list[Piece]:
    return [Piece(m.begin(), m.end(), m.surface(), m.dictionary_form(), hira(m.reading_form()),
                  *m.part_of_speech()[:2]) for m in engine.tokenize(text, SPLIT)]


def source_reading(text: str, start: int, end: int, rubies: list[ReadingRange]) -> str:
    result = ""
    at = start
    for left, right, reading in rubies:
        if right <= start or left >= end:
            continue
        if left < start or right > end:
            return ""
        result += text[at:left] + reading
        at = right
    result = hira(result + text[at:end])
    return result if KANA.fullmatch(result) else ""


def aligned_ruby(example: SourceExample) -> list[ReadingRange]:
    """Trust sequential ruby positions only if they reconstruct the source's full reading."""
    sentence = example["sentence"]
    at = 0
    rendered = []
    ranges = []
    for token in example["furigana"]:
        start = sentence.find(token["text"], at)
        if start < 0 or not token["text"]:
            return []
        rendered.extend([sentence[at:start],token["reading"]])
        at = start + len(token["text"])
        ranges.append((start, at, hira(token["reading"])))
    rendered.append(sentence[at:])
    return ranges if hira("".join(rendered)) == hira(example["reading"] or "") else []


def inflection_end(tokens: list[Piece], index: int) -> int:
    end = index + 1
    while end < len(tokens):
        t = tokens[end]
        prior = tokens[end - 1]
        if t.pos == "助動詞" or (t.pos == "接尾辞" and (t.subtype in {"形容詞的", "動詞的"} or t.text == "さ")):
            end += 1
        elif t.text in {"て", "で", "ば", "たり", "だり", "ちゃ", "じゃ", "ながら"} and t.subtype in {"接続助詞", "副助詞"}:
            end += 1
        elif prior.text in {"て", "で"} and t.base in {"いる", "居る", "おる", "ある", "おく", "しまう", "くださる", "下さる", "みる", "くる", "いく", "いける", "もらう", "くれる", "いただく", "いただける", "あげる"}:
            end += 1
        elif t.text in {"なさい","ください","下さい"} or t.subtype == "助動詞語幹" and t.base == "そう":
            end += 1
        elif t.base in {"始める","続ける","終わる","直す","なる"} and (prior.pos == "形容詞" or prior.pos == "動詞" and prior.text != prior.base):
            end += 1
        elif prior.text == "て" and t.text == "は" and end+1 < len(tokens) and tokens[end+1].base in {"いける","なる"}:
            end += 1
        elif t.pos in {"動詞", "形容詞"} and t.base in {"すぎる", "過ぎる", "ない"}:
            end += 1
        elif prior.text in {"ば","は","ちゃ"} and t.base in {"なる","いける"} and end >= 2 and any(p.base=="ない" for p in tokens[max(index,end-4):end]):
            end += 1
        else:
            break
    return end


def headword(engine: tokenizer.Tokenizer, content: Content, definition: str) -> Headword:
    title = content["title"].lstrip("〜～ ")
    listed = re.findall(r"([^\s、【】]+)\s*【([^】]+)】", definition.partition("All Forms")[2])
    source_reading = hira(content["reading"] or "")
    word_readings = [hira(y) for w,y in listed if w == title]
    reading = source_reading if source_reading in word_readings else next(iter(word_readings), "")
    if not reading and re.search(r"[0-9０-９]", title) and KANA.fullmatch(source_reading):
        reading = source_reading
    if not reading:
        reading = hira(title) if KANA.fullmatch(hira(title)) else "".join(t.reading for t in pieces(engine,title))
    reading = reading.replace("・", "")
    if not KANA.fullmatch(reading):
        raise ValueError(f"No canonical reading for {title}: {reading}")
    forms = {title, reading}
    for word, yomi in listed:
        if hira(yomi) == reading:
            forms.add(word)
    return Headword(title, reading, {hira(f) for f in forms}, pieces(engine,title))


def find_masks(engine: tokenizer.Tokenizer, head: Headword, example: SourceExample,
               markup: SourceMarkup) -> tuple[list[ReadingRange], list[Boundaries]]:
    sentence = example["sentence"]
    title, base_reading, forms, head_tokens = head
    rubies, emphasized = markup.paragraphs.get(sentence, ([], []))
    if not rubies:
        rubies = aligned_ruby(example)
    tokens = pieces(engine, sentence)
    candidates = {}
    max_length = max(map(len, forms))
    for i, first in enumerate(tokens):
        for j in range(i, len(tokens)):
            last = tokens[j]
            prefix = sentence[first.start:last.start]
            if len(prefix) > max_length:
                break
            exact = hira(prefix + last.text) in forms
            dictionary_form = hira(prefix + last.base)
            lemma = dictionary_form in forms
            if last.pos == "動詞" and dictionary_form.endswith("る") and len(dictionary_form) >= 2:
                e_row = "えけげせぜてでねへべぺめれ"
                if dictionary_form[-2] in e_row:
                    godan = dictionary_form[:-2] + "うくぐすずつづぬふぶぷむる"[e_row.index(dictionary_form[-2])]
                    lemma = lemma or godan in forms
            if not (exact or lemma):
                continue
            yomi = source_reading(sentence, first.start, last.end, rubies)
            # Distinguish e.g. 人（ひと・じん・にん）and read kana spellings in context.
            if exact and yomi and yomi != base_reading:
                continue
            if len(head_tokens) == 1 and i != j and KANA.fullmatch(hira(prefix + last.text)):
                continue
            if (last.pos in {"助詞","助動詞"} and i == j and last.pos != head_tokens[-1].pos
                    and hira(title) != hira(last.text)):
                continue
            if i == j and hira(title) != hira(last.base) and last.pos == "動詞" and head_tokens[-1].pos not in {"動詞","形容詞"}:
                continue
            if title == "人" and (yomi or last.reading) != base_reading:
                continue
            end = j + 1
            if last.pos in {"動詞", "形容詞", "形状詞", "助動詞"} or last.subtype == "動詞的":
                end = inflection_end(tokens, j)
            right = tokens[end-1].end
            reading = source_reading(sentence, first.start, right, rubies)
            if not reading:
                reading = "".join(t.reading for t in tokens[i:end])
            if KANA.fullmatch(reading):
                candidates[first.start] = max(candidates.get(first.start, (0, "")), (right, reading))
    # A marked part of a compound can be a legitimate counter, direction or suffix.
    # Only use a substring when the source explicitly marks that exact surface.
    for left,right in emphasized:
        surface = sentence[left:right]
        reading = source_reading(sentence,left,right,rubies)
        if hira(surface) in forms and reading and (reading == base_reading or hira(surface) == hira(title)):
            candidates[left] = max(candidates.get(left,(0,"")), (right,reading))
    selected = []
    for start, (end, reading) in sorted(candidates.items()):
        if not selected or start >= selected[-1][1]:
            selected.append((start, end, reading))
    return selected, emphasized


def utf16(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def build(output: Path, diagnostics: Path) -> None:
    engine = dictionary.Dictionary(dict="core").create()
    overrides: dict[str, Override] = json.loads(Path(__file__).with_name("reviewed.json").read_text("utf-8"))
    used = set()
    records, issues, counts = {}, [], Counter()
    for level in ("n5", "n4"):
        capture = json.loads((DATA / (level + "-vocab-capture.json")).read_text("utf-8"))
        snapshot = json.loads((DATA / (level + ".json")).read_text("utf-8"))
        cards = {unquote(e["sourceUrl"]): e for e in snapshot["entries"] if e["kind"] == "VOCAB"}
        for entry in capture["entries"]:
            card = cards[unquote(entry["sourceUrl"].split("?")[0])]
            content, source = card["content"], entry["result"]
            markup = SourceMarkup(next(s["html"] for s in source["sections"] if s["name"] == "examples"))
            head = headword(engine, content, source.get("dictionaryDefinition") or "")
            for ex in source["examples"]:
                eid = ex["sourceId"]
                key = card["id"] + "/" + eid
                original = ex["sentence"]
                sentence, en = original, ex["translation"]
                digest = fingerprint(original + "\n" + en)
                masks, marked = find_masks(engine, head, ex, markup)
                automatic_masks = masks
                issue = ""
                if not masks:
                    issue = "missing"
                elif any(not any(a <= left and right <= b for a,b,_ in masks) for left,right in marked):
                    issue = "emphasis"
                elif len(masks) > 1 and not (marked and all(any(a <= l < b for l,r in marked) for a,b,y in masks)):
                    issue = "repeated"
                replacement = None
                if eid in overrides:
                    override = overrides[eid]
                    if override["hash"] != digest:
                        raise ValueError(f"Stale correction for {eid}")
                    used.add(eid)
                    if "sentence" in override:
                        sentence, en = override["sentence"], override["translationEn"]
                        replacement = {"sentence":sentence, "translationEn":en,
                                       "tokens":[{"text":p.text, "reading":p.reading if re.search(r"[一-龯々]",p.text) else ""}
                                                 for p in pieces(engine,sentence)]}
                    masks = [tuple(span) for span in override["spans"]]
                    issue = ""
                if issue:
                    issues.append([eid,content["title"],content["reading"],sentence,en,issue,
                                   [[a,b,sentence[a:b],r] for a,b,r in masks],
                                   [[l,h,sentence[l:h]] for l,h in marked],digest])
                if not masks:
                    continue
                spans = []
                prev = 0
                for start,end,reading in masks:
                    if not (prev <= start < end <= len(sentence) and KANA.fullmatch(reading)):
                        raise ValueError(f"Invalid span {eid} {masks}")
                    spans.append({"start":utf16(sentence[:start]),"end":utf16(sentence[:end]),
                                  "text":sentence[start:end],"reading":reading})
                    prev = end
                if key in records:
                    raise ValueError(f"Duplicate {key}")
                record = {"hash":fingerprint(original+"\n"+ex["translation"]+"\n"+(ex.get("reading") or "")),
                          "title":head.title,"reading":head.reading,"spans":spans}
                if hira(content["reading"] or "") != head.reading:
                    record["importedReading"] = content["reading"]
                if replacement:
                    record["replacement"] = replacement
                if eid in overrides and overrides[eid].get("join"):
                    record["join"] = True
                records[key] = record
                counts["replacement" if replacement else "corrected" if masks != automatic_masks else "original"] += 1
    diagnostics.parent.mkdir(parents=True, exist_ok=True)
    diagnostics.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in issues), encoding="utf-8")
    if set(overrides) != used:
        raise ValueError(f"Unknown overrides: {set(overrides) - used}")
    print(len(records), dict(counts), "reviewed:",len(used), "unresolved:",dict(Counter(x[5] for x in issues)), flush=True)
    if len(records) != 20005 or issues:
        raise SystemExit("Review the listed source examples before publishing.")
    output.write_text("{\n"+",\n".join(json.dumps(k)+":"+json.dumps(v,ensure_ascii=False,separators=(",",":"))
                         for k,v in records.items())+"\n}\n",encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DATA / "vocab-cloze.json")
    parser.add_argument("--diagnostics", type=Path, default=ROOT / "tmp/cloze-review.jsonl")
    options = parser.parse_args()
    build(options.output, options.diagnostics)
