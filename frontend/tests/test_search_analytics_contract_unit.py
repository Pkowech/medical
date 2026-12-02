from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def read_frontend(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def test_search_routes_carry_course_topic_and_exact_quiz_context():
    routes = read_frontend("src/features/search/utils/searchRoutes.ts")
    assert "return `/knowledge-vault/${encodeURIComponent(result.id)}`" in routes
    assert "/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(result.id)}" in routes
    assert "/topics/${encodeURIComponent(result.id)}" in routes
    assert "/assessment/${encodeURIComponent(result.id)}?returnTo=" in routes
    assert "return `/assessment/${encodeURIComponent(result.id)}`" in routes
    assert "case 'user':" not in routes


def test_search_avoids_personalized_caches_and_passes_abort_through_post():
    service = read_frontend("src/features/search/services/searchService.ts")
    hook = read_frontend("src/features/search/hooks/useSearch.ts")
    api_client = read_frontend("src/features/auth/services/apiClient.ts")
    history = read_frontend("src/features/search/services/searchHistoryService.ts")
    search_page = read_frontend("src/app/(app)/search/page.tsx")
    assert "class SearchCache" not in service
    assert "apiService.post<SearchResponse>" in service
    assert "{ signal: controller.signal }" in service
    assert "signal: options?.signal" in api_client
    assert "}, { signal: ctrl.signal });" in hook
    assert "requestId !== requestIdRef.current" in hook
    assert "storageKeyPrefix = 'medical_search_history:'" in history
    assert "getRecentSearches(userId" in history
    assert "useSearchParams" not in search_page


def test_assessment_summary_keeps_loading_error_empty_and_success_states_distinct():
    service = read_frontend("src/features/assessment/services/assessmentService.ts")
    hook = read_frontend("src/features/assessment/hooks/useAssessments.ts")
    dashboard = read_frontend("src/features/assessment/components/assessment-dashboard.tsx")
    types = read_frontend("src/shared/types/analyticsInterface.ts")
    analytics = read_frontend("src/features/assessment/components/PerformanceAnalytics.tsx")
    assert "Promise<PerformanceData>" in service
    assert "return null" not in service[service.index("fetchUserAssessmentSummary"):]
    assert "summaryError" in hook
    assert "summaryLoading" in hook
    assert "retrySummary: loadSummary" in hook
    assert "Assessment analytics unavailable" in dashboard
    assert "No assessment attempts yet" in dashboard
    assert "weakAreas?: string[]" in types
    assert "recommendations?: string[]" in types
    assert "progressTrend?: Record<string, number>" in types
    assert "data.knowledgeGaps" not in analytics
    assert "data.studyRecommendations" not in analytics
    assert "Open Progress" in analytics
