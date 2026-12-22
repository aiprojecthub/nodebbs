import {
  integer,
  pgTable,
  text,
  index,
  unique,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import { $defaults } from '../../db/columns.js';

// ============ Blocked Users (拉黑用户) ============
export const blockedUsers = pgTable(
  'blocked_users',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedUserId: integer('blocked_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason'),
  },
  (table) => [
    index('blocked_users_user_idx').on(table.userId),
    index('blocked_users_blocked_user_idx').on(table.blockedUserId),
    unique('unique_block').on(table.userId, table.blockedUserId),
  ]
);

export const blockedUsersRelations = relations(blockedUsers, ({ one }) => ({
  user: one(users, {
    fields: [blockedUsers.userId],
    references: [users.id],
    relationName: 'blocker',
  }),
  blockedUser: one(users, {
    fields: [blockedUsers.blockedUserId],
    references: [users.id],
    relationName: 'blocked',
  }),
}));
