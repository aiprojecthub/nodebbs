/**
 * 商城商品类型、履约映射、买家表单预设与通用纯函数
 */

export const ITEM_TYPES = {
  AVATAR_FRAME: 'avatar_frame',
  BADGE: 'badge',
  DIGITAL_CODE: 'digital_code',
  PHYSICAL: 'physical',
};

export const ITEM_STATUS_FILTERS = {
  ALL: 'all',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
};

export const FULFILLMENT_MODES = {
  INSTANT_INVENTORY: 'instant_inventory',
  INSTANT_GRANT: 'instant_grant',
  CODE_DELIVERY: 'code_delivery',
  ASYNC_MANUAL: 'async_manual',
};

export const FULFILLMENT_MODE_LABELS = {
  [FULFILLMENT_MODES.INSTANT_INVENTORY]: '即时入背包',
  [FULFILLMENT_MODES.INSTANT_GRANT]: '即时授权发放',
  [FULFILLMENT_MODES.CODE_DELIVERY]: '卡密自动交付',
  [FULFILLMENT_MODES.ASYNC_MANUAL]: '实物/人工发货',
};

export const BUYER_FORM_PRESETS = {
  none: {
    preset: 'none',
    label: '无需填写',
    fields: [],
  },
  shipping: {
    preset: 'shipping',
    label: '快递收货地址',
    fields: [
      { key: 'recipientName', label: '收件人姓名', type: 'text', required: true, placeholder: '请输入收件人姓名', maxLength: 50 },
      { key: 'phone', label: '联系电话', type: 'tel', required: true, placeholder: '请输入手机号码', maxLength: 30 },
      { key: 'address', label: '收货地址', type: 'textarea', required: true, placeholder: '省/市/区及详细街道门牌号', maxLength: 300 },
      { key: 'remark', label: '订单备注', type: 'text', required: false, placeholder: '如尺码、颜色偏好等（选填）', maxLength: 200 },
    ],
  },
  contact: {
    preset: 'contact',
    label: '联系方式 / 外部账号',
    fields: [
      { key: 'contact', label: '联系方式', type: 'text', required: true, placeholder: '邮箱 / 微信 / QQ / 手机号', maxLength: 100 },
      { key: 'account', label: '领奖账号', type: 'text', required: false, placeholder: '如需发放至外部账号请填写（选填）', maxLength: 100 },
      { key: 'remark', label: '备注说明', type: 'text', required: false, placeholder: '补充说明（选填）', maxLength: 200 },
    ],
  },
};

export const SHOP_ITEM_TYPE_LIST = [
  {
    type: ITEM_TYPES.AVATAR_FRAME,
    label: '头像框',
    description: '购买后可装备在个人头像外圈',
    fulfillmentMode: FULFILLMENT_MODES.INSTANT_INVENTORY,
    defaultGiftable: true,
    defaultBuyerFormType: 'none',
    supportsDuration: true,
    singleOwn: true,
  },
  {
    type: ITEM_TYPES.BADGE,
    label: '勋章',
    description: '购买即自动解锁对应荣誉勋章',
    fulfillmentMode: FULFILLMENT_MODES.INSTANT_GRANT,
    defaultGiftable: true,
    defaultBuyerFormType: 'none',
    supportsDuration: true,
    singleOwn: true,
  },
  {
    type: ITEM_TYPES.DIGITAL_CODE,
    label: '卡密/邀请码',
    description: '一码一用，购买后自动发码',
    fulfillmentMode: FULFILLMENT_MODES.CODE_DELIVERY,
    defaultGiftable: false,
    defaultBuyerFormType: 'none',
    supportsDuration: false,
    singleOwn: false,
  },
  {
    type: ITEM_TYPES.PHYSICAL,
    label: '实物/人工发货',
    description: '寄快递实物，或人工发奖/服务',
    fulfillmentMode: FULFILLMENT_MODES.ASYNC_MANUAL,
    defaultGiftable: false,
    defaultBuyerFormType: 'shipping',
    supportsDuration: false,
    singleOwn: false,
  },
];

const SHOP_ITEM_TYPE_MAP = new Map(SHOP_ITEM_TYPE_LIST.map((entry) => [entry.type, entry]));

export function getShopItemTypeConfig(type) {
  return SHOP_ITEM_TYPE_MAP.get(type) || null;
}

export function getRegisteredShopItemTypes() {
  return SHOP_ITEM_TYPE_LIST;
}

export function getItemTypeLabel(type) {
  return SHOP_ITEM_TYPE_MAP.get(type)?.label || type;
}

export function getFulfillmentModeByType(type) {
  return SHOP_ITEM_TYPE_MAP.get(type)?.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
}

export function getFulfillmentModeLabel(mode) {
  return FULFILLMENT_MODE_LABELS[mode] || mode || '即时入背包';
}

export function isCodePoolItemType(type) {
  return type === ITEM_TYPES.DIGITAL_CODE;
}

export function isSingleOwnItemType(type) {
  return Boolean(SHOP_ITEM_TYPE_MAP.get(type)?.singleOwn);
}

export function itemSupportsDuration(type) {
  return Boolean(SHOP_ITEM_TYPE_MAP.get(type)?.supportsDuration);
}

/**
 * 判断单件持有型商品是否已被当前用户「永久拥有」（限时持有允许继续购买续期）
 */
export function isItemAlreadyOwned(item) {
  if (!item) return false;
  return isSingleOwnItemType(item.type) && item.owned === true && item.ownedPermanent !== false;
}

export function getItemTypeOptions(includeAll = true) {
  const options = SHOP_ITEM_TYPE_LIST.map((entry) => ({
    value: entry.type,
    label: entry.label,
  }));
  return includeAll ? [{ value: 'all', label: '全部' }, ...options] : options;
}

/**
 * 解析商品有效人民币直购价（分）
 */
export function resolveItemFiatPriceFen(item, account = null) {
  if (!item) return 0;
  const direct = Number(item.fiatPriceFen);
  if (Number.isSafeInteger(direct) && direct > 0) return direct;
  if (
    item.allowLedgerPay !== false &&
    account?.currency?.kind === 'fiat_balance' &&
    Number(account?.currency?.precision) === 2 &&
    Number(item.price) > 0
  ) {
    return Number(item.price);
  }
  return 0;
}

export function isItemExpired(expiresAt) {
  if (!expiresAt) return false;
  return new Date(expiresAt) < new Date();
}
