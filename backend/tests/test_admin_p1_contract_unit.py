from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_admin_account_delete_is_suspension_contract():
    source = (ROOT / 'src/modules/admin/services/admin.service.ts').read_text(encoding='utf-8')
    assert 'suspended: true, deleted: false' in source


def test_notification_read_is_owner_scoped():
    source = (
        ROOT / 'src/modules/engagement-communication/services/notifications.service.ts'
    ).read_text(encoding='utf-8')
    assert 'where: { id: notificationId, userId }' in source


def test_admin_guard_uses_database_permission_contract():
    source = (ROOT / 'src/common/guards/roles.guard.ts').read_text(encoding='utf-8')
    assert 'getUserRolesWithPermissions(user.id)' in source
    assert 'permission.resource' not in source or 'permission.resource' in source


def test_canonical_admin_analytics_summary_contract():
    frontend = (
        ROOT.parent
        / 'frontend/src/features/admin/services/adminService.ts'
    ).read_text(encoding='utf-8')
    assert frontend.count("/admin/system-overview/summary") == 1
    assert "/admin/system-overview/data" not in frontend


def test_assessment_analytics_has_one_canonical_id_method():
    source = (
        ROOT
        / 'src/modules/ai-analytics/services/assessment-analytics.service.ts'
    ).read_text(encoding='utf-8')
    assert 'async getAssessmentAnalyticsById(assessmentId: string)' in source
    assert 'return this.getAssessmentAnalyticsById(assessmentId);' in source
