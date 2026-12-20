import fp from 'fastify-plugin';
import shopRoutes from './routes/index.js';
import registerShopEnricher from './enricher.js';
import {
  disableItemsByBadgeId,
  createPendingOrder,
  fulfillOrder,
  cancelOrder,
  refundOrder,
  shipOrder,
  confirmOrderReceipt,
  autoCompleteShippedOrders,
  resolveShopItemActionUrl,
} from './services/shopService.js';
import { registerShopPaymentHandler } from './services/shopPaymentService.js';
import { EVENTS } from '../../constants/events.js';

/**
 * 商城扩展
 * 处理商城系统逻辑和路由，并暴露 fastify.shop 履约/道具/装备注册表与订单生命周期接口。
 */
async function shopPlugin(fastify, options) {
  const fulfillmentHandlers = new Map();
  const itemActionHandlers = new Map();
  const equipmentSlots = new Map([
    ['avatar_frame', { exclusive: true }],
  ]);

  const shopFacade = {
    /**
     * 注册商品类型履约处理器（如 'badge' / 'vip'）
     * @param {string} itemType
     * @param {{ validateBeforeOrder?: Function, fulfill?: Function, revoke?: Function }} handler
     */
    registerFulfillmentHandler(itemType, handler) {
      fulfillmentHandlers.set(itemType, handler);
      fastify.log.debug(`[商城] 已注册商品履约处理器: ${itemType}`);
    },
    getFulfillmentHandler(itemType) {
      return fulfillmentHandlers.get(itemType) || null;
    },
    hasFulfillmentHandler(itemType) {
      return fulfillmentHandlers.has(itemType);
    },

    /**
     * 注册消耗品动作执行器（如 'rename' / 'topic_pin' / 'vip_activate'）
     * @param {string} action
     * @param {Function} handler - async ({ tx, userId, owned, shopItem, itemMeta, useData }) => object|void
     */
    registerItemActionHandler(action, handler) {
      itemActionHandlers.set(action, handler);
      fastify.log.debug(`[商城] 已注册消耗品动作处理器: ${action}`);
    },
    getItemActionHandler(action) {
      return itemActionHandlers.get(action) || null;
    },
    hasItemActionHandler(action) {
      return itemActionHandlers.has(action);
    },

    /**
     * 注册可装备槽位类型（默认已内置 'avatar_frame' 互斥槽位）
     * @param {string} itemType
     * @param {{ exclusive?: boolean }} [config]
     */
    registerEquipmentSlot(itemType, config = { exclusive: true }) {
      equipmentSlots.set(itemType, { exclusive: config.exclusive !== false });
      fastify.log.debug(`[商城] 已注册装备槽位: ${itemType}`);
    },
    getEquipmentSlot(itemType) {
      return equipmentSlots.get(itemType) || null;
    },

    // ============ 面向外部支付/业务模块的订单生命周期接口 ============
    createPendingOrder: (params) => createPendingOrder({ ...params, shop: shopFacade }),
    fulfillOrder: (orderNo, opts = {}) => fulfillOrder(orderNo, { ...opts, shop: shopFacade }),
    cancelOrder: (orderNo, opts = {}) => cancelOrder(orderNo, opts),
    refundOrder: (orderNo, opts = {}) =>
      refundOrder(orderNo, { ...opts, ledger: opts.ledger || fastify.ledger, shop: shopFacade }),
    shipOrder,
    confirmOrderReceipt,
    autoCompleteShippedOrders,
  };

  fastify.decorate('shop', shopFacade);

  // 监听勋章删除事件，自动软下架关联的勋章商品（消除 badges -> shop 反向依赖）
  if (fastify.eventBus) {
    fastify.eventBus.on(
      EVENTS.BADGE_DELETED,
      async ({ badgeId }) => {
        if (!badgeId) return;
        try {
          await disableItemsByBadgeId(badgeId);
        } catch (error) {
          fastify.log.error(error, `[商城] 勋章 ${badgeId} 删除后自动下架关联商品失败`);
        }
      },
      { source: 'shop' },
    );
  }

  // 若支付扩展已启用，自动对接 'shop_order' 法币直购履约/关单/退款闭环
  fastify.addHook('onReady', async () => {
    registerShopPaymentHandler(fastify, shopFacade);
  });

  // 注册站内通知类型（礼物、实物/人工发奖发货）
  if (fastify.notification) {
    fastify.notification.registerType('gift_received', {
      category: 'reward',
      icon: 'gift',
      tone: 'pink',
      actorMode: 'user',
      format(item) {
        const itemName = item.metadata?.itemName;
        return {
          text: itemName
            ? `赠送了你一份礼物「${itemName}」`
            : item.message || '赠送了你一份礼物',
          actionUrl: item.actionUrl || '/profile/items',
          actionLabel: '查看我的物品',
        };
      },
    });

    fastify.notification.registerType('shop_order_shipped', {
      category: 'system',
      icon: 'package',
      tone: 'info',
      actorMode: 'system',
      format(item) {
        const itemName = item.metadata?.itemName;
        const trackingNo = item.metadata?.shippingInfo?.trackingNo;
        const carrier = item.metadata?.shippingInfo?.carrier;
        const trackText = [carrier, trackingNo].filter(Boolean).join(' ');
        return {
          text: itemName
            ? `商品「${itemName}」已发货${trackText ? `（${trackText}）` : ''}`
            : item.message || '您的商城订单已发货',
          actionUrl: item.actionUrl || '/profile/items?tab=orders',
          actionLabel: '查看订单',
        };
      },
    });

    fastify.notification.registerType('shop_item_granted', {
      category: 'reward',
      icon: 'gift',
      tone: 'warning',
      actorMode: 'system',
      format(item) {
        const itemType = item.metadata?.itemType;
        return {
          text: item.message || '你收到了一份系统发放的专属物品',
          actionUrl: item.actionUrl || resolveShopItemActionUrl(itemType),
          actionLabel: itemType === 'badge' ? '查看勋章' : '立即查看',
        };
      },
    });
  }

  // 注册已发货订单超时自动确认收货清理任务（默认 14 天）
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('shop-auto-complete-shipped', async () => {
      return await autoCompleteShippedOrders(14);
    });
  }

  // 注册路由
  fastify.register(shopRoutes, { prefix: '/api/shop' });

  // 注册增强器
  registerShopEnricher();

  fastify.log.info('[商城] 扩展已注册');
}

export default fp(shopPlugin, {
  name: 'shop',
  dependencies: ['ledger', 'notification'],
});
