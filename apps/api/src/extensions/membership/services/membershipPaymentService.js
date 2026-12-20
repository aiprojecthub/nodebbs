import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { membershipOrders } from '../schema.js';
import {
  createPendingMembershipOrder,
  fulfillMembershipOrder,
  cancelMembershipOrder,
  refundMembershipOrder,
} from './membershipService.js';

export const MEMBERSHIP_ORDER_BIZ_TYPE = 'membership_order';

function payErr(message, statusCode = 400, code = 'MEMBERSHIP_PAYMENT_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 向可选的 fastify.payment 注册 'membership_order' 法币直购闭环处理器
 */
export function registerMembershipPaymentHandler(fastify) {
  if (!fastify.payment?.registerBizHandler) return;

  fastify.payment.registerBizHandler(MEMBERSHIP_ORDER_BIZ_TYPE, {
    allowPartialRefund: false,
    async onPaid({ tx, order }) {
      if (!order.bizOrderNo) return null;
      return await fulfillMembershipOrder(fastify, order.bizOrderNo, {
        tx,
        paymentOrderNo: order.orderNo,
      });
    },
    async onClosed({ tx, order, reason }) {
      if (!order.bizOrderNo) return null;
      return await cancelMembershipOrder(order.bizOrderNo, { tx, reason });
    },
    async onRefunded({ tx, order, refund, isFullRefund }) {
      if (!isFullRefund || !order.bizOrderNo) return null;
      return await refundMembershipOrder(fastify, order.bizOrderNo, {
        tx,
        reason: refund.reason || `外部支付退款: ${order.orderNo}`,
      });
    },
  });
}

/**
 * 创建会员法币直购支付单（支付宝 / 微信支付）
 */
export async function createMembershipExternalPaymentOrder(
  fastify,
  {
    userId,
    skuId,
    provider,
    scene = null,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
  }
) {
  if (!fastify.payment?.createOrder) {
    throw payErr('支付扩展未启用，暂不支持人民币在线支付', 400, 'PAYMENT_DISABLED');
  }

  // 1. 幂等重入预检
  if (idempotencyKey) {
    const existing = await fastify.payment.findByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      let existingMemberOrder = null;
      if (existing.order?.bizOrderNo) {
        const [found] = await db
          .select()
          .from(membershipOrders)
          .where(eq(membershipOrders.orderNo, existing.order.bizOrderNo))
          .limit(1);
        existingMemberOrder = found || null;
      }
      return { ...existing, membershipOrder: existingMemberOrder };
    }
  }

  // 2. 预校验支付渠道与场景
  const { scene: effectiveScene } = await fastify.payment.resolveProviderScene(provider, scene);

  const paymentOrderNo = fastify.payment.generateOrderNo('MO');

  // 3. 创建待支付会员订单（含终身/降级资格校验）
  const memberOrder = await createPendingMembershipOrder(fastify, {
    userId,
    skuId,
    paymentOrderNo,
    idempotencyKey: idempotencyKey ? `member_pay:${idempotencyKey}` : null,
  });

  if (memberOrder.status !== 'pending') {
    throw payErr(
      `关联会员订单当前状态（${memberOrder.status}）不可发起支付，请刷新后重试`,
      409,
      'ORDER_NOT_PENDING'
    );
  }

  let released = false;
  const safeCancelOrder = async (reason) => {
    if (released) return;
    released = true;
    try {
      await cancelMembershipOrder(memberOrder.orderNo, { reason });
    } catch (err) {
      fastify.log.error(err, `[会员支付] 自动取消失败单 ${memberOrder.orderNo} 异常`);
    }
  };

  try {
    const snapshot = memberOrder.planSnapshot || {};
    const amountFen = Number(memberOrder.settledAmount || 0);
    if (amountFen <= 0) {
      throw payErr('该套餐法币售价配置异常', 400, 'INVALID_FIAT_AMOUNT');
    }

    const result = await fastify.payment.createOrder({
      userId,
      bizType: MEMBERSHIP_ORDER_BIZ_TYPE,
      bizOrderNo: memberOrder.orderNo,
      orderNo: memberOrder.paymentOrderNo || paymentOrderNo,
      subject: `会员开通 - ${snapshot.planName || '会员'}（${snapshot.skuName || ''}）`,
      amount: amountFen,
      fiatCurrency: 'CNY',
      provider,
      scene: effectiveScene,
      bizPayload: {
        membershipOrderNo: memberOrder.orderNo,
        planId: memberOrder.planId,
        skuId: memberOrder.skuId,
        planName: snapshot.planName,
        skuName: snapshot.skuName,
      },
      idempotencyKey,
      clientIp,
      openid,
      returnUrl,
      request,
      onChannelError: async () => {
        await safeCancelOrder('外部渠道下单失败');
      },
    });

    return { ...result, membershipOrder: memberOrder };
  } catch (error) {
    await safeCancelOrder(error.message || '创建外部支付单失败');
    throw error;
  }
}
