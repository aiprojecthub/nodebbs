import fp from 'fastify-plugin';
import { sql } from 'drizzle-orm';
import badgeRoutes from './routes/index.js';
import { registerBadgeListeners, triggerBadgeCheck } from './listeners.js';
import registerBadgeEnricher from './enricher.js';
import { EVENTS } from '../../constants/events.js';
import { safeParseJson } from '../../utils/json.js';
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
  getBadgeHolderCountsMap,
  revokeUserBadge,
} from './services/badgeService.js';

/**
 * 勋章扩展
 * 处理成就勋章和用户荣誉系统（可独立运行，不强依赖 ledger/rewards/shop）。
 * 若商城扩展已启用，自动向 fastify.shop 反向注册 'badge' 履约处理器及勋章删除下架联动，
 * 实现 shop 对 badges 的零硬编码依赖。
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

  // 在所有扩展注册完毕后，若商城扩展已启用，反向注册完整 'badge' 商品履约处理器
  fastify.addHook('onReady', async () => {
    if (!fastify.shop?.registerFulfillmentHandler) return;

    fastify.shop.registerFulfillmentHandler('badge', {
      actionUrl: '/profile/badges',
      actionLabel: '查看勋章',
      excludeFromInventory: true,

      async validateItemConfig({ tx, itemMeta, itemId, isActive, findActiveItemsByType }) {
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
        if (isActive !== false && !badge.isActive) {
          throw Object.assign(new Error('所选勋章已禁用，请先启用该勋章后再上架商品'), {
            statusCode: 400,
            code: 'BADGE_INACTIVE',
          });
        }
        const cond = safeParseJson(badge.unlockCondition, {});
        const condType = cond?.type || 'manual';
        if (condType !== 'manual') {
          throw Object.assign(
            new Error('自动成就类勋章不可上架商城售卖，仅支持人工/商城专属（manual）勋章'),
            { statusCode: 400, code: 'NON_MANUAL_BADGE_FORBIDDEN' }
          );
        }

        // 每枚勋章最多关联 1 个在售商城商品（锁粒度收归 badges 自身，shop 零硬编码）
        if (isActive !== false && typeof findActiveItemsByType === 'function') {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_badge:${badgeId}`}))`);
          const activeBadgeItems = await findActiveItemsByType('badge');
          const duplicate = activeBadgeItems.find((row) => {
            if (itemId && row.id === itemId) return false;
            const rowMeta = safeParseJson(row.metadata, {});
            return Number(rowMeta?.badgeId) === badgeId;
          });
          if (duplicate) {
            throw Object.assign(
              new Error('该勋章已关联其他在售商品，每枚勋章最多上架 1 个在售商品'),
              { statusCode: 409, code: 'DUPLICATE_BADGE_ITEM' }
            );
          }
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
          const subject =
            source === 'shop_gift'
              ? '对方'
              : source === 'admin_grant'
                ? '目标用户'
                : '您';
          throw Object.assign(
            new Error(`${subject}已经永久拥有该勋章`),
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
        onAfterCommit = null,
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
          onAfterCommit,
        });
        return {
          badgeId,
          durationDays: effectiveDurationDays,
          expiresAt: granted?.expiresAt ? new Date(granted.expiresAt).toISOString() : null,
          previousExpiresAt: granted?.previousExpiresAt || null,
        };
      },

      async revoke({ tx, recipientUserId, itemMeta, order, remainingGrants = null, onAfterCommit = null }) {
        const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
        if (!badgeId) return;
        const deductDays = order?.fulfillmentReceipt?.durationDays ?? null;
        const restoreExpiresAt = order?.fulfillmentReceipt?.previousExpiresAt || null;
        await revokeUserBadge(recipientUserId, badgeId, {
          tx,
          cache: fastify.cache,
          onAfterCommit,
          remainingGrants,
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
          const meta = safeParseJson(item.metadata, {});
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

      async getHolderCountMap({ items }) {
        const countByItemId = new Map();
        if (!Array.isArray(items) || items.length === 0) return countByItemId;
        const badgeIdByItemId = new Map();
        const badgeIds = [];
        for (const item of items) {
          const meta = safeParseJson(item.metadata, {});
          const bid = meta?.badgeId ? Number(meta.badgeId) : null;
          if (bid) {
            badgeIdByItemId.set(item.id, bid);
            badgeIds.push(bid);
          }
        }
        const countsMap = await getBadgeHolderCountsMap([...new Set(badgeIds)]);
        for (const [itemId, bid] of badgeIdByItemId.entries()) {
          countByItemId.set(itemId, countsMap.get(bid) || 0);
        }
        return countByItemId;
      },
    });

    // 勋章删除时由 badges 扩展主动通过通用接口下架对应商城商品（shop 对 badge 零硬编码）
    if (fastify.eventBus && fastify.shop?.disableItemsByPredicate) {
      fastify.eventBus.on(
        EVENTS.BADGE_DELETED,
        async ({ badgeId }) => {
          if (!badgeId) return;
          const numericId = Number(badgeId);
          try {
            await fastify.shop.disableItemsByPredicate(
              'badge',
              ({ metadata }) => metadata && Number(metadata.badgeId) === numericId
            );
          } catch (error) {
            fastify.log.error(error, `[勋章] 勋章 ${badgeId} 删除后自动下架关联商城商品失败`);
          }
        },
        { source: 'badges' }
      );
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

  fastify.register(badgeRoutes, { prefix: '/api/badges' });
  registerBadgeListeners(fastify);
  registerBadgeEnricher();

  fastify.log.info('[勋章] 扩展已注册');
}

export default fp(badgesPlugin, {
  name: 'badges',
  dependencies: ['event-bus', 'notification'],
});
