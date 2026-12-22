import db from '../../db/index.js';
import { reports, users, systemSettings } from '../../db/schema.js';
import { eq, desc, and, like, count } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  USER_MANAGE_DENY_CODES,
  isUserEffectivelyBanned,
  checkCanManageUser,
} from '../../services/user/index.js';
import { EVENTS } from '../../constants/events.js';

const MANAGE_USER_ERRORS = {
  ban: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能封禁自己',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能封禁第一个管理员（创始人）',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以封禁其他管理员',
  },
  unban: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能解封自己',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能操作第一个管理员（创始人）',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以解封其他管理员',
  },
  change_role: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能修改自己的角色',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能修改第一个管理员（创始人）的角色',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以修改其他管理员的角色',
  },
};

function getManageUserError(action, code) {
  return MANAGE_USER_ERRORS[action]?.[code] || '无权执行此操作';
}

// 生成举报通知消息
function getReportNotificationMessage(label, action) {
  const type = label || '内容';

  if (action === 'resolve') {
    return `您举报的${type}已被处理，感谢您帮助维护社区秩序`;
  } else if (action === 'dismiss') {
    return `您举报的${type}未发现违规，感谢您的关注`;
  }

  return '您的举报已被处理';
}

export default async function moderationRoutes(fastify, options) {
  // 底座内置：注册 'user' 举报目标（业务模块如 forum 通过 fastify.reports.registerTarget 注册 topic/post）
  if (fastify.reports && !fastify.reports.hasTarget('user')) {
    fastify.reports.registerTarget('user', {
      label: '用户',
      async exists(targetId) {
        const [user] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
        return user && !isUserEffectivelyBanned(user)
          ? { exists: true, name: user.username }
          : { exists: false };
      },
      async getDetail(targetId) {
        const [user] = await db
          .select({
            username: users.username,
            name: users.name,
            isBanned: users.isBanned,
          })
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        return user || null;
      },
      async getNotificationMeta(targetId) {
        const [user] = await db
          .select({ username: users.username })
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        return user
          ? {
              targetUsername: user.username,
              actionUrl: `/users/${user.username}`,
              actionLabel: '查看用户',
            }
          : {};
      },
    });
  }

  // ============= 新的统一举报接口 =============

  // 创建举报
  fastify.post('/reports', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['moderation'],
      description: '举报内容或用户',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['reportType', 'targetId', 'reason'],
        properties: {
          reportType: { type: 'string', minLength: 1, maxLength: 50 },
          targetId: { type: 'number' },
          reason: { type: 'string', minLength: 10, maxLength: 500 }
        }
      }
    }
  }, async (request, reply) => {
    const { reportType, targetId, reason } = request.body;

    const targetHandler = fastify.reports?.getTarget(reportType);
    if (!targetHandler) {
      return reply.code(400).send({ error: `不支持的举报类型: ${reportType}` });
    }

    const { exists: targetExists } = await targetHandler.exists(targetId, {
      reporterId: request.user.id,
    });
    if (!targetExists) {
      return reply.code(404).send({ error: '举报目标不存在或已被删除' });
    }

    // 检查是否已经举报过
    const [existing] = await db
      .select()
      .from(reports)
      .where(and(
        eq(reports.reportType, reportType),
        eq(reports.targetId, targetId),
        eq(reports.reporterId, request.user.id),
        eq(reports.status, 'pending')
      ))
      .limit(1);

    if (existing) {
      return reply.code(400).send({ error: '您已经举报过此内容，请等待处理' });
    }

    const [newReport] = await db.insert(reports).values({
      reportType,
      targetId,
      reporterId: request.user.id,
      reason,
      status: 'pending'
    }).returning();

    // 可选钩子：由扩展固化举报瞬间的上下文取证快照（如站内信消息前后文）
    if (typeof targetHandler.onReportCreated === 'function') {
      try {
        await targetHandler.onReportCreated(newReport);
      } catch (snapshotErr) {
        fastify.log.error(
          snapshotErr,
          `[举报] 目标 ${reportType}#${targetId} 采集证据快照失败`
        );
      }
    }

    fastify.eventBus?.emit(EVENTS.REPORT_CREATED, {
      id: newReport.id,
      reportType: newReport.reportType,
      targetId: newReport.targetId,
      reporterId: newReport.reporterId,
      reason: newReport.reason,
      createdAt: newReport.createdAt,
    });

    return { 
      message: '举报提交成功，我们会尽快处理', 
      report: newReport 
    };
  });

  // 获取举报列表（管理员/版主）
  fastify.get('/reports', {
    preHandler: [fastify.requirePermission('dashboard.reports')],
    schema: {
      tags: ['moderation'],
      description: '获取举报列表（管理员/版主）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          reportType: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'resolved', 'dismissed', 'all'] },
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
          search: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { reportType = 'all', status = 'pending', page = 1, limit = 20, search } = request.query;
    const offset = (page - 1) * limit;

    // 构建查询��件
    const conditions = [];
    if (reportType !== 'all') {
      conditions.push(eq(reports.reportType, reportType));
    }
    if (status !== 'all') {
      conditions.push(eq(reports.status, status));
    }
    // 添加搜索条件
    if (search && search.trim()) {
      conditions.push(like(reports.reason, `%${search.trim()}%`));
    }

    // 获取举报列表
    const resolverUsers = alias(users, 'resolverUsers');
    let query = db
      .select({
        id: reports.id,
        reportType: reports.reportType,
        targetId: reports.targetId,
        reason: reports.reason,
        status: reports.status,
        reporterUsername: users.username,
        reporterName: users.name,
        createdAt: reports.createdAt,
        resolvedAt: reports.resolvedAt,
        resolverNote: reports.resolverNote,
        resolvedBy: reports.resolvedBy,
        resolverUsername: resolverUsers.username,
      })
      .from(reports)
      .innerJoin(users, eq(reports.reporterId, users.id))
      .leftJoin(resolverUsers, eq(reports.resolvedBy, resolverUsers.id));

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const reportsList = await query
      .orderBy(desc(reports.createdAt))
      .limit(limit)
      .offset(offset);

    // 获取目标详情（经 reports 注册表分发，避免 core 直接查业务表）
    const enrichedReports = await Promise.all(reportsList.map(async (report) => {
      const targetHandler = fastify.reports?.getTarget(report.reportType);
      let targetInfo = null;
      if (targetHandler?.getDetail) {
        targetInfo = await targetHandler.getDetail(report.targetId, {
          reportId: report.id,
          reporterId: report.reporterId,
        });
      }

      return {
        ...report,
        targetInfo
      };
    }));

    // 获取总数
    let countQuery = db
      .select({ count: count() })
      .from(reports);

    if (conditions.length > 0) {
      countQuery = countQuery.where(and(...conditions));
    }

    const [{ count: total }] = await countQuery;

    return {
      items: enrichedReports,
      page,
      limit,
      total
    };
  });

  // 处理举报（管理员/版主）
  fastify.patch('/reports/:id/resolve', {
    preHandler: [fastify.requirePermission('dashboard.reports')],
    schema: {
      tags: ['moderation'],
      description: '处理举报（管理员/版主）',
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
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['resolve', 'dismiss'] },
          note: { type: 'string', maxLength: 500 }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;
    const { action, note } = request.body;

    const [report] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);

    if (!report) {
      return reply.code(404).send({ error: '举报不存在' });
    }

    if (report.status !== 'pending') {
      return reply.code(400).send({ error: '该举报已被处理' });
    }

    const [updated] = await db
      .update(reports)
      .set({
        status: action === 'resolve' ? 'resolved' : 'dismissed',
        resolvedBy: request.user.id,
        resolvedAt: new Date(),
        resolverNote: note || null
      })
      .where(eq(reports.id, id))
      .returning();

    // 获取导航所需的目标信息（经 reports 注册表分发）
    const targetHandler = fastify.reports?.getTarget(report.reportType);
    const extraMeta = targetHandler?.getNotificationMeta
      ? await targetHandler.getNotificationMeta(report.targetId)
      : {};
    const notificationMeta = {
      reportId: report.id,
      reportType: report.reportType,
      targetId: report.targetId,
      ...extraMeta,
    };

    // 发送通知给举报人
    try {
      await fastify.notification.send({
        userId: report.reporterId,
        type: action === 'resolve' ? 'report_resolved' : 'report_dismissed',
        triggeredByUserId: request.user.id,
        targetType: 'report',
        targetId: report.id,
        actionUrl: extraMeta?.actionUrl || null,
        message: getReportNotificationMessage(targetHandler?.label, action),
        metadata: notificationMeta
      });
    } catch (error) {
      // 通知发送失败不影响举报处理
      fastify.log.error(error, 'Failed to send report notification');
    }

    // 记录操作日志
    await fastify.oplog.add({
      action: action === 'resolve' ? 'report_resolve' : 'report_dismiss',
      targetType: 'report',
      targetId: report.id,
      moderatorId: request.user.id,
      reason: note || null,
      previousStatus: 'pending',
      newStatus: action === 'resolve' ? 'resolved' : 'dismissed',
      metadata: {
        reportType: report.reportType,
        targetId: report.targetId,
        reporterId: report.reporterId,
      },
      ip: request.ip,
      targetLabel: `${report.reportType}#${report.targetId}`,
    });

    return { 
      message: action === 'resolve' ? '举报已处理' : '举报已驳回',
      report: updated 
    };
  });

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

    // 计算封禁到期时间
    let bannedUntil = null;
    if (duration && duration > 0) {
      bannedUntil = new Date(Date.now() + duration * 60 * 1000);
    }

    const [updated] = await db
      .update(users)
      .set({
        isBanned: true,
        bannedUntil,
        bannedReason: reason || null,
        bannedBy: request.user.id,
      })
      .where(eq(users.id, id))
      .returning();

    // 记录审核日志
    await fastify.oplog.add({
      action: 'ban',
      targetType: 'user',
      targetId: id,
      moderatorId: request.user.id,
      reason,
      previousStatus: 'active',
      newStatus: 'banned',
      metadata: { duration, bannedUntil },
      ip: request.ip,
      targetLabel: user.username,
    });

    // 清除用户缓存，使封禁立即生效
    await fastify.clearUserCache(id);

    fastify.eventBus?.emit(EVENTS.USER_BANNED, {
      userId: id,
      username: user.username,
      bannedBy: request.user.id,
      reason: reason || null,
      bannedUntil: bannedUntil ? bannedUntil.toISOString() : null,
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
