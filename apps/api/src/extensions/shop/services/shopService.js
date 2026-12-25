/**
 * 商城扩展服务统一入口
 */

export {
  resolveShopItemActionUrl,
  resolveShopItemActionLabel,
} from './shopHelpers.js';

export {
  getShopItems,
  getShopItemById,
  createShopItem,
  updateShopItem,
  deleteShopItem,
  disableItemsByPredicate,
} from './shopCatalogService.js';

export {
  getUserItems,
  equipItem,
  unequipItem,
  getEquippedAvatarFrame,
} from './shopInventoryService.js';

export {
  buyItem,
  giftItem,
  createPendingOrder,
  fulfillOrder,
  cancelOrder,
  closeOrphanPendingOrders,
  refundOrder,
  shipOrder,
  adminGrantShopItem,
  adminRevokeShopGrant,
  cleanupStalePendingShopOrders,
} from './shopOrderService.js';

export { getShopOrders } from './shopOrderQueryService.js';
