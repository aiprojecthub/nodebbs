import db from '#core/db/index.js';
import { topics, categories, tags } from '#modules/forum/db/schema.js';
import { and, eq, gt, gte, lt, inArray, max, count } from 'drizzle-orm';
import { getReadableCategoryIds } from '../../services/visibilityService.js';

/**
 * 计算「匿名访客（guest）可见」的分类 ID 集合：
 * 排除所有自身私有或祖先私有的分类，并与 guest 的 topic.read 取交集。
 */
export async function getPublicCategoryIds(fastify, request) {
  return getReadableCategoryIds({
    request: { ...request, user: null },
    permission: fastify.permission,
    includePrivateForManager: false,
  });
}

function topicLastmod(t) {
  return t.lastPostAt || t.updatedAt || t.createdAt || null;
}

/**
 * 向 core 的 fastify.sitemap 注册论坛统计与分类/标签目录
 */
export function registerForumSitemapProviders(fastify) {
  if (!fastify.sitemap) return;

  fastify.sitemap.registerStats('forum', async (request) => {
    const categoryIds = await getPublicCategoryIds(fastify, request);
    if (categoryIds.length === 0) {
      return { topicCount: 0, maxTopicId: null };
    }
    const [row] = await db
      .select({ maxId: max(topics.id), total: count() })
      .from(topics)
      .where(
        and(
          eq(topics.isDeleted, false),
          eq(topics.approvalStatus, 'approved'),
          inArray(topics.categoryId, categoryIds)
        )
      );
    return {
      topicCount: Number(row?.total || 0),
      maxTopicId: row?.maxId != null ? Number(row.maxId) : null,
    };
  });

  fastify.sitemap.registerTaxonomy('forum', async (request) => {
    const categoryIds = await getPublicCategoryIds(fastify, request);

    let categoryRows = [];
    if (categoryIds.length > 0) {
      categoryRows = await db
        .select({ slug: categories.slug, updatedAt: categories.updatedAt })
        .from(categories)
        .where(inArray(categories.id, categoryIds))
        .orderBy(categories.slug);
    }

    const tagRows = await db
      .select({ slug: tags.slug, updatedAt: tags.updatedAt })
      .from(tags)
      .where(gt(tags.topicCount, 0))
      .orderBy(tags.slug);

    return {
      categories: categoryRows.map((c) => ({ slug: c.slug, lastmod: c.updatedAt || null })),
      tags: tagRows.map((t) => ({ slug: t.slug, lastmod: t.updatedAt || null })),
    };
  });
}

/**
 * 论坛 Sitemap 分片路由（挂载在 /api/sitemap 下）
 */
export default async function forumSitemapRoutes(fastify) {
  fastify.get(
    '/topics',
    {
      config: { skipOnlineTracking: true },
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['sitemap'],
        description: 'sitemap 话题分片',
        querystring: {
          type: 'object',
          properties: {
            minId: { type: 'number', minimum: 0, default: 0 },
            maxId: { type: 'number', minimum: 0, default: 10000 },
          },
        },
      },
    },
    async (request, reply) => {
      const { minId = 0, maxId = 10000 } = request.query;
      if (maxId <= minId || maxId - minId > 10000) {
        return reply.code(400).send({ error: '分片跨度必须在 1 到 10000 之间' });
      }
      const categoryIds = await getPublicCategoryIds(fastify, request);
      if (categoryIds.length === 0) return { items: [] };
      const rows = await db
        .select({
          id: topics.id,
          lastPostAt: topics.lastPostAt,
          updatedAt: topics.updatedAt,
          createdAt: topics.createdAt,
        })
        .from(topics)
        .where(
          and(
            eq(topics.isDeleted, false),
            eq(topics.approvalStatus, 'approved'),
            inArray(topics.categoryId, categoryIds),
            gte(topics.id, minId),
            lt(topics.id, maxId)
          )
        )
        .orderBy(topics.id);
      return { items: rows.map((t) => ({ id: t.id, lastmod: topicLastmod(t) })) };
    }
  );
}
