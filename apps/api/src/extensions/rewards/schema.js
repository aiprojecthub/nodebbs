import {
  integer,
  pgTable,
  varchar,
  text,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import { DEFAULT_CURRENCY_CODE } from '../ledger/constants.js';
import { $defaults } from '../../db/columns.js';

// ============ Rewards System Tables ============

// 用户签到/活跃记录表
export const userCheckIns = pgTable(
  'user_check_ins',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
      .unique(),
    lastCheckInDate: timestamp('last_check_in_date', { withTimezone: true }), // 最后签到日期
    checkInStreak: integer('check_in_streak').notNull().default(0), // 连续签到天数
  },
  (table) => [
    index('user_check_ins_user_idx').on(table.userId),
  ]
);

export const userCheckInsRelations = relations(userCheckIns, ({ one }) => ({
  user: one(users, {
    fields: [userCheckIns.userId],
    references: [users.id],
  }),
}));

// 通用内容打赏记录表
// 注：物理表名沿用 post_rewards、目标列沿用 post_id 以确保既有库零迁移成本平滑兼容；
//     已解除对论坛 posts 表的外键约束，新增 target_type（默认 'post'）以支持任意业务模块注册打赏目标。
export const postRewards = pgTable(
  'post_rewards',
  {
    ...$defaults,
    targetType: varchar('target_type', { length: 30 }).notNull().default('post'),
    postId: integer('post_id').notNull(), // 目标实体 ID（历史列名保留，语义为 targetId）
    fromUserId: integer('from_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    toUserId: integer('to_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount: integer('amount').notNull(), // 打赏金额
    currency: varchar('currency', { length: 20 }).default(DEFAULT_CURRENCY_CODE), // 支持多币种打赏
    message: text('message'), // 打赏留言
  },
  (table) => [
    index('post_rewards_post_idx').on(table.postId),
    index('post_rewards_target_idx').on(table.targetType, table.postId),
    index('post_rewards_from_user_idx').on(table.fromUserId),
    index('post_rewards_to_user_idx').on(table.toUserId),
    index('post_rewards_created_at_idx').on(table.createdAt),
  ]
);

export const postRewardsRelations = relations(postRewards, ({ one }) => ({
  fromUser: one(users, {
    fields: [postRewards.fromUserId],
    references: [users.id],
    relationName: 'sentRewards',
  }),
  toUser: one(users, {
    fields: [postRewards.toUserId],
    references: [users.id],
    relationName: 'receivedRewards',
  }),
}));
