-- @version: 3.1.0
-- @scope: extension:membership
-- @description: 独立会员计划扩展表结构（等级定义、周期定价、用户会员状态队列与会员订单）

-- 1. 会员等级定义表（功能权益统一由绑定的 RBAC role_id 承载；tier_level 与托管 role_id 唯一）
CREATE TABLE IF NOT EXISTS membership_plans (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug varchar(50) NOT NULL UNIQUE,
  name varchar(100) NOT NULL,
  description text,
  tier_level integer NOT NULL DEFAULT 10,
  role_id integer REFERENCES roles(id) ON DELETE SET NULL,
  color varchar(20),
  icon varchar(50) DEFAULT 'Crown',
  badge_text varchar(30),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_plans_tier_positive CHECK (tier_level > 0)
);

CREATE INDEX IF NOT EXISTS membership_plans_slug_idx ON membership_plans (slug);
CREATE UNIQUE INDEX IF NOT EXISTS membership_plans_tier_uniq ON membership_plans (tier_level);
CREATE UNIQUE INDEX IF NOT EXISTS membership_plans_role_uniq
  ON membership_plans (role_id)
  WHERE role_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS membership_plans_active_idx ON membership_plans (is_active);
CREATE INDEX IF NOT EXISTS membership_plans_display_order_idx ON membership_plans (display_order);

-- 2. 会员周期定价规格表
CREATE TABLE IF NOT EXISTS membership_skus (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id integer NOT NULL REFERENCES membership_plans(id) ON DELETE CASCADE,
  name varchar(80) NOT NULL,
  billing_cycle varchar(20) NOT NULL DEFAULT 'monthly',
  duration_days integer,
  allow_ledger_pay boolean NOT NULL DEFAULT true,
  price bigint NOT NULL DEFAULT 0,
  currency_code varchar(20) NOT NULL DEFAULT 'credits',
  fiat_price_fen bigint,
  original_fiat_price_fen bigint,
  is_active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_skus_duration_valid CHECK (duration_days IS NULL OR duration_days > 0),
  CONSTRAINT membership_skus_price_non_negative CHECK (price >= 0),
  CONSTRAINT membership_skus_fiat_price_positive CHECK (fiat_price_fen IS NULL OR fiat_price_fen > 0),
  CONSTRAINT membership_skus_has_pay_channel CHECK (allow_ledger_pay = true OR fiat_price_fen IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS membership_skus_plan_idx ON membership_skus (plan_id);
CREATE INDEX IF NOT EXISTS membership_skus_active_idx ON membership_skus (is_active);
CREATE INDEX IF NOT EXISTS membership_skus_display_order_idx ON membership_skus (display_order);

-- 3. 用户会员状态与高阶优先队列（每用户至多一条 active 记录）
CREATE TABLE IF NOT EXISTS user_memberships (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id integer NOT NULL REFERENCES membership_plans(id) ON DELETE RESTRICT,
  status varchar(20) NOT NULL DEFAULT 'active',
  starts_at timestamptz,
  expires_at timestamptz,
  remaining_seconds bigint,
  source varchar(30) NOT NULL DEFAULT 'purchase',
  last_order_no varchar(64),
  expiring_notified_at timestamptz,
  revoked_reason text,
  revoked_by integer REFERENCES users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_memberships_remaining_valid CHECK (remaining_seconds IS NULL OR remaining_seconds >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS user_memberships_user_active_uniq
  ON user_memberships (user_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS user_memberships_user_status_idx ON user_memberships (user_id, status);
CREATE INDEX IF NOT EXISTS user_memberships_status_expires_idx ON user_memberships (status, expires_at);
CREATE INDEX IF NOT EXISTS user_memberships_plan_idx ON user_memberships (plan_id);

-- 4. 会员订单与结算快照
CREATE TABLE IF NOT EXISTS membership_orders (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_no varchar(64) NOT NULL UNIQUE,
  user_id integer REFERENCES users(id) ON DELETE SET NULL,
  plan_id integer NOT NULL REFERENCES membership_plans(id) ON DELETE RESTRICT,
  sku_id integer REFERENCES membership_skus(id) ON DELETE SET NULL,
  plan_snapshot jsonb NOT NULL,
  action_type varchar(20) NOT NULL DEFAULT 'purchase',
  payment_channel varchar(30) NOT NULL DEFAULT 'ledger',
  settled_currency varchar(20) NOT NULL DEFAULT 'credits',
  settled_amount bigint NOT NULL DEFAULT 0,
  payment_order_no varchar(64),
  ledger_transaction_id integer,
  idempotency_key varchar(128),
  status varchar(24) NOT NULL DEFAULT 'fulfilled',
  user_membership_id integer REFERENCES user_memberships(id) ON DELETE SET NULL,
  fulfilled_at timestamptz,
  refunded_at timestamptz,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_orders_amount_non_negative CHECK (settled_amount >= 0)
);

CREATE INDEX IF NOT EXISTS membership_orders_user_created_idx ON membership_orders (user_id, created_at);
CREATE INDEX IF NOT EXISTS membership_orders_status_idx ON membership_orders (status);
CREATE INDEX IF NOT EXISTS membership_orders_payment_no_idx ON membership_orders (payment_order_no);
CREATE UNIQUE INDEX IF NOT EXISTS membership_orders_idempotency_key_uniq
  ON membership_orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
