import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { shopItems, shopOrders, userItems, userItemLogs, shopOrderDeliverables } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import {
  eq,
  ne,
  and,
  or,
  isNull,
  gt,
  gte,
  lt,
  desc,
  sql,
  asc,
  count,
  inArray,
  notInArray,
} from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import {
  FULFILLMENT_MODES,
  VALID_FULFILLMENT_MODES,
  STOCK_MODES,
  VALID_STOCK_MODES,
  SHOP_ORDER_STATUSES,
  normalizeCheckoutSchema,
  validateAndSanitizeBuyerForm,
  getItemSaleStatus,
} from '../constants.js';
import {
  getAvailablePoolStock,
  getBatchAvailablePoolStock,
  lockAndAssertCodePoolAvailable,
  allocateCodesFromPool,
  revokeOrderDeliverables,
} from './codePoolService.js';

const MS_PER_DAY = 86400 * 1000;

/**
 * 统一推导物品类型对应的用户侧查看链接（供发奖通知与路由复用）
 * @param {string} itemType
 * @returns {string}
 */
export function resolveShopItemActionUrl(itemType) {
  if (itemType === 'badge') return '/profile/badges';
  if (itemType === 'avatar_frame') return '/profile/items?type=avatar_frame';
  return '/profile/items';
}

/**
 * 计算发放背包道具后的新到期时间（支持首次定时、续期顺延、或升级永久；绝不将已永久记录降级为限时）
 */
function computeNextItemExpiry(existingItem, hasActiveExisting, durationDays, quantity, now) {
  const days = durationDays && Number(durationDays) > 0 ? Math.floor(Number(durationDays)) : null;
  const grantedDays = days ? days * Math.max(1, Number(quantity) || 1) : null;
  const previousExpiresAt =
    hasActiveExisting && existingItem?.expiresAt
      ? new Date(existingItem.expiresAt).toISOString()
      : null;

  // 若用户已持有永久记录（expiresAt === null），绝不被后续限时订单降级覆盖
  if (hasActiveExisting && existingItem?.expiresAt === null) {
    return { expiresAt: null, previousExpiresAt: null, grantedDays };
  }

  if (!grantedDays) {
    return { expiresAt: null, previousExpiresAt, grantedDays: null };
  }

  const addMs = grantedDays * MS_PER_DAY;
  if (hasActiveExisting && existingItem?.expiresAt && new Date(existingItem.expiresAt) > now) {
    return {
      expiresAt: new Date(new Date(existingItem.expiresAt).getTime() + addMs),
      previousExpiresAt,
      grantedDays,
    };
  }
  return {
    expiresAt: new Date(now.getTime() + addMs),
    previousExpiresAt,
    grantedDays,
  };
}

/**
 * 统一发放背包道具并执行扩展履约处理器（buyItem / giftItem / fulfillOrder / adminGrantShopItem 共用）
 */
async function grantInventoryAndFulfill(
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
    now = new Date(),
  }
) {
  const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const consumeType = item.consumeType || 'non_consumable';
  const effectiveDurationDays =
    durationDaysOverride !== undefined ? durationDaysOverride : (item.durationDays ?? null);

  let userItem = null;
  let receipt = null;

  if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY) {
    const expiryInfo = computeNextItemExpiry(
      existingItem,
      hasActiveExisting,
      effectiveDurationDays,
      quantity,
      now
    );
    receipt = {
      durationDays: expiryInfo.grantedDays,
      ...(expiryInfo.previousExpiresAt ? { previousExpiresAt: expiryInfo.previousExpiresAt } : {}),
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
          expiresAt: expiryInfo.expiresAt,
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
          expiresAt: expiryInfo.expiresAt,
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
    });
    const normalized = normalizeFulfillmentReceipt(rawReceipt);
    if (normalized) {
      receipt = { ...(receipt || {}), ...normalized };
    }
  }

  return { userItem, fulfillmentReceipt: receipt };
}

/**
 * 生成业务订单号（SO + 时间戳 + 12位随机hex）
 */
function generateOrderNo() {
  return `SO${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
}

/**
 * 解析商品有效人民币直购价（分）：优先正式列 fiatPriceFen，向后兼容历史 metadata.fiatPriceFen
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
function buildItemSnapshot(item) {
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
 * 构造商城业务错误（携带 HTTP 状态码与错误码）
 * @param {string} message
 * @param {number} [statusCode=400]
 * @param {string} [code='SHOP_ERROR']
 */
function shopErr(message, statusCode = 400, code = 'SHOP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 物品未过期条件（expiresAt 为空或晚于当前时间）
 * @param {Date} [now]
 */
function notExpiredCondition(now = new Date()) {
  return or(isNull(userItems.expiresAt), gt(userItems.expiresAt, now));
}

/**
 * 判断单条 user_items 记录是否处于有效未过期状态
 * @param {object|null|undefined} record
 * @param {Date} [now]
 */
function isItemRecordActive(record, now = new Date()) {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt && new Date(record.expiresAt) <= now) return false;
  return true;
}

/**
 * 将客户端传入的幂等键按用户作用域隔离，防止跨用户撞键越权读取他人订单
 * @param {number} userId
 * @param {string|null|undefined} key
 * @returns {string|null}
 */
function scopeIdempotencyKey(userId, key) {
  if (!key) return null;
  const trimmed = String(key).trim();
  if (!trimmed) return null;
  return `u:${userId}:${trimmed}`.slice(0, 128);
}

/**
 * 将账本错误转换为用户友好的商城错误
 */
async function rethrowLedgerError(error, { ledger, currencyCode, totalPrice }) {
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
      currencyName = (await ledger.getCurrencyName?.(currencyCode).catch(() => currencyCode)) || currencyCode;
    }
    const formattedPrice = ledger.formatAmount
      ? ledger.formatAmount(totalPrice, precision)
      : (precision > 0 ? (Number(totalPrice) / 10 ** precision).toFixed(precision) : String(totalPrice));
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
 * 在事务内按确定顺序加咨询锁（避免买家与受赠人不同时发生死锁）并统计待支付/累计购买量
 */
async function lockAndCheckPurchaseQuota(trx, { buyerUserId, recipientUserId, item, quantity, orderType, now }) {
  const lockKeys = [
    `shop_buyer:${buyerUserId}:${item.id}`,
    `shop_own:${recipientUserId}:${item.id}`,
  ].sort();
  for (const key of lockKeys) {
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
  }

  // 1. 历史累计限购检查（基于买家，统计所有非取消/非退款且非管理员免费发放的订单，含待支付）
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

  // 2. 背包型与授权型（如勋章 instant_grant）：统一统计受赠人待支付订单并校验非消耗品防重/数量约束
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
 * 统一校验商品可售状态、时间窗、赠送开关、支付通道、库存与买家表单
 */
function validateItemPurchasable(item, { orderType = 'purchase', paymentChannel = 'ledger', quantity = 1, buyerFormData = null, now = new Date() }) {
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
 * 规范化履约回执对象（确保可安全存入 jsonb）
 */
function normalizeFulfillmentReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
}

/**
 * 安全解析 metadata JSON 字符串（兼容双重 JSON.stringify 的历史数据）
 * @param {string|object|null} raw
 * @returns {object}
 */
export function parseMetadata(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    let parsed = JSON.parse(raw);
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    return parsed || {};
  } catch {
    return {};
  }
}

/**
 * 按商品 ID 批量统计关联表行数（零 N+1）
 */
async function countByItemIds(table, itemIds, extraCondition = null) {
  const whereClause = extraCondition
    ? and(inArray(table.itemId, itemIds), extraCondition)
    : inArray(table.itemId, itemIds);
  const rows = await db
    .select({ itemId: table.itemId, total: count() })
    .from(table)
    .where(whereClause)
    .groupBy(table.itemId);
  return new Map(rows.map((r) => [r.itemId, Number(r.total || 0)]));
}

/**
 * 获取商店商品列表
 * @param {Object} options
 * @param {number} options.page - 页码
 * @param {number} options.limit - 每页数量
 * @param {string} [options.type] - 商品类型筛选
 * @param {boolean|null} [options.isActive=true] - 上架状态筛选（true 仅在售 / false 仅下架 / null 全部）
 * @param {boolean} [options.includeStats=false] - 是否附带管理端持有/订单统计与 canDelete
 * @param {number} [options.userId] - 当前登录用户 ID（用于查询 ownership 状态）
 * @returns {Promise<Object>}
 */
export async function getShopItems(options = {}) {
  const {
    page = 1,
    limit = 20,
    type = null,
    category = null,
    fulfillmentMode = null,
    isActive = true,
    includeStats = false,
    userId = null,
    shop = null,
  } = options;
  const offset = (page - 1) * limit;

  try {
    let query = db.select().from(shopItems);

    const conditions = [];
    if (typeof isActive === 'boolean') {
      conditions.push(eq(shopItems.isActive, isActive));
    }
    if (type) {
      conditions.push(eq(shopItems.type, type));
    }
    if (category) {
      conditions.push(eq(shopItems.category, category));
    }
    if (fulfillmentMode) {
      conditions.push(eq(shopItems.fulfillmentMode, fulfillmentMode));
    }

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const items = await query
      .orderBy(asc(shopItems.displayOrder), desc(shopItems.createdAt))
      .limit(limit)
      .offset(offset);

    // 获取总数
    let countQuery = db
      .select({ count: count() })
      .from(shopItems);

    if (conditions.length > 0) {
      countQuery = countQuery.where(and(...conditions));
    }

    const [{ count: total }] = await countQuery;

    // 查询当前用户的持有量、历史累计购买量以及卡密池实时库存
    const now = new Date();
    const codePoolItemIds = items
      .filter((i) => i.stockMode === STOCK_MODES.CODE_POOL)
      .map((i) => i.id);
    const poolStockMap =
      codePoolItemIds.length > 0 ? await getBatchAvailablePoolStock(codePoolItemIds) : new Map();

    let ownedMap = new Map();
    let purchasedMap = new Map();

    if (userId && items.length > 0) {
      const itemIds = items.map((i) => i.id);
      // 仅对背包履约型且无外部持有态钩子的商品查询 user_items，避免历史迁移残留的勋章行污染真实持有态
      const inventoryItemIds = items
        .filter((i) => {
          const mode = i.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
          if (mode !== FULFILLMENT_MODES.INSTANT_INVENTORY) return false;
          const handler = shop?.getFulfillmentHandler?.(i.type);
          return !handler?.getOwnershipMap;
        })
        .map((i) => i.id);

      const [ownedRecords, purchasedRecords] = await Promise.all([
        inventoryItemIds.length > 0
          ? db
              .select({
                itemId: userItems.itemId,
                quantity: userItems.quantity,
                expiresAt: userItems.expiresAt,
              })
              .from(userItems)
              .where(
                and(
                  eq(userItems.userId, userId),
                  inArray(userItems.itemId, inventoryItemIds),
                  eq(userItems.status, 'active'),
                  notExpiredCondition(now)
                )
              )
          : Promise.resolve([]),
        db
          .select({
            itemId: shopOrders.itemId,
            totalQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
          })
          .from(shopOrders)
          .where(
            and(
              eq(shopOrders.buyerUserId, userId),
              inArray(shopOrders.itemId, itemIds),
              ne(shopOrders.paymentChannel, 'admin_grant'),
              notInArray(shopOrders.status, [SHOP_ORDER_STATUSES.CANCELLED, SHOP_ORDER_STATUSES.REFUNDED])
            )
          )
          .groupBy(shopOrders.itemId),
      ]);

      for (const r of ownedRecords) {
        ownedMap.set(r.itemId, {
          count: r.quantity,
          isPermanent: r.expiresAt === null,
          expiresAt: r.expiresAt || null,
        });
      }

      // 对于非背包授权型商品（如勋章 instant_grant），通过履约处理器查询真实持有态
      if (shop?.getFulfillmentHandler) {
        const itemsByType = new Map();
        for (const item of items) {
          const handler = shop.getFulfillmentHandler(item.type);
          if (handler?.getOwnershipMap) {
            if (!itemsByType.has(item.type)) itemsByType.set(item.type, []);
            itemsByType.get(item.type).push(item);
          }
        }
        for (const [itemType, group] of itemsByType.entries()) {
          const handler = shop.getFulfillmentHandler(itemType);
          const externalMap = await handler.getOwnershipMap({ userId, items: group });
          if (externalMap instanceof Map) {
            for (const [itemId, info] of externalMap.entries()) {
              if (info?.owned) {
                ownedMap.set(itemId, {
                  count: 1,
                  isPermanent: info.isPermanent !== false,
                  expiresAt: info.expiresAt || null,
                });
              }
            }
          }
        }
      }

      purchasedMap = new Map(purchasedRecords.map((r) => [r.itemId, Number(r.totalQty || 0)]));
    }

    // 管理端列表并行批量聚合有效持有数与关联记录数，精准计算 canDelete（零 N+1）
    let holderCountMap = new Map();
    let userItemTotalMap = new Map();
    let orderCountMap = new Map();
    let logCountMap = new Map();

    if (includeStats && items.length > 0) {
      const itemIds = items.map((i) => i.id);
      const activeHolderCondition = and(eq(userItems.status, 'active'), notExpiredCondition(now));
      [holderCountMap, userItemTotalMap, orderCountMap, logCountMap] = await Promise.all([
        countByItemIds(userItems, itemIds, activeHolderCondition),
        countByItemIds(userItems, itemIds),
        countByItemIds(shopOrders, itemIds),
        countByItemIds(userItemLogs, itemIds),
      ]);
    }

    const enrichedItems = items.map((item) => {
      const ownedInfo = ownedMap.get(item.id) || null;
      const holderCount = holderCountMap.get(item.id) || 0;
      const userItemTotal = userItemTotalMap.get(item.id) || 0;
      const orderCount = orderCountMap.get(item.id) || 0;
      const logCount = logCountMap.get(item.id) || 0;
      return {
        ...item,
        stock:
          item.stockMode === STOCK_MODES.CODE_POOL
            ? (poolStockMap.has(item.id) ? poolStockMap.get(item.id) : 0)
            : item.stock,
        fiatPriceFen: getEffectiveFiatPriceFen(item),
        saleStatus: getItemSaleStatus(item, now),
        ...(includeStats
          ? {
              holderCount,
              orderCount,
              canDelete: userItemTotal === 0 && orderCount === 0 && logCount === 0,
            }
          : {}),
        ...(userId
          ? {
              owned: Boolean(ownedInfo),
              ownedPermanent: Boolean(ownedInfo?.isPermanent),
              ownedExpiresAt: ownedInfo?.expiresAt || null,
              ownedCount: ownedInfo?.count || 0,
              purchasedCount: purchasedMap.get(item.id) || 0,
            }
          : {}),
      };
    });

    return {
      items: enrichedItems,
      page,
      limit,
      total,
    };
  } catch (error) {
    console.error('[商城] 获取商品列表失败:', error);
    throw error;
  }
}

/**
 * 获取单个商品详情
 * @param {number} itemId
 * @returns {Promise<Object>}
 */
export async function getShopItemById(itemId) {
  const [item] = await db
    .select()
    .from(shopItems)
    .where(eq(shopItems.id, itemId))
    .limit(1);
  if (!item) return null;
  const liveStock =
    item.stockMode === STOCK_MODES.CODE_POOL
      ? await getAvailablePoolStock(item.id)
      : item.stock;
  return {
    ...item,
    stock: liveStock,
    fiatPriceFen: getEffectiveFiatPriceFen(item),
    saleStatus: getItemSaleStatus(item),
  };
}

/**
 * 购买商品（站内货币结算）
 * @param {number} userId - 用户ID
 * @param {number} itemId - 商品ID
 * @param {number} [quantity=1] - 购买数量
 * @param {{ ledger: object, shop?: object, idempotencyKey?: string, buyerFormData?: object }} [deps] - 依赖注入
 * @returns {Promise<Object>}
 */
export async function buyItem(userId, itemId, quantity = 1, { ledger, shop, idempotencyKey, buyerFormData = null } = {}) {
  if (!ledger) {
    throw shopErr('账本服务不可用', 503, 'LEDGER_UNAVAILABLE');
  }
  // 数量安全校验
  quantity = Math.max(1, Math.floor(Number(quantity) || 1));

  try {
    return await db.transaction(async (tx) => {
      const now = new Date();

      // 0. 订单级幂等重入检查（按买家作用域隔离）
      const scopedIdempotencyKey = scopeIdempotencyKey(userId, idempotencyKey);
      if (scopedIdempotencyKey) {
        const [existingOrder] = await tx
          .select()
          .from(shopOrders)
          .where(
            and(
              eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
              eq(shopOrders.buyerUserId, userId)
            )
          )
          .limit(1);
        if (existingOrder) {
          const [owned] = await tx
            .select()
            .from(userItems)
            .where(and(eq(userItems.userId, userId), eq(userItems.itemId, existingOrder.itemId)))
            .limit(1);
          const acc = await ledger.getAccount(userId, existingOrder.currencyCode, tx);
          return {
            message: '购买成功',
            item: owned || null,
            order: existingOrder,
            balance: Number(acc?.balance || 0),
            deduplicated: true,
          };
        }
      }

      // 1. 获取商品并统一校验可售性、时间窗、站内支付开关、库存与表单
      const [item] = await tx
        .select()
        .from(shopItems)
        .where(eq(shopItems.id, itemId))
        .limit(1);

      const { sanitizedBuyerForm } = validateItemPurchasable(item, {
        orderType: 'purchase',
        paymentChannel: 'ledger',
        quantity,
        buyerFormData,
        now,
      });

      // 2. 加锁校验累计限购与背包持有上限
      const { existingItem, hasActiveExisting } = await lockAndCheckPurchaseQuota(tx, {
        buyerUserId: userId,
        recipientUserId: userId,
        item,
        quantity,
        orderType: 'purchase',
        now,
      });

      const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
      const stockMode = item.stockMode || STOCK_MODES.COUNTER;
      const consumeType = item.consumeType || 'non_consumable';

      // 2.5 调用商品类型履约前置校验（如勋章扩展注册的 'badge' 处理器）
      const itemMeta = parseMetadata(item.metadata);
      const fulfillmentHandler = shop?.getFulfillmentHandler?.(item.type);
      if (fulfillmentHandler?.validateBeforeOrder) {
        await fulfillmentHandler.validateBeforeOrder({
          tx,
          userId,
          recipientUserId: userId,
          item,
          itemMeta,
          quantity,
          buyerFormData: sanitizedBuyerForm,
          source: 'shop_buy',
        });
      }

      // 2.6 卡密池商品加锁校验实时可用余量（扣除进行中的外部支付 pending 订单，防止跨渠道超卖）
      if (stockMode === STOCK_MODES.CODE_POOL) {
        await lockAndAssertCodePoolAvailable(tx, item.id, quantity);
      }

      // 3. 创建订单号并扣款
      const orderNo = generateOrderNo();
      const currencyCode = item.currencyCode;
      const unitPrice = Number(item.price || 0);
      const totalPrice = unitPrice * quantity;
      let newBalance;
      let ledgerTransactionId = null;

      if (totalPrice > 0) {
        try {
          const deductTx = await ledger.deduct({
            userId,
            amount: totalPrice,
            currencyCode,
            type: 'shop_purchase',
            referenceType: 'shop_order',
            referenceId: orderNo,
            idempotencyKey: `shop_order:${orderNo}`,
            description: quantity > 1 ? `购买商品: ${item.name} ×${quantity}` : `购买商品: ${item.name}`,
            metadata: {
              orderNo,
              itemId: item.id,
              itemName: item.name,
              itemType: item.type,
              fulfillmentMode,
              quantity,
            },
            tx,
          });
          newBalance = Number(deductTx.balanceAfter);
          ledgerTransactionId = deductTx.id;
        } catch (error) {
          await rethrowLedgerError(error, { ledger, currencyCode, totalPrice });
        }
      } else {
        const isCurrencyActive = await ledger.isCurrencyActive(currencyCode);
        if (!isCurrencyActive) {
          throw shopErr('该商品所使用的货币暂未启用', 403, 'CURRENCY_INACTIVE');
        }
        const account = await ledger.getAccount(userId, currencyCode, tx);
        newBalance = Number(account?.balance || 0);
      }

      // 4 & 5. 发放背包道具并执行扩展履约处理器（同一事务内，失败整体回滚）
      const { userItem, fulfillmentReceipt } = await grantInventoryAndFulfill(tx, {
        userId,
        recipientUserId: userId,
        item,
        itemMeta,
        existingItem,
        hasActiveExisting,
        quantity,
        orderNo,
        buyerFormData: sanitizedBuyerForm,
        source: 'shop_buy',
        shop,
        now,
      });

      // 6. 原子扣减数字库存（卡密池商品在落单后原子分配卡密）
      if (stockMode !== STOCK_MODES.CODE_POOL && item.stock !== null) {
        const [updatedItem] = await tx
          .update(shopItems)
          .set({
            stock: sql`${shopItems.stock} - ${quantity}`,
          })
          .where(and(eq(shopItems.id, itemId), gte(shopItems.stock, quantity)))
          .returning({ id: shopItems.id });

        if (!updatedItem) {
          throw shopErr('商品库存不足', 400);
        }
      }

      // 7. 落库成交订单快照（异步人工/实物商品进入 awaiting_fulfillment）
      const isAsyncManual = fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
      const orderStatus = isAsyncManual
        ? SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
        : SHOP_ORDER_STATUSES.FULFILLED;

      let [order] = await tx
        .insert(shopOrders)
        .values({
          orderNo,
          buyerUserId: userId,
          recipientUserId: userId,
          orderType: 'purchase',
          itemId: item.id,
          itemSnapshot: buildItemSnapshot(item),
          quantity,
          unitPrice,
          totalAmount: totalPrice,
          currencyCode,
          fulfillmentMode,
          paymentChannel: 'ledger',
          settledCurrency: currencyCode,
          settledUnitAmount: unitPrice,
          settledTotalAmount: totalPrice,
          ledgerTransactionId,
          idempotencyKey: scopedIdempotencyKey,
          status: orderStatus,
          buyerFormData: sanitizedBuyerForm,
          fulfillmentReceipt,
          fulfilledAt: isAsyncManual ? null : now,
          completedAt: isAsyncManual ? null : now,
        })
        .returning();

      // 8. 若为卡密池交付商品，在同一事务内原子分配卡密并写入订单交付物明细
      let deliverables = [];
      if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && stockMode === STOCK_MODES.CODE_POOL) {
        deliverables = await allocateCodesFromPool(tx, {
          itemId: item.id,
          quantity,
          orderId: order.id,
          ownerUserId: userId,
          usageGuide: itemMeta.usageGuide || null,
        });
        const nextReceipt = {
          ...(fulfillmentReceipt || {}),
          deliverableCount: deliverables.length,
          deliverableIds: deliverables.map((d) => d.id),
        };
        const [updatedOrder] = await tx
          .update(shopOrders)
          .set({ fulfillmentReceipt: nextReceipt })
          .where(eq(shopOrders.id, order.id))
          .returning();
        order = updatedOrder;
      }

      return {
        message: isAsyncManual ? '下单成功，请等待发货' : '购买成功',
        item: userItem,
        order,
        deliverables,
        balance: newBalance,
      };
    });
  } catch (error) {
    console.error('[商城] 购买失败:', error);
    throw error;
  }
}

/**
 * 获取用户拥有的商品
 * @param {number} userId
 * @param {Object} options
 * @returns {Promise<Object>}
 */
export async function getUserItems(userId, options = {}) {
  if (!userId) {
    throw new Error('User ID is required');
  }
  const { page = 1, limit = 50, type = null, isEquipped = null } = options;
  const offset = (page - 1) * limit;

  try {
    const conditions = [
      eq(userItems.userId, userId),
      ne(userItems.status, 'exhausted'),
      ne(shopItems.type, 'badge'),
      notExpiredCondition(),
    ];

    if (type) {
      conditions.push(eq(shopItems.type, type));
    }

    if (isEquipped !== null) {
      conditions.push(eq(userItems.isEquipped, isEquipped));
    }

    let query = db
      .select({
        id: userItems.id,
        userId: userItems.userId,
        itemId: userItems.itemId,
        isEquipped: userItems.isEquipped,
        quantity: userItems.quantity,
        status: userItems.status,
        createdAt: userItems.createdAt,
        expiresAt: userItems.expiresAt,
        // 扁平化商品属性
        itemName: shopItems.name,
        itemDescription: shopItems.description,
        itemType: shopItems.type,
        consumeType: shopItems.consumeType,
        price: shopItems.price,
        itemImageUrl: shopItems.imageUrl,
        itemMetadata: shopItems.metadata,
        metadata: userItems.metadata,
      })
      .from(userItems)
      .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
      .where(and(...conditions));

    const items = await query
      .orderBy(desc(userItems.isEquipped), desc(userItems.createdAt))
      .limit(limit)
      .offset(offset);

    // 总数
    let countQuery = db
      .select({ count: count() })
      .from(userItems)
      .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
      .where(and(...conditions));

    const [{ count: total }] = await countQuery;

    return {
      items,
      page,
      limit,
      total,
    };
  } catch (error) {
    console.error('[商城] 获取用户商品失败:', error);
    throw error;
  }
}

/**
 * 获取用户装备的物品
 * @param {number} userId
 * @returns {Promise<Array>}
 */
export async function getUserEquippedItems(userId) {
  try {
    // Reuse getUserItems logic with isEquipped=true
    const result = await getUserItems(userId, { 
      page: 1, 
      limit: 100, // 假设最大装备数量为 100
      isEquipped: true 
    });
    return result.items || [];
  } catch (error) {
    console.error('[商城] 获取用户装备失败:', error);
    return [];
  }
}

/**
 * 装备物品（通过装备槽位注册表控制可装备类型与互斥策略）
 * @param {number} userId
 * @param {number} userItemId - user_items 表的主键 ID (非 shop_items ID)
 * @param {{ shop?: object }} [deps]
 * @returns {Promise<Object>}
 */
export async function equipItem(userId, userItemId, { shop } = {}) {
  try {
    return await db.transaction(async (tx) => {
      // 1. 验证物品归属
      const [userItem] = await tx
        .select({
          id: userItems.id,
          itemId: userItems.itemId,
          type: shopItems.type,
        })
        .from(userItems)
        .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
        .where(
          and(
            eq(userItems.id, userItemId),
            eq(userItems.userId, userId),
            eq(userItems.status, 'active'),
            notExpiredCondition()
          )
        )
        .limit(1);

      if (!userItem) {
        throw shopErr('未找到该物品、已过期或不属于您', 404);
      }

      // 2. 查询已注册的装备槽位配置（默认仅 avatar_frame 为互斥槽位）
      const slot = shop?.getEquipmentSlot
        ? shop.getEquipmentSlot(userItem.type)
        : (userItem.type === 'avatar_frame' ? { exclusive: true } : null);

      if (!slot) {
        throw shopErr('该物品类型不支持装备', 400);
      }

      // 3. 若槽位互斥，先卸下同类型其他已装备物品
      if (slot.exclusive) {
        const equippedSameType = await tx
          .select({ id: userItems.id })
          .from(userItems)
          .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
          .where(
            and(
              eq(userItems.userId, userId),
              eq(userItems.isEquipped, true),
              eq(shopItems.type, userItem.type)
            )
          );

        const idsToUnequip = equippedSameType.map((i) => i.id);
        if (idsToUnequip.length > 0) {
          await tx
            .update(userItems)
            .set({ isEquipped: false })
            .where(inArray(userItems.id, idsToUnequip));
        }
      }

      // 4. 装备新物品
      await tx
        .update(userItems)
        .set({ isEquipped: true })
        .where(eq(userItems.id, userItemId));

      return { message: '装备成功' };
    });
  } catch (error) {
    console.error('[商城] 装备失败:', error);
    throw error;
  }
}

/**
 * 卸下物品
 * @param {number} userId
 * @param {number} userItemId
 * @returns {Promise<Object>}
 */
export async function unequipItem(userId, userItemId) {
  try {
    const result = await db
      .update(userItems)
      .set({ isEquipped: false })
      .where(
        and(
          eq(userItems.id, userItemId),
          eq(userItems.userId, userId)
        )
      )
      .returning();

    if (result.length === 0) {
      throw new Error('未找到该物品或不属于您');
    }

    return { message: '卸下成功' };
  } catch (error) {
    console.error('[商城] 卸下失败:', error);
    throw error;
  }
}

/**
 * 获取用户当前装备的头像框
 * @param {number} userId
 * @returns {Promise<Object|null>}
 */
export async function getEquippedAvatarFrame(userId) {
  try {
    const [frame] = await db
      .select({
        id: userItems.id,
        itemType: shopItems.type,
        itemName: shopItems.name,
        itemMetadata: shopItems.metadata,
        imageUrl: shopItems.imageUrl,
      })
      .from(userItems)
      .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
      .where(
        and(
          eq(userItems.userId, userId),
          eq(userItems.isEquipped, true),
          eq(shopItems.type, 'avatar_frame'),
          notExpiredCondition()
        )
      )
      .limit(1);

    return frame || null;
  } catch (error) {
    console.error('[商城] 获取装备头像框失败:', error);
    return null;
  }
}

// ============= 管理员功能 =============

/**
 * 规范化管理员提交的商品字段，确保定价渠道、时间窗与表单定义合法
 */
function sanitizeShopItemPayload(data, existing = null) {
  const payload = { ...data };

  if (payload.metadata !== undefined) {
    if (payload.metadata && typeof payload.metadata !== 'string') {
      payload.metadata = JSON.stringify(payload.metadata);
    }
    if (payload.metadata === '') payload.metadata = null;
  }

  // 处理数值/可空整数字段
  const parseNullableInt = (val) => {
    if (val === '' || val === null) return null;
    if (val === undefined) return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? Math.floor(n) : null;
  };

  if (payload.stock !== undefined) payload.stock = parseNullableInt(payload.stock);
  if (payload.maxOwn !== undefined) payload.maxOwn = parseNullableInt(payload.maxOwn);
  if (payload.maxPurchasePerUser !== undefined) {
    payload.maxPurchasePerUser = parseNullableInt(payload.maxPurchasePerUser);
  }
  if (payload.durationDays !== undefined) {
    const parsedDays = parseNullableInt(payload.durationDays);
    if (parsedDays !== null && parsedDays <= 0) {
      throw shopErr('有效天数必须为正整数（留空表示永久）', 400, 'INVALID_DURATION_DAYS');
    }
    payload.durationDays = parsedDays;
  }
  if (payload.fiatPriceFen !== undefined) {
    const parsedFiat = parseNullableInt(payload.fiatPriceFen);
    payload.fiatPriceFen = parsedFiat !== null && parsedFiat > 0 ? parsedFiat : null;
  }

  // 兼容旧前端仅通过 metadata.fiatPriceFen 传参的情况
  if (payload.fiatPriceFen === undefined && payload.metadata !== undefined) {
    const meta = parseMetadata(payload.metadata);
    if (Number.isSafeInteger(Number(meta?.fiatPriceFen)) && Number(meta.fiatPriceFen) > 0) {
      payload.fiatPriceFen = Number(meta.fiatPriceFen);
    }
  }

  // 当正式列 fiatPriceFen 明确更新时，同步清理 metadata 中的冗余 fiatPriceFen 防止冲突
  if (payload.fiatPriceFen !== undefined) {
    const baseMetaRaw = payload.metadata !== undefined ? payload.metadata : existing?.metadata;
    if (baseMetaRaw) {
      const parsedMeta = parseMetadata(baseMetaRaw);
      if (parsedMeta && Object.prototype.hasOwnProperty.call(parsedMeta, 'fiatPriceFen')) {
        delete parsedMeta.fiatPriceFen;
        payload.metadata = Object.keys(parsedMeta).length > 0 ? JSON.stringify(parsedMeta) : null;
      }
    }
  }

  // 处理履约模式与库存模式校验
  if (payload.fulfillmentMode !== undefined) {
    if (!VALID_FULFILLMENT_MODES.includes(payload.fulfillmentMode)) {
      throw shopErr(`不支持的履约模式: ${payload.fulfillmentMode}`, 400, 'INVALID_FULFILLMENT_MODE');
    }
  }
  if (payload.stockMode !== undefined) {
    if (!VALID_STOCK_MODES.includes(payload.stockMode)) {
      throw shopErr(`不支持的库存模式: ${payload.stockMode}`, 400, 'INVALID_STOCK_MODE');
    }
    if (payload.stockMode === STOCK_MODES.CODE_POOL || payload.stockMode === STOCK_MODES.UNLIMITED) {
      payload.stock = null;
    }
  }

  // 处理销售时间窗
  const parseNullableDate = (val) => {
    if (val === '' || val === null) return null;
    if (val === undefined) return undefined;
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) {
      throw shopErr('销售时间格式无效', 400, 'INVALID_SALE_TIME');
    }
    return d;
  };
  if (payload.saleStartAt !== undefined) payload.saleStartAt = parseNullableDate(payload.saleStartAt);
  if (payload.saleEndAt !== undefined) payload.saleEndAt = parseNullableDate(payload.saleEndAt);

  // 处理买家表单定义
  if (payload.checkoutSchema !== undefined) {
    payload.checkoutSchema = normalizeCheckoutSchema(payload.checkoutSchema);
  }

  // 合并校验：至少开启一种结算通道；结束时间必须晚于开始时间
  const effectiveAllowLedger =
    payload.allowLedgerPay !== undefined
      ? Boolean(payload.allowLedgerPay)
      : (existing ? existing.allowLedgerPay !== false : true);
  const effectiveFiatFen =
    payload.fiatPriceFen !== undefined
      ? payload.fiatPriceFen
      : (existing ? getEffectiveFiatPriceFen(existing) : null);

  if (!effectiveAllowLedger && (!effectiveFiatFen || effectiveFiatFen <= 0)) {
    throw shopErr('关闭站内货币支付时，必须配置大于 0 的人民币直购价', 400, 'PAYMENT_CHANNEL_REQUIRED');
  }

  const effectiveStart = payload.saleStartAt !== undefined ? payload.saleStartAt : existing?.saleStartAt;
  const effectiveEnd = payload.saleEndAt !== undefined ? payload.saleEndAt : existing?.saleEndAt;
  if (effectiveStart && effectiveEnd && new Date(effectiveEnd) <= new Date(effectiveStart)) {
    throw shopErr('停售时间必须晚于开售时间', 400, 'INVALID_SALE_WINDOW');
  }

  const effectiveType = payload.type !== undefined ? payload.type : existing?.type;
  if (effectiveType === 'badge') {
    payload.fulfillmentMode = FULFILLMENT_MODES.INSTANT_GRANT;
    payload.consumeType = 'non_consumable';
  }

  if (payload.price === undefined && !existing) {
    payload.price = 0;
  }

  return payload;
}

/**
 * 校验商品类型专属配置（如勋章必须为 manual 类型且同一勋章最多关联 1 个在售商品）
 */
async function validateItemTypeConstraints(tx, { type, isActive, metadata, excludeItemId = null, shop = null }) {
  const itemMeta = parseMetadata(metadata);
  const handler = shop?.getFulfillmentHandler?.(type);
  if (handler?.validateItemConfig) {
    await handler.validateItemConfig({ tx, itemMeta, itemId: excludeItemId });
  }

  if (type === 'badge' && isActive !== false) {
    const badgeId = itemMeta?.badgeId ? Number(itemMeta.badgeId) : null;
    if (badgeId) {
      // 加勋章维度事务咨询锁，防止并发创建/上架同一勋章时绕过唯一性校验
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_badge:${badgeId}`}))`);
      const activeBadgeItems = await tx
        .select({ id: shopItems.id, metadata: shopItems.metadata })
        .from(shopItems)
        .where(and(eq(shopItems.type, 'badge'), eq(shopItems.isActive, true)));

      const duplicate = activeBadgeItems.find((row) => {
        if (excludeItemId && row.id === excludeItemId) return false;
        const rowMeta = parseMetadata(row.metadata);
        return Number(rowMeta?.badgeId) === badgeId;
      });
      if (duplicate) {
        throw shopErr(
          '该勋章已关联其他在售商品，每枚勋章最多上架 1 个在售商品',
          409,
          'DUPLICATE_BADGE_ITEM'
        );
      }
    }
  }
}

/**
 * 创建商品
 * @param {Object} data
 * @param {{ shop?: object }} [deps]
 * @returns
 */
export async function createShopItem(data, { shop = null } = {}) {
  const sanitized = sanitizeShopItemPayload(data);

  return await db.transaction(async (tx) => {
    await validateItemTypeConstraints(tx, {
      type: sanitized.type,
      isActive: sanitized.isActive !== false,
      metadata: sanitized.metadata,
      shop,
    });

    const [item] = await tx
      .insert(shopItems)
      .values({
        ...sanitized,
        stock: sanitized.stock === undefined ? null : sanitized.stock,
        maxOwn: sanitized.maxOwn === undefined ? null : sanitized.maxOwn,
        maxPurchasePerUser: sanitized.maxPurchasePerUser === undefined ? null : sanitized.maxPurchasePerUser,
        durationDays: sanitized.durationDays === undefined ? null : sanitized.durationDays,
        fiatPriceFen: sanitized.fiatPriceFen === undefined ? null : sanitized.fiatPriceFen,
      })
      .returning();
    return item;
  });
}

/**
 * 更新商品
 * @param {number} id
 * @param {Object} data
 * @param {{ shop?: object }} [deps]
 * @returns
 */
export async function updateShopItem(id, data, { shop = null } = {}) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(shopItems)
      .where(eq(shopItems.id, id))
      .for('update')
      .limit(1);

    if (!existing) {
      throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
    }

    const updateData = sanitizeShopItemPayload(data, existing);
    const effectiveType = updateData.type !== undefined ? updateData.type : existing.type;
    const effectiveIsActive =
      updateData.isActive !== undefined ? updateData.isActive : existing.isActive;
    const effectiveMetadata =
      updateData.metadata !== undefined ? updateData.metadata : existing.metadata;

    await validateItemTypeConstraints(tx, {
      type: effectiveType,
      isActive: effectiveIsActive,
      metadata: effectiveMetadata,
      excludeItemId: id,
      shop,
    });

    const [item] = await tx
      .update(shopItems)
      .set({ ...updateData })
      .where(eq(shopItems.id, id))
      .returning();
    return item;
  });
}

/**
 * 删除商品（若已有用户持有或存在使用日志，拒绝物理删除以保护资产完整性）
 */
export async function deleteShopItem(id) {
  const [{ count: ownedCount }] = await db
    .select({ count: count() })
    .from(userItems)
    .where(eq(userItems.itemId, id));

  if (Number(ownedCount) > 0) {
    throw shopErr('该商品已有用户持有，无法删除，请改为下架', 409, 'ITEM_IN_USE');
  }

  const [{ count: logCount }] = await db
    .select({ count: count() })
    .from(userItemLogs)
    .where(eq(userItemLogs.itemId, id));

  if (Number(logCount) > 0) {
    throw shopErr('该商品存在历史使用记录，无法删除，请改为下架', 409, 'ITEM_IN_USE');
  }

  const [{ count: orderCount }] = await db
    .select({ count: count() })
    .from(shopOrders)
    .where(eq(shopOrders.itemId, id));

  if (Number(orderCount) > 0) {
    throw shopErr('该商品存在历史订单记录，无法删除，请改为下架', 409, 'ITEM_IN_USE');
  }

  await db.delete(shopItems).where(eq(shopItems.id, id));
  return { message: '删除成功' };
}

/**
 * 根据勋章 ID 自动软下架关联的勋章商品（由 EVENTS.BADGE_DELETED 触发）
 * @param {number} badgeId
 */
export async function disableItemsByBadgeId(badgeId) {
  const numericId = Number(badgeId);
  const activeBadgeItems = await db
    .select({ id: shopItems.id, metadata: shopItems.metadata })
    .from(shopItems)
    .where(and(eq(shopItems.type, 'badge'), eq(shopItems.isActive, true)));

  const itemsToDisable = [];
  for (const item of activeBadgeItems) {
    const meta = parseMetadata(item.metadata);
    if (meta && (meta.badgeId === badgeId || Number(meta.badgeId) === numericId)) {
      itemsToDisable.push(item.id);
    }
  }

  if (itemsToDisable.length > 0) {
    await db
      .update(shopItems)
      .set({ isActive: false })
      .where(inArray(shopItems.id, itemsToDisable));
  }
  return itemsToDisable.length;
}

/**
 * 赠送商品
 * @param {number} senderId - 发送者ID
 * @param {number} receiverId - 接收者ID
 * @param {number} itemId - 商品ID
 * @param {string} message - 赠言
 * @param {number} [quantity=1] - 赠送数量
 * @param {{ ledger: object, shop?: object }} [deps]
 * @returns {Promise<Object>}
 */
export async function giftItem(senderId, receiverId, itemId, message, quantity = 1, { ledger, shop, idempotencyKey, buyerFormData = null } = {}) {
  if (!ledger) {
    throw shopErr('账本服务不可用', 503, 'LEDGER_UNAVAILABLE');
  }
  quantity = Math.max(1, Math.floor(Number(quantity) || 1));

  try {
    const result = await db.transaction(async (tx) => {
      const now = new Date();

      // 0. 订单级幂等重入检查（按赠送者作用域隔离）
      const scopedIdempotencyKey = scopeIdempotencyKey(senderId, idempotencyKey);
      if (scopedIdempotencyKey) {
        const [existingOrder] = await tx
          .select()
          .from(shopOrders)
          .where(
            and(
              eq(shopOrders.idempotencyKey, scopedIdempotencyKey),
              eq(shopOrders.buyerUserId, senderId)
            )
          )
          .limit(1);
        if (existingOrder) {
          const acc = await ledger.getAccount(senderId, existingOrder.currencyCode, tx);
          return {
            message: '赠送成功',
            order: existingOrder,
            balance: Number(acc?.balance || 0),
            deduplicated: true,
            notificationData: null,
          };
        }
      }

      // 1. 获取商品并统一校验可售性、赠送开关、站内支付开关、库存与表单
      const [item] = await tx
        .select()
        .from(shopItems)
        .where(eq(shopItems.id, itemId))
        .limit(1);

      const { sanitizedBuyerForm } = validateItemPurchasable(item, {
        orderType: 'gift',
        paymentChannel: 'ledger',
        quantity,
        buyerFormData,
        now,
      });

      if (senderId === receiverId) {
        throw shopErr('不能赠送给自己，请直接购买', 400);
      }

      // 1.5 获取接收者与发送者信息
      const [receiver] = await tx
        .select()
        .from(users)
        .where(eq(users.id, receiverId))
        .limit(1);

      if (!receiver) throw shopErr('接收用户不存在', 404);

      const [sender] = await tx
        .select({ username: users.username, name: users.name })
        .from(users)
        .where(eq(users.id, senderId))
        .limit(1);

      // 2. 加锁校验买家累计限购与接收者持有上限
      const { existingItem, hasActiveExisting } = await lockAndCheckPurchaseQuota(tx, {
        buyerUserId: senderId,
        recipientUserId: receiverId,
        item,
        quantity,
        orderType: 'gift',
        now,
      });

      const fulfillmentMode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
      const stockMode = item.stockMode || STOCK_MODES.COUNTER;
      const consumeType = item.consumeType || 'non_consumable';

      // 2.5 商品类型履约前置校验（如受赠者是否已拥有该勋章）
      const itemMeta = parseMetadata(item.metadata);
      const fulfillmentHandler = shop?.getFulfillmentHandler?.(item.type);
      if (fulfillmentHandler?.validateBeforeOrder) {
        await fulfillmentHandler.validateBeforeOrder({
          tx,
          userId: senderId,
          recipientUserId: receiverId,
          item,
          itemMeta,
          quantity,
          buyerFormData: sanitizedBuyerForm,
          source: 'shop_gift',
        });
      }

      // 2.6 卡密池商品加锁校验实时可用余量（扣除进行中的外部支付 pending 订单，防止跨渠道超卖）
      if (stockMode === STOCK_MODES.CODE_POOL) {
        await lockAndAssertCodePoolAvailable(tx, item.id, quantity);
      }

      // 3. 通过 LedgerService 在同一事务内扣除发送者余额
      const orderNo = generateOrderNo();
      const currencyCode = item.currencyCode;
      const unitPrice = Number(item.price || 0);
      const totalPrice = unitPrice * quantity;
      let newBalance;
      let ledgerTransactionId = null;

      if (totalPrice > 0) {
        try {
          const deductTx = await ledger.deduct({
            userId: senderId,
            amount: totalPrice,
            currencyCode,
            type: 'gift_sent',
            referenceType: 'shop_order',
            referenceId: orderNo,
            idempotencyKey: `shop_order:${orderNo}`,
            relatedUserId: receiverId,
            description:
              quantity > 1
                ? `赠送给 ${receiver.name || receiver.username || '用户'}: ${item.name} ×${quantity}`
                : `赠送给 ${receiver.name || receiver.username || '用户'}: ${item.name}`,
            metadata: {
              orderNo,
              receiverId,
              itemId,
              quantity,
              fulfillmentMode,
              message,
              giftedAt: now.toISOString(),
            },
            tx,
          });
          newBalance = Number(deductTx.balanceAfter);
          ledgerTransactionId = deductTx.id;
        } catch (error) {
          await rethrowLedgerError(error, { ledger, currencyCode, totalPrice });
        }
      } else {
        const isCurrencyActive = await ledger.isCurrencyActive(currencyCode);
        if (!isCurrencyActive) {
          throw shopErr('该商品所使用的货币暂未启用', 403, 'CURRENCY_INACTIVE');
        }
        const account = await ledger.getAccount(senderId, currencyCode, tx);
        newBalance = Number(account?.balance || 0);
      }

      // 4 & 5. 发放给受赠人并执行扩展履约处理器（同一事务内，失败则整体回滚）
      const giftMeta = JSON.stringify({
        fromUserId: senderId,
        fromUsername: sender?.username,
        fromName: sender?.name || null,
        message,
        giftedAt: now.toISOString(),
      });

      const { fulfillmentReceipt } = await grantInventoryAndFulfill(tx, {
        userId: senderId,
        recipientUserId: receiverId,
        item,
        itemMeta,
        existingItem,
        hasActiveExisting,
        quantity,
        itemMetadataStr: giftMeta,
        orderNo,
        buyerFormData: sanitizedBuyerForm,
        source: 'shop_gift',
        shop,
        now,
      });

      // 6. 原子扣减数字库存（卡密池商品在落单后原子分配卡密）
      if (stockMode !== STOCK_MODES.CODE_POOL && item.stock !== null) {
        const [updatedItem] = await tx
          .update(shopItems)
          .set({ stock: sql`${shopItems.stock} - ${quantity}` })
          .where(and(eq(shopItems.id, itemId), gte(shopItems.stock, quantity)))
          .returning({ id: shopItems.id });

        if (!updatedItem) {
          throw shopErr('商品库存不足', 400);
        }
      }

      // 7. 落库赠送订单快照
      const isAsyncManual = fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
      const orderStatus = isAsyncManual
        ? SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
        : SHOP_ORDER_STATUSES.FULFILLED;

      let [order] = await tx
        .insert(shopOrders)
        .values({
          orderNo,
          buyerUserId: senderId,
          recipientUserId: receiverId,
          orderType: 'gift',
          itemId: item.id,
          itemSnapshot: buildItemSnapshot(item),
          quantity,
          unitPrice,
          totalAmount: totalPrice,
          currencyCode,
          fulfillmentMode,
          paymentChannel: 'ledger',
          settledCurrency: currencyCode,
          settledUnitAmount: unitPrice,
          settledTotalAmount: totalPrice,
          ledgerTransactionId,
          idempotencyKey: scopedIdempotencyKey,
          status: orderStatus,
          giftMessage: message || null,
          buyerFormData: sanitizedBuyerForm,
          fulfillmentReceipt,
          fulfilledAt: isAsyncManual ? null : now,
          completedAt: isAsyncManual ? null : now,
        })
        .returning();

      // 8. 若为卡密池交付商品，在同一事务内原子分配卡密给受赠人
      if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && stockMode === STOCK_MODES.CODE_POOL) {
        const deliverables = await allocateCodesFromPool(tx, {
          itemId: item.id,
          quantity,
          orderId: order.id,
          ownerUserId: receiverId,
          usageGuide: itemMeta.usageGuide || null,
        });
        const nextReceipt = {
          ...(fulfillmentReceipt || {}),
          deliverableCount: deliverables.length,
          deliverableIds: deliverables.map((d) => d.id),
        };
        const [updatedOrder] = await tx
          .update(shopOrders)
          .set({ fulfillmentReceipt: nextReceipt })
          .where(eq(shopOrders.id, order.id))
          .returning();
        order = updatedOrder;
      }

      return {
        message: isAsyncManual ? '赠送下单成功，请等待发货' : '赠送成功',
        order,
        balance: newBalance,
        // 返回通知所需数据
        notificationData: {
          receiverId,
          senderId,
          itemName: item.name,
          itemId: item.id,
          giftMessage: message,
        },
      };
    });

    // 事务成功后发送通知（独立于事务，幂等重入不重复发通知）
    if (result.notificationData) {
      try {
        await notificationService.send({
          userId: result.notificationData.receiverId,
          type: 'gift_received',
          triggeredByUserId: result.notificationData.senderId,
          targetType: 'item',
          targetId: result.notificationData.itemId,
          actionUrl: '/profile/items',
          message: `你收到了一份礼物：${result.notificationData.itemName}`,
          metadata: {
            itemId: result.notificationData.itemId,
            itemName: result.notificationData.itemName,
            message: result.notificationData.giftMessage,
          },
        });
      } catch (notifyError) {
        console.error('[商城] 发送礼物通知失败:', notifyError);
      }
    }

    return {
      message: result.message,
      order: result.order,
      balance: result.balance,
      ...(result.deduplicated ? { deduplicated: true } : {}),
    };
  } catch (error) {
    console.error('[商城] 赠送失败:', error);
    throw error;
  }
}

// ============= 道具使用/激活 =============

/**
 * 使用瞬时消耗品（改名卡、置顶卡等）
 * action 从 shopItems.metadata.action 读取，前端只传运行时参数
 *
 * @param {number} userId - 用户 ID
 * @param {number} userItemId - user_items 表主键 ID
 * @param {Object} [useData] - 运行时参数（前端传入）
 * @param {string} [useData.targetType] - 目标类型（如 'topic'）
 * @param {number} [useData.targetId] - 目标 ID（如帖子 ID）
 * @param {Object} [useData.metadata] - 附加参数（如 { newUsername }）
 * @returns {Promise<Object>}
 */
export async function useItem(userId, userItemId, useData = {}, { shop } = {}) {
  try {
    return await db.transaction(async (tx) => {
      // 1. 仅锁定 user_items 目标行（避免顺带锁住 shop_items 公共商品行）
      const [owned] = await tx
        .select()
        .from(userItems)
        .where(
          and(
            eq(userItems.id, userItemId),
            eq(userItems.userId, userId)
          )
        )
        .for('update')
        .limit(1);

      if (!owned) {
        throw shopErr('未找到该物品或不属于您', 404);
      }

      const [shopItem] = await tx
        .select({
          consumeType: shopItems.consumeType,
          itemName: shopItems.name,
          itemType: shopItems.type,
          itemMetadata: shopItems.metadata,
        })
        .from(shopItems)
        .where(eq(shopItems.id, owned.itemId))
        .limit(1);

      if (!shopItem) {
        throw shopErr('商品定义不存在', 404);
      }

      if (shopItem.consumeType !== 'consumable') {
        throw shopErr('该物品不是消耗品，无法使用', 400);
      }

      if (owned.expiresAt && new Date(owned.expiresAt) <= new Date()) {
        throw shopErr('该物品已过期', 400);
      }

      if (owned.status !== 'active' || owned.quantity <= 0) {
        throw shopErr('该物品数量不足或不可用', 400);
      }

      // 解析商品 metadata，获取 action 等配置
      const itemMeta = parseMetadata(shopItem.itemMetadata);
      const action = itemMeta.action || 'generic_use';

      // 2. 若已注册对应动作处理器，在同一事务内执行真实业务效果
      let actionResult = null;
      const actionHandler = shop?.getItemActionHandler?.(action);
      if (actionHandler) {
        actionResult = await actionHandler({
          tx,
          userId,
          owned,
          shopItem,
          itemMeta,
          useData,
        });
      }

      // 3. 扣减数量
      const newQuantity = owned.quantity - 1;
      const newStatus = newQuantity <= 0 ? 'exhausted' : 'active';

      await tx
        .update(userItems)
        .set({ quantity: newQuantity, status: newStatus })
        .where(eq(userItems.id, userItemId));

      // 4. 写入使用日志
      const [log] = await tx
        .insert(userItemLogs)
        .values({
          userId,
          itemId: owned.itemId,
          userItemId,
          action, // 从商品 metadata 读取
          targetType: useData.targetType || null,
          targetId: useData.targetId || null,
          quantityUsed: 1,
          status: 'completed',
          metadata: JSON.stringify({
            ...itemMeta, // 保留商品配置快照
            ...(useData.metadata || {}), // 合并运行时参数
            ...(actionResult ? { actionResult } : {}),
          }),
        })
        .returning();

      return {
        message: '使用成功',
        action,
        actionResult,
        log,
        remainingQuantity: newQuantity,
      };
    });
  } catch (error) {
    console.error('[商城] 使用道具失败:', error);
    throw error;
  }
}

// ============= 订单查询与面向 P2 外部支付的订单生命周期 =============

/**
 * 查询商城订单列表（附带买家/受赠者用户名、商品快照解析与币种展示信息）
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
    conditions.push(
      or(eq(shopOrders.buyerUserId, userId), eq(shopOrders.recipientUserId, userId))
    );
  }
  if (status) {
    conditions.push(eq(shopOrders.status, status));
  }
  if (fulfillmentMode) {
    conditions.push(eq(shopOrders.fulfillmentMode, fulfillmentMode));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const rows = await db
    .select()
    .from(shopOrders)
    .where(whereClause)
    .orderBy(desc(shopOrders.createdAt))
    .limit(limit)
    .offset(offset);

  const [{ count: total }] = await db
    .select({ count: count() })
    .from(shopOrders)
    .where(whereClause);

  // 批量补齐用户信息与币种展示元数据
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
        .filter((c) => Boolean(c) && c !== 'CNY')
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
  const deliverableCountMap = new Map(deliverableCountRows.map((r) => [r.orderId, Number(r.count || 0)]));

  const items = rows.map((row) => {
    const snapshot = parseMetadata(row.itemSnapshot);
    const buyer = row.buyerUserId ? userMap.get(row.buyerUserId) : null;
    const recipient = row.recipientUserId ? userMap.get(row.recipientUserId) : null;
    const curr = currencyMap.get(row.currencyCode);
    const effectiveSettledCurrency = row.settledCurrency || row.currencyCode;
    const isFiatSettled = effectiveSettledCurrency === 'CNY';
    const settledCurrMeta = isFiatSettled
      ? { name: '人民币', symbol: '¥', precision: 2 }
      : (currencyMap.get(effectiveSettledCurrency) || curr);

    return {
      ...row,
      itemName: snapshot.name || `商品 #${row.itemId}`,
      itemType: snapshot.type || 'custom',
      itemCategory: snapshot.category || 'general',
      itemImageUrl: snapshot.imageUrl || null,
      fulfillmentMode: row.fulfillmentMode || snapshot.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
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
 * 创建待支付商城订单（外部支付直购：预扣库存 + 落 pending 订单快照，含实付法币金额与买家表单）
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

  const run = async (trx) => {
    const now = new Date();
    const scopedIdempotencyKey = scopeIdempotencyKey(buyerUserId, idempotencyKey);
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
    const effectiveSettledTotal = settledTotalAmount !== null ? Number(settledTotalAmount) : effectiveSettledUnit * quantity;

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

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 履约待支付商城订单（外部支付成功 Webhook 在同一 tx 内调用，幂等安全）
 */
export async function fulfillOrder(orderNo, { tx = null, paymentOrderNo = null, shop = null } = {}) {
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
    if (order.status !== SHOP_ORDER_STATUSES.PENDING && order.status !== SHOP_ORDER_STATUSES.PAID) {
      throw shopErr(`订单状态 '${order.status}' 不允许履约`, 400);
    }

    const [item] = await trx.select().from(shopItems).where(eq(shopItems.id, order.itemId)).limit(1);
    if (!item) throw shopErr('商品定义不存在', 404);

    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const fulfillmentMode = order.fulfillmentMode || item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
    const itemMeta = parseMetadata(item.metadata);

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

    let { userItem, fulfillmentReceipt } = await grantInventoryAndFulfill(trx, {
      userId: order.buyerUserId,
      recipientUserId,
      item,
      itemMeta,
      existingItem,
      hasActiveExisting,
      quantity: order.quantity,
      itemMetadataStr: giftMeta,
      orderNo: order.orderNo,
      buyerFormData: order.buyerFormData || null,
      source: order.orderType === 'gift' ? 'shop_gift' : 'shop_buy',
      shop,
      now,
    });

    // 若为卡密池交付商品，在支付回调履约时原子分配卡密并落库交付物明细
    let deliverables = [];
    const stockMode = item.stockMode || STOCK_MODES.COUNTER;
    if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY && stockMode === STOCK_MODES.CODE_POOL) {
      deliverables = await allocateCodesFromPool(trx, {
        itemId: item.id,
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

    const isAsyncManual = fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL;
    const nextStatus = isAsyncManual
      ? SHOP_ORDER_STATUSES.AWAITING_FULFILLMENT
      : SHOP_ORDER_STATUSES.FULFILLED;

    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: nextStatus,
        ...(fulfillmentReceipt ? { fulfillmentReceipt } : {}),
        ...(isAsyncManual ? {} : { fulfilledAt: now, completedAt: now }),
        ...(paymentOrderNo ? { paymentOrderNo } : {}),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    const notificationData = order.orderType === 'gift' && recipientUserId !== order.buyerUserId
      ? {
          receiverId: recipientUserId,
          senderId: order.buyerUserId,
          itemName: item.name,
          itemId: item.id,
          giftMessage: order.giftMessage || null,
        }
      : null;

    return { order: updatedOrder, item: userItem, notificationData };
  };

  const result = tx ? await run(tx) : await db.transaction(run);

  // 外部支付赠送订单履约成功后异步补发礼物通知（不阻塞或回滚履约事务）
  if (result.notificationData && !result.deduplicated) {
    const notifyPayload = {
      userId: result.notificationData.receiverId,
      type: 'gift_received',
      triggeredByUserId: result.notificationData.senderId,
      targetType: 'item',
      targetId: result.notificationData.itemId,
      actionUrl: '/profile/items',
      message: `你收到了一份礼物：${result.notificationData.itemName}`,
      metadata: {
        itemId: result.notificationData.itemId,
        itemName: result.notificationData.itemName,
        message: result.notificationData.giftMessage,
      },
    };
    const dispatchNotify = async () => {
      try {
        await notificationService.send(notifyPayload);
      } catch (notifyError) {
        console.error('[商城] 履约后发送礼物通知失败:', notifyError);
      }
    };
    if (tx) {
      setImmediate(dispatchNotify);
    } else {
      await dispatchNotify();
    }
  }

  return {
    order: result.order,
    ...(result.item ? { item: result.item } : {}),
    ...(result.deduplicated ? { deduplicated: true } : {}),
  };
}

/**
 * 取消待支付商城订单并归还预扣库存（P2 支付超时关单调用）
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
    if (order.status === 'cancelled') return { order, deduplicated: true };
    if (order.status !== 'pending') {
      throw shopErr(`订单状态 '${order.status}' 无法取消`, 400);
    }

    // 若为限量数字库存商品，归还预扣库存（卡密池商品未扣数字库存，无需归还）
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
        status: 'cancelled',
        metadata: JSON.stringify({ ...meta, ...(reason ? { cancelReason: reason } : {}) }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return { order: updatedOrder };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 退款商城订单（支持即时单与异步发货单，按履约状态与商品类型处理器执行差异化收回与库存回滚）
 */
export async function refundOrder(
  orderNo,
  { tx = null, reason = null, ledger = null, shop = null, force = false, restock = null } = {}
) {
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
      SHOP_ORDER_STATUSES.PAID,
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
    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const fulfillmentMode = order.fulfillmentMode || item?.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
    const itemMeta = item ? parseMetadata(item.metadata) : {};
    const handler = item ? shop?.getFulfillmentHandler?.(item.type) : null;

    // 1. 仅背包型商品查询并校验/回收 user_items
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

    // 1.5 调用商品类型退款前置校验（如卡密已查看/特殊权益已消费等）
    if (handler?.canRefund) {
      await handler.canRefund({
        tx: trx,
        order,
        item,
        itemMeta,
        owned,
        force,
      });
    }

    if (fulfillmentMode === FULFILLMENT_MODES.INSTANT_INVENTORY && recipientUserId) {
      const isConsumable = (item?.consumeType || 'non_consumable') === 'consumable';
      if (isConsumable && !force && (!owned || owned.quantity < order.quantity)) {
        throw shopErr(
          '该订单包含的消耗品已被使用，无法自动回收；如需继续退款请勾选「强制退款」',
          400,
          'CONSUMABLE_ALREADY_USED'
        );
      }

      if (owned) {
        const orderSnap = parseMetadata(order.itemSnapshot);
        const receiptDays = order.fulfillmentReceipt?.durationDays;
        const deductDays =
          receiptDays !== undefined
            ? (receiptDays && Number(receiptDays) > 0 ? Math.floor(Number(receiptDays)) : null)
            : orderSnap?.durationDays && Number(orderSnap.durationDays) > 0
              ? Math.floor(Number(orderSnap.durationDays)) * order.quantity
              : null;

        if (!isConsumable && deductDays) {
          // 限时订单退款：仅按该订单授予天数扣减（不吞掉后续续期，也不回收已升级为永久的道具）
          if (owned.expiresAt !== null) {
            const nextExp = new Date(new Date(owned.expiresAt).getTime() - deductDays * MS_PER_DAY);
            if (nextExp > now) {
              await trx
                .update(userItems)
                .set({
                  expiresAt: nextExp,
                  status: 'active',
                  quantity: Math.max(1, owned.quantity),
                })
                .where(eq(userItems.id, owned.id));
            } else {
              await trx
                .update(userItems)
                .set({ quantity: 0, status: 'exhausted', isEquipped: false })
                .where(eq(userItems.id, owned.id));
            }
          }
        } else {
          const prevExpRaw = order.fulfillmentReceipt?.previousExpiresAt;
          const prevExp = prevExpRaw ? new Date(prevExpRaw) : null;
          if (!isConsumable && prevExp && !Number.isNaN(prevExp.getTime()) && prevExp > now) {
            // 限时升级永久后退款：无损恢复升级前的有效到期时间
            await trx
              .update(userItems)
              .set({
                expiresAt: prevExp,
                status: 'active',
                quantity: Math.max(1, owned.quantity),
              })
              .where(eq(userItems.id, owned.id));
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
    }

    // 2. 触发商品类型收回逻辑（如撤销勋章）
    if (recipientUserId && item && handler?.revoke) {
      await handler.revoke({
        tx: trx,
        userId: order.buyerUserId,
        recipientUserId,
        item,
        itemMeta,
        quantity: order.quantity,
        order,
        force,
      });
    }

    // 2.5 若为卡密交付订单，校验是否已查看并撤销交付物（未查看时自动归还卡密池名额）
    if (fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
      await revokeOrderDeliverables(trx, order.id, {
        force,
        restock: restock !== false,
      });
    }

    // 3. 归还限量数字库存（卡密池已由 revokeOrderDeliverables 处理；已发货实物默认不自动补库存）
    const isCodePool = item?.stockMode === STOCK_MODES.CODE_POOL;
    const isShippedAsync =
      fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
      (order.status === SHOP_ORDER_STATUSES.SHIPPED || order.status === SHOP_ORDER_STATUSES.FULFILLED);
    const shouldRestock = !isCodePool && (typeof restock === 'boolean' ? restock : !isShippedAsync);

    if (shouldRestock) {
      await trx
        .update(shopItems)
        .set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
        .where(and(eq(shopItems.id, order.itemId), sql`${shopItems.stock} IS NOT NULL`));
    }

    // 4. 若为站内账本扣款且传入 ledger，自动冲正原扣款流水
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

  return tx ? await run(tx) : await db.transaction(run);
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

    if (!order) {
      throw shopErr('订单不存在', 404, 'ORDER_NOT_FOUND');
    }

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

  // 首次发货后发送站内通知（失败不回滚发货事务）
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

    if (!order) {
      throw shopErr('订单不存在', 404, 'ORDER_NOT_FOUND');
    }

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
        completedAt: now,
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
 * 定时自动确认超过指定天数的已发货订单（供 fastify.cleanup 调用）
 */
export async function autoCompleteShippedOrders(days = 14) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const completed = await db
    .update(shopOrders)
    .set({
      status: SHOP_ORDER_STATUSES.FULFILLED,
      fulfilledAt: now,
      completedAt: now,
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
 * 管理员手动发放商城物品给指定用户（支持下架/非卖品头像框、勋章与背包道具，支持自定义有效天数或永久）
 * @param {object} params
 * @param {number} params.operatorUserId
 * @param {number} params.userId
 * @param {number} params.itemId
 * @param {number|null|undefined} [params.durationDays] - undefined=沿用商品默认有效天数，null=永久，>0=指定天数
 * @param {number} [params.quantity=1]
 * @param {string} [params.reason='']
 * @param {object} [params.shop=null]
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

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [targetUser] = await tx
      .select({ id: users.id, username: users.username, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!targetUser) {
      throw shopErr('目标用户不存在', 404, 'USER_NOT_FOUND');
    }

    const [item] = await tx
      .select()
      .from(shopItems)
      .where(eq(shopItems.id, itemId))
      .limit(1);

    if (!item) {
      throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
    }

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

    // 与购买/赠送对齐加接收人维度事务咨询锁，防止并发首次发放/购买撞 user_items 唯一键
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
      now,
    });

    const [order] = await tx
      .insert(shopOrders)
      .values({
        orderNo,
        buyerUserId: operatorUserId || userId,
        recipientUserId: userId,
        orderType: 'gift',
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
        completedAt: now,
        metadata: JSON.stringify({
          operatorUserId: operatorUserId || null,
          reason: normalizedReason || '管理员手动发放',
          durationDays: effectiveDurationDays,
        }),
      })
      .returning();

    return {
      order,
      userItem,
      item,
      effectiveDurationDays,
      targetUser,
    };
  });

  // 事务成功后异步通知目标用户
  const actionUrl = resolveShopItemActionUrl(result.item.type);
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

