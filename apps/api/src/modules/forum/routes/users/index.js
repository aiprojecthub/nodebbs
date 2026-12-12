import db from '#core/db/index.js';
import { users } from '#core/db/schema.js';
import { bookmarks, topics, categories } from '#modules/forum/db/schema.js';
import { eq, sql, desc, and, ilike, count, inArray } from 'drizzle-orm';
import { escapeLike, getReadableCategoryIds } from '../../services/visibilityService.js';

/**
 * 论坛用户维度扩展路由（挂载在 /api/users 下）
 * 从 core 的 routes/users 拆出，避免底座直接依赖论坛表。
 */
export default async function forumUserRoutes(fastify) {
  // 获取用户收藏的话题
  fastify.get('/:username/bookmarks', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['users'],
      description: '获取用户收藏的话题',
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', minimum: 1, default: 1 },
          limit: { type: 'number', minimum: 1, default: 20, maximum: 100 },
          search: { type: 'string' },
          sort: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    const { username } = request.params;
    const { page = 1, limit = 20, search, sort } = request.query;
    const offset = (page - 1) * limit;

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 隐私检查：只有本人或具有用户管理权限的用户可以查看收藏列表
    const currentUser = request.user;
    const isOwner = currentUser && currentUser.id === user.id;
    const canManageUsers = await fastify.permission.can(request, 'dashboard.users');

    if (!isOwner && !canManageUsers) {
      return reply.code(403).send({ error: '无权查看该用户的收藏列表' });
    }

    const readableCategoryIds = await getReadableCategoryIds({
      request,
      permission: fastify.permission,
      includePrivateForManager: true,
    });
    if (readableCategoryIds.length === 0) {
      return { items: [], page, limit, total: 0 };
    }

    const conditions = [
      eq(bookmarks.userId, user.id),
      eq(topics.isDeleted, false),
      eq(topics.approvalStatus, 'approved'),
      inArray(topics.categoryId, readableCategoryIds),
    ];

    if (search && search.trim()) {
      conditions.push(ilike(topics.title, `%${escapeLike(search.trim())}%`));
    }

    let orderBy = desc(bookmarks.createdAt);
    if (sort === 'latest_topic') {
      orderBy = desc(topics.createdAt);
    } else if (sort === 'popular') {
      orderBy = desc(sql`(${topics.viewCount} * 0.3 + ${topics.postCount} * 5)`);
    }

    const bookmarkedTopics = await db
      .select({
        id: topics.id,
        title: topics.title,
        slug: topics.slug,
        categoryId: topics.categoryId,
        categoryName: categories.name,
        categorySlug: categories.slug,
        userId: topics.userId,
        username: users.username,
        userAvatar: users.avatar,
        userIsBanned: users.isBanned,
        viewCount: topics.viewCount,
        postCount: topics.postCount,
        isPinned: topics.isPinned,
        isClosed: topics.isClosed,
        lastPostAt: topics.lastPostAt,
        createdAt: topics.createdAt,
        bookmarkedAt: bookmarks.createdAt,
      })
      .from(bookmarks)
      .innerJoin(topics, eq(bookmarks.topicId, topics.id))
      .innerJoin(categories, eq(topics.categoryId, categories.id))
      .innerJoin(users, eq(topics.userId, users.id))
      .where(and(...conditions))
      .orderBy(orderBy)
      .limit(limit)
      .offset(offset);

    bookmarkedTopics.forEach((topic) => {
      if (topic.userIsBanned && !canManageUsers) {
        topic.userAvatar = null;
      }
      delete topic.userIsBanned;
    });

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(bookmarks)
      .innerJoin(topics, eq(bookmarks.topicId, topics.id))
      .where(and(...conditions));

    return {
      items: bookmarkedTopics,
      page,
      limit,
      total,
    };
  });
}
