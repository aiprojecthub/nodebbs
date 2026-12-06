import db from '#core/db/index.js';
import { users } from '#core/db/schema.js';
import { EVENTS } from '#core/constants/events.js';
import { topics, posts } from '#modules/forum/db/schema.js';
import { eq, sql, desc, and, ne, like, or, inArray, count } from 'drizzle-orm';

/**
 * 论坛内容审核路由（挂载在 /api/moderation 下）
 * 从 core 的 routes/moderation 拆出，保持原有接口路径完全不变。
 */
export default async function forumModerationRoutes(fastify) {
  // 获取待审核统计数据（管理员/版主）
  fastify.get('/stat', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取待审核统计数据（管理员/版主）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    const [{ count: topicCount }] = await db
      .select({ count: count() })
      .from(topics)
      .where(eq(topics.approvalStatus, 'pending'));

    const [{ count: postCount }] = await db
      .select({ count: count() })
      .from(posts)
      .where(and(
        eq(posts.approvalStatus, 'pending'),
        ne(posts.postNumber, 1)
      ));

    return {
      totalTopics: topicCount,
      totalPosts: postCount,
      total: topicCount + postCount,
    };
  });

  // 获取待审核内容列表（管理员/版主）
  fastify.get('/pending', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取待审核内容列表（管理员/版主）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['topic', 'post', 'all'] },
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
          search: { type: 'string' },
        },
      },
    },
  }, async (request) => {
    const { type = 'all', page = 1, limit = 20, search } = request.query;
    const offset = (page - 1) * limit;

    const buildTopicConditions = () => {
      const conditions = [eq(topics.approvalStatus, 'pending')];
      if (search && search.trim()) {
        conditions.push(
          or(
            like(topics.title, `%${search.trim()}%`),
            like(posts.content, `%${search.trim()}%`)
          )
        );
      }
      return conditions;
    };

    const buildPostConditions = () => {
      const conditions = [
        eq(posts.approvalStatus, 'pending'),
        ne(posts.postNumber, 1),
      ];
      if (search && search.trim()) {
        conditions.push(like(posts.content, `%${search.trim()}%`));
      }
      return conditions;
    };

    if (type === 'topic') {
      const topicConditions = buildTopicConditions();

      const pendingTopics = await db
        .select({
          id: topics.id,
          type: sql`'topic'`,
          title: topics.title,
          content: sql`LEFT(${posts.content}, 200)`,
          username: users.username,
          userId: users.id,
          createdAt: topics.createdAt,
          categoryName: sql`NULL`,
        })
        .from(topics)
        .innerJoin(users, eq(topics.userId, users.id))
        .leftJoin(posts, and(eq(posts.topicId, topics.id), eq(posts.postNumber, 1)))
        .where(and(...topicConditions))
        .orderBy(desc(topics.createdAt))
        .limit(limit)
        .offset(offset);

      let topicCountQuery = db
        .select({ count: count() })
        .from(topics);

      if (search && search.trim()) {
        topicCountQuery = topicCountQuery
          .leftJoin(posts, and(eq(posts.topicId, topics.id), eq(posts.postNumber, 1)))
          .where(and(...topicConditions));
      } else {
        topicCountQuery = topicCountQuery.where(and(...topicConditions));
      }

      const [{ count: total }] = await topicCountQuery;

      return { items: pendingTopics, page, limit, total };
    }

    if (type === 'post') {
      const postConditions = buildPostConditions();

      const pendingPosts = await db
        .select({
          id: posts.id,
          type: sql`'post'`,
          title: sql`NULL`,
          content: sql`LEFT(${posts.content}, 200)`,
          username: users.username,
          userId: users.id,
          createdAt: posts.createdAt,
          topicId: posts.topicId,
          topicTitle: topics.title,
        })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .innerJoin(topics, eq(posts.topicId, topics.id))
        .where(and(...postConditions))
        .orderBy(desc(posts.createdAt))
        .limit(limit)
        .offset(offset);

      const [{ count: total }] = await db
        .select({ count: count() })
        .from(posts)
        .where(and(...postConditions));

      return { items: pendingPosts, page, limit, total };
    }

    // type === 'all'：合并查询策略
    const topicConditions = buildTopicConditions();
    const postConditions = buildPostConditions();

    const topicMeta = await db
      .select({ id: topics.id, createdAt: topics.createdAt })
      .from(topics)
      .leftJoin(posts, and(eq(posts.topicId, topics.id), eq(posts.postNumber, 1)))
      .where(and(...topicConditions));

    const postMeta = await db
      .select({ id: posts.id, createdAt: posts.createdAt })
      .from(posts)
      .where(and(...postConditions));

    const allMeta = [
      ...topicMeta.map((t) => ({ ...t, itemType: 'topic' })),
      ...postMeta.map((p) => ({ ...p, itemType: 'post' })),
    ];

    allMeta.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const total = allMeta.length;
    const pagedMeta = allMeta.slice(offset, offset + limit);

    const topicIds = pagedMeta.filter((m) => m.itemType === 'topic').map((m) => m.id);
    const postIds = pagedMeta.filter((m) => m.itemType === 'post').map((m) => m.id);

    const items = [];

    if (topicIds.length > 0) {
      const topicDetails = await db
        .select({
          id: topics.id,
          type: sql`'topic'`,
          title: topics.title,
          content: sql`LEFT(${posts.content}, 200)`,
          username: users.username,
          userId: users.id,
          createdAt: topics.createdAt,
          categoryName: sql`NULL`,
        })
        .from(topics)
        .innerJoin(users, eq(topics.userId, users.id))
        .leftJoin(posts, and(eq(posts.topicId, topics.id), eq(posts.postNumber, 1)))
        .where(inArray(topics.id, topicIds));

      items.push(...topicDetails);
    }

    if (postIds.length > 0) {
      const postDetails = await db
        .select({
          id: posts.id,
          type: sql`'post'`,
          title: sql`NULL`,
          content: sql`LEFT(${posts.content}, 200)`,
          username: users.username,
          userId: users.id,
          createdAt: posts.createdAt,
          topicId: posts.topicId,
          topicTitle: topics.title,
        })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .innerJoin(topics, eq(posts.topicId, topics.id))
        .where(inArray(posts.id, postIds));

      items.push(...postDetails);
    }

    const idOrderMap = new Map(pagedMeta.map((m, idx) => [`${m.itemType}-${m.id}`, idx]));
    items.sort((a, b) => idOrderMap.get(`${a.type}-${a.id}`) - idOrderMap.get(`${b.type}-${b.id}`));

    return { items, page, limit, total };
  });

  // 批准内容（管理员/版主）
  fastify.post('/approve/:type/:id', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '批准内容（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['type', 'id'],
        properties: {
          type: { type: 'string', enum: ['topic', 'post'] },
          id: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    const { type, id } = request.params;

    if (type === 'topic') {
      const [topic] = await db.select().from(topics).where(eq(topics.id, id)).limit(1);
      if (!topic) return reply.code(404).send({ error: '话题不存在' });
      if (topic.approvalStatus !== 'pending') {
        return reply.code(400).send({ error: '该话题不是待审核状态' });
      }

      const [updated] = await db
        .update(topics)
        .set({ approvalStatus: 'approved' })
        .where(eq(topics.id, id))
        .returning();

      await db
        .update(posts)
        .set({ approvalStatus: 'approved' })
        .where(and(eq(posts.topicId, id), eq(posts.postNumber, 1)));

      await fastify.oplog.add({
        action: 'approve',
        targetType: 'topic',
        targetId: id,
        moderatorId: request.user.id,
        previousStatus: 'pending',
        newStatus: 'approved',
        ip: request.ip,
        targetLabel: topic.title,
      });

      if (fastify.eventBus) {
        fastify.eventBus.emit(EVENTS.TOPIC_CREATED, {
          id: updated.id,
          userId: updated.userId,
          title: updated.title,
          slug: updated.slug,
          categoryId: updated.categoryId,
          createdAt: updated.createdAt,
        });
      }

      return { message: '话题已批准（包含话题内容）', topic: updated };
    }

    if (type === 'post') {
      const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
      if (!post) return reply.code(404).send({ error: '回复不存在' });
      if (post.approvalStatus !== 'pending') {
        return reply.code(400).send({ error: '该回复不是待审核状态' });
      }

      const [updated] = await db
        .update(posts)
        .set({ approvalStatus: 'approved' })
        .where(eq(posts.id, id))
        .returning();

      await fastify.oplog.add({
        action: 'approve',
        targetType: 'post',
        targetId: id,
        moderatorId: request.user.id,
        previousStatus: 'pending',
        newStatus: 'approved',
        ip: request.ip,
        targetLabel: post.rawContent?.substring(0, 100),
      });

      if (fastify.eventBus) {
        fastify.eventBus.emit(EVENTS.POST_CREATED, {
          id: updated.id,
          userId: updated.userId,
          topicId: updated.topicId,
          postNumber: updated.postNumber,
          replyToPostId: updated.replyToPostId || null,
          createdAt: updated.createdAt,
        });
      }

      return { message: '回复已批准', post: updated };
    }
  });

  // 拒绝内容（管理员/版主）
  fastify.post('/reject/:type/:id', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '拒绝内容（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['type', 'id'],
        properties: {
          type: { type: 'string', enum: ['topic', 'post'] },
          id: { type: 'number' },
        },
      },
    },
  }, async (request, reply) => {
    const { type, id } = request.params;

    if (type === 'topic') {
      const [topic] = await db.select().from(topics).where(eq(topics.id, id)).limit(1);
      if (!topic) return reply.code(404).send({ error: '话题不存在' });
      if (topic.approvalStatus !== 'pending') {
        return reply.code(400).send({ error: '该话题不是待审核状态' });
      }

      const [updated] = await db
        .update(topics)
        .set({ approvalStatus: 'rejected' })
        .where(eq(topics.id, id))
        .returning();

      await db
        .update(posts)
        .set({ approvalStatus: 'rejected' })
        .where(and(eq(posts.topicId, id), eq(posts.postNumber, 1)));

      await fastify.oplog.add({
        action: 'reject',
        targetType: 'topic',
        targetId: id,
        moderatorId: request.user.id,
        previousStatus: 'pending',
        newStatus: 'rejected',
        ip: request.ip,
        targetLabel: topic.title,
      });

      return { message: '话题已拒绝（包含话题内容）', topic: updated };
    }

    if (type === 'post') {
      const [post] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
      if (!post) return reply.code(404).send({ error: '回复不存在' });
      if (post.approvalStatus !== 'pending') {
        return reply.code(400).send({ error: '该回复不是待审核状态' });
      }

      const [updated] = await db
        .update(posts)
        .set({ approvalStatus: 'rejected' })
        .where(eq(posts.id, id))
        .returning();

      await fastify.oplog.add({
        action: 'reject',
        targetType: 'post',
        targetId: id,
        moderatorId: request.user.id,
        previousStatus: 'pending',
        newStatus: 'rejected',
        ip: request.ip,
        targetLabel: post.rawContent?.substring(0, 100),
      });

      return { message: '回复已拒绝', post: updated };
    }
  });
}
