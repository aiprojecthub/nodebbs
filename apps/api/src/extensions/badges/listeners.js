import { checkBadgeConditions, invalidateBadgeEffectsCache } from './services/badgeService.js';
import { EVENTS } from '../../constants/events.js';

/**
 * 触发指定用户的勋章解锁检查并在获得新勋章时发送通知。
 * 暴露给业务模块通过 fastify.badges.triggerCheck(userId, { metricTypes }) 调用。
 *
 * @param {import('fastify').FastifyInstance} fastify
 * @param {number} userId
 * @param {{ metricTypes?: string[] }} [options]
 */
export async function triggerBadgeCheck(fastify, userId, options = {}) {
  if (!userId) return [];
  try {
    fastify.log.debug(`[勋章] 正在检查用户 ${userId} 的解锁条件`);
    const newBadges = await checkBadgeConditions(userId, options);

    if (newBadges && newBadges.length > 0) {
      await invalidateBadgeEffectsCache(fastify.cache, userId);
      fastify.log.info(`[勋章] 用户 ${userId} 解锁了 ${newBadges.length} 枚新勋章`);

      for (const badge of newBadges) {
        await fastify.notification.send({
          userId,
          type: 'badge_earned',
          targetType: 'badge',
          targetId: badge.id,
          actionUrl: '/profile/badges',
          dedupeKey: `badge:${badge.id}`,
          dedupeMode: 'ignore',
          message: `恭喜！你获得了一枚新勋章：${badge.name}`,
          metadata: {
            badgeId: badge.id,
            badgeName: badge.name,
            iconUrl: badge.iconUrl,
            slug: badge.slug,
          },
        });
      }
    }

    return newBadges || [];
  } catch (error) {
    fastify.log.error(error, '[勋章] 检查勋章解锁条件时出错');
    return [];
  }
}

/**
 * 注册勋章扩展内置事件监听器（仅监听通用的签到事件；业务模块事件由各模块自行触发 triggerCheck）
 * @param {import('fastify').FastifyInstance} fastify
 */
export function registerBadgeListeners(fastify) {
  if (!fastify.eventBus) {
    fastify.log.warn('[勋章] EventBus 未找到，跳过监听器注册');
    return;
  }

  fastify.eventBus.on(
    EVENTS.USER_CHECKIN,
    (payload) => {
      const userId = payload?.userId || payload?.user?.id;
      if (userId) {
        triggerBadgeCheck(fastify, userId, { metricTypes: ['checkin_streak', 'registration_days'] });
      }
    },
    { source: 'badges' },
  );

  fastify.log.info('[勋章] 事件监听器已注册');
}
