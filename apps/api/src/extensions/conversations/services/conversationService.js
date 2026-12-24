import { and, count, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  conversations,
  conversationParticipants,
  messages,
  messageDeletions,
  userConversationPreferences,
} from '../schema.js';
import { EVENTS } from '../../../constants/events.js';

const UNREAD_CACHE_TTL_SECONDS = 60;
const VALID_PERMISSIONS = new Set(['everyone', 'existing_only', 'disabled']);

/**
 * 构造自定义业务错误（携带 HTTP 状态码供路由统一响应）
 * @param {number} statusCode
 * @param {string} message
 */
export function createConversationError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * 归一化站内信权限（历史存量 followers 映射为 existing_only）
 * @param {unknown} raw
 * @returns {'everyone' | 'existing_only' | 'disabled'}
 */
export function normalizeConversationPermission(raw) {
  if (typeof raw === 'string' && VALID_PERMISSIONS.has(raw)) {
    return raw;
  }
  if (raw === 'followers') return 'existing_only';
  if (!raw) return 'everyone';
  return 'disabled';
}

/**
 * 生成 1v1 会话唯一键
 * @param {number} userAId
 * @param {number} userBId
 * @returns {string}
 */
export function buildDirectKey(userAId, userBId) {
  const minId = Math.min(userAId, userBId);
  const maxId = Math.max(userAId, userBId);
  return `dm:${minId}:${maxId}`;
}

function getUnreadCacheKey(userId) {
  return `conversations:unread:${userId}`;
}

/**
 * 创建通用会话服务（挂载至 fastify.conversations）
 * @param {import('fastify').FastifyInstance} fastify
 */
export function createConversationService(fastify) {
  /** @type {Map<string, Function>} */
  const beforeSendHooks = new Map();

  async function invalidateUnreadCache(userIds) {
    if (!fastify.cache) return;
    const list = Array.isArray(userIds) ? userIds : [userIds];
    const keys = list
      .filter((id) => typeof id === 'number' && id > 0)
      .map((id) => getUnreadCacheKey(id));
    if (keys.length > 0) {
      await fastify.cache.invalidate(keys);
    }
  }

  /**
   * 注册发信前校验钩子（供 social 等其他扩展注入拉黑/关系校验）
   * 钩子允许返回 { allowed: false, statusCode?: number, reason: string } 或抛出带 statusCode 的 Error。
   * @param {string} name
   * @param {(ctx: object) => Promise<{ allowed: boolean, statusCode?: number, reason?: string } | void>} handler
   */
  function registerBeforeSendHook(name, handler) {
    if (!name || typeof handler !== 'function') return;
    beforeSendHooks.set(name, handler);
    fastify.log.debug(`[会话] 已注册发信前校验钩子: ${name}`);
  }

  function unregisterBeforeSendHook(name) {
    beforeSendHooks.delete(name);
  }

  async function runBeforeSendHooks(context) {
    for (const [name, handler] of beforeSendHooks.entries()) {
      const result = await handler(context);
      if (result && result.allowed === false) {
        return {
          allowed: false,
          statusCode: result.statusCode || 403,
          reason: result.reason || '当前无法发送消息',
          hook: name,
        };
      }
    }
    return { allowed: true };
  }

  /**
   * 读取用户站内信隐私偏好（优先读新表，未回填时回退至 users.messagePermission）
   * @param {number} userId
   * @returns {Promise<'everyone' | 'existing_only' | 'disabled'>}
   */
  async function getUserPreference(userId) {
    const [pref] = await db
      .select({ permission: userConversationPreferences.permission })
      .from(userConversationPreferences)
      .where(eq(userConversationPreferences.userId, userId))
      .limit(1);

    if (pref) {
      return normalizeConversationPermission(pref.permission);
    }

    const [legacyUser] = await db
      .select({ messagePermission: users.messagePermission })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return normalizeConversationPermission(legacyUser?.messagePermission);
  }

  async function upsertPreferenceRow(executor, userId, permission) {
    await executor
      .insert(userConversationPreferences)
      .values({ userId, permission })
      .onConflictDoUpdate({
        target: userConversationPreferences.userId,
        set: { permission, updatedAt: new Date() },
      });
  }

  /**
   * 更新用户站内信隐私偏好（同步回写过渡列 users.messagePermission 保持平滑兼容）
   * @param {number} userId
   * @param {'everyone' | 'existing_only' | 'disabled'} permission
   */
  async function updateUserPreference(userId, permission) {
    if (!VALID_PERMISSIONS.has(permission)) {
      throw createConversationError(400, '无效的站内信权限选项');
    }

    await db.transaction(async (tx) => {
      await upsertPreferenceRow(tx, userId, permission);

      await tx
        .update(users)
        .set({ messagePermission: permission })
        .where(eq(users.id, userId));
    });

    if (typeof fastify.clearUserCache === 'function') {
      await fastify.clearUserCache(userId);
    }

    return { userId, permission };
  }

  /**
   * 响应 USER_PREFERENCE_UPDATED 事件，从 users.messagePermission 同步更新 user_conversation_preferences
   * @param {number} userId
   * @param {string} dmPolicy
   */
  async function syncPreferenceFromUser(userId, dmPolicy) {
    if (!userId) return null;
    const permission = normalizeConversationPermission(dmPolicy);
    await upsertPreferenceRow(db, userId, permission);
    return { userId, permission };
  }

  /**
   * 查询已存在的 1v1 会话（不自动创建）
   * @param {number} userAId
   * @param {number} userBId
   */
  async function getDirectConversation(userAId, userBId) {
    const user1Id = Math.min(userAId, userBId);
    const user2Id = Math.max(userAId, userBId);
    const directKey = buildDirectKey(user1Id, user2Id);

    const [conv] = await db
      .select()
      .from(conversations)
      .where(
        or(
          eq(conversations.directKey, directKey),
          and(
            eq(conversations.user1Id, user1Id),
            eq(conversations.user2Id, user2Id)
          )
        )
      )
      .limit(1);

    return conv || null;
  }

  /**
   * 确保指定会话的参与者记录存在（幂等）
   * @param {object} executor - db 或事务 tx
   * @param {number} conversationId
   * @param {Array<{ userId: number, role?: string }>} members
   */
  async function ensureParticipants(executor, conversationId, members) {
    if (!Array.isArray(members) || members.length === 0) return;
    await executor
      .insert(conversationParticipants)
      .values(
        members.map((m) => ({
          conversationId,
          userId: m.userId,
          role: m.role || 'member',
        }))
      )
      .onConflictDoNothing({
        target: [
          conversationParticipants.conversationId,
          conversationParticipants.userId,
        ],
      });
  }

  /**
   * 并发安全获取或创建 1v1 直接会话（并确保双方参与记录就绪）
   * @param {number} userAId
   * @param {number} userBId
   * @param {{ createdBy?: number }} [options]
   */
  async function getOrCreateDirectConversation(userAId, userBId, options = {}) {
    if (userAId === userBId) {
      throw createConversationError(400, '不能给自己发消息');
    }

    const user1Id = Math.min(userAId, userBId);
    const user2Id = Math.max(userAId, userBId);
    const directKey = buildDirectKey(user1Id, user2Id);

    return db.transaction(async (tx) => {
      // 优先兼容历史尚未填充 directKey 的记录
      let [conv] = await tx
        .select()
        .from(conversations)
        .where(
          or(
            eq(conversations.directKey, directKey),
            and(
              eq(conversations.user1Id, user1Id),
              eq(conversations.user2Id, user2Id)
            )
          )
        )
        .limit(1);

      if (!conv) {
        [conv] = await tx
          .insert(conversations)
          .values({
            type: 'direct',
            directKey,
            user1Id,
            user2Id,
            createdBy: options.createdBy ?? userAId,
          })
          .onConflictDoUpdate({
            target: [conversations.user1Id, conversations.user2Id],
            set: { directKey, updatedAt: new Date() },
          })
          .returning();
      } else if (!conv.directKey) {
        [conv] = await tx
          .update(conversations)
          .set({ directKey, updatedAt: new Date() })
          .where(eq(conversations.id, conv.id))
          .returning();
      }

      await ensureParticipants(tx, conv.id, [
        { userId: user1Id, role: 'member' },
        { userId: user2Id, role: 'member' },
      ]);

      return conv;
    });
  }

  /**
   * 按 ID 获取会话
   * @param {number} conversationId
   */
  async function getConversationById(conversationId) {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return conv || null;
  }

  /**
   * 查询某用户在指定会话中的成员记录
   * @param {number} conversationId
   * @param {number} userId
   */
  async function getParticipant(conversationId, userId) {
    const [participant] = await db
      .select()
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

  /**
   * 获取会话所有有效成员 ID
   * @param {number} conversationId
   */
  async function listParticipantIds(conversationId) {
    const rows = await db
      .select({ userId: conversationParticipants.userId })
      .from(conversationParticipants)
      .where(
        and(
          eq(conversationParticipants.conversationId, conversationId),
          isNull(conversationParticipants.leftAt)
        )
      );
    return rows.map((r) => r.userId);
  }

  /**
   * 批量查询当前用户在多个会话中的最新一条「实际可见」消息
   * （自动过滤 clearedBeforeMessageId 与 message_deletions，修复删最新消息残留脏预览 Bug）
   * @param {number} currentUserId
   * @param {Array<{ conversationId: number, clearedBeforeMessageId: number|null }>} entries
   * @returns {Promise<Map<number, object>>}
   */
  async function getLatestVisibleMessages(currentUserId, entries) {
    const result = new Map();
    if (!entries || entries.length === 0) return result;

    const convIds = entries.map((e) => e.conversationId);
    const idListSql = sql.join(
      convIds.map((id) => sql`${id}`),
      sql`, `
    );

    const queryResult = await db.execute(sql`
      SELECT DISTINCT ON (m.conversation_id)
        m.id,
        m.conversation_id AS "conversationId",
        m.sender_id AS "senderId",
        m.type,
        m.content,
        m.is_recalled AS "isRecalled",
        m.is_read AS "isRead",
        m.created_at AS "createdAt"
      FROM messages m
      INNER JOIN conversation_participants cp
        ON cp.conversation_id = m.conversation_id
        AND cp.user_id = ${currentUserId}
      WHERE m.conversation_id IN (${idListSql})
        AND (cp.cleared_before_message_id IS NULL OR m.id > cp.cleared_before_message_id)
        AND NOT EXISTS (
          SELECT 1 FROM message_deletions md
          WHERE md.message_id = m.id AND md.user_id = ${currentUserId}
        )
      ORDER BY m.conversation_id, m.id DESC
    `);

    const rows = Array.isArray(queryResult)
      ? queryResult
      : queryResult?.rows || [];

    for (const row of rows) {
      result.set(Number(row.conversationId), {
        id: Number(row.id),
        senderId: row.senderId != null ? Number(row.senderId) : null,
        type: row.type || 'text',
        content: row.isRecalled ? '撤回了一条消息' : row.content,
        isRecalled: Boolean(row.isRecalled),
        isRead: Boolean(row.isRead),
        isSentByMe: Number(row.senderId) === currentUserId,
        createdAt: row.createdAt,
      });
    }

    return result;
  }

  /**
   * 获取当前用户的会话列表（基于 conversation_participants，支持置顶、未读筛选与关键字搜索）
   * @param {number} currentUserId
   * @param {{ page?: number, limit?: number, filter?: 'all' | 'unread', q?: string }} [options]
   */
  async function listConversations(currentUserId, options = {}) {
    const page = Math.max(1, Number(options.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));
    const offset = (page - 1) * limit;
    const filter = options.filter === 'unread' ? 'unread' : 'all';
    const keyword = typeof options.q === 'string' ? options.q.trim() : '';

    const conditions = [
      eq(conversationParticipants.userId, currentUserId),
      eq(conversationParticipants.isHidden, false),
      isNull(conversationParticipants.leftAt),
      sql`${conversations.lastMessageId} IS NOT NULL`,
    ];

    if (filter === 'unread') {
      conditions.push(sql`${conversationParticipants.unreadCount} > 0`);
    }

    if (keyword) {
      const pattern = `%${keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      conditions.push(
        or(
          sql`${conversations.title} ILIKE ${pattern} ESCAPE '\\'`,
          sql`EXISTS (
            SELECT 1
            FROM conversation_participants cp_other
            INNER JOIN users u_other ON u_other.id = cp_other.user_id
            WHERE cp_other.conversation_id = ${conversations.id}
              AND cp_other.user_id <> ${currentUserId}
              AND (
                u_other.username ILIKE ${pattern} ESCAPE '\\'
                OR u_other.name ILIKE ${pattern} ESCAPE '\\'
              )
          )`
        )
      );
    }

    const whereClause = and(...conditions);

    const rows = await db
      .select({
        conversationId: conversations.id,
        type: conversations.type,
        title: conversations.title,
        avatar: conversations.avatar,
        contextType: conversations.contextType,
        contextId: conversations.contextId,
        lastMessageId: conversations.lastMessageId,
        lastMessageAt: conversations.lastMessageAt,
        unreadCount: conversationParticipants.unreadCount,
        isPinned: conversationParticipants.isPinned,
        pinnedAt: conversationParticipants.pinnedAt,
        isMuted: conversationParticipants.isMuted,
        clearedBeforeMessageId: conversationParticipants.clearedBeforeMessageId,
        lastReadMessageId: conversationParticipants.lastReadMessageId,
      })
      .from(conversationParticipants)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationParticipants.conversationId)
      )
      .where(whereClause)
      .orderBy(
        desc(conversationParticipants.isPinned),
        sql`${conversationParticipants.pinnedAt} DESC NULLS LAST`,
        desc(conversations.lastMessageAt),
        desc(conversations.id)
      )
      .limit(limit)
      .offset(offset);

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(conversationParticipants)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationParticipants.conversationId)
      )
      .where(whereClause);

    const convIds = rows.map((r) => r.conversationId);

    // 批量查询对端用户（针对 direct 会话）
    const otherUserByConvId = new Map();
    if (convIds.length > 0) {
      const otherRows = await db
        .select({
          conversationId: conversationParticipants.conversationId,
          userId: users.id,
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
            inArray(conversationParticipants.conversationId, convIds),
            sql`${conversationParticipants.userId} <> ${currentUserId}`
          )
        );

      for (const r of otherRows) {
        if (!otherUserByConvId.has(r.conversationId)) {
          otherUserByConvId.set(r.conversationId, {
            id: r.userId,
            username: r.username,
            name: r.name,
            avatar: r.avatar,
            isDeleted: Boolean(r.isDeleted),
            isBanned: Boolean(
              r.isBanned &&
                (!r.bannedUntil || new Date(r.bannedUntil) > new Date())
            ),
          });
        }
      }
    }

    // 批量获取每个会话对当前用户实际可见的最新消息
    const latestMap = await getLatestVisibleMessages(
      currentUserId,
      rows.map((r) => ({
        conversationId: r.conversationId,
        clearedBeforeMessageId: r.clearedBeforeMessageId,
      }))
    );

    const items = rows.map((row) => {
      const otherUser = otherUserByConvId.get(row.conversationId) || null;
      return {
        id: row.conversationId,
        type: row.type,
        title: row.title || otherUser?.name || otherUser?.username || '会话',
        avatar: row.avatar || otherUser?.avatar || null,
        contextType: row.contextType,
        contextId: row.contextId,
        lastMessageAt: row.lastMessageAt,
        isPinned: Boolean(row.isPinned),
        isMuted: Boolean(row.isMuted),
        unreadCount: Number(row.unreadCount || 0),
        // 兼容当前前端（user + latestMessage 字段形状）
        user: otherUser,
        latestMessage: latestMap.get(row.conversationId) || null,
      };
    });

    return { items, page, limit, total: Number(total) };
  }

  /**
   * 获取当前用户未读消息统计（含总未读与免打扰未读，Redis 缓存）
   * @param {number} currentUserId
   */
  async function getUnreadCount(currentUserId) {
    const fetcher = async () => {
      const [result] = await db
        .select({
          totalUnread: sql`COALESCE(SUM(${conversationParticipants.unreadCount}), 0)`,
          mutedUnread: sql`COALESCE(SUM(CASE WHEN ${conversationParticipants.isMuted} THEN ${conversationParticipants.unreadCount} ELSE 0 END), 0)`,
        })
        .from(conversationParticipants)
        .where(
          and(
            eq(conversationParticipants.userId, currentUserId),
            eq(conversationParticipants.isHidden, false),
            isNull(conversationParticipants.leftAt),
            sql`${conversationParticipants.unreadCount} > 0`
          )
        );

      const totalUnread = Number(result?.totalUnread || 0);
      const mutedUnread = Number(result?.mutedUnread || 0);
      return {
        count: totalUnread,
        totalUnread,
        mutedUnread,
      };
    };

    if (fastify.cache) {
      return fastify.cache.remember(
        getUnreadCacheKey(currentUserId),
        UNREAD_CACHE_TTL_SECONDS,
        fetcher
      );
    }

    return fetcher();
  }

  /**
   * 显式标记会话已读（更新参与者水位线、同步历史 isRead 过渡列、发出已读事件）
   * @param {number} conversationId
   * @param {number} currentUserId
   * @param {{ lastReadMessageId?: number }} [options]
   */
  async function markConversationRead(conversationId, currentUserId, options = {}) {
    const conv = await getConversationById(conversationId);
    if (!conv) {
      throw createConversationError(404, '会话不存在');
    }

    const participant = await getParticipant(conversationId, currentUserId);
    if (!participant) {
      throw createConversationError(403, '你不是该会话成员');
    }

    const now = new Date();
    const maxConvMsgId = conv.lastMessageId || 0;
    let candidateId = maxConvMsgId;

    // 校验外部传入的 lastReadMessageId：必须属于当前会话且单调不倒退
    if (options.lastReadMessageId != null) {
      const requested = Number(options.lastReadMessageId);
      if (Number.isInteger(requested) && requested > 0) {
        const [ownedMsg] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.id, requested),
              eq(messages.conversationId, conversationId)
            )
          )
          .limit(1);
        if (ownedMsg) {
          candidateId = Math.min(ownedMsg.id, maxConvMsgId || ownedMsg.id);
        }
      }
    }

    const { readCursorId, nextUnreadCount } = await db.transaction(async (tx) => {
      const [lockedParticipant] = await tx
        .select()
        .from(conversationParticipants)
        .where(eq(conversationParticipants.id, participant.id))
        .for('update')
        .limit(1);

      // 事务内重新读取会话最新 lastMessageId，避免并发新消息到达时误用事务外旧快照清零未读数
      const [freshConv] = await tx
        .select({ lastMessageId: conversations.lastMessageId })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      const latestConvMsgId = freshConv?.lastMessageId || 0;

      const prevReadId = lockedParticipant?.lastReadMessageId || 0;
      const cursorId = Math.max(prevReadId, candidateId) || null;

      let remainingUnread = 0;
      if (latestConvMsgId > 0 && (cursorId == null || cursorId < latestConvMsgId)) {
        const effectiveFloorId = Math.max(
          cursorId || 0,
          lockedParticipant?.clearedBeforeMessageId || 0
        );
        const [{ count: remaining }] = await tx
          .select({ count: count() })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              gt(messages.id, effectiveFloorId),
              eq(messages.isRecalled, false),
              or(
                isNull(messages.senderId),
                sql`${messages.senderId} <> ${currentUserId}`
              ),
              sql`NOT EXISTS (
                SELECT 1 FROM message_deletions md
                WHERE md.message_id = ${messages.id} AND md.user_id = ${currentUserId}
              )`
            )
          );
        remainingUnread = Number(remaining || 0);
      }

      await tx
        .update(conversationParticipants)
        .set({
          unreadCount: remainingUnread,
          lastReadMessageId: cursorId,
          lastReadAt: now,
        })
        .where(eq(conversationParticipants.id, participant.id));

      return { readCursorId: cursorId, nextUnreadCount: remainingUnread };
    });

    await invalidateUnreadCache(currentUserId);

    if (fastify.eventBus) {
      const participantIds = await listParticipantIds(conversationId);
      fastify.eventBus.emit(EVENTS.CONVERSATION_READ, {
        conversationId,
        userId: currentUserId,
        participantIds,
        lastReadMessageId: readCursorId,
        readAt: now.toISOString(),
      });
    }

    return {
      success: true,
      lastReadMessageId: readCursorId,
      unreadCount: nextUnreadCount,
    };
  }

  /**
   * 更新当前用户在指定会话中的个人偏好（置顶 / 免打扰）
   * @param {number} conversationId
   * @param {number} currentUserId
   * @param {{ isPinned?: boolean, isMuted?: boolean }} patch
   */
  async function updateParticipantPreferences(conversationId, currentUserId, patch = {}) {
    const participant = await getParticipant(conversationId, currentUserId);
    if (!participant) {
      throw createConversationError(404, '会话不存在或你不是成员');
    }

    const updates = {};
    if (typeof patch.isPinned === 'boolean') {
      updates.isPinned = patch.isPinned;
      updates.pinnedAt = patch.isPinned ? new Date() : null;
    }
    if (typeof patch.isMuted === 'boolean') {
      updates.isMuted = patch.isMuted;
    }

    if (Object.keys(updates).length === 0) {
      return {
        conversationId,
        isPinned: participant.isPinned,
        isMuted: participant.isMuted,
      };
    }

    const [updated] = await db
      .update(conversationParticipants)
      .set(updates)
      .where(eq(conversationParticipants.id, participant.id))
      .returning();

    if (typeof patch.isMuted === 'boolean') {
      await invalidateUnreadCache(currentUserId);
    }

    return {
      conversationId,
      isPinned: updated.isPinned,
      isMuted: updated.isMuted,
    };
  }

  /**
   * O(1) 清空聊天记录（保留会话在列表中，仅推进 clearedBeforeMessageId 水位线）
   * @param {number} conversationId
   * @param {number} currentUserId
   */
  async function clearConversation(conversationId, currentUserId) {
    const conv = await getConversationById(conversationId);
    if (!conv) {
      throw createConversationError(404, '会话不存在');
    }
    const participant = await getParticipant(conversationId, currentUserId);
    if (!participant) {
      throw createConversationError(403, '你不是该会话成员');
    }

    await db
      .update(conversationParticipants)
      .set({
        clearedBeforeMessageId: conv.lastMessageId || participant.clearedBeforeMessageId,
        unreadCount: 0,
      })
      .where(eq(conversationParticipants.id, participant.id));

    await invalidateUnreadCache(currentUserId);
    return { success: true };
  }

  /**
   * O(1) 删除会话（隐藏列表项 + 推进清空水位线 + 清零未读数，不再逐行更新 messages）
   * @param {number} conversationId
   * @param {number} currentUserId
   */
  async function deleteConversation(conversationId, currentUserId) {
    const conv = await getConversationById(conversationId);
    if (!conv) {
      throw createConversationError(404, '会话不存在');
    }
    const participant = await getParticipant(conversationId, currentUserId);
    if (!participant) {
      throw createConversationError(403, '你不是该会话成员');
    }

    await db
      .update(conversationParticipants)
      .set({
        isHidden: true,
        isPinned: false,
        pinnedAt: null,
        clearedBeforeMessageId: conv.lastMessageId || participant.clearedBeforeMessageId,
        unreadCount: 0,
      })
      .where(eq(conversationParticipants.id, participant.id));

    await invalidateUnreadCache(currentUserId);
    return { success: true };
  }

  /**
   * 用户匿名化事务内清理会话数据（供 registerUserAnonymizeHook 调用）
   * @param {object} tx
   * @param {number} userId
   */
  async function anonymizeUserData(tx, userId) {
    await tx
      .update(conversationParticipants)
      .set({
        isHidden: true,
        isPinned: false,
        pinnedAt: null,
        unreadCount: 0,
      })
      .where(eq(conversationParticipants.userId, userId));

    await tx
      .delete(userConversationPreferences)
      .where(eq(userConversationPreferences.userId, userId));

    await tx
      .delete(messageDeletions)
      .where(eq(messageDeletions.userId, userId));
  }

  return {
    createError: createConversationError,
    normalizePermission: normalizeConversationPermission,
    buildDirectKey,
    invalidateUnreadCache,
    registerBeforeSendHook,
    unregisterBeforeSendHook,
    runBeforeSendHooks,
    getUserPreference,
    updateUserPreference,
    syncPreferenceFromUser,
    getDirectConversation,
    getOrCreateDirectConversation,
    getConversationById,
    getParticipant,
    listParticipantIds,
    listConversations,
    getUnreadCount,
    markConversationRead,
    updateParticipantPreferences,
    clearConversation,
    deleteConversation,
    anonymizeUserData,
  };
}
