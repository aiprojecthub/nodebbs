-- @version: 3.0.0
-- @scope: extension:rewards
-- @description: 通用化打赏表 post_rewards（解除对 posts 表外键，新增 target_type）

DO $$
DECLARE
  fk_name text;
BEGIN
  IF to_regclass('public.post_rewards') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "post_rewards"
    ADD COLUMN IF NOT EXISTS "target_type" varchar(30) NOT NULL DEFAULT 'post';

  -- 动态卸载历史 post_id -> posts(id) 外键，以便支持跨业务模块打赏目标
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.post_rewards'::regclass
      AND con.contype = 'f'
      AND att.attname = 'post_id'
  LOOP
    EXECUTE format('ALTER TABLE "post_rewards" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  CREATE INDEX IF NOT EXISTS "post_rewards_target_idx"
    ON "post_rewards" ("target_type", "post_id");
END $$;
