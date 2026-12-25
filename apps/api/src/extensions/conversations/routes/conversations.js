import { and, eq, ne, or, sql } from 'drizzle-orm';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';

/**
 * 统一错误处理：将业务错误状态码透传给前端 ApiClient 约定的 { error } 格式
 */
function handleRouteError(reply, error) {
  if (error?.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
    return reply.code(error.statusCode).send({ error: error.message });
  }
  throw error;
}

/**
 * 会话系统规范 REST 路由（前缀 /api/conversations）
 *
 * 固定路径优先注册，避免与 /:conversationId 冲突：
 * - GET    /                                             会话列表（置顶优先、筛选、搜索）
 * - GET    /unread-count                                 未读消息统计
 * - GET    /stream                                       SSE 实时事件流（新消息/撤回/已读回执）
 * - GET    /preferences                                  获取当前用户站内信隐私偏好
 * - PATCH  /preferences                                  更新当前用户站内信隐私偏好
 * - POST   /direct                                       按对方 userId 获取或创建 1v1 直接会话
 * - GET    /recipients                                   搜索可发起站内信的站内用户（独立于业务模块搜索）
 * - GET    /admin/config                                 管理员获取风控与治理配置
 * - PATCH  /admin/config                                 管理员更新风控与治理配置
 * - GET    /:conversationId                              获取会话详情（含成员、已读水位线与发信资格）
 * - GET    /:conversationId/messages                     纯读消息记录（cursor 历史 / afterId 增量）
 * - POST   /:conversationId/messages                     发送消息（含治理风控与幂等去重）
 * - POST   /:conversationId/read                         显式标记会话已读（支持封禁用户清未读）
 * - PATCH  /:conversationId/preferences                  更新单会话偏好（置顶 / 免打扰）
 * - POST   /:conversationId/clear                        O(1) 清空会话历史记录
 * - DELETE /:conversationId                              O(1) 删除（隐藏）会话
 * - POST   /:conversationId/messages/:messageId/recall   限时撤回单条消息
 * - DELETE /:conversationId/messages/:messageId          按人软删除单条消息
 */
export default async function conversationRoutes(fastify) {
  const svc = fastify.conversations;

  // ============ GET / — 会话列表 ============
  fastify.get(
    '/',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '获取会话列表（含对当前用户可见的最新消息、未读数、置顶与免打扰状态）',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'number', default: 1 },
            limit: { type: 'number', default: 20, maximum: 100 },
            filter: { type: 'string', enum: ['all', 'unread'], default: 'all' },
            q: { type: 'string', maxLength: 100 },
          },
        },
      },
    },
    async (request) => {
      return svc.listConversations(request.user.id, request.query);
    }
  );

  // ============ GET /unread-count — 未读总数 ============
  fastify.get(
    '/unread-count',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '获取站内信未读消息总数',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const [unread, config] = await Promise.all([
        svc.getUnreadCount(request.user.id),
        svc.getConfig(),
      ]);
      return {
        ...unread,
        enabled: Boolean(config.enabled),
      };
    }
  );

  // ============ GET /stream — SSE 实时推送流 ============
  fastify.get(
    '/stream',
    {
      preHandler: [fastify.authenticate],
      // 允许被封禁用户接收历史同步，且归为 read 分级避免重连命中写限速
      config: { skipBanCheck: true, rateLimitTier: 'read' },
      schema: {
        tags: ['conversations'],
        description: '建立站内信 SSE 实时事件流（接收 message.created / message.recalled / conversation.read 事件）',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      return svc.attachStream(request, reply);
    }
  );

  // ============ GET /preferences — 获取个人站内信隐私偏好 ============
  fastify.get(
    '/preferences',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '获取当前用户的站内信接收权限偏好',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const permission = await svc.getUserPreference(request.user.id);
      return { permission };
    }
  );

  // ============ PATCH /preferences — 更新个人站内信隐私偏好 ============
  fastify.patch(
    '/preferences',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '更新当前用户的站内信接收权限偏好',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['permission'],
          properties: {
            permission: {
              type: 'string',
              enum: ['everyone', 'existing_only', 'disabled'],
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.updateUserPreference(
          request.user.id,
          request.body.permission
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ GET /recipients — 搜索可发信用户 ============
  fastify.get(
    '/recipients',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '按关键词搜索可发起站内信的正常用户（不含自己、已注销与封禁中用户）',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            q: { type: 'string', maxLength: 50 },
            limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
          },
        },
      },
    },
    async (request, reply) => {
      const hasBypass = await svc.hasPrivacyBypass?.(request.user.id);
      const policyCheck = await svc.checkPreSendPolicy({
        senderId: request.user.id,
        senderCreatedAt: request.user.createdAt,
        conversation: null,
        hasBypass: Boolean(hasBypass),
      });
      if (!policyCheck.allowed) {
        return reply
          .code(policyCheck.statusCode || 403)
          .send({ error: policyCheck.reason || '无权发起站内信' });
      }

      const keyword = (request.query.q || '').trim();
      const limit = Math.min(20, Math.max(1, Number(request.query.limit) || 10));
      if (!keyword) {
        return { items: [] };
      }

      const escaped = keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`);
      const pattern = `%${escaped}%`;

      const rows = await db
        .select({
          id: users.id,
          username: users.username,
          name: users.name,
          avatar: users.avatar,
        })
        .from(users)
        .where(
          and(
            ne(users.id, request.user.id),
            eq(users.isDeleted, false),
            or(
              eq(users.isBanned, false),
              sql`(${users.bannedUntil} IS NOT NULL AND ${users.bannedUntil} <= NOW())`
            ),
            or(
              sql`${users.username} ILIKE ${pattern} ESCAPE '\\'`,
              sql`${users.name} ILIKE ${pattern} ESCAPE '\\'`
            )
          )
        )
        .limit(limit);

      return { items: rows };
    }
  );

  // ============ GET /direct/:recipientId — 只读查询既有 1v1 直接会话（不自动创建） ============
  fastify.get(
    '/direct/:recipientId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '按对方 userId 只读查询既有的 1v1 直接会话（用于旧路由兼容跳转，不创建空会话）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['recipientId'],
          properties: {
            recipientId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const currentUserId = request.user.id;
        const { recipientId } = request.params;
        if (currentUserId === recipientId) {
          return { conversation: null };
        }
        const conv = await svc.getDirectConversation(currentUserId, recipientId);
        if (!conv) {
          return { conversation: null };
        }
        const detail = await svc.getConversationDetail(conv.id, currentUserId);
        return { conversation: detail };
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ POST /direct — 获取或创建 1v1 直接会话 ============
  fastify.post(
    '/direct',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '按对方 userId 获取或创建 1v1 直接会话（返回完整会话详情与发信资格）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['recipientId'],
          properties: {
            recipientId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const currentUserId = request.user.id;
        const { recipientId } = request.body;

        if (currentUserId === recipientId) {
          return reply.code(400).send({ error: '不能给自己发消息' });
        }

        const [targetUser] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, recipientId), eq(users.isDeleted, false)))
          .limit(1);

        if (!targetUser) {
          return reply.code(404).send({ error: '收件人不存在' });
        }

        // 若双方尚无既有会话，先完整校验站内信总开关、发起权限、拉黑钩子与对方隐私设置，
        // 避免无权/被拉黑/对方禁信用户批量插入空会话记录或发起恶意会话举报
        let conv = await svc.getDirectConversation(currentUserId, recipientId);
        if (!conv) {
          const initiateCheck = await svc.checkCanSend({
            senderId: currentUserId,
            conversation: null,
            recipientIds: [recipientId],
          });
          if (!initiateCheck.allowed) {
            return reply
              .code(initiateCheck.statusCode || 403)
              .send({ error: initiateCheck.reason || '当前无法向该用户发起站内信' });
          }

          conv = await svc.getOrCreateDirectConversation(
            currentUserId,
            recipientId,
            { createdBy: currentUserId }
          );
        }

        const detail = await svc.getConversationDetail(conv.id, currentUserId);
        return { conversation: detail };
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ GET /admin/config — 管理员获取站内信治理配置 ============
  fastify.get(
    '/admin/config',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['conversations', 'admin'],
        description: '管理员获取站内信风控与治理配置',
        security: [{ bearerAuth: [] }],
      },
    },
    async () => {
      return svc.getConfig();
    }
  );

  // ============ PATCH /admin/config — 管理员更新站内信治理配置 ============
  fastify.patch(
    '/admin/config',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['conversations', 'admin'],
        description: '管理员更新站内信风控与治理配置',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            maxMessageLength: { type: 'integer', minimum: 100, maximum: 20000 },
            recallWindowSeconds: { type: 'integer', minimum: 0, maximum: 86400 },
            rateLimitPerMinute: { type: 'integer', minimum: 0, maximum: 600 },
            dailyNewDirectLimit: { type: 'integer', minimum: 0, maximum: 500 },
            minAccountAgeHours: { type: 'integer', minimum: 0, maximum: 8760 },
            blockedWords: {
              anyOf: [
                { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 1000 },
                { type: 'string', maxLength: 50000 },
              ],
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.updateConfig(request.body, request.user.id, {
          ip: request.ip,
        });
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ GET /:conversationId — 获取会话详情 ============
  fastify.get(
    '/:conversationId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '获取指定会话详情（含成员、未读、置顶/免打扰、对方已读水位线与发信资格）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.getConversationDetail(
          request.params.conversationId,
          request.user.id
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ GET /:conversationId/messages — 纯读消息列表 ============
  fastify.get(
    '/:conversationId/messages',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '纯读获取会话消息记录（支持 cursor 向上翻历史与 afterId 增量拉取，无写副作用）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            cursor: { type: 'string' },
            afterId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.listMessages(
          request.params.conversationId,
          request.user.id,
          request.query
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ POST /:conversationId/messages — 发送消息 ============
  fastify.post(
    '/:conversationId/messages',
    {
      preHandler: [fastify.authenticate, fastify.requireEmailVerification],
      schema: {
        tags: ['conversations'],
        description: '向指定会话发送消息（含隐私/拉黑/封禁校验、敏感词拦截、专属频控与幂等去重）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
        body: {
          type: 'object',
          required: ['content'],
          properties: {
            content: { type: 'string', minLength: 1 },
            type: { type: 'string', enum: ['text'], default: 'text' },
            clientMessageId: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { content, type, clientMessageId } = request.body;
        return await svc.sendMessage({
          conversationId: request.params.conversationId,
          senderId: request.user.id,
          content,
          type,
          clientMessageId,
        });
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ POST /:conversationId/read — 显式标记会话已读 ============
  fastify.post(
    '/:conversationId/read',
    {
      preHandler: [fastify.authenticate],
      // 允许被封禁用户清除自身未读角标
      config: { skipBanCheck: true },
      schema: {
        tags: ['conversations'],
        description: '显式标记指定会话为已读（推进已读水位线并通知对端已读回执）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
        body: {
          type: 'object',
          properties: {
            lastReadMessageId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.markConversationRead(
          request.params.conversationId,
          request.user.id,
          { lastReadMessageId: request.body?.lastReadMessageId }
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ PATCH /:conversationId/preferences — 更新单会话置顶/免打扰 ============
  fastify.patch(
    '/:conversationId/preferences',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '更新当前用户在指定会话的置顶或免打扰设置',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
        body: {
          type: 'object',
          properties: {
            isPinned: { type: 'boolean' },
            isMuted: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.updateParticipantPreferences(
          request.params.conversationId,
          request.user.id,
          request.body
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ POST /:conversationId/clear — O(1) 清空会话记录 ============
  fastify.post(
    '/:conversationId/clear',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '清空当前用户在该会话中的历史消息记录（保留会话在列表，O(1) 水位线）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.clearConversation(
          request.params.conversationId,
          request.user.id
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ DELETE /:conversationId — O(1) 删除（隐藏）会话 ============
  fastify.delete(
    '/:conversationId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '删除与隐藏指定会话（O(1) 推进清空水位线并清零未读）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        await svc.deleteConversation(
          request.params.conversationId,
          request.user.id
        );
        return { message: 'Conversation deleted successfully' };
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ POST /:conversationId/messages/:messageId/recall — 限时撤回 ============
  fastify.post(
    '/:conversationId/messages/:messageId/recall',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '在允许的时间窗内撤回自己发送的消息',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId', 'messageId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
            messageId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await svc.recallMessage(
          request.params.conversationId,
          request.params.messageId,
          request.user.id
        );
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );

  // ============ DELETE /:conversationId/messages/:messageId — 按人删除单条消息 ============
  fastify.delete(
    '/:conversationId/messages/:messageId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['conversations'],
        description: '按人软删除指定会话中的单条消息',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['conversationId', 'messageId'],
          properties: {
            conversationId: { type: 'integer', minimum: 1 },
            messageId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        await svc.deleteMessageForUser(
          request.params.conversationId,
          request.params.messageId,
          request.user.id
        );
        return { message: 'Message deleted successfully' };
      } catch (error) {
        return handleRouteError(reply, error);
      }
    }
  );
}
