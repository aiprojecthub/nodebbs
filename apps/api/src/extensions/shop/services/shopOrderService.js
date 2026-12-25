import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { shopItems, shopOrders, userItems } from '../schema.js';
import { eq, and, gte, lt, sql } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import { normalizeDurationDays } from '../../../utils/duration.js';
import {
  FULFILLMENT_MODES,
  SHOP_ORDER_STATUSES,
  getFulfillmentModeByType,
  isCodePoolItemType,
  isSingleOwnItemType,
} from '../constants.js';
import {
  lockAndAssertCodePoolAvailable,
  allocateCodesFromPool,
  releaseOrderCodes,
} from './codePoolService.js';
import {
  shopErr,
  parseMetadata,
  buildItemSnapshot,
  generateOrderNo,
  isItemRecordActive,
  scopeIdempotencyKey,
  rethrowLedgerError,
  validateItemPurchasable,
  lockAndCheckPurchaseQuota,
  grantInventoryAndFulfill,
  resolveShopItemActionUrl,
  listRemainingFulfilledGrants,
  recomputeNonConsumableUserItemOnRefund,
} from './shopHelpers.js';

async function sendGiftReceivedNotification({ receiverId, senderId, itemId, itemName, giftMessage, itemType, shop }) {
  try {
    await notificationService.send({
      userId: receiverId,
      type: 'gift_received',
      triggeredByUserId: senderId,
      targetType: 'item',
      targetId: itemId,
      actionUrl: resolveShopItemActionUrl(itemType, shop),
      message: `你收到了一份礼物：${itemName}`,
      metadata: {
        itemId,
        itemName,
        itemType,
        message: giftMessage || null,
      },
    });
  } catch (notifyError) {
    console.error('[商城] 发送礼物通知失败:', notifyError);
  }
}

/**
 * 公共下单前置校验与加锁编排（消除 placeLedgerOrder 与 createPendingOrder 重复逻辑）
 */
async function prepareAndLockOrderContext(
  tx,
  {
    buyerUserId,
    recipientUserId,
    itemId,
    quantity,
    orderType,
    paymentChannel,
    buyerFormData,
    scopedIdempotencyKey,
    shop,
    now,
  }
) {
  const [item] = await tx.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  const { sanitizedBuyerForm } = validateItemPurchasable(item, {
    orderType,
    paymentChannel,
    quantity,
    buyerFormData,
  });

  const isGift = orderType === 'gift';
  let sender = null;
  if (isGift) {
    const [[receiver], [foundSender]] = await Promise.all([
      tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, recipientUserId), eq(users.isDeleted, false)))
        .limit(1),
      tx
        .select({ id: users.id, username: users.username, name: users.name })
        .from(users)
        .where(eq(users.id, buyerUserId))
        .limit(1),
    ]);
    if (!receiver) throw shopErr('接收用户不存在', 404, 'RECEIVER_NOT_FOUND');
    sender = foundSender || null;
  }

  const { existingItem, hasActiveExisting } = await lockAndCheckPurchaseQuota(tx, {
    buyerUserId,
    recipientUserId,
    item,
    quantity,
    orderType,
    now,
  });

  if (scopedIdempotencyKey) {
    const [existingOrder] = await tx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.idempotencyKey, scopedIdempotencyKey))
      .limit(1);
    if (existingOrder) {
      return { deduplicatedOrder: existingOrder };
    }
  }

  const itemMeta = parseMetadata(item.metadata);
  const handler = shop?.getFulfillmentHandler?.(item.type);
  if (handler?.validateBeforeOrder) {
    await handler.validateBeforeOrder({
      tx,
      userId: buyerUserId,
      recipientUserId,
      item,
      itemMeta,
      quantity,
      source: isGift ? 'shop_gift' : 'shop_buy',
    });
  }

  // 预扣库存或锁定卡密池可用量
  if (isCodePoolItemType(item.type)) {
    await lockAndAssertCodePoolAvailable(tx, item.id, quantity);
  } else if (item.stock !== null) {
    const updated = await tx
      .update(shopItems)
      .set({ stock: sql`${shopItems.stock} - ${quantity}` })
      .where(and(eq(shopItems.id, item.id), gte(shopItems.stock, quantity)))
      .returning({ id: shopItems.id });
    if (updated.length === 0) {
      throw shopErr('商品库存不足', 400, 'OUT_OF_STOCK');
    }
  }

  return {
    deduplicatedOrder: null,
    item,
    itemMeta,
    sender,
    existingItem,
    hasActiveExisting,
    sanitizedBuyerForm,
  };
}

/**
 * 站内余额统一下单链路（覆盖购买与赠送）
 */
async function placeLedgerOrder({
  buyerId,
  recipientId,
  itemId,
  quantity = 1,
  orderType = 'purchase',
  giftMessage = null,
  ledger,
  shop = null,
  idempotencyKey = null,
  buyerFormData = null,
}) {
  if (!ledger) {
    throw shopErr('账本系统未启用，无法使用站内货币交易', 400, 'LEDGER_DISABLED');
  }

  quantity = Math.max(1, Math.floor(Number(quantity) || 1));
  const isGift = orderType === 'gift';
  if (isGift && buyerId === recipientId) {
    throw shopErr('不能赠送给自己，请直接购买', 400, 'CANNOT_GIFT_SELF');
  }

  const scopedKey = scopeIdempotencyKey(buyerId, idempotencyKey);
  const afterCommitHooks = [];

  const loadDeduplicatedResult = async (trx, existingOrder) => {
    const [existingItem] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, recipientId), eq(userItems.itemId, existingOrder.itemId)))
      .limit(1);

    return {
      message: isGift ? '赠送成功' : '购买成功',
      order: existingOrder,
      item: existingItem || null,
      codes: existingOrder.fulfillmentReceipt?.codes || [],
      deduplicated: true,
    };
  };

  let txResult;
  try {
    txResult = await db.transaction(async (tx) => {
      const now = new Date();
      const ctx = await prepareAndLockOrderContext(tx, {
        buyerUserId: buyerId,
        recipientUserId: recipientId,
        itemId,
        quantity,
        orderType,
        paymentChannel: 'ledger',
        buyerFormData,
        scopedIdempotencyKey: scopedKey,
        shop,
        now,
      });

      if (ctx.deduplicatedOrder) {
        return await loadDeduplicatedResult(tx, ctx.deduplicatedOrder);
      }

      const { item, itemMeta, sender, existingItem, hasActiveExisting, sanitizedBuyerForm } = ctx;
      const fulfillmentMode = getFulfillmentModeByType(item.type);
      const orderNo = generateOrderNo();
      const totalPrice = Number(item.price) * quantity;

      let ledgerTransactionId = null;
      if (totalPrice > 0) {
        try {
          const deductRes = await ledger.deduct({
            userId: buyerId,
            amount: totalPrice,
            currencyCode: item.currencyCode,
            type: isGift ? 'gift_sent' : 'shop_purchase',
            referenceType: 'shop_order',
            referenceId: orderNo,
            description: isGift
              ? `赠送商品: ${item.name}${quantity > 1 ? ` ×${quantity}` : ''}`
              : `购买商品: ${item.name}${quantity > 1 ? ` ×${quantity}` : ''}`,
            metadata: {
              orderNo,
              itemId: item.id,
              itemName: item.name,
              quantity,
              ...(isGift ? { receiverId: recipientId } : {}),
            },
            tx,
          });
          ledgerTransactionId = deductRes?.id ?? deductRes?.transaction?.id ?? null;
        } catch (err) {
          await rethrowLedgerError(err, { ledger, currencyCode: item.currencyCode, totalPrice });
        }
      }

      const giftMetaStr = isGift
        ? JSON.stringify({
            fromUserId: buyerId,
            fromUsername: sender?.username || null,
            fromName: sender?.name || null,
            message: giftMessage || null,
            giftedAt: now.toISOString(),
          })
        : null;

      let userItem = null;
      let fulfillmentReceipt = null;
      let nextStatus = SHOP_ORDER_STATUSES.FULFILLED;
      let fulfilledAt = now;
      let issuedCodes = [];

      if (fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL) {
        nextStatus = SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT;
        fulfilledAt = null;
      } else if (fulfillmentMode !== FULFILLMENT_MODES.CODE_DELIVERY) {
        const granted = await grantInventoryAndFulfill(tx, {
          userId: buyerId,
          recipientUserId: recipientId,
          item,
          itemMeta,
          existingItem,
          hasActiveExisting,
          quantity,
          itemMetadataStr: giftMetaStr,
          orderNo,
          buyerFormData: sanitizedBuyerForm,
          source: isGift ? 'shop_gift' : 'shop_buy',
          shop,
          onAfterCommit: (fn) => {
            if (typeof fn === 'function') afterCommitHooks.push(fn);
          },
          now,
        });
        userItem = granted.userItem;
        fulfillmentReceipt = granted.fulfillmentReceipt;
      }

      const [order] = await tx
        .insert(shopOrders)
        .values({
          orderNo,
          buyerUserId: buyerId,
          recipientUserId: recipientId,
          orderType,
          itemId: item.id,
          itemSnapshot: buildItemSnapshot(item),
          quantity,
          unitPrice: Number(item.price),
          totalAmount: totalPrice,
          currencyCode: item.currencyCode,
          paymentChannel: 'ledger',
          settledCurrency: item.currencyCode,
          settledUnitAmount: Number(item.price),
          settledTotalAmount: totalPrice,
          ledgerTransactionId,
          idempotencyKey: scopedKey,
          status: nextStatus,
          giftMessage: isGift && giftMessage ? String(giftMessage).slice(0, 200) : null,
          buyerFormData: sanitizedBuyerForm,
          fulfillmentReceipt,
          fulfilledAt,
        })
        .returning();

      let finalOrder = order;
      if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
        issuedCodes = await allocateCodesFromPool(tx, {
          itemId: item.id,
          orderId: order.id,
          ownerUserId: recipientId,
          quantity,
          now,
        });
        const receipt = {
          codeCount: issuedCodes.length,
          codes: issuedCodes.map((c) => ({ code: c.code, secret: c.secret, note: c.note })),
        };
        const [updated] = await tx
          .update(shopOrders)
          .set({ fulfillmentReceipt: receipt })
          .where(eq(shopOrders.id, order.id))
          .returning();
        finalOrder = updated || order;
      }

      return {
        message:
          fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL
            ? isGift
              ? '赠送成功，等待管理员发货'
              : '下单成功，等待管理员发货'
            : isGift
              ? '赠送成功'
              : '购买成功',
        order: finalOrder,
        item: userItem,
        codes: finalOrder.fulfillmentReceipt?.codes || [],
        deduplicated: false,
        giftNotifyPayload: isGift
          ? {
              receiverId: recipientId,
              senderId: buyerId,
              itemId: item.id,
              itemName: item.name,
              giftMessage,
              itemType: item.type,
              shop,
            }
          : null,
      };
    });
  } catch (error) {
    if (scopedKey && error?.code === '23505') {
      const [existingOrder] = await db
        .select()
        .from(shopOrders)
        .where(eq(shopOrders.idempotencyKey, scopedKey))
        .limit(1);
      if (existingOrder) {
        return await loadDeduplicatedResult(db, existingOrder);
      }
    }
    throw error;
  }

  for (const hook of afterCommitHooks) {
    try {
      await hook();
    } catch (err) {
      console.error('[商城] 下单提交后副作用执行失败:', err);
    }
  }

  if (txResult.giftNotifyPayload) {
    await sendGiftReceivedNotification(txResult.giftNotifyPayload);
  }

  const { giftNotifyPayload, ...publicResult } = txResult;
  return publicResult;
}

export async function buyItem(
  userId,
  itemId,
  quantity = 1,
  { ledger, shop, idempotencyKey, buyerFormData = null } = {}
) {
  return await placeLedgerOrder({
    buyerId: userId,
    recipientId: userId,
    itemId,
    quantity,
    orderType: 'purchase',
    ledger,
    shop,
    idempotencyKey,
    buyerFormData,
  });
}

export async function giftItem(
  senderId,
  receiverId,
  itemId,
  message,
  quantity = 1,
  { ledger, shop, idempotencyKey, buyerFormData = null } = {}
) {
  return await placeLedgerOrder({
    buyerId: senderId,
    recipientId: receiverId,
    itemId,
    quantity,
    orderType: 'gift',
    giftMessage: message,
    ledger,
    shop,
    idempotencyKey,
    buyerFormData,
  });
}

/**
 * 创建待支付商城订单（外部支付直购：预扣库存 + 落 pending 订单快照）
 */
export async function createPendingOrder({
  buyerUserId,
  recipientUserId = null,
  itemId,
  quantity = 1,
  paymentChannel = 'external_payment',
  paymentOrderNo = null,
  settledCurrency = null,
  settledUnitAmount = null,
  settledTotalAmount = null,
  giftMessage = null,
  buyerFormData = null,
  idempotencyKey = null,
  shop = null,
}) {
  quantity = Math.max(1, Math.floor(Number(quantity) || 1));
  const targetUserId = recipientUserId || buyerUserId;
  const orderType = targetUserId !== buyerUserId ? 'gift' : 'purchase';
  const scopedKey = scopeIdempotencyKey(buyerUserId, idempotencyKey);

  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      const ctx = await prepareAndLockOrderContext(tx, {
        buyerUserId,
        recipientUserId: targetUserId,
        itemId,
        quantity,
        orderType,
        paymentChannel,
        buyerFormData,
        scopedIdempotencyKey: scopedKey,
        shop,
        now,
      });

      if (ctx.deduplicatedOrder) return ctx.deduplicatedOrder;

      const { item, sanitizedBuyerForm } = ctx;
      const orderNo = generateOrderNo();
      const unitPrice = Number(item.price || 0);
      const totalAmount = unitPrice * quantity;

      const [order] = await tx
        .insert(shopOrders)
        .values({
          orderNo,
          buyerUserId,
          recipientUserId: targetUserId,
          orderType,
          itemId: item.id,
          itemSnapshot: buildItemSnapshot(item),
          quantity,
          unitPrice,
          totalAmount,
          currencyCode: item.currencyCode,
          paymentChannel,
          settledCurrency: settledCurrency || (paymentChannel === 'external_payment' ? 'CNY' : item.currencyCode),
          settledUnitAmount: settledUnitAmount ?? unitPrice,
          settledTotalAmount: settledTotalAmount ?? totalAmount,
          paymentOrderNo,
          idempotencyKey: scopedKey,
          status: SHOP_ORDER_STATUSES.PENDING,
          giftMessage: giftMessage ? String(giftMessage).slice(0, 200) : null,
          buyerFormData: sanitizedBuyerForm,
        })
        .returning();

      return order;
    });
  } catch (error) {
    if (scopedKey && error?.code === '23505') {
      const [existing] = await db
        .select()
        .from(shopOrders)
        .where(eq(shopOrders.idempotencyKey, scopedKey))
        .limit(1);
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * 支付成功后履约待支付商城订单
 */
export async function fulfillOrder(
  orderNo,
  { paymentOrderNo = null, shop = null, tx = null, onAfterCommit = null } = {}
) {
  const localAfterCommitHooks = [];
  const registerHook = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommitHooks.push(fn);
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr(`商城订单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
    if (
      order.status === SHOP_ORDER_STATUSES.FULFILLED ||
      order.status === SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
    ) {
      return { order, alreadyFulfilled: true };
    }
    if (order.status !== SHOP_ORDER_STATUSES.PENDING) {
      throw shopErr(`商城订单状态为 ${order.status}，无法履约`, 409, 'INVALID_ORDER_STATUS');
    }

    const [item] = await trx
      .select()
      .from(shopItems)
      .where(eq(shopItems.id, order.itemId))
      .limit(1);
    const snapshot = parseMetadata(order.itemSnapshot);
    const effectiveItem = item || {
      id: order.itemId,
      name: snapshot.name || `商品 #${order.itemId}`,
      type: snapshot.type || 'avatar_frame',
      durationDays: snapshot.durationDays ?? null,
      metadata: snapshot.metadata || null,
    };

    const fulfillmentMode = getFulfillmentModeByType(effectiveItem.type);
    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const isGift = order.orderType === 'gift';

    let userItem = null;
    let fulfillmentReceipt = null;
    let nextStatus = SHOP_ORDER_STATUSES.FULFILLED;
    let fulfilledAt = now;

    if (fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL) {
      nextStatus = SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT;
      fulfilledAt = null;
    } else if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
      const issued = await allocateCodesFromPool(trx, {
        itemId: effectiveItem.id,
        orderId: order.id,
        ownerUserId: recipientUserId,
        quantity: order.quantity,
        now,
      });
      fulfillmentReceipt = {
        codeCount: issued.length,
        codes: issued.map((c) => ({ code: c.code, secret: c.secret, note: c.note })),
      };
    } else {
      await trx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${recipientUserId}:${effectiveItem.id}`}))`
      );

      let existingItem = null;
      let hasActiveExisting = false;
      if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
        const [found] = await trx
          .select()
          .from(userItems)
          .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, effectiveItem.id)))
          .for('update')
          .limit(1);
        existingItem = found || null;
        hasActiveExisting = isItemRecordActive(existingItem, now);
      }

      const giftMetaStr = isGift
        ? JSON.stringify({
            fromUserId: order.buyerUserId,
            message: order.giftMessage || null,
            giftedAt: now.toISOString(),
          })
        : null;

      const granted = await grantInventoryAndFulfill(trx, {
        userId: order.buyerUserId,
        recipientUserId,
        item: effectiveItem,
        itemMeta: parseMetadata(effectiveItem.metadata),
        existingItem,
        hasActiveExisting,
        quantity: order.quantity,
        itemMetadataStr: giftMetaStr,
        orderNo: order.orderNo,
        buyerFormData: order.buyerFormData,
        source: isGift ? 'shop_gift' : 'shop_buy',
        shop,
        onAfterCommit: registerHook,
        now,
      });
      userItem = granted.userItem;
      fulfillmentReceipt = granted.fulfillmentReceipt;
    }

    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: nextStatus,
        paymentOrderNo: paymentOrderNo || order.paymentOrderNo,
        fulfillmentReceipt,
        fulfilledAt,
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    if (isGift && recipientUserId && order.buyerUserId) {
      registerHook(() =>
        sendGiftReceivedNotification({
          receiverId: recipientUserId,
          senderId: order.buyerUserId,
          itemId: effectiveItem.id,
          itemName: effectiveItem.name,
          giftMessage: order.giftMessage,
          itemType: effectiveItem.type,
          shop,
        })
      );
    }

    return { order: updatedOrder, item: userItem, alreadyFulfilled: false };
  };

  const result = tx ? await run(tx) : await db.transaction(run);
  if (!tx) {
    for (const hook of localAfterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        console.error('[商城] 履约提交后副作用执行失败:', err);
      }
    }
  }
  return result;
}

/**
 * 取消待支付商城订单并回补预扣的数字库存
 */
export async function cancelOrder(orderNo, { reason = null, tx = null } = {}) {
  const run = async (trx) => {
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) return { cancelled: false };
    if (order.status === SHOP_ORDER_STATUSES.CANCELLED) {
      return { cancelled: true, order, alreadyCancelled: true };
    }
    if (order.status !== SHOP_ORDER_STATUSES.PENDING) {
      return { cancelled: false, order };
    }

    const snapshot = parseMetadata(order.itemSnapshot);
    if (!isCodePoolItemType(snapshot.type)) {
      await trx
        .update(shopItems)
        .set({
          stock: sql`CASE WHEN ${shopItems.stock} IS NULL THEN NULL ELSE ${shopItems.stock} + ${order.quantity} END`,
        })
        .where(eq(shopItems.id, order.itemId));
    }

    const prevMeta = parseMetadata(order.metadata);
    const [updated] = await trx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.CANCELLED,
        idempotencyKey: null,
        metadata: JSON.stringify({
          ...prevMeta,
          cancelReason: reason || '支付取消或超时',
          cancelledAt: new Date().toISOString(),
        }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return { cancelled: true, order: updated, alreadyCancelled: false };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 清理超时孤儿 pending 订单，释放预扣库存
 */
export async function closeOrphanPendingOrders(olderThanMinutes = 45) {
  const cutoff = new Date(Date.now() - Math.max(5, olderThanMinutes) * 60 * 1000);
  const stale = await db
    .select({ orderNo: shopOrders.orderNo })
    .from(shopOrders)
    .where(and(eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING), lt(shopOrders.createdAt, cutoff)))
    .limit(100);

  let closedCount = 0;
  for (const row of stale) {
    try {
      const res = await cancelOrder(row.orderNo, { reason: '待支付订单超时自动释放库存' });
      if (res.cancelled && !res.alreadyCancelled) closedCount += 1;
    } catch {
      // 忽略单笔失败
    }
  }
  return closedCount;
}

/**
 * 退款订单（冲正账本、回收/重算商品权益、按需回补库存）
 */
export async function refundOrder(
  orderNo,
  {
    reason = '订单退款',
    ledger = null,
    shop = null,
    tx = null,
    force = false,
    restock = false,
    forbidExternalPayment = false,
    onAfterCommit = null,
  } = {}
) {
  const localAfterCommitHooks = [];
  const registerHook = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommitHooks.push(fn);
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr(`商城订单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
    if (order.status === SHOP_ORDER_STATUSES.REFUNDED) {
      return { order, alreadyRefunded: true };
    }

    if (order.paymentChannel === 'admin_grant') {
      throw shopErr('管理员免费发放记录不可发起资金退款', 400, 'ADMIN_GRANT_NOT_REFUNDABLE');
    }
    if (forbidExternalPayment && order.paymentChannel === 'external_payment') {
      throw shopErr(
        '该订单为微信/支付宝直购订单，请前往「支付管理」发起原路退款',
        400,
        'EXTERNAL_PAYMENT_REFUND_USE_PAYMENT_ADMIN'
      );
    }

    const refundableStatuses = [
      SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT,
      SHOP_ORDER_STATUSES.FULFILLED,
    ];
    if (!refundableStatuses.includes(order.status) && !force) {
      throw shopErr(`当前订单状态（${order.status}）不可退款`, 409, 'INVALID_ORDER_STATUS');
    }

    const snapshot = parseMetadata(order.itemSnapshot);
    const itemType = snapshot.type || 'avatar_frame';
    const fulfillmentMode = getFulfillmentModeByType(itemType);
    const recipientUserId = order.recipientUserId || order.buyerUserId;

    // 1. 回收/重算已发放权益
    if (order.status === SHOP_ORDER_STATUSES.FULFILLED) {
      if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
        await releaseOrderCodes(trx, { orderId: order.id, restock });
      } else if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY && recipientUserId) {
        await trx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${recipientUserId}:${order.itemId}`}))`
        );
        const [owned] = await trx
          .select()
          .from(userItems)
          .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
          .for('update')
          .limit(1);
        if (owned) {
          await recomputeNonConsumableUserItemOnRefund(trx, {
            owned,
            recipientUserId,
            itemId: order.itemId,
            excludeOrderId: order.id,
            now,
          });
        }
      } else if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT && recipientUserId) {
        const handler = shop?.getFulfillmentHandler?.(itemType);
        if (handler?.revoke) {
          const itemMeta = parseMetadata(snapshot.metadata);
          const remainingGrants = await listRemainingFulfilledGrants(trx, {
            recipientUserId,
            itemId: order.itemId,
            badgeId: itemType === 'badge' && itemMeta?.badgeId ? Number(itemMeta.badgeId) : null,
            excludeOrderId: order.id,
          });
          await handler.revoke({
            tx: trx,
            recipientUserId,
            itemMeta,
            order,
            remainingGrants,
            onAfterCommit: registerHook,
          });
        }
      }
    }

    // 2. 按需回补数字库存（实物待发货退款或显式 restock）
    if (
      !isCodePoolItemType(itemType) &&
      (restock || order.status === SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT)
    ) {
      await trx
        .update(shopItems)
        .set({
          stock: sql`CASE WHEN ${shopItems.stock} IS NULL THEN NULL ELSE ${shopItems.stock} + ${order.quantity} END`,
        })
        .where(eq(shopItems.id, order.itemId));
    }

    // 3. 站内余额原路冲正
    if (order.paymentChannel === 'ledger' && order.ledgerTransactionId) {
      if (!ledger?.reverse) {
        throw shopErr('账本系统未启用，无法执行站内余额退款', 400, 'LEDGER_DISABLED');
      }
      await ledger.reverse({
        originalTransactionId: order.ledgerTransactionId,
        reason,
        metadata: {
          orderNo: order.orderNo,
          referenceType: 'shop_order_refund',
        },
        tx: trx,
      });
    }

    const prevMeta = parseMetadata(order.metadata);
    const nextFulfillmentReceipt =
      fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && order.fulfillmentReceipt
        ? {
            ...order.fulfillmentReceipt,
            codes: [],
            codesRevokedAt: now.toISOString(),
            codesRestocked: Boolean(restock),
          }
        : order.fulfillmentReceipt;
    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.REFUNDED,
        refundedAt: now,
        fulfillmentReceipt: nextFulfillmentReceipt,
        metadata: JSON.stringify({ ...prevMeta, refundReason: reason }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    const notifyUserIds = [...new Set([order.buyerUserId, order.recipientUserId].filter(Boolean))];
    const itemNameForNotice = snapshot.name || `商品 #${order.itemId}`;
    for (const targetUid of notifyUserIds) {
      registerHook(() => {
        notificationService
          .send({
            userId: targetUid,
            type: 'shop_order_refunded',
            actionUrl: '/profile/items?tab=orders',
            message: `商城订单（${order.orderNo}，「${itemNameForNotice}」）已完成退款${reason ? `（原因：${reason}）` : ''}`,
            metadata: {
              orderNo: order.orderNo,
              itemName: itemNameForNotice,
              itemType,
              reason,
            },
          })
          .catch(() => {});
      });
    }

    return { order: updatedOrder, alreadyRefunded: false };
  };

  const result = tx ? await run(tx) : await db.transaction(run);
  if (!tx) {
    for (const hook of localAfterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        console.error('[商城] 退款提交后副作用执行失败:', err);
      }
    }
  }
  return result;
}

/**
 * 管理员发货 / 人工履约（awaiting_fulfillment -> fulfilled，或补充更新已发货物流信息）
 */
export async function shipOrder(
  orderNo,
  { carrier = '', trackingNo = '', remark = '', operatorUserId = null } = {}
) {
  const cleanCarrier = String(carrier || '').trim().slice(0, 60);
  const cleanTrackingNo = String(trackingNo || '').trim().slice(0, 100);
  const cleanRemark = String(remark || '').trim().slice(0, 300);

  if (!cleanCarrier && !cleanTrackingNo && !cleanRemark) {
    throw shopErr('请至少填写快递/渠道信息、物流单号或发奖备注之一', 400, 'SHIPPING_INFO_REQUIRED');
  }

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [order] = await tx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404, 'ORDER_NOT_FOUND');

    const snapshot = parseMetadata(order.itemSnapshot);
    const isAsyncOrder = getFulfillmentModeByType(snapshot.type) === FULFILLMENT_MODES.ASYNC_MANUAL;
    const isUpdateOnly = isAsyncOrder && order.status === SHOP_ORDER_STATUSES.FULFILLED && Boolean(order.shippedAt);

    if (order.status !== SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT && !isUpdateOnly) {
      throw shopErr(`当前订单状态（${order.status}）不可执行发货操作`, 400, 'INVALID_ORDER_STATUS');
    }

    const shippingInfo = {
      ...(order.shippingInfo || {}),
      carrier: cleanCarrier || null,
      trackingNo: cleanTrackingNo || null,
      remark: cleanRemark || null,
      shippedBy: operatorUserId,
      updatedAt: now.toISOString(),
    };

    const [updatedOrder] = await tx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.FULFILLED,
        shippingInfo,
        shippedAt: order.shippedAt || now,
        fulfilledAt: order.fulfilledAt || now,
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return {
      order: updatedOrder,
      isUpdateOnly,
      notifyTargetUserId: order.recipientUserId || order.buyerUserId,
      itemName: snapshot.name || `商品 #${order.itemId}`,
    };
  });

  if (!result.isUpdateOnly && result.notifyTargetUserId) {
    try {
      const trackHint = [result.order.shippingInfo?.carrier, result.order.shippingInfo?.trackingNo]
        .filter(Boolean)
        .join(' ');
      await notificationService.send({
        userId: result.notifyTargetUserId,
        type: 'shop_order_shipped',
        triggeredByUserId: operatorUserId || null,
        targetType: 'shop_order',
        targetId: result.order.id,
        actionUrl: '/profile/items?tab=orders',
        message: trackHint
          ? `您兑换的商品「${result.itemName}」已发货（${trackHint}）`
          : `您兑换的商品「${result.itemName}」已发货/发放，请前往订单查看详情`,
        metadata: {
          orderNo: result.order.orderNo,
          itemName: result.itemName,
          shippingInfo: result.order.shippingInfo,
        },
      });
    } catch (notifyError) {
      console.error('[商城] 发送发货通知失败:', notifyError);
    }
  }

  return {
    message: result.isUpdateOnly ? '物流/履约信息已更新' : '发货成功，订单已完成',
    order: result.order,
  };
}

/**
 * 管理员手动发放商城物品给指定用户（仅支持头像框与勋章）
 */
export async function adminGrantShopItem({
  operatorUserId,
  userId,
  itemId,
  durationDays = undefined,
  reason = '',
  shop = null,
}) {
  const normalizedReason = reason ? String(reason).trim().slice(0, 200) : null;
  const parsedDurationDaysOverride =
    durationDays === undefined ? undefined : normalizeDurationDays(durationDays);
  const afterCommitHooks = [];

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [[targetUser], [item]] = await Promise.all([
      tx
        .select({ id: users.id, username: users.username, name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
      tx.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1),
    ]);

    if (!targetUser) throw shopErr('目标用户不存在', 404, 'USER_NOT_FOUND');
    if (!item) throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
    if (!isSingleOwnItemType(item.type)) {
      throw shopErr('手动发放仅支持头像框与勋章类商品', 400, 'GRANT_UNSUPPORTED_MODE');
    }

    const fulfillmentMode = getFulfillmentModeByType(item.type);
    const effectiveDurationDays =
      parsedDurationDaysOverride === undefined ? (item.durationDays ?? null) : parsedDurationDaysOverride;
    const itemMeta = parseMetadata(item.metadata);
    const handler = shop?.getFulfillmentHandler?.(item.type);

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${userId}:${item.id}`}))`);

    const orderNo = generateOrderNo();
    let existingItem = null;
    let hasActiveExisting = false;

    if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
      const [found] = await tx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, userId), eq(userItems.itemId, item.id)))
        .for('update')
        .limit(1);
      existingItem = found || null;
      hasActiveExisting = isItemRecordActive(existingItem, now);
      if (hasActiveExisting && !existingItem.expiresAt) {
        throw shopErr(`该用户已永久拥有「${item.name}」`, 400, 'ITEM_ALREADY_OWNED');
      }
    } else if (handler?.validateBeforeOrder) {
      await handler.validateBeforeOrder({
        tx,
        userId: operatorUserId || userId,
        recipientUserId: userId,
        item,
        itemMeta,
        quantity: 1,
        source: 'admin_grant',
      });
    }

    const grantMeta = JSON.stringify({
      grantedByAdmin: true,
      operatorUserId: operatorUserId || null,
      reason: normalizedReason,
      grantedAt: now.toISOString(),
    });

    const { userItem, fulfillmentReceipt } = await grantInventoryAndFulfill(tx, {
      userId: operatorUserId || userId,
      recipientUserId: userId,
      item,
      itemMeta,
      existingItem,
      hasActiveExisting,
      quantity: 1,
      durationDaysOverride: effectiveDurationDays,
      itemMetadataStr: grantMeta,
      orderNo,
      reason: normalizedReason || '管理员手动发放',
      source: 'admin_grant',
      shop,
      onAfterCommit: (fn) => {
        if (typeof fn === 'function') afterCommitHooks.push(fn);
      },
      now,
    });

    const [order] = await tx
      .insert(shopOrders)
      .values({
        orderNo,
        buyerUserId: operatorUserId || userId,
        recipientUserId: userId,
        orderType: 'admin_grant',
        itemId: item.id,
        itemSnapshot: buildItemSnapshot(item),
        quantity: 1,
        unitPrice: 0,
        totalAmount: 0,
        currencyCode: item.currencyCode,
        paymentChannel: 'admin_grant',
        settledCurrency: 'FREE',
        settledUnitAmount: 0,
        settledTotalAmount: 0,
        status: SHOP_ORDER_STATUSES.FULFILLED,
        giftMessage: normalizedReason,
        fulfillmentReceipt,
        fulfilledAt: now,
        metadata: JSON.stringify({
          operatorUserId: operatorUserId || null,
          reason: normalizedReason || '管理员手动发放',
          durationDays: effectiveDurationDays,
        }),
      })
      .returning();

    return { order, userItem, item, effectiveDurationDays, targetUser };
  });

  for (const hook of afterCommitHooks) {
    try {
      await hook();
    } catch (err) {
      console.error('[商城] 管理员发放提交后副作用执行失败:', err);
    }
  }

  const actionUrl = resolveShopItemActionUrl(result.item.type, shop);
  const durationLabel = result.effectiveDurationDays
    ? `（有效期 ${result.effectiveDurationDays} 天）`
    : '（永久有效）';

  notificationService
    .send({
      userId,
      type: 'shop_item_granted',
      triggeredByUserId: operatorUserId || null,
      targetType: 'item',
      targetId: result.item.id,
      actionUrl,
      message: `管理员向你发放了「${result.item.name}」${durationLabel}`,
      metadata: {
        itemId: result.item.id,
        itemName: result.item.name,
        itemType: result.item.type,
        durationDays: result.effectiveDurationDays,
        reason: normalizedReason,
      },
    })
    .catch((err) => console.error('[商城] 发送发放通知失败:', err));

  return {
    message: `已向 ${result.targetUser.name || result.targetUser.username} 发放「${result.item.name}」`,
    order: result.order,
    item: result.userItem,
  };
}

/**
 * 惰性清理用户针对指定商品已超时的 pending 订单（避免 15 分钟二维码过期后被 2 小时定时清理锁死）
 */
export async function cleanupStalePendingShopOrders(
  { recipientUserId, itemId, payment = null } = {}
) {
  if (!recipientUserId || !itemId) return;
  const pendingRows = await db
    .select({
      orderNo: shopOrders.orderNo,
      paymentOrderNo: shopOrders.paymentOrderNo,
      createdAt: shopOrders.createdAt,
    })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.recipientUserId, recipientUserId),
        eq(shopOrders.itemId, itemId),
        eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)
      )
    )
    .limit(5);

  if (pendingRows.length === 0) return;

  const fallbackCutoff = Date.now() - 15 * 60 * 1000;
  for (const row of pendingRows) {
    try {
      if (row.paymentOrderNo && payment?.expirePendingOrderIfStale) {
        const res = await payment.expirePendingOrderIfStale(row.paymentOrderNo);
        if (res.expired) {
          await cancelOrder(row.orderNo, { reason: '待支付订单已超时自动关闭' });
        }
      } else if (new Date(row.createdAt).getTime() <= fallbackCutoff) {
        await cancelOrder(row.orderNo, { reason: '待支付订单已超时自动关闭' });
      }
    } catch {
      // 忽略单笔异常
    }
  }
}

/**
 * 管理员单笔撤回商城手动发放（admin_grant）记录，并基于剩余有效订单精确重算用户道具/勋章有效期
 */
export async function adminRevokeShopGrant(
  orderNo,
  { operatorUserId = null, reason = '管理员撤回手动发放', shop = null } = {}
) {
  const cleanReason = String(reason || '').trim().slice(0, 200) || '管理员撤回手动发放';
  const afterCommitHooks = [];

  const result = await db.transaction(async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404, 'ORDER_NOT_FOUND');
    if (order.paymentChannel !== 'admin_grant' && order.orderType !== 'admin_grant') {
      throw shopErr('仅后台手动发放的记录支持撤回，付费订单请执行退款', 400, 'NOT_ADMIN_GRANT');
    }
    if (order.status === SHOP_ORDER_STATUSES.CANCELLED) {
      return { order, alreadyRevoked: true };
    }
    if (order.status !== SHOP_ORDER_STATUSES.FULFILLED) {
      throw shopErr(`当前记录状态（${order.status}）无法撤回`, 409, 'INVALID_ORDER_STATUS');
    }

    const snapshot = parseMetadata(order.itemSnapshot);
    const itemType = snapshot.type || 'avatar_frame';
    const fulfillmentMode = getFulfillmentModeByType(itemType);
    const recipientUserId = order.recipientUserId || order.buyerUserId;

    if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY && recipientUserId) {
      await trx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${recipientUserId}:${order.itemId}`}))`
      );
      const [owned] = await trx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
        .for('update')
        .limit(1);
      if (owned) {
        await recomputeNonConsumableUserItemOnRefund(trx, {
          owned,
          recipientUserId,
          itemId: order.itemId,
          excludeOrderId: order.id,
          now,
        });
      }
    } else if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT && recipientUserId) {
      const handler = shop?.getFulfillmentHandler?.(itemType);
      if (handler?.revoke) {
        const itemMeta = parseMetadata(snapshot.metadata);
        const remainingGrants = await listRemainingFulfilledGrants(trx, {
          recipientUserId,
          itemId: order.itemId,
          badgeId: itemType === 'badge' && itemMeta?.badgeId ? Number(itemMeta.badgeId) : null,
          excludeOrderId: order.id,
        });
        await handler.revoke({
          tx: trx,
          recipientUserId,
          itemMeta,
          order,
          remainingGrants,
          onAfterCommit: (fn) => {
            if (typeof fn === 'function') afterCommitHooks.push(fn);
          },
        });
      }
    }

    const prevMeta = parseMetadata(order.metadata);
    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.CANCELLED,
        metadata: JSON.stringify({
          ...prevMeta,
          revokedAt: now.toISOString(),
          revokedBy: operatorUserId || null,
          revokeReason: cleanReason,
        }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return {
      order: updatedOrder,
      alreadyRevoked: false,
      recipientUserId,
      itemName: snapshot.name || `商品 #${order.itemId}`,
      itemType,
    };
  });

  for (const hook of afterCommitHooks) {
    try {
      await hook();
    } catch (err) {
      console.error('[商城] 撤回手动发放提交后副作用执行失败:', err);
    }
  }

  if (!result.alreadyRevoked && result.recipientUserId) {
    notificationService
      .send({
        userId: result.recipientUserId,
        type: 'shop_grant_revoked',
        actionUrl: '/profile/items?tab=orders',
        message: `管理员已撤回为您发放的「${result.itemName}」（原因：${cleanReason}）`,
        metadata: {
          orderNo: result.order.orderNo,
          itemName: result.itemName,
          itemType: result.itemType,
          reason: cleanReason,
        },
      })
      .catch(() => {});
  }

  return {
    message: result.alreadyRevoked ? '该发放记录已撤回' : '已撤回该笔手动发放并重算用户权益',
    order: result.order,
    alreadyRevoked: result.alreadyRevoked,
  };
}
