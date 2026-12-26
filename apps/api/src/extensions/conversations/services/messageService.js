import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  conversations,
  conversationParticipants,
  messages,
  messageDeletions,
} from '../schema.js';
import { createPaginator } from '../../../utils/pagination.js';
import { EVENTS } from '../../../constants/events.js';
import { createConversationError } from './conversationService.js';

const DEFAULT_MAX_MESSAGE_LENGTH = 2000;
const DEFAULT_RECALL_WINDOW_SECONDS = 120;

const MESSAGE_SELECT_FIELDS = {
  id: messages.id,
  conversationId: messages.conversationId,
  senderId: messages.senderId,
  type: messages.type,
  content: messages.content,
  metadata: messages.metadata,
  replyToMessageId: messages.replyToMessageId,
  isRecalled: messages.isRecalled,
  recalledAt: messages.recalledAt,
  isRead: messages.isRead,
  readAt: messages.readAt,
  createdAt: messages.createdAt,
  senderUsername: users.username,
  senderName: users.name,
  senderAvatar: users.avatar,
};

function isActiveBan(userRow) {
  if (!userRow?.isBanned) return false;
  if (!userRow.bannedUntil) return true;
  return new Date(userRow.bannedUntil) > new Date();
}

/**
 * 创建通用会话消息服务（与 conversationService、governanceService 组合挂载到 fastify.conversations）
 * @param {import('fastify').FastifyInstance} fastify
 * @param {ReturnType<import('./conversationService.js').createConversationService>} conversationService
 * @param {ReturnType<import('./governanceService.js').createGovernanceService>} governanceService
 */
export function createMessageService(fastify, conversationService, governanceService) {
  async function getConfig() {
    if (governanceService?.getConfig) {
      return governanceService.getConfig();
    }
    return {
      enabled: true,
      maxMessageLength: DEFAULT_MAX_MESSAGE_LENGTH,
      recallWindowSeconds: DEFAULT_RECALL_WINDOW_SECONDS,
      rateLimitPerMinute: 0,
      dailyNewDirectLimit: 0,
      minAccountAgeHours: 0,
      blockedWords: [],
    };
  }

  /**
   * 检查发送方是否允许在指定会话中向目标成员发送消息
   * @param {object} params
   * @param {number} params.senderId
   * @param {object|null} params.conversation
   * @param {number[]} params.recipientIds
   * @param {string} [params.content='']
   * @param {boolean} [params.bypassPermissionCheck=false]
   * @param {boolean} [params.ignoreSenderBan=false] - 仅用于主页按钮可见性预检，放行自身封禁以便前端展示禁用态
   * @returns {Promise<{ allowed: boolean, statusCode?: number, reason?: string, isAdmin?: boolean, senderBanned?: boolean, senderCreatedAt?: Date|null }>}
   */
  async function checkCanSend({
    senderId,
    conversation = null,
    recipientIds = [],
    content = '',
    bypassPermissionCheck = false,
    ignoreSenderBan = false,
  }) {
    if (bypassPermissionCheck) {
      return { allowed: true, isAdmin: true };
    }

    if (!senderId) {
      return { allowed: false, statusCode: 401, reason: '请先登录' };
    }

    // 校验发送者自身状态（顺带读取基础展示字段供实时事件零额外查询复用）
    const [sender] = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        avatar: users.avatar,
        isDeleted: users.isDeleted,
        isBanned: users.isBanned,
        bannedUntil: users.bannedUntil,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, senderId))
      .limit(1);

    if (!sender || sender.isDeleted) {
      return { allowed: false, statusCode: 403, reason: '当前账号不可用' };
    }
    const senderBanned = isActiveBan(sender);
    if (senderBanned && !ignoreSenderBan) {
      return { allowed: false, statusCode: 403, reason: '账号已被封禁，无法发送消息' };
    }

    const hasBypass = governanceService?.hasPrivacyBypass
      ? await governanceService.hasPrivacyBypass(senderId)
      : false;

    // 站点总开关 + RBAC 权限与条件（conversation.send / conversation.initiate / accountAge / timeRange）预检
    let prePolicy = null;
    if (governanceService?.checkPreSendPolicy) {
      prePolicy = await governanceService.checkPreSendPolicy({
        senderId,
        senderCreatedAt: sender.createdAt,
        conversation,
        hasBypass,
      });
      if (!prePolicy.allowed) {
        return prePolicy;
      }
    }

    if (!hasBypass) {
      const senderPerm = await conversationService.getUserPreference(senderId);
      if (senderPerm === 'disabled') {
        return {
          allowed: false,
          statusCode: 403,
          reason: '你已禁用站内信功能，请在设置中启用后再发送消息',
        };
      }
    }

    if (recipientIds.length > 0) {
      const targetUsers = await db
        .select({
          id: users.id,
          isDeleted: users.isDeleted,
          isBanned: users.isBanned,
          bannedUntil: users.bannedUntil,
        })
        .from(users)
        .where(inArray(users.id, recipientIds));

      if (targetUsers.length !== recipientIds.length) {
        return { allowed: false, statusCode: 404, reason: '收件人不存在' };
      }

      const hasExistingHistory = Boolean(conversation?.lastMessageId);

      for (const target of targetUsers) {
        if (target.isDeleted) {
          return {
            allowed: false,
            statusCode: 403,
            reason: '该用户已注销，无法发送消息',
          };
        }
        if (isActiveBan(target) && !hasBypass) {
          return {
            allowed: false,
            statusCode: 403,
            reason: '该用户已被封禁，无法发送消息',
          };
        }

        // 持有 conversation.bypass_privacy 权限者可穿透普通用户的站内信隐私设置
        if (!hasBypass) {
          const recipientPerm = await conversationService.getUserPreference(target.id);
          if (recipientPerm === 'disabled') {
            return {
              allowed: false,
              statusCode: 403,
              reason: '该用户已禁用站内信功能',
            };
          }
          if (recipientPerm === 'existing_only' && !hasExistingHistory) {
            return {
              allowed: false,
              statusCode: 403,
              reason: '该用户仅接收已有会话的站内信',
            };
          }
        }
      }
    }

    // 执行外部扩展注册的校验钩子（如 social 扩展的双向拉黑检查；穿透权限不受普通拉黑阻断）
    if (!hasBypass) {
      const hookResult = await conversationService.runBeforeSendHooks({
        senderId,
        recipientIds,
        conversation,
        content,
      });
      if (!hookResult.allowed) {
        return hookResult;
      }
    }

    return {
      allowed: true,
      hasBypass,
      senderBanned,
      prePolicy,
      senderCreatedAt: sender.createdAt,
      senderProfile: {
        username: sender.username,
        name: sender.name,
        avatar: sender.avatar,
      },
    };
  }

  /**
   * 获取单个会话的完整详情（含成员、对方已读水位线、当前发信资格与禁用原因）
   * @param {number} conversationId
   * @param {number} currentUserId
   */
  async function getConversationDetail(conversationId, currentUserId) {
    const conv = await conversationService.getConversationById(conversationId);
    if (!conv) {
      throw createConversationError(404, '会话不存在');
    }

    const participant = await conversationService.getParticipant(
      conversationId,
      currentUserId
    );
    if (!participant) {
      throw createConversationError(403, '你不是该会话成员');
    }

    const memberRows = await db
      .select({
        userId: conversationParticipants.userId,
        role: conversationParticipants.role,
        lastReadMessageId: conversationParticipants.lastReadMessageId,
        lastReadAt: conversationParticipants.lastReadAt,
        username: users.username,
        name: users.name,
        avatar: users.avatar,
        isDeleted: users.isDeleted,
        isBanned: users.isBanned,
        bannedUntil: users.bannedUntil,
      })
      .from(conversationParticipants)
      .innerJoin(users, eq(users.id, conversationParticipants.userId))
      .where(
        and(
          eq(conversationParticipants.conversationId, conversationId),
          isNull(conversationParticipants.leftAt)
        )
      );

    const participants = memberRows.map((m) => ({
      id: m.userId,
      role: m.role,
      username: m.username,
      name: m.name,
      avatar: m.avatar,
      isDeleted: Boolean(m.isDeleted),
      isBanned: isActiveBan(m),
      lastReadMessageId: m.lastReadMessageId,
      lastReadAt: m.lastReadAt,
    }));

    const otherMember = participants.find((p) => p.id !== currentUserId) || null;
    const recipientIds = participants
      .filter((p) => p.id !== currentUserId)
      .map((p) => p.id);

    const canSendResult =
      conv.type === 'system'
        ? { allowed: false, reason: '系统会话暂不支持回复' }
        : await checkCanSend({
            senderId: currentUserId,
            conversation: conv,
            recipientIds,
          });

    const config = await getConfig();

    return {
      id: conv.id,
      type: conv.type,
      title: conv.title || otherMember?.name || otherMember?.username || '会话',
      avatar: conv.avatar || otherMember?.avatar || null,
      contextType: conv.contextType,
      contextId: conv.contextId,
      lastMessageId: conv.lastMessageId,
      lastMessageAt: conv.lastMessageAt,
      isPinned: Boolean(participant.isPinned),
      isMuted: Boolean(participant.isMuted),
      unreadCount: Number(participant.unreadCount || 0),
      lastReadMessageId: participant.lastReadMessageId,
      otherLastReadMessageId: otherMember?.lastReadMessageId || null,
      otherUser: otherMember,
      participants,
      canSend: Boolean(canSendResult.allowed),
      disableReason: canSendResult.allowed ? null : canSendResult.reason || '当前无法发送消息',
      limits: {
        maxMessageLength: config.maxMessageLength,
        recallWindowSeconds: config.recallWindowSeconds,
      },
    };
  }

  /**
   * 格式化单条消息展示（撤回消息隐藏原正文）
   */
  function formatMessageRow(row) {
    return {
      id: row.id,
      conversationId: row.conversationId,
      senderId: row.senderId,
      type: row.type || 'text',
      content: row.isRecalled ? '' : row.content,
      metadata: row.isRecalled ? null : row.metadata || null,
      replyToMessageId: row.replyToMessageId || null,
      isRecalled: Boolean(row.isRecalled),
      recalledAt: row.recalledAt || null,
      isRead: Boolean(row.isRead),
      readAt: row.readAt || null,
      createdAt: row.createdAt,
      senderUsername: row.senderUsername || null,
      senderName: row.senderName || null,
      senderAvatar: row.senderAvatar || null,
    };
  }

  /**
   * 纯读查询会话消息列表（无写副作用）
   * - 支持 cursor 向上翻阅历史（倒序返回，与现有分页器契约一致）
   * - 支持 afterId 增量拉取新消息（正序返回，供断线补拉/轮询使用）
   * @param {number} conversationId
   * @param {number} currentUserId
   * @param {{ limit?: number, cursor?: string, afterId?: number }} [query]
   */
  async function listMessages(conversationId, currentUserId, query = {}) {
    const participant = await conversationService.getParticipant(
      conversationId,
      currentUserId
    );
    if (!participant) {
      throw createConversationError(403, '你不是该会话成员');
    }

    const baseConditions = [
      eq(messages.conversationId, conversationId),
      sql`NOT EXISTS (
        SELECT 1 FROM message_deletions md
        WHERE md.message_id = ${messages.id} AND md.user_id = ${currentUserId}
      )`,
    ];

    if (participant.clearedBeforeMessageId) {
      baseConditions.push(gt(messages.id, participant.clearedBeforeMessageId));
    }

    const afterId = query.afterId ? Number(query.afterId) : null;
    if (afterId && Number.isInteger(afterId) && afterId > 0) {
      const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
      const rows = await db
        .select(MESSAGE_SELECT_FIELDS)
        .from(messages)
        .leftJoin(users, eq(messages.senderId, users.id))
        .where(and(...baseConditions, gt(messages.id, afterId)))
        .orderBy(asc(messages.id))
        .limit(limit);

      return {
        items: rows.map(formatMessageRow),
        limit,
        nextCursor: undefined,
      };
    }

    const paginator = createPaginator(query, {
      cursorKeys: ['createdAt', 'id'],
    });

    if (paginator.hasCursor && paginator.cursorData) {
      const cData = paginator.cursorData;
      if (cData.id !== undefined && cData.createdAt) {
        baseConditions.push(
          or(
            lt(messages.createdAt, new Date(cData.createdAt)),
            and(
              eq(messages.createdAt, new Date(cData.createdAt)),
              lt(messages.id, cData.id)
            )
          )
        );
      }
    }

    const rows = await db
      .select(MESSAGE_SELECT_FIELDS)
      .from(messages)
      .leftJoin(users, eq(messages.senderId, users.id))
      .where(and(...baseConditions))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(paginator.fetchSize)
      .offset(paginator.offset);

    const { items, nextCursor } = paginator.paginate(rows);

    return {
      items: items.map(formatMessageRow),
      limit: paginator.limit,
      nextCursor: nextCursor || undefined,
    };
  }

  /**
   * 向指定会话发送消息（支持幂等 clientMessageId、权限/钩子校验、事务更新参与者未读数与广播事件）
   * @param {object} params
   * @param {number} params.conversationId
   * @param {number|null} params.senderId
   * @param {string} params.content
   * @param {string} [params.type='text']
   * @param {object|null} [params.metadata=null]
   * @param {number|null} [params.replyToMessageId=null]
   * @param {string|null} [params.clientMessageId=null]
   * @param {boolean} [params.bypassPermissionCheck=false]
   */
  async function sendMessage({
    conversationId,
    senderId,
    content,
    type = 'text',
    metadata = null,
    replyToMessageId = null,
    clientMessageId = null,
    bypassPermissionCheck = false,
  }) {
    const trimmedContent = typeof content === 'string' ? content.trim() : '';
    if (!trimmedContent) {
      throw createConversationError(400, '消息内容不能为空');
    }

    const config = await getConfig();
    const maxLength = config.maxMessageLength;
    if (trimmedContent.length > maxLength) {
      throw createConversationError(
        400,
        `消息内容不能超过 ${maxLength} 个字符`
      );
    }

    const conv = await conversationService.getConversationById(conversationId);
    if (!conv) {
      throw createConversationError(404, '会话不存在');
    }

    const participantIds = await conversationService.listParticipantIds(conversationId);
    if (senderId != null && !participantIds.includes(senderId)) {
      throw createConversationError(403, '你不是该会话成员');
    }

    const recipientIds = participantIds.filter((id) => id !== senderId);

    // 幂等检查：若客户端重传相同 clientMessageId 则直接返回原消息
    const normalizedClientMsgId =
      typeof clientMessageId === 'string' && clientMessageId.trim()
        ? clientMessageId.trim().slice(0, 64)
        : null;

    if (normalizedClientMsgId && senderId != null) {
      const [existing] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderId, senderId),
            eq(messages.clientMessageId, normalizedClientMsgId)
          )
        )
        .limit(1);
      if (existing) {
        return existing;
      }
    }

    if (conv.type === 'system' && !bypassPermissionCheck) {
      throw createConversationError(403, '系统会话暂不支持回复');
    }

    // 权限、状态与扩展钩子校验
    const check = await checkCanSend({
      senderId,
      conversation: conv,
      recipientIds,
      content: trimmedContent,
      bypassPermissionCheck,
    });
    if (!check.allowed) {
      throw createConversationError(check.statusCode || 403, check.reason);
    }

    // 执行治理策略（复用 check.prePolicy 避免重复查权限，敏感词在配额前拦截）
    if (!bypassPermissionCheck && governanceService?.enforceOnSend) {
      await governanceService.enforceOnSend({
        senderId,
        senderCreatedAt: check.senderCreatedAt,
        conversation: conv,
        content: trimmedContent,
        hasBypass: Boolean(check.hasBypass),
        prePolicy: check.prePolicy,
      });
    }

    let newMessage;
    try {
      newMessage = await db.transaction(async (tx) => {
        const [msg] = await tx
          .insert(messages)
          .values({
            conversationId,
            senderId,
            type,
            content: trimmedContent,
            metadata,
            replyToMessageId: replyToMessageId ?? null,
            clientMessageId: normalizedClientMsgId,
          })
          .returning();

        await tx
          .update(conversations)
          .set({
            lastMessageId: msg.id,
            lastMessageAt: msg.createdAt,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conversationId));

        if (senderId != null) {
          await tx
            .update(conversationParticipants)
            .set({ isHidden: false, updatedAt: new Date() })
            .where(
              and(
                eq(conversationParticipants.conversationId, conversationId),
                eq(conversationParticipants.userId, senderId)
              )
            );
        }

        if (recipientIds.length > 0) {
          await tx
            .update(conversationParticipants)
            .set({
              isHidden: false,
              unreadCount: sql`${conversationParticipants.unreadCount} + 1`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(conversationParticipants.conversationId, conversationId),
                inArray(conversationParticipants.userId, recipientIds),
                isNull(conversationParticipants.leftAt)
              )
            );
        }

        return msg;
      });
    } catch (err) {
      // 并发提交同一 clientMessageId 命中唯一约束（PG 23505）时幂等返回已存在消息
      const pgCode = err?.code || err?.cause?.code;
      if (pgCode === '23505' && normalizedClientMsgId && senderId != null) {
        const [existing] = await db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              eq(messages.senderId, senderId),
              eq(messages.clientMessageId, normalizedClientMsgId)
            )
          )
          .limit(1);
        if (existing) {
          return existing;
        }
      }
      throw err;
    }

    if (recipientIds.length > 0) {
      await conversationService.invalidateUnreadCache(recipientIds);
    }

    // 通过事件总线广播（不向站内通知铃铛重复写 message 通知；SSE 实时推送与离线提醒监听此事件）
    if (fastify.eventBus) {
      let senderProfile = check.senderProfile || null;
      if (!senderProfile && senderId != null) {
        const [u] = await db
          .select({
            username: users.username,
            name: users.name,
            avatar: users.avatar,
          })
          .from(users)
          .where(eq(users.id, senderId))
          .limit(1);
        senderProfile = u || null;
      }

      fastify.eventBus.emit(EVENTS.CONVERSATION_MESSAGE_CREATED, {
        conversationId,
        conversationType: conv.type,
        messageId: newMessage.id,
        senderId,
        senderUsername: senderProfile?.username || null,
        senderName: senderProfile?.name || null,
        senderAvatar: senderProfile?.avatar || null,
        recipientIds,
        type: newMessage.type,
        content: newMessage.content,
        metadata: newMessage.metadata,
        replyToMessageId: newMessage.replyToMessageId || null,
        clientMessageId: newMessage.clientMessageId || null,
        createdAt: newMessage.createdAt,
      });
    }

    return newMessage;
  }

  /**
   * 内部共用撤回落库与未读扣减逻辑（支持外部事务 tx 参与原子提交）
   */
  async function executeRecallInTx(tx, msg, { enforceSenderId = null, now = new Date() } = {}) {
    const updateConds = [
      eq(messages.id, msg.id),
      eq(messages.conversationId, msg.conversationId),
      eq(messages.isRecalled, false),
    ];
    if (enforceSenderId != null) {
      updateConds.push(eq(messages.senderId, enforceSenderId));
    }

    // 原子条件更新 is_recalled = false，彻底消除并发撤回导致的重复扣减竞态
    const updated = await tx
      .update(messages)
      .set({ isRecalled: true, recalledAt: now })
      .where(and(...updateConds))
      .returning({ id: messages.id });

    if (updated.length === 0) {
      return { didRecall: false, affectedUserIds: [] };
    }

    const unreadConds = [
      eq(conversationParticipants.conversationId, msg.conversationId),
      sql`${conversationParticipants.unreadCount} > 0`,
      or(
        isNull(conversationParticipants.lastReadMessageId),
        lt(conversationParticipants.lastReadMessageId, msg.id)
      ),
      or(
        isNull(conversationParticipants.clearedBeforeMessageId),
        lt(conversationParticipants.clearedBeforeMessageId, msg.id)
      ),
      sql`NOT EXISTS (
        SELECT 1 FROM message_deletions md
        WHERE md.message_id = ${msg.id}
          AND md.user_id = ${conversationParticipants.userId}
      )`,
    ];
    if (msg.senderId != null) {
      unreadConds.push(sql`${conversationParticipants.userId} <> ${msg.senderId}`);
    }

    const unreadParticipants = await tx
      .select({
        id: conversationParticipants.id,
        userId: conversationParticipants.userId,
      })
      .from(conversationParticipants)
      .where(and(...unreadConds))
      .orderBy(conversationParticipants.id)
      .for('update');

    const affectedUserIds = [];
    for (const p of unreadParticipants) {
      affectedUserIds.push(p.userId);
      await tx
        .update(conversationParticipants)
        .set({
          unreadCount: sql`GREATEST(${conversationParticipants.unreadCount} - 1, 0)`,
        })
        .where(eq(conversationParticipants.id, p.id));
    }

    return { didRecall: true, affectedUserIds };
  }

  /**
   * 撤回提交后的统一副作用（清未读缓存 + 广播 SSE 实时撤回事件）
   */
  async function finalizeRecallEffects(msg, { actorId, affectedUserIds, recalledAt }) {
    if (affectedUserIds.length > 0) {
      await conversationService.invalidateUnreadCache(affectedUserIds);
    }
    if (fastify.eventBus) {
      const participantIds = await conversationService.listParticipantIds(msg.conversationId);
      fastify.eventBus.emit(EVENTS.CONVERSATION_MESSAGE_RECALLED, {
        conversationId: msg.conversationId,
        messageId: msg.id,
        recalledBy: actorId,
        participantIds,
        recalledAt: recalledAt.toISOString(),
      });
    }
  }

  /**
   * 限时撤回消息（事务内条件更新防并发双扣，自动跳过已读/已清空/已删该消息的成员）
   * @param {number} conversationId
   * @param {number} messageId
   * @param {number} currentUserId
   */
  async function recallMessage(conversationId, messageId, currentUserId) {
    const [msg] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId)
        )
      )
      .limit(1);

    if (!msg) {
      throw createConversationError(404, '消息不存在');
    }

    if (msg.senderId !== currentUserId) {
      throw createConversationError(403, '只能撤回自己发送的消息');
    }

    if (msg.isRecalled) {
      return { success: true, messageId, recalledAt: msg.recalledAt };
    }

    const config = await getConfig();
    const windowSeconds = config.recallWindowSeconds;
    if (windowSeconds <= 0) {
      throw createConversationError(403, '当前站点未开启消息撤回功能');
    }
    const elapsedSeconds = (Date.now() - new Date(msg.createdAt).getTime()) / 1000;
    if (elapsedSeconds > windowSeconds) {
      throw createConversationError(
        400,
        `发送超过 ${windowSeconds} 秒的消息无法撤回`
      );
    }

    const now = new Date();
    const { didRecall, affectedUserIds } = await db.transaction((tx) =>
      executeRecallInTx(tx, msg, { enforceSenderId: currentUserId, now })
    );

    if (didRecall) {
      await finalizeRecallEffects(msg, {
        actorId: currentUserId,
        affectedUserIds,
        recalledAt: now,
      });
    }

    return { success: true, messageId, recalledAt: now };
  }

  /**
   * 按人软删除单条消息（校验归属会话；已撤回消息不二次扣未读）
   * @param {number} conversationId
   * @param {number} messageId
   * @param {number} currentUserId
   */
  async function deleteMessageForUser(conversationId, messageId, currentUserId) {
    let unreadDecremented = false;

    await db.transaction(async (tx) => {
      // 按 messages -> conversationParticipants 固定加锁顺序申请 FOR SHARE 锁，
      // 与 executeRecallInTx 的 UPDATE messages 严格串行化且无死锁风险，避免并发撤回+删除双扣未读数
      const [lockedMsg] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, conversationId)
          )
        )
        .for('share')
        .limit(1);

      if (!lockedMsg) {
        throw createConversationError(404, '消息不存在');
      }

      const [participant] = await tx
        .select()
        .from(conversationParticipants)
        .where(
          and(
            eq(conversationParticipants.conversationId, lockedMsg.conversationId),
            eq(conversationParticipants.userId, currentUserId),
            isNull(conversationParticipants.leftAt)
          )
        )
        .for('update')
        .limit(1);

      if (!participant) {
        throw createConversationError(403, '你没有权限删除该消息');
      }

      const inserted = await tx
        .insert(messageDeletions)
        .values({ messageId, userId: currentUserId })
        .onConflictDoNothing()
        .returning();

      // 仅首次删除、事务内确认未撤回、未清空且确属未读的消息才扣减未读数
      const isNotCleared =
        !participant.clearedBeforeMessageId ||
        lockedMsg.id > participant.clearedBeforeMessageId;
      const isUnreadByMe =
        inserted.length > 0 &&
        !lockedMsg.isRecalled &&
        isNotCleared &&
        lockedMsg.senderId !== currentUserId &&
        participant.unreadCount > 0 &&
        (!participant.lastReadMessageId || lockedMsg.id > participant.lastReadMessageId);

      if (isUnreadByMe) {
        unreadDecremented = true;
        await tx
          .update(conversationParticipants)
          .set({
            unreadCount: sql`GREATEST(${conversationParticipants.unreadCount} - 1, 0)`,
          })
          .where(eq(conversationParticipants.id, participant.id));
      }
    });

    if (unreadDecremented) {
      await conversationService.invalidateUnreadCache(currentUserId);
    }

    return { success: true };
  }

  /**
   * 管理员治理强制撤回消息（不受发送者身份与限时窗口约束，支持外部事务 tx 参与原子提交）
   * @param {number} messageId
   * @param {number} moderatorId
   * @param {{ tx?: object }} [options]
   */
  async function forceRecallMessage(messageId, moderatorId, { tx: externalTx = null } = {}) {
    const executor = externalTx || db;
    const [msg] = await executor
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        isRecalled: messages.isRecalled,
        recalledAt: messages.recalledAt,
      })
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!msg) {
      return { success: false, alreadyRecalled: false, notFound: true };
    }

    if (msg.isRecalled) {
      return { success: true, alreadyRecalled: true, messageId, recalledAt: msg.recalledAt };
    }

    const now = new Date();
    const { didRecall, affectedUserIds } = externalTx
      ? await executeRecallInTx(externalTx, msg, { now })
      : await db.transaction((tx) => executeRecallInTx(tx, msg, { now }));

    const afterCommit = didRecall
      ? () => finalizeRecallEffects(msg, { actorId: moderatorId, affectedUserIds, recalledAt: now })
      : null;

    if (!externalTx && afterCommit) {
      await afterCommit();
    }

    return {
      success: true,
      alreadyRecalled: !didRecall,
      messageId,
      recalledAt: now,
      afterCommit,
    };
  }

  return {
    checkCanSend,
    getConversationDetail,
    listMessages,
    sendMessage,
    recallMessage,
    forceRecallMessage,
    deleteMessageForUser,
  };
}
