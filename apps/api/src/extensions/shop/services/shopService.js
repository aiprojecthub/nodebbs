/**
 * 商城服务统一门面（按职责拆分至 catalog / inventory / order / helpers 四个子模块）
 */
export {
  parseMetadata,
  getEffectiveFiatPriceFen,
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
  getUserEquippedItems,
  equipItem,
  unequipItem,
  getEquippedAvatarFrame,
  useItem,
} from './shopInventoryService.js';

export {
  buyItem,
  giftItem,
  getShopOrders,
  createPendingOrder,
  fulfillOrder,
  cancelOrder,
  closeOrphanPendingOrders,
  refundOrder,
  shipOrder,
  confirmOrderReceipt,
  autoCompleteShippedOrders,
  adminGrantShopItem,
} from './shopOrderService.js';
