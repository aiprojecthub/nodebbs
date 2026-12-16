-- @version: 3.0.0
-- @scope: core
-- @description: 消息服务同渠道互斥唯一索引与投递日志表 message_logs

-- 1. 修复历史同渠道多条同时启用的冲突记录（仅保留 display_order, id 最靠前的一条）
WITH ranked_enabled AS (
  SELECT "id",
         ROW_NUMBER() OVER (PARTITION BY "channel" ORDER BY "display_order" ASC, "id" ASC) AS rn
  FROM "message_providers"
  WHERE "is_enabled" = true
)
UPDATE "message_providers" mp
SET "is_enabled" = false
FROM ranked_enabled re
WHERE mp."id" = re."id" AND re.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "message_providers_channel_enabled_uidx"
  ON "message_providers" ("channel")
  WHERE "is_enabled" = true;

-- 2. 新建消息投递日志表 message_logs
CREATE TABLE IF NOT EXISTS "message_logs" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "channel" varchar(20) NOT NULL,
  "provider" varchar(50) NOT NULL,
  "template" varchar(100),
  "recipient" varchar(255) NOT NULL,
  "subject" varchar(255),
  "status" varchar(20) NOT NULL,
  "message_id" varchar(255),
  "error_code" varchar(64),
  "error_message" text,
  "duration_ms" integer,
  "scene" varchar(50),
  "user_id" integer
);

CREATE INDEX IF NOT EXISTS "message_logs_channel_idx" ON "message_logs" ("channel");
CREATE INDEX IF NOT EXISTS "message_logs_provider_idx" ON "message_logs" ("provider");
CREATE INDEX IF NOT EXISTS "message_logs_status_idx" ON "message_logs" ("status");
CREATE INDEX IF NOT EXISTS "message_logs_created_at_idx" ON "message_logs" ("created_at");
CREATE INDEX IF NOT EXISTS "message_logs_channel_status_created_idx"
  ON "message_logs" ("channel", "status", "created_at");
