-- @version: 3.1.0
-- @scope: core
-- @description: 修复早期库 notifications_user_dedupe_idx 非唯一索引问题并补齐触发人索引

-- 1. 若旧索引缺失或仍为非唯一索引，先幂等去重再重建为部分唯一索引
DO $$
DECLARE
  is_unique boolean;
BEGIN
  SELECT i.indisunique INTO is_unique
  FROM pg_class c
  JOIN pg_index i ON i.indexrelid = c.oid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema()
    AND c.relname = 'notifications_user_dedupe_idx';

  IF is_unique IS DISTINCT FROM true THEN
    DELETE FROM notifications a
    USING notifications b
    WHERE a.dedupe_key IS NOT NULL
      AND a.user_id = b.user_id
      AND a.dedupe_key = b.dedupe_key
      AND a.id < b.id;

    DROP INDEX IF EXISTS notifications_user_dedupe_idx;

    CREATE UNIQUE INDEX notifications_user_dedupe_idx
      ON notifications (user_id, dedupe_key)
      WHERE dedupe_key IS NOT NULL;
  END IF;
END $$;

-- 2. 补齐触发人部分索引（兼容早期版本 20261217_001 未建该索引的库）
CREATE INDEX IF NOT EXISTS notifications_triggered_by_user_idx
  ON notifications (triggered_by_user_id)
  WHERE triggered_by_user_id IS NOT NULL;
