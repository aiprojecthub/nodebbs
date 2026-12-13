import { and, eq } from 'drizzle-orm';
import db from '#core/db/index.js';
import { EVENTS } from '#core/constants/events.js';
import { getPostHref } from '../utils/postHelpers.js';
import { topics, posts } from '#modules/forum/db/schema.js';

/**
 * 论坛内容审核适配器（话题 / 回复）
 * 由 modules/forum/index.js 注册到 core 的 fastify.moderation 服务，
 * 让 core 审核框架无需直接依赖论坛表。
 */

/**
 * 话题适配器。
 * 话题的审核状态与其首帖（postNumber=1，即话题正文）保持一致。
 */
export function createTopicAdapter(fastify) {
  const setStatus = async (dbx, targetId, status) => {
    await dbx.update(topics).set({ approvalStatus: status }).where(eq(topics.id, targetId));
    await dbx
      .update(posts)
      .set({ approvalStatus: status })
      .where(and(eq(posts.topicId, targetId), eq(posts.postNumber, 1)));
  };

  return {
    type: 'topic',
    label: '话题',
    kind: 'gate',

    defaultEnabled: true,

    setStatus,

    async settle(dbx, item, action) {
      await setStatus(dbx, item.targetId, action === 'approve' ? 'approved' : 'rejected');
    },

    async onApproved(item) {
      if (!fastify.eventBus) return;
      const [t] = await db.select().from(topics).where(eq(topics.id, item.targetId)).limit(1);
      if (!t) return;
      fastify.eventBus.emit(EVENTS.TOPIC_CREATED, {
        id: t.id,
        userId: t.userId,
        title: t.title,
        slug: t.slug,
        categoryId: t.categoryId,
        createdAt: t.createdAt,
      });
    },

    describe(item) {
      const s = item.snapshot || {};
      return {
        layout: 'topic',
        title: s.title || null,
        preview: s.preview || null,
        topicId: item.targetId,
        href: `/topic/${item.targetId}`,
      };
    },
  };
}

/**
 * 回复适配器。
 * 仅 postNumber>1 的回复在通过时触发 POST_CREATED（话题正文由话题适配器负责）。
 */
export function createPostAdapter(fastify) {
  const setStatus = async (dbx, targetId, status) => {
    await dbx.update(posts).set({ approvalStatus: status }).where(eq(posts.id, targetId));
  };

  return {
    type: 'post',
    label: '回复',
    kind: 'gate',

    defaultEnabled: true,

    setStatus,

    async settle(dbx, item, action) {
      await setStatus(dbx, item.targetId, action === 'approve' ? 'approved' : 'rejected');
    },

    async onApproved(item) {
      if (!fastify.eventBus) return;
      const [p] = await db.select().from(posts).where(eq(posts.id, item.targetId)).limit(1);
      if (!p || p.postNumber <= 1) return;
      fastify.eventBus.emit(EVENTS.POST_CREATED, {
        id: p.id,
        userId: p.userId,
        topicId: p.topicId,
        postNumber: p.postNumber,
        replyToPostId: p.replyToPostId || null,
        createdAt: p.createdAt,
      });
    },

    describe(item) {
      const s = item.snapshot || {};
      return {
        layout: 'post',
        title: null,
        preview: s.preview || null,
        topicId: s.topicId || null,
        topicTitle: s.topicTitle || null,
        postNumber: s.postNumber || null,
        href: getPostHref(s.topicId, s.postNumber),
      };
    },
  };
}
