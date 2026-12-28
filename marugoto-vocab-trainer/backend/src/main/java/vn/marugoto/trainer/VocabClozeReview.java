package vn.marugoto.trainer;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.*;

@Service
class VocabClozeReview {
    static final int SUGGESTED_ROUND_SIZE = 5;

    record Schedule(int dueCount, int roundSize, Instant nextDueAt, Instant serverNow) {}
    record Question(String entryId, String exampleId, String version, long revision, String translationEn,
                    String hint, boolean adapted, List<VocabClozeCatalog.Segment> segments) {}
    record Answer(UUID requestId, String exampleId, String version, Long revision, String answer, Boolean hinted, Boolean reveal) {}
    record Feedback(boolean correct, String rating, String title, String reading, String meaning,
                    List<VocabClozeCatalog.Segment> segments, VocabReviewResult progress) {}
    record Receipt(String entryId, Answer answer, Feedback feedback) {}

    private final BunproVocabService vocab;
    private final VocabClozeCatalog catalog;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    VocabClozeReview(BunproVocabService vocab, VocabClozeCatalog catalog, JdbcTemplate jdbc, ObjectMapper json) {
        this.vocab=vocab; this.catalog=catalog; this.jdbc=jdbc; this.json=json;
    }

    @Transactional(readOnly=true)
    public List<Question> session(String level, int limit) {
        if (limit < 1) throw new ResponseStatusException(BAD_REQUEST, "Số từ cần ôn phải là số nguyên dương.");
        return dueWords(scheduledWords(level), Instant.now()).stream().limit(limit)
                .map(BunproVocabService.ScheduledWord::id).map(vocab::detail).map(this::question).toList();
    }

    Schedule schedule(String level) {
        var words = scheduledWords(level);
        Instant now = Instant.now();
        int dueCount = dueWords(words, now).size();
        Instant nextDueAt = dueCount < words.size() ? words.get(dueCount).dueAt() : null;
        return new Schedule(dueCount, Math.min(dueCount, SUGGESTED_ROUND_SIZE), nextDueAt, now);
    }

    private List<BunproVocabService.ScheduledWord> scheduledWords(String level) {
        if (!List.of("N5", "N4").contains(level)) throw new ResponseStatusException(BAD_REQUEST, "Chọn cấp độ N5 hoặc N4.");
        return vocab.scheduledWords(level);
    }

    private List<BunproVocabService.ScheduledWord> dueWords(List<BunproVocabService.ScheduledWord> words, Instant now) {
        return words.stream().takeWhile(word -> !word.dueAt().isAfter(now)).toList();
    }

    @Transactional(readOnly=true)
    public Question refresh(String id) {
        var card = vocab.detail(id);
        return "DUE".equals(card.learningStatus()) && BunproVocabService.ready(card.content()) ? question(card) : null;
    }

    private VocabClozeCatalog.Exercise exercise(VocabCatalogEntry card) {
        int turns = jdbc.queryForObject("SELECT COUNT(*) FROM bunpro_vocab_review_logs WHERE entry_id=? AND cloze_receipt IS NOT NULL",
                Integer.class, card.id());
        return catalog.exercise(card, turns);
    }

    private String version(VocabClozeCatalog.Exercise ex, CatalogContent c) {
        return VocabClozeCatalog.fingerprint(json.writeValueAsString(ex.annotation()) + "\n" + c.title() + "\n" + c.reading() + "\n" + c.meaningVi());
    }

    private Question question(VocabCatalogEntry card) {
        var ex = exercise(card);
        return new Question(card.id(), ex.source().id(), version(ex, card.content()), card.revision(), ex.translation(),
                card.content().meaningVi(), ex.annotation().replacement() != null, ex.prompt());
    }

    @Transactional
    public Feedback answer(String id, Answer input) {
        if (input == null || input.requestId() == null || input.revision() == null || input.exampleId() == null
                || input.version() == null || input.hinted() == null || input.reveal() == null || input.answer() == null
                || input.answer().length() > 250 || input.answer().isBlank() != input.reveal())
            throw new ResponseStatusException(BAD_REQUEST, "Cần mã lượt, mã ví dụ, phiên bản và câu trả lời hoặc chọn Chưa nhớ.");
        String key = input.requestId().toString();
        // Acquire SQLite's writer reservation before reading a receipt or a card revision.
        jdbc.update("UPDATE bunpro_vocab_review_logs SET id=id WHERE id=?", key);
        var previous = jdbc.queryForList("SELECT cloze_receipt FROM bunpro_vocab_review_logs WHERE id=?", String.class, key);
        if (!previous.isEmpty()) {
            String stored = previous.getFirst();
            if (stored != null) {
                var receipt = json.readValue(stored, Receipt.class);
                if (receipt.entryId().equals(id) && receipt.answer().equals(input)) return receipt.feedback();
            }
            throw new ResponseStatusException(CONFLICT, "Mã lượt ôn đã được dùng cho câu trả lời khác.");
        }
        var card = vocab.detail(id);
        if (card.revision() != input.revision() || !"DUE".equals(card.learningStatus()) || !BunproVocabService.ready(card.content()))
            throw new ResponseStatusException(CONFLICT, "Thẻ đã đổi tiến độ hoặc chưa sẵn sàng ôn. Đồng bộ lại thẻ này.");
        var ex = exercise(card);
        if (!ex.source().id().equals(input.exampleId())
                || !version(ex, card.content()).equals(input.version()))
            throw new ResponseStatusException(CONFLICT, "Thẻ hoặc câu ví dụ đã thay đổi. Đồng bộ lại thẻ này.");
        if (!input.reveal() && !ex.accepts(input.answer(), card.content())) {
            boolean latin = input.answer().codePoints().anyMatch(cp -> Character.UnicodeScript.of(cp) == Character.UnicodeScript.LATIN);
            throw new ResponseStatusException(UNPROCESSABLE_CONTENT, latin
                    ? "Hãy kiểm tra bộ gõ tiếng Nhật và thử lại bằng kana hoặc kanji."
                    : "Câu trả lời chưa khớp. Bạn có thể sửa và thử lại.");
        }
        boolean correct = !input.reveal();
        String rating = !correct ? "AGAIN" : input.hinted() ? "HARD" : "GOOD";
        var progress = vocab.review(id, new VocabReviewRequest(key, rating, "VI_TO_JP", input.revision()));
        var feedback = new Feedback(correct, rating, card.content().title(), ex.annotation().flashcardReading(card.content()), card.content().meaningVi(), ex.segments(), progress);
        jdbc.update("UPDATE bunpro_vocab_review_logs SET cloze_receipt=? WHERE id=?", json.writeValueAsString(new Receipt(id,input,feedback)), key);
        return feedback;
    }
}
