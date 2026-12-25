import os
import re
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright


FRONTEND_ROOT = Path(__file__).resolve().parents[1]
FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000").rstrip("/")
FRONTEND_PWA_URL = os.environ.get("FRONTEND_PWA_URL", "").rstrip("/")


def read_frontend(path: str) -> str:
    return (FRONTEND_ROOT / path).read_text(encoding="utf-8")


def test_local_storage_helpers_cover_round_trip_and_failure_paths():
    helpers = read_frontend("src/lib/core/utils.ts")
    getter = helpers.split("export function getLocalStorageItem", 1)[1].split(
        "export function setLocalStorageItem", 1
    )[0]
    setter = helpers.split("export function setLocalStorageItem", 1)[1].split(
        "export function removeLocalStorageItem", 1
    )[0]
    remover = helpers.split("export function removeLocalStorageItem", 1)[1].split(
        "Format number", 1
    )[0]

    assert "localStorage.getItem(key)" in getter
    assert "JSON.parse(item)" in getter
    assert "typeof window === 'undefined'" in getter
    assert "catch" in getter
    assert "JSON.stringify(value)" in setter
    assert "localStorage.setItem(key" in setter
    assert "console.error" in setter
    assert "localStorage.removeItem(key)" in remover
    assert "console.error" in remover


def test_app_and_learning_progress_stores_persist_only_intended_state():
    app_store = read_frontend("src/core/stores/index.ts")
    course_store = read_frontend("src/features/courses/hooks/useCourseProgressStore.ts")
    unit_store = read_frontend("src/features/courses/hooks/useUnitProgressStore.ts")
    scoped_progress_store = read_frontend(
        "src/features/courses/hooks/createUserScopedCourseProgressStore.ts"
    )

    assert "name: 'app-storage'" in app_store
    assert "partialize: state =>" in app_store
    assert "user: state.user" in app_store
    assert "settings: state.settings" in app_store
    assert "theme: state.theme" in app_store
    assert "createUserScopedCourseProgressStore('course-progress-storage')" in course_store
    assert "createUserScopedCourseProgressStore('unit-progress-storage')" in unit_store

    assert "version: 2" in scoped_progress_store
    assert "migrate: migrateCourseProgress" in scoped_progress_store
    assert "partialize: state =>" in scoped_progress_store
    assert "markLessonComplete" in scoped_progress_store
    assert "toggleBookmark" in scoped_progress_store
    assert "saveNote" in scoped_progress_store


def test_search_history_storage_covers_crud_deduplication_and_limits():
    service = read_frontend("src/features/search/services/searchHistoryService.ts")
    config = read_frontend("src/features/search/config/searchConfig.ts")

    assert "medical_search_history" in service
    assert "localStorage.getItem(this.storageKey)" in service
    assert "localStorage.setItem(this.storageKey" in service
    assert "localStorage.removeItem(this.storageKey)" in service
    assert "item.query.toLowerCase() !== query.toLowerCase()" in service
    assert "history.slice(0, this.maxItems)" in service
    assert "SEARCH_HISTORY_STORAGE_KEY" in config
    assert "MAX_SEARCH_HISTORY_ITEMS: 10" in config
    assert "getRecentSearches" in service
    assert "searchHistory(query: string)" in service


def test_query_cache_round_trip_migrates_legacy_storage_to_indexeddb():
    cache = read_frontend("src/lib/core/queryCachePersistence.ts")
    database = read_frontend("src/lib/core/offline/db.ts")

    assert "initDB()" in cache
    assert "db.get('queryCache', cacheKey)" in cache
    assert "db.put('queryCache', persisted)" in cache
    assert "db.delete('queryCache', cacheKey)" in cache
    assert "window.localStorage.getItem(cacheKey)" in cache
    assert "window.localStorage.removeItem(cacheKey)" in cache
    assert "CACHE_MAX_AGE_MS" in cache
    assert "signal?.aborted" in cache
    assert "query.meta?.persist === true" in cache
    assert "shouldDehydrateMutation: () => false" in cache
    assert "queryCache:" in database


def test_offline_progress_queue_covers_enqueue_read_remove_flush_and_legacy_migration():
    queue = read_frontend(
        "src/features/learning-management/services/offlineProgressSync.ts"
    )
    sync_service = read_frontend("src/lib/core/offline/syncService.ts")

    assert "migrateLegacyQueue" in queue
    assert "initializeOfflineQueue" in queue
    assert "syncService.importQueueItem(progressItem)" in queue
    assert "syncService.addToOutbox(" in queue
    assert "'/progress/sync'" in queue
    assert "'/progress/statements'" in queue
    assert "syncService.getQueueItems()" in queue
    assert "syncService.removeQueueItem(queueId)" in queue
    assert "syncService.syncOutbox()" in queue
    assert "syncQueue:" in read_frontend("src/lib/core/offline/db.ts")
    assert "async addToOutbox(" in sync_service
    assert "async syncOutbox(" in sync_service


def test_offline_api_queues_keep_the_original_mutation_method():
    api_client = read_frontend("src/features/auth/services/apiClient.ts")

    assert "const method = originalRequest.method?.toUpperCase();" in api_client
    assert "if (method !== 'POST' && method !== 'PUT')" in api_client
    assert "originalRequest.url || '',\n              method," in api_client


def test_material_progress_does_not_queue_permanent_api_errors():
    api_client = read_frontend("src/features/auth/services/apiClient.ts")
    tracker = read_frontend("src/features/learning-management/hooks/useMaterialProgressTracker.tsx")
    topic_viewer = read_frontend("src/features/courses/components/TopicViewer.tsx")
    close_handler = topic_viewer.split("const handleCloseMaterial =", 1)[1].split(
        "const handleToggleBookmark =", 1
    )[0]

    assert "status === 408 || status === 425 || status === 429" in api_client
    assert "status !== 501" in api_client
    assert "offlineSync.addToQueue" not in tracker
    assert "offlineProgressSync.addToQueue" not in close_handler
    assert "Could not refresh learning data after material progress changed" in close_handler


def test_material_progress_revision_lookup_uses_progress_sync_endpoint():
    progress_service = read_frontend(
        "src/features/learning-management/services/progressService.ts"
    )
    backend_controller = (
        FRONTEND_ROOT.parent
        / "backend/src/modules/education/courses/controllers/progress.controller.ts"
    ).read_text(encoding="utf-8")
    get_user_progress = progress_service.split(
        "async getUserProgress(userId: string)", 1
    )[1].split("async getCourseProgress", 1)[0]

    assert "api.get<UnknownRecord[]>('/progress/sync'" in get_user_progress
    assert "params: { userId }" in get_user_progress
    assert "@Get('sync')" in backend_controller
    assert "@Query('userId', ParseUUIDPipe) userId: string" in backend_controller


def test_offline_replay_only_queues_allowlisted_learning_posts_not_admin_deletes():
    policy = read_frontend("src/lib/core/offline/offlineQueueShared.js")
    api_client = read_frontend("src/features/auth/services/apiClient.ts")
    sync_service = read_frontend("src/lib/core/offline/syncService.ts")
    worker = read_frontend("worker/index.js")
    quiz_storage = read_frontend("src/features/assessment/services/storage.ts")
    offline_service = read_frontend("src/lib/core/offline/offlineService.ts")

    assert "normalizedMethod !== 'POST'" in policy
    for route in (
        "'/progress/sync'",
        "'/progress/log'",
        "'/progress/statements'",
        "'/learning/progress'",
    ):
        assert route in policy
    assert "'/quizzes/submit'" not in policy
    assert "offline-attempts" in policy
    assert "isOfflineQueueableRequest(" in api_client
    assert "OfflineQueuedError" in api_client
    assert "status: 200" not in api_client.split("OFFLINE SYNC INTEGRATION START", 1)[1].split(
        "OFFLINE SYNC INTEGRATION END", 1
    )[0]
    assert "if (!isOfflineQueueableRequest(item.method, item.url))" in sync_service
    assert "if (item.status === 'failed' && isRetryableFailedItem(item))" in sync_service
    assert "offlineQueueShared.js" in worker
    assert "Please perform it again while online." in policy
    assert "clearUserData" in quiz_storage
    assert "quizStorage.clearUserData" in offline_service


def test_admin_user_management_search_pagination_and_inline_delete_are_wired():
    page = read_frontend("src/app/admin/users/page.tsx")
    user_list = read_frontend("src/features/admin/components/UserList.tsx")
    service = read_frontend("src/features/admin/services/adminService.ts")
    backend = read_frontend("../backend/src/modules/admin/services/admin.service.ts")
    controller = read_frontend("../backend/src/modules/admin/controllers/admin.controller.ts")

    assert ".getRoles()" in page
    assert ".getUsers(page, 10, {" in page
    assert "setUsers(currentUsers => currentUsers.filter" in page
    assert "setRefreshVersion(version => version + 1)" in page
    assert "window.location.reload" not in page
    assert "Search name, email, or username" in user_list
    assert "onPageChange(page - 1)" in user_list
    assert "onPageChange(page + 1)" in user_list
    assert "paginationValue ??= record.pagination ?? record.meta" in service
    assert "normalizeAdminUser(user)" in service
    assert "where.OR" in backend
    assert "where.userRoles" in backend
    assert "where.isLocked = false" in backend
    assert "where.isLocked = true" in backend
    assert "@Query('search')" in controller
    assert "@Query('role')" in controller
    assert "@Query('status')" in controller


def test_failed_offline_changes_can_be_cleared_without_retrying_unsafe_requests():
    service = read_frontend("src/lib/core/offline/syncService.ts")
    hook = read_frontend("src/lib/hooks/useConnectivity.ts")
    indicator = read_frontend("src/components/ui/ConnectivityIndicator.tsx")

    assert "retryableFailedChanges" in service
    assert "async discardAllFailedItems()" in service
    assert "if (item.status === 'failed')" in service
    assert "discardAllFailedItems()" in hook
    assert "retryableFailedChanges > 0" in indicator
    assert "Discard all failed offline changes from this device?" in indicator
    assert "Clear failed" in indicator
    assert "function isRetryableFailedItem(item: SyncQueueItem)" in service
    assert "failedItems.filter(isRetryableFailedItem)" in service
    assert "item.status === 'failed' && isRetryableFailedItem(item)" in service


def test_connectivity_status_changes_do_not_restart_queue_initialization_or_polling():
    hook = read_frontend("src/lib/hooks/useConnectivity.ts")
    refresh_status = hook.split("const refreshStatus", 1)[1].split(
        "const intervalId", 1
    )[0]
    effect = hook.split("useEffect(() => {", 1)[1].split("return {", 1)[0]

    assert "setIsOnline(status.isOnline);" in refresh_status
    assert "}, []);" in refresh_status
    assert "}, [refreshStatus]);" in effect
    assert "CONNECTIVITY_STATUS_POLL_INTERVAL_MS" in effect


def test_local_file_metadata_is_saved_on_device_without_uploading_file_details():
    reader = read_frontend("src/features/student/components/LocalMaterialReader.tsx")
    offline_service = read_frontend("src/lib/core/offline/offlineService.ts")
    database = read_frontend("src/lib/core/offline/db.ts")

    assert "crypto.subtle.digest('SHA-256', buffer)" in reader
    assert "offlineService.saveLocalFileMetadata(metadata)" in reader
    assert "offlineService.getLocalFileMetadata(hash)" in reader
    assert "localFileMetadata.filename" in reader
    assert "localFileMetadata.mimetype" in reader
    assert "localFileMetadata.size" in reader
    assert "localFileMetadata.hash" in reader
    assert "The file itself is not copied" in reader
    assert "/materials/local/register" not in reader
    assert "/materials/local/progress" not in reader
    assert "async saveLocalFileMetadata(" in offline_service
    assert "async getLocalFileMetadata(" in offline_service
    assert "localFileMetadata:" in database
    db_version = re.search(r"const DB_VERSION = (\d+)", database)
    assert db_version and int(db_version.group(1)) >= 6


def test_production_pwa_build_and_course_recommendations_use_cacheable_fast_path():
    package = read_frontend("package.json")
    next_config = read_frontend("next.config.js")
    dashboard = read_frontend("src/features/courses/components/courses-dashboard.tsx")
    providers = read_frontend("src/app/providers.tsx")
    backend_courses = read_frontend(
        "../backend/src/modules/education/courses/services/courses.service.ts"
    )

    assert "next build --webpack" in package
    assert "request.mode === 'navigate'" in next_config
    assert "handler: 'NetworkOnly',\n    options: {}," in next_config
    assert "handler: 'CacheFirst'" in next_config
    assert "meta: { persist: Boolean(user?.id) }" in dashboard
    assert "if (!envUrl) return;" in providers
    assert "async getRecommendedCourses(userId: string, limit = 10)" in backend_courses
    assert "'recommended-v2'" in backend_courses
    assert "this.redisService.get(cacheKey)" in backend_courses
    assert "await this.cacheRecommended(cacheKey, recommendations)" in backend_courses
    assert "usingFeaturedFallback" in backend_courses


def test_recommendation_session_cache_is_invalidated_before_refresh():
    integration = read_frontend(
        "src/features/learning-management/services/quizProgressIntegration.ts"
    )
    invalidation = integration.index("sessionStorage.removeItem(`recommendations-${userId}`)")
    refresh = integration.index("learningPathService.getRecommendedPaths(5)", invalidation)
    persist = integration.index("sessionStorage.setItem(", refresh)

    assert invalidation < refresh < persist
    assert "JSON.stringify(freshRecommendations)" in integration


def test_quiz_assessment_does_not_complete_reading_progress():
    integration = read_frontend(
        "src/features/learning-management/services/quizProgressIntegration.ts"
    )
    topic_viewer = read_frontend("src/features/courses/components/TopicViewer.tsx")
    topic_quiz = read_frontend("src/features/courses/components/TopicQuiz.tsx")
    quiz_completion = topic_viewer.split(
        "const handleTopicQuizComplete", 1
    )[1].split("const handleGoBack", 1)[0]

    assert "updateContentProgress" not in integration
    assert "quizScores" not in integration
    assert "progressService.updateContentProgress" not in quiz_completion
    assert "markLessonComplete(topicId)" not in quiz_completion
    assert "'X-Idempotency-Key': attemptId" in topic_quiz


def test_interactive_quiz_hides_per_question_save_notice_and_labels_final_submit():
    quiz_panel = read_frontend("src/features/courses/components/QuizPanel.tsx")
    readiness_panel = read_frontend(
        "src/features/courses/components/MasteryReadinessPanel.tsx"
    )
    topic_quiz = read_frontend("src/features/courses/components/TopicQuiz.tsx")
    backend_proxy = read_frontend("src/app/api/backend/[...path]/route.ts")

    assert "Answer saved" not in quiz_panel
    assert "Your answer will be scored when you submit the quiz." not in quiz_panel
    assert 'aria-label="Quiz progress"' in quiz_panel
    assert ": 'Submit Quiz'" in quiz_panel
    assert "readinessPending" in quiz_panel
    assert "quizPassed={finalResult.passed}" in quiz_panel
    assert "This estimate is separate from your quiz score" in readiness_panel
    assert "readinessPending" in topic_quiz
    assert "request.headers.get('x-idempotency-key')" in backend_proxy
    assert "headers.set('x-idempotency-key', idempotencyKey)" in backend_proxy


def test_quiz_answers_autosave_and_expiry_submits_only_persisted_answers():
    quiz_panel = read_frontend("src/features/courses/components/QuizPanel.tsx")

    assert "void queueAnswerSave(currentQuestion, nextOptions)" in quiz_panel
    assert "await answerSaveQueueRef.current" in quiz_panel
    assert "await finalizeRef.current?.({ ...persistedAnswersRef.current })" in quiz_panel
    assert "Your latest selection was not saved before time expired." in quiz_panel
    assert "Retry submission" in quiz_panel
    assert "Saving answer…" in quiz_panel
    assert "answeredCount} of {questions.length} answers saved" in quiz_panel
    assert "? (answers[question.id]?.length ? answers[question.id] : null)" in quiz_panel


def test_pwa_caches_only_static_assets_and_public_resources():
    config = read_frontend("next.config.js")
    strategies = config.split("const getPWACacheStrategies = () => [", 1)[1].split(
        "\n];", 1
    )[0]
    worker = read_frontend("worker/index.js")
    manifest = read_frontend("public/manifest.json")

    assert "urlPattern: /^https?:\\/\\/[^/]+\\/api(?:\\/|$)/i" in strategies
    assert "handler: 'NetworkOnly'" in strategies
    assert "medtrack-static-v1" in strategies
    assert "medtrack-public-assets-v1" in strategies
    assert "handler: 'CacheFirst'" in strategies
    assert "maxEntries: 300" in strategies
    assert "maxEntries: 150" in strategies
    assert "medtrack-rsc-v1" not in strategies or "NetworkOnly" in strategies
    assert "request.mode === 'navigate'" in strategies
    assert strategies.count("NetworkOnly") >= 3
    assert "cacheOnFrontEndNav: false" in config
    assert "medtrack-rsc-v1" in worker
    assert "medtrack-pages-v1" in worker
    assert '"orientation"' not in manifest
    assert '"purpose": "maskable"' in manifest
    assert "requestPersistentStorage" in read_frontend(
        "src/core/app/components/layout/InstallAppButton.tsx"
    )


def test_offline_pwa_copy_matches_supported_downloads_and_storage():
    offline_page = read_frontend("public/offline.html")
    features = read_frontend("src/core/marketing/data/features.ts")

    assert '<img src="/favicon.svg"' in offline_page
    assert "<span>MedTrack Hub</span>" in offline_page
    assert "IndexedDB" in offline_page
    assert "Downloads or Files app" in offline_page
    assert "Download complete topics for offline study" in features
    assert "Saved PDFs and practice quizzes stay available offline" in features
    assert "not available for offline download yet" not in features


def test_user_progress_requests_use_authenticated_progress_service():
    progress = read_frontend(
        "src/features/learning-management/services/progressService.ts"
    )
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    backend_proxy = read_frontend("src/app/api/backend/[...path]/route.ts")
    topic_viewer = read_frontend("src/features/courses/components/TopicViewer.tsx")

    assert "getAllProgressData: userId is required" in progress
    assert "localStorage.getItem('userId')" not in progress
    assert "await api.post<void>(" in progress
    assert "'/progress/sync'" in progress
    assert "'X-Idempotency-Key': idempotencyKey" in progress
    assert "isOfflineQueuedError(error)" in progress
    assert "isOfflineQueuedError(error)" in unit_layout
    assert "isOfflineQueuedError(error)" in topic_viewer
    assert "offlineProgressSync.addToQueue" in unit_layout
    assert "offlineProgressSync.addToQueue" in topic_viewer


def test_backend_proxy_forwards_progress_protocol_headers():
    backend_proxy = read_frontend("src/app/api/backend/[...path]/route.ts")

    assert "request.headers.get('x-client-timestamp')" in backend_proxy
    assert "headers.set('x-client-timestamp', clientTimestamp)" in backend_proxy
    assert "request.headers.get('x-expected-revision')" in backend_proxy
    assert "headers.set('x-expected-revision', expectedRevision)" in backend_proxy


def test_unit_material_preview_navigation_stays_within_the_current_topic():
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    material_preview_props = unit_layout.split("<MaterialPreviewModal", 1)[1].split(
        "/>", 1
    )[0]

    assert "selectedMaterialBelongsToCurrentTopic" in unit_layout
    assert "materials={materialNavigationList}" in unit_layout
    assert "materials={allResources}" not in unit_layout
    assert "\n                inline" not in material_preview_props


def test_unit_header_uses_full_width_toolbar_and_keeps_actions_paired():
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    unit_header = unit_layout.split(
        '<header className="space-y-3 border-b border-border pb-3">', 1
    )[1].split("</header>", 1)[0]
    action_group_start = unit_layout.index(
        '<div className="flex shrink-0 items-center gap-1.5">'
    )
    action_group_end = unit_layout.index(
        "</div>\n                  </div>", action_group_start
    )
    action_group = unit_layout[action_group_start:action_group_end]

    assert '<div className="flex flex-col gap-2">' in unit_header
    assert '<div className="flex flex-wrap items-center gap-1.5">' in unit_header
    assert "Unit resources ({unitResources.length})" in action_group
    assert "Open unit assessment" in action_group


def test_material_preview_has_a_native_fullscreen_toggle_with_viewer_controls():
    material_preview = read_frontend(
        "src/features/courses/components/MaterialPreviewModal.tsx"
    )
    collapsed_header = material_preview.split("{isHeaderCollapsed ? (", 1)[1].split(
        "\n        ) : (", 1
    )[0]
    expanded_header = material_preview.split("\n        ) : (", 1)[1].split(
        "\n        )}", 1
    )[0]

    assert "ref={viewerRef}" in material_preview
    assert "await viewer.requestFullscreen()" in material_preview
    assert "await document.exitFullscreen()" in material_preview
    assert "Enter full screen" in material_preview
    assert "Exit full screen" in material_preview
    assert collapsed_header.count("onClick={() => void toggleFullscreen()}") == 1
    assert expanded_header.count("onClick={() => void toggleFullscreen()}") == 1


def test_drive_pdf_preview_uses_the_authorized_same_origin_reader():
    material_preview = read_frontend(
        "src/features/courses/components/MaterialPreviewModal.tsx"
    )
    material_service = read_frontend("src/features/courses/services/materialService.ts")
    materials_controller = read_frontend(
        "../backend/src/modules/education/courses/controllers/materials.controller.ts"
    )

    assert "materialService.getMaterialPreviewContent(" in material_preview
    assert "if (isPdf)" in material_preview
    assert "Boolean(pdfContent)" in material_preview
    assert "if (drivePreviewUrl && !isVideo && !isPdfRenderable)" in material_preview
    assert "`/materials/${id}/preview`" in material_service
    assert "@Get(':id/preview')" in materials_controller
    assert "Open in Drive" in material_preview


def test_drive_pdf_preview_error_offers_a_direct_drive_fallback():
    material_preview = read_frontend(
        "src/features/courses/components/MaterialPreviewModal.tsx"
    )
    error_renderer = material_preview.split(
        "const renderPreviewError = () => {", 1
    )[1].split("const renderContent = () => {", 1)[0]

    assert "getDriveFileUrl(material?.metadata?.driveFileId)" in error_renderer
    assert 'href={driveFileUrl}' in error_renderer
    assert "Open in Drive" in error_renderer


def test_course_managers_load_complete_curriculum_details():
    admin_page = read_frontend("src/app/admin/content/page.tsx")
    instructor_manager = read_frontend(
        "src/features/courses/components/InstructorCourseManager.tsx"
    )
    admin_course_list = read_frontend(
        "src/features/courses/components/AdminCourseList.tsx"
    )

    for manager in (admin_page, instructor_manager):
        assert "loadedCourseIds.has(courseId)" in manager
        assert "setLoadedCourseIds(current => new Set(current).add(courseId))" in manager
        assert "course?.units !== undefined" not in manager

    assert "unit.title || unit.name || 'Untitled unit'" in admin_course_list


def test_login_form_exposes_browser_password_manager_autofill_fields():
    login_page = read_frontend("src/app/(auth)/login/page.tsx")

    assert 'autoComplete="on"' in login_page
    assert 'name="identifier"' in login_page
    assert 'autoComplete="username"' in login_page
    assert 'name="password"' in login_page
    assert 'autoComplete="current-password"' in login_page


def test_course_discovery_is_public_and_enrollment_and_progress_require_authentication():
    proxy = read_frontend("src/proxy.ts")
    course_routes = read_frontend(
        "../backend/src/modules/education/courses/controllers/courses.controller.ts"
    )
    progress_routes = read_frontend(
        "../backend/src/modules/education/courses/controllers/progress.controller.ts"
    )
    study_routes = read_frontend(
        "../backend/src/modules/education/courses/controllers/study.controller.ts"
    )

    public_path_check = proxy.split("function isPublicPath", 1)[1].split(
        "function isMarketingPath", 1
    )[0]
    assert "pathname === '/courses'" in public_path_check
    assert "/^\\/courses\\/[^/]+$/.test(pathname)" in public_path_check
    assert "'/courses/manage': 'manage_courses'" in proxy
    assert "'/courses/create': 'create_content'" in proxy

    assert re.search(
        r"@Post\(':id/enroll'\)\s+@UseGuards\(JwtAuthGuard\)", course_routes
    )
    assert re.search(
        r"@Delete\(':id/enroll'\)\s+@UseGuards\(JwtAuthGuard\)", course_routes
    )
    assert re.search(r"@Controller\('progress'\)\s+@UseGuards\(JwtAuthGuard\)", progress_routes)
    assert re.search(r"@Controller\('study'\)\s+@UseGuards\(JwtAuthGuard", study_routes)


def test_browser_storage_survives_reload_and_theme_provider_reacts_to_storage_events():
    storage_key = "pwa-storage-flow-e2e"

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        page.add_init_script(
            """if (!sessionStorage.getItem('pwa-theme-seeded')) {
                localStorage.setItem('medtrack-theme', 'dark');
                sessionStorage.setItem('pwa-theme-seeded', 'true');
            }"""
        )
        try:
            page.goto(f"{FRONTEND_URL}/login", wait_until="domcontentloaded")
            page.locator("body").wait_for()
            assert page.locator('form input[name="identifier"]').get_attribute(
                "autocomplete"
            ) == "username"
            assert page.locator('form input[name="password"]').get_attribute(
                "autocomplete"
            ) == "current-password"
            page.wait_for_function(
                "() => document.documentElement.classList.contains('dark')"
            )

            page.evaluate(
                """key => {
                    localStorage.setItem(key, JSON.stringify({ saved: true }));
                    sessionStorage.setItem(key, 'session-value');
                    window.dispatchEvent(new StorageEvent('storage', {
                        key: 'medtrack-theme',
                        oldValue: 'dark',
                        newValue: 'light',
                    }));
                }""",
                storage_key,
            )
            page.wait_for_function(
                "() => !document.documentElement.classList.contains('dark')"
            )
            assert page.evaluate(
                "() => localStorage.getItem('medtrack-theme')"
            ) == "light"

            page.reload(wait_until="domcontentloaded")
            assert page.evaluate(
                "key => JSON.parse(localStorage.getItem(key))",
                storage_key,
            ) == {"saved": True}
            assert page.evaluate(
                "key => sessionStorage.getItem(key)",
                storage_key,
            ) == "session-value"
            page.wait_for_function(
                "() => !document.documentElement.classList.contains('dark')"
            )

            page.evaluate(
                """async key => {
                    const cacheName = 'pwa-storage-flow-e2e';
                    const cache = await caches.open(cacheName);
                    await cache.put('/pwa-storage-flow-e2e', new Response('cached'));

                    const databaseName = 'pwa-storage-flow-e2e';
                    const database = await new Promise((resolve, reject) => {
                        const request = indexedDB.open(databaseName, 1);
                        request.onupgradeneeded = () => request.result.createObjectStore('items');
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => reject(request.error);
                    });
                    await new Promise((resolve, reject) => {
                        const transaction = database.transaction('items', 'readwrite');
                        transaction.objectStore('items').put('stored', key);
                        transaction.oncomplete = resolve;
                        transaction.onerror = () => reject(transaction.error);
                    });
                    database.close();
                }""",
                storage_key,
            )
            page.reload(wait_until="domcontentloaded")
            assert page.evaluate(
                """async key => {
                    const response = await (await caches.open('pwa-storage-flow-e2e'))
                        .match('/pwa-storage-flow-e2e');
                    const database = await new Promise((resolve, reject) => {
                        const request = indexedDB.open('pwa-storage-flow-e2e', 1);
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => reject(request.error);
                    });
                    const value = await new Promise((resolve, reject) => {
                        const request = database.transaction('items').objectStore('items').get(key);
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => reject(request.error);
                    });
                    database.close();
                    return { cache: await response.text(), indexedDb: value };
                }""",
                storage_key,
            ) == {"cache": "cached", "indexedDb": "stored"}
        finally:
            browser.close()


def test_production_service_worker_returns_offline_fallback_for_uncached_navigation():
    if not FRONTEND_PWA_URL:
        pytest.skip("Set FRONTEND_PWA_URL to a production frontend server to test PWA fallback.")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        try:
            page.goto(f"{FRONTEND_PWA_URL}/login", wait_until="domcontentloaded")
            page.wait_for_function(
                "() => navigator.serviceWorker?.controller !== null",
                timeout=20000,
            )
            page.context.set_offline(True)
            page.goto(
                f"{FRONTEND_PWA_URL}/courses",
                wait_until="domcontentloaded",
                timeout=15000,
            )
            assert page.title() == "Offline downloads · MedTrack Hub"
            assert page.get_by_role("heading", name="Offline downloads").is_visible()
            assert page.get_by_role("button", name="Try online page again").is_visible()
        finally:
            page.context.set_offline(False)
            browser.close()


def test_offline_fallback_can_be_retried_after_connection_returns():
    offline_page = read_frontend("public/offline.html")
    document_requests = 0

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()

        def respond_to_page_request(route):
            nonlocal document_requests
            request = route.request
            if request.is_navigation_request():
                document_requests += 1
                if document_requests == 1:
                    route.fulfill(body=offline_page, content_type="text/html")
                else:
                    route.fulfill(
                        body="<html><head><title>Recovered page</title></head></html>",
                        content_type="text/html",
                    )
            else:
                route.fulfill(status=503, body="unavailable")

        try:
            page.route("**/courses", respond_to_page_request)
            page.context.set_offline(True)
            page.goto("http://pwa.test/courses", wait_until="domcontentloaded")
            assert page.title() == "Offline downloads · MedTrack Hub"
            assert page.get_by_role("button", name="Try online page again").is_visible()

            page.context.set_offline(False)
            page.wait_for_function(
                "() => document.querySelector('#connectivity')?.textContent.includes('Retry the page to return')"
            )
            assert document_requests == 1
            page.get_by_role("button", name="Try online page again").click()
            page.wait_for_function(
                "() => document.title === 'Recovered page'",
                timeout=10000,
            )
            assert document_requests == 2
        finally:
            browser.close()
