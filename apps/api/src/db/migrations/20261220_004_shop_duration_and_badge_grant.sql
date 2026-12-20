-- @version: 3.1.0
-- @scope: extension:shop
-- @description: 商城商品支持有效天数（限时/永久头像框与勋章）并将历史勋章商品及订单履约模式收口为 instant_grant

-- 1. shop_items 增加有效天数 duration_days（NULL=永久，>0=限时天数）
ALTER TABLE shop_items
  ADD COLUMN IF NOT EXISTS duration_days integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'shop_items_duration_days_positive'
       AND connamespace = current_schema()::regnamespace
  ) THEN
    ALTER TABLE shop_items
      ADD CONSTRAINT shop_items_duration_days_positive
      CHECK (duration_days IS NULL OR duration_days > 0);
  END IF;
END $$;

-- 2. 将历史勋章商品与历史勋章订单的履约模式收口为 instant_grant（直接写入 user_badges，不再写入 user_items 背包）
UPDATE shop_items
   SET fulfillment_mode = 'instant_grant',
       consume_type = 'non_consumable'
 WHERE type = 'badge'
   AND fulfillment_mode = 'instant_inventory';

UPDATE shop_orders so
   SET fulfillment_mode = 'instant_grant'
  FROM shop_items si
 WHERE so.item_id = si.id
   AND si.type = 'badge'
   AND so.fulfillment_mode = 'instant_inventory';
