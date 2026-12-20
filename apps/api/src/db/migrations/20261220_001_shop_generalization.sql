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

-- 2. Backfill: 从历史 metadata.fiatPriceFen 回填正式列 fiat_price_fen，并按类型回填展示分类
DO $$
BEGIN
  UPDATE shop_items
     SET fiat_price_fen = ((metadata::jsonb)->>'fiatPriceFen')::bigint
   WHERE fiat_price_fen IS NULL
     AND metadata IS NOT NULL
     AND metadata ~ '^\s*\{.*\}\s*$'
     AND ((metadata::jsonb)->>'fiatPriceFen') ~ '^[1-9][0-9]*$';
EXCEPTION WHEN others THEN
  -- 忽略个别脏 JSON 行，运行时仍兼容回退读取 metadata
  NULL;
END $$;

UPDATE shop_items
   SET category = 'decoration'
 WHERE category = 'general'
   AND type IN ('avatar_frame', 'badge');

-- 3. 幂等补充 shop_items 约束与索引
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shop_items_fiat_price_positive') THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_fiat_price_positive CHECK (fiat_price_fen IS NULL OR fiat_price_fen > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shop_items_max_purchase_positive') THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_max_purchase_positive CHECK (max_purchase_per_user IS NULL OR max_purchase_per_user > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shop_items_has_pay_channel') THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_has_pay_channel CHECK (allow_ledger_pay = true OR fiat_price_fen IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS shop_items_category_idx ON shop_items (category);
CREATE INDEX IF NOT EXISTS shop_items_fulfillment_mode_idx ON shop_items (fulfillment_mode);

-- 4. Expand: 扩展 shop_orders 字段（实付金额快照 + 异步履约/发货信息 + 履约回执）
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
  ADD COLUMN IF NOT EXISTS shipped_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

-- 5. Backfill: 回填历史订单的实付金额快照与完成时间
UPDATE shop_orders
   SET settled_currency = currency_code,
       settled_unit_amount = unit_price,
       settled_total_amount = total_amount
 WHERE settled_currency IS NULL
   AND payment_channel = 'ledger';

DO $$
BEGIN
  IF to_regclass('public.payment_orders') IS NOT NULL THEN
    UPDATE shop_orders so
       SET settled_currency = COALESCE(po.fiat_currency, 'CNY'),
           settled_total_amount = po.amount,
           settled_unit_amount = GREATEST(1, po.amount / GREATEST(1, so.quantity))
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
 WHERE settled_currency IS NULL;

UPDATE shop_orders
   SET completed_at = fulfilled_at
 WHERE status = 'fulfilled'
   AND completed_at IS NULL
   AND fulfilled_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS shop_orders_fulfillment_mode_idx ON shop_orders (fulfillment_mode);
CREATE INDEX IF NOT EXISTS shop_orders_buyer_item_status_idx ON shop_orders (buyer_user_id, item_id, status);
