import db from '../../../db/index.js';
import { shopItems, shopOrders, userItems, userItemLogs, shopCodePool } from '../schema.js';
import { eq, and, desc, asc, count, inArray } from 'drizzle-orm';
import { normalizeDurationDays } from '../../../utils/duration.js';
import {
  FULFILLMENT_MODES,
  VALID_SHOP_ITEM_TYPES,
  BUYER_FORM_TYPES,
  VALID_BUYER_FORM_TYPES,
  getFulfillmentModeByType,
  isCodePoolItemType,
} from '../constants.js';
import { getAvailablePoolStock, getBatchAvailablePoolStock } from './codePoolService.js';
import {
  shopErr,
  parseMetadata,
  getEffectiveFiatPriceFen,
  notExpiredCondition,
} from './shopHelpers.js';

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
 * 批量查询用户持有态（头像框读 user_items，勋章等委托外部履约处理器）
 */
async function loadUserOwnershipMap(userId, items, shop, now) {
  const ownedMap = new Map();
  if (!userId || items.length === 0) return ownedMap;

  const inventoryItemIds = items
    .filter((i) => {
      if (getFulfillmentModeByType(i.type) !== FULFILLMENT_MODES.INSTANT_INVENTORY) return false;
      const handler = shop?.getFulfillmentHandler?.(i.type);
      return !handler?.getOwnershipMap;
    })
    .map((i) => i.id);

  if (inventoryItemIds.length > 0) {
    const ownedRecords = await db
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
      );

    for (const r of ownedRecords) {
      ownedMap.set(r.itemId, {
        count: r.quantity,
        isPermanent: r.expiresAt === null,
        expiresAt: r.expiresAt || null,
      });
    }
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

  return ownedMap;
}

/**
 * 获取商店商品列表
 */
export async function getShopItems(options = {}) {
  const {
    page = 1,
    limit = 20,
    type = null,
    isActive = true,
    includeStats = false,
    userId = null,
    shop = null,
  } = options;
  const offset = (page - 1) * limit;

  const conditions = [];
  if (typeof isActive === 'boolean') conditions.push(eq(shopItems.isActive, isActive));
  if (type) conditions.push(eq(shopItems.type, type));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, [{ count: total }]] = await Promise.all([
    db
      .select()
      .from(shopItems)
      .where(whereClause)
      .orderBy(asc(shopItems.displayOrder), desc(shopItems.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(shopItems).where(whereClause),
  ]);

  const now = new Date();
  const codePoolItemIds = items.filter((i) => isCodePoolItemType(i.type)).map((i) => i.id);
  const [poolStockMap, ownedMap] = await Promise.all([
    codePoolItemIds.length > 0 ? getBatchAvailablePoolStock(codePoolItemIds) : new Map(),
    loadUserOwnershipMap(userId, items, shop, now),
  ]);

  let holderCountMap = new Map();
  let userItemTotalMap = new Map();
  let orderCountMap = new Map();
  let codePoolCountMap = new Map();

  if (includeStats && items.length > 0) {
    const itemIds = items.map((i) => i.id);
    const activeHolderCondition = and(eq(userItems.status, 'active'), notExpiredCondition(now));
    [holderCountMap, userItemTotalMap, orderCountMap, codePoolCountMap] = await Promise.all([
      countByItemIds(userItems, itemIds, activeHolderCondition),
      countByItemIds(userItems, itemIds),
      countByItemIds(shopOrders, itemIds),
      countByItemIds(shopCodePool, itemIds),
    ]);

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
    const codePoolCount = codePoolCountMap.get(item.id) || 0;

    return {
      ...item,
      fulfillmentMode: getFulfillmentModeByType(item.type),
      stock: isCodePoolItemType(item.type) ? (poolStockMap.get(item.id) ?? 0) : item.stock,
      fiatPriceFen: getEffectiveFiatPriceFen(item),
      ...(includeStats
        ? {
            holderCount,
            orderCount,
            canDelete: userItemTotal === 0 && orderCount === 0 && codePoolCount === 0,
          }
        : {}),
      ...(userId
        ? {
            owned: Boolean(ownedInfo),
            ownedPermanent: Boolean(ownedInfo?.isPermanent),
            ownedExpiresAt: ownedInfo?.expiresAt || null,
            ownedCount: ownedInfo?.count || 0,
          }
        : {}),
    };
  });

  return { items: enrichedItems, page, limit, total: Number(total || 0) };
}

/**
 * 获取单个商品详情
 */
export async function getShopItemById(
  itemId,
  { includeInactive = false, userId = null, shop = null } = {}
) {
  const [item] = await db.select().from(shopItems).where(eq(shopItems.id, itemId)).limit(1);
  if (!item || (!includeInactive && !item.isActive)) return null;

  const now = new Date();
  const [liveStock, ownedMap] = await Promise.all([
    isCodePoolItemType(item.type) ? getAvailablePoolStock(item.id) : Promise.resolve(item.stock),
    loadUserOwnershipMap(userId, [item], shop, now),
  ]);

  const ownedInfo = ownedMap.get(item.id) || null;
  return {
    ...item,
    fulfillmentMode: getFulfillmentModeByType(item.type),
    stock: liveStock,
    fiatPriceFen: getEffectiveFiatPriceFen(item),
    ...(userId
      ? {
          owned: Boolean(ownedInfo),
          ownedPermanent: Boolean(ownedInfo?.isPermanent),
          ownedExpiresAt: ownedInfo?.expiresAt || null,
          ownedCount: ownedInfo?.count || 0,
        }
      : {}),
  };
}

/**
 * 规范化管理员提交的商品字段
 */
function sanitizeShopItemPayload(data, existing = null, shop = null) {
  const payload = {};
  const parseNullableInt = (val) => {
    if (val === '' || val === null) return null;
    if (val === undefined) return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? Math.floor(n) : null;
  };

  if (data.type !== undefined) {
    if (!VALID_SHOP_ITEM_TYPES.includes(data.type)) {
      throw shopErr(`不支持的商品类型: ${data.type}`, 400, 'INVALID_ITEM_TYPE');
    }
    payload.type = data.type;
  }
  if (data.name !== undefined) payload.name = String(data.name || '').trim().slice(0, 100);
  if (data.description !== undefined) payload.description = data.description || null;
  if (data.allowLedgerPay !== undefined) payload.allowLedgerPay = Boolean(data.allowLedgerPay);
  if (data.price !== undefined) payload.price = Math.max(0, Math.floor(Number(data.price) || 0));
  if (data.currencyCode !== undefined) payload.currencyCode = String(data.currencyCode).trim();
  if (data.fiatPriceFen !== undefined) {
    const parsedFiat = parseNullableInt(data.fiatPriceFen);
    payload.fiatPriceFen = parsedFiat !== null && parsedFiat > 0 ? parsedFiat : null;
  }
  if (data.imageUrl !== undefined) payload.imageUrl = data.imageUrl || null;
  if (data.stock !== undefined) {
    const parsedStock = parseNullableInt(data.stock);
    if (parsedStock !== null && parsedStock < 0) {
      throw shopErr('商品库存不能为负数', 400, 'INVALID_STOCK');
    }
    payload.stock = parsedStock;
  }
  if (data.durationDays !== undefined) payload.durationDays = normalizeDurationDays(data.durationDays);
  if (data.isGiftable !== undefined) payload.isGiftable = Boolean(data.isGiftable);
  if (data.buyerFormType !== undefined) {
    const formType = String(data.buyerFormType || BUYER_FORM_TYPES.NONE);
    if (!VALID_BUYER_FORM_TYPES.includes(formType)) {
      throw shopErr(`不支持的收货表单类型: ${formType}`, 400, 'INVALID_BUYER_FORM_TYPE');
    }
    payload.buyerFormType = formType;
  }
  if (data.isActive !== undefined) payload.isActive = Boolean(data.isActive);
  if (data.displayOrder !== undefined) payload.displayOrder = Number(data.displayOrder) || 0;
  if (data.metadata !== undefined) {
    if (data.metadata && typeof data.metadata !== 'string') {
      payload.metadata = JSON.stringify(data.metadata);
    } else {
      payload.metadata = data.metadata === '' ? null : data.metadata;
    }
  }

  const effectiveType = payload.type !== undefined ? payload.type : existing?.type;
  if (!effectiveType) throw shopErr('商品类型不能为空', 400, 'INVALID_ITEM_TYPE');

  // 卡密商品库存由卡密池实时计算，不存固定数字库存
  if (isCodePoolItemType(effectiveType)) {
    payload.stock = null;
  }
  // 非实物商品无需买家表单
  if (effectiveType !== 'physical') {
    payload.buyerFormType = BUYER_FORM_TYPES.NONE;
  }
  // 仅头像框与勋章支持限时天数
  if (effectiveType !== 'avatar_frame' && effectiveType !== 'badge') {
    payload.durationDays = null;
  }

  const effectiveFulfillmentMode = getFulfillmentModeByType(effectiveType);
  const handler = shop?.getFulfillmentHandler?.(effectiveType);
  if (effectiveFulfillmentMode === FULFILLMENT_MODES.INSTANT_GRANT && !handler?.fulfill) {
    throw shopErr(
      `商品类型「${effectiveType}」所需的扩展未启用，无法上架`,
      400,
      'FULFILLMENT_HANDLER_MISSING'
    );
  }

  const effectiveAllowLedger =
    payload.allowLedgerPay !== undefined
      ? payload.allowLedgerPay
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

  if (payload.price === undefined && !existing) {
    payload.price = 0;
  }
  return payload;
}

async function validateItemTypeConstraints(tx, { type, isActive, metadata, imageUrl = null, excludeItemId = null, shop = null }) {
  const itemMeta = parseMetadata(metadata);

  if (type === 'avatar_frame' && isActive !== false) {
    const hasCssFrame = Boolean(itemMeta?.type && itemMeta.type !== 'image');
    const hasImageFrame = Boolean(
      (itemMeta?.type === 'image' && String(itemMeta?.imageUrl || '').trim()) ||
      String(imageUrl || '').trim()
    );
    if (!hasCssFrame && !hasImageFrame) {
      throw shopErr(
        '上架头像框商品前请先配置有效的边框样式或上传图片框素材',
        400,
        'AVATAR_FRAME_STYLE_REQUIRED'
      );
    }
  }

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

export async function createShopItem(data, { shop = null } = {}) {
  const sanitized = sanitizeShopItemPayload(data, null, shop);

  return await db.transaction(async (tx) => {
    await validateItemTypeConstraints(tx, {
      type: sanitized.type,
      isActive: sanitized.isActive !== false,
      metadata: sanitized.metadata,
      imageUrl: sanitized.imageUrl,
      shop,
    });

    const [item] = await tx
      .insert(shopItems)
      .values({
        ...sanitized,
        stock: sanitized.stock === undefined ? null : sanitized.stock,
        durationDays: sanitized.durationDays === undefined ? null : sanitized.durationDays,
        fiatPriceFen: sanitized.fiatPriceFen === undefined ? null : sanitized.fiatPriceFen,
      })
      .returning();
    return { ...item, fulfillmentMode: getFulfillmentModeByType(item.type) };
  });
}

export async function updateShopItem(id, data, { shop = null } = {}) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(shopItems)
      .where(eq(shopItems.id, id))
      .for('update')
      .limit(1);
    if (!existing) throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');

    const updateData = sanitizeShopItemPayload(data, existing, shop);
    const effectiveType = updateData.type !== undefined ? updateData.type : existing.type;

    if (effectiveType !== existing.type) {
      const [[{ total: ownedCnt }], [{ total: orderCnt }], [{ total: codeCnt }]] = await Promise.all([
        tx.select({ total: count() }).from(userItems).where(eq(userItems.itemId, id)),
        tx.select({ total: count() }).from(shopOrders).where(eq(shopOrders.itemId, id)),
        tx.select({ total: count() }).from(shopCodePool).where(eq(shopCodePool.itemId, id)),
      ]);
      if (Number(ownedCnt) > 0 || Number(orderCnt) > 0 || Number(codeCnt) > 0) {
        throw shopErr(
          '该商品已有持有记录、订单或卡密池数据，禁止更改商品类型（请新建商品）',
          409,
          'ITEM_TYPE_LOCKED'
        );
      }
    }

    const effectiveIsActive =
      updateData.isActive !== undefined ? updateData.isActive : existing.isActive;
    const effectiveMetadata =
      updateData.metadata !== undefined ? updateData.metadata : existing.metadata;
    const effectiveImageUrl =
      updateData.imageUrl !== undefined ? updateData.imageUrl : existing.imageUrl;

    await validateItemTypeConstraints(tx, {
      type: effectiveType,
      isActive: effectiveIsActive,
      metadata: effectiveMetadata,
      imageUrl: effectiveImageUrl,
      excludeItemId: id,
      shop,
    });

    const [item] = await tx
      .update(shopItems)
      .set(updateData)
      .where(eq(shopItems.id, id))
      .returning();
    return { ...item, fulfillmentMode: getFulfillmentModeByType(item.type) };
  });
}

export async function deleteShopItem(id) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: shopItems.id })
      .from(shopItems)
      .where(eq(shopItems.id, id))
      .for('update')
      .limit(1);
    if (!existing) throw shopErr('商品不存在', 404, 'ITEM_NOT_FOUND');

    const [[{ count: ownedCount }], [{ count: logCount }], [{ count: orderCount }], [{ count: codeCount }]] =
      await Promise.all([
        tx.select({ count: count() }).from(userItems).where(eq(userItems.itemId, id)),
        tx.select({ count: count() }).from(userItemLogs).where(eq(userItemLogs.itemId, id)),
        tx.select({ count: count() }).from(shopOrders).where(eq(shopOrders.itemId, id)),
        tx.select({ count: count() }).from(shopCodePool).where(eq(shopCodePool.itemId, id)),
      ]);

    if (Number(ownedCount) > 0 || Number(logCount) > 0) {
      throw shopErr('该商品已有用户持有或历史使用记录，无法删除，请改为下架', 409, 'ITEM_IN_USE');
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

export async function disableItemsByPredicate(itemType, predicate) {
  if (!itemType || typeof predicate !== 'function') return 0;

  const activeItems = await db
    .select({ id: shopItems.id, metadata: shopItems.metadata })
    .from(shopItems)
    .where(and(eq(shopItems.type, itemType), eq(shopItems.isActive, true)));

  const idsToDisable = activeItems
    .filter((item) => predicate({ id: item.id, metadata: parseMetadata(item.metadata) }))
    .map((item) => item.id);

  if (idsToDisable.length > 0) {
    await db
      .update(shopItems)
      .set({ isActive: false })
      .where(inArray(shopItems.id, idsToDisable));
  }
  return idsToDisable.length;
}
