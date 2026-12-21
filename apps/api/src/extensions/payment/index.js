import fp from 'fastify-plugin';
import { PaymentProviderService } from './services/providerService.js';
import { PaymentService } from './services/paymentService.js';
import paymentUserRoutes from './routes/index.js';
import paymentAdminRoutes from './routes/admin.js';
import paymentWebhookRoutes from './routes/webhooks.js';
import { EVENTS } from '../../constants/events.js';

/**
 * 通用支付扩展（支付宝 + 微信支付 API v3，零业务扩展依赖）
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

  // 注册超时未支付订单自动关闭任务
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('payment-expired-orders', async () => {
      return await paymentService.closeExpiredOrders(50);
    });
  }

  // 注册支付成功 Webhook 事件元数据
  if (fastify.webhookEvents) {
    fastify.webhookEvents.register({
      event: EVENTS.PAYMENT_ORDER_PAID,
      label: '支付订单完成',
      description: '支付订单确认到账并完成业务履约后触发',
      group: 'commerce',
      source: 'payment',
      formatMessage(data, { buildSiteLink }) {
        const amountYuan = Number.isFinite(Number(data.amount))
          ? (Number(data.amount) / 100).toFixed(2)
          : '-';
        const currency = data.currency || 'CNY';
        return {
          title: `订单支付完成：${currency} ${amountYuan}`,
          summary: `支付单 ${data.orderNo || '-'} 已确认到账并完成履约。`,
          fields: [
            { label: '订单号', value: String(data.orderNo || '-') },
            { label: '业务类型', value: String(data.bizType || '-') },
            { label: '金额', value: `${currency} ${amountYuan}` },
            { label: '支付渠道', value: String(data.provider || '-') },
            { label: '用户 ID', value: String(data.userId ?? '-') },
          ],
          url: buildSiteLink('/dashboard/payment'),
          level: 'success',
        };
      },
    });
  }

  // 注册路由
  fastify.register(paymentUserRoutes, { prefix: '/api/payment' });
  fastify.register(paymentAdminRoutes, { prefix: '/api/payment' });
  fastify.register(paymentWebhookRoutes, { prefix: '/api/payment' });

  fastify.log.info('[支付] 通用支付扩展已注册（支持支付宝 / 微信支付 API v3）');
}

export default fp(paymentPlugin, {
  name: 'payment',
  dependencies: ['db', 'registries'],
});
