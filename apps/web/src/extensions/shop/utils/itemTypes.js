/**
 * 商城商品类型注册表、分类、履约模式与工具函数
 *
 * 扩展（如未来的 membership / digital_code）可通过 registerShopItemType 动态注册新类型，
 * 无需修改商城核心组件。
 */

export const ITEM_TYPES = {
  AVATAR_FRAME: 'avatar_frame',
  BADGE: 'badge',
  DIGITAL_CODE: 'digital_code',
  PHYSICAL: 'physical',
  PRIZE: 'prize',
  CUSTOM: 'custom',
};

export const STOCK_MODES = {
  COUNTER: 'counter',
  CODE_POOL: 'code_pool',
  UNLIMITED: 'unlimited',
};

export const ITEM_STATUS_FILTERS = {
  ALL: 'all',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
};

export const ITEM_CATEGORIES = {
  GENERAL: 'general',
  DECORATION: 'decoration',
  PROPS: 'props',
  PHYSICAL: 'physical',
  PRIZE: 'prize',
  CODE: 'code',
};

export const ITEM_CATEGORY_LABELS = {
  [ITEM_CATEGORIES.GENERAL]: '综合',
  [ITEM_CATEGORIES.DECORATION]: '个性装扮',
  [ITEM_CATEGORIES.PROPS]: '功能道具',
  [ITEM_CATEGORIES.PHYSICAL]: '实物周边',
  [ITEM_CATEGORIES.PRIZE]: '活动奖品',
  [ITEM_CATEGORIES.CODE]: '卡密券码',
};

export const FULFILLMENT_MODES = {
  INSTANT_INVENTORY: 'instant_inventory',
  INSTANT_GRANT: 'instant_grant',
  ASYNC_MANUAL: 'async_manual',
  CODE_DELIVERY: 'code_delivery',
};

export const FULFILLMENT_MODE_LABELS = {
  [FULFILLMENT_MODES.INSTANT_INVENTORY]: '即时入背包',
  [FULFILLMENT_MODES.INSTANT_GRANT]: '即时授权发放',
  [FULFILLMENT_MODES.ASYNC_MANUAL]: '实物/人工发货',
  [FULFILLMENT_MODES.CODE_DELIVERY]: '卡密自动交付',
};

export const CHECKOUT_FORM_PRESETS = {
  none: {
    preset: 'none',
    label: '无需填写',
    fields: [],
  },
  shipping: {
    preset: 'shipping',
    label: '快递收货地址（姓名 / 电话 / 地址 / 备注）',
    fields: [
      {
        key: 'recipientName',
        label: '收件人姓名',
        type: 'text',
        required: true,
        placeholder: '请输入收件人姓名',
        maxLength: 50,
      },
      {
        key: 'phone',
        label: '联系电话',
        type: 'tel',
        required: true,
        placeholder: '请输入手机号码',
        maxLength: 30,
      },
      {
        key: 'address',
        label: '收货地址',
        type: 'textarea',
        required: true,
        placeholder: '省/市/区及详细街道门牌号',
        maxLength: 300,
      },
      {
        key: 'remark',
        label: '订单备注',
        type: 'text',
        required: false,
        placeholder: '如尺码、颜色偏好等（选填）',
        maxLength: 200,
      },
    ],
  },
  contact: {
    preset: 'contact',
    label: '人工发奖联系方式（联系方式 / 外部账号 / 备注）',
    fields: [
      {
        key: 'contact',
        label: '联系方式',
        type: 'text',
        required: true,
        placeholder: '邮箱 / 微信 / QQ / 手机号',
        maxLength: 100,
      },
      {
        key: 'account',
        label: '领奖账号',
        type: 'text',
        required: false,
        placeholder: '如需发放至外部账号请填写（选填）',
        maxLength: 100,
      },
      {
        key: 'remark',
        label: '备注说明',
        type: 'text',
        required: false,
        placeholder: '补充说明（选填）',
        maxLength: 200,
      },
    ],
  },
};

// 动态商品类型注册表（保持插入顺序）
const shopItemTypeRegistry = new Map([
  [
    ITEM_TYPES.AVATAR_FRAME,
    {
      type: ITEM_TYPES.AVATAR_FRAME,
      label: '头像框',
      description: '购买后可装备在个人头像外圈',
      defaultCategory: ITEM_CATEGORIES.DECORATION,
      defaultFulfillmentMode: FULFILLMENT_MODES.INSTANT_INVENTORY,
      defaultStockMode: STOCK_MODES.COUNTER,
      defaultConsumeType: 'non_consumable',
      defaultGiftable: true,
      defaultCheckoutPreset: 'none',
      supportsDuration: true,
    },
  ],
  [
    ITEM_TYPES.BADGE,
    {
      type: ITEM_TYPES.BADGE,
      label: '勋章',
      description: '购买即自动解锁对应荣誉勋章',
      defaultCategory: ITEM_CATEGORIES.DECORATION,
      defaultFulfillmentMode: FULFILLMENT_MODES.INSTANT_GRANT,
      defaultStockMode: STOCK_MODES.COUNTER,
      defaultConsumeType: 'non_consumable',
      defaultGiftable: true,
      defaultCheckoutPreset: 'none',
      supportsDuration: true,
    },
  ],
  [
    ITEM_TYPES.DIGITAL_CODE,
    {
      type: ITEM_TYPES.DIGITAL_CODE,
      label: '卡密/邀请码',
      description: '自动发码，支持一码一用或多次',
      defaultCategory: ITEM_CATEGORIES.CODE,
      defaultFulfillmentMode: FULFILLMENT_MODES.CODE_DELIVERY,
      defaultStockMode: STOCK_MODES.CODE_POOL,
      defaultConsumeType: 'consumable',
      defaultGiftable: false,
      defaultCheckoutPreset: 'none',
    },
  ],
  [
    ITEM_TYPES.PHYSICAL,
    {
      type: ITEM_TYPES.PHYSICAL,
      label: '实物/人工发货',
      description: '寄快递实物，或人工发奖/服务',
      defaultCategory: ITEM_CATEGORIES.PHYSICAL,
      defaultFulfillmentMode: FULFILLMENT_MODES.ASYNC_MANUAL,
      defaultStockMode: STOCK_MODES.COUNTER,
      defaultConsumeType: 'consumable',
      defaultGiftable: false,
      defaultCheckoutPreset: 'shipping',
    },
  ],
  [
    ITEM_TYPES.CUSTOM,
    {
      type: ITEM_TYPES.CUSTOM,
      label: '自定义道具',
      description: '背包道具、消耗卡或扩展自定义项',
      defaultCategory: ITEM_CATEGORIES.PROPS,
      defaultFulfillmentMode: FULFILLMENT_MODES.INSTANT_INVENTORY,
      defaultStockMode: STOCK_MODES.COUNTER,
      defaultConsumeType: 'consumable',
      defaultGiftable: true,
      defaultCheckoutPreset: 'none',
    },
  ],
]);

/**
 * 动态注册商城商品类型（供其他前端扩展按需调用）
 * @param {string} type
 * @param {Object} config
 */
export function registerShopItemType(type, config) {
  if (!type) return;
  shopItemTypeRegistry.set(type, {
    type,
    label: config?.label || type,
    defaultCategory: config?.defaultCategory || ITEM_CATEGORIES.GENERAL,
    defaultFulfillmentMode: config?.defaultFulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY,
    defaultConsumeType: config?.defaultConsumeType || 'consumable',
    defaultGiftable: config?.defaultGiftable !== false,
    defaultCheckoutPreset: config?.defaultCheckoutPreset || 'none',
    ...config,
  });
}

export function getShopItemTypeConfig(type) {
  return shopItemTypeRegistry.get(type) || null;
}

export function getRegisteredShopItemTypes() {
  return Array.from(shopItemTypeRegistry.values());
}

export const ITEM_TYPE_LABELS = {
  ...Object.fromEntries(
    Array.from(shopItemTypeRegistry.entries()).map(([k, v]) => [k, v.label])
  ),
  // 向后兼容历史 prize 类型展示
  [ITEM_TYPES.PRIZE]: '实物/人工发货',
};

/**
 * 获取商品类型的标签
 * @param {string} type - 商品类型键值
 * @returns {string} 可读标签
 */
export function getItemTypeLabel(type) {
  return shopItemTypeRegistry.get(type)?.label || ITEM_TYPE_LABELS[type] || type;
}

export function getItemCategoryLabel(category) {
  return ITEM_CATEGORY_LABELS[category] || category || '综合';
}

/**
 * 判断商品类型是否支持有效天数（限时/永久）配置
 */
export function itemSupportsDuration(type) {
  return Boolean(shopItemTypeRegistry.get(type)?.supportsDuration);
}

/**
 * 判断非消耗品商品是否已被当前用户「永久拥有」（限时持有允许继续购买续期）
 */
export function isItemAlreadyOwned(item) {
  if (!item) return false;
  const mode = item.fulfillmentMode || FULFILLMENT_MODES.INSTANT_INVENTORY;
  const isOwnable =
    mode === FULFILLMENT_MODES.INSTANT_INVENTORY ||
    mode === FULFILLMENT_MODES.INSTANT_GRANT;
  const consumeType = item.consumeType || 'non_consumable';
  return (
    isOwnable &&
    consumeType === 'non_consumable' &&
    item.owned === true &&
    item.ownedPermanent !== false
  );
}

export function getFulfillmentModeLabel(mode) {
  return FULFILLMENT_MODE_LABELS[mode] || mode || '即时入背包';
}

/**
 * 获取所有可筛选的商品类型选项
 * @param {boolean} includeAll - 是否包含“全部”选项
 * @returns {Array} {value, label} 对象数组
 */
export function getItemTypeOptions(includeAll = true) {
  const options = Array.from(shopItemTypeRegistry.values()).map((entry) => ({
    value: entry.type,
    label: entry.label,
  }));

  if (includeAll) {
    return [{ value: 'all', label: '全部' }, ...options];
  }

  return options;
}

/**
 * 解析商品有效人民币直购价（分）：优先读取正式字段 fiatPriceFen，兼容历史 metadata.fiatPriceFen 与法币余额币种
 */
export function resolveItemFiatPriceFen(item, account = null) {
  if (!item) return 0;
  const direct = Number(item.fiatPriceFen);
  if (Number.isSafeInteger(direct) && direct > 0) {
    return direct;
  }
  try {
    const parsedMeta =
      typeof item.metadata === 'string'
        ? JSON.parse(item.metadata)
        : (item.metadata || {});
    const metaFen = Number(parsedMeta?.fiatPriceFen);
    if (Number.isSafeInteger(metaFen) && metaFen > 0) {
      return metaFen;
    }
  } catch {
    // 忽略非法 JSON
  }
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

/**
 * 计算商品当前销售状态（active | upcoming | ended）
 */
export function getItemSaleStatus(item) {
  if (item?.saleStatus) return item.saleStatus;
  const now = new Date();
  if (item?.saleStartAt && new Date(item.saleStartAt) > now) return 'upcoming';
  if (item?.saleEndAt && new Date(item.saleEndAt) <= now) return 'ended';
  return 'active';
}

/**
 * 检查商品是否过期
 * @param {string|null} expiresAt - ISO 日期字符串或 null
 * @returns {boolean}
 */
export function isItemExpired(expiresAt) {
  if (!expiresAt) return false;
  return new Date(expiresAt) < new Date();
}
