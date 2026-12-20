import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { shopItems, shopOrders, userItems, shopOrderDeliverables } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { eq, ne, and, or, gte, lt, desc, asc, sql, count, inArray } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import { FULFILLMENT_MODES, STOCK_MODES, SHOP_ORDER_STATUSES } from '../constants.js';
import {
  lockAndAssertCodePoolAvailable,
  allocateCodesFromPool,
  revokeOrderDeliverables,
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

/**
 * 发送礼物通知（事务提交后执行，失败仅记录日志）
 */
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
 * 站内余额统一下单链路（合并 buyItem 与 giftItem 85% 重复逻辑）
 * 幂等检查位于咨询锁内部并兜底 PG 23505，去重返回补齐 deliverables。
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

  const scopedIdempotencyKey = scopeIdempotencyKey(buyerId, idempotencyKey);
  const afterCommitHooks = [];

  const loadDeduplicatedResult = async (trx, existingOrder) => {
    const [existingItem] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, recipientId), eq(userItems.itemId, existingOrder.itemId)))
      .limit(1);

    let deliverables = [];
    if (existingOrder.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
      deliverables = await trx
        .select()
        .from(shopOrderDeliverables)
        .where(eq(shopOrderDeliverables.orderId, existingOrder.id))
        .orderBy(asc(shopOrderDeliverables.id));
    }

    return {
      message: isGift ? '赠送成功' : '购买成功',
      order: existingOrder,
      item: existingItem || null,
      deliverables,
      deduplicated: true,
    };
  };

  let txResult;
  try {
    txResult = await db.transaction(async (tx) => {
      const now = new Date();

      const [item] = await tx.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
      const { sanitizedBuyerForm } = validateItemPurchasable(item, {
        orderType,
        paymentChannel: 'ledger',
        quantity,
        buyerFormData,
        now,
      });

      let sender = null;
      if (isGift) {
        const [[receiver], [foundSender]] = await Promise.all([
          tx.select({ id: users.id }).from(users).where(eq(users.id, recipientId)).limit(1),
          tx
            .select({ id: users.id, username: users.username, name: users.name })
            .from(users)
            .where(eq(users.id, buyerId))
            .limit(1),
        ]);
        if (!receiver) throw shopErr('接收用户不存在', 404, 'RECEIVER_NOT_FOUND');
        sender = foundSender || null;
      }

      // 先加买家/受赠人确定顺序咨询锁，再检查幂等键（消除并发相同 idempotencyKey 撞 23505）
      const { existingItem, hasActiveExisting } = await lockAndCheckPurchaseQuota(tx, {
        buyerUserId: buyerId,
        recipientUserId: recipientId,
        item,
        quantity,
        orderType,
        now,
      });

      if (scopedIdempotencyKey) {
        const [existingOrder] = await tx
          .select()
          .from(shopOrders)
          .where(
            and(
              eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
              eq(shopOrders.buyerUserId, buyerId)
            )
          )
          .limit(1);
        if (existingOrder) {
          return await loadDeduplicatedResult(tx, existingOrder);
        }
      }

      const itemMeta = parseMetadata(item.metadata);
      const handler = shop?.getFulfillmentHandler?.(item.type);
      const source = isGift ? 'shop_gift' : 'shop_buy';

      if (handler?.validateBeforeOrder) {
        await handler.validateBeforeOrder({
          tx,
          userId: buyerId,
          recipientUserId: recipientId,
          item,
          itemMeta,
          quantity,
          buyerFormData: sanitizedBuyerForm,
          source,
        });
      }

      const stockMode = item.stockMode || STOCK_MODES.COUNTER;
      const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;

      if (stockMode === STOCK_MODES.CODE_POOL) {
        await lockAndAssertCodePoolAvailable(tx, item.id, quantity);
      }

      const orderNo = generateOrderNo();
      const unitPrice = Number(item.price || 0);
      const totalPrice = unitPrice * quantity;
      let ledgerTxId = null;

      if (totalPrice > 0) {
        try {
          const txRecord = await ledger.deduct({
            userId: buyerId,
            amount: totalPrice,
            currencyCode: item.currencyCode,
            type: isGift ? 'gift_sent' : 'buy_item',
            referenceType: 'shop_order',
            referenceId: orderNo,
            description: isGift
              ? `赠送商品: ${item.name}${quantity > 1 ? ` x${quantity}` : ''}`
              : `购买商品: ${item.name}${quantity > 1 ? ` x${quantity}` : ''}`,
            metadata: {
              itemId: item.id,
              itemName: item.name,
              quantity,
              orderNo,
              ...(isGift ? { receiverId: recipientId } : {}),
            },
            tx,
          });
          ledgerTxId = txRecord?.id ?? null;
        } catch (error) {
          await rethrowLedgerError(error, { ledger, currencyCode: item.currencyCode, totalPrice });
        }
      } else {
        const active = await ledger.isCurrencyActive(item.currencyCode);
        if (!active) {
          throw shopErr('该商品所使用的货币暂未启用', 403, 'CURRENCY_INACTIVE');
        }
      }

      if (stockMode !== STOCK_MODES.CODE_POOL && item.stock !== null) {
        const [decremented] = await tx
          .update(shopItems)
          .set({ stock: sql`${shopItems.stock} - ${quantity}` })
          .where(and(eq(shopItems.id, item.id), gte(shopItems.stock, quantity)))
          .returning({ id: shopItems.id });
        if (!decremented) {
          throw shopErr('商品库存不足', 400, 'OUT_OF_STOCK');
        }
      }

      const giftMeta = isGift
        ? JSON.stringify({
            fromUserId: buyerId,
            fromUsername: sender?.username || null,
            fromName: sender?.name || null,
            message: giftMessage || null,
            giftedAt: now.toISOString(),
          })
        : null;

      let { userItem, fulfillmentReceipt } = await grantInventoryAndFulfill(tx, {
        userId: buyerId,
        recipientUserId: recipientId,
        item,
        itemMeta,
        existingItem,
        hasActiveExisting,
        quantity,
        itemMetadataStr: giftMeta,
        orderNo,
        buyerFormData: sanitizedBuyerForm,
        source,
        shop,
        onAfterCommit: (fn) => {
          if (typeof fn === 'function') afterCommitHooks.push(fn);
        },
        now,
      });

      const isAsyncManual = fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
      const orderStatus = isAsyncManual
        ? SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
        : SHOP_ORDER_STATUSES.FULFILLED;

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
          unitPrice,
          totalAmount: totalPrice,
          currencyCode: item.currencyCode,
          fulfillmentMode,
          paymentChannel: 'ledger',
          settledCurrency: item.currencyCode,
          settledUnitAmount: unitPrice,
          settledTotalAmount: totalPrice,
          ledgerTransactionId: ledgerTxId,
          idempotencyKey: scopedIdempotencyKey,
          status: orderStatus,
          giftMessage: isGift ? (giftMessage || null) : null,
          buyerFormData: sanitizedBuyerForm,
          fulfillmentReceipt,
          ...(isAsyncManual ? {} : { fulfilledAt: now }),
        })
        .returning();

      let deliverables = [];
      if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && stockMode === STOCK_MODES.CODE_POOL) {
        deliverables = await allocateCodesFromPool(tx, {
          itemId: item.id,
          quantity,
          orderId: order.id,
          ownerUserId: recipientId,
          usageGuide: itemMeta.usageGuide || null,
        });
        fulfillmentReceipt = {
          ...(fulfillmentReceipt || {}),
          deliverableCount: deliverables.length,
          deliverableIds: deliverables.map((d) => d.id),
        };
        await tx
          .update(shopOrders)
          .set({ fulfillmentReceipt })
          .where(eq(shopOrders.id, order.id));
        order.fulfillmentReceipt = fulfillmentReceipt;
      }

      return {
        message: isGift
          ? '赠送成功'
          : isAsyncManual
            ? '下单成功，请等待管理员发货'
            : '购买成功',
        order,
        item: userItem,
        deliverables,
        deduplicated: false,
        giftNotifyPayload: isGift
          ? {
              receiverId: recipientId,
              senderId: buyerId,
              itemId: item.id,
              itemName: item.name,
              itemType: item.type,
              giftMessage: giftMessage || null,
            }
          : null,
      };
    });
  } catch (error) {
    // 兜底处理并发相同幂等键竞争 PG 23505
    if (scopedIdempotencyKey && (error?.code === '23505' || error?.cause?.code === '23505')) {
      const [existingOrder] = await db
        .select()
        .from(shopOrders)
        .where(
          and(
            eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
            eq(shopOrders.buyerUserId, buyerId)
          )
        )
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

  if (txResult.giftNotifyPayload && !txResult.deduplicated) {
    await sendGiftReceivedNotification({ ...txResult.giftNotifyPayload, shop });
  }

  const { giftNotifyPayload, ...publicResult } = txResult;
  return publicResult;
}

/**
 * 购买商品（站内货币结算）
 */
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

/**
 * 赠送商品（站内货币结算）
 */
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
 * 查询商城订单列表（普通用户 scope=mine 不混入管理员以操作人身份发放给他人的 admin_grant 订单）
 */
export async function getShopOrders({
  userId = null,
  status = null,
  fulfillmentMode = null,
  page = 1,
  limit = 20,
  isAdmin = false,
} = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];

  if (userId) {
    if (isAdmin) {
      conditions.push(or(eq(shopOrders.buyerUserId, userId), eq(shopOrders.recipientUserId, userId)));
    } else {
      // 普通用户视角：admin_grant 仅展示自己作为接收人的记录，避免污染管理员本人的「我的订单」
      conditions.push(
        or(
          eq(shopOrders.recipientUserId, userId),
          and(eq(shopOrders.buyerUserId, userId), ne(shopOrders.paymentChannel, 'admin_grant'))
        )
      );
    }
  }
  if (status) conditions.push(eq(shopOrders.status, status));
  if (fulfillmentMode) conditions.push(eq(shopOrders.fulfillmentMode, fulfillmentMode));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ count: total }]] = await Promise.all([
    db
      .select()
      .from(shopOrders)
      .where(whereClause)
      .orderBy(desc(shopOrders.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(shopOrders).where(whereClause),
  ]);

  const userIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.buyerUserId, r.recipientUserId])
        .filter((id) => id !== null && id !== undefined)
    ),
  ];
  const currencyCodes = [
    ...new Set(
      rows
        .flatMap((r) => [r.currencyCode, r.settledCurrency])
        .filter((c) => Boolean(c) && c !== 'CNY' && c !== 'FREE')
    ),
  ];

  const orderIds = rows.map((r) => r.id);
  const [userRows, currencyRows, deliverableCountRows] = await Promise.all([
    userIds.length > 0
      ? db
          .select({ id: users.id, username: users.username, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      : [],
    currencyCodes.length > 0
      ? db
          .select({
            code: sysCurrencies.code,
            name: sysCurrencies.name,
            symbol: sysCurrencies.symbol,
            precision: sysCurrencies.precision,
          })
          .from(sysCurrencies)
          .where(inArray(sysCurrencies.code, currencyCodes))
      : [],
    orderIds.length > 0
      ? db
          .select({
            orderId: shopOrderDeliverables.orderId,
            count: count(),
          })
          .from(shopOrderDeliverables)
          .where(inArray(shopOrderDeliverables.orderId, orderIds))
          .groupBy(shopOrderDeliverables.orderId)
      : [],
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const currencyMap = new Map(currencyRows.map((c) => [c.code, c]));
  const deliverableCountMap = new Map(
    deliverableCountRows.map((r) => [r.orderId, Number(r.count || 0)])
  );

  const items = rows.map((row) => {
    const snapshot = parseMetadata(row.itemSnapshot);
    const buyer = row.buyerUserId ? userMap.get(row.buyerUserId) : null;
    const recipient = row.recipientUserId ? userMap.get(row.recipientUserId) : null;
    const curr = currencyMap.get(row.currencyCode);
    const effectiveSettledCurrency = row.settledCurrency || row.currencyCode;
    const isFiatSettled = effectiveSettledCurrency === 'CNY';
    const settledCurrMeta = isFiatSettled
      ? { name: '人民币', symbol: '¥', precision: 2 }
      : currencyMap.get(effectiveSettledCurrency) || curr;

    return {
      ...row,
      itemName: snapshot.name || `商品 #${row.itemId}`,
      itemType: snapshot.type || 'custom',
      itemCategory: snapshot.category || 'general',
      itemImageUrl: snapshot.imageUrl || null,
      fulfillmentMode:
        row.fulfillmentMode || snapshot.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
      deliverableCount: deliverableCountMap.get(row.id) || 0,
      settledCurrency: effectiveSettledCurrency,
      settledUnitAmount: row.settledUnitAmount ?? row.unitPrice,
      settledTotalAmount: row.settledTotalAmount ?? row.totalAmount,
      settledCurrencyName: settledCurrMeta?.name || effectiveSettledCurrency,
      settledCurrencySymbol: settledCurrMeta?.symbol || '',
      settledCurrencyPrecision: settledCurrMeta?.precision ?? 0,
      buyerUsername: buyer?.username || null,
      buyerName: buyer?.name || null,
      recipientUsername: recipient?.username || null,
      recipientName: recipient?.name || null,
      currencyName: curr?.name || row.currencyCode,
      currencySymbol: curr?.symbol || '',
      currencyPrecision: curr?.precision ?? 0,
    };
  });

  return { items, total: Number(total), page, limit };
}

/**
 * 创建待支付商城订单（外部支付直购：预扣库存 + 落 pending 订单快照）
 */
export async function createPendingOrder({
  buyerUserId,
  recipientUserId,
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
  tx = null,
}) {
  const targetRecipientId = recipientUserId || buyerUserId;
  const orderType = targetRecipientId !== buyerUserId ? 'gift' : 'purchase';
  quantity = Math.max(1, Math.floor(Number(quantity) || 1));
  const scopedIdempotencyKey = scopeIdempotencyKey(buyerUserId, idempotencyKey);

  const run = async (trx) => {
    const now = new Date();
    const [item] = await trx.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);

    const { sanitizedBuyerForm } = validateItemPurchasable(item, {
      orderType,
      paymentChannel,
      quantity,
      buyerFormData,
      now,
    });

    if (orderType === 'gift') {
      const [receiver] = await trx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetRecipientId))
        .limit(1);
      if (!receiver) throw shopErr('接收用户不存在', 404);
    }

    await lockAndCheckPurchaseQuota(trx, {
      buyerUserId,
      recipientUserId: targetRecipientId,
      item,
      quantity,
      orderType,
      now,
    });

    if (scopedIdempotencyKey) {
      const [existing] = await trx
        .select()
        .from(shopOrders)
        .where(
          and(
            eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
            eq(shopOrders.buyerUserId, buyerUserId)
          )
        )
        .limit(1);
      if (existing) return existing;
    }

    const itemMeta = parseMetadata(item.metadata);
    const handler = shop?.getFulfillmentHandler?.(item.type);
    if (handler?.validateBeforeOrder) {
      await handler.validateBeforeOrder({
        tx: trx,
        userId: buyerUserId,
        recipientUserId: targetRecipientId,
        item,
        itemMeta,
        quantity,
        buyerFormData: sanitizedBuyerForm,
        source: orderType === 'gift' ? 'shop_gift' : 'shop_buy',
      });
    }

    const stockMode = item.stockMode || STOCK_MODES.COUNTER;
    if (stockMode === STOCK_MODES.CODE_POOL) {
      await lockAndAssertCodePoolAvailable(trx, item.id, quantity);
    } else if (item.stock !== null) {
      const [reserved] = await trx
        .update(shopItems)
        .set({ stock: sql`${shopItems.stock} - ${quantity}` })
        .where(and(eq(shopItems.id, itemId), gte(shopItems.stock, quantity)))
        .returning({ id: shopItems.id });
      if (!reserved) throw shopErr('商品库存不足', 400);
    }

    const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
    const unitPrice = Number(item.price || 0);
    const totalAmount = unitPrice * quantity;
    const effectiveSettledCurrency = settledCurrency || item.currencyCode;
    const effectiveSettledUnit = settledUnitAmount !== null ? Number(settledUnitAmount) : unitPrice;
    const effectiveSettledTotal =
      settledTotalAmount !== null ? Number(settledTotalAmount) : effectiveSettledUnit * quantity;

    const [order] = await trx
      .insert(shopOrders)
      .values({
        orderNo: generateOrderNo(),
        buyerUserId,
        recipientUserId: targetRecipientId,
        orderType,
        itemId: item.id,
        itemSnapshot: buildItemSnapshot(item),
        quantity,
        unitPrice,
        totalAmount,
        currencyCode: item.currencyCode,
        fulfillmentMode,
        paymentChannel,
        settledCurrency: effectiveSettledCurrency,
        settledUnitAmount: effectiveSettledUnit,
        settledTotalAmount: effectiveSettledTotal,
        paymentOrderNo,
        idempotencyKey: scopedIdempotencyKey,
        status: SHOP_ORDER_STATUSES.PENDING,
        giftMessage: giftMessage || null,
        buyerFormData: sanitizedBuyerForm,
      })
      .returning();

    return order;
  };

  try {
    return tx ? await run(tx) : await db.transaction(run);
  } catch (error) {
    if (scopedIdempotencyKey && (error?.code === '23505' || error?.cause?.code === '23505')) {
      const [existing] = await db
        .select()
        .from(shopOrders)
        .where(
          and(
            eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
            eq(shopOrders.buyerUserId, buyerUserId)
          )
        )
        .limit(1);
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * 履约待支付商城订单（外部支付成功 Webhook 同一 tx 内调用，幂等安全）
 * - 加 shop_own 咨询锁避免与并发购买/发放冲突
 * - 优先使用下单时锁定的 itemSnapshot 履约，避免支付期间后台改配置影响已付款订单
 * - 外部支付已收款场景遇极端缺码/履约异常时落为 awaiting_fulfillment + needsManualReview，绝不回滚支付回调
 */
export async function fulfillOrder(
  orderNo,
  { tx = null, paymentOrderNo = null, shop = null, onAfterCommit = null } = {}
) {
  const localAfterCommitHooks = [];
  const registerAfterCommit = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') {
      onAfterCommit(fn);
    } else {
      localAfterCommitHooks.push(fn);
    }
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404);
    if (
      order.status === SHOP_ORDER_STATUSES.FULFILLED ||
      order.status === SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT ||
      order.status === SHOP_ORDER_STATUSES.SHIPPED
    ) {
      return { order, deduplicated: true };
    }
    if (order.status !== SHOP_ORDER_STATUSES.PENDING) {
      throw shopErr(`订单状态 '${order.status}' 不允许履约`, 400);
    }

    const [liveItem] = await trx
      .select()
      .from(shopItems)
      .where(eq(shopItems.id, order.itemId))
      .limit(1);

    const snapshot = parseMetadata(order.itemSnapshot);
    if (!liveItem && !snapshot?.id) {
      throw shopErr('商品定义不存在', 404);
    }

    // 以成交快照为准，缺失字段回退实时商品
    const effectiveItem = {
      ...(liveItem || {}),
      id: order.itemId,
      name: snapshot.name || liveItem?.name || `商品 #${order.itemId}`,
      type: snapshot.type || liveItem?.type || 'custom',
      fulfillmentMode:
        order.fulfillmentMode ||
        snapshot.fulfillmentMode ||
        liveItem?.fulfillmentMode ||
        FULFILLMENT_MODES.INSTANT_INVENTORY,
      stockMode: snapshot.stockMode || liveItem?.stockMode || STOCK_MODES.COUNTER,
      consumeType: snapshot.consumeType || liveItem?.consumeType || 'non_consumable',
      durationDays:
        snapshot.durationDays !== undefined ? snapshot.durationDays : (liveItem?.durationDays ?? null),
      metadata: snapshot.metadata !== undefined ? snapshot.metadata : (liveItem?.metadata ?? null),
    };

    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const fulfillmentMode = effectiveItem.fulfillmentMode;
    const itemMeta = parseMetadata(effectiveItem.metadata);

    // 补齐接收人维度咨询锁，杜绝与并发 buyItem / adminGrant 撞 user_items 唯一键
    await trx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${recipientUserId}:${order.itemId}`}))`
    );

    const isExternalPaymentTx = Boolean(tx && order.paymentChannel === 'external_payment');

    let userItem = null;
    let fulfillmentReceipt = null;
    let manualReviewFallback = false;

    try {
      let existingItem = null;
      let hasActiveExisting = false;
      let giftMeta = null;

      if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
        const [foundExisting] = await trx
          .select()
          .from(userItems)
          .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
          .for('update')
          .limit(1);
        existingItem = foundExisting || null;
        hasActiveExisting = isItemRecordActive(existingItem, now);

        if (order.orderType === 'gift') {
          const [sender] = order.buyerUserId
            ? await trx
                .select({ username: users.username, name: users.name })
                .from(users)
                .where(eq(users.id, order.buyerUserId))
                .limit(1)
            : [null];
          giftMeta = JSON.stringify({
            fromUserId: order.buyerUserId,
            fromUsername: sender?.username || null,
            fromName: sender?.name || null,
            message: order.giftMessage || null,
            giftedAt: now.toISOString(),
          });
        }
      }

      const granted = await grantInventoryAndFulfill(trx, {
        userId: order.buyerUserId,
        recipientUserId,
        item: effectiveItem,
        itemMeta,
        existingItem,
        hasActiveExisting,
        quantity: order.quantity,
        itemMetadataStr: giftMeta,
        orderNo: order.orderNo,
        buyerFormData: order.buyerFormData || null,
        source: order.orderType === 'gift' ? 'shop_gift' : 'shop_buy',
        shop,
        onAfterCommit: registerAfterCommit,
        now,
      });
      userItem = granted.userItem;
      fulfillmentReceipt = granted.fulfillmentReceipt;

      if (
        fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY &&
        effectiveItem.stockMode === STOCK_MODES.CODE_POOL
      ) {
        const deliverables = await allocateCodesFromPool(trx, {
          itemId: effectiveItem.id,
          quantity: order.quantity,
          orderId: order.id,
          ownerUserId: recipientUserId,
          usageGuide: itemMeta.usageGuide || null,
        });
        fulfillmentReceipt = {
          ...(fulfillmentReceipt || {}),
          deliverableCount: deliverables.length,
          deliverableIds: deliverables.map((d) => d.id),
        };
      }
    } catch (fulfillError) {
      if (!isExternalPaymentTx) {
        throw fulfillError;
      }
      // 外部法币支付已实收资金：绝不回滚支付回调事务，落为待人工处理并记录原因
      console.error(
        `[商城] 外部支付订单 ${order.orderNo} 自动履约失败，已转待人工处理:`,
        fulfillError
      );
      manualReviewFallback = true;
      fulfillmentReceipt = {
        ...(fulfillmentReceipt || {}),
        needsManualReview: true,
        fulfillErrorCode: fulfillError?.code || 'FULFILL_FAILED',
        fulfillErrorMessage: fulfillError?.message || '自动履约异常，需管理员人工补发或退款',
        failedAt: now.toISOString(),
      };
    }

    const isAsyncManual = fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
    const nextStatus =
      isAsyncManual || manualReviewFallback
        ? SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
        : SHOP_ORDER_STATUSES.FULFILLED;

    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: nextStatus,
        ...(fulfillmentReceipt ? { fulfillmentReceipt } : {}),
        ...(nextStatus === SHOP_ORDER_STATUSES.FULFILLED ? { fulfilledAt: now } : {}),
        ...(paymentOrderNo ? { paymentOrderNo } : {}),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    if (
      !manualReviewFallback &&
      order.orderType === 'gift' &&
      recipientUserId !== order.buyerUserId
    ) {
      registerAfterCommit(() =>
        sendGiftReceivedNotification({
          receiverId: recipientUserId,
          senderId: order.buyerUserId,
          itemId: effectiveItem.id,
          itemName: effectiveItem.name,
          itemType: effectiveItem.type,
          giftMessage: order.giftMessage || null,
          shop,
        })
      );
    }

    return { order: updatedOrder, item: userItem, deduplicated: false };
  };

  const result = tx ? await run(tx) : await db.transaction(run);

  // 若为自建事务，在事务真正提交后执行副作用（外部 tx 由 paymentService.confirmOrderPaid 提交后统一触发）
  if (!tx) {
    for (const hook of localAfterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        console.error('[商城] 履约提交后副作用执行失败:', err);
      }
    }
  }

  return {
    order: result.order,
    ...(result.item ? { item: result.item } : {}),
    ...(result.deduplicated ? { deduplicated: true } : {}),
  };
}

/**
 * 取消待支付商城订单并归还预扣库存（清空 idempotencyKey 避免失败后重放同一幂等键被永久锁死）
 */
export async function cancelOrder(orderNo, { tx = null, reason = null } = {}) {
  const run = async (trx) => {
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404);
    if (order.status === SHOP_ORDER_STATUSES.CANCELLED) return { order, deduplicated: true };
    if (order.status !== SHOP_ORDER_STATUSES.PENDING) {
      throw shopErr(`订单状态 '${order.status}' 无法取消`, 400);
    }

    await trx
      .update(shopItems)
      .set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
      .where(
        and(
          eq(shopItems.id, order.itemId),
          ne(shopItems.stockMode, STOCK_MODES.CODE_POOL),
          sql`${shopItems.stock} IS NOT NULL`
        )
      );

    const meta = parseMetadata(order.metadata);
    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.CANCELLED,
        idempotencyKey: null,
        metadata: JSON.stringify({ ...meta, ...(reason ? { cancelReason: reason } : {}) }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return { order: updatedOrder };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 定时清理超期未支付的孤儿 pending 商城订单（兜底进程崩溃于 shopOrders 与 paymentOrders 建单间隙）
 */
export async function closeOrphanPendingOrders(expireMinutes = 45) {
  const cutoff = new Date(Date.now() - expireMinutes * 60 * 1000);
  const expiredOrders = await db
    .select({ orderNo: shopOrders.orderNo })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING),
        lt(shopOrders.createdAt, cutoff)
      )
    )
    .limit(100);

  let closed = 0;
  for (const row of expiredOrders) {
    try {
      const res = await cancelOrder(row.orderNo, { reason: '待支付订单超时自动释放' });
      if (!res.deduplicated) closed += 1;
    } catch (err) {
      console.error(`[商城] 清理超时待支付订单 ${row.orderNo} 失败:`, err);
    }
  }
  return closed;
}

/**
 * 退款商城订单（非消耗品限时/永久采用基于剩余有效订单精确重算，杜绝多单跨期退款算错）
 */
export async function refundOrder(
  orderNo,
  {
    tx = null,
    reason = null,
    ledger = null,
    shop = null,
    force = false,
    restock = null,
    onAfterCommit = null,
  } = {}
) {
  const localAfterCommitHooks = [];
  const registerAfterCommit = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') {
      onAfterCommit(fn);
    } else {
      localAfterCommitHooks.push(fn);
    }
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404);
    if (order.status === SHOP_ORDER_STATUSES.REFUNDED) return { order, deduplicated: true };

    const refundableStatuses = [
      SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT,
      SHOP_ORDER_STATUSES.SHIPPED,
      SHOP_ORDER_STATUSES.FULFILLED,
    ];
    if (!refundableStatuses.includes(order.status)) {
      throw shopErr(`订单状态 '${order.status}' 不允许退款`, 400);
    }
    if (order.paymentChannel === 'admin_grant') {
      throw shopErr('管理员手动发放的记录不支持订单退款', 400, 'ADMIN_GRANT_NOT_REFUNDABLE');
    }

    const [item] = await trx.select().from(shopItems).where(eq(shopItems.id, order.itemId)).limit(1);
    const snapshot = parseMetadata(order.itemSnapshot);
    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const fulfillmentMode =
      order.fulfillmentMode ||
      snapshot.fulfillmentMode ||
      item?.fulfillmentMode ||
      FULFILLMENT_MODES.INSTANT_INVENTORY;
    const itemType = snapshot.type || item?.type || 'custom';
    const itemMeta = parseMetadata(snapshot.metadata ?? item?.metadata);
    const handler = shop?.getFulfillmentHandler?.(itemType);

    if (recipientUserId) {
      await trx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${recipientUserId}:${order.itemId}`}))`
      );
    }

    let owned = null;
    if (recipientUserId && fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
      const [foundOwned] = await trx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
        .for('update')
        .limit(1);
      owned = foundOwned || null;
    }

    if (handler?.canRefund) {
      await handler.canRefund({ tx: trx, order, item, itemMeta, owned, force });
    }

    if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY && recipientUserId) {
      const isConsumable = (snapshot.consumeType || item?.consumeType || 'non_consumable') === 'consumable';
      if (isConsumable && !force && (!owned || owned.quantity < order.quantity)) {
        throw shopErr(
          '该订单包含的消耗品已被使用，无法自动回收；如需继续退款请勾选「强制退款」',
          400,
          'CONSUMABLE_ALREADY_USED'
        );
      }

      if (owned) {
        if (!isConsumable) {
          // 非消耗品（限时/永久头像框等）：基于该用户其余未退有效订单精确重算有效期
          await recomputeNonConsumableUserItemOnRefund(trx, {
            owned,
            recipientUserId,
            itemId: order.itemId,
            excludeOrderId: order.id,
            now,
          });
        } else {
          const nextQty = Math.max(0, owned.quantity - order.quantity);
          await trx
            .update(userItems)
            .set({
              quantity: nextQty,
              status: nextQty <= 0 ? 'exhausted' : 'active',
              ...(nextQty <= 0 ? { isEquipped: false } : {}),
            })
            .where(eq(userItems.id, owned.id));
        }
      }
    }

    if (recipientUserId && handler?.revoke) {
      const remainingGrants = await listRemainingFulfilledGrants(trx, {
        recipientUserId,
        itemId: order.itemId,
        excludeOrderId: order.id,
      });
      await handler.revoke({
        tx: trx,
        userId: order.buyerUserId,
        recipientUserId,
        item,
        itemMeta,
        quantity: order.quantity,
        order,
        remainingGrants,
        force,
        onAfterCommit: registerAfterCommit,
      });
    }

    if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
      await revokeOrderDeliverables(trx, order.id, {
        itemId: order.itemId,
        force,
        restock: restock !== false,
      });
    }

    const isCodePool = (snapshot.stockMode || item?.stockMode) === STOCK_MODES.CODE_POOL;
    const isShippedAsync =
      fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
      (order.status === SHOP_ORDER_STATUSES.SHIPPED ||
        order.status === SHOP_ORDER_STATUSES.FULFILLED);
    const shouldRestock = !isCodePool && (typeof restock === 'boolean' ? restock : !isShippedAsync);

    if (shouldRestock) {
      await trx
        .update(shopItems)
        .set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
        .where(and(eq(shopItems.id, order.itemId), sql`${shopItems.stock} IS NOT NULL`));
    }

    let reversalTx = null;
    if (order.paymentChannel === 'ledger' && order.ledgerTransactionId && ledger) {
      reversalTx = await ledger.reverse({
        originalTransactionId: order.ledgerTransactionId,
        type: 'shop_refund',
        reason: reason || `商城订单退款: ${order.orderNo}`,
        idempotencyKey: `shop_refund:${order.orderNo}`,
        tx: trx,
      });
    }

    const meta = parseMetadata(order.metadata);
    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.REFUNDED,
        refundedAt: now,
        metadata: JSON.stringify({
          ...meta,
          ...(reason ? { refundReason: reason } : {}),
          ...(reversalTx ? { reversalTransactionId: reversalTx.id } : {}),
          restocked: shouldRestock,
          ...(force ? { forcedRefund: true } : {}),
        }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return { order: updatedOrder, reversalTx, restocked: shouldRestock };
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
 * 管理员发货 / 人工履约（awaiting_fulfillment -> shipped，或更新已发货物流信息）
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

    const isUpdateOnly = order.status === SHOP_ORDER_STATUSES.SHIPPED;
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
        status: SHOP_ORDER_STATUSES.SHIPPED,
        shippingInfo,
        shippedAt: order.shippedAt || now,
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    const snapshot = parseMetadata(order.itemSnapshot);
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
    message: result.isUpdateOnly ? '物流/履约信息已更新' : '发货成功',
    order: result.order,
  };
}

/**
 * 确认收货 / 完结异步履约订单（shipped -> fulfilled）
 */
export async function confirmOrderReceipt(orderNo, userId, { isAdmin = false } = {}) {
  return await db.transaction(async (tx) => {
    const now = new Date();
    const [order] = await tx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404, 'ORDER_NOT_FOUND');

    if (!isAdmin && order.buyerUserId !== userId && order.recipientUserId !== userId) {
      throw shopErr('无权操作此订单', 403, 'FORBIDDEN');
    }

    if (order.status === SHOP_ORDER_STATUSES.FULFILLED) {
      return { message: '订单已完成', order, deduplicated: true };
    }

    if (order.status !== SHOP_ORDER_STATUSES.SHIPPED) {
      throw shopErr('仅已发货订单可确认收货', 400, 'INVALID_ORDER_STATUS');
    }

    const [updatedOrder] = await tx
      .update(shopOrders)
      .set({
        status: SHOP_ORDER_STATUSES.FULFILLED,
        fulfilledAt: now,
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return {
      message: '已确认收货，订单完成',
      order: updatedOrder,
    };
  });
}

/**
 * 定时自动确认超过指定天数的已发货订单
 */
export async function autoCompleteShippedOrders(days = 14) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const completed = await db
    .update(shopOrders)
    .set({
      status: SHOP_ORDER_STATUSES.FULFILLED,
      fulfilledAt: now,
    })
    .where(
      and(
        eq(shopOrders.status, SHOP_ORDER_STATUSES.SHIPPED),
        lt(shopOrders.shippedAt, cutoff)
      )
    )
    .returning({ id: shopOrders.id });

  return completed.length;
}

/**
 * 管理员手动发放商城物品给指定用户（使用独立 orderType='admin_grant'，不污染管理员个人订单）
 */
export async function adminGrantShopItem({
  operatorUserId,
  userId,
  itemId,
  durationDays = undefined,
  quantity = 1,
  reason = '',
  shop = null,
}) {
  const safeQuantity = Math.max(1, Math.floor(Number(quantity) || 1));
  const normalizedReason = reason ? String(reason).trim().slice(0, 200) : null;

  let parsedDurationDaysOverride = undefined;
  if (durationDays !== undefined) {
    if (durationDays === null || durationDays === '') {
      parsedDurationDaysOverride = null;
    } else {
      const parsed = Number(durationDays);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw shopErr('有效天数必须为正整数（留空表示永久）', 400, 'INVALID_DURATION_DAYS');
      }
      parsedDurationDaysOverride = parsed;
    }
  }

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

    const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
    if (
      fulfillmentMode !== FULFILLMENT_MODES.INSTANT_INVENTORY &&
      fulfillmentMode !== FULFILLMENT_MODES.INSTANT_GRANT
    ) {
      throw shopErr('手动发放仅支持头像框、勋章及背包道具类商品', 400, 'GRANT_UNSUPPORTED_MODE');
    }

    const effectiveDurationDays =
      parsedDurationDaysOverride === undefined
        ? (item.durationDays ?? null)
        : parsedDurationDaysOverride;

    const consumeType = item.consumeType || 'non_consumable';
    if (consumeType === 'non_consumable' && safeQuantity > 1) {
      throw shopErr('非消耗品每次只能发放 1 个', 400, 'NON_CONSUMABLE_SINGLE_GRANT');
    }

    const itemMeta = parseMetadata(item.metadata);
    const handler = shop?.getFulfillmentHandler?.(item.type);

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_own:${userId}:${item.id}`}))`);

    const orderNo = generateOrderNo();
    let existingItem = null;
    let hasActiveExisting = false;

    if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
      const [foundExisting] = await tx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, userId), eq(userItems.itemId, item.id)))
        .for('update')
        .limit(1);
      existingItem = foundExisting || null;
      hasActiveExisting = isItemRecordActive(existingItem, now);
      if (consumeType === 'non_consumable' && hasActiveExisting && !existingItem.expiresAt) {
        throw shopErr(`该用户已永久拥有「${item.name}」`, 400, 'ITEM_ALREADY_OWNED');
      }
    } else if (handler?.validateBeforeOrder) {
      await handler.validateBeforeOrder({
        tx,
        userId: operatorUserId || userId,
        recipientUserId: userId,
        item,
        itemMeta,
        quantity: safeQuantity,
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
      quantity: safeQuantity,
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
        quantity: safeQuantity,
        unitPrice: 0,
        totalAmount: 0,
        currencyCode: item.currencyCode,
        fulfillmentMode,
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
