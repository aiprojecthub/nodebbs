/**
 * 商城扩展通用常量、预设表单模板与校验工具
 */

export const FULFILLMENT_MODES = {
  INSTANT_INVENTORY: 'instant_inventory', // 即时发放到用户背包（头像框、消耗品道具、勋章兼容）
  INSTANT_GRANT: 'instant_grant', // 即时外部授权，不进入背包
  ASYNC_MANUAL: 'async_manual', // 异步人工履约/实物发货（付款后待发货 -> 已发货 -> 已完成）
  CODE_DELIVERY: 'code_delivery', // 发码交付（卡密池原子分配）
};

export const VALID_FULFILLMENT_MODES = Object.values(FULFILLMENT_MODES);

export const STOCK_MODES = {
  COUNTER: 'counter', // 数字库存（null 表示无限）
  CODE_POOL: 'code_pool', // 由 shop_code_pool 实时计算
  UNLIMITED: 'unlimited', // 无限库存
};

export const VALID_STOCK_MODES = Object.values(STOCK_MODES);

export const SHOP_ORDER_STATUSES = {
  PENDING: 'pending',
  PAID: 'paid',
  AWAITING_FULFILLMENT: 'awaiting_fulfillment',
  SHIPPED: 'shipped',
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

export const SHOP_CATEGORIES = {
  GENERAL: 'general',
  DECORATION: 'decoration',
  PROPS: 'props',
  PHYSICAL: 'physical',
  PRIZE: 'prize',
  CODE: 'code',
};

/**
 * 下单信息收集表单预设模板
 */
export const CHECKOUT_FORM_PRESETS = {
  shipping: {
    preset: 'shipping',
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

/**
 * 规范化商品下单表单定义
 * 支持传入预设名（'shipping' / 'contact'）或完整 schema 对象
 * @param {string|object|null|undefined} rawSchema
 * @returns {{ preset?: string, fields: Array }|null}
 */
export function normalizeCheckoutSchema(rawSchema) {
  if (!rawSchema) return null;
  if (typeof rawSchema === 'string') {
    const trimmed = rawSchema.trim();
    if (!trimmed || trimmed === 'none') return null;
    if (CHECKOUT_FORM_PRESETS[trimmed]) {
      return CHECKOUT_FORM_PRESETS[trimmed];
    }
    try {
      const parsed = JSON.parse(trimmed);
      return normalizeCheckoutSchema(parsed);
    } catch {
      return null;
    }
  }
  if (typeof rawSchema !== 'object') return null;
  if (rawSchema.preset && CHECKOUT_FORM_PRESETS[rawSchema.preset] && !Array.isArray(rawSchema.fields)) {
    return CHECKOUT_FORM_PRESETS[rawSchema.preset];
  }
  if (!Array.isArray(rawSchema.fields) || rawSchema.fields.length === 0) {
    return null;
  }
  const fields = rawSchema.fields
    .filter((f) => f && typeof f.key === 'string' && f.key.trim() && typeof f.label === 'string' && f.label.trim())
    .slice(0, 10)
    .map((f) => ({
      key: f.key.trim().slice(0, 40),
      label: f.label.trim().slice(0, 50),
      type: ['text', 'tel', 'email', 'textarea'].includes(f.type) ? f.type : 'text',
      required: Boolean(f.required),
      placeholder: typeof f.placeholder === 'string' ? f.placeholder.slice(0, 120) : '',
      maxLength: Number.isInteger(f.maxLength) && f.maxLength > 0 ? Math.min(f.maxLength, 500) : 200,
    }));

  if (fields.length === 0) return null;
  return {
    ...(rawSchema.preset ? { preset: String(rawSchema.preset) } : {}),
    fields,
  };
}

/**
 * 按商品 checkoutSchema 校验并清洗买家提交的表单数据
 * @param {object|null} checkoutSchema
 * @param {object|null|undefined} buyerFormData
 * @returns {object|null}
 */
export function validateAndSanitizeBuyerForm(checkoutSchema, buyerFormData) {
  const schema = normalizeCheckoutSchema(checkoutSchema);
  if (!schema) {
    return null;
  }

  const input = buyerFormData && typeof buyerFormData === 'object' ? buyerFormData : {};
  const sanitized = {};

  for (const field of schema.fields) {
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

/**
 * 计算商品当前销售时间窗状态
 * @param {{ saleStartAt?: Date|string|null, saleEndAt?: Date|string|null }} item
 * @param {Date} [now]
 * @returns {'active'|'upcoming'|'ended'}
 */
export function getItemSaleStatus(item, now = new Date()) {
  if (item?.saleStartAt && new Date(item.saleStartAt) > now) {
    return 'upcoming';
  }
  if (item?.saleEndAt && new Date(item.saleEndAt) <= now) {
    return 'ended';
  }
  return 'active';
}
