import db from '#core/db/index.js';
import { tags, topicTags, topics } from '#modules/forum/db/schema.js';
import { eq, desc, ilike, count, and, inArray } from 'drizzle-orm';
import { generateSlug } from '#core/utils/slug.js';
import { escapeLike, getReadableCategoryIds } from '../../services/visibilityService.js';

export default async function tagRoutes(fastify, options) {
  // 获取所有标签
  fastify.get('/', {
    schema: {
      tags: ['tags'],
      description: '列出所有标签',
      querystring: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          page: { type: 'number', minimum: 1, default: 1 },
          limit: { type: 'number', minimum: 1, default: 50, maximum: 500 }
        }
      }
    }
  }, async (request, reply) => {
    const { search, page = 1, limit = 50 } = request.query;
    const offset = (page - 1) * limit;

    let query = db.select().from(tags);
    let countQuery = db.select({ count: count() }).from(tags);

    if (search && search.trim()) {
      const searchCondition = ilike(tags.name, `%${escapeLike(search.trim())}%`);
      query = query.where(searchCondition);
      countQuery = countQuery.where(searchCondition);
    }

    const tagsList = await query
      .orderBy(desc(tags.topicCount), tags.name)
      .limit(limit)
      .offset(offset);

    const [{ count: total }] = await countQuery;

    return {
      items: tagsList,
      page,
      limit,
      total,
    };
  });

  // 根据标识获取标签
  fastify.get('/:slug', {
    schema: {
      tags: ['tags'],
      description: '根据标识获取标签',
      params: {
        type: 'object',
        required: ['slug'],
        properties: {
          slug: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { slug } = request.params;

    const [tag] = await db.select().from(tags).where(eq(tags.slug, slug)).limit(1);

    if (!tag) {
      return reply.code(404).send({ error: '标签不存在' });
    }

    return tag;
  });

  // 获取标签下的话题
  fastify.get('/:slug/topics', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['tags'],
      description: '获取标签下的话题',
      params: {
        type: 'object',
        required: ['slug'],
        properties: {
          slug: { type: 'string' }
        }
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', minimum: 1, default: 1 },
          limit: { type: 'number', minimum: 1, default: 20, maximum: 100 }
        }
      }
    }
  }, async (request, reply) => {
    const { slug } = request.params;
    const { page = 1, limit = 20 } = request.query;
    const offset = (page - 1) * limit;

    const [tag] = await db.select().from(tags).where(eq(tags.slug, slug)).limit(1);

    if (!tag) {
      return reply.code(404).send({ error: '标签不存在' });
    }

    const readableCategoryIds = await getReadableCategoryIds({
      request,
      permission: fastify.permission,
      includePrivateForManager: true,
    });
    if (readableCategoryIds.length === 0) {
      return { items: [], page, limit, total: 0 };
    }

    const whereCond = and(
      eq(topicTags.tagId, tag.id),
      eq(topics.isDeleted, false),
      eq(topics.approvalStatus, 'approved'),
      inArray(topics.categoryId, readableCategoryIds)
    );

    const topicsList = await db
      .select({
        id: topics.id,
        title: topics.title,
        slug: topics.slug,
        viewCount: topics.viewCount,
        postCount: topics.postCount,
        createdAt: topics.createdAt
      })
      .from(topicTags)
      .innerJoin(topics, eq(topicTags.topicId, topics.id))
      .where(whereCond)
      .orderBy(desc(topics.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(topicTags)
      .innerJoin(topics, eq(topicTags.topicId, topics.id))
      .where(whereCond);

    return {
      items: topicsList,
      page,
      limit,
      total,
    };
  });

  // 创建标签（已登录用户）
  fastify.post('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['tags'],
      description: '创建新标签',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 50 },
          slug: { type: 'string', maxLength: 50 },
          description: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    // 检查标签创建权限
    await fastify.permission.check(request, 'tag.create');

    const { name, description } = request.body;
    let { slug } = request.body;

    // 未提供标识时自动生成，并限制长度
    if (!slug) {
      slug = generateSlug(name, { maxLength: 50 });
    }

    // 检查标签是否已存在
    const [existing] = await db.select().from(tags).where(eq(tags.slug, slug)).limit(1);

    if (existing) {
      return reply.code(400).send({ error: '该名称的标签已存在' });
    }

    const [newTag] = await db.insert(tags).values({
      name,
      slug,
      description,
    }).returning();

    return newTag;
  });

  // 更新标签（仅管理员）
  fastify.patch('/:id', {
    preHandler: [fastify.requirePermission('dashboard.tags')],
    schema: {
      tags: ['tags', 'admin'],
      description: '更新标签（仅管理员）',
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
          name: { type: 'string', minLength: 2, maxLength: 50 },
          slug: { type: 'string', maxLength: 50 },
          description: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { id } = request.params;

    const [tag] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);

    if (!tag) {
      return reply.code(404).send({ error: '标签不存在' });
    }

    // 若标识变更则检查唯一性
    if (request.body.slug && request.body.slug !== tag.slug) {
      const [existing] = await db.select().from(tags).where(eq(tags.slug, request.body.slug)).limit(1);
      if (existing) {
        return reply.code(400).send({ error: '该标识的标签已存在' });
      }
    }

    const { name, slug, description } = request.body;
    const updates = {
      ...(name !== undefined && { name }),
      ...(slug !== undefined && { slug }),
      ...(description !== undefined && { description }),
    };

    const [updatedTag] = await db.update(tags).set(updates).where(eq(tags.id, id)).returning();

    return updatedTag;
  });

  // 删除标签（仅管理员）
  fastify.delete('/:id', {
    preHandler: [fastify.requirePermission('dashboard.tags')],
    schema: {
      tags: ['tags', 'admin'],
      description: '删除标签（仅管理员）',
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

    const [tag] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);

    if (!tag) {
      return reply.code(404).send({ error: '标签不存在' });
    }

    // 先删除所有 topic_tags 关联（级联可处理，这里显式执行）
    await db.delete(topicTags).where(eq(topicTags.tagId, id));

    // 删除标签
    await db.delete(tags).where(eq(tags.id, id));

    return { message: '标签删除成功' };
  });
}
