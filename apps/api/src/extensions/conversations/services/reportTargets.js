import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { truncateText } from '../../../utils/normalization.js';
import {
  MAX_SNAPSHOT_CONTENT_LENGTH,
  MAX_SNAPSHOT_EXCERPT_LENGTH,
  REPORT_SEVERITY,
} from '../../../services/reports/constants.js';
import {
  conversations,
  conversationParticipants,
  messages,
  messageDeletions,
} from '../schema.js';

const CONTEXT_WINDOW_HALF = 5;
const CONVERSATION_SNAPSHOT_LIMIT = 10;

const CONVERSATION_REPORT_REASONS = [
  {
    key: 'scam',
    label: '诈骗引流',
    defaultReason: '对方在站内信中涉嫌实施诈骗、钓鱼链接或非法引流',
    severity: REPORT_SEVERITY.HIGH,
    requireDetail: false,
  },
  {
    key: 'harassment',
    label: '恶意骚扰',
    defaultReason: '对方在站内信中存在辱骂、威胁或持续恶意骚扰行为',
    severity: REPORT_SEVERITY.HIGH,
    requireDetail: false,
  },
  {
    key: 'spam',
    label: '垃圾广告',
    defaultReason: '对方通过站内信发送垃圾广告或违规营销推广信息',
    severity: REPORT_SEVERITY.MEDIUM,
    requireDetail: false,
  },
  {
    key: 'illegal',
    label: '违法违规',
    defaultReason: '站内信内容涉嫌违法违规、低俗色情或敏感违禁信息',
    severity: REPORT_SEVERITY.CRITICAL,
    requireDetail: false,
  },
  {
    key: 'other',
    label: '其他原因',
    defaultReason: '',
    severity: REPORT_SEVERITY.LOW,
    requireDetail: true,
  },
];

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

async function captureMessageContext(targetId, reporterId) {
  const [targetMsg] = await db
    .select({
      ...SNAPSHOT_MESSAGE_FIELDS,
      conversationId: messages.conversationId,
    })
    .from(messages)
    .leftJoin(users, eq(messages.senderId, users.id))
    .where(eq(messages.id, targetId))
    .limit(1);

  if (!targetMsg) return null;

  const participant = reporterId
    ? await getActiveParticipant(targetMsg.conversationId, reporterId)
    : null;
  const visConds = reporterId
    ? buildReporterVisibilityConditions(
        targetMsg.conversationId,
        reporterId,
        participant?.clearedBeforeMessageId
      )
    : [eq(messages.conversationId, targetMsg.conversationId)];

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
  const serialized = combined.map((row) => serializeSnapshotMessage(row, targetMsg.id));

  return {
    targetMsg,
    conversationId: targetMsg.conversationId,
    targetMessageId: targetMsg.id,
    excerpt: truncateText(targetMsg.content, MAX_SNAPSHOT_EXCERPT_LENGTH),
    reportedUser: targetMsg.senderId
      ? {
          id: targetMsg.senderId,
          username: targetMsg.senderUsername || null,
          name: targetMsg.senderName || null,
        }
      : null,
    capturedAt: new Date().toISOString(),
    messages: serialized,
  };
}

async function captureConversationContext(conversationId, reporterId) {
  const participant = reporterId
    ? await getActiveParticipant(conversationId, reporterId)
    : null;
  const visConds = reporterId
    ? buildReporterVisibilityConditions(
        conversationId,
        reporterId,
        participant?.clearedBeforeMessageId
      )
    : [eq(messages.conversationId, conversationId)];

  const recentRows = await db
    .select(SNAPSHOT_MESSAGE_FIELDS)
    .from(messages)
    .leftJoin(users, eq(messages.senderId, users.id))
    .where(and(...visConds))
    .orderBy(desc(messages.id))
    .limit(CONVERSATION_SNAPSHOT_LIMIT);

  const otherWhere = reporterId
    ? and(
        eq(conversationParticipants.conversationId, conversationId),
        sql`${conversationParticipants.userId} <> ${reporterId}`
      )
    : eq(conversationParticipants.conversationId, conversationId);

  const [otherMember] = await db
    .select({
      id: users.id,
      username: users.username,
      name: users.name,
    })
    .from(conversationParticipants)
    .innerJoin(users, eq(users.id, conversationParticipants.userId))
    .where(otherWhere)
    .orderBy(asc(conversationParticipants.id))
    .limit(1);

  const ordered = recentRows.reverse();
  const serialized = ordered.map((row) => serializeSnapshotMessage(row, null));
  const latest = serialized[serialized.length - 1];

  return {
    conversationId,
    targetMessageId: null,
    excerpt: latest
      ? truncateText(latest.content, MAX_SNAPSHOT_EXCERPT_LENGTH)
      : '（会话暂无可见消息）',
    reportedUser: otherMember || null,
    capturedAt: new Date().toISOString(),
    messages: serialized,
  };
}

/**
 * 向底座 fastify.reports 注册站内信举报目标（'message' 与 'conversation'）
 * 所有取证上下文统一写入底座 reports.evidence_snapshot 与 report_cases.target_snapshot。
 */
export function registerConversationReportTargets(fastify) {
  if (!fastify.reports) return;

  fastify.reports.registerTarget('message', {
    label: '站内信消息',
    badgeVariant: 'destructive',
    viewPermission: 'dashboard.users',
    reasons: CONVERSATION_REPORT_REASONS,

    async resolveTarget(targetId, ctx = {}) {
      const [msg] = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderId: messages.senderId,
          isRecalled: messages.isRecalled,
        })
        .from(messages)
        .where(eq(messages.id, targetId))
        .limit(1);

      if (!msg || msg.isRecalled) {
        return { exists: false, rejectReason: '消息不存在或已被撤回' };
      }

      if (ctx.reporterId) {
        const participant = await getActiveParticipant(msg.conversationId, ctx.reporterId);
        if (!participant) {
          return { exists: false, rejectReason: '您不是该会话的活跃成员' };
        }
        if (
          participant.clearedBeforeMessageId &&
          msg.id <= participant.clearedBeforeMessageId
        ) {
          return { exists: false, rejectReason: '消息已被清空' };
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
        if (deleted) {
          return { exists: false, rejectReason: '消息已被删除' };
        }
      }

      return {
        exists: true,
        targetUserId: msg.senderId ?? null,
        name: `消息 #${msg.id}`,
      };
    },

    async captureTargetSnapshot(targetId, ctx = {}) {
      const data = ctx.evidenceSnapshot || (await captureMessageContext(targetId, ctx.reporterId));
      if (!data) return null;

      const rawTargetContent =
        data.targetMsg?.content ||
        data.messages?.find((m) => m.isTarget)?.content ||
        data.excerpt;

      return {
        title: `站内信消息 #${data.targetMessageId}`,
        excerpt: data.excerpt,
        content: truncateText(rawTargetContent, MAX_SNAPSHOT_CONTENT_LENGTH),
        href: null,
        author: data.reportedUser,
        meta: [{ label: '会话', value: `#${data.conversationId}` }],
        extra: {
          conversationId: data.conversationId,
          targetMessageId: data.targetMessageId,
          reportedUser: data.reportedUser,
        },
        capturedAt: data.capturedAt,
      };
    },

    async captureEvidenceSnapshot(targetId, ctx = {}) {
      const data = await captureMessageContext(targetId, ctx.reporterId);
      if (!data) return null;

      return {
        conversationId: data.conversationId,
        targetMessageId: data.targetMessageId,
        excerpt: data.excerpt,
        reportedUser: data.reportedUser,
        capturedAt: data.capturedAt,
        messages: data.messages,
      };
    },

    async batchGetLiveStatus(targetIds) {
      const map = new Map();
      if (!targetIds || targetIds.length === 0) return map;

      const rows = await db
        .select({
          id: messages.id,
          isRecalled: messages.isRecalled,
        })
        .from(messages)
        .where(inArray(messages.id, targetIds));

      const foundIds = new Set();
      for (const row of rows) {
        foundIds.add(row.id);
        map.set(row.id, {
          exists: true,
          isDeleted: false,
          isRecalled: Boolean(row.isRecalled),
          statusLabel: row.isRecalled ? '已撤回' : null,
          href: null,
        });
      }
      for (const id of targetIds) {
        if (!foundIds.has(id)) {
          map.set(id, {
            exists: false,
            isDeleted: true,
            statusLabel: '已删除',
            href: null,
          });
        }
      }
      return map;
    },

    actions: [
      {
        key: 'recall_message',
        label: '强制撤回消息',
        description: '管理员强制撤回该站内信违规消息并同步通知会话成员',
        variant: 'destructive',
        permission: 'dashboard.users',
        notifiesTargetUser: true,
        targetUserMessage: '您发送的一条站内信消息因违反社区规范已被管理员强制撤回',
        isAvailable: (liveStatus) =>
          !liveStatus?.isDeleted && !liveStatus?.isRecalled && liveStatus?.exists !== false,
        async execute({ targetId, moderator, fastify: app, tx }) {
          const res = await app.conversations.forceRecallMessage(targetId, moderator.id, { tx });
          if (res.notFound) {
            return { skipped: true, summary: '消息不存在' };
          }
          if (res.alreadyRecalled) {
            return { skipped: true, summary: '消息此前已被撤回' };
          }
          return {
            summary: '已强制撤回站内信消息',
            afterCommit: res.afterCommit,
          };
        },
      },
    ],
  });

  fastify.reports.registerTarget('conversation', {
    label: '站内信会话',
    badgeVariant: 'destructive',
    viewPermission: 'dashboard.users',
    reasons: CONVERSATION_REPORT_REASONS,

    async resolveTarget(targetId, ctx = {}) {
      const [conv] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, targetId))
        .limit(1);

      if (!conv) {
        return { exists: false, rejectReason: '会话不存在' };
      }

      if (ctx.reporterId) {
        const participant = await getActiveParticipant(conv.id, ctx.reporterId);
        if (!participant) {
          return { exists: false, rejectReason: '您不是该会话的活跃成员' };
        }
      }

      const [otherMember] = await db
        .select({ userId: conversationParticipants.userId })
        .from(conversationParticipants)
        .where(
          ctx.reporterId
            ? and(
                eq(conversationParticipants.conversationId, conv.id),
                sql`${conversationParticipants.userId} <> ${ctx.reporterId}`
              )
            : eq(conversationParticipants.conversationId, conv.id)
        )
        .orderBy(asc(conversationParticipants.id))
        .limit(1);

      // 防止对零消息空会话或对方从未发言的会话发起恶意举报
      if (ctx.reporterId && otherMember?.userId) {
        const participant = await getActiveParticipant(conv.id, ctx.reporterId);
        const clearedBefore = participant?.clearedBeforeMessageId || 0;
        const [otherMsg] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conv.id),
              eq(messages.senderId, otherMember.userId),
              isNull(messages.recalledAt),
              clearedBefore > 0 ? gt(messages.id, clearedBefore) : sql`true`
            )
          )
          .limit(1);

        if (!otherMsg) {
          return {
            exists: false,
            rejectReason: '对方在该会话中尚未发送过有效消息，无法发起会话举报',
          };
        }
      }

      return {
        exists: true,
        targetUserId: otherMember?.userId ?? null,
        name: `会话 #${conv.id}`,
      };
    },

    async captureTargetSnapshot(targetId, ctx = {}) {
      const data =
        ctx.evidenceSnapshot || (await captureConversationContext(targetId, ctx.reporterId));
      return {
        title: `站内信会话 #${data.conversationId}`,
        excerpt: data.excerpt,
        content: truncateText(data.excerpt, MAX_SNAPSHOT_CONTENT_LENGTH),
        href: null,
        author: data.reportedUser,
        meta: [{ label: '消息片段', value: `${data.messages?.length || 0} 条` }],
        extra: {
          conversationId: data.conversationId,
          targetMessageId: null,
          reportedUser: data.reportedUser,
        },
        capturedAt: data.capturedAt,
      };
    },

    async captureEvidenceSnapshot(targetId, ctx = {}) {
      return captureConversationContext(targetId, ctx.reporterId);
    },

    async batchGetLiveStatus(targetIds) {
      const map = new Map();
      if (!targetIds || targetIds.length === 0) return map;

      const rows = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(inArray(conversations.id, targetIds));

      const foundIds = new Set();
      for (const row of rows) {
        foundIds.add(row.id);
        map.set(row.id, {
          exists: true,
          isDeleted: false,
          statusLabel: null,
          href: null,
        });
      }
      for (const id of targetIds) {
        if (!foundIds.has(id)) {
          map.set(id, {
            exists: false,
            isDeleted: true,
            statusLabel: '已删除',
            href: null,
          });
        }
      }
      return map;
    },

    actions: [],
  });

  fastify.log.debug('[会话] 已向举报治理底座注册目标: message / conversation');
}
