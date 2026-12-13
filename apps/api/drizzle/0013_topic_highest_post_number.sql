-- 为 topics 表增加单调递增的 highest_post_number 字段，防止彻底删除末楼后新回复复用旧楼层号。
-- 手写迁移，幂等安全，可重复执行。
ALTER TABLE "topics"
  ADD COLUMN IF NOT EXISTS "highest_post_number" integer DEFAULT 1 NOT NULL;

-- 回填存量话题的 highest_post_number（取当前值与现有最大楼层号的较大值）
UPDATE "topics" t
SET "highest_post_number" = GREATEST(
  t."highest_post_number",
  COALESCE(
    (SELECT MAX(p."post_number") FROM "posts" p WHERE p."topic_id" = t."id"),
    1
  )
);
