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
import { DEFAULT_CURRENCY_CODE } from '../ledger/constants.js';
import { sysCurrencies, sysTransactions } from '../ledger/schema.js';
import { $defaults } from '../../db/columns.js';

// ============ 商城商品表 ============
export const shopItems = pgTable(
  'shop_items',
  {
    ...$defaults,
    // 商品类型（与履约行为 1:1 绑定）：avatar_frame(背包佩戴) | badge(勋章授予) | digital_code(卡密发放) | physical(实物/人工发货)
    type: varchar('type', { length: 30 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    // 是否允许使用站内货币结算（设为 false 即「仅人民币直购」）
    allowLedgerPay: boolean('allow_ledger_pay').notNull().default(true),
    price: bigint('price', { mode: 'number' }).notNull().default(0),
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .default(DEFAULT_CURRENCY_CODE)
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),
    // 人民币直购单价（分，可选；>0 即支持微信/支付宝直购）
    fiatPriceFen: bigint('fiat_price_fen', { mode: 'number' }),
    imageUrl: varchar('image_url', { length: 500 }),
    // 库存（null=无限；digital_code 类型由 shop_code_pool 实时计算）
    stock: integer('stock'),
    // 有效天数（null=永久有效，>0=限时天数，适用于 avatar_frame / badge）
    durationDays: integer('duration_days'),
    // 是否允许赠送好友
    isGiftable: boolean('is_giftable').notNull().default(true),
    // 下单信息收集表单类型：none | shipping(收货地址) | contact(联系方式)
    buyerFormType: varchar('buyer_form_type', { length: 20 }).notNull().default('none'),
    isActive: boolean('is_active').notNull().default(true),
    metadata: text('metadata'), // JSON（头像框样式 / 关联 badgeId 等）
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('shop_items_type_idx').on(table.type),
    index('shop_items_is_active_idx').on(table.isActive),
    index('shop_items_display_order_idx').on(table.displayOrder),
    check('shop_items_price_non_negative', sql`${table.price} >= 0`),
    check('shop_items_stock_non_negative', sql`${table.stock} IS NULL OR ${table.stock} >= 0`),
    check('shop_items_fiat_price_positive', sql`${table.fiatPriceFen} IS NULL OR ${table.fiatPriceFen} > 0`),
    check('shop_items_duration_days_positive', sql`${table.durationDays} IS NULL OR ${table.durationDays} > 0`),
    check('shop_items_buyer_form_type_valid', sql`${table.buyerFormType} IN ('none', 'shipping', 'contact')`),
    check('shop_items_has_pay_channel', sql`${table.allowLedgerPay} = true OR ${table.fiatPriceFen} IS NOT NULL`),
  ]
);

export const shopItemsRelations = relations(shopItems, ({ many }) => ({
  userItems: many(userItems),
  orders: many(shopOrders),
  codePool: many(shopCodePool),
}));

// ============ 商城订单表 ============
export const shopOrders = pgTable(
  'shop_orders',
  {
    ...$defaults,
    orderNo: varchar('order_no', { length: 64 }).notNull().unique(),
    buyerUserId: integer('buyer_user_id').references(() => users.id, { onDelete: 'set null' }),
    recipientUserId: integer('recipient_user_id').references(() => users.id, { onDelete: 'set null' }),
    orderType: varchar('order_type', { length: 20 }).notNull().default('purchase'), // 'purchase' | 'gift' | 'admin_grant'

    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'restrict' }),
    itemSnapshot: text('item_snapshot').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: bigint('unit_price', { mode: 'number' }).notNull(),
    totalAmount: bigint('total_amount', { mode: 'number' }).notNull(),
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .default(DEFAULT_CURRENCY_CODE)
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),

    paymentChannel: varchar('payment_channel', { length: 30 }).notNull().default('ledger'), // 'ledger' | 'external_payment' | 'admin_grant'
    settledCurrency: varchar('settled_currency', { length: 20 }),
    settledUnitAmount: bigint('settled_unit_amount', { mode: 'number' }),
    settledTotalAmount: bigint('settled_total_amount', { mode: 'number' }),
    paymentOrderNo: varchar('payment_order_no', { length: 64 }),
    ledgerTransactionId: integer('ledger_transaction_id').references(() => sysTransactions.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),

    // pending -> awaiting_fulfillment -> fulfilled | cancelled | refunded
    status: varchar('status', { length: 24 }).notNull().default('fulfilled'),
    giftMessage: varchar('gift_message', { length: 200 }),
    buyerFormData: jsonb('buyer_form_data'),
    shippingInfo: jsonb('shipping_info'),
    fulfillmentReceipt: jsonb('fulfillment_receipt'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    metadata: text('metadata'),
  },
  (table) => [
    index('shop_orders_buyer_idx').on(table.buyerUserId, table.createdAt),
    index('shop_orders_recipient_idx').on(table.recipientUserId),
    index('shop_orders_item_idx').on(table.itemId),
    index('shop_orders_status_idx').on(table.status),
    index('shop_orders_buyer_item_status_idx').on(table.buyerUserId, table.itemId, table.status),
    index('shop_orders_payment_no_idx').on(table.paymentOrderNo),
    uniqueIndex('shop_orders_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    check('shop_orders_quantity_positive', sql`${table.quantity} > 0`),
    check('shop_orders_unit_price_non_negative', sql`${table.unitPrice} >= 0`),
    check('shop_orders_total_amount_non_negative', sql`${table.totalAmount} >= 0`),
  ]
);

export const shopOrdersRelations = relations(shopOrders, ({ one, many }) => ({
  buyer: one(users, {
    fields: [shopOrders.buyerUserId],
    references: [users.id],
    relationName: 'shopOrderBuyer',
  }),
  recipient: one(users, {
    fields: [shopOrders.recipientUserId],
    references: [users.id],
    relationName: 'shopOrderRecipient',
  }),
  item: one(shopItems, {
    fields: [shopOrders.itemId],
    references: [shopItems.id],
  }),
  ledgerTransaction: one(sysTransactions, {
    fields: [shopOrders.ledgerTransactionId],
    references: [sysTransactions.id],
  }),
  claimedCodes: many(shopCodePool),
}));

// ============ 用户商品拥有表（背包） ============
export const userItems = pgTable(
  'user_items',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'restrict' }),
    isEquipped: boolean('is_equipped').notNull().default(false),
    quantity: integer('quantity').notNull().default(1),
    status: varchar('status', { length: 20 }).notNull().default('active'), // active | exhausted
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    metadata: text('metadata'),
  },
  (table) => [
    uniqueIndex('user_items_user_item_uniq').on(table.userId, table.itemId),
    index('user_items_user_idx').on(table.userId),
    index('user_items_item_idx').on(table.itemId),
    index('user_items_equipped_idx').on(table.isEquipped),
    index('user_items_status_idx').on(table.status),
    check('user_items_quantity_non_negative', sql`${table.quantity} >= 0`),
  ]
);

export const userItemsRelations = relations(userItems, ({ one }) => ({
  user: one(users, {
    fields: [userItems.userId],
    references: [users.id],
  }),
  item: one(shopItems, {
    fields: [userItems.itemId],
    references: [shopItems.id],
  }),
}));

// ============ 历史道具使用日志表（v3.0 存量表保留只读定义，避免升级外键断裂） ============
export const userItemLogs = pgTable(
  'user_item_logs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'restrict' }),
    userItemId: integer('user_item_id')
      .notNull()
      .references(() => userItems.id, { onDelete: 'cascade' }),
    action: varchar('action', { length: 50 }).notNull(),
    targetType: varchar('target_type', { length: 20 }),
    targetId: integer('target_id'),
    quantityUsed: integer('quantity_used').notNull().default(1),
    status: varchar('status', { length: 20 }).notNull().default('completed'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    metadata: text('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('user_item_logs_user_id_idx').on(table.userId),
    index('user_item_logs_item_id_idx').on(table.itemId),
    index('user_item_logs_user_item_id_idx').on(table.userItemId),
  ]
);

// ============ 轻量卡密池（一码一用，发码后直接关联订单） ============
export const shopCodePool = pgTable(
  'shop_code_pool',
  {
    ...$defaults,
    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    secret: text('secret'),
    note: varchar('note', { length: 200 }),
    // available | claimed | disabled
    status: varchar('status', { length: 20 }).notNull().default('available'),
    orderId: integer('order_id').references(() => shopOrders.id, { onDelete: 'set null' }),
    claimedByUserId: integer('claimed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('shop_code_pool_item_code_uniq').on(table.itemId, table.code),
    index('shop_code_pool_item_status_idx').on(table.itemId, table.status),
    index('shop_code_pool_order_idx').on(table.orderId),
    check('shop_code_pool_status_valid', sql`${table.status} IN ('available', 'claimed', 'disabled')`),
  ]
);

export const shopCodePoolRelations = relations(shopCodePool, ({ one }) => ({
  item: one(shopItems, {
    fields: [shopCodePool.itemId],
    references: [shopItems.id],
  }),
  order: one(shopOrders, {
    fields: [shopCodePool.orderId],
    references: [shopOrders.id],
  }),
  claimedBy: one(users, {
    fields: [shopCodePool.claimedByUserId],
    references: [users.id],
  }),
}));
