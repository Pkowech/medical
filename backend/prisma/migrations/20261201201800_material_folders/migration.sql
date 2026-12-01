CREATE TYPE "MaterialFolderPermission" AS ENUM ('view', 'edit');

CREATE TABLE "material_folders" (
  "id" TEXT NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "owner_id" TEXT NOT NULL,
  "parent_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "material_folders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "material_folder_shares" (
  "folder_id" TEXT NOT NULL,
  "user_id" TEXT NOT NOT NULL,
  "permission" "MaterialFolderPermission" NOT NULL DEFAULT 'view',
  "shared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "material_folder_shares_pkey" PRIMARY KEY ("folder_id","user_id")
);

ALTER TABLE "materials"
  ADD COLUMN "folder_id" TEXT;

CREATE UNIQUE INDEX "material_folders_owner_id_parent_id_name_key"
  ON "material_folders"("owner_id", "parent_id", "name");
CREATE INDEX "material_folders_owner_id_idx" ON "material_folders"("owner_id");
CREATE INDEX "material_folders_parent_id_idx" ON "material_folders"("parent_id");
CREATE INDEX "material_folder_shares_user_id_idx" ON "material_folder_shares"("user_id");
CREATE INDEX "materials_folder_id_idx" ON "materials"("folder_id");

ALTER TABLE "material_folders"
  ADD CONSTRAINT "material_folders_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "material_folders"
  ADD CONSTRAINT "material_folders_parent_id_fkey"
  FOREIGN KEY ("parent_id") REFERENCES "material_folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "material_folder_shares"
  ADD CONSTRAINT "material_folder_shares_folder_id_fkey"
  FOREIGN KEY ("folder_id") REFERENCES "material_folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "material_folder_shares"
  ADD CONSTRAINT "material_folder_shares_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "materials"
  ADD CONSTRAINT "materials_folder_id_fkey"
  FOREIGN KEY ("folder_id") REFERENCES "material_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
