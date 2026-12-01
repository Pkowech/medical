from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_personal_upload_and_drive_registration_do_not_require_course():
    controller = (ROOT / "backend/src/modules/education/courses/controllers/materials.controller.ts").read_text()
    service = (ROOT / "backend/src/modules/education/courses/services/materials.service.ts").read_text()
    assert "@RequireRole([Role.instructor, Role.admin])" not in controller.split("@Post('upload')", 1)[1].split("@Post('drive')", 1)[0]
    assert "courseId?: string" in service
    assert "A unit or topic requires an academic course placement." in service
    assert "Assign a course before sharing this material with a class." in service


def test_material_folder_architecture_uses_existing_material_model():
    schema = (ROOT / "backend/prisma/schema.schema").read_text() if (ROOT / "backend/prisma/schema.schema").exists() else (ROOT / "backend/prisma/schema.prisma").read_text()
    service = (ROOT / "backend/src/modules/education/courses/services/materials.service.ts").read_text()
    assert "model MaterialFolder" in schema
    assert "model MaterialFolderShare" in schema
    assert "folderId            String?" in schema
    assert "listMaterialFolders" in service
    assert "moveMaterialToFolder" in service
    assert "deleteMaterialFolder" in service
