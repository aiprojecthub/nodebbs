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
  getBadgeById,
  getUserBadgeOwnership,
  getUserOwnedBadgesMap,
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
        async validateItemConfig({ tx, itemMeta }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) {
            throw Object.assign(new Error('请选择要关联的勋章'), {
              statusCode: 400,
              code: 'INVALID_BADGE_ITEM',
            });
          }
          const badge = await getBadgeById(badgeId, tx);
          if (!badge) {
            throw Object.assign(new Error('所选勋章不存在'), {
              statusCode: 404,
              code: 'BADGE_NOT_FOUND',
            });
          }
          let condType = 'manual';
          try {
            const cond = badge.unlockCondition ? JSON.parse(badge.unlockCondition) : {};
            condType = cond?.type || 'manual';
          } catch {
            condType = 'manual';
          }
          if (condType !== 'manual') {
            throw Object.assign(
              new Error('自动成就类勋章不可上架商城售卖，仅支持人工/商城专属（manual）勋章'),
              { statusCode: 400, code: 'NON_MANUAL_BADGE_FORBIDDEN' }
            );
          }
        },
        async validateBeforeOrder({ tx, recipientUserId, itemMeta, source }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) {
            throw Object.assign(new Error('该勋章商品未关联有效勋章'), {
              statusCode: 400,
              code: 'INVALID_BADGE_ITEM',
            });
          }
          const ownership = await getUserBadgeOwnership(recipientUserId, badgeId, tx);
          if (ownership.owned && ownership.isPermanent) {
            throw Object.assign(
              new Error(source === 'shop_gift' ? '对方已经永久拥有该勋章' : '您已经永久拥有该勋章'),
              { statusCode: 400, code: 'BADGE_ALREADY_OWNED' }
            );
          }
        },
        async fulfill({
          tx,
          recipientUserId,
          item,
          itemMeta,
          quantity = 1,
          durationDaysOverride = undefined,
          reason = null,
          source,
        }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) {
            throw Object.assign(new Error('该勋章商品未关联有效勋章'), {
              statusCode: 400,
              code: 'INVALID_BADGE_ITEM',
            });
          }
          const effectiveDurationDays =
            durationDaysOverride !== undefined
              ? durationDaysOverride
              : item?.durationDays
                ? Number(item.durationDays) * Math.max(1, Number(quantity) || 1)
                : null;
          const granted = await grantBadge(recipientUserId, badgeId, source || 'shop_buy', {
            tx,
            durationDays: effectiveDurationDays,
            reason,
            cache: fastify.cache,
          });
          return {
            badgeId,
            durationDays: effectiveDurationDays,
            expiresAt: granted?.expiresAt ? new Date(granted.expiresAt).toISOString() : null,
            previousExpiresAt: granted?.previousExpiresAt || null,
          };
        },
        async revoke({ tx, recipientUserId, itemMeta, order }) {
          const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
          if (!badgeId) return;
          const deductDays = order?.fulfillmentReceipt?.durationDays ?? null;
          const restoreExpiresAt = order?.fulfillmentReceipt?.previousExpiresAt || null;
          await revokeUserBadge(recipientUserId, badgeId, {
            tx,
            cache: fastify.cache,
            deductDays,
            restoreExpiresAt,
          });
        },
        async getOwnershipMap({ userId, items }) {
          const ownershipByItemId = new Map();
          if (!userId || !Array.isArray(items) || items.length === 0) {
            return ownershipByItemId;
          }
          const badgeIdByItemId = new Map();
          const badgeIds = [];
          for (const item of items) {
            let meta = {};
            try {
              meta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : (item.metadata || {});
            } catch {
              meta = {};
            }
            const bid = meta?.badgeId ? Number(meta.badgeId) : null;
            if (bid) {
              badgeIdByItemId.set(item.id, bid);
              badgeIds.push(bid);
            }
          }
          const badgeMap = await getUserOwnedBadgesMap(userId, [...new Set(badgeIds)]);
          for (const [itemId, bid] of badgeIdByItemId.entries()) {
            const info = badgeMap.get(bid);
            if (info?.owned) {
              ownershipByItemId.set(itemId, info);
            }
          }
          return ownershipByItemId;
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
