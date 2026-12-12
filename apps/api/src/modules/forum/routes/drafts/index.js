import db from '#core/db/index.js';
import { topicDrafts } from '#modules/forum/db/schema.js';
import { and, desc, eq } from 'drizzle-orm';

/**
 * 服务端草稿自动保存路由（挂载于 /api/drafts）
 * 支持跨设备续写主题草稿（draftKey='new_topic'）与回复草稿（draftKey='reply:<topicId>'）
 */
export default async function draftRoutes(fastify) {
  // GET /api/drafts?key=new_topic
  fastify.get('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['drafts'],
      description: '获取当前用户的草稿（指定 key 返回单条，不传返回最近 20 条）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          key: { type: 'string', maxLength: 100 },
        },
      },
    },
  }, async (request) => {
    const { key } = request.query;

    if (key) {
      const [draft] = await db
        .select()
        .from(topicDrafts)
        .where(and(eq(topicDrafts.userId, request.user.id), eq(topicDrafts.draftKey, key)))
        .limit(1);
      return { draft: draft || null };
    }

    const items = await db
      .select()
      .from(topicDrafts)
      .where(eq(topicDrafts.userId, request.user.id))
      .orderBy(desc(topicDrafts.updatedAt))
      .limit(20);

    return { items };
  });

  // PUT /api/drafts
  fastify.put('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['drafts'],
      description: '自动保存或更新草稿（Upsert）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['draftKey'],
        properties: {
          draftKey: { type: 'string', minLength: 1, maxLength: 100 },
          draftType: { type: 'string', enum: ['topic', 'reply'], default: 'topic' },
          topicId: { type: ['number', 'null'] },
          title: { type: ['string', 'null'], maxLength: 255 },
          content: { type: 'string', maxLength: 50000, default: '' },
          categoryId: { type: ['number', 'null'] },
          tags: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 5 },
        },
      },
    },
  }, async (request) => {
    const {
      draftKey,
      draftType = 'topic',
      topicId = null,
      title = null,
      content = '',
      categoryId = null,
      tags = null,
    } = request.body;

    const now = new Date();
    const [saved] = await db
      .insert(topicDrafts)
      .values({
        userId: request.user.id,
        draftKey,
        draftType,
        topicId,
        title,
        content,
        categoryId,
        tags,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [topicDrafts.userId, topicDrafts.draftKey],
        set: {
          draftType,
          topicId,
          title,
          content,
          categoryId,
          tags,
          updatedAt: now,
        },
      })
      .returning();

    return { draft: saved };
  });

  // DELETE /api/drafts?key=new_topic
  fastify.delete('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['drafts'],
      description: '删除指定草稿',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        required: ['key'],
        properties: {
          key: { type: 'string', minLength: 1, maxLength: 100 },
        },
      },
    },
  }, async (request) => {
    const { key } = request.query;
    await db
      .delete(topicDrafts)
      .where(and(eq(topicDrafts.userId, request.user.id), eq(topicDrafts.draftKey, key)));

    return { success: true };
  });
}
