-- @version: 3.0.0
-- @scope: module:forum
-- @description: 论坛模块 v3 表结构升级（楼层唯一性、Q&A、慢速模式、阅读进度、编辑历史、草稿、表情反应）

-- 1. categories 新增私有分类允许角色列表，移除冗余索引
ALTER TABLE "categories"
  ADD COLUMN IF NOT EXISTS "allowed_role_ids" jsonb NOT NULL DEFAULT '[]'::jsonb;
DROP INDEX IF EXISTS "categories_slug_idx";

-- 2. topics 新增字段与 feed 复合索引
ALTER TABLE "topics"
  ADD COLUMN IF NOT EXISTS "highest_post_number" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "pin_scope" varchar(20) NOT NULL DEFAULT 'global',
  ADD COLUMN IF NOT EXISTS "accepted_post_id" integer,
  ADD COLUMN IF NOT EXISTS "solved_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "slow_mode_seconds" integer NOT NULL DEFAULT 0;

-- 将无时区 timestamp 升级为 timestamptz（仅当列仍为 timestamp without time zone 时转换）
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'topics' AND column_name = 'last_post_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE "topics"
      ALTER COLUMN "last_post_at" TYPE timestamp with time zone
      USING "last_post_at" AT TIME ZONE 'UTC';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "topics_feed_idx"
  ON "topics" ("is_deleted", "approval_status", "is_pinned", "last_post_at");
CREATE INDEX IF NOT EXISTS "topics_category_feed_idx"
  ON "topics" ("category_id", "is_deleted", "approval_status", "is_pinned", "last_post_at");

-- 3. posts 时间列转 timestamptz、外键调整为 ON DELETE SET NULL、修复历史重复楼层并建唯一索引
DO $$
DECLARE
  fk_name text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'posts' AND column_name = 'deleted_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE "posts"
      ALTER COLUMN "deleted_at" TYPE timestamp with time zone
      USING "deleted_at" AT TIME ZONE 'UTC';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'posts' AND column_name = 'edited_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE "posts"
      ALTER COLUMN "edited_at" TYPE timestamp with time zone
      USING "edited_at" AT TIME ZONE 'UTC';
  END IF;

  -- reply_to_post_id 外键统一升级为 ON DELETE SET NULL（循环仅清理非 SET NULL 的旧约束，循环外再幂等补建）
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.posts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'reply_to_post_id'
      AND con.confdeltype <> 'n'
  LOOP
    EXECUTE format('ALTER TABLE "posts" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.posts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'reply_to_post_id'
      AND con.confdeltype = 'n'
  ) THEN
    ALTER TABLE "posts"
      ADD CONSTRAINT "posts_reply_to_post_id_posts_id_fk"
      FOREIGN KEY ("reply_to_post_id") REFERENCES "public"."posts"("id") ON DELETE set null;
  END IF;

  -- deleted_by 外键统一升级为 ON DELETE SET NULL
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.posts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'deleted_by'
      AND con.confdeltype <> 'n'
  LOOP
    EXECUTE format('ALTER TABLE "posts" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.posts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'deleted_by'
      AND con.confdeltype = 'n'
  ) THEN
    ALTER TABLE "posts"
      ADD CONSTRAINT "posts_deleted_by_users_id_fk"
      FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null;
  END IF;
END $$;

-- 若老库存在历史重复的 (topic_id, post_number)，仅对受影响的话题按 created_at, id 重排楼层号
DO $$
BEGIN
  IF to_regclass('public.posts_topic_post_number_uidx') IS NULL AND EXISTS (
    SELECT 1 FROM "posts" GROUP BY "topic_id", "post_number" HAVING count(*) > 1
  ) THEN
    WITH dup_topics AS (
      SELECT DISTINCT "topic_id" FROM "posts"
      GROUP BY "topic_id", "post_number" HAVING count(*) > 1
    ),
    ranked AS (
      SELECT p."id",
             ROW_NUMBER() OVER (PARTITION BY p."topic_id" ORDER BY p."post_number" ASC, p."created_at" ASC, p."id" ASC) AS new_num
      FROM "posts" p
      JOIN dup_topics dt ON dt."topic_id" = p."topic_id"
    )
    UPDATE "posts" p
    SET "post_number" = r.new_num
    FROM ranked r
    WHERE p."id" = r."id" AND p."post_number" <> r.new_num;
  END IF;
END $$;

-- 回填存量话题的 highest_post_number（取当前值与最大楼层号的较大值）
UPDATE "topics" t
SET "highest_post_number" = GREATEST(
  t."highest_post_number",
  COALESCE((SELECT MAX(p."post_number") FROM "posts" p WHERE p."topic_id" = t."id"), 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "posts_topic_post_number_uidx"
  ON "posts" ("topic_id", "post_number");
CREATE INDEX IF NOT EXISTS "posts_topic_user_idx"
  ON "posts" ("topic_id", "user_id", "post_number");

-- 4. tags 移除冗余索引 & subscriptions 新增 level
DROP INDEX IF EXISTS "tags_slug_idx";
DROP INDEX IF EXISTS "tags_name_idx";

ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "level" varchar(20) NOT NULL DEFAULT 'watching';

-- 5. 新建 topic_user_reads（用户阅读进度）
CREATE TABLE IF NOT EXISTS "topic_user_reads" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "topic_id" integer NOT NULL REFERENCES "public"."topics"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "last_read_post_number" integer NOT NULL DEFAULT 1,
  "last_read_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "topic_user_reads_topic_user_uidx"
  ON "topic_user_reads" ("topic_id", "user_id");
CREATE INDEX IF NOT EXISTS "topic_user_reads_user_idx"
  ON "topic_user_reads" ("user_id");

-- 6. 新建 post_revisions（帖子编辑历史）
CREATE TABLE IF NOT EXISTS "post_revisions" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "post_id" integer NOT NULL REFERENCES "public"."posts"("id") ON DELETE cascade,
  "topic_id" integer NOT NULL REFERENCES "public"."topics"("id") ON DELETE cascade,
  "editor_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
  "version" integer NOT NULL,
  "previous_title" varchar(255),
  "new_title" varchar(255),
  "previous_content" text NOT NULL,
  "new_content" text NOT NULL,
  "reason" varchar(255)
);
CREATE INDEX IF NOT EXISTS "post_revisions_post_version_idx"
  ON "post_revisions" ("post_id", "version");
CREATE INDEX IF NOT EXISTS "post_revisions_topic_idx"
  ON "post_revisions" ("topic_id");

-- 7. 新建 topic_drafts（服务端草稿自动保存）
CREATE TABLE IF NOT EXISTS "topic_drafts" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "draft_key" varchar(100) NOT NULL,
  "draft_type" varchar(20) NOT NULL DEFAULT 'topic',
  "topic_id" integer REFERENCES "public"."topics"("id") ON DELETE cascade,
  "title" varchar(255),
  "content" text NOT NULL DEFAULT '',
  "category_id" integer,
  "tags" jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS "topic_drafts_user_key_uidx"
  ON "topic_drafts" ("user_id", "draft_key");
CREATE INDEX IF NOT EXISTS "topic_drafts_user_idx"
  ON "topic_drafts" ("user_id");

-- 8. 新建 post_reactions（多态 Emoji 表情反应）
CREATE TABLE IF NOT EXISTS "post_reactions" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "post_id" integer NOT NULL REFERENCES "public"."posts"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "emoji" varchar(16) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "post_reactions_post_user_emoji_uidx"
  ON "post_reactions" ("post_id", "user_id", "emoji");
CREATE INDEX IF NOT EXISTS "post_reactions_post_idx"
  ON "post_reactions" ("post_id");
