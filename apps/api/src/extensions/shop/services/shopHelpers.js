import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { shopOrders, userItems } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { eq, ne, and, or, isNull, gt, asc, sql, notInArray } from 'drizzle-orm';
import { safeParseJson } from '../../../utils/json.js';
import { computeStackedExpiry, recomputeExpiryFromGrants } from '../../../utils/duration.js';
import {
  FULFILLMENT_MODES,
  STOCK_MODES,
  SHOP_ORDER_STATUSES,
  validateAndSanitizeBuyerForm,
  getItemSaleStatus,
} from '../constants.js';

/**
 * 构造商城业务错误（携带 HTTP 状态码与错误码）
 */
export function shopErr(message, statusCode = 400, code = 'SHOP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 安全解析 metadata JSON 字符串（委托底座通用工具）
 */
export function parseMetadata(raw) {
  const parsed = safeParseJson(raw, {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

/**
 * 推导商品类型对应的用户侧查看链接（优先读取履约处理器声明，无硬编码外部扩展类型）
 */
export function resolveShopItemActionUrl(itemType, shop = null) {
  const handler = shop?.getFulfillmentHandler?.(itemType);
  if (handler?.actionUrl) return handler.actionUrl;
  if (itemType === 'avatar_frame') return '/profile/items?type=avatar_frame';
  return '/profile/items';
}

/**
 * 推导商品类型对应的通知动作文案（优先读取履约处理器声明）
 */
export function resolveShopItemActionLabel(itemType, shop = null) {
  const handler = shop?.getFulfillmentHandler?.(itemType);
  if (handler?.actionLabel) return handler.actionLabel;
  return '立即查看';
}

/**
 * 生成业务订单号（SO + 时间戳 + 12位随机hex）
 */
export function generateOrderNo() {
  return `SO${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
}

/**
 * 解析商品有效人民币直购价（分）：优先正式列 fiatPriceFen，兼容历史 metadata.fiatPriceFen
 */
export function getEffectiveFiatPriceFen(item) {
  if (!item) return null;
  const colVal = Number(item.fiatPriceFen);
  if (Number.isSafeInteger(colVal) && colVal > 0) {
    return colVal;
  }
  const metaVal = Number(parseMetadata(item.metadata)?.fiatPriceFen);
  if (Number.isSafeInteger(metaVal) && metaVal > 0) {
    return metaVal;
  }
  return null;
}

/**
 * 构建商品成交快照 JSON 字符串
 */
export function buildItemSnapshot(item) {
  return JSON.stringify({
    id: item.id,
    name: item.name,
    type: item.type,
    category: item.category || 'general',
    fulfillmentMode: item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
    stockMode: item.stockMode || STOCK_MODES.COUNTER,
    consumeType: item.consumeType || 'non_consumable',
    allowLedgerPay: item.allowLedgerPay !== false,
    durationDays: item.durationDays ?? null,
    unitPrice: Number(item.price || 0),
    currencyCode: item.currencyCode,
    fiatPriceFen: getEffectiveFiatPriceFen(item),
    isGiftable: item.isGiftable !== false,
    imageUrl: item.imageUrl || null,
    checkoutSchema: item.checkoutSchema || null,
    metadata: item.metadata || null,
  });
}

/**
 * 物品未过期条件
 */
export function notExpiredCondition(now = new Date()) {
  return or(isNull(userItems.expiresAt), gt(userItems.expiresAt, now));
}

/**
 * 判断单条 user_items 记录是否处于有效未过期状态
 */
export function isItemRecordActive(record, now = new Date()) {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt && new Date(record.expiresAt) <= now) return false;
  return true;
}

/**
 * 按用户作用域隔离幂等键，防止跨用户撞键越权读取他人订单
 */
export function scopeIdempotencyKey(userId, key) {
  if (!key) return null;
  const trimmed = String(key).trim();
  if (!trimmed) return null;
  return `u:${userId}:${trimmed}`.slice(0, 128);
}

/**
 * 规范化履约回执对象（确保可安全存入 jsonb）
 */
export function normalizeFulfillmentReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
}

/**
 * 将账本错误转换为用户友好的商城错误
 */
export async function rethrowLedgerError(error, { ledger, currencyCode, totalPrice }) {
  if (error?.code === 'INSUFFICIENT_FUNDS' || /Insufficient funds/i.test(error?.message || '')) {
    let currencyName = currencyCode;
    let precision = 0;
    try {
      const [curr] = await db
        .select({ name: sysCurrencies.name, precision: sysCurrencies.precision })
        .from(sysCurrencies)
        .where(eq(sysCurrencies.code, currencyCode))
        .limit(1);
      if (curr) {
        currencyName = curr.name || currencyCode;
        precision = curr.precision ?? 0;
      }
    } catch {
      currencyName =
        (await ledger.getCurrencyName?.(currencyCode).catch(() => currencyCode)) || currencyCode;
    }
    const formattedPrice = ledger.formatAmount
      ? ledger.formatAmount(totalPrice, precision)
      : precision > 0
        ? (Number(totalPrice) / 10 ** precision).toFixed(precision)
        : String(totalPrice);
    throw shopErr(`余额不足，需要 ${formattedPrice} ${currencyName}`, 400, 'INSUFFICIENT_FUNDS');
  }
  if (error?.code === 'ACCOUNT_FROZEN') {
    throw shopErr('您的账户已被冻结，暂时无法进行交易', 403, 'ACCOUNT_FROZEN');
  }
  if (error?.code === 'CURRENCY_INACTIVE') {
    throw shopErr('该商品所使用的货币暂未启用', 403, 'CURRENCY_INACTIVE');
  }
  throw error;
}

/**
 * 统一校验商品可售状态、时间窗、赠送开关、支付通道、库存与买家表单
 */
export function validateItemPurchasable(
  item,
  { orderType = 'purchase', paymentChannel = 'ledger', quantity = 1, buyerFormData = null, now = new Date() }
) {
  if (!item) {
    throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
  }
  if (!item.isActive) {
    throw shopErr('商品已下架', 400, 'ITEM_INACTIVE');
  }

  const saleStatus = getItemSaleStatus(item, now);
  if (saleStatus === 'upcoming') {
    throw shopErr('该商品尚未开售', 400, 'ITEM_NOT_YET_ON_SALE');
  }
  if (saleStatus === 'ended') {
    throw shopErr('该商品销售已结束', 400, 'ITEM_SALE_ENDED');
  }

  if (orderType === 'gift' && item.isGiftable === false) {
    throw shopErr('该商品不支持赠送', 400, 'ITEM_NOT_GIFTABLE');
  }

  if (paymentChannel === 'ledger' && item.allowLedgerPay === false) {
    throw shopErr('该商品仅支持人民币直接购买', 400, 'LEDGER_PAY_DISABLED');
  }

  const stockMode = item.stockMode || STOCK_MODES.COUNTER;
  if (stockMode !== STOCK_MODES.CODE_POOL && item.stock !== null && item.stock < quantity) {
    throw shopErr('商品库存不足', 400, 'OUT_OF_STOCK');
  }

  const sanitizedBuyerForm = validateAndSanitizeBuyerForm(item.checkoutSchema, buyerFormData);
  return { sanitizedBuyerForm };
}

/**
 * 在事务内按确定顺序加咨询锁（避免死锁）并校验累计限购与持有上限
 */
export async function lockAndCheckPurchaseQuota(
  trx,
  { buyerUserId, recipientUserId, item, quantity, orderType, now }
) {
  const lockKeys = [
    `shop_buyer:${buyerUserId}:${item.id}`,
    `shop_own:${recipientUserId}:${item.id}`,
  ].sort();
  for (const key of lockKeys) {
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
  }

  if (item.maxPurchasePerUser !== null && item.maxPurchasePerUser !== undefined) {
    const [{ purchasedQty }] = await trx
      .select({
        purchasedQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
      })
      .from(shopOrders)
      .where(
        and(
          eq(shopOrders.buyerUserId, buyerUserId),
          eq(shopOrders.itemId, item.id),
          ne(shopOrders.paymentChannel, 'admin_grant'),
          notInArray(shopOrders.status, [SHOP_ORDER_STATUSES.CANCELLED, SHOP_ORDER_STATUSES.REFUNDED])
        )
      );
    const currentPurchased = Number(purchasedQty || 0);
    if (currentPurchased + quantity > item.maxPurchasePerUser) {
      const canBuy = Math.max(0, item.maxPurchasePerUser - currentPurchased);
      throw shopErr(
        canBuy > 0
          ? `每人累计限购 ${item.maxPurchasePerUser} 件，您最多还能购买 ${canBuy} 件`
          : `您已达到该商品的累计限购上限（${item.maxPurchasePerUser} 件）`,
        400,
        'PURCHASE_LIMIT_EXCEEDED'
      );
    }
  }

  const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const isInventoryMode = fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY;
  const isGrantMode = fulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT;
  if (!isInventoryMode && !isGrantMode) {
    return { existingItem: null, hasActiveExisting: false, pendingQty: 0 };
  }

  const [{ pendingQty: rawPending }] = await trx
    .select({
      pendingQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
    })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.recipientUserId, recipientUserId),
        eq(shopOrders.itemId, item.id),
        eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)
      )
    );
  const pendingQty = Number(rawPending || 0);

  let existingItem = null;
  let hasActiveExisting = false;
  if (isInventoryMode) {
    const [found] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, item.id)))
      .for('update')
      .limit(1);
    existingItem = found || null;
    hasActiveExisting = isItemRecordActive(existingItem, now);
  }

  const consumeType = item.consumeType || 'non_consumable';
  if (consumeType === 'non_consumable') {
    if (quantity > 1) {
      throw shopErr(orderType === 'gift' ? '非消耗品每次只能赠送 1 个' : '非消耗品每次只能购买 1 个', 400);
    }
    if (isInventoryMode && hasActiveExisting && !existingItem.expiresAt) {
      throw shopErr(orderType === 'gift' ? '对方已经永久拥有该商品' : '您已经永久拥有该商品', 400);
    }
    if (pendingQty > 0) {
      throw shopErr(
        orderType === 'gift'
          ? '对方已存在该商品的待支付订单，请勿重复赠送'
          : '您已有该商品的待支付订单，请完成支付或取消后再下单',
        400
      );
    }
  } else if (isInventoryMode && item.maxOwn !== null && item.maxOwn !== undefined) {
    const currentQuantity = hasActiveExisting ? existingItem.quantity : 0;
    if (currentQuantity + pendingQty + quantity > item.maxOwn) {
      const canBuy = Math.max(0, item.maxOwn - currentQuantity - pendingQty);
      const subject = orderType === 'gift' ? '对方' : '您';
      throw shopErr(
        canBuy > 0
          ? `${subject}最多还能${orderType === 'gift' ? '接收' : '购买'} ${canBuy} 个（持有上限 ${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`
          : `${subject}已达到该商品的持有上限（${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`,
        400
      );
    }
  }

  return { existingItem, hasActiveExisting, pendingQty };
}

/**
 * 统一发放背包道具并执行扩展履约处理器（委托底座通用时长叠加工具）
 */
export async function grantInventoryAndFulfill(
  tx,
  {
    userId,
    recipientUserId,
    item,
    itemMeta,
    existingItem = null,
    hasActiveExisting = false,
    quantity = 1,
    durationDaysOverride = undefined,
    itemMetadataStr = null,
    orderNo,
    buyerFormData = null,
    reason = null,
    source,
    shop = null,
    onAfterCommit = null,
    now = new Date(),
  }
) {
  const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const consumeType = item.consumeType || 'non_consumable';
  const rawDurationDays =
    durationDaysOverride !== undefined ? durationDaysOverride : (item.durationDays ?? null);
  const grantedDays =
    rawDurationDays && Number(rawDurationDays) > 0
      ? Math.floor(Number(rawDurationDays)) * Math.max(1, Number(quantity) || 1)
      : null;

  let userItem = null;
  let receipt = null;

  if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
    const stacked = computeStackedExpiry(
      hasActiveExisting ? existingItem?.expiresAt : null,
      grantedDays,
      now,
      { exists: hasActiveExisting }
    );
    receipt = {
      durationDays: grantedDays,
      ...(stacked.previousExpiresAt
        ? { previousExpiresAt: stacked.previousExpiresAt.toISOString() }
        : {}),
    };

    if (existingItem) {
      const nextQuantity =
        consumeType !== 'non_consumable' && hasActiveExisting
          ? existingItem.quantity + quantity
          : quantity;
      const [updated] = await tx
        .update(userItems)
        .set({
          quantity: nextQuantity,
          status: 'active',
          expiresAt: stacked.expiresAt,
          ...(itemMetadataStr !== null ? { metadata: itemMetadataStr } : {}),
        })
        .where(eq(userItems.id, existingItem.id))
        .returning();
      userItem = updated;
    } else {
      const [created] = await tx
        .insert(userItems)
        .values({
          userId: recipientUserId,
          itemId: item.id,
          isEquipped: false,
          quantity,
          status: 'active',
          expiresAt: stacked.expiresAt,
          ...(itemMetadataStr !== null ? { metadata: itemMetadataStr } : {}),
        })
        .returning();
      userItem = created;
    }
  }

  const handler = shop?.getFulfillmentHandler?.(item.type);
  if (handler?.fulfill) {
    const rawReceipt = await handler.fulfill({
      tx,
      userId,
      recipientUserId,
      item,
      itemMeta,
      userItem,
      quantity,
      orderNo,
      durationDaysOverride,
      buyerFormData,
      reason,
      source,
      onAfterCommit,
    });
    const normalized = normalizeFulfillmentReceipt(rawReceipt);
    if (normalized) {
      receipt = { ...(receipt || {}), ...normalized };
    }
  }

  return { userItem, fulfillmentReceipt: receipt };
}

/**
 * 收集某用户针对同一商品除指定退款单外的剩余有效已履约订单的时长授予序列，
 * 供退款时精确重算到期时间（杜绝跨期续期退款误删剩余天数或复活已退时长）。
 */
export async function listRemainingFulfilledGrants(trx, { recipientUserId, itemId, excludeOrderId }) {
  const remainingOrders = await trx
    .select({
      id: shopOrders.id,
      quantity: shopOrders.quantity,
      itemSnapshot: shopOrders.itemSnapshot,
      fulfillmentReceipt: shopOrders.fulfillmentReceipt,
      fulfilledAt: shopOrders.fulfilledAt,
      createdAt: shopOrders.createdAt,
    })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.recipientUserId, recipientUserId),
        eq(shopOrders.itemId, itemId),
        eq(shopOrders.status, SHOP_ORDER_STATUSES.FULFILLED),
        ne(shopOrders.id, excludeOrderId)
      )
    )
    .orderBy(asc(shopOrders.fulfilledAt), asc(shopOrders.id));

  return remainingOrders.map((ord) => {
    const snap = parseMetadata(ord.itemSnapshot);
    const receiptDays = ord.fulfillmentReceipt?.durationDays;
    let durationDays = null;
    if (receiptDays !== undefined) {
      durationDays = receiptDays && Number(receiptDays) > 0 ? Math.floor(Number(receiptDays)) : null;
    } else if (snap?.durationDays && Number(snap.durationDays) > 0) {
      durationDays = Math.floor(Number(snap.durationDays)) * Math.max(1, Number(ord.quantity) || 1);
    }
    return {
      grantedAt: ord.fulfilledAt || ord.createdAt,
      durationDays,
    };
  });
}

/**
 * 基于剩余未退订单精确重算非消耗品 user_items 的有效期状态
 */
export async function recomputeNonConsumableUserItemOnRefund(
  trx,
  { owned, recipientUserId, itemId, excludeOrderId, now = new Date() }
) {
  const remainingGrants = await listRemainingFulfilledGrants(trx, {
    recipientUserId,
    itemId,
    excludeOrderId,
  });
  const recomputed = recomputeExpiryFromGrants(remainingGrants);

  if (recomputed.hasAny && (recomputed.isPermanent || (recomputed.expiresAt && recomputed.expiresAt > now))) {
    await trx
      .update(userItems)
      .set({
        status: 'active',
        quantity: Math.max(1, owned.quantity || 1),
        expiresAt: recomputed.isPermanent ? null : recomputed.expiresAt,
      })
      .where(eq(userItems.id, owned.id));
    return { active: true, expiresAt: recomputed.isPermanent ? null : recomputed.expiresAt };
  }

  await trx
    .update(userItems)
    .set({
      quantity: 0,
      status: 'exhausted',
      isEquipped: false,
      expiresAt: recomputed.expiresAt,
    })
    .where(eq(userItems.id, owned.id));
  return { active: false, expiresAt: recomputed.expiresAt };
}
