package vn.marugoto.trainer;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:sqlite:./target/vocab-cloze-test.db",
        "app.data-dir=./target/vocab-cloze-data","app.pdf-dir=./target/vocab-cloze-pdfs"})
@Transactional
class VocabClozeIntegrationTest {
    @Autowired BunproVocabService vocab;
    @Autowired VocabClozeReview reviews;
    @Autowired VocabClozeCatalog catalog;
    @Autowired BunproProgressImportService imports;
    @Autowired JdbcTemplate jdbc;

    @Test void everySourceExampleRoundTripsWithItsOwnAnswerAndTranslation() {
        int words = 0, examples = 0;
        for (String level : List.of("N5","N4")) {
            for (var row : vocab.entries(level)) {
                var card = vocab.detail(row.id());
                Set<String> seen = new HashSet<>();
                for (int turn=0; turn<card.exampleCount(); turn++) {
                    var ex = catalog.exercise(card, turn);
                    var a = ex.annotation();
                    assertTrue(seen.add(ex.source().id()), ex.source().id());
                    assertFalse(ex.translation().isBlank());
                    assertTrue(a.reading().matches("[ぁ-ゖゝゞー]+"), card.id());
                    assertTrue(ex.accepts(a.title(), card.content()));
                    assertTrue(ex.accepts(a.reading(), card.content()));
                    if (!Boolean.TRUE.equals(a.join())) {
                        for (var span : a.spans()) {
                            assertTrue(ex.accepts(span.text(),card.content()));
                            assertTrue(ex.accepts(span.reading(),card.content()));
                        }
                    }
                    assertTrue(ex.prompt().stream().anyMatch(s -> s.target() && s.text().isEmpty() && s.reading().isEmpty()));
                    var original = a.replacement()==null ? ex.source().sentence() : a.replacement().sentence();
                    assertEquals(original, String.join("",ex.segments().stream().map(VocabClozeCatalog.Segment::text).toList()));
                    examples++;
                }
                words++;
            }
        }
        assertEquals(2195, words); assertEquals(20005, examples);
    }

    @Test void homographsKeepOtherSensesVisibleAndOldAnnotationsCannotMove() {
        var row = vocab.entries("N5").stream().filter(e -> e.content().title().equals("人")
                && e.content().reading().equals("にん")).findFirst().orElseThrow();
        var card = vocab.detail(row.id());
        var example = java.util.stream.IntStream.range(0,card.exampleCount()).mapToObj(i -> catalog.exercise(card,i))
                .filter(ex -> ex.source().id().equals("study-question-11623")).findFirst().orElseThrow();
        assertEquals("バスに三＿の人が乗っている。", String.join("",example.prompt().stream()
                .map(s -> s.target() ? "＿" : s.text()).toList()));
        assertFalse(example.accepts("ひと",card.content()));
        vocab.learn(row.id());
        var q = reviews.session("N5", 1).getFirst();
        jdbc.update("UPDATE bunpro_vocab_content SET data_json=replace(data_json,?,?) WHERE entry_id=?",
                q.translationEn(),q.translationEn()+" (edited)",row.id());
        assertThrows(ResponseStatusException.class, () -> reviews.answer(row.id(),
                new VocabClozeReview.Answer(UUID.randomUUID(),q.exampleId(),q.version(),q.revision(),"にん",false,false)));
        assertEquals(0,vocab.detail(row.id()).reviewCount());
    }

    @Test void diaryReviewsAcceptBothFormsAndReplayExactlyOnce() {
        var row = vocab.entries("N5").stream().filter(e -> e.content().title().equals("書く")).findFirst().orElseThrow();
        vocab.learn(row.id());
        var card = vocab.detail(row.id());
        var diary = catalog.exercise(card,2);
        assertEquals("私は寝る前に、毎日日記を＿。", String.join("", diary.prompt().stream()
                .map(s -> s.target() ? "＿" : s.text()).toList()));
        for (String answer : List.of("書く", "かく", "書いています", "かいています", "カイテイマス"))
            assertTrue(diary.accepts(answer, card.content()), answer);
        assertFalse(diary.accepts("書い", card.content()));
        assertFalse(diary.accepts("書いた", card.content()));
        var contract = catalog.exercise(card,3);
        assertEquals("契約書にサインを＿。", String.join("", contract.prompt().stream()
                .map(s -> s.target() ? "＿" : s.text()).toList()));

        var q = reviews.session("N5", 1).getFirst();
        for (String typo : List.of("kaku", "かき")) {
            var rejected = assertThrows(ResponseStatusException.class, () -> reviews.answer(row.id(),
                    new VocabClozeReview.Answer(UUID.randomUUID(),q.exampleId(),q.version(),q.revision(),typo,false,false)));
            assertEquals(422, rejected.getStatusCode().value());
            assertEquals(card, vocab.detail(row.id()));
            assertEquals(q, reviews.refresh(row.id()));
        }
        var attempt = new VocabClozeReview.Answer(UUID.randomUUID(),q.exampleId(),q.version(),q.revision(),"かく",false,false);
        var feedback = reviews.answer(row.id(), attempt);
        assertEquals("GOOD", feedback.rating());
        assertEquals(feedback, reviews.answer(row.id(), attempt));
        assertEquals(1,vocab.detail(row.id()).reviewCount());
        assertNull(reviews.refresh(row.id()));
        assertThrows(ResponseStatusException.class, () -> reviews.answer(row.id(),
                new VocabClozeReview.Answer(UUID.randomUUID(),q.exampleId(),q.version(),q.revision(),"かく",false,false)));
        jdbc.update("UPDATE bunpro_vocab_cards SET due_at=0 WHERE entry_id=?",row.id());
        var second = reviews.session("N5", 1).getFirst();
        assertNotEquals(q.exampleId(), second.exampleId());
        assertEquals("HARD",reviews.answer(row.id(),new VocabClozeReview.Answer(UUID.randomUUID(),second.exampleId(),
                second.version(),second.revision(),"書く",true,false)).rating());
    }

    @Test void roundsAndNextDueFollowTheImportedSrsProgress() {
        var words = vocab.entries("N5").stream().filter(e -> BunproVocabService.ready(e.content())).limit(9).toList();
        Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
        Instant future = now.plusSeconds(3600);
        List<ProgressRow> existing = new ArrayList<>();
        for (int i = 0; i < 7; i++) existing.add(progressRow(words.get(i), i == 0 ? 11 : 3, now.minusSeconds(60 - i)));
        existing.add(progressRow(words.get(7), 3, future));
        existing.add(progressRow(words.get(8), 12, null));
        var preview = imports.preview(new ProgressInput(existing));
        imports.apply(new ProgressApply(preview.previewId(), preview.rows().stream().map(ProgressPreviewRow::index).toList()));

        var schedule = reviews.schedule("N5");
        assertEquals(7, schedule.dueCount());
        assertEquals(5, schedule.roundSize());
        assertEquals(future, schedule.nextDueAt());
        assertEquals(0, reviews.schedule("N4").dueCount());
        var all = reviews.session("N5", 7);
        assertEquals(words.subList(0, 7).stream().map(VocabCatalogEntry::id).toList(),
                all.stream().map(VocabClozeReview.Question::entryId).toList());
        assertEquals(all, reviews.session("N5", 1_000));
        var invalid = assertThrows(ResponseStatusException.class, () -> reviews.session("N5", 0));
        assertEquals(400, invalid.getStatusCode().value());
        var round = reviews.session("N5", 5);
        assertEquals(words.subList(0, 5).stream().map(VocabCatalogEntry::id).toList(),
                round.stream().map(VocabClozeReview.Question::entryId).toList());
        for (int i = 0; i < round.size(); i++) {
            var q = round.get(i);
            boolean reveal = i == 1;
            var answer = new VocabClozeReview.Answer(UUID.randomUUID(), q.exampleId(), q.version(), q.revision(),
                    reveal ? "" : words.get(i).content().title(), false, reveal);
            Instant before = Instant.ofEpochMilli(System.currentTimeMillis());
            var feedback = reviews.answer(q.entryId(), answer);
            var persisted = vocab.detail(q.entryId());
            assertEquals(feedback.progress().stage(), persisted.stage());
            assertEquals(feedback.progress().dueAt(), persisted.dueAt());
            if (i == 0) {
                assertEquals(12, persisted.stage());
                assertNull(persisted.dueAt());
            } else if (reveal) {
                assertEquals(2, persisted.stage());
                assertFalse(persisted.dueAt().isBefore(before.plusSeconds(600)));
                assertFalse(persisted.dueAt().isAfter(Instant.now().plusSeconds(600)));
            }
        }
        var after = reviews.schedule("N5");
        assertEquals(2, after.dueCount());
        assertEquals(2, after.roundSize());
        assertEquals(vocab.detail(words.get(1).id()).dueAt(), after.nextDueAt());
        assertEquals(words.subList(5, 7).stream().map(VocabCatalogEntry::id).toList(),
                reviews.session("N5", 5).stream().map(VocabClozeReview.Question::entryId).toList());
    }

    private ProgressRow progressRow(VocabCatalogEntry word, int stage, Instant dueAt) {
        return new ProgressRow("VOCAB", word.id(), word.sourceUrl(), stage, dueAt, word.content().title(), word.content().reading());
    }
}
