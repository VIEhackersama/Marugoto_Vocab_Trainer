package vn.marugoto.trainer;

import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/bunpro/vocab/cloze")
class VocabClozeController {
    private final VocabClozeReview review;
    VocabClozeController(VocabClozeReview review) { this.review = review; }

    @GetMapping("/schedule")
    VocabClozeReview.Schedule schedule(@RequestParam String level) { return review.schedule(level); }

    @GetMapping("/session")
    List<VocabClozeReview.Question> session(@RequestParam String level, @RequestParam(required=false) Integer limit) {
        return review.session(level, limit == null ? VocabClozeReview.SUGGESTED_ROUND_SIZE : limit);
    }

    @GetMapping("/{id}/question")
    ResponseEntity<VocabClozeReview.Question> question(@PathVariable String id) {
        var current = review.refresh(id);
        return current == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(current);
    }

    @PostMapping("/{id}/answers")
    VocabClozeReview.Feedback answer(@PathVariable String id, @RequestBody VocabClozeReview.Answer answer) {
        return review.answer(id, answer);
    }
}
