-- @version: 3.0.0
-- @scope: extension:shop
-- @description: 商城系统 v3 升级（价格 bigint、非负与外键约束、商城订单快照表 shop_orders）

-- 1. shop_items 价格升级为 bigint，兜底清洗异常负值后加 CHECK 与 currency_code 外键
DO $$
BEGIN
  IF to_regclass('public.shop_items') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "shop_items" ALTER COLUMN "price" TYPE bigint;

  UPDATE "shop_items" SET "price" = 0 WHERE "price" < 0;
  UPDATE "shop_items" SET "stock" = 0 WHERE "stock" IS NOT NULL AND "stock" < 0;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shop_items'::regclass
      AND conname = 'shop_items_price_non_negative'
  ) THEN
    ALTER TABLE "shop_items"
      ADD CONSTRAINT "shop_items_price_non_negative" CHECK ("price" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shop_items'::regclass
      AND conname = 'shop_items_stock_non_negative'
  ) THEN
    ALTER TABLE "shop_items"
      ADD CONSTRAINT "shop_items_stock_non_negative"
      CHECK ("stock" IS NULL OR "stock" >= 0);
  END IF;

  IF to_regclass('public.sys_currencies') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint con
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
      WHERE con.conrelid = 'public.shop_items'::regclass
        AND con.contype = 'f'
        AND att.attname = 'currency_code'
    )
    AND NOT EXISTS (
      SELECT 1 FROM "shop_items" si
      LEFT JOIN "sys_currencies" sc ON sc."code" = si."currency_code"
      WHERE sc."code" IS NULL
    )
  THEN
    ALTER TABLE "shop_items"
      ADD CONSTRAINT "shop_items_currency_code_sys_currencies_code_fk"
      FOREIGN KEY ("currency_code") REFERENCES "public"."sys_currencies"("code") ON DELETE restrict;
  END IF;
END $$;

-- 2. user_items 与 user_item_logs：数量非负约束 + item_id 外键改 ON DELETE RESTRICT
DO $$
DECLARE
  fk_name text;
BEGIN
  IF to_regclass('public.user_items') IS NULL THEN
    RETURN;
  END IF;

  UPDATE "user_items" SET "quantity" = 0 WHERE "quantity" < 0;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_items'::regclass
      AND conname = 'user_items_quantity_non_negative'
  ) THEN
    ALTER TABLE "user_items"
      ADD CONSTRAINT "user_items_quantity_non_negative" CHECK ("quantity" >= 0);
  END IF;

  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.user_items'::regclass
      AND con.contype = 'f'
      AND att.attname = 'item_id'
      AND con.confdeltype <> 'r'
  LOOP
    EXECUTE format('ALTER TABLE "user_items" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.user_items'::regclass
      AND con.contype = 'f'
      AND att.attname = 'item_id'
      AND con.confdeltype = 'r'
  ) THEN
    ALTER TABLE "user_items"
      ADD CONSTRAINT "user_items_item_id_shop_items_id_fk"
      FOREIGN KEY ("item_id") REFERENCES "public"."shop_items"("id") ON DELETE restrict;
  END IF;

  IF to_regclass('public.user_item_logs') IS NOT NULL THEN
    FOR fk_name IN
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
      WHERE con.conrelid = 'public.user_item_logs'::regclass
        AND con.contype = 'f'
        AND att.attname = 'item_id'
        AND con.confdeltype <> 'r'
    LOOP
      EXECUTE format('ALTER TABLE "user_item_logs" DROP CONSTRAINT %I', fk_name);
    END LOOP;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint con
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
      WHERE con.conrelid = 'public.user_item_logs'::regclass
        AND con.contype = 'f'
        AND att.attname = 'item_id'
        AND con.confdeltype = 'r'
    ) THEN
      ALTER TABLE "user_item_logs"
        ADD CONSTRAINT "user_item_logs_item_id_shop_items_id_fk"
        FOREIGN KEY ("item_id") REFERENCES "public"."shop_items"("id") ON DELETE restrict;
    END IF;
  END IF;
END $$;

-- 3. 新建商城订单表 shop_orders（依赖 shop_items 与 sys_currencies）
DO $$
BEGIN
  IF to_regclass('public.shop_items') IS NULL OR to_regclass('public.sys_currencies') IS NULL THEN
    RETURN;
  END IF;

  CREATE TABLE IF NOT EXISTS "shop_orders" (
    "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
    "created_at" timestamp with time zone DEFAULT now(),
    "updated_at" timestamp with time zone DEFAULT now(),
    "order_no" varchar(64) NOT NULL UNIQUE,
    "buyer_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
    "recipient_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
    "order_type" varchar(20) NOT NULL DEFAULT 'purchase',
    "item_id" integer NOT NULL REFERENCES "public"."shop_items"("id") ON DELETE restrict,
    "item_snapshot" text NOT NULL,
    "quantity" integer NOT NULL DEFAULT 1,
    "unit_price" bigint NOT NULL,
    "total_amount" bigint NOT NULL,
    "currency_code" varchar(20) NOT NULL DEFAULT 'credits' REFERENCES "public"."sys_currencies"("code") ON DELETE restrict,
    "payment_channel" varchar(30) NOT NULL DEFAULT 'ledger',
    "payment_order_no" varchar(64),
    "ledger_transaction_id" integer REFERENCES "public"."sys_transactions"("id") ON DELETE set null,
    "idempotency_key" varchar(128),
    "status" varchar(20) NOT NULL DEFAULT 'fulfilled',
    "gift_message" varchar(200),
    "fulfilled_at" timestamp with time zone,
    "refunded_at" timestamp with time zone,
    "metadata" text,
    CONSTRAINT "shop_orders_quantity_positive" CHECK ("quantity" > 0),
    CONSTRAINT "shop_orders_unit_price_non_negative" CHECK ("unit_price" >= 0),
    CONSTRAINT "shop_orders_total_amount_non_negative" CHECK ("total_amount" >= 0)
  );

  CREATE INDEX IF NOT EXISTS "shop_orders_buyer_idx" ON "shop_orders" ("buyer_user_id", "created_at");
  CREATE INDEX IF NOT EXISTS "shop_orders_recipient_idx" ON "shop_orders" ("recipient_user_id");
  CREATE INDEX IF NOT EXISTS "shop_orders_item_idx" ON "shop_orders" ("item_id");
  CREATE INDEX IF NOT EXISTS "shop_orders_status_idx" ON "shop_orders" ("status");
  CREATE INDEX IF NOT EXISTS "shop_orders_payment_no_idx" ON "shop_orders" ("payment_order_no");
  CREATE UNIQUE INDEX IF NOT EXISTS "shop_orders_idempotency_key_uniq"
    ON "shop_orders" ("idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
END $$;
