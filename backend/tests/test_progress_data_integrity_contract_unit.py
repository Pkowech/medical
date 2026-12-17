from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT.parent / 'frontend'


def test_progress_service_does_not_derive_flashcards_from_mastery():
    source = (
        FRONTEND
        / 'src/features/learning-management/services/progressService.ts'
    ).read_text(encoding='utf-8')
    assert 'masteryValues.filter' not in source
    assert 'masteryValues' not in source
    assert 'flashcardApi.getCardStats(userId,' in source
    assert 'target: 4' not in source
    assert 'cohortAverage: 0' not in source
    assert 'computeLocalStreak' not in source


def test_progress_service_has_no_activity_duration_study_trend_fallback():
    source = (
        FRONTEND
        / 'src/features/learning-management/services/progressService.ts'
    ).read_text(encoding='utf-8')
    assert 'recentActivities.forEach(activity' not in source
    assert 'activity.durationMinutes' not in source


def test_progress_export_is_versioned_and_uses_no_admin_payload():
    source = (
        FRONTEND
        / 'src/features/learning-management/components/progress/ProgressExport.tsx'
    ).read_text(encoding='utf-8')
    assert 'buildProgressExportPayload(progressData, new Date(), filters)' in source
    assert 'analytics:' not in source
    payload_source = (
        FRONTEND
        / 'src/features/learning-management/components/progress/progressExportPayload.ts'
    ).read_text(encoding='utf-8')
    assert "schema: 'medtrack-progress-export'" in payload_source
    assert 'schemaVersion: 1' in payload_source


def test_mastery_view_does_not_invent_sufficiency_or_knowledge_bands():
    source = (
        FRONTEND
        / 'src/features/learning-management/components/progress/MasteryTopicsSection.tsx'
    ).read_text(encoding='utf-8')
    assert "topic.pKnown >= 0.7" not in source
    assert 'insufficient_evidence' not in source
    assert 'sufficiency is not calibrated' in source
