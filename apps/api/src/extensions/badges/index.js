import fp from 'fastify-plugin';
import badgeRoutes from './routes/index.js';
import { registerBadgeListeners, triggerBadgeCheck } from './listeners.js';
import registerBadgeEnricher from './enricher.js';
import {
  registerBadgeMetric,
  listBadgeMetrics,
  checkBadgeConditions,
  getPassiveEffects,
  grantBadge,
  hasUserBadge,
  revokeUserBadge,
} from './services/badgeService.js';

/**
 * 勋章扩展
 * 处理成就勋章和用户荣誉系统（可独立运行，不强依赖 ledger/rewards/shop）。
 * 暴露 fastify.badges.registerMetric / triggerCheck 供其他扩展与业务模块注入指标与触发检查。
 */
async function badgesPlugin(fastify) {
  fastify.decorate('badges', {
    registerMetric: registerBadgeMetric,
    listMetrics: listBadgeMetrics,
    checkConditions: checkBadgeConditions,
    triggerCheck: (userId, options) => triggerBadgeCheck(fastify, userId, options),
    getPassiveEffects: (userId) => getPassiveEffects(userId, fastify.cache),
    grantBadge: (userId, badgeId, source, opts = {}) =>
      grantBadge(userId, badgeId, source, { cache: fastify.cache, ...opts }),
    hasUserBadge,
    revokeUserBadge: (userId, badgeId, opts = {}) =>
      revokeUserBadge(userId, badgeId, { cache: fastify.cache, ...opts }),
  });

  // 在所有扩展注册完毕后，若商城扩展已启用，反向注册 'badge' 商品履约处理器
  fastify.addHook('onReady', async () => {
    if (fastify.shop?.registerFulfillmentHandler) {
      fastify.shop.registerFulfillmentHandler('badge', {
        async validateBeforeOrder({ tx, recipientUserId, itemMeta, source }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) {
            throw Object.assign(new Error('该勋章商品未关联有效勋章'), {
              statusCode: 400,
              code: 'INVALID_BADGE_ITEM',
            });
          }
          const owned = await hasUserBadge(recipientUserId, badgeId, tx);
          if (owned) {
            throw Object.assign(
              new Error(source === 'shop_gift' ? '对方已经拥有该勋章' : '您已经拥有该勋章'),
              { statusCode: 400, code: 'BADGE_ALREADY_OWNED' }
            );
          }
        },
        async fulfill({ tx, recipientUserId, itemMeta, source }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) {
            throw Object.assign(new Error('该勋章商品未关联有效勋章'), {
              statusCode: 400,
              code: 'INVALID_BADGE_ITEM',
            });
          }
          await grantBadge(recipientUserId, badgeId, source || 'shop_buy', {
            tx,
            cache: fastify.cache,
          });
        },
        async revoke({ tx, recipientUserId, itemMeta }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) return;
          await revokeUserBadge(recipientUserId, badgeId, {
            tx,
            cache: fastify.cache,
          });
        },
      });
    }
  });

  // 注册勋章解锁站内通知类型
  if (fastify.notification) {
    fastify.notification.registerType('badge_earned', {
      category: 'reward',
      icon: 'medal',
      tone: 'warning',
      actorMode: 'system',
      format(item) {
        const meta = item.metadata || {};
        let actionUrl = '/profile/badges';
        if (meta.badgeId && !item.isRead) {
          const params = new URLSearchParams();
          params.set('unlockBadgeId', String(meta.badgeId));
          if (meta.badgeName) params.set('unlockBadgeName', String(meta.badgeName));
          if (meta.iconUrl) params.set('unlockBadgeIcon', String(meta.iconUrl));
          actionUrl = `/profile/badges?${params.toString()}`;
        }
        return {
          text: item.message || '恭喜！你获得了一枚新勋章',
          actionUrl,
          actionLabel: '查看勋章',
        };
      },
    });
  }

  // 注册路由
  fastify.register(badgeRoutes, { prefix: '/api/badges' });

  // 注册内置事件监听器
  registerBadgeListeners(fastify);

  // 注册用户数据增强器
  registerBadgeEnricher();

  fastify.log.info('[勋章] 扩展已注册');
}

export default fp(badgesPlugin, {
  name: 'badges',
  dependencies: ['event-bus', 'notification'],
});
