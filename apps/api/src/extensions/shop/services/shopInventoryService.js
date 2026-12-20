import db from '../../../db/index.js';
import { shopItems, userItems } from '../schema.js';
import { eq, and, desc, count, inArray, notInArray, sql } from 'drizzle-orm';
import { SHOP_ITEM_TYPES } from '../constants.js';
import { shopErr, notExpiredCondition } from './shopHelpers.js';

/**
 * 获取用户背包物品列表（仅背包型商品如头像框，自动排除外部授权型）
 */
export async function getUserItems(userId, options = {}, { shop = null } = {}) {
  const { page = 1, limit = 50, type = null } = options;
  const offset = (page - 1) * limit;

  const conditions = [
    eq(userItems.userId, userId),
    eq(userItems.status, 'active'),
    notExpiredCondition(),
  ];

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

  return { items, page, limit, total: Number(total || 0) };
}

/**
 * 装备物品（仅头像框，事务内串行化防止并发双装备）
 */
export async function equipItem(userId, userItemId) {
  return await db.transaction(async (tx) => {
    const [userItem] = await tx
      .select({ id: userItems.id, type: shopItems.type })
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

    if (!userItem) throw shopErr('未找到该物品、已过期或不属于您', 404);
    if (userItem.type !== SHOP_ITEM_TYPES.AVATAR_FRAME) {
      throw shopErr('该物品类型不支持装备', 400);
    }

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
      await tx.update(userItems).set({ isEquipped: false }).where(inArray(userItems.id, idsToUnequip));
    }

    await tx.update(userItems).set({ isEquipped: true }).where(eq(userItems.id, userItemId));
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
  if (result.length === 0) throw shopErr('未找到该物品或不属于您', 404);
  return { message: '卸下成功' };
}

/**
 * 获取用户当前装备的头像框（与 enricher 共用）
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
        eq(shopItems.type, SHOP_ITEM_TYPES.AVATAR_FRAME),
        notExpiredCondition()
      )
    )
    .limit(1);

  return frame || null;
}
