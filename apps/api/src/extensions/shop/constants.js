/**
 * 商城扩展常量、商品类型与履约映射、买家表单预设校验
 */

export const SHOP_ITEM_TYPES = {
  AVATAR_FRAME: 'avatar_frame',
  BADGE: 'badge',
  DIGITAL_CODE: 'digital_code',
  PHYSICAL: 'physical',
};

export const VALID_SHOP_ITEM_TYPES = Object.values(SHOP_ITEM_TYPES);

export const FULFILLMENT_MODES = {
  INSTANT_INVENTORY: 'instant_inventory', // 头像框：即时入背包佩戴
  INSTANT_GRANT: 'instant_grant', // 勋章：外部履约处理器即时授权
  CODE_DELIVERY: 'code_delivery', // 卡密：一码一用卡密池自动发码
  ASYNC_MANUAL: 'async_manual', // 实物/人工发奖：待发货 -> 发货即完成
};

/**
 * 商品类型与履约模式 1:1 映射（消除冗余 stockMode / fulfillmentMode 人工组合错误）
 */
const TYPE_TO_FULFILLMENT = {
  [SHOP_ITEM_TYPES.AVATAR_FRAME]: FULFILLMENT_MODES.INSTANT_INVENTORY,
  [SHOP_ITEM_TYPES.BADGE]: FULFILLMENT_MODES.INSTANT_GRANT,
  [SHOP_ITEM_TYPES.DIGITAL_CODE]: FULFILLMENT_MODES.CODE_DELIVERY,
  [SHOP_ITEM_TYPES.PHYSICAL]: FULFILLMENT_MODES.ASYNC_MANUAL,
};

export function getFulfillmentModeByType(itemType) {
  return TYPE_TO_FULFILLMENT[itemType] || FULFILLMENT_MODES.INSTANT_INVENTORY;
}

export function isCodePoolItemType(itemType) {
  return itemType === SHOP_ITEM_TYPES.DIGITAL_CODE;
}

export function isSingleOwnItemType(itemType) {
  return itemType === SHOP_ITEM_TYPES.AVATAR_FRAME || itemType === SHOP_ITEM_TYPES.BADGE;
}

export const SHOP_ORDER_STATUSES = {
  PENDING: 'pending',
  AWAITING_FULFILLMENT: 'awaiting_fulfillment',
  FULFILLED: 'fulfilled',
  CANCELLED: 'cancelled',
  REFUNDED: 'refunded',
};

export const VALID_SHOP_ORDER_STATUSES = Object.values(SHOP_ORDER_STATUSES);

export const SHOP_ITEM_STATUS_FILTERS = {
  ALL: 'all',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
};

export const VALID_SHOP_ITEM_STATUS_FILTERS = Object.values(SHOP_ITEM_STATUS_FILTERS);

export const BUYER_FORM_TYPES = {
  NONE: 'none',
  SHIPPING: 'shipping',
  CONTACT: 'contact',
};

export const VALID_BUYER_FORM_TYPES = Object.values(BUYER_FORM_TYPES);

/**
 * 下单信息收集预设字段（仅用于 physical 实物/人工发奖）
 */
export const BUYER_FORM_PRESETS = {
  shipping: [
    { key: 'recipientName', label: '收件人姓名', required: true, maxLength: 50 },
    { key: 'phone', label: '联系电话', required: true, maxLength: 30 },
    { key: 'address', label: '收货地址', required: true, maxLength: 300 },
    { key: 'remark', label: '订单备注', required: false, maxLength: 200 },
  ],
  contact: [
    { key: 'contact', label: '联系方式', required: true, maxLength: 100 },
    { key: 'account', label: '领奖账号', required: false, maxLength: 100 },
    { key: 'remark', label: '备注说明', required: false, maxLength: 200 },
  ],
};

/**
 * 按商品 buyerFormType 校验并清洗买家提交的表单数据
 */
export function validateAndSanitizeBuyerForm(buyerFormType, buyerFormData) {
  const fields = BUYER_FORM_PRESETS[buyerFormType];
  if (!fields) return null;

  const input = buyerFormData && typeof buyerFormData === 'object' ? buyerFormData : {};
  const sanitized = {};

  for (const field of fields) {
    const rawVal = input[field.key];
    const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();

    if (field.required && !strVal) {
      throw Object.assign(new Error(`请填写「${field.label}」`), {
        statusCode: 400,
        code: 'BUYER_FORM_REQUIRED',
      });
    }
    if (strVal.length > field.maxLength) {
      throw Object.assign(new Error(`「${field.label}」不能超过 ${field.maxLength} 个字符`), {
        statusCode: 400,
        code: 'BUYER_FORM_TOO_LONG',
      });
    }
    if (strVal) {
      sanitized[field.key] = strVal;
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : null;
}
