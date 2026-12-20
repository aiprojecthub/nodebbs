import fp from 'fastify-plugin';
import shopRoutes from './routes/index.js';
import registerShopEnricher from './enricher.js';
import {
  disableItemsByPredicate,
  createPendingOrder,
  fulfillOrder,
  cancelOrder,
  closeOrphanPendingOrders,
  refundOrder,
  shipOrder,
  confirmOrderReceipt,
  autoCompleteShippedOrders,
  resolveShopItemActionUrl,
  resolveShopItemActionLabel,
} from './services/shopService.js';
import { registerShopPaymentHandler } from './services/shopPaymentService.js';

/**
 * 商城扩展
 * 处理商城系统逻辑和路由，并暴露 fastify.shop 履约注册表与订单生命周期接口。
 */
async function shopPlugin(fastify) {
  const fulfillmentHandlers = new Map();

  const shopFacade = {
    /**
     * 注册商品类型履约处理器（如 'badge'）
     * 支持声明：
     * - actionUrl / actionLabel: 用户端查看跳转地址与按钮文案
     * - forceFulfillmentMode / forceConsumeType: 强约束履约与消耗类型
     * - excludeFromInventory: 是否排除在背包列表外
     * - validateItemConfig / validateBeforeOrder / fulfill / revoke / getOwnershipMap / getHolderCountMap
     *
     * @param {string} itemType
     * @param {object} handler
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
    getExcludedInventoryTypes() {
      const types = [];
      for (const [type, handler] of fulfillmentHandlers.entries()) {
        if (handler?.excludeFromInventory) types.push(type);
      }
      return types;
    },

    // ============ 面向外部扩展的商品管理与订单生命周期接口 ============
    disableItemsByPredicate,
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

  // 若支付扩展已启用，自动对接 'shop_order' 法币直购履约/关单/退款闭环
  fastify.addHook('onReady', async () => {
    registerShopPaymentHandler(fastify, shopFacade);
  });

  // 注册站内通知类型（礼物、实物/人工发奖发货、管理员发放）
  if (fastify.notification) {
    fastify.notification.registerType('gift_received', {
      category: 'reward',
      icon: 'gift',
      tone: 'pink',
      actorMode: 'user',
      format(item) {
        const itemName = item.metadata?.itemName;
        const itemType = item.metadata?.itemType;
        return {
          text: itemName
            ? `赠送了你一份礼物「${itemName}」`
            : item.message || '赠送了你一份礼物',
          actionUrl: item.actionUrl || resolveShopItemActionUrl(itemType, shopFacade),
          actionLabel: resolveShopItemActionLabel(itemType, shopFacade) || '查看我的物品',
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
          actionUrl: item.actionUrl || resolveShopItemActionUrl(itemType, shopFacade),
          actionLabel: resolveShopItemActionLabel(itemType, shopFacade),
        };
      },
    });
  }

  // 注册清理任务：已发货订单 14 天自动确认收货 + 孤儿待支付订单 45 分钟超时释放库存
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('shop-auto-complete-shipped', async () => {
      return await autoCompleteShippedOrders(14);
    });
    fastify.cleanup.registerTask('shop-orphan-pending-orders', async () => {
      return await closeOrphanPendingOrders(45);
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
