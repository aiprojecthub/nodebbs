import db from '../../../db/index.js';
import { shopItems, userItems, userItemLogs } from '../schema.js';
import { eq, ne, and, desc, count, inArray, notInArray, sql } from 'drizzle-orm';
import { FULFILLMENT_MODES } from '../constants.js';
import { shopErr, parseMetadata, notExpiredCondition } from './shopHelpers.js';

/**
 * 获取用户背包物品列表（自动排除非背包授权型或由履约处理器声明不入背包的类型）
 */
export async function getUserItems(userId, options = {}, { shop = null } = {}) {
  const { page = 1, limit = 50, type = null } = options;
  const offset = (page - 1) * limit;

  const conditions = [
    eq(userItems.userId, userId),
    eq(userItems.status, 'active'),
    ne(shopItems.fulfillmentMode, FULFILLMENT_MODES.INSTANT_GRANT),
    notExpiredCondition(),
  ];

  // 若有外部履约处理器声明不入背包，一并过滤（防止历史残留数据露出）
  const excludedTypes = shop?.getExcludedInventoryTypes?.() || [];
  if (excludedTypes.length > 0) {
    conditions.push(notInArray(shopItems.type, excludedTypes));
  }

  if (type) {
    conditions.push(eq(shopItems.type, type));
  }

  const whereClause = and(...conditions);

  const [items, [{ count: total }]] = await Promise.all([
    db
      .select({
        id: userItems.id,
        userId: userItems.userId,
        itemId: userItems.itemId,
        isEquipped: userItems.isEquipped,
        quantity: userItems.quantity,
        status: userItems.status,
        expiresAt: userItems.expiresAt,
        metadata: userItems.metadata,
        createdAt: userItems.createdAt,
        itemName: shopItems.name,
        itemDescription: shopItems.description,
        itemType: shopItems.type,
        itemConsumeType: shopItems.consumeType,
        itemImageUrl: shopItems.imageUrl,
        itemMetadata: shopItems.metadata,
      })
      .from(userItems)
      .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
      .where(whereClause)
      .orderBy(desc(userItems.isEquipped), desc(userItems.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: count() })
      .from(userItems)
      .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
      .where(whereClause),
  ]);

  return {
    items,
    page,
    limit,
    total: Number(total || 0),
  };
}

/**
 * 获取用户已装备的物品
 */
export async function getUserEquippedItems(userId) {
  return await db
    .select({
      id: userItems.id,
      itemId: userItems.itemId,
      itemType: shopItems.type,
      itemName: shopItems.name,
      itemImageUrl: shopItems.imageUrl,
      itemMetadata: shopItems.metadata,
    })
    .from(userItems)
    .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
    .where(
      and(
        eq(userItems.userId, userId),
        eq(userItems.isEquipped, true),
        eq(userItems.status, 'active'),
        notExpiredCondition()
      )
    );
}

/**
 * 装备物品（仅支持头像框互斥槽位；事务内加用户槽位咨询锁与行锁，杜绝并发双装备竞态）
 */
export async function equipItem(userId, userItemId) {
  return await db.transaction(async (tx) => {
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

    if (userItem.type !== 'avatar_frame') {
      throw shopErr('该物品类型不支持装备', 400);
    }

    // 同用户同槽位串行化，防止并发请求同时装备两个头像框
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`shop_equip:${userId}:${userItem.type}`}))`);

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
      )
      .for('update');

    const idsToUnequip = equippedSameType.map((i) => i.id).filter((id) => id !== userItemId);
    if (idsToUnequip.length > 0) {
      await tx
        .update(userItems)
        .set({ isEquipped: false })
        .where(inArray(userItems.id, idsToUnequip));
    }

    await tx
      .update(userItems)
      .set({ isEquipped: true })
      .where(eq(userItems.id, userItemId));

    return { message: '装备成功' };
  });
}

/**
 * 卸下物品
 */
export async function unequipItem(userId, userItemId) {
  const result = await db
    .update(userItems)
    .set({ isEquipped: false })
    .where(and(eq(userItems.id, userItemId), eq(userItems.userId, userId)))
    .returning();

  if (result.length === 0) {
    throw shopErr('未找到该物品或不属于您', 404);
  }

  return { message: '卸下成功' };
}

/**
 * 获取用户当前装备的头像框（与 enricher 共用，消除重复查询）
 */
export async function getEquippedAvatarFrame(userId) {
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
        eq(userItems.status, 'active'),
        eq(shopItems.type, 'avatar_frame'),
        notExpiredCondition()
      )
    )
    .limit(1);

  return frame || null;
}

/**
 * 使用消耗品道具
 */
export async function useItem(userId, userItemId, useData = {}) {
  return await db.transaction(async (tx) => {
    const [owned] = await tx
      .select()
      .from(userItems)
      .where(and(eq(userItems.id, userItemId), eq(userItems.userId, userId)))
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

    const itemMeta = parseMetadata(shopItem.itemMetadata);
    const action = itemMeta.action || 'generic_use';

    const newQuantity = owned.quantity - 1;
    const newStatus = newQuantity <= 0 ? 'exhausted' : 'active';

    await tx
      .update(userItems)
      .set({ quantity: newQuantity, status: newStatus })
      .where(eq(userItems.id, userItemId));

    const [log] = await tx
      .insert(userItemLogs)
      .values({
        userId,
        itemId: owned.itemId,
        userItemId,
        action,
        targetType: useData.targetType || null,
        targetId: useData.targetId || null,
        quantityUsed: 1,
        status: 'completed',
        metadata: JSON.stringify({
          ...itemMeta,
          ...(useData.metadata || {}),
        }),
      })
      .returning();

    return {
      message: '使用成功',
      action,
      actionResult: null,
      log,
      remainingQuantity: newQuantity,
    };
  });
}
