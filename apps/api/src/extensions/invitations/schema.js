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
import { $defaults } from '../../db/columns.js';

// ============ Invitation Codes (邀请码) ============
export const invitationCodes = pgTable(
  'invitation_codes',
  {
    ...$defaults,
    code: varchar('code', { length: 32 }).notNull().unique(),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    usedBy: integer('used_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    maxUses: integer('max_uses').notNull().default(1),
    usedCount: integer('used_count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    note: text('note'),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => [
    index('invitation_codes_code_idx').on(table.code),
    index('invitation_codes_created_by_idx').on(table.createdBy),
    index('invitation_codes_used_by_idx').on(table.usedBy),
    index('invitation_codes_status_idx').on(table.status),
    index('invitation_codes_created_at_idx').on(table.createdAt),
    index('invitation_codes_expires_at_idx').on(table.expiresAt),
  ]
);

export const invitationCodesRelations = relations(
  invitationCodes,
  ({ one }) => ({
    creator: one(users, {
      fields: [invitationCodes.createdBy],
      references: [users.id],
      relationName: 'createdInvitations',
    }),
    user: one(users, {
      fields: [invitationCodes.usedBy],
      references: [users.id],
      relationName: 'usedInvitations',
    }),
  })
);
