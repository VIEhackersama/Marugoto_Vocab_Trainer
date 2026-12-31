package vn.marugoto.trainer;

import org.jsoup.Jsoup;
import org.jsoup.nodes.CDataNode;
import org.jsoup.nodes.Comment;
import org.jsoup.nodes.DocumentType;
import org.jsoup.nodes.Element;
import org.jsoup.nodes.Node;
import org.jsoup.nodes.TextNode;
import org.jsoup.nodes.XmlDeclaration;
import org.jsoup.parser.Parser;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

/** The import contract and grader for Exam JSON v1/v2. No vocabulary/SRS normalization is used here. */
@Component
class ExamDocument {
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}");
    private static final Pattern BLANK = Pattern.compile("\\{\\{([A-Za-z0-9][A-Za-z0-9_.:-]{0,119})}}");
    private static final Pattern ASSET_IMAGE = Pattern.compile("^/exams/assets/[A-Za-z0-9][A-Za-z0-9_.-]*(?:/[A-Za-z0-9][A-Za-z0-9_.-]*)*\\.(?:png|jpg|jpeg|webp|svg)$");
    private static final Pattern DATA_IMAGE = Pattern.compile("^data:image/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$");
    private static final Pattern SAFE_LOCAL_URL_FUNC = Pattern.compile("^url\\(#[A-Za-z0-9_.:-]+\\)$");
    private static final Pattern URL_CALL = Pattern.compile("url\\s*\\(", Pattern.CASE_INSENSITIVE);

    private static final Set<String> LEVELS = Set.of("N5", "N4", "MIXED");
    private static final Set<String> EXAM_KINDS = Set.of("jlpt_mock", "vocab", "grammar", "reading", "custom");
    private static final Set<String> SCOPE_MODES = Set.of("learned", "lessons", "full");
    private static final Set<String> CATEGORIES = Set.of("moji_goi", "bunpo_dokkai", "writing");
    private static final Set<String> MONDAI = Set.of(
            "kanji_reading", "orthography", "context_vocab", "paraphrase",
            "grammar_choice", "star_order", "text_grammar",
            "reading_short", "reading_medium", "info_retrieval",
            "vocab_recall", "conjugation", "writing"
    );
    private static final Set<String> DIFFICULTIES = Set.of("basic", "contextual", "trap");
    private static final Set<String> TARGET_KINDS = Set.of("VOCAB", "GRAMMAR");
    private static final Set<String> ALLOWED_SVG_TAGS = Set.of(
            "svg", "g", "defs", "lineargradient", "radialgradient", "stop",
            "clippath", "marker", "path", "rect", "circle", "ellipse",
            "line", "polyline", "polygon", "text", "tspan", "title", "desc"
    );
    private static final Set<String> ALLOWED_SVG_ATTRS = Set.of(
            "xmlns", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2",
            "cx", "cy", "r", "rx", "ry", "d", "points", "transform",
            "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width",
            "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
            "stroke-opacity", "opacity", "font-family", "font-size", "font-weight",
            "font-style", "letter-spacing", "text-anchor", "dominant-baseline",
            "dx", "dy", "id", "offset", "stop-color", "stop-opacity",
            "gradientunits", "gradienttransform", "clippathunits", "clip-path",
            "markerwidth", "markerheight", "refx", "refy", "orient", "markerunits",
            "marker-start", "marker-mid", "marker-end", "preserveaspectratio",
            "role", "aria-label", "aria-hidden", "lang", "style"
    );

    private final ObjectMapper json;

    ExamDocument(ObjectMapper json) { this.json = json; }

    static void require(boolean valid, String path, String message) {
        if (!valid) throw new IllegalArgumentException(path + ": " + message);
    }

    private void fields(JsonNode node, String path, String... allowed) {
        require(node != null && node.isObject(), path, "Cần một object.");
        var names = Set.of(allowed);
        node.properties().forEach(entry -> require(names.contains(entry.getKey()), path + "." + entry.getKey(), "Trường không được hỗ trợ."));
    }

    private void id(JsonNode node, String path) {
        require(node != null && node.isString() && ID.matcher(node.asText()).matches()
                && !Set.of("constructor", "prototype").contains(node.asText()), path,
                "ID dài 1–120 ký tự, bắt đầu bằng chữ/số, chỉ dùng chữ, số, _, ., :, -.");
    }

    private void array(JsonNode node, String path, int min, int max) {
        require(node != null && node.isArray() && node.size() >= min && node.size() <= max, path,
                "Cần mảng có " + min + "–" + max + " phần tử.");
    }

    private void text(JsonNode node, String path) {
        text(node, path, 200000);
    }

    private void text(JsonNode node, String path, int maxLength) {
        require(node != null && node.isString() && !node.asText().isBlank() && node.asText().length() <= maxLength,
                path, "Cần chuỗi không trống, tối đa " + maxLength + " ký tự.");
    }

    private void enumValue(JsonNode node, String path, Set<String> allowed) {
        require(node != null && node.isString() && allowed.contains(node.asText()),
                path, "Giá trị không hợp lệ. Chỉ nhận: " + String.join(", ", allowed) + ".");
    }

    private void content(JsonNode node, String path, boolean v2) {
        if (node != null && node.isString()) { text(node, path); return; }
        array(node, path, 1, 10000);
        for (int i = 0; i < node.size(); i++) {
            var token = node.get(i); var p = path + "[" + i + "]";
            if (v2) fields(token, p, "text", "reading", "underline", "bold", "star");
            else fields(token, p, "text", "reading");
            text(token.get("text"), p + ".text");
            if (token.has("reading")) text(token.get("reading"), p + ".reading");
            if (v2) {
                for (var flag : List.of("underline", "bold", "star")) {
                    if (token.has(flag)) require(token.get(flag).isBoolean(), p + "." + flag, "Cần giá trị true/false.");
                }
            }
        }
    }

    private void integer(JsonNode node, String path, int min, int max) {
        require(node != null && node.isIntegralNumber() && node.canConvertToInt()
                && node.asInt() >= min && node.asInt() <= max, path, "Cần số nguyên " + min + "–" + max + ".");
    }

    private void validateScope(JsonNode scope, String path) {
        fields(scope, path, "mode", "level", "lessons", "note");
        enumValue(scope.get("mode"), path + ".mode", SCOPE_MODES);
        enumValue(scope.get("level"), path + ".level", LEVELS);
        if (scope.has("lessons")) {
            array(scope.get("lessons"), path + ".lessons", 1, 200);
            for (int i = 0; i < scope.get("lessons").size(); i++) {
                integer(scope.get("lessons").get(i), path + ".lessons[" + i + "]", 1, 200);
            }
        }
        if (scope.has("note")) text(scope.get("note"), path + ".note");
    }

    private void validateTargets(JsonNode targets, String path) {
        array(targets, path, 1, 5);
        for (int i = 0; i < targets.size(); i++) {
            var t = targets.get(i);
            var tp = path + "[" + i + "]";
            fields(t, tp, "entryId", "kind", "surface", "reading", "lesson");
            text(t.get("surface"), tp + ".surface");
            if (t.has("entryId")) id(t.get("entryId"), tp + ".entryId");
            if (t.has("kind")) enumValue(t.get("kind"), tp + ".kind", TARGET_KINDS);
            if (t.has("reading")) text(t.get("reading"), tp + ".reading");
            if (t.has("lesson")) integer(t.get("lesson"), tp + ".lesson", 1, 200);
        }
    }

    private void validateMedia(JsonNode node, String path, boolean allowArray) {
        if (allowArray && node != null && node.isArray()) {
            array(node, path, 1, 4);
            for (int i = 0; i < node.size(); i++) validateMediaBlock(node.get(i), path + "[" + i + "]");
            return;
        }
        validateMediaBlock(node, path);
    }

    private void validateMediaBlock(JsonNode m, String path) {
        require(m != null && m.isObject(), path, "Media cần một object.");
        var kind = m.path("kind").isString() ? m.path("kind").asText() : "";
        switch (kind) {
            case "notice" -> {
                fields(m, path, "kind", "title", "subtitle", "body", "fields", "footer");
                require(m.has("title") || m.has("body") || m.has("fields"), path, "Thông báo cần ít nhất title, body hoặc fields.");
                for (var key : List.of("title", "subtitle", "body", "footer")) {
                    if (m.has(key)) content(m.get(key), path + "." + key, true);
                }
                if (m.has("fields")) {
                    array(m.get("fields"), path + ".fields", 1, 20);
                    for (int i = 0; i < m.get("fields").size(); i++) {
                        var f = m.get("fields").get(i);
                        var fp = path + ".fields[" + i + "]";
                        fields(f, fp, "label", "value");
                        content(f.get("label"), fp + ".label", true);
                        content(f.get("value"), fp + ".value", true);
                    }
                }
            }
            case "table" -> {
                fields(m, path, "kind", "caption", "headers", "rows", "note");
                if (m.has("caption")) content(m.get("caption"), path + ".caption", true);
                if (m.has("note")) content(m.get("note"), path + ".note", true);
                array(m.get("rows"), path + ".rows", 1, 30);
                int cols = -1;
                for (int ri = 0; ri < m.get("rows").size(); ri++) {
                    var row = m.get("rows").get(ri);
                    var rp = path + ".rows[" + ri + "]";
                    array(row, rp, 1, 8);
                    if (cols == -1) cols = row.size();
                    require(row.size() == cols, rp, "Mọi hàng trong bảng phải có cùng số cột (" + cols + ").");
                    for (int ci = 0; ci < row.size(); ci++) {
                        content(row.get(ci), rp + "[" + ci + "]", true);
                    }
                }
                if (m.has("headers")) {
                    array(m.get("headers"), path + ".headers", cols, cols);
                    for (int hi = 0; hi < m.get("headers").size(); hi++) {
                        content(m.get("headers").get(hi), path + ".headers[" + hi + "]", true);
                    }
                }
            }
            case "svg" -> {
                fields(m, path, "kind", "svg", "alt", "caption", "maxWidth");
                text(m.get("svg"), path + ".svg", 64000);
                text(m.get("alt"), path + ".alt", 1000);
                if (m.has("caption")) content(m.get("caption"), path + ".caption", true);
                if (m.has("maxWidth")) integer(m.get("maxWidth"), path + ".maxWidth", 120, 900);
                validateSvg(m.get("svg").asText(), path + ".svg");
            }
            case "image" -> {
                fields(m, path, "kind", "src", "alt", "caption", "maxWidth");
                text(m.get("src"), path + ".src", 500000);
                text(m.get("alt"), path + ".alt", 1000);
                if (m.has("caption")) content(m.get("caption"), path + ".caption", true);
                if (m.has("maxWidth")) integer(m.get("maxWidth"), path + ".maxWidth", 120, 900);
                var src = m.get("src").asText();
                require(ASSET_IMAGE.matcher(src).matches() || DATA_IMAGE.matcher(src).matches(),
                        path + ".src", "Ảnh chỉ nhận đường dẫn /exams/assets/... hoặc data:image/(png|jpeg|webp);base64,...");
            }
            default -> throw new IllegalArgumentException(path + ".kind: Chỉ nhận notice, table, svg, image.");
        }
    }

    private void validateSvg(String raw, String path) {
        var doc = Jsoup.parse(raw, "", Parser.xmlParser());
        Element svgRoot = null;
        for (Node child : doc.childNodes()) {
            if (child instanceof DocumentType || child instanceof XmlDeclaration || child instanceof Comment || child instanceof CDataNode) {
                throw new IllegalArgumentException(path + ": Không hỗ trợ khai báo XML, DOCTYPE, comment hoặc CDATA trong SVG.");
            }
            if (child instanceof TextNode tn) {
                require(tn.isBlank(), path, "Không được có văn bản ngoài thẻ <svg>.");
                continue;
            }
            if (child instanceof Element el) {
                require(svgRoot == null, path, "SVG chỉ được có duy nhất một thẻ gốc <svg>.");
                svgRoot = el;
            } else {
                throw new IllegalArgumentException(path + ": Node XML không được phép trong SVG.");
            }
        }
        require(svgRoot != null && svgRoot.tagName().equalsIgnoreCase("svg"), path, "Nội dung SVG phải bắt đầu bằng thẻ <svg>.");
        var viewBox = svgRoot.attr("viewBox");
        require(viewBox != null && !viewBox.isBlank(), path, "Thẻ <svg> bắt buộc có thuộc tính viewBox.");
        validateSvgNode(svgRoot, path);
    }

    private void validateSvgNode(Node node, String path) {
        if (node instanceof TextNode) return;
        if (!(node instanceof Element el)) {
            throw new IllegalArgumentException(path + ": Không cho phép comment, CDATA hoặc node đặc biệt trong SVG.");
        }
        var tag = el.tagName().toLowerCase(Locale.ROOT);
        require(ALLOWED_SVG_TAGS.contains(tag), path, "Thẻ SVG không được phép: <" + el.tagName() + ">.");
        for (var attr : el.attributes()) {
            var key = attr.getKey().toLowerCase(Locale.ROOT);
            var val = attr.getValue() == null ? "" : attr.getValue().strip();
            var lower = val.toLowerCase(Locale.ROOT);
            require(!key.startsWith("on"), path, "Không cho phép thuộc tính sự kiện trong SVG: " + attr.getKey() + ".");
            require(ALLOWED_SVG_ATTRS.contains(key), path, "Thuộc tính SVG không được phép: " + attr.getKey() + ".");
            if (key.equals("xmlns")) {
                require(tag.equals("svg") && val.equals("http://www.w3.org/2000/svg"),
                        path, "Thuộc tính xmlns trên SVG chỉ nhận http://www.w3.org/2000/svg.");
                continue;
            }
            require(!lower.contains("javascript:") && !lower.contains("vbscript:") && !lower.contains("data:")
                    && !lower.contains("http://") && !lower.contains("https://") && !lower.contains("//")
                    && !lower.contains("<script") && !lower.contains("@import") && !lower.contains("expression("),
                    path, "Giá trị thuộc tính SVG không an toàn (" + attr.getKey() + ").");
            if (URL_CALL.matcher(val).find()) {
                require(!key.equals("style") && SAFE_LOCAL_URL_FUNC.matcher(val).matches(),
                        path, "SVG chỉ cho phép url(#id) nội bộ cho thuộc tính tham chiếu.");
            }
        }
        for (var child : el.childNodes()) {
            validateSvgNode(child, path);
        }
    }

    ObjectNode validate(JsonNode input) {
        require(input != null && input.isObject(), "$", "Cần một object.");
        integer(input.get("schemaVersion"), "$.schemaVersion", 1, 2);
        boolean v2 = input.get("schemaVersion").asInt() == 2;
        if (v2) fields(input, "$", "schemaVersion", "id", "title", "description", "instructions", "timeLimitMinutes", "level", "examKind", "scope", "sections");
        else fields(input, "$", "schemaVersion", "id", "title", "description", "instructions", "timeLimitMinutes", "sections");

        id(input.get("id"), "$.id"); text(input.get("title"), "$.title");
        for (var key : List.of("description", "instructions")) if (input.has(key)) content(input.get(key), "$." + key, v2);
        if (input.has("timeLimitMinutes")) integer(input.get("timeLimitMinutes"), "$.timeLimitMinutes", 1, 1440);
        if (v2) {
            if (input.has("level")) enumValue(input.get("level"), "$.level", LEVELS);
            if (input.has("examKind")) enumValue(input.get("examKind"), "$.examKind", EXAM_KINDS);
            if (input.has("scope")) validateScope(input.get("scope"), "$.scope");
        }
        array(input.get("sections"), "$.sections", 1, 100);
        var sectionIds = new HashSet<String>(); var questionIds = new HashSet<String>();
        for (int si = 0; si < input.path("sections").size(); si++) {
            var s = input.path("sections").get(si); var sp = "$.sections[" + si + "]";
            if (v2) fields(s, sp, "id", "title", "instructions", "category", "passage", "media", "questions");
            else fields(s, sp, "id", "title", "instructions", "passage", "questions");
            id(s.get("id"), sp + ".id"); text(s.get("title"), sp + ".title");
            require(sectionIds.add(s.path("id").asText()), sp + ".id", "ID phần thi bị trùng.");
            for (var key : List.of("instructions", "passage")) if (s.has(key)) content(s.get(key), sp + "." + key, v2);
            if (v2) {
                if (s.has("category")) enumValue(s.get("category"), sp + ".category", CATEGORIES);
                if (s.has("media")) validateMedia(s.get("media"), sp + ".media", true);
            }
            array(s.get("questions"), sp + ".questions", 1, 1000);
            for (int qi = 0; qi < s.path("questions").size(); qi++) {
                var q = s.path("questions").get(qi); var p = sp + ".questions[" + qi + "]";
                require(q.isObject(), p, "Cần một object.");
                var type = q.path("type").asText();
                switch (type) {
                    case "single_choice" -> {
                        if (v2) fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "options", "correctOptionId", "points", "media", "mondai", "difficulty", "targets");
                        else fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "options", "correctOptionId", "points");
                    }
                    case "fill_blank" -> {
                        if (v2) fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "blanks", "media", "mondai", "difficulty", "targets");
                        else fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "blanks");
                    }
                    case "essay" -> {
                        if (v2) fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "modelAnswer", "media", "mondai", "difficulty", "targets");
                        else fields(q, p, "id", "type", "prompt", "promptTranslationEn", "explanation", "modelAnswer");
                    }
                    default -> throw new IllegalArgumentException(p + ".type: Chỉ nhận single_choice, fill_blank, essay.");
                }
                id(q.get("id"), p + ".id");
                require(questionIds.add(q.path("id").asText()), p + ".id", "ID câu hỏi bị trùng trong đề.");
                require(questionIds.size() <= 1000, "$.sections", "Tối đa 1.000 câu hỏi mỗi đề.");
                content(q.get("prompt"), p + ".prompt", v2); content(q.get("explanation"), p + ".explanation", v2);
                if (q.has("promptTranslationEn")) text(q.get("promptTranslationEn"), p + ".promptTranslationEn");
                if (q.has("points")) integer(q.get("points"), p + ".points", 1, 100000);
                if (v2) {
                    if (q.has("media")) validateMedia(q.get("media"), p + ".media", true);
                    if (q.has("mondai")) enumValue(q.get("mondai"), p + ".mondai", MONDAI);
                    if (q.has("difficulty")) enumValue(q.get("difficulty"), p + ".difficulty", DIFFICULTIES);
                    if (q.has("targets")) validateTargets(q.get("targets"), p + ".targets");
                    if (Set.of("kanji_reading", "orthography").contains(q.path("mondai").asText()) && q.path("prompt").isArray()) {
                        for (var token : q.path("prompt")) {
                            require(!token.path("underline").asBoolean() || !token.has("reading"),
                                    p + ".prompt", "Không gắn reading vào từ gạch chân đang kiểm tra cách đọc/chữ viết.");
                        }
                    }
                }
                if (type.equals("single_choice")) {
                    array(q.get("options"), p + ".options", 2, 20);
                    var optionIds = new HashSet<String>();
                    for (int oi = 0; oi < q.path("options").size(); oi++) {
                        var o = q.path("options").get(oi); var op = p + ".options[" + oi + "]";
                        if (v2) fields(o, op, "id", "text", "media");
                        else fields(o, op, "id", "text");
                        id(o.get("id"), op + ".id"); content(o.get("text"), op + ".text", v2);
                        if (v2 && o.has("media")) validateMedia(o.get("media"), op + ".media", false);
                        require(optionIds.add(o.path("id").asText()), op + ".id", "ID lựa chọn bị trùng.");
                    }
                    id(q.get("correctOptionId"), p + ".correctOptionId");
                    require(optionIds.contains(q.path("correctOptionId").asText()), p + ".correctOptionId", "Không tìm thấy lựa chọn đúng.");
                } else if (type.equals("fill_blank")) {
                    array(q.get("blanks"), p + ".blanks", 1, 100);
                    var blankIds = new HashSet<String>();
                    for (int bi = 0; bi < q.path("blanks").size(); bi++) {
                        var b = q.path("blanks").get(bi); var bp = p + ".blanks[" + bi + "]";
                        fields(b, bp, "id", "acceptedAnswers", "points"); id(b.get("id"), bp + ".id");
                        require(blankIds.add(b.path("id").asText()), bp + ".id", "ID chỗ trống bị trùng.");
                        array(b.get("acceptedAnswers"), bp + ".acceptedAnswers", 1, 100);
                        for (int ai = 0; ai < b.path("acceptedAnswers").size(); ai++) text(b.path("acceptedAnswers").get(ai), bp + ".acceptedAnswers[" + ai + "]");
                        if (b.has("points")) integer(b.get("points"), bp + ".points", 1, 100000);
                    }
                    var found = new ArrayList<String>();
                    // Placeholders must be wholly inside one token; renderer never parses HTML.
                    List<String> parts = new ArrayList<>();
                    if (q.path("prompt").isString()) parts.add(q.path("prompt").asText());
                    else q.path("prompt").forEach(t -> parts.add(t.path("text").asText()));
                    for (var part : parts) {
                        var matcher = BLANK.matcher(part);
                        while (matcher.find()) found.add(matcher.group(1));
                        var rest = BLANK.matcher(part).replaceAll("");
                        require(!rest.contains("{{") && !rest.contains("}}"), p + ".prompt", "Placeholder sai hoặc bị chia giữa các token.");
                    }
                    require(found.size() == blankIds.size() && new HashSet<>(found).equals(blankIds), p + ".prompt", "Mỗi chỗ trống cần đúng một placeholder {{id}} tương ứng.");
                    if (q.path("prompt").isArray()) for (var token : q.path("prompt")) {
                        require(!token.has("reading") || !token.path("text").asText().contains("{{"), p + ".prompt", "Không gắn reading vào token chứa chỗ trống.");
                        if (v2) require(!token.path("star").asBoolean() || !token.path("text").asText().contains("{{"), p + ".prompt", "Không gắn star vào token chứa chỗ trống.");
                    }
                } else content(q.get("modelAnswer"), p + ".modelAnswer", v2);
            }
        }
        return (ObjectNode) input.deepCopy();
    }

    List<JsonNode> questions(JsonNode document) {
        var result = new ArrayList<JsonNode>();
        document.path("sections").forEach(s -> s.path("questions").forEach(result::add));
        return result;
    }

    String plain(JsonNode content) {
        if (content.isString()) return content.asText();
        var result = new StringBuilder(); content.forEach(t -> result.append(t.path("text").asText()));
        return result.toString();
    }

    private Object canonical(JsonNode node) {
        if (node.isObject()) {
            var map = new TreeMap<String, Object>(); node.properties().forEach(e -> map.put(e.getKey(), canonical(e.getValue()))); return map;
        }
        if (node.isArray()) { var list = new ArrayList<Object>(); node.forEach(n -> list.add(canonical(n))); return list; }
        if (node.isString()) return node.asText();
        if (node.isIntegralNumber()) return node.asLong();
        if (node.isBoolean()) return node.asBoolean();
        return null;
    }

    String hash(JsonNode document) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json.writeValueAsString(canonical(document)).getBytes(StandardCharsets.UTF_8))); }
        catch (Exception e) { throw new IllegalStateException("Không tính được mã đề.", e); }
    }

    static String normalized(String value) { return Normalizer.normalize(value, Normalizer.Form.NFC).strip(); }

    ObjectNode grade(JsonNode question, JsonNode answer) {
        var result = json.createObjectNode();
        var type = question.path("type").asText();
        result.set("explanation", question.path("explanation"));
        if (question.has("mondai")) result.set("mondai", question.get("mondai"));
        if (question.has("difficulty")) result.set("difficulty", question.get("difficulty"));
        if (question.has("targets")) result.set("targets", question.get("targets"));
        if (type.equals("essay")) {
            result.put("kind", "REFERENCE"); result.set("modelAnswer", question.path("modelAnswer")); return result;
        }
        long score = 0, max = 0;
        int correctUnits = 0, totalUnits = 0;
        if (type.equals("single_choice")) {
            max = question.path("points").asInt(1); totalUnits = 1;
            if (answer != null && answer.isString() && answer.asText().equals(question.path("correctOptionId").asText())) { score = max; correctUnits = 1; }
            result.set("correctOptionId", question.path("correctOptionId"));
        } else {
            var blanks = json.createObjectNode();
            for (var b : question.path("blanks")) {
                var bid = b.path("id").asText(); var given = answer == null ? "" : answer.path(bid).asText("");
                boolean correct = false;
                for (var accepted : b.path("acceptedAnswers")) if (!normalized(given).isEmpty() && normalized(given).equals(normalized(accepted.asText()))) correct = true;
                int points = b.path("points").asInt(1); max += points; totalUnits++;
                if (correct) { score += points; correctUnits++; }
                var item = json.createObjectNode(); item.put("correct", correct); item.set("acceptedAnswers", b.path("acceptedAnswers")); blanks.set(bid, item);
            }
            result.set("blanks", blanks);
        }
        result.put("kind", "SCORED"); result.put("score", score); result.put("maxScore", max);
        result.put("correct", score == max); result.put("correctUnits", correctUnits); result.put("totalUnits", totalUnits);
        return result;
    }
}
