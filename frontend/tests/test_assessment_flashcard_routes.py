from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def read_frontend(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def test_past_paper_uses_assessment_runner_and_paper_duration():
    papers = read_frontend("src/app/(app)/past-papers/page.tsx")
    assert "href={`/assessment/${encodeURIComponent(paper.quiz.id)}" in papers
    assert "paper.durationMinutes ?? paper.quiz.timeLimit" in papers
    assert "returnTo=${encodeURIComponent('/past-papers')}" in papers


def test_assessment_history_keeps_topic_and_path_context_for_returns_and_retakes():
    dashboard = read_frontend("src/features/assessment/components/assessment-dashboard.tsx")
    backend = (
        ROOT.parent
        / "backend/src/modules/ai-analytics/services/assessment-analytics.service.ts"
    ).read_text(encoding="utf-8")
    rust_history = (
        ROOT.parent
        / "rust_analytics/src/modules/analytics/engagement/quiz_history.rs"
    ).read_text(encoding="utf-8")
    assert "Topic practice · ${item.topicTitle || item.topicId}" in dashboard
    assert "topics/${encodeURIComponent(item.topicId)}?panel=quiz" in dashboard
    assert "Learning path assessment · ${item.learningPathTitle}" in dashboard
    assert "returnTo=${encodeURIComponent('/assessment?tab=history')}" in dashboard
    assert "topicTitle: attempt.topicTitle" in backend
    assert "COALESCE(q.topic_practice_for_id, q.topic_id, '') AS topic_id" in rust_history
    assert "paperTitle: attempt.paperTitle" in backend


def test_flashcard_decks_keep_course_unit_and_topic_scope_and_unique_identity():
    decks = read_frontend("src/app/(app)/flashcards/page.tsx")
    assert "key={`${deck.courseId}:${deck.unitId}`}" in decks
    assert "flashcardApi.getDeckStats(" in decks
    assert "offset < enrolledDecks.length; offset += 100" in decks
    assert ".slice(offset, offset + 100)" in decks
    assert "params.set('courseTitle'" in decks
    assert "params.set('unitTitle'" in decks
    assert "params.set('topicTitle'" in decks
    assert "topicId ? `&topicId=${encodeURIComponent(topicId)}`" in decks
    assert "void signIn(undefined" in decks
    assert "sessionStatus === 'loading' || isLoading" in decks
    assert "Average time between reviews" in decks


def test_flashcard_deck_stats_do_not_start_review_sessions():
    decks = read_frontend("src/app/(app)/flashcards/page.tsx")
    hook = read_frontend("src/features/assessment/hooks/useSpacedRepetition.ts")
    review = read_frontend(
        "src/features/learning-management/study/components/SpacedRepetitionReview.tsx"
    )
    assert "startSessionOnLoad: false" in decks
    assert "if (startSessionOnLoad) await ensureReviewSession();" in hook
    assert "startSessionOnLoad: true" in review


def test_flashcards_launch_from_unit_and_topic_contexts():
    decks = read_frontend("src/app/(app)/flashcards/page.tsx")
    unit = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    topic = read_frontend("src/features/courses/components/TopicViewer.tsx")
    assessment_dashboard = read_frontend(
        "src/features/assessment/components/assessment-dashboard.tsx"
    )
    assert "Unit flashcards" in unit
    assert "unitId: String(unitData.id)" in unit
    assert "new URLSearchParams({ courseId, unitId, topicId })" in topic
    assert "router.push(`/flashcards?${params.toString()}`)" in topic
    assert "selectedTopic?.title || topicTitle" in decks
    assert "Browse assessments" in assessment_dashboard
    assert "Revise with flashcards" not in assessment_dashboard
    assert "Unit and topic quizzes are available in their learning content." in assessment_dashboard


def test_flashcard_shortcuts_ignore_controls_and_settings_are_collapsible():
    review = read_frontend(
        "src/features/learning-management/study/components/SpacedRepetitionReview.tsx"
    )
    api = read_frontend("src/features/assessment/services/flashcardApi.ts")
    assert "target?.closest(" in review
    assert "input, textarea, select, summary, a" in review
    assert "target?.closest('button') && !isRevealButton" in review
    assert "data-flashcard-reveal" in review
    assert 'aria-controls="flashcard-answer"' in review
    assert "settingsLoaded" in review
    assert "Retry loading settings" in review
    assert "event.defaultPrevented" in review
    assert "<details>" in review
    assert "Again · 1" in review
    assert "Hard · 2" in review
    assert "Good · 3" in review
    assert "Easy · 4" in review
    assert "Due now" in review
    assert "Next review · {schedulingSettings.timeZone}" in review
    assert "timeZone," in review
    assert "formatReviewDate(currentCard.nextReview, schedulingSettings.timeZone)" in review
    assert "new Intl.DateTimeFormat(undefined, { timeZone })" in review
    assert "Use device time zone" in review
    assert "Enter a valid IANA time zone" in review
    assert "Saving your review…" in review
    assert 'aria-expanded={showAnswer}' in review
    assert "Promise<DueFlashcardPage>" in api
    assert "params.set('limit'" in api
    assert "useAuthStore" not in read_frontend("src/app/(app)/flashcards/page.tsx")


def test_flashcard_study_page_has_sign_in_action_and_consistent_shortcut_help():
    study = read_frontend("src/app/(app)/flashcards/[id]/page.tsx")
    assert "void signIn(undefined" in study
    assert "useSession" in study
    assert "useAuthStore" not in study
    assert "sessionStatus === 'loading'" in study
    assert "router.push(sourceReturnLink?.href ?? fallbackDeckUrl)" in study
    assert "Space or Enter to reveal; 1 Again, 2 Hard, 3 Good, 4 Easy" in study


def test_flashcard_workspace_returns_to_its_launching_page():
    navigation = read_frontend("src/features/assessment/utils/flashcard-navigation.ts")
    decks = read_frontend("src/app/(app)/flashcards/page.tsx")
    study = read_frontend("src/app/(app)/flashcards/[id]/page.tsx")
    topic = read_frontend("src/features/courses/components/TopicViewer.tsx")
    unit = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    course_units = read_frontend("src/features/courses/components/CourseUnitCards.tsx")
    dashboard = read_frontend(
        "src/core/app/components/dashboard/medical-education-dashboard.tsx"
    )
    assessment = read_frontend("src/features/assessment/components/assessment-dashboard.tsx")
    schedule = read_frontend(
        "src/features/learning-management/components/schedule/schedule-component.tsx"
    )
    progress = read_frontend(
        "src/features/learning-management/components/progress/FlashcardStatsCard.tsx"
    )
    assert "getFlashcardReturnLink(searchParams.get('returnTo'))" in decks
    assert "getFlashcardReturnLink(searchParams.get('returnTo'))" in study
    assert "encodeURIComponent(sourceReturnLink.href)" in decks
    assert "params.set('returnTo', `${window.location.pathname}${window.location.search}`)" in topic
    assert "returnTo: unitReturnTo" in unit
    assert "returnTo: `/courses/${encodeURIComponent(String(course.id))}`" in course_units
    assert "encodeURIComponent('/dashboard')" in dashboard
    assert "encodeURIComponent('/assessment')" in assessment
    assert "params.set('returnTo', '/study-planner/schedule')" in schedule
    assert "flashcardsParams.set('returnTo', '/progress')" in progress
    assert "value.startsWith('//')" in navigation
    assert "url.origin !== FLASHCARD_RETURN_ORIGIN" in navigation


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
    assert "min-h-11 w-full items-center justify-center gap-2 rounded-xl" in dashboard
    assert "px-5 py-3 text-sm font-semibold" in dashboard
    assert "min-h-11 shrink-0" in goals
    assert assessments.count("min-h-12 min-w-0 flex-col gap-1") == 2
    assert "min-h-11 text-xs sm:min-h-0 sm:h-8" in assessments
    assert "min-h-11 w-full gap-2" in assessments
    assert "size=\"sm\" className=\"min-h-11\" asChild" in assessments
    progress_cards = read_frontend(
        "src/features/learning-management/components/progress/FlashcardStatsCard.tsx"
    )
    assert "inline-flex min-h-11 items-center" in progress_cards
    paths = read_frontend(
        "src/features/learning-management/components/learning-paths/learning-path-interface.tsx"
    )
    assert "inline-flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-full" in paths
    assert "min-h-11 w-full rounded-xl" in paths
    assert "inline-flex min-h-11 items-center px-2" in paths


def test_assessment_cards_show_course_scope_without_unverified_accreditation():
    dashboard = read_frontend("src/features/assessment/components/assessment-dashboard.tsx")
    assert "<span>Accredited</span>" not in dashboard
    assert "assessment.courseTitle ||" in dashboard
    assert "assessment.isPastPaper ? 'Past paper' : 'Cross-course'" in dashboard


def test_clinical_case_routes_and_search_navigation_are_disabled():
    case_page = read_frontend("src/app/(app)/clinical-cases/page.tsx")
    case_detail = read_frontend("src/app/(app)/clinical-cases/[caseId]/page.tsx")
    navigation = read_frontend("src/core/app/components/layout/navigationConfig.ts")
    search = read_frontend("src/features/search/config/searchConfig.ts")
    assert "notFound()" in case_page
    assert "notFound()" in case_detail
    assert "clinical-cases" not in navigation
    assert "clinical_case" not in search
