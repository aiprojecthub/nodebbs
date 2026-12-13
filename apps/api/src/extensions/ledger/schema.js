import {
  integer,
  pgTable,
  varchar,
  text,
  timestamp,
  boolean,
  index,
  unique,
  uniqueIndex,
  bigint,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import { $defaults } from '../../db/columns.js';

// ============ Ledger Tables ============

// 1. Currencies (货币定义)
export const sysCurrencies = pgTable(
  'sys_currencies',
  {
    ...$defaults,
    code: varchar('code', { length: 20 }).notNull().unique(), // e.g., 'credits', 'gold'
    name: varchar('name', { length: 50 }).notNull(), // e.g., '积分', '金币'
    symbol: varchar('symbol', { length: 10 }), // e.g., 'pts', '￥'
    precision: integer('precision').notNull().default(0), // 小数位，0表示整数，2表示按分存储
    kind: varchar('kind', { length: 30 }).notNull().default('virtual_points'), // 'virtual_points' | 'paid_coin' | 'fiat_balance'
    isActive: boolean('is_active').notNull().default(true),
    metadata: text('metadata'), // JSON 配置，如汇率、图标等
    config: text('config'), // JSON 业务规则配置 (如奖励规则)
  },
  (table) => [
    index('sys_currencies_code_idx').on(table.code),
    check('sys_currencies_precision_range', sql`${table.precision} >= 0 AND ${table.precision} <= 8`),
  ]
);

export const sysCurrenciesRelations = relations(sysCurrencies, ({ many }) => ({
  accounts: many(sysAccounts),
}));

// 2. Accounts (用户账户/钱包)
export const sysAccounts = pgTable(
  'sys_accounts',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0), // 可用余额（最小货币单位）
    frozenBalance: bigint('frozen_balance', { mode: 'number' }).notNull().default(0), // 冻结余额（担保/提现审核/预授权）
    totalEarned: bigint('total_earned', { mode: 'number' }).notNull().default(0),
    totalSpent: bigint('total_spent', { mode: 'number' }).notNull().default(0),
    isFrozen: boolean('is_frozen').notNull().default(false),
  },
  (table) => [
    unique().on(table.userId, table.currencyCode),
    index('sys_accounts_user_idx').on(table.userId),
    index('sys_accounts_currency_idx').on(table.currencyCode),
    check('sys_accounts_frozen_non_negative', sql`${table.frozenBalance} >= 0`),
  ]
);

export const sysAccountsRelations = relations(sysAccounts, ({ one }) => ({
  user: one(users, {
    fields: [sysAccounts.userId],
    references: [users.id],
  }),
  currency: one(sysCurrencies, {
    fields: [sysAccounts.currencyCode],
    references: [sysCurrencies.code],
  }),
}));

// 3. Transactions (交易流水)
export const sysTransactions = pgTable(
  'sys_transactions',
  {
    ...$defaults,
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    accountId: integer('account_id').references(() => sysAccounts.id, { onDelete: 'set null' }),
    currencyCode: varchar('currency_code', { length: 20 })
      .notNull()
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(), // 正数=收入/解冻，负数=支出/冻结/实扣
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(), // 交易后可用余额
    frozenBalanceAfter: bigint('frozen_balance_after', { mode: 'number' }), // 交易后冻结余额
    direction: varchar('direction', { length: 20 }), // 'credit' | 'debit' | 'hold' | 'release' | 'capture'

    // 交易类型、幂等键与关联
    type: varchar('type', { length: 50 }).notNull(), // e.g., 'transfer', 'grant', 'check_in', 'post_reward'
    referenceType: varchar('reference_type', { length: 50 }), // e.g., 'post', 'shop_order', 'payment_order'
    referenceId: varchar('reference_id', { length: 100 }), // 关联ID (可以是 string 或 int 转 string)
    idempotencyKey: varchar('idempotency_key', { length: 128 }), // 账本级唯一幂等键（防回调/重试重复记账）
    parentTransactionId: integer('parent_transaction_id'), // 关联原流水 ID（用于冲正/解冻/实扣追踪）

    relatedUserId: integer('related_user_id').references(() => users.id, {
      onDelete: 'set null',
    }), // 关联用户 (如转账对象)

    description: text('description'),
    metadata: text('metadata'), // JSON Snapshots, etc.
  },
  (table) => [
    index('sys_transactions_user_idx').on(table.userId),
    index('sys_transactions_account_idx').on(table.accountId),
    index('sys_transactions_currency_idx').on(table.currencyCode),
    index('sys_transactions_type_idx').on(table.type),
    index('sys_transactions_ref_idx').on(table.referenceType, table.referenceId),
    index('sys_transactions_created_at_idx').on(table.createdAt),
    index('sys_transactions_currency_created_idx').on(table.currencyCode, table.createdAt),
    index('sys_transactions_user_currency_created_idx').on(
      table.userId,
      table.currencyCode,
      table.createdAt
    ),
    index('sys_transactions_parent_idx').on(table.parentTransactionId),
    uniqueIndex('sys_transactions_idempotency_key_uniq')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ]
);

export const sysTransactionsRelations = relations(sysTransactions, ({ one }) => ({
  user: one(users, {
    fields: [sysTransactions.userId],
    references: [users.id],
  }),
  account: one(sysAccounts, {
    fields: [sysTransactions.accountId],
    references: [sysAccounts.id],
  }),
  currency: one(sysCurrencies, {
    fields: [sysTransactions.currencyCode],
    references: [sysCurrencies.code],
  }),
  relatedUser: one(users, {
    fields: [sysTransactions.relatedUserId],
    references: [users.id],
    relationName: 'relatedTransactionUser',
  }),
}));

// 4. Ledger Recharge Packages (法币充值虚拟币套餐，配合可选 payment 扩展使用)
export const ledgerRechargePackages = pgTable(
  'ledger_recharge_packages',
  {
    ...$defaults,
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    priceAmount: bigint('price_amount', { mode: 'number' }).notNull(), // 法币售价（分）
    fiatCurrency: varchar('fiat_currency', { length: 10 }).notNull().default('CNY'),
    targetCurrencyCode: varchar('target_currency_code', { length: 20 })
      .notNull()
      .references(() => sysCurrencies.code, { onDelete: 'restrict' }),
    creditAmount: bigint('credit_amount', { mode: 'number' }).notNull(), // 基础到账数量（最小货币单位）
    bonusCurrencyCode: varchar('bonus_currency_code', { length: 20 }).references(
      () => sysCurrencies.code,
      { onDelete: 'restrict' }
    ),
    bonusAmount: bigint('bonus_amount', { mode: 'number' }).notNull().default(0), // 赠送数量（最小货币单位）
    isActive: boolean('is_active').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('ledger_recharge_packages_active_idx').on(table.isActive),
    index('ledger_recharge_packages_display_order_idx').on(table.displayOrder),
    check('ledger_recharge_packages_price_positive', sql`${table.priceAmount} > 0`),
    check('ledger_recharge_packages_credit_positive', sql`${table.creditAmount} > 0`),
    check('ledger_recharge_packages_bonus_non_negative', sql`${table.bonusAmount} >= 0`),
  ]
);
