import { inArray } from 'drizzle-orm';
import db from '#core/db/index.js';
import { topics, posts } from '#modules/forum/db/schema.js';
import { getPostHref } from '../utils/postHelpers.js';

/**
 * 向底座通知系统注册论坛模块的批量上下文增强器与全部论坛通知类型
 * @param {import('fastify').FastifyInstance} fastify
 */
export function registerForumNotifications(fastify) {
  if (fastify.notificationEnricher) {
    fastify.notificationEnricher.register('forum-topic-title', async (items) => {
      const resolveTopicId = (item) =>
        item.metadata?.topicId ??
        item.topicId ??
        (item.targetType === 'topic' ? item.targetId : null);
      const resolvePostId = (item) =>
        item.metadata?.postId ??
        item.postId ??
        (item.targetType === 'post' ? item.targetId : null);

      const postIds = [...new Set(items.map(resolvePostId).filter(Boolean))];
      const postRows =
        postIds.length > 0
          ? await db
              .select({
                id: posts.id,
                topicId: posts.topicId,
                postNumber: posts.postNumber,
              })
              .from(posts)
              .where(inArray(posts.id, postIds))
          : [];

      const postMap = new Map(postRows.map((r) => [r.id, r]));

      const topicIdSet = new Set();
      for (const item of items) {
        const tid =
          resolveTopicId(item) ?? postMap.get(resolvePostId(item))?.topicId;
        if (tid) topicIdSet.add(tid);
      }

      const topicIds = [...topicIdSet];
      const topicRows =
        topicIds.length > 0
          ? await db
              .select({ id: topics.id, title: topics.title })
              .from(topics)
              .where(inArray(topics.id, topicIds))
          : [];

      const titleMap = new Map(topicRows.map((r) => [r.id, r.title]));

      for (const item of items) {
        const pid = resolvePostId(item);
        const postRow = pid ? postMap.get(pid) : null;
        const tid = resolveTopicId(item) ?? postRow?.topicId ?? null;
        if (!tid && !pid) continue;

        const topicTitle = tid ? (titleMap.get(tid) ?? null) : null;
        const postNumber = postRow?.postNumber ?? null;
        const postHref = tid ? getPostHref(tid, postNumber) : null;

        item.enriched = {
          ...(item.enriched || {}),
          topicId: tid,
          postId: pid,
          topicTitle,
          postNumber,
          postHref,
        };
        // 兼容历史消费者字段
        if (tid) item.topicTitle = topicTitle;
        if (pid) item.postNumber = postNumber;
      }
    });
  }

  if (!fastify.notification) return;

  const getForumAction = (item, fallbackLabel = '查看话题') => {
    const actionUrl =
      item.enriched?.postHref ||
      item.actionUrl ||
      item.metadata?.href ||
      (item.topicId ? getPostHref(item.topicId, item.postNumber) : null);
    return {
      targetTitle: item.enriched?.topicTitle || null,
      actionUrl,
      actionLabel: actionUrl ? fallbackLabel : null,
    };
  };

  fastify.notification.registerType('reply', {
    category: 'interaction',
    icon: 'message-circle',
    tone: 'info',
    actorMode: 'user',
    format(item) {
      const isPostReply =
        item.metadata?.replyTarget === 'post' ||
        (!item.metadata?.replyTarget &&
          typeof item.message === 'string' &&
          !item.message.includes('回复了你的话题') &&
          (item.message.includes('帖子') || item.message.includes('回复了你')));
      const { targetTitle, actionUrl, actionLabel } = getForumAction(
        item,
        isPostReply ? '查看回复' : '查看话题'
      );
      return {
        text: isPostReply ? '回复了你' : '回复了你的话题',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('topic_reply', {
    category: 'interaction',
    icon: 'message-circle',
    tone: 'info',
    actorMode: 'user',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看回复');
      return {
        text: '在你关注的话题中发表了新回复',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('like', {
    category: 'interaction',
    icon: 'thumbs-up',
    tone: 'danger',
    actorMode: 'user',
    format(item) {
      const isTopicContent = Boolean(item.metadata?.isTopicContent);
      const { targetTitle, actionUrl, actionLabel } = getForumAction(
        item,
        isTopicContent ? '查看话题' : '查看回复'
      );
      return {
        text: isTopicContent ? '赞了你的话题' : '赞了你的回复',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('mention', {
    category: 'interaction',
    icon: 'at-sign',
    tone: 'purple',
    actorMode: 'user',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看提及');
      return {
        text: '在话题中提到了你',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('reward_topic', {
    category: 'reward',
    icon: 'coins',
    tone: 'warning',
    actorMode: 'user',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看话题');
      return {
        text: '打赏了你的话题',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('reward_reply', {
    category: 'reward',
    icon: 'coins',
    tone: 'warning',
    actorMode: 'user',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看回复');
      return {
        text: '打赏了你的回复',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('lottery_won', {
    category: 'reward',
    icon: 'trophy',
    tone: 'warning',
    actorMode: 'system',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看抽奖');
      return {
        text: item.message || '恭喜你在抽奖中中奖了',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('lottery_lost', {
    category: 'reward',
    icon: 'gift',
    tone: 'muted',
    actorMode: 'system',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看开奖');
      return {
        text: item.message || '抽奖已开奖',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });

  fastify.notification.registerType('lottery_drawn', {
    category: 'reward',
    icon: 'trophy',
    tone: 'warning',
    actorMode: 'system',
    format(item) {
      const { targetTitle, actionUrl, actionLabel } = getForumAction(item, '查看抽奖');
      return {
        text: item.message || '你发起的抽奖已开奖',
        targetTitle,
        actionUrl,
        actionLabel,
      };
    },
  });
}
