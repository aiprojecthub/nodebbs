import {
  integer,
  bigint,
  pgTable,
  varchar,
  text,
  timestamp,
  boolean,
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
    type: varchar('type', { length: 20 }).notNull(), // 'avatar_frame', 'badge', 'custom'
    // 商品消耗类型
    // 'non_consumable': 非消耗品，只能拥有一个（头像框、勋章）
    // 'consumable': 消耗品，可重复购买、使用即消耗（改名卡、置顶卡）
    consumeType: varchar('consume_type', { length: 20 }).notNull().default('non_consumable'),
    name: varchar('name', { length: 100 }).notNull(), // 商品名称
    description: text('description'), // 商品描述
    price: bigint('price', { mode: 'number' }).notNull(), // 价格（最小货币单位）
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .default(DEFAULT_CURRENCY_CODE)
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }), // 货币类型
    imageUrl: varchar('image_url', { length: 500 }), // 商品图片
    stock: integer('stock'), // 库存（null=无限）
    // 单用户最大持有数量（null=无限，non_consumable 自动视为 1）
    maxOwn: integer('max_own'),
    isActive: boolean('is_active').notNull().default(true), // 是否上架
    metadata: text('metadata'), // JSON 格式的商品数据（如 CSS 样式、时长配置等）
    displayOrder: integer('display_order').notNull().default(0), // 排序
  },
  (table) => [
    index('shop_items_type_idx').on(table.type),
    index('shop_items_is_active_idx').on(table.isActive),
    index('shop_items_display_order_idx').on(table.displayOrder),
    index('shop_items_consume_type_idx').on(table.consumeType),
    check('shop_items_price_non_negative', sql`${table.price} >= 0`),
    check('shop_items_stock_non_negative', sql`${table.stock} IS NULL OR ${table.stock} >= 0`),
  ]
);

export const shopItemsRelations = relations(shopItems, ({ many }) => ({
  userItems: many(userItems),
  orders: many(shopOrders),
}));

// ============ 商城订单表（含成交快照，原生兼容 P2 外部支付状态机） ============
export const shopOrders = pgTable(
  'shop_orders',
  {
    ...$defaults,
    orderNo: varchar('order_no', { length: 64 }).notNull().unique(),
    buyerUserId: integer('buyer_user_id').references(() => users.id, { onDelete: 'set null' }),
    recipientUserId: integer('recipient_user_id').references(() => users.id, { onDelete: 'set null' }),
    orderType: varchar('order_type', { length: 20 }).notNull().default('purchase'), // 'purchase' | 'gift'

    // 商品关联与成交快照（商品后续改价/改名不影响订单历史）
    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'restrict' }),
    itemSnapshot: text('item_snapshot').notNull(), // JSON: { id, name, type, consumeType, unitPrice, currencyCode, imageUrl, metadata }
    quantity: integer('quantity').notNull().default(1),
    unitPrice: bigint('unit_price', { mode: 'number' }).notNull(),
    totalAmount: bigint('total_amount', { mode: 'number' }).notNull(),
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .default(DEFAULT_CURRENCY_CODE)
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),

    // 结算渠道与状态机
    paymentChannel: varchar('payment_channel', { length: 30 }).notNull().default('ledger'), // 'ledger' | 'external_payment'
    paymentOrderNo: varchar('payment_order_no', { length: 64 }), // P2 关联 payment_orders.order_no
    ledgerTransactionId: integer('ledger_transaction_id').references(() => sysTransactions.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),

    // pending -> paid -> fulfilled | cancelled | refunded
    status: varchar('status', { length: 20 }).notNull().default('fulfilled'),
    giftMessage: varchar('gift_message', { length: 200 }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    metadata: text('metadata'),
  },
  (table) => [
    index('shop_orders_buyer_idx').on(table.buyerUserId, table.createdAt),
    index('shop_orders_recipient_idx').on(table.recipientUserId),
    index('shop_orders_item_idx').on(table.itemId),
    index('shop_orders_status_idx').on(table.status),
    index('shop_orders_payment_no_idx').on(table.paymentOrderNo),
    uniqueIndex('shop_orders_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    check('shop_orders_quantity_positive', sql`${table.quantity} > 0`),
    check('shop_orders_unit_price_non_negative', sql`${table.unitPrice} >= 0`),
    check('shop_orders_total_amount_non_negative', sql`${table.totalAmount} >= 0`),
  ]
);

export const shopOrdersRelations = relations(shopOrders, ({ one }) => ({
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
    isEquipped: boolean('is_equipped').notNull().default(false), // 是否装备中（非消耗品用）
    // 持有数量（消耗品/订阅型累加，非消耗品固定为 1）
    quantity: integer('quantity').notNull().default(1),
    // 记录状态：active=可用，exhausted=已用尽
    status: varchar('status', { length: 20 }).notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }), // 过期时间（null=永久）
    metadata: text('metadata'), // 储存赠送信息等 { fromUserId, message, giftedAt }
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

export const userItemsRelations = relations(userItems, ({ one, many }) => ({
  user: one(users, {
    fields: [userItems.userId],
    references: [users.id],
  }),
  item: one(shopItems, {
    fields: [userItems.itemId],
    references: [shopItems.id],
  }),
  logs: many(userItemLogs),
}));

// ============ 道具使用/激活记录表 ============
// 双重职责：审计日志 + 激活型效果实例追踪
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
    // 使用场景标识：topic_pin / rename / vip_activate 等
    action: varchar('action', { length: 50 }).notNull(),
    // 关联的目标对象（可选）
    targetType: varchar('target_type', { length: 20 }), // 'topic' / 'user' / null
    targetId: integer('target_id'),
    // 消耗量（一般为 1，批量场景可能大于 1）
    quantityUsed: integer('quantity_used').notNull().default(1),
    // 效果生命周期状态
    // completed: 瞬时消耗已完结
    status: varchar('status', { length: 20 }).notNull().default('completed'),
    // 效果到期时间（预留字段）
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    metadata: text('metadata'), // JSON: { duration, originalName, ... }
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('user_item_logs_user_id_idx').on(table.userId),
    index('user_item_logs_item_id_idx').on(table.itemId),
    index('user_item_logs_user_item_id_idx').on(table.userItemId),
    index('user_item_logs_action_idx').on(table.action),
    index('user_item_logs_status_idx').on(table.status),
    index('user_item_logs_created_at_idx').on(table.createdAt),
  ]
);

export const userItemLogsRelations = relations(userItemLogs, ({ one }) => ({
  user: one(users, {
    fields: [userItemLogs.userId],
    references: [users.id],
  }),
  item: one(shopItems, {
    fields: [userItemLogs.itemId],
    references: [shopItems.id],
  }),
  userItem: one(userItems, {
    fields: [userItemLogs.userItemId],
    references: [userItems.id],
  }),
}));
