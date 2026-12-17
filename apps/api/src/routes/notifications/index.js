import db from '../../db/index.js';
import { notifications, users } from '../../db/schema.js';
import { eq, desc, and, ilike, count, inArray, sql } from 'drizzle-orm';
import { createPaginator } from '../../utils/pagination.js';

const MAX_INT32 = 2147483647;
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * 转义 PostgreSQL LIKE/ILIKE 模式中的特殊字符
 * @param {string} value
 * @returns {string}
 */
function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 归一化通知分类参数（'all' 或空字符串视为不限分类）
 * @param {unknown} raw
 * @returns {string|null}
 */
function normalizeCategory(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'all') return null;
  return trimmed.slice(0, 30);
}

/**
 * 校验并构建高精度游标分页条件（保留微秒精度并用 PG 行值比较走单次 B-Tree 范围扫描）
 * 兼容新版 `createdAtCursor`（微秒 UTC 字符串）与历史 `createdAt` 字段。
 * @param {object} cursorData
 * @returns {{ valid: true, condition: import('drizzle-orm').SQL } | { valid: false }}
 */
function buildCursorCondition(cursorData) {
  const rawId = cursorData?.id;
  const rawTs = cursorData?.createdAtCursor ?? cursorData?.createdAt;

  const isValidId =
    typeof rawId === 'number' &&
    Number.isSafeInteger(rawId) &&
    rawId >= 1 &&
    rawId <= MAX_INT32;

  const isValidTs =
    typeof rawTs === 'string' &&
    ISO_TIMESTAMP_RE.test(rawTs) &&
    !Number.isNaN(Date.parse(rawTs));

  if (!isValidId || !isValidTs) {
    return { valid: false };
  }

  return {
    valid: true,
    condition: sql`(${notifications.createdAt}, ${notifications.id}) < (${rawTs}::timestamptz, ${rawId})`,
  };
}

export default async function notificationRoutes(fastify) {
  // 轻量级未读计数接口（供顶栏轮询使用，命中 Redis 缓存与部分索引）
  fastify.get('/unread-count', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '获取当前用户未读通知数量（轻量级）',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          properties: {
            unreadCount: { type: 'number' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const unreadCount = await fastify.notification.getUnreadCount(request.user.id);
      return { unreadCount };
    } catch (error) {
      request.log.error(error, '[通知] 获取未读通知数量失败');
      return reply.code(500).send({ error: '获取未读通知数量失败' });
    }
  });

  // 获取用户通知列表
  fastify.get('/', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '获取当前用户通知列表',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          unreadOnly: { type: 'boolean', default: false },
          readStatus: { type: 'string', enum: ['all', 'unread', 'read'] },
          category: { type: 'string', maxLength: 30 },
          type: { type: 'string', maxLength: 200 },
          search: { type: 'string', maxLength: 100 },
          cursor: { type: 'string', maxLength: 512 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const {
        unreadOnly = false,
        readStatus,
        category,
        type,
        search,
      } = request.query;
      const paginator = createPaginator(request.query, {
        cursorKeys: ['createdAtCursor', 'id'],
      });

      const normalizedCategory = normalizeCategory(category);
      const normalizedTypes = type
        ? type
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
      const normalizedSearch = search && search.trim() ? search.trim() : null;

      // 构建列表查询条件
      const conditions = [eq(notifications.userId, request.user.id)];

      if (normalizedCategory) {
        conditions.push(eq(notifications.category, normalizedCategory));
      }

      if (normalizedTypes.length === 1) {
        conditions.push(eq(notifications.type, normalizedTypes[0]));
      } else if (normalizedTypes.length > 1) {
        conditions.push(inArray(notifications.type, normalizedTypes));
      }

      if (normalizedSearch) {
        conditions.push(
          ilike(notifications.message, `%${escapeLikePattern(normalizedSearch)}%`)
        );
      }

      const effectiveReadStatus = readStatus || (unreadOnly ? 'unread' : 'all');
      if (effectiveReadStatus === 'unread') {
        conditions.push(eq(notifications.isRead, false));
      } else if (effectiveReadStatus === 'read') {
        conditions.push(eq(notifications.isRead, true));
      }

      // 处理 Cursor 模式分页条件（严格校验防止非法游标 500 与微秒截断漏数据）
      let cursorCondition = null;
      if (paginator.hasCursor && paginator.cursorData) {
        const parsedCursor = buildCursorCondition(paginator.cursorData);
        if (!parsedCursor.valid) {
          return reply.code(400).send({ error: '无效的分页游标' });
        }
        cursorCondition = parsedCursor.condition;
      }

      const allConditions = cursorCondition
        ? [...conditions, cursorCondition]
        : conditions;

      const listQuery = db
        .select({
          id: notifications.id,
          category: notifications.category,
          type: notifications.type,
          message: notifications.message,
          isRead: notifications.isRead,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
          createdAtCursor: sql`to_char(${notifications.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          targetType: notifications.targetType,
          targetId: notifications.targetId,
          actionUrl: notifications.actionUrl,
          triggeredByUserId: notifications.triggeredByUserId,
          triggeredByUsername: users.username,
          triggeredByAvatar: users.avatar,
          triggeredByName: users.name,
          metadata: notifications.metadata,
          // 兼容字段（待下一大版本移除）
          topicId: notifications.topicId,
          postId: notifications.postId,
        })
        .from(notifications)
        .leftJoin(users, eq(notifications.triggeredByUserId, users.id))
        .where(and(...allConditions))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(paginator.fetchSize)
        .offset(paginator.offset);

      // 单条聚合 SQL 同时计算全局未读与当前分类口径未读/已读
      const categoryFilterExpr = normalizedCategory
        ? sql` AND ${notifications.category} = ${normalizedCategory}`
        : sql``;

      const countsQuery = db
        .select({
          globalUnread: sql`COUNT(*) FILTER (WHERE ${notifications.isRead} = false)`.mapWith(Number),
          scopeUnread: sql`COUNT(*) FILTER (WHERE ${notifications.isRead} = false${categoryFilterExpr})`.mapWith(Number),
          scopeRead: sql`COUNT(*) FILTER (WHERE ${notifications.isRead} = true${categoryFilterExpr})`.mapWith(Number),
        })
        .from(notifications)
        .where(eq(notifications.userId, request.user.id));

      const needsFilteredTotal =
        !paginator.hasCursor && (normalizedTypes.length > 0 || Boolean(normalizedSearch));

      const totalQuery = needsFilteredTotal
        ? db
            .select({ count: count() })
            .from(notifications)
            .where(and(...conditions))
        : Promise.resolve(null);

      const [notificationsList, [countsRow], filteredTotalRows] = await Promise.all([
        listQuery,
        countsQuery,
        totalQuery,
      ]);

      const { items, nextCursor } = paginator.paginate(notificationsList);

      // 1. 剥离内部游标辅助字段并解析 metadata 为对象，供 enricher 与 formatter 统一读取
      for (const item of items) {
        delete item.createdAtCursor;
        item.metadata = fastify.notification.parseMetadata(item.metadata);
      }

      // 2. 经通知增强器批量补充业务关联上下文（如 forum 批量回填 topicTitle / postNumber / postHref）
      if (fastify.notificationEnricher) {
        await fastify.notificationEnricher.enrich(items);
      }

      // 3. 经类型注册表生成前端通用展示契约 `display`
      fastify.notification.attachDisplay(items);

      const unreadCount = Number(countsRow?.globalUnread || 0);
      const categoryUnreadCount = Number(countsRow?.scopeUnread || 0);
      const readCount = Number(countsRow?.scopeRead || 0);

      let totalCount = 0;
      if (needsFilteredTotal) {
        totalCount = Number(filteredTotalRows?.[0]?.count || 0);
      } else if (!paginator.hasCursor || (normalizedTypes.length === 0 && !normalizedSearch)) {
        if (effectiveReadStatus === 'unread') {
          totalCount = categoryUnreadCount;
        } else if (effectiveReadStatus === 'read') {
          totalCount = readCount;
        } else {
          totalCount = categoryUnreadCount + readCount;
        }
      }

      return {
        items,
        categories: fastify.notification.listCategories(),
        page: paginator.page,
        limit: paginator.limit,
        total: totalCount,
        unreadCount,
        categoryUnreadCount,
        readCount,
        nextCursor: nextCursor || undefined,
      };
    } catch (error) {
      request.log.error(error, '[通知] 获取通知列表失败');
      return reply.code(500).send({ error: '获取通知列表失败' });
    }
  });

  // 标记单条通知为已读（单次 UPDATE 完成鉴权与更新，避免泄露内部字段 dedupeKey）
  fastify.patch('/:id/read', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '标记通知为已读',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1, maximum: MAX_INT32 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id } = request.params;
      const now = new Date();

      const [updated] = await db
        .update(notifications)
        .set({
          isRead: true,
          readAt: sql`COALESCE(${notifications.readAt}, ${now})`,
        })
        .where(
          and(eq(notifications.id, id), eq(notifications.userId, request.user.id))
        )
        .returning({
          id: notifications.id,
          userId: notifications.userId,
          category: notifications.category,
          type: notifications.type,
          message: notifications.message,
          isRead: notifications.isRead,
          readAt: notifications.readAt,
          targetType: notifications.targetType,
          targetId: notifications.targetId,
          actionUrl: notifications.actionUrl,
          triggeredByUserId: notifications.triggeredByUserId,
          metadata: notifications.metadata,
          createdAt: notifications.createdAt,
          updatedAt: notifications.updatedAt,
        });

      if (!updated) {
        return reply.code(404).send({ error: '通知不存在' });
      }

      await fastify.notification.invalidateUnreadCache(request.user.id);
      return updated;
    } catch (error) {
      request.log.error(error, '[通知] 标记通知已读失败');
      return reply.code(500).send({ error: '标记通知已读失败' });
    }
  });

  // 标记所有（或指定分类）通知为已读（兼容空 body / 无 Content-Type 的旧客户端）
  fastify.post('/read-all', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '标记所有通知为已读（支持可选 body.category 筛选）',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            count: { type: 'number' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const rawCategory = request.body?.category;
      if (rawCategory !== undefined && rawCategory !== null && typeof rawCategory !== 'string') {
        return reply.code(400).send({ error: '无效的通知分类参数' });
      }
      const normalizedCategory = normalizeCategory(rawCategory);

      const conditions = [
        eq(notifications.userId, request.user.id),
        eq(notifications.isRead, false),
      ];
      if (normalizedCategory) {
        conditions.push(eq(notifications.category, normalizedCategory));
      }

      const result = await db
        .update(notifications)
        .set({
          isRead: true,
          readAt: new Date(),
        })
        .where(and(...conditions));

      const updatedCount = result.rowCount || 0;
      if (updatedCount > 0) {
        await fastify.notification.invalidateUnreadCache(request.user.id);
      }

      return {
        message: normalizedCategory ? '该分类通知已全部标记为已读' : '所有通知已标记为已读',
        count: updatedCount,
      };
    } catch (error) {
      request.log.error(error, '[通知] 批量标记已读失败');
      return reply.code(500).send({ error: '批量标记已读失败' });
    }
  });

  // 删除单条通知
  fastify.delete('/:id', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '删除通知',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer', minimum: 1, maximum: MAX_INT32 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { id } = request.params;

      const deleted = await db
        .delete(notifications)
        .where(
          and(eq(notifications.id, id), eq(notifications.userId, request.user.id))
        )
        .returning({ isRead: notifications.isRead });

      if (deleted.length === 0) {
        return reply.code(404).send({ error: '通知不存在' });
      }

      if (!deleted[0].isRead) {
        await fastify.notification.invalidateUnreadCache(request.user.id);
      }

      return { message: '通知删除成功' };
    } catch (error) {
      request.log.error(error, '[通知] 删除通知失败');
      return reply.code(500).send({ error: '删除通知失败' });
    }
  });

  // 删除所有（或指定分类）已读通知
  fastify.delete('/read/all', {
    preHandler: [fastify.authenticate],
    config: { skipBanCheck: true },
    schema: {
      tags: ['notifications'],
      description: '删除所有已读通知（支持按 category 筛选）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          category: { type: 'string', maxLength: 30 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const normalizedCategory = normalizeCategory(request.query?.category);

      const conditions = [
        eq(notifications.userId, request.user.id),
        eq(notifications.isRead, true),
      ];
      if (normalizedCategory) {
        conditions.push(eq(notifications.category, normalizedCategory));
      }

      const result = await db
        .delete(notifications)
        .where(and(...conditions));

      return {
        message: normalizedCategory ? '该分类已读通知已清除' : '所有已读通知已删除',
        count: result.rowCount || 0,
      };
    } catch (error) {
      request.log.error(error, '[通知] 删除已读通知失败');
      return reply.code(500).send({ error: '删除已读通知失败' });
    }
  });
}
