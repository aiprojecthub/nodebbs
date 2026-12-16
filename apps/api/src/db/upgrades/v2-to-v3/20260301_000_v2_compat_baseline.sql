-- @version: 2.4.1
-- @scope: core
-- @description: 兼容 v2.0+ 老版本存量库的前置幂等补齐（合并 0006~0012、moderation_logs->oplogs 重命名及 v2.1 投票/抽奖表）

-- 1. users 手机号、IP 与注销字段（兼容 0006 / 0007 / 0008）
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "phone" varchar(20),
  ADD COLUMN IF NOT EXISTS "is_phone_verified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "registration_ip" varchar(45),
  ADD COLUMN IF NOT EXISTS "last_login_ip" varchar(45),
  ADD COLUMN IF NOT EXISTS "deletion_requested_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "deletion_reason" text;

ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;

CREATE INDEX IF NOT EXISTS "users_phone_idx" ON "users" USING btree ("phone");

-- 补齐 users.phone 唯一约束（仅当尚无唯一约束/唯一索引且不存在重复非空手机号时创建）
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.users'::regclass
      AND con.contype = 'u'
      AND att.attname = 'phone'
  ) AND NOT EXISTS (
    SELECT 1 FROM "users"
    WHERE "phone" IS NOT NULL
    GROUP BY "phone"
    HAVING count(*) > 1
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_phone_unique" UNIQUE ("phone");
  END IF;
END $$;

-- 2. moderation_logs -> oplogs 重命名（v2.0~v2.2 升级至 v2.3+）及字段补齐（兼容 0009）
DO $$
BEGIN
  IF to_regclass('public.moderation_logs') IS NOT NULL AND to_regclass('public.oplogs') IS NULL THEN
    ALTER TABLE "moderation_logs" RENAME TO "oplogs";
  END IF;

  IF to_regclass('public.oplogs') IS NOT NULL THEN
    ALTER TABLE "oplogs" ALTER COLUMN "action" SET DATA TYPE varchar(50);
    ALTER TABLE "oplogs"
      ADD COLUMN IF NOT EXISTS "ip" varchar(45),
      ADD COLUMN IF NOT EXISTS "target_label" varchar(255);
    CREATE INDEX IF NOT EXISTS "oplogs_action_idx" ON "oplogs" ("action");
    CREATE INDEX IF NOT EXISTS "oplogs_target_type_idx" ON "oplogs" ("target_type");
    CREATE INDEX IF NOT EXISTS "oplogs_target_id_idx" ON "oplogs" ("target_id");
    CREATE INDEX IF NOT EXISTS "oplogs_moderator_idx" ON "oplogs" ("moderator_id");
    CREATE INDEX IF NOT EXISTS "oplogs_created_at_idx" ON "oplogs" ("created_at");
  END IF;
END $$;

-- 3. 通用内容审核队列表 moderation_items（兼容 0010）
CREATE TABLE IF NOT EXISTS "moderation_items" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "target_type" varchar(40) NOT NULL,
  "target_id" integer NOT NULL,
  "field" varchar(40),
  "submitted_by" integer,
  "status" varchar(20) DEFAULT 'pending' NOT NULL,
  "payload" jsonb,
  "snapshot" jsonb,
  "reason" text,
  "reviewed_by" integer,
  "reviewed_at" timestamp with time zone,
  CONSTRAINT "moderation_items_submitted_by_users_id_fk"
    FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "moderation_items_reviewed_by_users_id_fk"
    FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
CREATE INDEX IF NOT EXISTS "moderation_items_status_idx" ON "moderation_items" ("status");
CREATE INDEX IF NOT EXISTS "moderation_items_target_idx" ON "moderation_items" ("target_type", "target_id");
CREATE INDEX IF NOT EXISTS "moderation_items_submitted_by_idx" ON "moderation_items" ("submitted_by");
CREATE INDEX IF NOT EXISTS "moderation_items_created_at_idx" ON "moderation_items" ("created_at");

-- 4. accounts(user_id, provider) 唯一索引（兼容 0011；重复检测已由 preflight 拦截）
CREATE UNIQUE INDEX IF NOT EXISTS "accounts_user_provider_unique"
  ON "accounts" USING btree ("user_id", "provider");

-- 5. v2.1 论坛投票与抽奖 6 张表 + v2.4 话题附件 3 张表（仅在存在 topics 表时创建）
DO $$
BEGIN
  IF to_regclass('public.topics') IS NOT NULL THEN
    -- 投票三张表
    CREATE TABLE IF NOT EXISTS "polls" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "topic_id" integer REFERENCES "public"."topics"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
      "question" text NOT NULL,
      "selection_type" varchar(20) NOT NULL,
      "max_choices" integer,
      "is_anonymous" boolean NOT NULL DEFAULT false,
      "closed_at" timestamp with time zone,
      "total_voters" integer NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS "polls_topic_idx" ON "polls" ("topic_id");
    CREATE INDEX IF NOT EXISTS "polls_user_idx" ON "polls" ("user_id");

    CREATE TABLE IF NOT EXISTS "poll_options" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "poll_id" integer NOT NULL REFERENCES "public"."polls"("id") ON DELETE cascade,
      "text" text NOT NULL,
      "display_order" integer NOT NULL,
      "vote_count" integer NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "poll_options_poll_order_idx" ON "poll_options" ("poll_id", "display_order");

    CREATE TABLE IF NOT EXISTS "poll_votes" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "poll_id" integer NOT NULL REFERENCES "public"."polls"("id") ON DELETE cascade,
      "option_id" integer NOT NULL REFERENCES "public"."poll_options"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "poll_votes_poll_user_option_idx" ON "poll_votes" ("poll_id", "user_id", "option_id");
    CREATE INDEX IF NOT EXISTS "poll_votes_poll_option_idx" ON "poll_votes" ("poll_id", "option_id");

    -- 抽奖三张表
    CREATE TABLE IF NOT EXISTS "lotteries" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "topic_id" integer REFERENCES "public"."topics"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
      "title" text NOT NULL,
      "description" text,
      "winners_count" integer NOT NULL,
      "points_per_winner" integer NOT NULL DEFAULT 0,
      "prize_description" text,
      "prize_items" jsonb,
      "min_account_days" integer NOT NULL DEFAULT 0,
      "require_reply" boolean NOT NULL DEFAULT false,
      "draw_at" timestamp with time zone NOT NULL,
      "drawn_at" timestamp with time zone,
      "status" varchar(20) NOT NULL DEFAULT 'pending',
      "participants_count" integer NOT NULL DEFAULT 0,
      "frozen_points" integer NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS "lotteries_topic_idx" ON "lotteries" ("topic_id");
    CREATE INDEX IF NOT EXISTS "lotteries_user_idx" ON "lotteries" ("user_id");
    CREATE INDEX IF NOT EXISTS "lotteries_status_drawat_idx" ON "lotteries" ("status", "draw_at");

    CREATE TABLE IF NOT EXISTS "lottery_participants" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "lottery_id" integer NOT NULL REFERENCES "public"."lotteries"("id") ON DELETE cascade,
      "user_id" integer NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
      "is_winner" boolean NOT NULL DEFAULT false,
      "prize_item" text
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "lottery_participants_lottery_user_idx" ON "lottery_participants" ("lottery_id", "user_id");
    CREATE INDEX IF NOT EXISTS "lottery_participants_winner_idx" ON "lottery_participants" ("lottery_id", "is_winner");

    CREATE TABLE IF NOT EXISTS "lottery_ledger_refs" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
      "created_at" timestamp with time zone DEFAULT now(),
      "updated_at" timestamp with time zone DEFAULT now(),
      "lottery_id" integer NOT NULL REFERENCES "public"."lotteries"("id") ON DELETE cascade,
      "reference_type" varchar(20) NOT NULL,
      "reference_id" varchar(100) NOT NULL,
      "user_id" integer NOT NULL REFERENCES "public"."users"("id"),
      "amount" integer NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "lottery_ledger_refs_type_ref_idx" ON "lottery_ledger_refs" ("reference_type", "reference_id");
    CREATE INDEX IF NOT EXISTS "lottery_ledger_refs_lottery_idx" ON "lottery_ledger_refs" ("lottery_id");

    -- 话题附件三张表（兼容 0012）
    IF to_regclass('public.files') IS NOT NULL THEN
      CREATE TABLE IF NOT EXISTS "topic_attachments" (
        "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
        "created_at" timestamp with time zone DEFAULT now(),
        "updated_at" timestamp with time zone DEFAULT now(),
        "topic_id" integer,
        "user_id" integer NOT NULL,
        "title" varchar(255),
        "description" text,
        "policy" varchar(20) DEFAULT 'none' NOT NULL,
        "points_cost" integer DEFAULT 0 NOT NULL,
        "allowed_role_ids" jsonb,
        CONSTRAINT "topic_attachments_topic_id_topics_id_fk"
          FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action,
        CONSTRAINT "topic_attachments_user_id_users_id_fk"
          FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
      );
      CREATE INDEX IF NOT EXISTS "topic_attachments_topic_idx" ON "topic_attachments" ("topic_id");
      CREATE INDEX IF NOT EXISTS "topic_attachments_user_idx" ON "topic_attachments" ("user_id");

      CREATE TABLE IF NOT EXISTS "topic_attachment_files" (
        "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
        "created_at" timestamp with time zone DEFAULT now(),
        "updated_at" timestamp with time zone DEFAULT now(),
        "attachment_id" integer NOT NULL,
        "file_id" integer NOT NULL,
        "display_order" integer DEFAULT 0 NOT NULL,
        "download_count" integer DEFAULT 0 NOT NULL,
        CONSTRAINT "topic_attachment_files_attachment_id_topic_attachments_id_fk"
          FOREIGN KEY ("attachment_id") REFERENCES "public"."topic_attachments"("id") ON DELETE cascade ON UPDATE no action,
        CONSTRAINT "topic_attachment_files_file_id_files_id_fk"
          FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action
      );
      CREATE INDEX IF NOT EXISTS "topic_attachment_files_attachment_idx" ON "topic_attachment_files" ("attachment_id");
      CREATE UNIQUE INDEX IF NOT EXISTS "topic_attachment_files_file_idx" ON "topic_attachment_files" ("file_id");

      CREATE TABLE IF NOT EXISTS "attachment_purchases" (
        "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
        "created_at" timestamp with time zone DEFAULT now(),
        "updated_at" timestamp with time zone DEFAULT now(),
        "attachment_id" integer NOT NULL,
        "user_id" integer NOT NULL,
        "amount_paid" integer NOT NULL,
        CONSTRAINT "attachment_purchases_attachment_id_topic_attachments_id_fk"
          FOREIGN KEY ("attachment_id") REFERENCES "public"."topic_attachments"("id") ON DELETE cascade ON UPDATE no action,
        CONSTRAINT "attachment_purchases_user_id_users_id_fk"
          FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "attachment_purchases_att_user_idx" ON "attachment_purchases" ("attachment_id", "user_id");
      CREATE INDEX IF NOT EXISTS "attachment_purchases_user_idx" ON "attachment_purchases" ("user_id");
    END IF;
  END IF;
END $$;
