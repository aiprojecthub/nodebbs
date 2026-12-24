import db from '../../db/index.js';
import { users } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  MAX_BAN_DURATION_MINUTES,
  getManageUserError,
  applyUserBanDb,
  finalizeUserBanEffects,
  checkCanManageUser,
} from '../../services/user/index.js';
import { sendServiceError } from '../../utils/http-helpers.js';
import { EVENTS } from '../../constants/events.js';

/**
 * 用户处置相关路由（挂载在 /api/moderation 下，路径完全保持不变）
 * - POST /users/:id/ban
 * - POST /users/:id/unban
 * - GET  /users/:id/status
 * - PATCH /users/:id/role
 */
export default async function userModerationRoutes(fastify) {
  // Ban user (需要 dashboard.users 权限)
  fastify.post('/users/:id/ban', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['moderation'],
      description: '封禁用户，支持临时封禁',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1 },
        },
      },
      body: {
        type: 'object',
        properties: {
          duration: {
            type: ['integer', 'null'],
            minimum: 1,
            maximum: MAX_BAN_DURATION_MINUTES,
            description: '封禁时长（分钟），不填或 null 则永久封禁',
          },
          reason: { type: 'string', maxLength: 500 },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const { duration, reason } = request.body || {};

    await fastify.permission.check(request, 'dashboard.users');

    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, user);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('ban', manageCheck.code) });
    }

    let banRes;
    try {
      banRes = await applyUserBanDb(db, {
        userId: id,
        moderatorId: request.user.id,
        duration,
        publicReason: reason || null,
      });
    } catch (err) {
      return sendServiceError(reply, err, '封禁用户失败', {
        log: fastify.log,
        logMessage: '[封禁] 写入用户封禁状态失败',
      });
    }
    const { user: updated, duration: parsedDuration, bannedUntil } = banRes;

    await finalizeUserBanEffects(fastify, {
      user: updated,
      moderatorId: request.user.id,
      duration: parsedDuration,
      bannedUntil,
      auditReason: reason || null,
      publicReason: reason || null,
      ip: request.ip,
    });

    return {
      message: bannedUntil
        ? `用户已封禁至 ${bannedUntil.toLocaleString()}`
        : '用户已永久封禁',
      bannedUntil,
      reason,
      user: updated,
    };
  });

  // Unban user (需要 dashboard.users 权限)
  fastify.post('/users/:id/unban', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['moderation'],
      description: '解封用户',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1 },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;

    await fastify.permission.check(request, 'dashboard.users');

    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, user);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('unban', manageCheck.code) });
    }

    const [updated] = await db
      .update(users)
      .set({
        isBanned: false,
        bannedUntil: null,
        bannedReason: null,
        bannedBy: null,
      })
      .where(eq(users.id, id))
      .returning();

    await fastify.oplog.add({
      action: 'unban',
      targetType: 'user',
      targetId: id,
      moderatorId: request.user.id,
      previousStatus: 'banned',
      newStatus: 'active',
      ip: request.ip,
      targetLabel: user.username,
    });

    await fastify.clearUserCache(id);

    fastify.eventBus?.emit(EVENTS.USER_UNBANNED, {
      userId: id,
      username: user.username,
      unbannedBy: request.user.id,
    });

    return { message: '用户已解封', user: updated };
  });

  // Get user status (管理员/版主)
  fastify.get('/users/:id/status', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取用户状态（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1 },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;

    const [user] = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        role: users.role,
        isBanned: users.isBanned,
        bannedUntil: users.bannedUntil,
        bannedReason: users.bannedReason,
        bannedBy: users.bannedBy,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    let bannedByUser = null;
    if (user.bannedBy) {
      const [bannedBy] = await db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(eq(users.id, user.bannedBy))
        .limit(1);
      bannedByUser = bannedBy;
    }

    return {
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
      ban: {
        isBanned: user.isBanned,
        until: user.bannedUntil,
        reason: user.bannedReason,
      },
      bannedByUser,
    };
  });

  // Change user role (admin only)
  fastify.patch('/users/:id/role', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['moderation'],
      description: '修改用户角色（需要 dashboard.users 权限）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1 },
        },
      },
      body: {
        type: 'object',
        required: ['role'],
        properties: {
          role: { type: 'string', enum: ['user', 'admin'] },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const { role } = request.body;

    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, user);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('change_role', manageCheck.code) });
    }

    const [updated] = await db
      .update(users)
      .set({ role })
      .where(eq(users.id, id))
      .returning();

    await fastify.clearUserCache(id);

    return { message: '用户角色已更新', user: updated };
  });
}
