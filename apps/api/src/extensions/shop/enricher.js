import { userEnricher } from '../../services/user/index.js';
import db from '../../db/index.js';
import { eq, and, or, isNull, gt, inArray } from 'drizzle-orm';
import { shopItems, userItems } from './schema.js';
import { getEquippedAvatarFrame } from './services/shopInventoryService.js';

export default function registerShopEnricher() {
  // 注册头像框增强（单用户，复用 shopInventoryService.getEquippedAvatarFrame）
  userEnricher.register('avatar_frame', async (user) => {
    if (user.avatarFrame === undefined) user.avatarFrame = null;

    try {
      user.avatarFrame = await getEquippedAvatarFrame(user.id);
    } catch (error) {
      console.error('[商城增强] 补充用户头像框数据失败:', error);
    }
  });

  // 注册头像框批量增强
  userEnricher.registerBatch('avatar_frame', async (usersList) => {
    usersList.forEach((u) => {
      if (u.avatarFrame === undefined) u.avatarFrame = null;
    });

    if (usersList.length === 0) return;

    const userIds = usersList.map((u) => u.id);

    try {
      const frames = await db
        .select({
          userId: userItems.userId,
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
            inArray(userItems.userId, userIds),
            eq(userItems.isEquipped, true),
            eq(userItems.status, 'active'),
            eq(shopItems.type, 'avatar_frame'),
            or(isNull(userItems.expiresAt), gt(userItems.expiresAt, new Date()))
          )
        );

      const frameMap = new Map();
      frames.forEach((f) => frameMap.set(f.userId, f));

      usersList.forEach((u) => {
        if (frameMap.has(u.id)) {
          const f = frameMap.get(u.id);
          u.avatarFrame = {
            id: f.id,
            itemType: f.itemType,
            itemName: f.itemName,
            itemMetadata: f.itemMetadata,
            imageUrl: f.imageUrl,
          };
        }
      });
    } catch (error) {
      console.error('[商城增强] 批量补充用户头像框数据失败:', error);
    }
  });
}
