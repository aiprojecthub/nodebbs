import {
  integer,
  bigint,
  pgTable,
  varchar,
  text,
  timestamp,
  boolean,
  jsonb,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import { roles } from '../../db/rbac-schema.js';
import { $defaults } from '../../db/columns.js';

// ============ 1. Membership Plans (会员等级定义，功能权益统一由绑定的 RBAC 角色承载) ============
export const membershipPlans = pgTable(
  'membership_plans',
  {
    ...$defaults,
    slug: varchar('slug', { length: 50 }).notNull().unique(), // e.g. 'pro', 'vip'
    name: varchar('name', { length: 100 }).notNull(), // e.g. '高级会员', '尊享会员'
    description: text('description'),
    // 等级权重（全站唯一，数值越高代表等级越高，如 高级=10、尊享=20，用于高阶优先与队列顺延判定）
    tierLevel: integer('tier_level').notNull().default(10),
    // 绑定的 RBAC 角色 ID（唯一托管，开通/续费自动写入 user_roles.expiresAt，到期自动失效）
    roleId: integer('role_id').references(() => roles.id, { onDelete: 'set null' }),
    color: varchar('color', { length: 20 }), // 主题色（如 #3b82f6 / #f59e0b）
    icon: varchar('icon', { length: 50 }).default('Crown'), // 展示图标名
    badgeText: varchar('badge_text', { length: 30 }), // 营销角标（如 '推荐' / '最受欢迎'）
    // 会员中心权益卖点展示列表（字符串数组，一行一条）
    features: jsonb('features').notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('membership_plans_slug_idx').on(table.slug),
    uniqueIndex('membership_plans_tier_uniq').on(table.tierLevel),
    uniqueIndex('membership_plans_role_uniq')
      .on(table.roleId)
      .where(sql`${table.roleId} IS NOT NULL`),
    index('membership_plans_active_idx').on(table.isActive),
    index('membership_plans_display_order_idx').on(table.displayOrder),
    check('membership_plans_tier_positive', sql`${table.tierLevel} > 0`),
  ]
);

export const membershipPlansRelations = relations(membershipPlans, ({ one, many }) => ({
  role: one(roles, {
    fields: [membershipPlans.roleId],
    references: [roles.id],
  }),
  skus: many(membershipSkus),
  userMemberships: many(userMemberships),
  orders: many(membershipOrders),
}));

// ============ 2. Membership SKUs (周期定价规格：月/季/年/终身) ============
export const membershipSkus = pgTable(
  'membership_skus',
  {
    ...$defaults,
    planId: integer('plan_id')
      .notNull()
      .references(() => membershipPlans.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    billingCycle: varchar('billing_cycle', { length: 20 }).notNull().default('monthly'), // 'monthly' | 'quarterly' | 'yearly' | 'lifetime' | 'custom'
    durationDays: integer('duration_days'), // null 表示终身有效
    allowLedgerPay: boolean('allow_ledger_pay').notNull().default(true),
    price: bigint('price', { mode: 'number' }).notNull().default(0),
    currencyCode: varchar('currency_code', { length: 20 }).notNull().default('credits'),
    fiatPriceFen: bigint('fiat_price_fen', { mode: 'number' }),
    originalFiatPriceFen: bigint('original_fiat_price_fen', { mode: 'number' }),
    isActive: boolean('is_active').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('membership_skus_plan_idx').on(table.planId),
    index('membership_skus_active_idx').on(table.isActive),
    index('membership_skus_display_order_idx').on(table.displayOrder),
    check('membership_skus_duration_valid', sql`${table.durationDays} IS NULL OR ${table.durationDays} > 0`),
    check('membership_skus_price_non_negative', sql`${table.price} >= 0`),
    check('membership_skus_fiat_price_positive', sql`${table.fiatPriceFen} IS NULL OR ${table.fiatPriceFen} > 0`),
    check(
      'membership_skus_has_pay_channel',
      sql`${table.allowLedgerPay} = true OR ${table.fiatPriceFen} IS NOT NULL`
    ),
  ]
);

export const membershipSkusRelations = relations(membershipSkus, ({ one, many }) => ({
  plan: one(membershipPlans, {
    fields: [membershipSkus.planId],
    references: [membershipPlans.id],
  }),
  orders: many(membershipOrders),
}));

// ============ 3. User Memberships (用户会员状态与高阶优先队列，每用户至多一条 active) ============
export const userMemberships = pgTable(
  'user_memberships',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: integer('plan_id')
      .notNull()
      .references(() => membershipPlans.id, { onDelete: 'restrict' }),
    // active(生效中) | paused(被更高阶挂起暂停) | queued(低阶排队等待生效) | expired(已到期) | revoked(已撤销)
    status: varchar('status', { length: 20 }).notNull().default('active'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    remainingSeconds: bigint('remaining_seconds', { mode: 'number' }),
    source: varchar('source', { length: 30 }).notNull().default('purchase'), // 'purchase' | 'admin_grant'
    lastOrderNo: varchar('last_order_no', { length: 64 }),
    expiringNotifiedAt: timestamp('expiring_notified_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    revokedBy: integer('revoked_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('user_memberships_user_active_uniq')
      .on(table.userId)
      .where(sql`${table.status} = 'active'`),
    index('user_memberships_user_status_idx').on(table.userId, table.status),
    index('user_memberships_status_expires_idx').on(table.status, table.expiresAt),
    index('user_memberships_plan_idx').on(table.planId),
    check(
      'user_memberships_remaining_valid',
      sql`${table.remainingSeconds} IS NULL OR ${table.remainingSeconds} >= 0`
    ),
  ]
);

export const userMembershipsRelations = relations(userMemberships, ({ one }) => ({
  user: one(users, {
    fields: [userMemberships.userId],
    references: [users.id],
  }),
  plan: one(membershipPlans, {
    fields: [userMemberships.planId],
    references: [membershipPlans.id],
  }),
}));

// ============ 4. Membership Orders (会员订单与结算快照) ============
export const membershipOrders = pgTable(
  'membership_orders',
  {
    ...$defaults,
    orderNo: varchar('order_no', { length: 64 }).notNull().unique(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    planId: integer('plan_id')
      .notNull()
      .references(() => membershipPlans.id, { onDelete: 'restrict' }),
    skuId: integer('sku_id').references(() => membershipSkus.id, { onDelete: 'set null' }),
    planSnapshot: jsonb('plan_snapshot').notNull(),
    // purchase(首开) | renew(续费) | upgrade(高阶升级) | queue(低阶顺延) | admin_grant(后台授予)
    actionType: varchar('action_type', { length: 20 }).notNull().default('purchase'),
    // ledger | external_payment | admin_grant
    paymentChannel: varchar('payment_channel', { length: 30 }).notNull().default('ledger'),
    settledCurrency: varchar('settled_currency', { length: 20 }).notNull().default('credits'),
    settledAmount: bigint('settled_amount', { mode: 'number' }).notNull().default(0),
    paymentOrderNo: varchar('payment_order_no', { length: 64 }),
    ledgerTransactionId: integer('ledger_transaction_id'),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),
    // pending | fulfilled | needs_manual_review | cancelled | refunded
    status: varchar('status', { length: 24 }).notNull().default('fulfilled'),
    userMembershipId: integer('user_membership_id').references(() => userMemberships.id, {
      onDelete: 'set null',
    }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    metadata: jsonb('metadata'),
  },
  (table) => [
    index('membership_orders_user_created_idx').on(table.userId, table.createdAt),
    index('membership_orders_status_idx').on(table.status),
    index('membership_orders_payment_no_idx').on(table.paymentOrderNo),
    uniqueIndex('membership_orders_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    check('membership_orders_amount_non_negative', sql`${table.settledAmount} >= 0`),
  ]
);

export const membershipOrdersRelations = relations(membershipOrders, ({ one }) => ({
  user: one(users, {
    fields: [membershipOrders.userId],
    references: [users.id],
  }),
  plan: one(membershipPlans, {
    fields: [membershipOrders.planId],
    references: [membershipPlans.id],
  }),
  sku: one(membershipSkus, {
    fields: [membershipOrders.skuId],
    references: [membershipSkus.id],
  }),
  userMembership: one(userMemberships, {
    fields: [membershipOrders.userMembershipId],
    references: [userMemberships.id],
  }),
}));
