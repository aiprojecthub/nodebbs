-- @version: 3.0.0
-- @scope: extension:ledger
-- @description: 账本系统 v3 升级（冻结余额、幂等键、流水外键留存、法币充值套餐表）

-- 1. sys_currencies 新增 kind 与精度范围约束（仅在已存在 ledger 基础表时升级）
DO $$
BEGIN
  IF to_regclass('public.sys_currencies') IS NOT NULL THEN
    ALTER TABLE "sys_currencies"
      ADD COLUMN IF NOT EXISTS "kind" varchar(30) NOT NULL DEFAULT 'virtual_points';

    UPDATE "sys_currencies"
    SET "precision" = LEAST(GREATEST("precision", 0), 8)
    WHERE "precision" < 0 OR "precision" > 8;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.sys_currencies'::regclass
        AND conname = 'sys_currencies_precision_range'
    ) THEN
      ALTER TABLE "sys_currencies"
        ADD CONSTRAINT "sys_currencies_precision_range"
        CHECK ("precision" >= 0 AND "precision" <= 8);
    END IF;
  END IF;
END $$;

-- 2. sys_accounts 新增 frozen_balance、非负约束，并将 currency_code 外键改为 ON DELETE RESTRICT
DO $$
DECLARE
  fk_name text;
BEGIN
  IF to_regclass('public.sys_accounts') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "sys_accounts"
    ADD COLUMN IF NOT EXISTS "frozen_balance" bigint NOT NULL DEFAULT 0;

  UPDATE "sys_accounts" SET "frozen_balance" = 0 WHERE "frozen_balance" < 0;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sys_accounts'::regclass
      AND conname = 'sys_accounts_frozen_non_negative'
  ) THEN
    ALTER TABLE "sys_accounts"
      ADD CONSTRAINT "sys_accounts_frozen_non_negative"
      CHECK ("frozen_balance" >= 0);
  END IF;

  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_accounts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'currency_code'
      AND con.confdeltype <> 'r'
  LOOP
    EXECUTE format('ALTER TABLE "sys_accounts" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_accounts'::regclass
      AND con.contype = 'f'
      AND att.attname = 'currency_code'
      AND con.confdeltype = 'r'
  ) THEN
    ALTER TABLE "sys_accounts"
      ADD CONSTRAINT "sys_accounts_currency_code_sys_currencies_code_fk"
      FOREIGN KEY ("currency_code") REFERENCES "public"."sys_currencies"("code") ON DELETE restrict;
  END IF;
END $$;

-- 3. sys_transactions 支持用户/账户删除留存审计流水，新增冻结余额、方向、幂等键与关联父流水
DO $$
DECLARE
  fk_name text;
BEGIN
  IF to_regclass('public.sys_transactions') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "sys_transactions"
    ALTER COLUMN "user_id" DROP NOT NULL,
    ALTER COLUMN "account_id" DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS "frozen_balance_after" bigint,
    ADD COLUMN IF NOT EXISTS "direction" varchar(20),
    ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128),
    ADD COLUMN IF NOT EXISTS "parent_transaction_id" integer;
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'user_id'
      AND con.confdeltype <> 'n'
  LOOP
    EXECUTE format('ALTER TABLE "sys_transactions" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'user_id'
      AND con.confdeltype = 'n'
  ) THEN
    ALTER TABLE "sys_transactions"
      ADD CONSTRAINT "sys_transactions_user_id_users_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null;
  END IF;

  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'account_id'
      AND con.confdeltype <> 'n'
  LOOP
    EXECUTE format('ALTER TABLE "sys_transactions" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'account_id'
      AND con.confdeltype = 'n'
  ) THEN
    ALTER TABLE "sys_transactions"
      ADD CONSTRAINT "sys_transactions_account_id_sys_accounts_id_fk"
      FOREIGN KEY ("account_id") REFERENCES "public"."sys_accounts"("id") ON DELETE set null;
  END IF;

  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'currency_code'
      AND con.confdeltype <> 'r'
  LOOP
    EXECUTE format('ALTER TABLE "sys_transactions" DROP CONSTRAINT %I', fk_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.sys_transactions'::regclass
      AND con.contype = 'f'
      AND att.attname = 'currency_code'
      AND con.confdeltype = 'r'
  ) THEN
    ALTER TABLE "sys_transactions"
      ADD CONSTRAINT "sys_transactions_currency_code_sys_currencies_code_fk"
      FOREIGN KEY ("currency_code") REFERENCES "public"."sys_currencies"("code") ON DELETE restrict;
  END IF;

  CREATE INDEX IF NOT EXISTS "sys_transactions_currency_created_idx"
    ON "sys_transactions" ("currency_code", "created_at");
  CREATE INDEX IF NOT EXISTS "sys_transactions_user_currency_created_idx"
    ON "sys_transactions" ("user_id", "currency_code", "created_at");
  CREATE INDEX IF NOT EXISTS "sys_transactions_parent_idx"
    ON "sys_transactions" ("parent_transaction_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "sys_transactions_idempotency_key_uniq"
    ON "sys_transactions" ("idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
END $$;

-- 4. 新建法币充值套餐表 ledger_recharge_packages（依赖 sys_currencies）
DO $$
BEGIN
  IF to_regclass('public.sys_currencies') IS NULL THEN
    RETURN;
  END IF;

  CREATE TABLE IF NOT EXISTS "ledger_recharge_packages" (
    "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
    "created_at" timestamp with time zone DEFAULT now(),
    "updated_at" timestamp with time zone DEFAULT now(),
    "name" varchar(100) NOT NULL,
    "description" text,
    "price_amount" bigint NOT NULL,
    "fiat_currency" varchar(10) NOT NULL DEFAULT 'CNY',
    "target_currency_code" varchar(20) NOT NULL REFERENCES "public"."sys_currencies"("code") ON DELETE restrict,
    "credit_amount" bigint NOT NULL,
    "bonus_currency_code" varchar(20) REFERENCES "public"."sys_currencies"("code") ON DELETE restrict,
    "bonus_amount" bigint NOT NULL DEFAULT 0,
    "is_active" boolean NOT NULL DEFAULT true,
    "display_order" integer NOT NULL DEFAULT 0,
    CONSTRAINT "ledger_recharge_packages_price_positive" CHECK ("price_amount" > 0),
    CONSTRAINT "ledger_recharge_packages_credit_positive" CHECK ("credit_amount" > 0),
    CONSTRAINT "ledger_recharge_packages_bonus_non_negative" CHECK ("bonus_amount" >= 0)
  );

  CREATE INDEX IF NOT EXISTS "ledger_recharge_packages_active_idx"
    ON "ledger_recharge_packages" ("is_active");
  CREATE INDEX IF NOT EXISTS "ledger_recharge_packages_display_order_idx"
    ON "ledger_recharge_packages" ("display_order");
END $$;
