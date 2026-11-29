from pathlib import Path


FRONTEND_ROOT = Path(__file__).resolve().parents[1]


def read_frontend(path: str) -> str:
    return (FRONTEND_ROOT / path).read_text(encoding="utf-8")


def test_courses_page_lists_classes_without_global_unit_sections():
    dashboard = read_frontend("src/features/courses/components/courses-dashboard.tsx")

    assert "Enrolled classes" in dashboard
    assert "{totalCourseCount}" in dashboard
    assert "Ongoing Units" not in dashboard
    assert "Completed Units" not in dashboard
    assert "title=\"My Units\"" not in dashboard


def test_open_class_always_opens_the_class_roadmap_instead_of_resume_point():
    dashboard = read_frontend("src/features/courses/components/courses-dashboard.tsx")

    assert "const openCourse = () => router.push(`/courses/${encodeURIComponent(course.id)}`);" in dashboard
    assert "getResumePoint" not in dashboard
    assert "courseUnitHref" not in dashboard
    assert "'Continue learning'" not in dashboard


def test_course_materials_use_the_course_hub_and_preserve_scope():
    overview = read_frontend("src/features/courses/components/CourseOverview.tsx")
    course_route = read_frontend("src/app/(app)/courses/[courseId]/page.tsx")
    dashboard = read_frontend("src/features/materials/components/materials-dashboard.tsx")
    courses = read_frontend("src/features/courses/components/courses-dashboard.tsx")
    material_reader = read_frontend("src/app/(app)/study-planner/materials/[id]/page.tsx")

    assert 'aria-label="Course sections"' not in overview
    assert "activeTab" not in overview
    assert '<MaterialsDashboard' in overview
    assert overview.count('<MaterialsDashboard') == 1
    assert 'scope={materialScope}' in overview
    assert 'onOpenUnit={openCourseUnit}' in overview
    assert "<Suspense fallback={<LoadingSpinner />}>" in course_route
    assert "id={embedded ? 'course-learning-materials' : undefined}" in dashboard
    assert "embeddedCourseId || searchParams.get('courseId')" in dashboard
    assert "requestedScope === 'owned' || requestedScope === 'shared' ? requestedScope : 'enrolled'" in dashboard
    assert "`/courses/${encodeURIComponent(course.id)}?scope=" in dashboard
    assert "#course-learning-materials`" in dashboard
    assert "`/courses/${encodeURIComponent(course.id)}?scope=enrolled#course-learning-materials`" in courses
    assert "`/courses/${encodeURIComponent(materialCourseId)}?scope=enrolled#course-learning-materials`" in material_reader


def test_legacy_course_filtered_materials_url_redirects_to_the_course_hub():
    dashboard = read_frontend("src/features/materials/components/materials-dashboard.tsx")

    assert "if (embedded || !requestedCourseId) return;" in dashboard
    assert "`/courses/${encodeURIComponent(requestedCourseId)}?scope=${scope}#course-learning-materials`" in dashboard
    assert "if (requestedCourseId && !embedded) return null;" in dashboard
    assert "if (embedded || requestedCourseId) return;" in dashboard


def test_class_roadmap_shows_unit_statuses_and_resumes_the_next_topic():
    overview = read_frontend("src/features/courses/components/CourseOverview.tsx")
    materials = read_frontend("src/features/materials/components/materials-dashboard.tsx")

    assert "course.units || []" in overview
    assert "typeof enrolledUnit?.progressPercentage === 'number'" in overview
    assert "unitProgressPercentage > 0" in materials
    assert "const unitStatus = unitIsComplete" in materials
    assert "'Not started'" in materials
    assert "progress?.masteryUnlocked === true" in materials
    assert "if (!enrolledUnitIds.has(unitId))" in overview
    assert "onOpenUnit(unitId, topicId)" in materials
    assert "router.push(" in overview
    assert "const topicQuery = topicId ? `?topicId=${encodeURIComponent(topicId)}` : '';" in overview
    assert "topicId ?? (activeUnitIds.has(unitId) ? nextTopicByUnitId.get(unitId) : undefined)" in overview


def test_course_overview_empty_and_error_states_offer_clear_next_steps():
    overview = read_frontend("src/features/courses/components/CourseOverview.tsx")
    materials = read_frontend("src/features/materials/components/materials-dashboard.tsx")

    assert "No units in this course yet" in materials
    assert "refetch: refetchCourse" in overview
    assert "Unable to load this course." in overview


def test_course_overview_prioritizes_resuming_study_over_planning():
    overview = read_frontend("src/features/courses/components/CourseOverview.tsx")

    assert "description: course.description," in overview
    assert "presentation: 'compact'," in overview
    assert "<h1 className=\"mt-2 text-3xl" not in overview
    assert "Continue studying" in overview
    assert "Start course" in overview
    assert "nextTopicByUnitId.get(String(continueUnit.id))" in overview
    assert 'id="course-overview-heading"' in overview
    assert "A study cycle for this course" not in overview
    assert "Plan this course" not in overview
    assert overview.count("onClick={openScheduleDialog}") == 1
    assert overview.count("onClick={() => setShowGoalWizard(true)}") == 1


def test_courses_page_shows_a_dash_when_no_quiz_scores_exist():
    dashboard = read_frontend("src/features/courses/components/courses-dashboard.tsx")
    course_service = read_frontend("src/features/courses/services/courseService.ts")
    backend_service = (
        FRONTEND_ROOT.parent
        / "backend/src/modules/education/courses/services/courses.service.ts"
    ).read_text(encoding="utf-8")

    assert "avgScore?: number | null;" in course_service
    assert "typeof value === 'number'" in dashboard
    assert "avgScore: number | null;" in backend_service
    assert "        : null;" in backend_service


def test_topic_completion_is_based_on_assessment_mastery_not_manual_study_status():
    overview = read_frontend("src/features/courses/components/CourseOverview.tsx")
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    topic_viewer = read_frontend("src/features/courses/components/TopicViewer.tsx")

    assert "return item?.masteryUnlocked === true;" in overview
    assert "topic?.masteryUnlocked === true" in unit_layout
    assert "Mark topic complete" not in topic_viewer
    assert "progress[`${chapter.id}-${topic.id}`]" not in unit_layout


def test_closing_material_refreshes_progress_before_returning_to_the_topic():
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    material_modal = read_frontend("src/features/courses/components/MaterialPreviewModal.tsx")
    close_handler = unit_layout.split("const closeMaterial", 1)[1].split(
        "const handleAddTopic", 1
    )[0]

    assert "await refreshLearningCaches();" in close_handler
    assert "await stopTracking();" in material_modal
    assert "await onClose();" in material_modal


def test_empty_materials_are_not_reported_as_complete_and_assessment_remains_available():
    content = read_frontend("src/features/courses/components/CourseContent.tsx")

    assert "materials.length === 0\n                ? 'No materials available'" in content
    assert "const studyComplete = materials.length === 0 || allMaterialsComplete;" in content
    assert "nextStep === 'assessment'" in content


def test_missing_topic_duration_is_not_rendered_as_zero_minutes():
    unit_data = read_frontend("src/features/courses/hooks/useUnitData.ts")

    assert "topic.estimatedMinutes && topic.estimatedMinutes > 0" in unit_data
    assert ": undefined" in unit_data
    assert "'0m'" not in unit_data


def test_topic_authoring_visibility_uses_course_specific_permission():
    unit_layout = read_frontend("src/features/courses/components/units/UnitLayout.tsx")
    unit_data = read_frontend("src/features/courses/hooks/useUnitData.ts")
    backend_service = (
        FRONTEND_ROOT.parent
        / "backend/src/modules/education/courses/services/units.service.ts"
    ).read_text(encoding="utf-8")

    assert "unitData.canManageTopics" in unit_layout
    assert "canManageTopics: unit.canManageTopics === true" in unit_data
    assert "canManageTopics: canManage," in backend_service
