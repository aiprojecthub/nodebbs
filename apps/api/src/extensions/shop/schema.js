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
    type: varchar('type', { length: 30 }).notNull(), // 'avatar_frame', 'badge', 'physical', 'prize', 'custom' ...
    // 商城前端展示分类（与业务履约类型解耦）
    category: varchar('category', { length: 40 }).notNull().default('general'),
    // 履约模式：instant_inventory(入背包) | instant_grant(即时授权) | async_manual(实物/人工异步发货) | code_delivery(卡密交付)
    fulfillmentMode: varchar('fulfillment_mode', { length: 30 }).notNull().default('instant_inventory'),
    // 库存来源：counter(数字库存/null不限) | code_pool(由 shop_code_pool 实时计算)
    stockMode: varchar('stock_mode', { length: 20 }).notNull().default('counter'),
    // 商品消耗类型（主要作用于 instant_inventory 背包型商品）
    // 'non_consumable': 非消耗品，只能拥有一个（头像框、勋章）
    // 'consumable': 消耗品，可重复购买、使用即消耗（改名卡、置顶卡）
    consumeType: varchar('consume_type', { length: 20 }).notNull().default('non_consumable'),
    name: varchar('name', { length: 100 }).notNull(), // 商品名称
    description: text('description'), // 商品描述
    // 是否允许使用站内货币结算（设为 false 可配置「仅人民币直购」商品）
    allowLedgerPay: boolean('allow_ledger_pay').notNull().default(true),
    price: bigint('price', { mode: 'number' }).notNull().default(0), // 站内货币价格（最小货币单位）
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .default(DEFAULT_CURRENCY_CODE)
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }), // 站内货币类型
    // 人民币直购单价（分，可选；>0 即支持微信/支付宝直购）
    fiatPriceFen: bigint('fiat_price_fen', { mode: 'number' }),
    imageUrl: varchar('image_url', { length: 500 }), // 商品图片
    stock: integer('stock'), // 库存（null=无限）
    // 单用户最大持有数量（null=无限，仅背包型商品有效；non_consumable 自动视为 1）
    maxOwn: integer('max_own'),
    // 单用户历史累计限购总量（null=不限，统计非取消/非退款订单）
    maxPurchasePerUser: integer('max_purchase_per_user'),
    // 有效天数（null=永久有效，>0=限时天数，适用于头像框、勋章等装饰/荣誉类商品）
    durationDays: integer('duration_days'),
    // 是否允许赠送好友（实物/限量奖品等可关闭）
    isGiftable: boolean('is_giftable').notNull().default(true),
    // 上架销售时间窗（null 表示不限制）
    saleStartAt: timestamp('sale_start_at', { withTimezone: true }),
    saleEndAt: timestamp('sale_end_at', { withTimezone: true }),
    // 下单信息收集表单定义（如实物收货地址、领奖联系方式）
    checkoutSchema: jsonb('checkout_schema'),
    isActive: boolean('is_active').notNull().default(true), // 是否上架
    metadata: text('metadata'), // JSON 格式的商品数据（如 CSS 样式、时长配置等）
    displayOrder: integer('display_order').notNull().default(0), // 排序
  },
  (table) => [
    index('shop_items_type_idx').on(table.type),
    index('shop_items_category_idx').on(table.category),
    index('shop_items_fulfillment_mode_idx').on(table.fulfillmentMode),
    index('shop_items_is_active_idx').on(table.isActive),
    index('shop_items_display_order_idx').on(table.displayOrder),
    index('shop_items_consume_type_idx').on(table.consumeType),
    check('shop_items_price_non_negative', sql`${table.price} >= 0`),
    check('shop_items_stock_non_negative', sql`${table.stock} IS NULL OR ${table.stock} >= 0`),
    check('shop_items_fiat_price_positive', sql`${table.fiatPriceFen} IS NULL OR ${table.fiatPriceFen} > 0`),
    check('shop_items_max_own_positive', sql`${table.maxOwn} IS NULL OR ${table.maxOwn} > 0`),
    check('shop_items_max_purchase_positive', sql`${table.maxPurchasePerUser} IS NULL OR ${table.maxPurchasePerUser} > 0`),
    check('shop_items_duration_days_positive', sql`${table.durationDays} IS NULL OR ${table.durationDays} > 0`),
    check('shop_items_sale_window_valid', sql`${table.saleStartAt} IS NULL OR ${table.saleEndAt} IS NULL OR ${table.saleEndAt} > ${table.saleStartAt}`),
    check('shop_items_stock_mode_valid', sql`${table.stockMode} IN ('counter', 'code_pool')`),
    check('shop_items_code_delivery_requires_pool', sql`${table.fulfillmentMode} <> 'code_delivery' OR ${table.stockMode} = 'code_pool'`),
    check('shop_items_has_pay_channel', sql`${table.allowLedgerPay} = true OR ${table.fiatPriceFen} IS NOT NULL`),
  ]
);

export const shopItemsRelations = relations(shopItems, ({ many }) => ({
  userItems: many(userItems),
  orders: many(shopOrders),
  codePool: many(shopCodePool),
}));

// ============ 商城订单表（含成交快照，原生兼容 P2 外部支付状态机） ============
export const shopOrders = pgTable(
  'shop_orders',
  {
    ...$defaults,
    orderNo: varchar('order_no', { length: 64 }).notNull().unique(),
    buyerUserId: integer('buyer_user_id').references(() => users.id, { onDelete: 'set null' }),
    recipientUserId: integer('recipient_user_id').references(() => users.id, { onDelete: 'set null' }),
    orderType: varchar('order_type', { length: 20 }).notNull().default('purchase'), // 'purchase' | 'gift' | 'admin_grant'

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
    fulfillmentMode: varchar('fulfillment_mode', { length: 30 }).notNull().default('instant_inventory'),
    paymentChannel: varchar('payment_channel', { length: 30 }).notNull().default('ledger'), // 'ledger' | 'external_payment'
    // 实际结算币种与金额（站内支付为对应币种与最小单位；法币直购为 'CNY' 与分）
    settledCurrency: varchar('settled_currency', { length: 20 }),
    settledUnitAmount: bigint('settled_unit_amount', { mode: 'number' }),
    settledTotalAmount: bigint('settled_total_amount', { mode: 'number' }),
    paymentOrderNo: varchar('payment_order_no', { length: 64 }), // P2 关联 payment_orders.order_no
    ledgerTransactionId: integer('ledger_transaction_id').references(() => sysTransactions.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),

    // pending -> awaiting_fulfillment -> shipped -> fulfilled | cancelled | refunded
    status: varchar('status', { length: 24 }).notNull().default('fulfilled'),
    giftMessage: varchar('gift_message', { length: 200 }),
    // 买家提交的收货/领奖表单快照
    buyerFormData: jsonb('buyer_form_data'),
    // 管理员录入的物流/发奖履约信息 { carrier, trackingNo, remark, shippedBy }
    shippingInfo: jsonb('shipping_info'),
    // 履约处理器返回回执（如发码回执、外部授权结果等）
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
    index('shop_orders_fulfillment_mode_idx').on(table.fulfillmentMode),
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
  deliverables: many(shopOrderDeliverables),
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

// ============ 商城卡密/码类商品池（外站邀请码、第三方激活码、管理员导入的本站码等） ============
export const shopCodePool = pgTable(
  'shop_code_pool',
  {
    ...$defaults,
    itemId: integer('item_id')
      .notNull()
      .references(() => shopItems.id, { onDelete: 'cascade' }),
    code: text('code').notNull(), // 卡密/邀请码主体
    secret: text('secret'), // 可选附加信息（密码/PIN/兑换链接）
    // 该条码最多可被领取多少份：1=一码一用，>1=一码多用，null=无限次发放共享码
    maxClaims: integer('max_claims').default(1),
    claimedCount: integer('claimed_count').notNull().default(0),
    // available | exhausted | disabled
    status: varchar('status', { length: 20 }).notNull().default('available'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    batchNo: varchar('batch_no', { length: 64 }),
    note: varchar('note', { length: 200 }),
  },
  (table) => [
    uniqueIndex('shop_code_pool_item_code_uniq').on(table.itemId, table.code),
    index('shop_code_pool_item_status_idx').on(table.itemId, table.status),
    index('shop_code_pool_batch_idx').on(table.batchNo),
    index('shop_code_pool_expires_idx').on(table.expiresAt),
    check('shop_code_pool_claimed_non_negative', sql`${table.claimedCount} >= 0`),
    check('shop_code_pool_max_claims_valid', sql`${table.maxClaims} IS NULL OR ${table.maxClaims} > 0`),
    check(
      'shop_code_pool_claimed_within_max',
      sql`${table.maxClaims} IS NULL OR ${table.claimedCount} <= ${table.maxClaims}`
    ),
  ]
);

export const shopCodePoolRelations = relations(shopCodePool, ({ one, many }) => ({
  item: one(shopItems, {
    fields: [shopCodePool.itemId],
    references: [shopItems.id],
  }),
  deliverables: many(shopOrderDeliverables),
}));

// ============ 商城订单交付物明细表（解耦订单凭证与背包） ============
export const shopOrderDeliverables = pgTable(
  'shop_order_deliverables',
  {
    ...$defaults,
    orderId: integer('order_id')
      .notNull()
      .references(() => shopOrders.id, { onDelete: 'cascade' }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    deliverableType: varchar('deliverable_type', { length: 30 }).notNull().default('pool_code'), // 'pool_code' | 'digital_voucher' | 'manual_prize'
    sourcePoolId: integer('source_pool_id').references(() => shopCodePool.id, { onDelete: 'set null' }),
    payload: jsonb('payload').notNull(), // { code, secret, note, expiresAt, usageGuide }
    status: varchar('status', { length: 20 }).notNull().default('issued'), // 'issued' | 'viewed' | 'revoked'
    viewedAt: timestamp('viewed_at', { withTimezone: true }),
  },
  (table) => [
    index('shop_order_deliverables_order_idx').on(table.orderId),
    index('shop_order_deliverables_owner_idx').on(table.ownerUserId),
    index('shop_order_deliverables_pool_idx').on(table.sourcePoolId),
  ]
);

export const shopOrderDeliverablesRelations = relations(shopOrderDeliverables, ({ one }) => ({
  order: one(shopOrders, {
    fields: [shopOrderDeliverables.orderId],
    references: [shopOrders.id],
  }),
  owner: one(users, {
    fields: [shopOrderDeliverables.ownerUserId],
    references: [users.id],
  }),
  sourcePool: one(shopCodePool, {
    fields: [shopOrderDeliverables.sourcePoolId],
    references: [shopCodePool.id],
  }),
}));
