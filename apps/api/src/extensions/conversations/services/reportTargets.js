import { and, asc, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  conversations,
  conversationParticipants,
  messages,
  messageDeletions,
  conversationReportSnapshots,
} from '../schema.js';

const CONTEXT_WINDOW_HALF = 5;
const CONVERSATION_SNAPSHOT_LIMIT = 10;

const SNAPSHOT_MESSAGE_FIELDS = {
  id: messages.id,
  senderId: messages.senderId,
  type: messages.type,
  content: messages.content,
  isRecalled: messages.isRecalled,
  createdAt: messages.createdAt,
  senderUsername: users.username,
  senderName: users.name,
};

function serializeSnapshotMessage(row, targetMessageId = null) {
  const isTarget = targetMessageId != null && row.id === targetMessageId;
  // 隐私保护：上下文中在举报前就已撤回的非目标消息不泄露原文
  const maskedContent =
    row.isRecalled && !isTarget ? '[该消息在举报前已撤回]' : row.content;

  return {
    id: row.id,
    senderId: row.senderId,
    senderUsername: row.senderUsername || null,
    senderName: row.senderName || null,
    type: row.type || 'text',
    content: maskedContent,
    isRecalled: Boolean(row.isRecalled),
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    isTarget,
  };
}

async function getActiveParticipant(conversationId, userId) {
  const [participant] = await db
    .select({
      id: conversationParticipants.id,
      clearedBeforeMessageId: conversationParticipants.clearedBeforeMessageId,
    })
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.userId, userId),
        isNull(conversationParticipants.leftAt)
      )
    )
    .limit(1);
  return participant || null;
}

async function getSavedSnapshot(reportId) {
  if (!reportId) return null;
  const [snap] = await db
    .select({ snapshot: conversationReportSnapshots.snapshot })
    .from(conversationReportSnapshots)
    .where(eq(conversationReportSnapshots.reportId, reportId))
    .limit(1);
  return snap?.snapshot || null;
}

function buildReporterVisibilityConditions(
  conversationId,
  reporterId,
  clearedBeforeMessageId
) {
  const conds = [
    eq(messages.conversationId, conversationId),
    sql`NOT EXISTS (
      SELECT 1 FROM message_deletions md
      WHERE md.message_id = ${messages.id} AND md.user_id = ${reporterId}
    )`,
  ];
  if (clearedBeforeMessageId) {
    conds.push(gt(messages.id, clearedBeforeMessageId));
  }
  return conds;
}

/**
 * 向底座 fastify.reports 注册站内信举报目标（'message' 与 'conversation'）
 */
export function registerConversationReportTargets(fastify) {
  if (!fastify.reports) return;

  fastify.reports.registerTarget('message', {
    label: '站内信消息',

    async exists(targetId, ctx = {}) {
      const [msg] = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          isRecalled: messages.isRecalled,
        })
        .from(messages)
        .where(eq(messages.id, targetId))
        .limit(1);

      if (!msg || msg.isRecalled) return { exists: false };

      if (ctx.reporterId) {
        const participant = await getActiveParticipant(
          msg.conversationId,
          ctx.reporterId
        );
        if (!participant) return { exists: false };
        if (
          participant.clearedBeforeMessageId &&
          msg.id <= participant.clearedBeforeMessageId
        ) {
          return { exists: false };
        }
        const [deleted] = await db
          .select({ messageId: messageDeletions.messageId })
          .from(messageDeletions)
          .where(
            and(
              eq(messageDeletions.messageId, msg.id),
              eq(messageDeletions.userId, ctx.reporterId)
            )
          )
          .limit(1);
        if (deleted) return { exists: false };
      }

      return { exists: true, name: `消息 #${msg.id}` };
    },

    async onReportCreated(report) {
      const [targetMsg] = await db
        .select({
          ...SNAPSHOT_MESSAGE_FIELDS,
          conversationId: messages.conversationId,
        })
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(eq(messages.id, report.targetId))
        .limit(1);

      if (!targetMsg) return;

      const participant = await getActiveParticipant(
        targetMsg.conversationId,
        report.reporterId
      );
      const visConds = buildReporterVisibilityConditions(
        targetMsg.conversationId,
        report.reporterId,
        participant?.clearedBeforeMessageId
      );

      const beforeRows = await db
        .select(SNAPSHOT_MESSAGE_FIELDS)
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(and(...visConds, lte(messages.id, targetMsg.id)))
        .orderBy(desc(messages.id))
        .limit(CONTEXT_WINDOW_HALF + 1);

      const afterRows = await db
        .select(SNAPSHOT_MESSAGE_FIELDS)
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(and(...visConds, gt(messages.id, targetMsg.id)))
        .orderBy(asc(messages.id))
        .limit(CONTEXT_WINDOW_HALF);

      const combined = [...beforeRows.reverse(), ...afterRows];

      const snapshot = {
        conversationId: targetMsg.conversationId,
        targetMessageId: targetMsg.id,
        excerpt: targetMsg.content.slice(0, 200),
        reportedUser: targetMsg.senderId
          ? {
              id: targetMsg.senderId,
              username: targetMsg.senderUsername || null,
              name: targetMsg.senderName || null,
            }
          : null,
        capturedAt: new Date().toISOString(),
        messages: combined.map((row) =>
          serializeSnapshotMessage(row, targetMsg.id)
        ),
      };

      await db
        .insert(conversationReportSnapshots)
        .values({
          reportId: report.id,
          reportType: 'message',
          conversationId: targetMsg.conversationId,
          targetMessageId: targetMsg.id,
          reporterId: report.reporterId,
          snapshot,
        })
        .onConflictDoNothing();
    },

    async getDetail(targetId, ctx = {}) {
      const saved = await getSavedSnapshot(ctx.reportId);
      if (saved) return saved;

      const [msg] = await db
        .select({
          ...SNAPSHOT_MESSAGE_FIELDS,
          conversationId: messages.conversationId,
        })
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(eq(messages.id, targetId))
        .limit(1);

      if (!msg) return null;

      return {
        conversationId: msg.conversationId,
        targetMessageId: msg.id,
        excerpt: msg.isRecalled ? '[该消息已撤回]' : msg.content.slice(0, 200),
        reportedUser: msg.senderId
          ? {
              id: msg.senderId,
              username: msg.senderUsername || null,
              name: msg.senderName || null,
            }
          : null,
        messages: [serializeSnapshotMessage(msg, msg.id)],
      };
    },
  });

  fastify.reports.registerTarget('conversation', {
    label: '站内信会话',

    async exists(targetId, ctx = {}) {
      const [conv] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, targetId))
        .limit(1);

      if (!conv) return { exists: false };

      if (ctx.reporterId) {
        const participant = await getActiveParticipant(conv.id, ctx.reporterId);
        if (!participant) return { exists: false };
      }

      return { exists: true, name: `会话 #${conv.id}` };
    },

    async onReportCreated(report) {
      const conversationId = report.targetId;
      const participant = await getActiveParticipant(
        conversationId,
        report.reporterId
      );
      const visConds = buildReporterVisibilityConditions(
        conversationId,
        report.reporterId,
        participant?.clearedBeforeMessageId
      );

      const recentRows = await db
        .select(SNAPSHOT_MESSAGE_FIELDS)
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(and(...visConds))
        .orderBy(desc(messages.id))
        .limit(CONVERSATION_SNAPSHOT_LIMIT);

      const [otherMember] = await db
        .select({
          id: users.id,
          username: users.username,
          name: users.name,
        })
        .from(conversationParticipants)
        .innerJoin(users, eq(users.id, conversationParticipants.userId))
        .where(
          and(
            eq(conversationParticipants.conversationId, conversationId),
            sql`${conversationParticipants.userId} <> ${report.reporterId}`
          )
        )
        .limit(1);

      const ordered = recentRows.reverse();
      const serialized = ordered.map((row) => serializeSnapshotMessage(row, null));
      const latest = serialized[serialized.length - 1];

      const snapshot = {
        conversationId,
        targetMessageId: null,
        excerpt: latest ? latest.content.slice(0, 200) : '（会话暂无可见消息）',
        reportedUser: otherMember || null,
        capturedAt: new Date().toISOString(),
        messages: serialized,
      };

      await db
        .insert(conversationReportSnapshots)
        .values({
          reportId: report.id,
          reportType: 'conversation',
          conversationId,
          targetMessageId: null,
          reporterId: report.reporterId,
          snapshot,
        })
        .onConflictDoNothing();
    },

    async getDetail(targetId, ctx = {}) {
      const saved = await getSavedSnapshot(ctx.reportId);
      if (saved) return saved;

      return {
        conversationId: targetId,
        targetMessageId: null,
        excerpt: `会话 #${targetId}`,
        reportedUser: null,
        messages: [],
      };
    },
  });

  fastify.log.debug('[会话] 已向举报注册表注册目标: message / conversation');
}
