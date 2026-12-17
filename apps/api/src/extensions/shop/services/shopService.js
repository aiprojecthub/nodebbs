import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { shopItems, shopOrders, userItems, userItemLogs } from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { eq, ne, and, or, isNull, gt, gte, desc, sql, asc, count, inArray } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';

/**
 * 生成业务订单号（SO + 时间戳 + 12位随机hex）
 */
function generateOrderNo() {
  return `SO${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
}

/**
 * 构建商品成交快照 JSON 字符串
 */
function buildItemSnapshot(item) {
  return JSON.stringify({
    id: item.id,
    name: item.name,
    type: item.type,
    consumeType: item.consumeType || 'non_consumable',
    unitPrice: Number(item.price),
    currencyCode: item.currencyCode,
    imageUrl: item.imageUrl || null,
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
 * 在事务内加咨询锁并统计目标用户该商品的待支付订单数量（防止并发/待支付突破持有上限）
 */
async function lockAndCountPendingOrders(trx, recipientUserId, itemId) {
  const lockKey = `shop_own:${recipientUserId}:${itemId}`;
  await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
  const [{ pendingQty }] = await trx
    .select({
      pendingQty: sql`COALESCE(SUM(${shopOrders.quantity}), 0)::int`,
    })
    .from(shopOrders)
    .where(
      and(
        eq(shopOrders.recipientUserId, recipientUserId),
        eq(shopOrders.itemId, itemId),
        eq(shopOrders.status, 'pending')
      )
    );
  return Number(pendingQty || 0);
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
 * 获取商店商品列表
 * @param {Object} options
 * @param {number} options.page - 页码
 * @param {number} options.limit - 每页数量
 * @param {string} [options.type] - 商品类型筛选
 * @param {boolean} [options.includeInactive] - 是否包含下架商品 (管理员用)
 * @param {number} [options.userId] - 当前登录用户 ID（用于查询 ownership 状态）
 * @returns {Promise<Object>}
 */
export async function getShopItems(options = {}) {
  const { page = 1, limit = 20, type = null, includeInactive = false, userId = null } = options;
  const offset = (page - 1) * limit;

  try {
    let query = db.select().from(shopItems);

    const conditions = [];
    if (!includeInactive) {
      conditions.push(eq(shopItems.isActive, true));
    }
    if (type) {
      conditions.push(eq(shopItems.type, type));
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

    // 查询当前用户的 ownership 状态
    let enrichedItems = items;
    if (userId && items.length > 0) {
      const itemIds = items.map(i => i.id);
      const ownedRecords = await db
        .select({
          itemId: userItems.itemId,
          quantity: userItems.quantity,
        })
        .from(userItems)
        .where(
          and(
            eq(userItems.userId, userId),
            inArray(userItems.itemId, itemIds),
            eq(userItems.status, 'active'),
            notExpiredCondition()
          )
        );

      const ownedMap = new Map(ownedRecords.map(r => [r.itemId, r.quantity]));

      enrichedItems = items.map(item => ({
        ...item,
        owned: ownedMap.has(item.id),
        ownedCount: ownedMap.get(item.id) || 0,
      }));
    }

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
  return item;
}

/**
 * 购买商品
 * @param {number} userId - 用户ID
 * @param {number} itemId - 商品ID
 * @param {number} [quantity=1] - 购买数量
 * @param {{ ledger: object, shop?: object, idempotencyKey?: string }} [deps] - 依赖注入
 * @returns {Promise<Object>}
 */
export async function buyItem(userId, itemId, quantity = 1, { ledger, shop, idempotencyKey } = {}) {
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

      // 1. 获取商品信息
      const [item] = await tx
        .select()
        .from(shopItems)
        .where(eq(shopItems.id, itemId))
        .limit(1);

      if (!item) {
        throw shopErr('商品不存在', 404);
      }

      if (!item.isActive) {
        throw shopErr('商品已下架', 400);
      }

      if (item.stock !== null && item.stock < quantity) {
        throw shopErr('商品库存不足', 400);
      }

      // 2. 锁定用户该商品的持有校验（含待支付订单），避免并发突破 maxOwn 或重复购买
      const consumeType = item.consumeType || 'non_consumable';
      const pendingQty = await lockAndCountPendingOrders(tx, userId, itemId);

      const [existingItem] = await tx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, userId), eq(userItems.itemId, itemId)))
        .for('update')
        .limit(1);

      const hasActiveExisting = isItemRecordActive(existingItem, now);

      if (consumeType === 'non_consumable') {
        if (quantity > 1) {
          throw shopErr('非消耗品每次只能购买 1 个', 400);
        }
        if (hasActiveExisting) {
          throw shopErr('您已经拥有该商品', 400);
        }
        if (pendingQty > 0) {
          throw shopErr('您已有该商品的待支付订单，请勿重复购买', 400);
        }
      } else {
        const currentQuantity = hasActiveExisting ? existingItem.quantity : 0;
        if (item.maxOwn !== null && currentQuantity + pendingQty + quantity > item.maxOwn) {
          const canBuy = Math.max(0, item.maxOwn - currentQuantity - pendingQty);
          throw shopErr(
            canBuy > 0
              ? `最多还能购买 ${canBuy} 个（持有上限 ${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`
              : `您已达到该商品的持有上限（${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`,
            400
          );
        }
      }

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
          source: 'shop_buy',
        });
      }

      // 3. 创建订单快照记录并扣款
      const orderNo = generateOrderNo();
      const currencyCode = item.currencyCode;
      const unitPrice = Number(item.price);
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

      // 4. 发放商品给用户
      let userItem;
      if (existingItem) {
        const nextQuantity = consumeType !== 'non_consumable' && hasActiveExisting
          ? existingItem.quantity + quantity
          : quantity;
        const [updated] = await tx
          .update(userItems)
          .set({
            quantity: nextQuantity,
            status: 'active',
            expiresAt: null,
          })
          .where(eq(userItems.id, existingItem.id))
          .returning();
        userItem = updated;
      } else {
        const [created] = await tx
          .insert(userItems)
          .values({
            userId,
            itemId,
            isEquipped: false,
            quantity,
            status: 'active',
          })
          .returning();
        userItem = created;
      }

      // 5. 执行商品类型履约动作（同一事务内，失败整体回滚）
      if (fulfillmentHandler?.fulfill) {
        await fulfillmentHandler.fulfill({
          tx,
          userId,
          recipientUserId: userId,
          item,
          itemMeta,
          userItem,
          quantity,
          source: 'shop_buy',
        });
      }

      // 6. 原子扣减库存（WHERE stock >= quantity 防止并发超卖）
      if (item.stock !== null) {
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

      // 7. 落库成交订单快照
      const [order] = await tx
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
          paymentChannel: 'ledger',
          ledgerTransactionId,
          idempotencyKey: scopedIdempotencyKey,
          status: 'fulfilled',
          fulfilledAt: now,
        })
        .returning();

      return {
        message: '购买成功',
        item: userItem,
        order,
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
 * 创建商品
 * @param {Object} data
 * @returns
 */
export async function createShopItem(data) {
  let metadata = data.metadata;
  if (metadata && typeof metadata !== 'string') {
    metadata = JSON.stringify(metadata);
  }

  const [item] = await db
    .insert(shopItems)
    .values({
      ...data,
      metadata,
      stock: data.stock === '' || data.stock === null ? null : Number(data.stock),
      maxOwn: data.maxOwn === '' || data.maxOwn === null ? null : (data.maxOwn !== undefined ? Number(data.maxOwn) : null),
    })
    .returning();
  return item;
}

/**
 * 更新商品
 * @param {number} id
 * @param {Object} data
 * @returns
 */
export async function updateShopItem(id, data) {
  const updateData = { ...data };
  
  if (updateData.metadata !== undefined) {
    if (updateData.metadata && typeof updateData.metadata !== 'string') {
      updateData.metadata = JSON.stringify(updateData.metadata);
    }
    if (updateData.metadata === '') updateData.metadata = null;
  }

  // 处理 stock
  if (updateData.stock === '') {
    updateData.stock = null;
  } else if (updateData.stock !== undefined && updateData.stock !== null) {
    updateData.stock = Number(updateData.stock);
  }

  // 处理 maxOwn
  if (updateData.maxOwn === '') {
    updateData.maxOwn = null;
  } else if (updateData.maxOwn !== undefined && updateData.maxOwn !== null) {
    updateData.maxOwn = Number(updateData.maxOwn);
  }

  const [item] = await db
    .update(shopItems)
    .set({ ...updateData })
    .where(eq(shopItems.id, id))
    .returning();
  return item;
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
export async function giftItem(senderId, receiverId, itemId, message, quantity = 1, { ledger, shop, idempotencyKey } = {}) {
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

      // 1. 获取商品信息
      const [item] = await tx
        .select()
        .from(shopItems)
        .where(eq(shopItems.id, itemId))
        .limit(1);

      if (!item) throw shopErr('商品不存在', 404);
      if (!item.isActive) throw shopErr('商品已下架', 400);
      if (item.stock !== null && item.stock < quantity) throw shopErr('商品库存不足', 400);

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

      // 2. 锁定接收者该商品的持有校验（含待支付订单）
      const consumeType = item.consumeType || 'non_consumable';
      const pendingQty = await lockAndCountPendingOrders(tx, receiverId, itemId);

      const [existingItem] = await tx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, receiverId), eq(userItems.itemId, itemId)))
        .for('update')
        .limit(1);

      const hasActiveExisting = isItemRecordActive(existingItem, now);

      if (consumeType === 'non_consumable') {
        if (quantity > 1) throw shopErr('非消耗品每次只能赠送 1 个', 400);
        if (hasActiveExisting) {
          throw shopErr('对方已经拥有该商品', 400);
        }
        if (pendingQty > 0) {
          throw shopErr('对方已存在该商品的待支付订单，请勿重复赠送', 400);
        }
      } else {
        const currentQuantity = hasActiveExisting ? existingItem.quantity : 0;
        if (item.maxOwn !== null && currentQuantity + pendingQty + quantity > item.maxOwn) {
          const canGift = Math.max(0, item.maxOwn - currentQuantity - pendingQty);
          throw shopErr(
            canGift > 0
              ? `对方最多还能接收 ${canGift} 个（持有上限 ${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`
              : `对方已达到该商品的持有上限（${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`,
            400
          );
        }
      }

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
          source: 'shop_gift',
        });
      }

      // 3. 通过 LedgerService 在同一事务内扣除发送者余额
      const orderNo = generateOrderNo();
      const currencyCode = item.currencyCode;
      const unitPrice = Number(item.price);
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

      // 4. 发放商品给接收者
      const giftMeta = JSON.stringify({
        fromUserId: senderId,
        fromUsername: sender?.username,
        fromName: sender?.name || null,
        message,
        giftedAt: now.toISOString(),
      });

      let userItem;
      if (existingItem) {
        const nextQuantity = consumeType !== 'non_consumable' && hasActiveExisting
          ? existingItem.quantity + quantity
          : quantity;
        const [updated] = await tx
          .update(userItems)
          .set({
            quantity: nextQuantity,
            status: 'active',
            expiresAt: null,
            metadata: giftMeta,
          })
          .where(eq(userItems.id, existingItem.id))
          .returning();
        userItem = updated;
      } else {
        const [created] = await tx
          .insert(userItems)
          .values({
            userId: receiverId,
            itemId: item.id,
            quantity,
            status: 'active',
            metadata: giftMeta,
          })
          .returning();
        userItem = created;
      }

      // 5. 执行商品类型履约动作（同一事务内，失败则整体回滚）
      if (fulfillmentHandler?.fulfill) {
        await fulfillmentHandler.fulfill({
          tx,
          userId: senderId,
          recipientUserId: receiverId,
          item,
          itemMeta,
          userItem,
          quantity,
          source: 'shop_gift',
        });
      }

      // 6. 原子扣减库存（WHERE stock >= quantity 防止并发超卖）
      if (item.stock !== null) {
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
      const [order] = await tx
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
          paymentChannel: 'ledger',
          ledgerTransactionId,
          idempotencyKey: scopedIdempotencyKey,
          status: 'fulfilled',
          giftMessage: message || null,
          fulfilledAt: now,
        })
        .returning();

      return {
        message: '赠送成功',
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
export async function getShopOrders({ userId = null, status = null, page = 1, limit = 20, isAdmin = false } = {}) {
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
  const currencyCodes = [...new Set(rows.map((r) => r.currencyCode).filter(Boolean))];

  const [userRows, currencyRows] = await Promise.all([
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
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const currencyMap = new Map(currencyRows.map((c) => [c.code, c]));

  const items = rows.map((row) => {
    const snapshot = parseMetadata(row.itemSnapshot);
    const buyer = row.buyerUserId ? userMap.get(row.buyerUserId) : null;
    const recipient = row.recipientUserId ? userMap.get(row.recipientUserId) : null;
    const curr = currencyMap.get(row.currencyCode);
    return {
      ...row,
      itemName: snapshot.name || `商品 #${row.itemId}`,
      itemType: snapshot.type || 'custom',
      itemImageUrl: snapshot.imageUrl || null,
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
 * 创建待支付商城订单（P2 外部支付直购预留：预扣库存 + 落 pending 订单快照）
 */
export async function createPendingOrder({
  buyerUserId,
  recipientUserId,
  itemId,
  quantity = 1,
  paymentChannel = 'external_payment',
  paymentOrderNo = null,
  giftMessage = null,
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
    if (!item) throw shopErr('商品不存在', 404);
    if (!item.isActive) throw shopErr('商品已下架', 400);

    if (orderType === 'gift') {
      const [receiver] = await trx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetRecipientId))
        .limit(1);
      if (!receiver) throw shopErr('接收用户不存在', 404);
    }

    const consumeType = item.consumeType || 'non_consumable';
    const pendingQty = await lockAndCountPendingOrders(trx, targetRecipientId, itemId);

    const [existingItem] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, targetRecipientId), eq(userItems.itemId, itemId)))
      .for('update')
      .limit(1);

    const hasActiveExisting = isItemRecordActive(existingItem, now);
    if (consumeType === 'non_consumable') {
      if (quantity > 1) throw shopErr('非消耗品每次只能购买 1 个', 400);
      if (hasActiveExisting) throw shopErr(orderType === 'gift' ? '对方已经拥有该商品' : '您已经拥有该商品', 400);
      if (pendingQty > 0) {
        throw shopErr(
          orderType === 'gift'
            ? '对方已存在该商品的待支付订单，请勿重复下单'
            : '您已存在该商品的待支付订单，请完成支付或取消后再下单',
          400
        );
      }
    } else if (item.maxOwn !== null) {
      const currentQty = hasActiveExisting ? existingItem.quantity : 0;
      if (currentQty + pendingQty + quantity > item.maxOwn) {
        throw shopErr(
          `已超出该商品的持有上限（${item.maxOwn}${pendingQty > 0 ? `，含 ${pendingQty} 个待支付` : ''}）`,
          400
        );
      }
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
        source: orderType === 'gift' ? 'shop_gift' : 'shop_buy',
      });
    }

    if (item.stock !== null) {
      const [reserved] = await trx
        .update(shopItems)
        .set({ stock: sql`${shopItems.stock} - ${quantity}` })
        .where(and(eq(shopItems.id, itemId), gte(shopItems.stock, quantity)))
        .returning({ id: shopItems.id });
      if (!reserved) throw shopErr('商品库存不足', 400);
    }

    const unitPrice = Number(item.price);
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
        totalAmount: unitPrice * quantity,
        currencyCode: item.currencyCode,
        paymentChannel,
        paymentOrderNo,
        idempotencyKey: scopedIdempotencyKey,
        status: 'pending',
        giftMessage: giftMessage || null,
      })
      .returning();

    return order;
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 履约待支付商城订单（P2 支付成功 Webhook 在同一 tx 内调用，幂等安全）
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
    if (order.status === 'fulfilled') return { order, deduplicated: true };
    if (order.status !== 'pending' && order.status !== 'paid') {
      throw shopErr(`订单状态 '${order.status}' 不允许履约`, 400);
    }

    const [item] = await trx.select().from(shopItems).where(eq(shopItems.id, order.itemId)).limit(1);
    if (!item) throw shopErr('商品定义不存在', 404);

    const recipientUserId = order.recipientUserId || order.buyerUserId;
    const consumeType = item.consumeType || 'non_consumable';

    const [existingItem] = await trx
      .select()
      .from(userItems)
      .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
      .for('update')
      .limit(1);

    const hasActiveExisting = isItemRecordActive(existingItem, now);
    let giftMeta = null;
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

    let userItem;
    if (existingItem) {
      const nextQuantity = consumeType !== 'non_consumable' && hasActiveExisting
        ? existingItem.quantity + order.quantity
        : order.quantity;
      const [updated] = await trx
        .update(userItems)
        .set({
          quantity: nextQuantity,
          status: 'active',
          expiresAt: null,
          ...(giftMeta ? { metadata: giftMeta } : {}),
        })
        .where(eq(userItems.id, existingItem.id))
        .returning();
      userItem = updated;
    } else {
      const [created] = await trx
        .insert(userItems)
        .values({
          userId: recipientUserId,
          itemId: order.itemId,
          isEquipped: false,
          quantity: order.quantity,
          status: 'active',
          ...(giftMeta ? { metadata: giftMeta } : {}),
        })
        .returning();
      userItem = created;
    }

    const itemMeta = parseMetadata(item.metadata);
    const handler = shop?.getFulfillmentHandler?.(item.type);
    if (handler?.fulfill) {
      await handler.fulfill({
        tx: trx,
        userId: order.buyerUserId,
        recipientUserId,
        item,
        itemMeta,
        userItem,
        quantity: order.quantity,
        source: order.orderType === 'gift' ? 'shop_gift' : 'shop_buy',
      });
    }

    const [updatedOrder] = await trx
      .update(shopOrders)
      .set({
        status: 'fulfilled',
        fulfilledAt: now,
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

    // 若为限量商品，归还预扣库存
    await trx
      .update(shopItems)
      .set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
      .where(and(eq(shopItems.id, order.itemId), sql`${shopItems.stock} IS NOT NULL`));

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
 * 退款已履约商城订单（收回商品/勋章、归还库存，若为站内账本结算则冲正原流水）
 */
export async function refundOrder(orderNo, { tx = null, reason = null, ledger = null, shop = null } = {}) {
  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw shopErr('订单不存在', 404);
    if (order.status === 'refunded') return { order, deduplicated: true };
    if (order.status !== 'fulfilled' && order.status !== 'paid') {
      throw shopErr(`订单状态 '${order.status}' 不允许退款`, 400);
    }

    const [item] = await trx.select().from(shopItems).where(eq(shopItems.id, order.itemId)).limit(1);
    const recipientUserId = order.recipientUserId || order.buyerUserId;

    // 1. 回收背包物品
    if (recipientUserId) {
      const [owned] = await trx
        .select()
        .from(userItems)
        .where(and(eq(userItems.userId, recipientUserId), eq(userItems.itemId, order.itemId)))
        .for('update')
        .limit(1);

      if (owned) {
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

      // 2. 触发商品类型收回逻辑（如撤销勋章）
      if (item) {
        const handler = shop?.getFulfillmentHandler?.(item.type);
        if (handler?.revoke) {
          await handler.revoke({
            tx: trx,
            userId: order.buyerUserId,
            recipientUserId,
            item,
            itemMeta: parseMetadata(item.metadata),
            quantity: order.quantity,
            order,
          });
        }
      }
    }

    // 3. 归还限量库存
    await trx
      .update(shopItems)
      .set({ stock: sql`${shopItems.stock} + ${order.quantity}` })
      .where(and(eq(shopItems.id, order.itemId), sql`${shopItems.stock} IS NOT NULL`));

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
        status: 'refunded',
        refundedAt: now,
        metadata: JSON.stringify({
          ...meta,
          ...(reason ? { refundReason: reason } : {}),
          ...(reversalTx ? { reversalTransactionId: reversalTx.id } : {}),
        }),
      })
      .where(eq(shopOrders.id, order.id))
      .returning();

    return { order: updatedOrder, reversalTx };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

