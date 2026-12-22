import db from '../../db/index.js';
import { users, systemSettings } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  getManageUserError,
  applyUserBanDb,
  finalizeUserBanEffects,
  checkCanManageUser,
} from '../../services/user/index.js';
import { EVENTS } from '../../constants/events.js';
import reportRoutes from './reports.js';

export default async function moderationRoutes(fastify) {
  // 举报治理路由模块（/reports/meta、POST /reports、/report-cases/*）
  fastify.register(reportRoutes);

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
          id: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        properties: {
          duration: { type: 'number', description: '封禁时长（分钟），不填则永久封禁' },
          reason: { type: 'string', maxLength: 500 }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;
    const { duration, reason } = request.body || {};

    // 检查 dashboard.users 权限
    await fastify.permission.check(request, 'dashboard.users');

    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, user);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('ban', manageCheck.code) });
    }

    const { user: updated, duration: parsedDuration, bannedUntil } = await applyUserBanDb(db, {
      userId: id,
      moderatorId: request.user.id,
      duration,
      publicReason: reason || null,
    });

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
          id: { type: 'number' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    // 检查 dashboard.users 权限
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

    // 记录审核日志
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

    // 清除用户缓存，使解封立即生效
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
          id: { type: 'number' }
        }
      }
    }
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

    // 获取封禁操作者信息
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
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '修改用户角色（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        required: ['role'],
        properties: {
          role: { type: 'string', enum: ['user', 'admin'] }
        }
      }
    }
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

    // 清除用户缓存，使角色变更立即生效
    await fastify.clearUserCache(id);

    return { message: '用户角色已更新', user: updated };
  });

  // 论坛专属待审路由（/stat /pending /approve /reject）已迁入 modules/forum/routes/moderation/

  // ============= 通用审核队列（P1）=============

  // 获取统一审核队列（多类型）
  fastify.get('/queue', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取统一审核队列（管理员/版主）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          type: { type: 'string' }, // 'all' | 'topic' | 'post' | ...
          status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'] },
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
        },
      },
    },
  }, async (request) => {
    const { type = 'all', status = 'pending', page = 1, limit = 20 } = request.query;
    return fastify.moderation.listQueue({ type, status, page, limit });
  });

  // 审核队列各类型待审计数
  fastify.get('/queue/stat', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '审核队列各类型待审计数（管理员/版主）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    const stat = await fastify.moderation.queueStat();
    const types = fastify.moderation
      .listTypes()
      .map((t) => ({ type: t, label: fastify.moderation.getAdapter(t)?.label || t }));
    return { ...stat, types };
  });

  // 通过一个审核项
  fastify.post('/queue/:id/approve', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '通过一个审核项（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } },
    },
  }, async (request, reply) => {
    try {
      const item = await fastify.moderation.review({
        itemId: request.params.id,
        action: 'approve',
        reviewerId: request.user.id,
      });
      return { message: '已通过', item };
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  // 驳回一个审核项
  fastify.post('/queue/:id/reject', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '驳回一个审核项（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } },
      body: { type: 'object', properties: { reason: { type: 'string', maxLength: 500 } } },
    },
  }, async (request, reply) => {
    try {
      const item = await fastify.moderation.review({
        itemId: request.params.id,
        action: 'reject',
        reviewerId: request.user.id,
        reason: request.body?.reason || null,
      });
      return { message: '已驳回', item };
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  // 读取内容审核配置
  fastify.get('/config', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '读取内容审核配置（管理员/版主）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    const cfg = await fastify.moderation.getConfig();
    const availableTypes = fastify.moderation.listTypes().map((t) => {
      const adapter = fastify.moderation.getAdapter(t);
      return { type: t, label: adapter?.label || t, kind: adapter?.kind || 'gate', defaultEnabled: adapter?.defaultEnabled ?? true };
    });
    return { ...cfg, availableTypes };
  });

  // 保存内容审核配置
  fastify.put('/config', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '保存内容审核配置（管理员/版主）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          types: { type: 'object', additionalProperties: { type: 'boolean' } },
        },
      },
    },
  }, async (request) => {
    const current = await fastify.moderation.getConfig();
    const next = {
      enabled: request.body?.enabled ?? current.enabled,
      types: { ...current.types, ...(request.body?.types || {}) },
    };
    const value = JSON.stringify(next);
    await db
      .insert(systemSettings)
      .values({
        key: 'moderation_config',
        value,
        valueType: 'json',
        description: '内容审核配置',
        updatedBy: request.user.id,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value, updatedBy: request.user.id },
      });
    fastify.settings.clearCache();
    return next;
  });
}
