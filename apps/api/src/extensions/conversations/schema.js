import {
  integer,
  pgTable,
  varchar,
  text,
  timestamp,
  boolean,
  jsonb,
  index,
  unique,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { users, reports } from '../../db/schema.js';
import { $defaults, $createdAt, $updatedAt } from '../../db/columns.js';

// ============ Conversations (通用会话主表) ============
// 支持 direct（1v1 私信）/ group（群聊）/ system（官方系统会话）/ context（业务上下文会话）
export const conversations = pgTable(
  'conversations',
  {
    ...$defaults,
    type: varchar('type', { length: 20 }).notNull().default('direct'),
    // 仅 direct 1v1 会话填充 `dm:<minUserId>:<maxUserId>`，利用部分唯一索引保证并发建会话幂等
    directKey: varchar('direct_key', { length: 64 }),
    // 预留业务上下文（如 order / ticket / topic）
    contextType: varchar('context_type', { length: 40 }),
    contextId: varchar('context_id', { length: 64 }),
    title: varchar('title', { length: 120 }),
    avatar: varchar('avatar', { length: 500 }),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    lastMessageId: integer('last_message_id'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    metadata: jsonb('metadata'),

    // @deprecated 历史 1v1 过渡列（遵循 Expand → Backfill → Contract，下一大版本移除）
    user1Id: integer('user1_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    user2Id: integer('user2_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    user1UnreadCount: integer('user1_unread_count').notNull().default(0),
    user2UnreadCount: integer('user2_unread_count').notNull().default(0),
    isDeletedByUser1: boolean('is_deleted_by_user1').notNull().default(false),
    isDeletedByUser2: boolean('is_deleted_by_user2').notNull().default(false),
  },
  (table) => [
    unique('conversations_user_pair').on(table.user1Id, table.user2Id),
    uniqueIndex('conversations_direct_key_uniq')
      .on(table.directKey)
      .where(sql`${table.directKey} IS NOT NULL`),
    index('conversations_context_idx').on(table.contextType, table.contextId),
    index('conversations_type_idx').on(table.type),
    index('conversations_user1_idx').on(table.user1Id),
    index('conversations_user2_idx').on(table.user2Id),
    index('conversations_last_message_at_idx').on(table.lastMessageAt),
  ]
);

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  creator: one(users, {
    fields: [conversations.createdBy],
    references: [users.id],
    relationName: 'conversationsCreated',
  }),
  user1: one(users, {
    fields: [conversations.user1Id],
    references: [users.id],
    relationName: 'conversationsAsUser1',
  }),
  user2: one(users, {
    fields: [conversations.user2Id],
    references: [users.id],
    relationName: 'conversationsAsUser2',
  }),
  lastMessage: one(messages, {
    fields: [conversations.lastMessageId],
    references: [messages.id],
  }),
  participants: many(conversationParticipants),
  messages: many(messages),
}));

// ============ Conversation Participants (会话成员状态表) ============
export const conversationParticipants = pgTable(
  'conversation_participants',
  {
    ...$defaults,
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 20 }).notNull().default('member'), // owner | admin | member
    unreadCount: integer('unread_count').notNull().default(0),
    lastReadMessageId: integer('last_read_message_id'),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    // O(1) 清空/删除历史水位线：查询消息时仅返回 id > clearedBeforeMessageId
    clearedBeforeMessageId: integer('cleared_before_message_id'),
    isHidden: boolean('is_hidden').notNull().default(false),
    isPinned: boolean('is_pinned').notNull().default(false),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    isMuted: boolean('is_muted').notNull().default(false),
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (table) => [
    unique('conversation_participants_conv_user_uniq').on(
      table.conversationId,
      table.userId
    ),
    index('conversation_participants_conv_idx').on(table.conversationId),
    index('conversation_participants_user_list_idx').on(
      table.userId,
      table.isHidden,
      table.isPinned,
      table.updatedAt
    ),
    index('conversation_participants_user_unread_idx')
      .on(table.userId)
      .where(sql`${table.unreadCount} > 0 AND ${table.isHidden} = false`),
  ]
);

export const conversationParticipantsRelations = relations(
  conversationParticipants,
  ({ one }) => ({
    conversation: one(conversations, {
      fields: [conversationParticipants.conversationId],
      references: [conversations.id],
    }),
    user: one(users, {
      fields: [conversationParticipants.userId],
      references: [users.id],
      relationName: 'conversationParticipations',
    }),
  })
);

// ============ Messages (会话消息表) ============
export const messages = pgTable(
  'messages',
  {
    ...$defaults,
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    // 允许为空以支持系统消息；用户被硬删时保留会话上下文
    senderId: integer('sender_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    type: varchar('type', { length: 20 }).notNull().default('text'), // text | system（预留 image / file / card）
    content: text('content').notNull(),
    metadata: jsonb('metadata'),
    replyToMessageId: integer('reply_to_message_id'),
    clientMessageId: varchar('client_message_id', { length: 64 }),
    isRecalled: boolean('is_recalled').notNull().default(false),
    recalledAt: timestamp('recalled_at', { withTimezone: true }),

    // @deprecated 历史 1v1 过渡列（遵循 Expand → Backfill → Contract，下一大版本移除）
    recipientId: integer('recipient_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    isDeletedBySender: boolean('is_deleted_by_sender').notNull().default(false),
    isDeletedByRecipient: boolean('is_deleted_by_recipient')
      .notNull()
      .default(false),
  },
  (table) => [
    index('messages_conversation_idx').on(table.conversationId),
    index('messages_conversation_id_idx').on(table.conversationId, table.id),
    index('messages_sender_idx').on(table.senderId),
    index('messages_recipient_idx').on(table.recipientId),
    index('messages_is_read_idx').on(table.isRead),
    index('messages_created_at_idx').on(table.createdAt),
    index('messages_conversation_created_at_idx').on(
      table.conversationId,
      table.createdAt
    ),
    uniqueIndex('messages_client_msg_id_uniq')
      .on(table.conversationId, table.senderId, table.clientMessageId)
      .where(sql`${table.clientMessageId} IS NOT NULL`),
  ]
);

export const messagesRelations = relations(messages, ({ one, many }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
    relationName: 'sentMessages',
  }),
  recipient: one(users, {
    fields: [messages.recipientId],
    references: [users.id],
    relationName: 'receivedMessages',
  }),
  deletions: many(messageDeletions),
}));

// ============ Message Deletions (按人单条消息删除记录表) ============
export const messageDeletions = pgTable(
  'message_deletions',
  {
    messageId: integer('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: $createdAt,
  },
  (table) => [
    primaryKey({
      name: 'message_deletions_pk',
      columns: [table.messageId, table.userId],
    }),
    index('message_deletions_user_idx').on(table.userId),
  ]
);

export const messageDeletionsRelations = relations(messageDeletions, ({ one }) => ({
  message: one(messages, {
    fields: [messageDeletions.messageId],
    references: [messages.id],
  }),
  user: one(users, {
    fields: [messageDeletions.userId],
    references: [users.id],
  }),
}));

// ============ User Conversation Preferences (用户站内信隐私偏好表) ============
export const userConversationPreferences = pgTable(
  'user_conversation_preferences',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    // everyone（所有已登录用户）| existing_only（仅已有会话）| disabled（关闭）
    permission: varchar('permission', { length: 20 })
      .notNull()
      .default('everyone'),
    updatedAt: $updatedAt,
  }
);

export const userConversationPreferencesRelations = relations(
  userConversationPreferences,
  ({ one }) => ({
    user: one(users, {
      fields: [userConversationPreferences.userId],
      references: [users.id],
    }),
  })
);

// ============ Conversation Report Snapshots (举报证据上下文快照表) ============
// 举报站内信消息或会话时固化前后若干条上下文，防止对方撤回/删除销毁证据，
// 同时保障管理员仅在受理举报时查阅本次取证片段，不开放无理由翻看用户私信。
export const conversationReportSnapshots = pgTable(
  'conversation_report_snapshots',
  {
    reportId: integer('report_id')
      .primaryKey()
      .references(() => reports.id, { onDelete: 'cascade' }),
    reportType: varchar('report_type', { length: 20 }).notNull(), // 'message' | 'conversation'
    conversationId: integer('conversation_id').notNull(),
    targetMessageId: integer('target_message_id'),
    reporterId: integer('reporter_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: $createdAt,
  },
  (table) => [
    index('conversation_report_snapshots_conv_idx').on(table.conversationId),
  ]
);

export const conversationReportSnapshotsRelations = relations(
  conversationReportSnapshots,
  ({ one }) => ({
    report: one(reports, {
      fields: [conversationReportSnapshots.reportId],
      references: [reports.id],
    }),
    reporter: one(users, {
      fields: [conversationReportSnapshots.reporterId],
      references: [users.id],
    }),
  })
);
