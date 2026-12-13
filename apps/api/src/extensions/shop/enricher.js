import { userEnricher } from '../../services/user/index.js';
import db from '../../db/index.js';
import { eq, and, or, isNull, gt, inArray } from 'drizzle-orm';
import { shopItems, userItems } from './schema.js';

export default function registerShopEnricher() {
  // 注册头像框增强 (单用户)
  userEnricher.register('avatar_frame', async (user) => {
    // 初始化默认值
    if (user.avatarFrame === undefined) user.avatarFrame = null;

    try {
      const [foundAvatarFrame] = await db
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
            eq(userItems.userId, user.id),
            eq(userItems.isEquipped, true),
            eq(shopItems.type, 'avatar_frame'),
            or(isNull(userItems.expiresAt), gt(userItems.expiresAt, new Date()))
          )
        )
        .limit(1);

      user.avatarFrame = foundAvatarFrame || null;
    } catch (error) {
      console.error('[商城增强] 补充用户头像框数据失败:', error);
    }
  });

  // 注册头像框批量增强
  userEnricher.registerBatch('avatar_frame', async (usersList) => {
    // 初始化默认值
    usersList.forEach((u) => {
      if (u.avatarFrame === undefined) u.avatarFrame = null;
    });

    if (usersList.length === 0) return;

    const userIds = usersList.map((u) => u.id);

    try {
      const frames = await db
        .select({
          userId: userItems.userId,
          itemMetadata: shopItems.metadata,
        })
        .from(userItems)
        .innerJoin(shopItems, eq(userItems.itemId, shopItems.id))
        .where(
          and(
            inArray(userItems.userId, userIds),
            eq(userItems.isEquipped, true),
            eq(shopItems.type, 'avatar_frame'),
            or(isNull(userItems.expiresAt), gt(userItems.expiresAt, new Date()))
          )
        );

      const frameMap = new Map();
      frames.forEach((f) => frameMap.set(f.userId, f));

      // 映射回用户
      usersList.forEach((u) => {
        if (frameMap.has(u.id)) {
          u.avatarFrame = { itemMetadata: frameMap.get(u.id).itemMetadata };
        }
      });
    } catch (error) {
      console.error('[商城增强] 批量补充用户头像框数据失败:', error);
    }
  });
}
