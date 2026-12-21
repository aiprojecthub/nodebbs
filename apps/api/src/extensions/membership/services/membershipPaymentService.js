import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { membershipOrders } from '../schema.js';
import {
  createPendingMembershipOrder,
  fulfillMembershipOrder,
  cancelMembershipOrder,
  refundMembershipOrder,
} from './membershipOrderService.js';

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
    async onPaid({ tx, order, onAfterCommit }) {
      if (!order.bizOrderNo) return null;
      return await fulfillMembershipOrder(fastify, order.bizOrderNo, {
        tx,
        paymentOrderNo: order.orderNo,
        onAfterCommit,
      });
    },
    async onClosed({ tx, order, reason }) {
      if (!order.bizOrderNo) return null;
      return await cancelMembershipOrder(order.bizOrderNo, { tx, reason });
    },
    async onRefunded({ tx, order, refund, isFullRefund, onAfterCommit }) {
      if (!isFullRefund || !order.bizOrderNo) return null;
      // 外部渠道已实际完成原路退款，必须 force: true 避免回滚支付退款事务导致账实不一致
      return await refundMembershipOrder(fastify, order.bizOrderNo, {
        tx,
        reason: refund.reason || `外部支付退款: ${order.orderNo}`,
        force: true,
        onAfterCommit,
      });
    },
  });
}

/**
 * 创建会员法币直购支付单（委托 fastify.payment.createBizExternalOrder 通用编排，支付单前缀 PM 区分会员单 MO）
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
  if (!fastify.payment?.createBizExternalOrder) {
    throw payErr('支付扩展未启用，暂不支持人民币在线支付', 400, 'PAYMENT_DISABLED');
  }

  return await fastify.payment.createBizExternalOrder({
    userId,
    bizType: MEMBERSHIP_ORDER_BIZ_TYPE,
    orderPrefix: 'PM',
    provider,
    scene,
    idempotencyKey,
    clientIp,
    openid,
    returnUrl,
    request,
    bizOrderKey: 'membershipOrder',
    async findBizOrder(bizOrderNo) {
      const [found] = await db
        .select()
        .from(membershipOrders)
        .where(eq(membershipOrders.orderNo, bizOrderNo))
        .limit(1);
      return found || null;
    },
    async createPendingBizOrder({ paymentOrderNo }) {
      return await createPendingMembershipOrder(fastify, {
        userId,
        skuId,
        paymentOrderNo,
        idempotencyKey: idempotencyKey ? `member_pay:${idempotencyKey}` : null,
      });
    },
    async buildPaymentParams(memberOrder) {
      const snapshot = memberOrder.planSnapshot || {};
      return {
        subject: `会员开通 - ${snapshot.planName || '会员'}（${snapshot.skuName || ''}）`,
        amount: Number(memberOrder.settledAmount || 0),
        fiatCurrency: 'CNY',
        bizPayload: {
          membershipOrderNo: memberOrder.orderNo,
          planId: memberOrder.planId,
          skuId: memberOrder.skuId,
          planName: snapshot.planName,
          skuName: snapshot.skuName,
        },
      };
    },
    async cancelBizOrder(bizOrderNo, reason) {
      await cancelMembershipOrder(bizOrderNo, { reason });
    },
  });
}

/**
 * 在会员订单页直接发起外部法币订单原路全额退款（复用 fastify.payment.initiateBizExternalRefund）
 */
export async function initiateMembershipExternalRefund(
  fastify,
  { orderNo, reason = '管理员会员退款', operatorUserId = null, request = null }
) {
  const [order] = await db
    .select()
    .from(membershipOrders)
    .where(eq(membershipOrders.orderNo, orderNo))
    .limit(1);

  if (!order || order.paymentChannel !== 'external_payment') {
    return null;
  }
  if (!fastify.payment?.initiateBizExternalRefund) {
    throw payErr('支付扩展未启用，无法发起原路退款', 400, 'PAYMENT_DISABLED');
  }

  return await fastify.payment.initiateBizExternalRefund({
    bizOrder: order,
    reloadBizOrder: async () => {
      const [latest] = await db
        .select()
        .from(membershipOrders)
        .where(eq(membershipOrders.id, order.id))
        .limit(1);
      return latest || null;
    },
    refundableStatuses: ['fulfilled'],
    refundedStatus: 'refunded',
    reason,
    operatorUserId,
    request,
  });
}
