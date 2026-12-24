-- @version: 3.1.0
-- @scope: extension:shop
-- @description: 商城升级（双轨定价、限时有效天数、收货表单类型、实付金额快照与发货履约字段）

-- 1. Expand: 扩展 shop_items 字段
ALTER TABLE shop_items
  ALTER COLUMN type TYPE varchar(30),
  ALTER COLUMN price SET DEFAULT 0;

ALTER TABLE shop_items
  ADD COLUMN IF NOT EXISTS allow_ledger_pay boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fiat_price_fen bigint,
  ADD COLUMN IF NOT EXISTS duration_days integer,
  ADD COLUMN IF NOT EXISTS is_giftable boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS buyer_form_type varchar(20) NOT NULL DEFAULT 'none';

-- 2. Backfill: 安全回填历史 metadata.fiatPriceFen
DO $$
DECLARE
  rec RECORD;
  parsed jsonb;
  fen_text text;
BEGIN
  FOR rec IN
    SELECT id, metadata
      FROM shop_items
     WHERE fiat_price_fen IS NULL
       AND metadata IS NOT NULL
       AND btrim(metadata) <> ''
  LOOP
    BEGIN
      parsed := rec.metadata::jsonb;
      IF jsonb_typeof(parsed) = 'string' THEN
        parsed := (parsed #>> '{}')::jsonb;
      END IF;
      IF jsonb_typeof(parsed) = 'object' THEN
        fen_text := parsed->>'fiatPriceFen';
        IF fen_text ~ '^[1-9][0-9]*$' THEN
          UPDATE shop_items
             SET fiat_price_fen = fen_text::bigint
           WHERE id = rec.id
             AND fiat_price_fen IS NULL;
        END IF;
      END IF;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END LOOP;
END $$;

-- 2b. Backfill: 将 v3.0 遗留的 type = 'custom' 商品平滑迁移为 physical（对应 async_manual 履约模式）并默认下架，保留历史持有与订单供管理员复核
UPDATE shop_items
   SET type = 'physical',
       is_active = false
 WHERE type = 'custom';

-- 3. 幂等补充 shop_items 约束
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_fiat_price_positive'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_fiat_price_positive CHECK (fiat_price_fen IS NULL OR fiat_price_fen > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_duration_days_positive'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_duration_days_positive CHECK (duration_days IS NULL OR duration_days > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_buyer_form_type_valid'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_buyer_form_type_valid CHECK (buyer_form_type IN ('none', 'shipping', 'contact'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_has_pay_channel'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_has_pay_channel CHECK (allow_ledger_pay = true OR fiat_price_fen IS NOT NULL);
  END IF;
END $$;

-- 4. Expand: 扩展 shop_orders 字段
ALTER TABLE shop_orders
  ALTER COLUMN status TYPE varchar(24);

ALTER TABLE shop_orders
  ADD COLUMN IF NOT EXISTS settled_currency varchar(20),
  ADD COLUMN IF NOT EXISTS settled_unit_amount bigint,
  ADD COLUMN IF NOT EXISTS settled_total_amount bigint,
  ADD COLUMN IF NOT EXISTS buyer_form_data jsonb,
  ADD COLUMN IF NOT EXISTS shipping_info jsonb,
  ADD COLUMN IF NOT EXISTS fulfillment_receipt jsonb,
  ADD COLUMN IF NOT EXISTS shipped_at timestamptz;

-- 5. Backfill: 回填历史订单实付金额快照
UPDATE shop_orders
   SET settled_currency = currency_code,
       settled_unit_amount = unit_price,
       settled_total_amount = total_amount
 WHERE settled_currency IS NULL
   AND payment_channel = 'ledger';

DO $$
BEGIN
  IF to_regclass('payment_orders') IS NOT NULL THEN
    UPDATE shop_orders so
       SET settled_currency = COALESCE(po.fiat_currency, 'CNY'),
           settled_total_amount = po.amount,
           settled_unit_amount = GREATEST(1, ROUND(po.amount::numeric / GREATEST(1, so.quantity))::bigint)
      FROM payment_orders po
     WHERE so.settled_currency IS NULL
       AND so.payment_channel = 'external_payment'
       AND so.payment_order_no IS NOT NULL
       AND po.order_no = so.payment_order_no;
  END IF;
END $$;

UPDATE shop_orders
   SET settled_currency = currency_code,
       settled_unit_amount = unit_price,
       settled_total_amount = total_amount
 WHERE settled_currency IS NULL
   AND payment_channel <> 'external_payment';

CREATE INDEX IF NOT EXISTS shop_orders_buyer_item_status_idx ON shop_orders (buyer_user_id, item_id, status);
