import db from '../../db/index.js';
import { oplogs, users } from '../../db/schema.js';
import { eq, desc, and, like, count } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

export default async function oplogsRoutes(fastify, options) {
  // 获取操作日志列表（管理员/版主）
  fastify.get('/', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['oplogs'],
      description: '获取操作日志列表',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          targetType: { type: 'string' },
          action: { type: 'string' },
          targetId: { type: 'number' },
          moderatorId: { type: 'number' },
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
          search: { type: 'string' },
        },
      },
    },
  }, async (request) => {
    const {
      targetType = 'all',
      action = 'all',
      targetId,
      moderatorId,
      page = 1,
      limit = 20,
      search,
    } = request.query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (targetType !== 'all') {
      conditions.push(eq(oplogs.targetType, targetType));
    }
    if (action !== 'all') {
      conditions.push(eq(oplogs.action, action));
    }
    if (targetId) {
      conditions.push(eq(oplogs.targetId, targetId));
    }
    if (moderatorId) {
      conditions.push(eq(oplogs.moderatorId, moderatorId));
    }
    if (search && search.trim()) {
      conditions.push(like(users.username, `%${search.trim()}%`));
    }

    const targetUsers = alias(users, 'targetUsers');

    let query = db
      .select({
        id: oplogs.id,
        action: oplogs.action,
        targetType: oplogs.targetType,
        targetId: oplogs.targetId,
        reason: oplogs.reason,
        previousStatus: oplogs.previousStatus,
        newStatus: oplogs.newStatus,
        targetLabel: oplogs.targetLabel,
        metadata: oplogs.metadata,
        createdAt: oplogs.createdAt,
        moderatorUsername: users.username,
        moderatorName: users.name,
        moderatorRole: users.role,
        targetUserUsername: targetUsers.username,
        targetUserName: targetUsers.name,
        targetUserRole: targetUsers.role,
      })
      .from(oplogs)
      .innerJoin(users, eq(oplogs.moderatorId, users.id))
      .leftJoin(targetUsers, and(eq(oplogs.targetId, targetUsers.id), eq(oplogs.targetType, 'user')));

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const logsList = await query
      .orderBy(desc(oplogs.createdAt))
      .limit(limit)
      .offset(offset);

    // 按 targetType 归组，经 fastify.oplogTargets 批量补充业务模块目标详情（避免 core 跨表 JOIN）
    const idsByType = new Map();
    for (const log of logsList) {
      if (log.targetType === 'user') continue;
      if (!idsByType.has(log.targetType)) {
        idsByType.set(log.targetType, new Set());
      }
      idsByType.get(log.targetType).add(log.targetId);
    }

    const resolvedByType = new Map();
    await Promise.all(
      Array.from(idsByType.entries()).map(async ([type, idSet]) => {
        const resolver = fastify.oplogTargets?.get(type);
        if (!resolver) return;
        try {
          const map = await resolver(Array.from(idSet));
          if (map instanceof Map) {
            resolvedByType.set(type, map);
          }
        } catch (error) {
          fastify.log.error(error, `[oplogs] 解析目标详情失败: ${type}`);
        }
      })
    );

    const enrichedLogs = logsList.map((log) => {
      let targetInfo = null;

      if (log.targetType === 'user' && log.targetUserUsername) {
        targetInfo = {
          username: log.targetUserUsername,
          name: log.targetUserName,
          role: log.targetUserRole,
          label: log.targetLabel || null,
        };
      } else {
        const resolved = resolvedByType.get(log.targetType)?.get(log.targetId);
        if (resolved) {
          targetInfo = {
            ...resolved,
            ...(log.targetLabel && !resolved.title && !resolved.content ? { label: log.targetLabel } : {}),
            ...(log.targetType === 'topic' && log.targetLabel ? { title: log.targetLabel } : {}),
            ...(log.targetType === 'post' && log.targetLabel ? { content: log.targetLabel } : {}),
          };
        } else if (log.targetLabel) {
          // 目标已被硬删或对应业务模块未加载时，回退使用日志写入时的快照标签
          targetInfo = {
            label: log.targetLabel,
            title: log.targetLabel,
            ...(log.targetType === 'post' ? { content: log.targetLabel } : {}),
          };
        }
      }

      const {
        targetLabel,
        targetUserUsername,
        targetUserName,
        targetUserRole,
        ...cleanLog
      } = log;

      return {
        ...cleanLog,
        targetInfo,
      };
    });

    let countQuery = db
      .select({ count: count() })
      .from(oplogs)
      .innerJoin(users, eq(oplogs.moderatorId, users.id));

    if (conditions.length > 0) {
      countQuery = countQuery.where(and(...conditions));
    }

    const [{ count: total }] = await countQuery;

    return {
      items: enrichedLogs,
      page,
      limit,
      total,
    };
  });

  // 根据目标ID获取操作日志（查看特定内容的操作历史）
  fastify.get('/:targetType/:targetId', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['oplogs'],
      description: '获取特定内容的操作日志',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['targetType', 'targetId'],
        properties: {
          targetType: { type: 'string', minLength: 1, maxLength: 50 },
          targetId: { type: 'number' },
        },
      },
    },
  }, async (request) => {
    const { targetType, targetId } = request.params;

    const logs = await db
      .select({
        id: oplogs.id,
        action: oplogs.action,
        reason: oplogs.reason,
        previousStatus: oplogs.previousStatus,
        newStatus: oplogs.newStatus,
        metadata: oplogs.metadata,
        createdAt: oplogs.createdAt,
        moderatorUsername: users.username,
        moderatorName: users.name,
        moderatorRole: users.role,
      })
      .from(oplogs)
      .innerJoin(users, eq(oplogs.moderatorId, users.id))
      .where(
        and(
          eq(oplogs.targetType, targetType),
          eq(oplogs.targetId, targetId)
        )
      )
      .orderBy(desc(oplogs.createdAt));

    return { items: logs };
  });
}
