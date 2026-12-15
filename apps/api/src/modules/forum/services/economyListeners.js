import { EVENTS } from '#core/constants/events.js';
import { getPostHref } from '../utils/postHelpers.js';

const DEFAULT_CURRENCY_CODE = 'credits';

/**
 * 论坛业务事件激励与勋章联动监听器
 *
 * 从 extensions/rewards 与 extensions/badges 中拆出，归属 forum 模块自身：
 * - 当 ledger 扩展启用时，监听 TOPIC_CREATED / POST_CREATED / POST_LIKED 按配置发放积分；
 * - 当 badges 扩展启用时，触发对应用户的勋章解锁条件检查。
 * 这样 rewards 与 badges 扩展本身零感知任何论坛事件。
 */
export function registerForumEconomyListeners(fastify) {
  const { eventBus } = fastify;
  if (!eventBus) return;

  // ============ 1. 论坛行为积分激励（依赖 ledger 扩展） ============
  if (fastify.ledger) {
    // 1.1 发布话题奖励
    eventBus.on(
      EVENTS.TOPIC_CREATED,
      async (topic) => {
        try {
          const amount = await fastify.ledger.getCurrencyConfig(
            DEFAULT_CURRENCY_CODE,
            'post_topic_amount',
            5,
          );
          const amountNum = Number(amount);
          if (amountNum <= 0) return;

          const isCurrencyActive = await fastify.ledger.isCurrencyActive(DEFAULT_CURRENCY_CODE);
          if (!isCurrencyActive) return;

          const refId = `post_topic_${topic.id}`;
          if (await fastify.ledger.hasTransaction({ type: 'post_topic', referenceId: refId })) return;

          await fastify.ledger.grant({
            userId: topic.userId,
            amount: amountNum,
            currencyCode: DEFAULT_CURRENCY_CODE,
            type: 'post_topic',
            referenceType: 'reward_event',
            referenceId: refId,
            description: `发布话题：${topic.title}`,
            metadata: {
              source: 'forum-module',
              relatedTopicId: topic.id,
              href: `/topic/${topic.id}`,
            },
          });
        } catch (error) {
          fastify.log.error(error, `[论坛激励] 处理话题创建奖励失败: TopicID=${topic.id}`);
        }
      },
      { source: 'forum:ledger' },
    );

    // 1.2 发布回复奖励
    eventBus.on(
      EVENTS.POST_CREATED,
      async (post) => {
        try {
          if (post.postNumber === 1) return;

          const replyAmount = await fastify.ledger.getCurrencyConfig(
            DEFAULT_CURRENCY_CODE,
            'post_reply_amount',
            2,
          );
          const amountNum = Number(replyAmount);
          if (amountNum <= 0) return;

          const isCurrencyActive = await fastify.ledger.isCurrencyActive(DEFAULT_CURRENCY_CODE);
          if (!isCurrencyActive) return;

          const refId = `post_reply_${post.id}`;
          if (await fastify.ledger.hasTransaction({ type: 'post_reply', referenceId: refId })) return;

          await fastify.ledger.grant({
            userId: post.userId,
            amount: amountNum,
            currencyCode: DEFAULT_CURRENCY_CODE,
            type: 'post_reply',
            referenceType: 'reward_event',
            referenceId: refId,
            description: '发布回复',
            metadata: {
              source: 'forum-module',
              relatedPostId: post.id,
              relatedTopicId: post.topicId,
              postNumber: post.postNumber,
              href: getPostHref(post.topicId, post.postNumber),
            },
          });
        } catch (error) {
          fastify.log.error(error, `[论坛激励] 处理回复奖励失败: PostID=${post.id}`);
        }
      },
      { source: 'forum:ledger' },
    );

    // 1.3 获赞奖励
    eventBus.on(
      EVENTS.POST_LIKED,
      async ({ postId, postAuthorId, userId }) => {
        try {
          if (postAuthorId === userId) return;

          const amount = await fastify.ledger.getCurrencyConfig(
            DEFAULT_CURRENCY_CODE,
            'receive_like_amount',
            1,
          );
          const amountNum = Number(amount);
          if (amountNum <= 0) return;

          const isCurrencyActive = await fastify.ledger.isCurrencyActive(DEFAULT_CURRENCY_CODE);
          if (!isCurrencyActive) return;

          const refId = `receive_like_${postId}_${userId}`;
          if (await fastify.ledger.hasTransaction({ type: 'receive_like', referenceId: refId })) return;

          await fastify.ledger.grant({
            userId: postAuthorId,
            amount: amountNum,
            currencyCode: DEFAULT_CURRENCY_CODE,
            type: 'receive_like',
            referenceType: 'reward_event',
            referenceId: refId,
            description: '收到点赞',
            metadata: {
              source: 'forum-module',
              relatedPostId: postId,
              likerId: userId,
            },
          });
        } catch (error) {
          fastify.log.error(error, `[论坛激励] 发放点赞奖励失败: PostID=${postId}`);
        }
      },
      { source: 'forum:ledger' },
    );
  }

  // ============ 2. 论坛行为触发勋章检查（依赖 badges 扩展，按事件精准过滤指标） ============
  if (fastify.badges?.triggerCheck) {
    eventBus.on(
      EVENTS.TOPIC_CREATED,
      (payload) => {
        const userId = payload?.userId || payload?.user?.id;
        if (userId) fastify.badges.triggerCheck(userId, { metricTypes: ['topic_count', 'registration_days'] });
      },
      { source: 'forum:badges' },
    );

    eventBus.on(
      EVENTS.POST_CREATED,
      (payload) => {
        const userId = payload?.userId || payload?.user?.id;
        if (userId) fastify.badges.triggerCheck(userId, { metricTypes: ['post_count'] });
      },
      { source: 'forum:badges' },
    );

    eventBus.on(
      EVENTS.POST_LIKED,
      (payload) => {
        if (payload?.postAuthorId) {
          fastify.badges.triggerCheck(payload.postAuthorId, { metricTypes: ['like_received_count'] });
        }
      },
      { source: 'forum:badges' },
    );
  }
}
