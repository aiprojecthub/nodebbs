import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { shopItems, shopOrders } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { parseMetadata } from './shopService.js';

export const SHOP_ORDER_BIZ_TYPE = 'shop_order';

function shopPayErr(message, statusCode = 400, code = 'SHOP_PAYMENT_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 解析商品的法币直购单价（分）：
 * 优先读取 metadata.fiatPriceFen；否则要求商品币种为 fiat_balance (precision=2)
 */
async function resolveFiatUnitFen({ metadataRaw, currencyCode, unitPrice }) {
  const itemMeta = parseMetadata(metadataRaw);
  const explicitFen = Number(itemMeta.fiatPriceFen);
  if (Number.isSafeInteger(explicitFen) && explicitFen > 0) {
    return explicitFen;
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
    async onPaid({ tx, order }) {
      if (!order.bizOrderNo) return null;
      return await shopFacade.fulfillOrder(order.bizOrderNo, {
        tx,
        paymentOrderNo: order.orderNo,
      });
    },
    async onClosed({ tx, order, reason }) {
      if (!order.bizOrderNo) return null;
      return await shopFacade.cancelOrder(order.bizOrderNo, { tx, reason });
    },
    async onRefunded({ tx, order, refund, isFullRefund }) {
      if (!isFullRefund || !order.bizOrderNo) return null;
      return await shopFacade.refundOrder(order.bizOrderNo, {
        tx,
        reason: refund.reason || `外部支付退款: ${order.orderNo}`,
      });
    },
  });
}

/**
 * 创建商城商品法币直购支付单（严格保证：先算价再预扣、全路径失败自动释放库存、严禁对非 pending 旧单建支付单）
 */
export async function createShopExternalPaymentOrder(
  fastify,
  {
    userId,
    recipientUserId = null,
    itemId,
    quantity = 1,
    giftMessage = null,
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
    throw shopPayErr('支付扩展未启用，暂不支持人民币直购', 400, 'PAYMENT_DISABLED');
  }

  // 1. 预检同用户幂等重入，避免重复创建 pending 商城单，并补齐一致的 shopOrder 返回字段
  if (idempotencyKey) {
    const existing = await fastify.payment.findByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      let existingShopOrder = null;
      if (existing.order?.bizOrderNo) {
        const [found] = await db
          .select()
          .from(shopOrders)
          .where(eq(shopOrders.orderNo, existing.order.bizOrderNo))
          .limit(1);
        existingShopOrder = found || null;
      }
      return { ...existing, shopOrder: existingShopOrder };
    }
  }

  // 2. 预校验支付渠道与场景
  const { scene: effectiveScene } = await fastify.payment.resolveProviderScene(provider, scene);

  // 3. 在预扣库存之前校验商品存在且支持法币直购，避免产生无效/已取消的孤儿订单污染幂等键
  const [item] = await db
    .select()
    .from(shopItems)
    .where(eq(shopItems.id, itemId))
    .limit(1);

  if (!item || !item.isActive) {
    throw shopPayErr('商品不存在或已下架', 404, 'ITEM_NOT_FOUND');
  }

  const preCheckedUnitFen = await resolveFiatUnitFen({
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

  const paymentOrderNo = fastify.payment.generateOrderNo('PO');

  // 4. 创建待支付商城订单并预扣库存
  const shopOrder = await fastify.shop.createPendingOrder({
    buyerUserId: userId,
    recipientUserId: recipientUserId || userId,
    itemId,
    quantity,
    paymentChannel: 'external_payment',
    paymentOrderNo,
    giftMessage: giftMessage || null,
    idempotencyKey: idempotencyKey ? `shop_pay:${idempotencyKey}` : null,
  });

  // 防止同 idempotencyKey 命中已取消/已支付的旧商城单后继续向外部支付渠道建单
  if (shopOrder.status !== 'pending') {
    throw shopPayErr(
      `关联商城订单当前状态（${shopOrder.status}）不可发起支付，请刷新后重新下单`,
      409,
      'SHOP_ORDER_NOT_PENDING'
    );
  }

  let released = false;
  const safeReleaseShopOrder = async (reason) => {
    if (released) return;
    released = true;
    try {
      await fastify.shop.cancelOrder(shopOrder.orderNo, { reason });
    } catch (releaseErr) {
      fastify.log.error(releaseErr, `[商城直购] 释放预扣订单 ${shopOrder.orderNo} 失败`);
    }
  };

  try {
    // 5. 以已锁定的订单快照核算最终法币金额（分），杜绝竞态改价
    const snapshot = parseMetadata(shopOrder.itemSnapshot);
    const fiatUnitFen = await resolveFiatUnitFen({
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

    // 6. 委托通用支付网关建单（覆盖 insert 前/后任意失败场景，杜绝库存永久泄漏）
    const result = await fastify.payment.createOrder({
      userId,
      bizType: SHOP_ORDER_BIZ_TYPE,
      bizOrderNo: shopOrder.orderNo,
      orderNo: shopOrder.paymentOrderNo || paymentOrderNo,
      subject: `商城商品 - ${snapshot.name || '商品'}${shopOrder.quantity > 1 ? ` ×${shopOrder.quantity}` : ''}`,
      amount: totalFiatFen,
      fiatCurrency: 'CNY',
      provider,
      scene: effectiveScene,
      bizPayload: {
        shopOrderNo: shopOrder.orderNo,
        itemId: shopOrder.itemId,
        itemName: snapshot.name,
        quantity: shopOrder.quantity,
        recipientUserId: shopOrder.recipientUserId,
        orderType: shopOrder.orderType,
      },
      idempotencyKey,
      clientIp,
      openid,
      returnUrl,
      request,
      onChannelError: async () => {
        await safeReleaseShopOrder('外部渠道下单失败');
      },
    });

    return { ...result, shopOrder };
  } catch (error) {
    await safeReleaseShopOrder(error.message || '创建外部支付单失败');
    throw error;
  }
}
