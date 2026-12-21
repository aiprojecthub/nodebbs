import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { shopItems, shopOrders } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { SHOP_ORDER_STATUSES } from '../constants.js';
import { parseMetadata, getEffectiveFiatPriceFen } from './shopHelpers.js';

export const SHOP_ORDER_BIZ_TYPE = 'shop_order';

function shopPayErr(message, statusCode = 400, code = 'SHOP_PAYMENT_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 解析商品的法币直购单价（分）：优先 fiatPriceFen 列，其次 fiat_balance (precision=2) 币种商品
 */
async function resolveFiatUnitFen(item) {
  const directFen = getEffectiveFiatPriceFen(item);
  if (directFen && directFen > 0) return directFen;

  const [curr] = await db
    .select({ kind: sysCurrencies.kind, precision: sysCurrencies.precision })
    .from(sysCurrencies)
    .where(eq(sysCurrencies.code, item.currencyCode))
    .limit(1);

  if (curr?.kind === 'fiat_balance' && Number(curr.precision) === 2 && Number(item.price) > 0) {
    return Number(item.price);
  }
  return null;
}

export function registerShopPaymentHandler(fastify, shopFacade) {
  if (!fastify.payment?.registerBizHandler) return;

  fastify.payment.registerBizHandler(SHOP_ORDER_BIZ_TYPE, {
    allowPartialRefund: false,
    async onPaid({ tx, order, onAfterCommit }) {
      if (!order.bizOrderNo) return null;
      return await shopFacade.fulfillOrder(order.bizOrderNo, {
        tx,
        paymentOrderNo: order.orderNo,
        onAfterCommit,
      });
    },
    async onClosed({ tx, order, reason }) {
      if (!order.bizOrderNo) return null;
      return await shopFacade.cancelOrder(order.bizOrderNo, { tx, reason });
    },
    async onRefunded({ tx, order, refund, refundMeta, isFullRefund, onAfterCommit }) {
      if (!isFullRefund || !order.bizOrderNo) return null;
      return await shopFacade.refundOrder(order.bizOrderNo, {
        tx,
        reason: refund.reason || `外部支付退款: ${order.orderNo}`,
        restock: Boolean(refundMeta?.restock),
        force: true,
        onAfterCommit,
      });
    },
  });
}

export async function createShopExternalPaymentOrder(
  fastify,
  {
    userId,
    recipientUserId = null,
    itemId,
    quantity = 1,
    giftMessage = null,
    buyerFormData = null,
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
    throw shopPayErr('支付扩展未启用，暂不支持人民币直购', 400, 'PAYMENT_DISABLED');
  }

  const [item] = await db.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  if (!item || !item.isActive) {
    throw shopPayErr('商品不存在或已下架', 404, 'ITEM_NOT_FOUND');
  }

  const fiatUnitFen = await resolveFiatUnitFen(item);
  if (!fiatUnitFen || fiatUnitFen <= 0) {
    throw shopPayErr('该商品暂不支持人民币直接支付，请先充值后使用余额购买', 400, 'FIAT_PRICE_NOT_CONFIGURED');
  }

  const safeQty = Math.max(1, Math.floor(Number(quantity) || 1));

  return await fastify.payment.createBizExternalOrder({
    userId,
    bizType: SHOP_ORDER_BIZ_TYPE,
    orderPrefix: 'PO',
    provider,
    scene,
    idempotencyKey,
    clientIp,
    openid,
    returnUrl,
    request,
    bizOrderKey: 'shopOrder',
    async findBizOrder(bizOrderNo) {
      const [found] = await db
        .select()
        .from(shopOrders)
        .where(eq(shopOrders.orderNo, bizOrderNo))
        .limit(1);
      return found || null;
    },
    async createPendingBizOrder({ paymentOrderNo }) {
      return await fastify.shop.createPendingOrder({
        buyerUserId: userId,
        recipientUserId: recipientUserId || userId,
        itemId,
        quantity: safeQty,
        paymentChannel: 'external_payment',
        paymentOrderNo,
        settledCurrency: 'CNY',
        settledUnitAmount: fiatUnitFen,
        settledTotalAmount: fiatUnitFen * safeQty,
        giftMessage: giftMessage || null,
        buyerFormData: buyerFormData || null,
        idempotencyKey: idempotencyKey ? `shop_pay:${idempotencyKey}` : null,
      });
    },
    async buildPaymentParams(shopOrder) {
      const snapshot = parseMetadata(shopOrder.itemSnapshot);
      const totalFiatFen = Number(shopOrder.settledTotalAmount || fiatUnitFen * Number(shopOrder.quantity));
      return {
        subject: `商城商品 - ${snapshot.name || '商品'}${shopOrder.quantity > 1 ? ` ×${shopOrder.quantity}` : ''}`,
        amount: totalFiatFen,
        fiatCurrency: 'CNY',
        bizPayload: {
          shopOrderNo: shopOrder.orderNo,
          itemId: shopOrder.itemId,
          itemName: snapshot.name,
          quantity: shopOrder.quantity,
          recipientUserId: shopOrder.recipientUserId,
          orderType: shopOrder.orderType,
        },
      };
    },
    async cancelBizOrder(bizOrderNo, reason) {
      await fastify.shop.cancelOrder(bizOrderNo, { reason });
    },
  });
}

/**
 * 在商城订单页直接发起外部法币订单原路全额退款（复用 fastify.payment.initiateBizExternalRefund）
 */
export async function initiateShopExternalRefund(
  fastify,
  { orderNo, reason = '管理员商城退款', restock = false, operatorUserId = null, request = null }
) {
  const [order] = await db
    .select()
    .from(shopOrders)
    .where(eq(shopOrders.orderNo, orderNo))
    .limit(1);

  if (!order || order.paymentChannel !== 'external_payment') {
    return null;
  }
  if (!fastify.payment?.initiateBizExternalRefund) {
    throw shopPayErr('支付扩展未启用，无法发起原路退款', 400, 'PAYMENT_DISABLED');
  }

  return await fastify.payment.initiateBizExternalRefund({
    bizOrder: order,
    reloadBizOrder: async () => {
      const [latest] = await db
        .select()
        .from(shopOrders)
        .where(eq(shopOrders.id, order.id))
        .limit(1);
      return latest || null;
    },
    refundableStatuses: [
      SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT,
      SHOP_ORDER_STATUSES.FULFILLED,
    ],
    refundedStatus: SHOP_ORDER_STATUSES.REFUNDED,
    reason,
    refundMeta: { restock: Boolean(restock) },
    operatorUserId,
    request,
  });
}
