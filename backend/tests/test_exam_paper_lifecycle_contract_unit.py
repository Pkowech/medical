from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_exam_paper_lifecycle_has_review_approval_publish_and_withdrawal():
    service = (ROOT / "backend/src/modules/education/assessment/services/exam-paper.service.ts").read_text()
    controller = (ROOT / "backend/src/modules/education/assessment/controllers/quiz.controller.ts").read_text()
    assert "submitExamPaperForReview" in service
    assert "approveExamPaper" in service
    assert "publishExamPaper" in service
    assert "withdrawExamPaper" in service
    assert ":paperId/submit-review" in controller
    assert ":paperId/approve" in controller
    assert ":paperId/publish" in controller
    assert ":paperId/withdraw" in controller


def test_published_paper_filter_and_topic_deduplication_are_preserved():
    topic_quiz = (ROOT / "backend/src/modules/education/assessment/services/topic-quiz.service.ts").read_text()
    quiz = (ROOT / "backend/src/modules/education/assessment/services/quiz.service.ts").read_text()
    assert "{ examPaper: null }" in quiz
    assert "{ examPaper: { is: { status: 'published' } } }" in quiz
    assert "questionById.set(question.id, {" in topic_quiz
    assert "text: questionVersion.text" in topic_quiz
    paper_service = (
        ROOT / "backend/src/modules/education/assessment/services/exam-paper.service.ts"
    ).read_text()
    assert "timeLimit: paper.durationMinutes ?? paper.quiz.timeLimit" in paper_service


def test_published_papers_cannot_be_edited_and_withdrawal_is_state_guarded():
    service = (ROOT / "backend/src/modules/education/assessment/services/exam-paper.service.ts").read_text()
    assert "Published or withdrawn examination papers cannot be edited" in service
    assert "Only published or approved examination papers can be withdrawn" in service


def test_exam_paper_creation_and_mutation_guards_are_preserved():
    service = (ROOT / "backend/src/modules/education/assessment/services/exam-paper.service.ts").read_text()
    dto = (ROOT / "backend/src/common/dto/question-bank.dto.ts").read_text()
    assert "['draft', 'imported', 'structured', 'topic_mapped']" in service
    assert "examPaper.updateMany" in service
    assert "validateRelations" in service
    assert "The blueprint does not belong to the selected examination" in service
    update_section = dto.split("export class UpdateExamPaperDto", 1)[1].split(
        "export class UpdateQuestionBankDto", 1
    )[0]
    assert "status?: ExamPaperStatus" not in update_section


def test_examination_mutations_require_management_roles():
    controller = (
        ROOT
        / "backend/src/modules/education/assessment/controllers/examination.controller.ts"
    ).read_text()
    assert "@Roles(Role.instructor, Role.admin)" in controller
    assert "activeOnly: activeOnly === 'true'" in controller
