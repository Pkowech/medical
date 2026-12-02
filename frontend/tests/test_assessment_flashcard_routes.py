from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def read_frontend(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def test_past_paper_uses_assessment_runner_and_paper_duration():
    papers = read_frontend("src/app/(app)/past-papers/page.tsx")
    assert "href={`/assessment/${encodeURIComponent(paper.quiz.id)}" in papers
    assert "paper.durationMinutes ?? paper.quiz.timeLimit" in papers
    assert "returnTo=${encodeURIComponent('/past-papers')}" in papers


def test_flashcard_decks_keep_course_unit_and_topic_scope_and_unique_identity():
    decks = read_frontend("src/app/(app)/flashcards/page.tsx")
    assert "key={`${deck.courseId}:${deck.unitId}`}" in decks
    assert "params.set('courseTitle'" in decks
    assert "params.set('unitTitle'" in decks
    assert "params.set('topicTitle'" in decks
    assert "topicId ? `&topicId=${encodeURIComponent(topicId)}`" in decks


def test_mobile_dashboard_and_assessment_actions_have_minimum_tap_targets():
    dashboard = read_frontend(
        "src/core/app/components/dashboard/medical-education-dashboard.tsx"
    )
    goals = read_frontend(
        "src/features/learning-management/components/goals/goals-progress-widget.tsx"
    )
    assessments = read_frontend(
        "src/features/assessment/components/assessment-dashboard.tsx"
    )
    assert "min-h-11 w-full items-center" in dashboard
    assert "min-h-11 px-3 py-1.5" in dashboard
    assert "min-h-11 min-w-11" in dashboard
    assert "min-h-11 shrink-0" in goals
    assert assessments.count("min-h-11 gap-2") == 3
    assert "min-h-11 text-xs sm:min-h-0 sm:h-8" in assessments


def test_clinical_case_routes_and_search_navigation_are_disabled():
    case_page = read_frontend("src/app/(app)/clinical-cases/page.tsx")
    case_detail = read_frontend("src/app/(app)/clinical-cases/[caseId]/page.tsx")
    navigation = read_frontend("src/core/app/components/layout/navigationConfig.ts")
    search = read_frontend("src/features/search/config/searchConfig.ts")
    assert "notFound()" in case_page
    assert "notFound()" in case_detail
    assert "clinical-cases" not in navigation
    assert "clinical_case" not in search
