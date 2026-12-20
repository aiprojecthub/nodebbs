-- @version: 3.1.0
-- @scope: extension:shop
-- @description: 商城通用化底座升级（多通道定价、履约模式、累计限购、时间窗、实付金额快照与异步发货履约字段）

-- 1. Expand: 扩展 shop_items 字段
ALTER TABLE shop_items
  ALTER COLUMN type TYPE varchar(30),
  ALTER COLUMN price SET DEFAULT 0;

ALTER TABLE shop_items
  ADD COLUMN IF NOT EXISTS category varchar(40) NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS fulfillment_mode varchar(30) NOT NULL DEFAULT 'instant_inventory',
  ADD COLUMN IF NOT EXISTS allow_ledger_pay boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fiat_price_fen bigint,
  ADD COLUMN IF NOT EXISTS max_purchase_per_user integer,
  ADD COLUMN IF NOT EXISTS is_giftable boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sale_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS sale_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS checkout_schema jsonb;

-- 2. Backfill: 逐行安全回填历史 metadata.fiatPriceFen（兼容单层与双层 stringify JSON，避免单行坏数据中断整表回填）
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
      -- 仅跳过当前脏 JSON 行，不影响其余商品回填
      NULL;
    END;
  END LOOP;
END $$;

UPDATE shop_items
   SET category = 'decoration'
 WHERE category = 'general'
   AND type IN ('avatar_frame', 'badge');

-- 3. 幂等补充 shop_items 约束与索引（限定当前 schema）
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
     WHERE conname = 'shop_items_max_purchase_positive'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_max_purchase_positive CHECK (max_purchase_per_user IS NULL OR max_purchase_per_user > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_max_own_positive'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_max_own_positive CHECK (max_own IS NULL OR max_own > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_sale_window_valid'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_sale_window_valid CHECK (sale_start_at IS NULL OR sale_end_at IS NULL OR sale_end_at > sale_start_at);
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

CREATE INDEX IF NOT EXISTS shop_items_category_idx ON shop_items (category);
CREATE INDEX IF NOT EXISTS shop_items_fulfillment_mode_idx ON shop_items (fulfillment_mode);

-- 4. Expand: 扩展 shop_orders 字段（实付金额快照 + 异步履约/发货信息 + 履约回执；统一使用 fulfilled_at）
ALTER TABLE shop_orders
  ALTER COLUMN status TYPE varchar(24);

ALTER TABLE shop_orders
  ADD COLUMN IF NOT EXISTS fulfillment_mode varchar(30) NOT NULL DEFAULT 'instant_inventory',
  ADD COLUMN IF NOT EXISTS settled_currency varchar(20),
  ADD COLUMN IF NOT EXISTS settled_unit_amount bigint,
  ADD COLUMN IF NOT EXISTS settled_total_amount bigint,
  ADD COLUMN IF NOT EXISTS buyer_form_data jsonb,
  ADD COLUMN IF NOT EXISTS shipping_info jsonb,
  ADD COLUMN IF NOT EXISTS fulfillment_receipt jsonb,
  ADD COLUMN IF NOT EXISTS shipped_at timestamptz;

-- 5. Backfill: 回填历史订单的实付金额快照（区分 ledger / external_payment，避免将外单误写为积分币种）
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

CREATE INDEX IF NOT EXISTS shop_orders_fulfillment_mode_idx ON shop_orders (fulfillment_mode);
CREATE INDEX IF NOT EXISTS shop_orders_buyer_item_status_idx ON shop_orders (buyer_user_id, item_id, status);
