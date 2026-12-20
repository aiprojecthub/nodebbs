-- @version: 3.1.0
-- @scope: extension:shop
-- @description: 商城轻量卡密池表（一码一用，发码后直接关联订单）

CREATE TABLE IF NOT EXISTS shop_code_pool (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id integer NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  code text NOT NULL,
  secret text,
  note varchar(200),
  status varchar(20) NOT NULL DEFAULT 'available',
  order_id integer REFERENCES shop_orders(id) ON DELETE SET NULL,
  claimed_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shop_code_pool_status_valid CHECK (status IN ('available', 'claimed', 'disabled'))
);

CREATE UNIQUE INDEX IF NOT EXISTS shop_code_pool_item_code_uniq ON shop_code_pool (item_id, code);
CREATE INDEX IF NOT EXISTS shop_code_pool_item_status_idx ON shop_code_pool (item_id, status);
CREATE INDEX IF NOT EXISTS shop_code_pool_order_idx ON shop_code_pool (order_id);
