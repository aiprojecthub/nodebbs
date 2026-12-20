-- @version: 3.1.0
-- @scope: extension:shop
-- @description: 商城卡密/码类商品池（一码一用与一码多用）与订单交付物明细表

-- 1. shop_items 增加库存来源字段 stock_mode
ALTER TABLE shop_items
  ADD COLUMN IF NOT EXISTS stock_mode varchar(20) NOT NULL DEFAULT 'counter';

-- 2. 新增商城卡密/码类商品池表 shop_code_pool
CREATE TABLE IF NOT EXISTS shop_code_pool (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id integer NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  code text NOT NULL,
  secret text,
  max_claims integer DEFAULT 1,
  claimed_count integer NOT NULL DEFAULT 0,
  status varchar(20) NOT NULL DEFAULT 'available',
  expires_at timestamptz,
  batch_no varchar(64),
  note varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shop_code_pool_claimed_non_negative CHECK (claimed_count >= 0),
  CONSTRAINT shop_code_pool_max_claims_valid CHECK (max_claims IS NULL OR max_claims > 0),
  CONSTRAINT shop_code_pool_claimed_within_max CHECK (max_claims IS NULL OR claimed_count <= max_claims)
);

CREATE INDEX IF NOT EXISTS shop_code_pool_item_status_idx ON shop_code_pool (item_id, status);
CREATE INDEX IF NOT EXISTS shop_code_pool_batch_idx ON shop_code_pool (batch_no);
CREATE INDEX IF NOT EXISTS shop_code_pool_expires_idx ON shop_code_pool (expires_at);

-- 3. 新增订单交付物明细表 shop_order_deliverables
CREATE TABLE IF NOT EXISTS shop_order_deliverables (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id integer NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  owner_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  deliverable_type varchar(30) NOT NULL DEFAULT 'pool_code',
  source_pool_id integer REFERENCES shop_code_pool(id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'issued',
  viewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shop_order_deliverables_order_idx ON shop_order_deliverables (order_id);
CREATE INDEX IF NOT EXISTS shop_order_deliverables_owner_idx ON shop_order_deliverables (owner_user_id);
CREATE INDEX IF NOT EXISTS shop_order_deliverables_pool_idx ON shop_order_deliverables (source_pool_id);
