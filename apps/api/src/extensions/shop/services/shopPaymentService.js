import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { shopItems, shopOrders } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { parseMetadata, getEffectiveFiatPriceFen } from './shopHelpers.js';

export const SHOP_ORDER_BIZ_TYPE = 'shop_order';

function shopPayErr(message, statusCode = 400, code = 'SHOP_PAYMENT_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 解析商品的法币直购单价（分）：
 * 优先正式列 fiatPriceFen -> 兼容历史 metadata.fiatPriceFen -> 否则要求商品币种为 fiat_balance (precision=2)
 */
async function resolveFiatUnitFen({ fiatPriceFen = null, metadataRaw, currencyCode, unitPrice }) {
  const directFen = getEffectiveFiatPriceFen({ fiatPriceFen, metadata: metadataRaw });
  if (directFen && directFen > 0) {
    return directFen;
  }

  const [curr] = await db
    .select({ kind: sysCurrencies.kind, precision: sysCurrencies.precision })
    .from(sysCurrencies)
    .where(eq(sysCurrencies.code, currencyCode))
    .limit(1);

  if (curr?.kind === 'fiat_balance' && Number(curr.precision) === 2 && Number(unitPrice) > 0) {
    return Number(unitPrice);
  }

  return null;
}

/**
 * 向可选的 fastify.payment 注册商城法币直购履约/关单/退款闭环处理器
 */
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
    async onRefunded({ tx, order, refund, isFullRefund, onAfterCommit }) {
      if (!isFullRefund || !order.bizOrderNo) return null;
      return await shopFacade.refundOrder(order.bizOrderNo, {
        tx,
        reason: refund.reason || `外部支付退款: ${order.orderNo}`,
        force: true,
        onAfterCommit,
      });
    },
  });
}

/**
 * 创建商城商品法币直购支付单（委托 fastify.payment.createBizExternalOrder 通用编排）
 */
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

  // 在进入通用编排前预检商品与法币售价，避免无效商品触发后续锁
  const [item] = await db.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  if (!item || !item.isActive) {
    throw shopPayErr('商品不存在或已下架', 404, 'ITEM_NOT_FOUND');
  }

  const preCheckedUnitFen = await resolveFiatUnitFen({
    fiatPriceFen: item.fiatPriceFen,
    metadataRaw: item.metadata,
    currencyCode: item.currencyCode,
    unitPrice: item.price,
  });
  if (!preCheckedUnitFen || preCheckedUnitFen <= 0) {
    throw shopPayErr(
      '该商品暂不支持人民币直接支付，请先充值后使用余额购买',
      400,
      'FIAT_PRICE_NOT_CONFIGURED'
    );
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
        settledUnitAmount: preCheckedUnitFen,
        settledTotalAmount: preCheckedUnitFen * safeQty,
        giftMessage: giftMessage || null,
        buyerFormData: buyerFormData || null,
        idempotencyKey: idempotencyKey ? `shop_pay:${idempotencyKey}` : null,
      });
    },
    async buildPaymentParams(shopOrder) {
      const snapshot = parseMetadata(shopOrder.itemSnapshot);
      const fiatUnitFen = await resolveFiatUnitFen({
        fiatPriceFen: snapshot.fiatPriceFen,
        metadataRaw: snapshot.metadata,
        currencyCode: shopOrder.currencyCode,
        unitPrice: shopOrder.unitPrice,
      });

      if (!fiatUnitFen || fiatUnitFen <= 0) {
        throw shopPayErr(
          '该商品暂不支持人民币直接支付，请先充值后使用余额购买',
          400,
          'FIAT_PRICE_NOT_CONFIGURED'
        );
      }

      const totalFiatFen = fiatUnitFen * Number(shopOrder.quantity);
      let updatedBizOrder = shopOrder;
      if (
        Number(shopOrder.settledUnitAmount) !== fiatUnitFen ||
        Number(shopOrder.settledTotalAmount) !== totalFiatFen
      ) {
        const [updated] = await db
          .update(shopOrders)
          .set({
            settledCurrency: 'CNY',
            settledUnitAmount: fiatUnitFen,
            settledTotalAmount: totalFiatFen,
          })
          .where(eq(shopOrders.id, shopOrder.id))
          .returning();
        if (updated) updatedBizOrder = updated;
      }

      return {
        subject: `商城商品 - ${snapshot.name || '商品'}${shopOrder.quantity > 1 ? ` ×${shopOrder.quantity}` : ''}`,
        amount: totalFiatFen,
        fiatCurrency: 'CNY',
        updatedBizOrder,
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
