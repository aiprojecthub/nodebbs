import db from '../../../db/index.js';
import { shopOrders, userItems } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { eq, ne, and, or, isNull, gt, asc, sql } from 'drizzle-orm';
import { safeParseJson } from '../../../utils/json.js';
import { computeStackedExpiry, recomputeExpiryFromGrants } from '../../../utils/duration.js';
import { generateOrderNo as generateBaseOrderNo, scopeIdempotencyKey as scopeBaseKey } from '../../../utils/commerce.js';
import {
  FULFILLMENT_MODES,
  SHOP_ORDER_STATUSES,
  getFulfillmentModeByType,
  isCodePoolItemType,
  isSingleOwnItemType,
  validateAndSanitizeBuyerForm,
} from '../constants.js';

export function shopErr(message, statusCode = 400, code = 'SHOP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

export function parseMetadata(raw) {
  const parsed = safeParseJson(raw, {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function resolveShopItemActionUrl(itemType, shop = null) {
  const handler = shop?.getFulfillmentHandler?.(itemType);
  if (handler?.actionUrl) return handler.actionUrl;
  if (itemType === 'avatar_frame') return '/profile/items?type=avatar_frame';
  return '/profile/items';
}

export function resolveShopItemActionLabel(itemType, shop = null) {
  const handler = shop?.getFulfillmentHandler?.(itemType);
  if (handler?.actionLabel) return handler.actionLabel;
  return '立即查看';
}

export function generateOrderNo() {
  return generateBaseOrderNo('SO');
}

export function scopeIdempotencyKey(userId, key) {
  return scopeBaseKey(`u:${userId}`, key);
}

export function getEffectiveFiatPriceFen(item) {
  if (!item) return null;
  const colVal = Number(item.fiatPriceFen);
  return Number.isSafeInteger(colVal) && colVal > 0 ? colVal : null;
}

export function buildItemSnapshot(item) {
  return JSON.stringify({
    id: item.id,
    name: item.name,
    description: item.description || null,
    type: item.type,
    allowLedgerPay: item.allowLedgerPay !== false,
    durationDays: item.durationDays ?? null,
    unitPrice: Number(item.price || 0),
    currencyCode: item.currencyCode,
    fiatPriceFen: getEffectiveFiatPriceFen(item),
    isGiftable: item.isGiftable !== false,
    buyerFormType: item.buyerFormType || 'none',
    imageUrl: item.imageUrl || null,
    metadata: item.metadata || null,
  });
}

export function notExpiredCondition(now = new Date()) {
  return or(isNull(userItems.expiresAt), gt(userItems.expiresAt, now));
}

export function isItemRecordActive(record, now = new Date()) {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt && new Date(record.expiresAt) <= now) return false;
  return true;
}

export function normalizeFulfillmentReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
}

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
 * 统一校验商品可售状态、赠送开关、支付通道、数字库存与买家表单
 */
export function validateItemPurchasable(
  item,
  { orderType = 'purchase', paymentChannel = 'ledger', quantity = 1, buyerFormData = null }
) {
  if (!item) throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
  if (!item.isActive) throw shopErr('商品已下架', 400, 'ITEM_INACTIVE');
  if (orderType === 'gift' && item.isGiftable === false) {
    throw shopErr('该商品不支持赠送', 400, 'ITEM_NOT_GIFTABLE');
  }
  if (paymentChannel === 'ledger' && item.allowLedgerPay === false) {
    throw shopErr('该商品仅支持人民币直接购买', 400, 'LEDGER_PAY_DISABLED');
  }
  if (!isCodePoolItemType(item.type) && item.stock !== null && item.stock < quantity) {
    throw shopErr('商品库存不足', 400, 'OUT_OF_STOCK');
  }

  const sanitizedBuyerForm = validateAndSanitizeBuyerForm(item.buyerFormType, buyerFormData);
  return { sanitizedBuyerForm };
}

/**
 * 在事务内加确定顺序咨询锁并校验单件持有型商品（头像框/勋章）的购买资格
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

  if (!isSingleOwnItemType(item.type)) {
    return { existingItem: null, hasActiveExisting: false };
  }

  if (quantity > 1) {
    throw shopErr(orderType === 'gift' ? '该类商品每次只能赠送 1 个' : '该类商品每次只能购买 1 个', 400);
  }

  const [{ pendingQty: rawPending }] = await trx
    .select({ pendingQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int` })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.recipientUserId, recipientUserId),
        eq(shopOrders.itemId, item.id),
        eq(shopOrders.status, SHOP_ORDER_STATUSES.PENDING)
      )
    );
  if (Number(rawPending || 0) > 0) {
    throw shopErr(
      orderType === 'gift'
        ? '对方已存在该商品的待支付订单，请勿重复赠送'
        : '您已有该商品的待支付订单，请完成支付或取消后再下单',
      400
    );
  }

  let existingItem = null;
  let hasActiveExisting = false;
  if (getFulfillmentModeByType(item.type) === FULFILLMENT_MODES.INSTANT_INVENTORY) {
    const [found] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, item.id)))
      .for('update')
      .limit(1);
    existingItem = found || null;
    hasActiveExisting = isItemRecordActive(existingItem, now);
    if (hasActiveExisting && !existingItem.expiresAt) {
      throw shopErr(orderType === 'gift' ? '对方已经永久拥有该商品' : '您已经永久拥有该商品', 400);
    }
  }

  return { existingItem, hasActiveExisting };
}

/**
 * 统一发放背包道具（头像框）或调用外部履约处理器（勋章）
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
  const fulfillmentMode = getFulfillmentModeByType(item.type);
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
      const [updated] = await tx
        .update(userItems)
        .set({
          quantity: 1,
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
          quantity: 1,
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
 * 收集某用户针对同一商品（或同一 badgeId 关联的全部商品）除指定退款单外的剩余已履约订单授予记录（用于退款重放）
 */
export async function listRemainingFulfilledGrants(
  trx,
  { recipientUserId, itemId, badgeId = null, excludeOrderId }
) {
  const baseConditions = [
    eq(shopOrders.recipientUserId, recipientUserId),
    eq(shopOrders.status, SHOP_ORDER_STATUSES.FULFILLED),
    ne(shopOrders.id, excludeOrderId),
  ];
  if (!badgeId) {
    baseConditions.push(eq(shopOrders.itemId, itemId));
  }

  const remainingOrders = await trx
    .select({
      id: shopOrders.id,
      itemId: shopOrders.itemId,
      quantity: shopOrders.quantity,
      itemSnapshot: shopOrders.itemSnapshot,
      fulfillmentReceipt: shopOrders.fulfillmentReceipt,
      fulfilledAt: shopOrders.fulfilledAt,
      createdAt: shopOrders.createdAt,
    })
    .from(shopOrders)
    .where(and(...baseConditions))
    .orderBy(asc(shopOrders.fulfilledAt), asc(shopOrders.id));

  const matchedOrders = badgeId
    ? remainingOrders.filter((ord) => {
        if (ord.itemId === itemId) return true;
        const snap = parseMetadata(ord.itemSnapshot);
        if (snap?.type !== 'badge') return false;
        const meta = parseMetadata(snap?.metadata);
        return Number(meta?.badgeId) === Number(badgeId);
      })
    : remainingOrders;

  return matchedOrders.map((ord) => {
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
 * 基于剩余未退订单精确重算背包物品有效期状态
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
        quantity: 1,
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
