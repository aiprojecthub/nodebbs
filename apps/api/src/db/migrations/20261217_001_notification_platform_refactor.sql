-- @version: 3.0.0
-- @scope: core
-- @description: 站内通知平台化重构（新增通用列、metadata 转 jsonb、修复外键级联、回填底座历史数据、重构复合与部分唯一索引）

-- 1. Expand：新增通用平台化字段（保留历史 topic_id / post_id 列用于平滑过渡）
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS category varchar(30) NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS target_type varchar(30),
  ADD COLUMN IF NOT EXISTS target_id integer,
  ADD COLUMN IF NOT EXISTS action_url varchar(500),
  ADD COLUMN IF NOT EXISTS dedupe_key varchar(120),
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

-- 2. 将 metadata 从 text 安全升级为 jsonb（幂等，仅保留 object，非 object 或脏 JSON 自动回退为 NULL）
DO $$
DECLARE
  col_type text;
BEGIN
  SELECT data_type
    INTO col_type
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'notifications'
     AND column_name = 'metadata';

  IF col_type IN ('text', 'character varying') THEN
    CREATE OR REPLACE FUNCTION pg_temp.try_parse_jsonb_object(val text)
    RETURNS jsonb
    LANGUAGE plpgsql
    AS $fn$
    DECLARE
      parsed jsonb;
    BEGIN
      IF val IS NULL OR btrim(val) = '' THEN
        RETURN NULL;
      END IF;
      parsed := val::jsonb;
      IF jsonb_typeof(parsed) <> 'object' THEN
        RETURN NULL;
      END IF;
      RETURN parsed;
    EXCEPTION WHEN others THEN
      RETURN NULL;
    END;
    $fn$;

    ALTER TABLE notifications
      ALTER COLUMN metadata TYPE jsonb
      USING pg_temp.try_parse_jsonb_object(metadata);
  ELSIF col_type = 'jsonb' THEN
    -- 幂等兜底：清理非 object 类型的历史 jsonb（如 'null' / '[]' / 标量）
    UPDATE notifications
       SET metadata = NULL
     WHERE metadata IS NOT NULL
       AND jsonb_typeof(metadata) <> 'object';
  END IF;
END $$;

-- 3. 修复 triggered_by_user_id 外键：从 ON DELETE CASCADE 改为 ON DELETE SET NULL
DO $$
DECLARE
  fk_rec record;
BEGIN
  FOR fk_rec IN
    SELECT tc.constraint_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
       AND tc.table_schema = kcu.table_schema
       AND tc.table_name = kcu.table_name
     WHERE tc.table_schema = 'public'
       AND tc.table_name = 'notifications'
       AND tc.constraint_type = 'FOREIGN KEY'
       AND kcu.column_name = 'triggered_by_user_id'
  LOOP
    EXECUTE format('ALTER TABLE notifications DROP CONSTRAINT IF EXISTS %I', fk_rec.constraint_name);
  END LOOP;

  ALTER TABLE notifications
    DROP CONSTRAINT IF EXISTS notifications_triggered_by_user_id_users_id_fk;

  ALTER TABLE notifications
    ADD CONSTRAINT notifications_triggered_by_user_id_users_id_fk
    FOREIGN KEY (triggered_by_user_id)
    REFERENCES users(id)
    ON DELETE SET NULL;
END $$;

-- 4. Backfill（底座通用）：回填底座自有通知类型的 target_type/target_id 与历史已读时间
--    业务模块与扩展专有类型的回填由对应 @scope 迁移脚本独立完成，保持核心层零业务耦合。
UPDATE notifications
SET
  target_type = COALESCE(
    target_type,
    CASE
      WHEN type IN ('report_resolved', 'report_dismissed') AND (metadata ? 'reportId') THEN 'report'
      WHEN type IN ('moderation_approved', 'moderation_rejected') AND (metadata ? 'moderationItemId') THEN 'moderation'
      ELSE NULL
    END
  ),
  target_id = COALESCE(
    target_id,
    CASE
      WHEN type IN ('report_resolved', 'report_dismissed')
        AND (metadata->>'reportId') ~ '^[1-9][0-9]{0,9}$'
        AND (metadata->>'reportId')::bigint <= 2147483647
      THEN (metadata->>'reportId')::integer
      WHEN type IN ('moderation_approved', 'moderation_rejected')
        AND (metadata->>'moderationItemId') ~ '^[1-9][0-9]{0,9}$'
        AND (metadata->>'moderationItemId')::bigint <= 2147483647
      THEN (metadata->>'moderationItemId')::integer
      ELSE NULL
    END
  )
WHERE metadata IS NOT NULL
  AND jsonb_typeof(metadata) = 'object'
  AND (target_type IS NULL OR target_id IS NULL)
  AND type IN ('report_resolved', 'report_dismissed', 'moderation_approved', 'moderation_rejected');

UPDATE notifications
SET read_at = COALESCE(read_at, updated_at, created_at)
WHERE is_read = true
  AND read_at IS NULL;

-- 5. 重建索引：移除低效单列索引，建立复合索引、部分索引与部分唯一索引
DROP INDEX IF EXISTS notifications_user_idx;
DROP INDEX IF EXISTS notifications_is_read_idx;
DROP INDEX IF EXISTS notifications_created_at_idx;

-- 幂等清理可能重复的 (user_id, dedupe_key) 记录（保留最新一条），确保唯一索引创建成功
DELETE FROM notifications a
USING notifications b
WHERE a.dedupe_key IS NOT NULL
  AND a.user_id = b.user_id
  AND a.dedupe_key = b.dedupe_key
  AND a.id < b.id;

DROP INDEX IF EXISTS notifications_user_dedupe_idx;

CREATE INDEX IF NOT EXISTS notifications_user_created_id_idx
  ON notifications (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS notifications_user_category_created_idx
  ON notifications (user_id, category, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON notifications (user_id)
  WHERE is_read = false;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_user_dedupe_idx
  ON notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_cleanup_idx
  ON notifications (created_at)
  WHERE is_read = true;

CREATE INDEX IF NOT EXISTS notifications_triggered_by_user_idx
  ON notifications (triggered_by_user_id)
  WHERE triggered_by_user_id IS NOT NULL;
