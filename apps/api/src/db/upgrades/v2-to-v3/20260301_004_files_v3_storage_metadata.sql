-- @version: 3.0.0
-- @scope: core
-- @description: files 表新增 storage_key/visibility、收紧 provider 非空、升级 size 为 bigint 并建立唯一索引

-- 1. 新增可空列以便先回填存量数据
ALTER TABLE "files"
  ADD COLUMN IF NOT EXISTS "storage_key" varchar(500),
  ADD COLUMN IF NOT EXISTS "visibility" varchar(20) NOT NULL DEFAULT 'public';

-- 2. 回填存量数据
UPDATE "files"
SET "provider" = 'local'
WHERE "provider" IS NULL OR "provider" = '';

UPDATE "files"
SET "storage_key" = "category" || '/' || "filename"
WHERE "storage_key" IS NULL OR "storage_key" = '';

UPDATE "files"
SET "visibility" = 'private'
WHERE "category" = 'attachments' AND "visibility" <> 'private';

-- 3. 收紧列约束并将 size 升级为 bigint
ALTER TABLE "files"
  ALTER COLUMN "storage_key" SET NOT NULL,
  ALTER COLUMN "provider" SET DEFAULT 'local',
  ALTER COLUMN "provider" SET NOT NULL,
  ALTER COLUMN "size" TYPE bigint;

-- 4. 安全清理历史上可能重复登记的 (provider, storage_key) 行：
--    若存在 topic_attachment_files 表，优先保留已被附件引用的行，绝不静默级联删除有效附件关联
DO $$
BEGIN
  IF to_regclass('public.topic_attachment_files') IS NOT NULL THEN
    WITH ranked AS (
      SELECT f."id",
             ROW_NUMBER() OVER (
               PARTITION BY f."provider", f."storage_key"
               ORDER BY (EXISTS (SELECT 1 FROM "topic_attachment_files" taf WHERE taf."file_id" = f."id")) DESC, f."id" ASC
             ) AS rn
      FROM "files" f
    )
    DELETE FROM "files" f
    USING ranked r
    WHERE f."id" = r."id"
      AND r.rn > 1
      AND NOT EXISTS (SELECT 1 FROM "topic_attachment_files" taf WHERE taf."file_id" = f."id");
  ELSE
    WITH ranked AS (
      SELECT "id",
             ROW_NUMBER() OVER (PARTITION BY "provider", "storage_key" ORDER BY "id" ASC) AS rn
      FROM "files"
    )
    DELETE FROM "files" f
    USING ranked r
    WHERE f."id" = r."id" AND r.rn > 1;
  END IF;
END $$;

-- 5. 补充 provider 索引与防重放唯一索引
CREATE INDEX IF NOT EXISTS "files_provider_idx" ON "files" ("provider");
CREATE UNIQUE INDEX IF NOT EXISTS "files_provider_storage_key_uidx"
  ON "files" ("provider", "storage_key");
