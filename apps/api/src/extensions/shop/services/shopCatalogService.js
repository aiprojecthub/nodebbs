import db from '../../../db/index.js';
import { shopItems, shopOrders, userItems, userItemLogs, shopCodePool } from '../schema.js';
import { eq, ne, and, desc, asc, count, inArray, notInArray, sql } from 'drizzle-orm';
import {
  FULFILLMENT_MODES,
  VALID_FULFILLMENT_MODES,
  STOCK_MODES,
  VALID_STOCK_MODES,
  SHOP_ORDER_STATUSES,
  normalizeCheckoutSchema,
  getItemSaleStatus,
} from '../constants.js';
import { getAvailablePoolStock, getBatchAvailablePoolStock } from './codePoolService.js';
import {
  shopErr,
  parseMetadata,
  getEffectiveFiatPriceFen,
  notExpiredCondition,
} from './shopHelpers.js';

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
 * 为商品列表批量查询用户持有态与累计购买数（支持背包型与外部授权型履约处理器）
 */
async function loadUserItemStates(userId, items, shop, now) {
  const ownedMap = new Map();
  let purchasedMap = new Map();
  if (!userId || items.length === 0) {
    return { ownedMap, purchasedMap };
  }

  const itemIds = items.map((i) => i.id);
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
  return { ownedMap, purchasedMap };
}

/**
 * 获取商店商品列表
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

  let query = db.select().from(shopItems);
  const conditions = [];
  if (typeof isActive === 'boolean') conditions.push(eq(shopItems.isActive, isActive));
  if (type) conditions.push(eq(shopItems.type, type));
  if (category) conditions.push(eq(shopItems.category, category));
  if (fulfillmentMode) conditions.push(eq(shopItems.fulfillmentMode, fulfillmentMode));

  if (conditions.length > 0) {
    query = query.where(and(...conditions));
  }

  const items = await query
    .orderBy(asc(shopItems.displayOrder), desc(shopItems.createdAt))
    .limit(limit)
    .offset(offset);

  let countQuery = db.select({ count: count() }).from(shopItems);
  if (conditions.length > 0) {
    countQuery = countQuery.where(and(...conditions));
  }
  const [{ count: total }] = await countQuery;

  const now = new Date();
  const codePoolItemIds = items
    .filter((i) => i.stockMode === STOCK_MODES.CODE_POOL)
    .map((i) => i.id);
  const poolStockMap =
    codePoolItemIds.length > 0 ? await getBatchAvailablePoolStock(codePoolItemIds) : new Map();

  const { ownedMap, purchasedMap } = await loadUserItemStates(userId, items, shop, now);

  let holderCountMap = new Map();
  let userItemTotalMap = new Map();
  let orderCountMap = new Map();
  let logCountMap = new Map();
  let codePoolCountMap = new Map();

  if (includeStats && items.length > 0) {
    const itemIds = items.map((i) => i.id);
    const activeHolderCondition = and(eq(userItems.status, 'active'), notExpiredCondition(now));
    [holderCountMap, userItemTotalMap, orderCountMap, logCountMap, codePoolCountMap] =
      await Promise.all([
        countByItemIds(userItems, itemIds, activeHolderCondition),
        countByItemIds(userItems, itemIds),
        countByItemIds(shopOrders, itemIds),
        countByItemIds(userItemLogs, itemIds),
        countByItemIds(shopCodePool, itemIds),
      ]);

    // 外部授权型商品（如勋章 instant_grant）委托履约处理器补齐真实持有数
    if (shop?.getFulfillmentHandler) {
      const itemsByType = new Map();
      for (const item of items) {
        const handler = shop.getFulfillmentHandler(item.type);
        if (handler?.getHolderCountMap) {
          if (!itemsByType.has(item.type)) itemsByType.set(item.type, []);
          itemsByType.get(item.type).push(item);
        }
      }
      for (const [itemType, group] of itemsByType.entries()) {
        const handler = shop.getFulfillmentHandler(itemType);
        const externalCounts = await handler.getHolderCountMap({ items: group });
        if (externalCounts instanceof Map) {
          for (const [itemId, cnt] of externalCounts.entries()) {
            holderCountMap.set(itemId, Number(cnt || 0));
          }
        }
      }
    }
  }

  const enrichedItems = items.map((item) => {
    const ownedInfo = ownedMap.get(item.id) || null;
    const holderCount = holderCountMap.get(item.id) || 0;
    const userItemTotal = userItemTotalMap.get(item.id) || 0;
    const orderCount = orderCountMap.get(item.id) || 0;
    const logCount = logCountMap.get(item.id) || 0;
    const codePoolCount = codePoolCountMap.get(item.id) || 0;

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
            canDelete:
              userItemTotal === 0 && orderCount === 0 && logCount === 0 && codePoolCount === 0,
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
}

/**
 * 获取单个商品详情（非管理员不可读取已下架商品；登录态补齐 owned/purchasedCount）
 */
export async function getShopItemById(
  itemId,
  { includeInactive = false, userId = null, shop = null } = {}
) {
  const [item] = await db.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  if (!item) return null;
  if (!includeInactive && !item.isActive) return null;

  const now = new Date();
  const [liveStock, userState] = await Promise.all([
    item.stockMode === STOCK_MODES.CODE_POOL
      ? getAvailablePoolStock(item.id)
      : Promise.resolve(item.stock),
    loadUserItemStates(userId, [item], shop, now),
  ]);

  const ownedInfo = userState.ownedMap.get(item.id) || null;

  return {
    ...item,
    stock: liveStock,
    fiatPriceFen: getEffectiveFiatPriceFen(item),
    saleStatus: getItemSaleStatus(item, now),
    ...(userId
      ? {
          owned: Boolean(ownedInfo),
          ownedPermanent: Boolean(ownedInfo?.isPermanent),
          ownedExpiresAt: ownedInfo?.expiresAt || null,
          ownedCount: ownedInfo?.count || 0,
          purchasedCount: userState.purchasedMap.get(item.id) || 0,
        }
      : {}),
  };
}

/**
 * 规范化管理员提交的商品字段，严格校验定价渠道、时间窗与属性合法组合
 */
function sanitizeShopItemPayload(data, existing = null, shop = null) {
  const payload = { ...data };

  if (payload.metadata !== undefined) {
    if (payload.metadata && typeof payload.metadata !== 'string') {
      payload.metadata = JSON.stringify(payload.metadata);
    }
    if (payload.metadata === '') payload.metadata = null;
  }

  const parseNullableInt = (val) => {
    if (val === '' || val === null) return null;
    if (val === undefined) return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? Math.floor(n) : null;
  };

  if (payload.stock !== undefined) payload.stock = parseNullableInt(payload.stock);
  if (payload.maxOwn !== undefined) {
    const parsedMaxOwn = parseNullableInt(payload.maxOwn);
    if (parsedMaxOwn !== null && parsedMaxOwn <= 0) {
      throw shopErr('持有上限必须为正整数', 400, 'INVALID_MAX_OWN');
    }
    payload.maxOwn = parsedMaxOwn;
  }
  if (payload.maxPurchasePerUser !== undefined) {
    const parsedMaxPurchase = parseNullableInt(payload.maxPurchasePerUser);
    if (parsedMaxPurchase !== null && parsedMaxPurchase <= 0) {
      throw shopErr('累计限购数量必须为正整数', 400, 'INVALID_MAX_PURCHASE');
    }
    payload.maxPurchasePerUser = parsedMaxPurchase;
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

  // 同步清理 metadata 中的冗余 fiatPriceFen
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

  // 兼容旧客户端传入 'unlimited'，统一归一为 counter + stock=null
  if (payload.stockMode === 'unlimited') {
    payload.stockMode = STOCK_MODES.COUNTER;
    payload.stock = null;
  }

  if (payload.fulfillmentMode !== undefined && !VALID_FULFILLMENT_MODES.includes(payload.fulfillmentMode)) {
    throw shopErr(`不支持的履约模式: ${payload.fulfillmentMode}`, 400, 'INVALID_FULFILLMENT_MODE');
  }
  if (payload.stockMode !== undefined && !VALID_STOCK_MODES.includes(payload.stockMode)) {
    throw shopErr(`不支持的库存模式: ${payload.stockMode}`, 400, 'INVALID_STOCK_MODE');
  }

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

  if (payload.checkoutSchema !== undefined) {
    payload.checkoutSchema = normalizeCheckoutSchema(payload.checkoutSchema);
  }

  // 合并校验：至少开启一种结算通道
  const effectiveAllowLedger =
    payload.allowLedgerPay !== undefined
      ? Boolean(payload.allowLedgerPay)
      : existing
        ? existing.allowLedgerPay !== false
        : true;
  const effectiveFiatFen =
    payload.fiatPriceFen !== undefined
      ? payload.fiatPriceFen
      : existing
        ? getEffectiveFiatPriceFen(existing)
        : null;

  if (!effectiveAllowLedger && (!effectiveFiatFen || effectiveFiatFen <= 0)) {
    throw shopErr('关闭站内货币支付时，必须配置大于 0 的人民币直购价', 400, 'PAYMENT_CHANNEL_REQUIRED');
  }

  // 时间窗合法性校验
  const effectiveStart = payload.saleStartAt !== undefined ? payload.saleStartAt : existing?.saleStartAt;
  const effectiveEnd = payload.saleEndAt !== undefined ? payload.saleEndAt : existing?.saleEndAt;
  if (effectiveStart && effectiveEnd && new Date(effectiveEnd) <= new Date(effectiveStart)) {
    throw shopErr('停售时间必须晚于开售时间', 400, 'INVALID_SALE_WINDOW');
  }

  // 若对应商品类型注册了履约处理器，按处理器声明强制归一履约/消耗模式（替代硬编码 type === 'badge'）
  const effectiveType = payload.type !== undefined ? payload.type : existing?.type;
  const handler = shop?.getFulfillmentHandler?.(effectiveType);
  if (handler?.forceFulfillmentMode) {
    payload.fulfillmentMode = handler.forceFulfillmentMode;
  }
  if (handler?.forceConsumeType) {
    payload.consumeType = handler.forceConsumeType;
  }

  // 严格校验 fulfillmentMode / stockMode / handler 合法组合，防止静默空履约
  const effectiveFulfillmentMode =
    payload.fulfillmentMode !== undefined
      ? payload.fulfillmentMode
      : existing?.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const effectiveStockMode =
    payload.stockMode !== undefined
      ? payload.stockMode
      : existing?.stockMode || STOCK_MODES.COUNTER;

  if (effectiveFulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY) {
    if (effectiveStockMode !== STOCK_MODES.CODE_POOL) {
      throw shopErr('卡密自动交付商品必须使用卡密池库存模式（code_pool）', 400, 'INVALID_MODE_COMBINATION');
    }
    payload.stock = null;
  } else if (effectiveStockMode === STOCK_MODES.CODE_POOL) {
    throw shopErr('卡密池库存模式仅适用于卡密自动交付（code_delivery）商品', 400, 'INVALID_MODE_COMBINATION');
  }

  if (effectiveFulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT && !handler?.fulfill) {
    throw shopErr(
      `商品类型「${effectiveType}」未注册即时授权履约处理器，不可使用 instant_grant 模式`,
      400,
      'FULFILLMENT_HANDLER_MISSING'
    );
  }

  if (payload.price === undefined && !existing) {
    payload.price = 0;
  }

  return payload;
}

/**
 * 委托已注册的履约处理器校验商品专属配置（如勋章扩展自行校验唯一性与 manual 类型）
 */
async function validateItemTypeConstraints(tx, { type, isActive, metadata, excludeItemId = null, shop = null }) {
  const itemMeta = parseMetadata(metadata);
  const handler = shop?.getFulfillmentHandler?.(type);
  if (handler?.validateItemConfig) {
    await handler.validateItemConfig({
      tx,
      itemMeta,
      itemId: excludeItemId,
      isActive,
      findActiveItemsByType: async (targetType = type) =>
        tx
          .select({ id: shopItems.id, metadata: shopItems.metadata })
          .from(shopItems)
          .where(and(eq(shopItems.type, targetType), eq(shopItems.isActive, true))),
    });
  }
}

/**
 * 创建商品
 */
export async function createShopItem(data, { shop = null } = {}) {
  const sanitized = sanitizeShopItemPayload(data, null, shop);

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
        maxPurchasePerUser:
          sanitized.maxPurchasePerUser === undefined ? null : sanitized.maxPurchasePerUser,
        durationDays: sanitized.durationDays === undefined ? null : sanitized.durationDays,
        fiatPriceFen: sanitized.fiatPriceFen === undefined ? null : sanitized.fiatPriceFen,
      })
      .returning();
    return item;
  });
}

/**
 * 更新商品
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

    const updateData = sanitizeShopItemPayload(data, existing, shop);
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
 * 删除商品（事务内锁定商品行并校验背包/日志/订单/卡密池无残留，防止误删或级联销毁卡密）
 */
export async function deleteShopItem(id) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: shopItems.id })
      .from(shopItems)
      .where(eq(shopItems.id, id))
      .for('update')
      .limit(1);

    if (!existing) {
      throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');
    }

    const [[{ count: ownedCount }], [{ count: logCount }], [{ count: orderCount }], [{ count: codeCount }]] =
      await Promise.all([
        tx.select({ count: count() }).from(userItems).where(eq(userItems.itemId, id)),
        tx.select({ count: count() }).from(userItemLogs).where(eq(userItemLogs.itemId, id)),
        tx.select({ count: count() }).from(shopOrders).where(eq(shopOrders.itemId, id)),
        tx.select({ count: count() }).from(shopCodePool).where(eq(shopCodePool.itemId, id)),
      ]);

    if (Number(ownedCount) > 0) {
      throw shopErr('该商品已有用户持有，无法删除，请改为下架', 409, 'ITEM_IN_USE');
    }
    if (Number(logCount) > 0) {
      throw shopErr('该商品存在历史使用记录，无法删除，请改为下架', 409, 'ITEM_IN_USE');
    }
    if (Number(orderCount) > 0) {
      throw shopErr('该商品存在历史订单记录，无法删除，请改为下架', 409, 'ITEM_IN_USE');
    }
    if (Number(codeCount) > 0) {
      throw shopErr('该商品存在卡密池记录，请先清空未领卡密或改为下架', 409, 'ITEM_IN_USE');
    }

    await tx.delete(shopItems).where(eq(shopItems.id, id));
    return { message: '删除成功' };
  });
}

/**
 * 通用按商品类型与谓词批量软下架在售商品（供外部扩展如 badges 删除勋章时调用，消除 shop 对外部类型的硬编码）
 * @param {string} itemType
 * @param {(item: { id: number, metadata: object }) => boolean} predicate
 * @returns {Promise<number>}
 */
export async function disableItemsByPredicate(itemType, predicate) {
  if (!itemType || typeof predicate !== 'function') return 0;

  const activeItems = await db
    .select({ id: shopItems.id, metadata: shopItems.metadata })
    .from(shopItems)
    .where(and(eq(shopItems.type, itemType), eq(shopItems.isActive, true)));

  const idsToDisable = [];
  for (const item of activeItems) {
    const meta = parseMetadata(item.metadata);
    if (predicate({ id: item.id, metadata: meta })) {
      idsToDisable.push(item.id);
    }
  }

  if (idsToDisable.length > 0) {
    await db
      .update(shopItems)
      .set({ isActive: false })
      .where(inArray(shopItems.id, idsToDisable));
  }
  return idsToDisable.length;
}
