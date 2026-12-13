/**
 * 支付扩展常量定义
 */

export const PAYMENT_PROVIDERS = {
  ALIPAY: 'alipay',
  WECHAT: 'wechat',
};

export const VALID_PAYMENT_PROVIDERS = Object.values(PAYMENT_PROVIDERS);

export const PAYMENT_SCENES = {
  ALIPAY_QR: 'alipay_qr',
  ALIPAY_PAGE: 'alipay_page',
  ALIPAY_WAP: 'alipay_wap',
  WECHAT_NATIVE: 'wechat_native',
  WECHAT_H5: 'wechat_h5',
  WECHAT_JSAPI: 'wechat_jsapi',
};

export const PROVIDER_DEFAULT_SCENES = {
  [PAYMENT_PROVIDERS.ALIPAY]: [
    PAYMENT_SCENES.ALIPAY_QR,
    PAYMENT_SCENES.ALIPAY_PAGE,
    PAYMENT_SCENES.ALIPAY_WAP,
  ],
  [PAYMENT_PROVIDERS.WECHAT]: [
    PAYMENT_SCENES.WECHAT_NATIVE,
    PAYMENT_SCENES.WECHAT_H5,
  ],
};

export const PAYMENT_ORDER_STATUS = {
  PENDING: 'pending',
  PAID: 'paid',
  CLOSED: 'closed',
  FAILED: 'failed',
  PARTIAL_REFUNDED: 'partial_refunded',
  REFUNDED: 'refunded',
};

export const PAYMENT_REFUND_STATUS = {
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
};

export const PAYMENT_BIZ_TYPES = {
  LEDGER_RECHARGE: 'ledger_recharge',
  SHOP_ORDER: 'shop_order',
};

export const DEFAULT_FIAT_CURRENCY = 'CNY';
export const DEFAULT_ORDER_TTL_MINUTES = 15;
