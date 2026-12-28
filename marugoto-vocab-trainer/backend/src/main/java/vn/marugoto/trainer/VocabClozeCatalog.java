package vn.marugoto.trainer;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.CONFLICT;

@Component
final class VocabClozeCatalog {
    record Span(int start, int end, String text, String reading) {}
    record Replacement(String sentence, String translationEn, List<RubyToken> tokens) {}
    record Annotation(String hash, String title, String reading, String importedReading, List<Span> spans, Boolean join, Replacement replacement) {
        String flashcardReading(CatalogContent card) {
            String current = card.reading();
            return current != null && !current.equals(importedReading) && normalize(current).matches("[ぁ-ゖゝゞー]+")
                    ? current : reading;
        }
    }
    record Segment(String text, String reading, boolean target) {}
    record Exercise(VocabExample source, Annotation annotation, String translation, List<Segment> segments) {
        List<Segment> prompt() {
            return segments.stream().map(s -> s.target() ? new Segment("", "", true) : s).toList();
        }
        boolean accepts(String input, CatalogContent card) {
            var a = annotation;
            Set<String> answers = new HashSet<>(List.of(a.title(), a.reading(), card.title(), a.flashcardReading(card)));
            if (Boolean.TRUE.equals(a.join())) {
                answers.add(String.join("", a.spans().stream().map(Span::text).toList()));
                answers.add(String.join("", a.spans().stream().map(Span::reading).toList()));
            } else {
                for (Span span : a.spans()) {
                    answers.add(span.text());
                    answers.add(span.reading());
                }
            }
            String normalized = normalize(input);
            return answers.stream().map(VocabClozeCatalog::normalize).anyMatch(normalized::equals);
        }
    }

    private final Map<String, Annotation> annotations;

    VocabClozeCatalog(ObjectMapper json) throws IOException {
        try (var input = new ClassPathResource("bunpro/vocab-cloze.json").getInputStream()) {
            annotations = json.readValue(input, new TypeReference<Map<String, Annotation>>() {});
        }
    }

    static String fingerprint(String text) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes, 0, 12);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    static String normalize(String text) {
        String nfkc = Normalizer.normalize(text.strip(), Normalizer.Form.NFKC);
        var result = new StringBuilder();
        nfkc.codePoints().forEach(cp -> result.appendCodePoint(cp >= 'ァ' && cp <= 'ヶ' ? cp - 96 : cp));
        return result.toString();
    }

    Exercise exercise(VocabCatalogEntry card, int turn) {
        var data = card.content().vocab();
        if (data == null || data.examples().isEmpty()) throw stale(card);
        var ordered = data.examples().stream().sorted(Comparator.comparing(VocabExample::level).reversed()).toList();
        var example = ordered.get(Math.floorMod(turn, ordered.size()));
        var a = annotations.get(card.id() + "/" + example.id());
        if (a == null || !a.hash().equals(fingerprint(example.sentence() + "\n" + example.translationEn() + "\n" + Objects.toString(example.reading(),"")))
                || !card.content().title().replaceFirst("^[〜～ ]+", "").equals(a.title())) throw stale(card);
        String sentence = a.replacement() == null ? example.sentence() : a.replacement().sentence();
        String english = a.replacement() == null ? example.translationEn() : a.replacement().translationEn();
        List<RubyToken> tokens = a.replacement() == null ? example.tokens() : a.replacement().tokens();
        List<Segment> segments = new ArrayList<>();
        int at = 0;
        for (Span span : a.spans()) {
            if (span.start() < at || span.end() > sentence.length() || span.end() <= span.start()
                    || !sentence.substring(span.start(), span.end()).equals(span.text())) throw stale(card);
            addContext(segments, tokens, at, span.start());
            segments.add(new Segment(span.text(), span.reading(), true));
            at = span.end();
        }
        addContext(segments, tokens, at, sentence.length());
        if (!String.join("", segments.stream().map(Segment::text).toList()).equals(sentence)) throw stale(card);
        return new Exercise(example, a, english, List.copyOf(segments));
    }

    private static void addContext(List<Segment> out, List<RubyToken> tokens, int start, int end) {
        int at = 0;
        for (RubyToken token : tokens) {
            int next = at + token.text().length(), left = Math.max(start, at), right = Math.min(end, next);
            if (left < right) {
                String reading = left == at && right == next ? token.reading() : "";
                out.add(new Segment(token.text().substring(left-at, right-at), reading, false));
            }
            at = next;
            if (at >= end) break;
        }
    }

    private static ResponseStatusException stale(VocabCatalogEntry card) {
        return new ResponseStatusException(CONFLICT, card.content().title() + " (" + card.id()
                + "): dữ liệu câu đã thay đổi hoặc thiếu vị trí khuyết đã kiểm tra. Cần tạo lại dữ liệu bài ôn.");
    }
}
