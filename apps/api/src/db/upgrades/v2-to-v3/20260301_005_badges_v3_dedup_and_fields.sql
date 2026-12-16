-- @version: 3.0.0
-- @scope: extension:badges
-- @description: 勋章表新增过期时间与授予原因，清洗历史重复勋章后建唯一索引

DO $$
BEGIN
  IF to_regclass('public.user_badges') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "user_badges"
    ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone,
    ADD COLUMN IF NOT EXISTS "reason" text;

  -- 建唯一索引前自动去重：同一用户同枚勋章仅保留最早获得的一条（MIN(id)）
  WITH duplicates AS (
    SELECT "id",
           ROW_NUMBER() OVER (PARTITION BY "user_id", "badge_id" ORDER BY "id" ASC) AS rn
    FROM "user_badges"
  )
  DELETE FROM "user_badges" ub
  USING duplicates d
  WHERE ub."id" = d."id" AND d.rn > 1;

  CREATE UNIQUE INDEX IF NOT EXISTS "user_badges_user_badge_uniq"
    ON "user_badges" ("user_id", "badge_id");
END $$;
