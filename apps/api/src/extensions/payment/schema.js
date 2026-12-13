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
import { $defaults } from '../../db/columns.js';
import { DEFAULT_FIAT_CURRENCY } from './constants.js';

// ============ 1. Payment Providers (支付渠道配置) ============
export const paymentProviders = pgTable(
  'payment_providers',
  {
    ...$defaults,
    provider: varchar('provider', { length: 30 }).notNull().unique(), // 'alipay' | 'wechat'
    displayName: varchar('display_name', { length: 100 }).notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    isSandbox: boolean('is_sandbox').notNull().default(false),
    supportedScenes: text('supported_scenes'), // JSON 数组，如 ["alipay_qr","alipay_page"]
    configEncrypted: text('config_encrypted'), // AES-256-GCM 加密的完整渠道密钥配置 JSON
    publicConfig: text('public_config'), // 非敏感展示配置 JSON（脱敏摘要/自定义回调域名等）
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('payment_providers_provider_idx').on(table.provider),
    index('payment_providers_enabled_idx').on(table.isEnabled),
    index('payment_providers_display_order_idx').on(table.displayOrder),
  ]
);

// ============ 2. Payment Orders (统一外部支付单) ============
export const paymentOrders = pgTable(
  'payment_orders',
  {
    ...$defaults,
    orderNo: varchar('order_no', { length: 64 }).notNull().unique(), // <= 32 字符兼容微信 out_trade_no
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    provider: varchar('provider', { length: 30 }).notNull(), // 'alipay' | 'wechat'
    scene: varchar('scene', { length: 30 }).notNull(), // 'alipay_qr' | 'wechat_native' ...
    bizType: varchar('biz_type', { length: 40 }).notNull(), // 由各业务方自定，如 'ledger_recharge' | 'shop_order' | 'membership_order'
    bizOrderNo: varchar('biz_order_no', { length: 64 }),
    subject: varchar('subject', { length: 128 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(), // 应付法币金额（分）
    refundedAmount: bigint('refunded_amount', { mode: 'number' }).notNull().default(0), // 已退金额（分）
    fiatCurrency: varchar('fiat_currency', { length: 10 }).notNull().default(DEFAULT_FIAT_CURRENCY),
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | paid | closed | failed | partial_refunded | refunded
    providerTradeNo: varchar('provider_trade_no', { length: 128 }), // 支付宝 trade_no / 微信 transaction_id
    idempotencyKey: varchar('idempotency_key', { length: 128 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    bizPayload: text('biz_payload'), // JSON: 业务快照与履约回执
    channelPayload: text('channel_payload'), // JSON: 下单返回（qrCode / redirectUrl 等）
    clientIp: varchar('client_ip', { length: 45 }),
  },
  (table) => [
    index('payment_orders_user_created_idx').on(table.userId, table.createdAt),
    index('payment_orders_status_expires_idx').on(table.status, table.expiresAt),
    index('payment_orders_biz_idx').on(table.bizType, table.bizOrderNo),
    index('payment_orders_provider_trade_idx').on(table.provider, table.providerTradeNo),
    uniqueIndex('payment_orders_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    check('payment_orders_amount_positive', sql`${table.amount} > 0`),
    check(
      'payment_orders_refunded_valid',
      sql`${table.refundedAmount} >= 0 AND ${table.refundedAmount} <= ${table.amount}`
    ),
  ]
);

export const paymentOrdersRelations = relations(paymentOrders, ({ one, many }) => ({
  user: one(users, {
    fields: [paymentOrders.userId],
    references: [users.id],
  }),
  refunds: many(paymentRefunds),
}));

// ============ 3. Payment Refunds (原路退款单) ============
export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    ...$defaults,
    refundNo: varchar('refund_no', { length: 64 }).notNull().unique(),
    paymentOrderId: integer('payment_order_id')
      .notNull()
      .references(() => paymentOrders.id, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(), // 本次退款金额（分）
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | succeeded | failed
    providerRefundNo: varchar('provider_refund_no', { length: 128 }),
    reason: varchar('reason', { length: 200 }),
    operatorUserId: integer('operator_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    rawResponse: text('raw_response'),
  },
  (table) => [
    index('payment_refunds_order_idx').on(table.paymentOrderId),
    index('payment_refunds_status_idx').on(table.status),
    uniqueIndex('payment_refunds_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    check('payment_refunds_amount_positive', sql`${table.amount} > 0`),
  ]
);

export const paymentRefundsRelations = relations(paymentRefunds, ({ one }) => ({
  paymentOrder: one(paymentOrders, {
    fields: [paymentRefunds.paymentOrderId],
    references: [paymentOrders.id],
  }),
  operator: one(users, {
    fields: [paymentRefunds.operatorUserId],
    references: [users.id],
  }),
}));

// ============ 4. Payment Webhook Events (回调事件审计与防重放) ============
export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    ...$defaults,
    provider: varchar('provider', { length: 30 }).notNull(),
    eventId: varchar('event_id', { length: 128 }).notNull(),
    eventType: varchar('event_type', { length: 60 }),
    orderNo: varchar('order_no', { length: 64 }),
    verified: boolean('verified').notNull().default(false),
    processStatus: varchar('process_status', { length: 20 }).notNull().default('received'), // received | processed | ignored | failed
    errorMessage: text('error_message'),
    rawHeaders: text('raw_headers'),
    rawBody: text('raw_body'),
  },
  (table) => [
    uniqueIndex('payment_webhook_events_provider_event_uniq').on(table.provider, table.eventId),
    index('payment_webhook_events_order_idx').on(table.orderNo),
    index('payment_webhook_events_created_idx').on(table.createdAt),
  ]
);
