import fp from 'fastify-plugin';
import { eq, isNotNull, and, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { registerUserAnonymizeHook } from '../../services/user/index.js';
import { shopOrders } from './schema.js';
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
    registerFulfillmentHandler(itemType, handler) {
      fulfillmentHandlers.set(itemType, handler);
      fastify.log.debug(`[商城] 已注册商品履约处理器: ${itemType}`);
    },
    getFulfillmentHandler(itemType) {
      return fulfillmentHandlers.get(itemType) || null;
    },
    getExcludedInventoryTypes() {
      const types = [];
      for (const [type, handler] of fulfillmentHandlers.entries()) {
        if (handler?.excludeFromInventory) types.push(type);
      }
      return types;
    },

    disableItemsByPredicate,
    createPendingOrder: (params) => createPendingOrder({ ...params, shop: shopFacade }),
    fulfillOrder: (orderNo, opts = {}) => fulfillOrder(orderNo, { ...opts, shop: shopFacade }),
    cancelOrder: (orderNo, opts = {}) => cancelOrder(orderNo, opts),
    refundOrder: (orderNo, opts = {}) =>
      refundOrder(orderNo, { ...opts, ledger: opts.ledger || fastify.ledger, shop: shopFacade }),
    shipOrder,
  };

  fastify.decorate('shop', shopFacade);

  fastify.addHook('onReady', async () => {
    registerShopPaymentHandler(fastify, shopFacade);
  });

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
          text: itemName ? `赠送了你一份礼物「${itemName}」` : item.message || '赠送了你一份礼物',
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

    fastify.notification.registerType('shop_order_refunded', {
      category: 'system',
      icon: 'package',
      tone: 'muted',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '您的商城订单已完成退款并回收相应权益',
          actionUrl: item.actionUrl || '/profile/items?tab=orders',
          actionLabel: '查看订单',
        };
      },
    });

    fastify.notification.registerType('shop_grant_revoked', {
      category: 'system',
      icon: 'package',
      tone: 'danger',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '系统发放的物品已被管理员撤回',
          actionUrl: item.actionUrl || '/profile/items?tab=orders',
          actionLabel: '查看记录',
        };
      },
    });
  }

  // 用户注销匿名化钩子：脱敏清理实物/人工订单中的收货姓名、手机号、地址等 PII
  registerUserAnonymizeHook('shop-user-pii', async (tx, userId) => {
    await tx
      .update(shopOrders)
      .set({ buyerFormData: null })
      .where(
        and(
          isNotNull(shopOrders.buyerFormData),
          or(eq(shopOrders.buyerUserId, userId), eq(shopOrders.recipientUserId, userId))
        )
      );
  });

  // 注册孤儿待支付订单 45 分钟超时释放库存任务
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('shop-orphan-pending-orders', async () => {
      return await closeOrphanPendingOrders(45);
    });
  }

  fastify.register(shopRoutes, { prefix: '/api/shop' });
  registerShopEnricher();

  fastify.log.info('[商城] 扩展已注册');
}

export default fp(shopPlugin, {
  name: 'shop',
  dependencies: ['ledger', 'notification'],
});
