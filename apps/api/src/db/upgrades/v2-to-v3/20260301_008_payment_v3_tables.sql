-- @version: 3.0.0
-- @scope: extension:payment
-- @description: 支付系统核心表（payment_providers / payment_orders / payment_refunds / payment_webhook_events）

-- 1. 支付渠道配置
CREATE TABLE IF NOT EXISTS "payment_providers" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "provider" varchar(30) NOT NULL UNIQUE,
  "display_name" varchar(100) NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "is_sandbox" boolean NOT NULL DEFAULT false,
  "supported_scenes" text,
  "config_encrypted" text,
  "public_config" text,
  "display_order" integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "payment_providers_provider_idx" ON "payment_providers" ("provider");
CREATE INDEX IF NOT EXISTS "payment_providers_enabled_idx" ON "payment_providers" ("is_enabled");
CREATE INDEX IF NOT EXISTS "payment_providers_display_order_idx" ON "payment_providers" ("display_order");

-- 2. 统一外部支付单
CREATE TABLE IF NOT EXISTS "payment_orders" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "order_no" varchar(64) NOT NULL UNIQUE,
  "user_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
  "provider" varchar(30) NOT NULL,
  "scene" varchar(30) NOT NULL,
  "biz_type" varchar(40) NOT NULL,
  "biz_order_no" varchar(64),
  "subject" varchar(128) NOT NULL,
  "amount" bigint NOT NULL,
  "refunded_amount" bigint NOT NULL DEFAULT 0,
  "fiat_currency" varchar(10) NOT NULL DEFAULT 'CNY',
  "status" varchar(20) NOT NULL DEFAULT 'pending',
  "provider_trade_no" varchar(128),
  "idempotency_key" varchar(128),
  "expires_at" timestamp with time zone NOT NULL,
  "paid_at" timestamp with time zone,
  "fulfilled_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "biz_payload" text,
  "channel_payload" text,
  "client_ip" varchar(45),
  CONSTRAINT "payment_orders_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payment_orders_refunded_valid" CHECK ("refunded_amount" >= 0 AND "refunded_amount" <= "amount")
);
CREATE INDEX IF NOT EXISTS "payment_orders_user_created_idx" ON "payment_orders" ("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "payment_orders_status_expires_idx" ON "payment_orders" ("status", "expires_at");
CREATE INDEX IF NOT EXISTS "payment_orders_biz_idx" ON "payment_orders" ("biz_type", "biz_order_no");
CREATE INDEX IF NOT EXISTS "payment_orders_provider_trade_idx" ON "payment_orders" ("provider", "provider_trade_no");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_orders_idempotency_key_uniq"
  ON "payment_orders" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

-- 3. 原路退款单
CREATE TABLE IF NOT EXISTS "payment_refunds" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "refund_no" varchar(64) NOT NULL UNIQUE,
  "payment_order_id" integer NOT NULL REFERENCES "public"."payment_orders"("id") ON DELETE restrict,
  "amount" bigint NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'pending',
  "provider_refund_no" varchar(128),
  "reason" varchar(200),
  "operator_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
  "idempotency_key" varchar(128),
  "refunded_at" timestamp with time zone,
  "raw_response" text,
  CONSTRAINT "payment_refunds_amount_positive" CHECK ("amount" > 0)
);
CREATE INDEX IF NOT EXISTS "payment_refunds_order_idx" ON "payment_refunds" ("payment_order_id");
CREATE INDEX IF NOT EXISTS "payment_refunds_status_idx" ON "payment_refunds" ("status");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_refunds_idempotency_key_uniq"
  ON "payment_refunds" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

-- 4. 支付回调审计与防重放事件表
CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "provider" varchar(30) NOT NULL,
  "event_id" varchar(128) NOT NULL,
  "event_type" varchar(60),
  "order_no" varchar(64),
  "verified" boolean NOT NULL DEFAULT false,
  "process_status" varchar(20) NOT NULL DEFAULT 'received',
  "error_message" text,
  "raw_headers" text,
  "raw_body" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_webhook_events_provider_event_uniq"
  ON "payment_webhook_events" ("provider", "event_id");
CREATE INDEX IF NOT EXISTS "payment_webhook_events_order_idx" ON "payment_webhook_events" ("order_no");
CREATE INDEX IF NOT EXISTS "payment_webhook_events_created_idx" ON "payment_webhook_events" ("created_at");
