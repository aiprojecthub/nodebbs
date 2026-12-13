import fp from 'fastify-plugin';
import { PaymentProviderService } from './services/providerService.js';
import { PaymentService } from './services/paymentService.js';
import paymentUserRoutes from './routes/index.js';
import paymentAdminRoutes from './routes/admin.js';
import paymentWebhookRoutes from './routes/webhooks.js';
import { PAYMENT_BIZ_TYPES } from './constants.js';

/**
 * 支付扩展（支付宝 + 微信支付 API v3）
 *
 * 对外暴露 fastify.payment（PaymentService 实例），任意业务扩展/模块可零侵入接入：
 * 1. 注册业务回调：fastify.payment.registerBizHandler(bizType, { onPaid, onClosed, onRefunded })
 * 2. 发起通用建单：fastify.payment.createOrder({ userId, bizType, bizOrderNo, subject, amount, provider, scene, ... })
 * 3. 前端直接将返回的 { order, payment } 传入 <PaymentCheckoutDialog /> 即可完成收银台闭环。
 */
async function paymentPlugin(fastify) {
  const providerService = new PaymentProviderService(fastify);
  const paymentService = new PaymentService(fastify, providerService);

  fastify.decorate('payment', paymentService);

  // 所有扩展加载完成后，若商城扩展已启用，自动对接 'shop_order' 法币直购履约/关单/退款闭环
  fastify.addHook('onReady', async () => {
    if (fastify.shop) {
      paymentService.registerBizHandler(PAYMENT_BIZ_TYPES.SHOP_ORDER, {
        allowPartialRefund: false,
        async onPaid({ tx, order }) {
          if (!order.bizOrderNo) return null;
          return await fastify.shop.fulfillOrder(order.bizOrderNo, {
            tx,
            paymentOrderNo: order.orderNo,
          });
        },
        async onClosed({ tx, order, reason }) {
          if (!order.bizOrderNo) return null;
          return await fastify.shop.cancelOrder(order.bizOrderNo, { tx, reason });
        },
        async onRefunded({ tx, order, refund, isFullRefund }) {
          if (!isFullRefund || !order.bizOrderNo) return null;
          return await fastify.shop.refundOrder(order.bizOrderNo, {
            tx,
            reason: refund.reason || `外部支付退款: ${order.orderNo}`,
          });
        },
      });
    }
  });

  // 注册超时未支付订单自动关闭任务
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('payment-expired-orders', async () => {
      return await paymentService.closeExpiredOrders(50);
    });
  }

  // 注册路由
  fastify.register(paymentUserRoutes, { prefix: '/api/payment' });
  fastify.register(paymentAdminRoutes, { prefix: '/api/payment' });
  fastify.register(paymentWebhookRoutes, { prefix: '/api/payment' });

  fastify.log.info('[支付] 扩展已注册（支持支付宝 / 微信支付 API v3）');
}

export default fp(paymentPlugin, {
  name: 'payment',
  dependencies: ['db', 'ledger'],
});
