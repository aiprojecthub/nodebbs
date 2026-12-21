import {
  parseAvatarFrameMetadata,
  isImageAvatarFrame,
  normalizeCssRing,
} from '@/utils/avatarFrame';
import { itemSupportsDuration } from '@/extensions/shop/utils/itemTypes';
import { formatCurrencyAmount } from '@/extensions/ledger/utils/formatters';
import { formatFen } from '@/lib/commerce';

export const ORDER_STATUSES = {
  PENDING: 'pending',
  AWAITING_FULFILLMENT: 'awaiting_fulfillment',
  FULFILLED: 'fulfilled',
  CANCELLED: 'cancelled',
  REFUNDED: 'refunded',
};

export const ORDER_TYPES = {
  PURCHASE: 'purchase',
  GIFT: 'gift',
  ADMIN_GRANT: 'admin_grant',
};

export const PAYMENT_CHANNELS = {
  LEDGER: 'ledger',
  EXTERNAL_PAYMENT: 'external_payment',
  ADMIN_GRANT: 'admin_grant',
};

export const ORDER_STATUS_META = {
  [ORDER_STATUSES.PENDING]: { label: '待支付', variant: 'outline' },
  [ORDER_STATUSES.AWAITING_FULFILLMENT]: { label: '待发货', variant: 'destructive' },
  [ORDER_STATUSES.FULFILLED]: { label: '已完成', variant: 'default' },
  [ORDER_STATUSES.CANCELLED]: { label: '已取消', variant: 'secondary' },
  [ORDER_STATUSES.REFUNDED]: { label: '已退款', variant: 'secondary' },
};

export const CHANNEL_LABELS = {
  [PAYMENT_CHANNELS.LEDGER]: '站内余额',
  [PAYMENT_CHANNELS.EXTERNAL_PAYMENT]: '在线支付',
  [PAYMENT_CHANNELS.ADMIN_GRANT]: '后台发放',
};

export const FORM_FIELD_LABELS = {
  recipientName: '收件人',
  phone: '联系电话',
  address: '收货地址',
  contact: '联系方式',
  account: '领奖账号',
  remark: '备注',
};

export function parseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function isFreeGrantOrder(order) {
  return Boolean(
    order &&
      (order.paymentChannel === PAYMENT_CHANNELS.ADMIN_GRANT || order.settledCurrency === 'FREE'),
  );
}

export function isGiftReceiver(order, currentUser, isAdmin = false) {
  return Boolean(
    !isAdmin &&
      order &&
      currentUser?.id &&
      order.orderType === ORDER_TYPES.GIFT &&
      order.recipientUserId === currentUser.id &&
      order.buyerUserId !== currentUser.id,
  );
}

export function getOrderTypeLabel(order, currentUser, isAdmin = false) {
  if (!order) return '';
  if (order.orderType === ORDER_TYPES.GIFT) {
    return isGiftReceiver(order, currentUser, isAdmin) ? '获赠' : '赠送';
  }
  if (order.orderType === ORDER_TYPES.ADMIN_GRANT) {
    return '后台发放';
  }
  return '购买';
}

/**
 * 统一格式化订单金额（表格与详情弹窗共用）
 */
export function formatOrderAmountParts(amount, order) {
  if (isFreeGrantOrder(order)) {
    return {
      isFree: true,
      isFiat: false,
      formattedValue: '免费发放',
      unitLabel: '',
      text: '免费发放',
    };
  }

  const isFiat = order?.settledCurrency === 'CNY';
  const numericAmount = Number(amount ?? 0);
  if (isFiat) {
    const formattedValue = `¥${formatFen(numericAmount)}`;
    return {
      isFree: false,
      isFiat: true,
      formattedValue,
      unitLabel: '',
      text: formattedValue,
    };
  }

  const precision = order?.settledCurrencyPrecision ?? order?.currencyPrecision ?? 0;
  const formattedValue = formatCurrencyAmount(numericAmount, precision);
  const unitLabel =
    order?.settledCurrencySymbol || order?.settledCurrencyName || order?.currencyName || '';

  return {
    isFree: false,
    isFiat: false,
    formattedValue,
    unitLabel,
    text: unitLabel ? `${formattedValue} ${unitLabel}` : formattedValue,
  };
}

export function formatOrderAmount(amount, order) {
  return formatOrderAmountParts(amount, order).text;
}

export function getUsageGuideFromSnapshot(snapshot) {
  const meta = parseJsonObject(snapshot?.metadata);
  return meta?.usageGuide || '';
}

export function formatCodesForCopy(codes) {
  if (!Array.isArray(codes) || codes.length === 0) return '';
  return codes.map((d) => (d.secret ? `${d.code} | ${d.secret}` : d.code)).join('\n');
}

export function getBuyerFormEntries(buyerFormData) {
  if (!buyerFormData || typeof buyerFormData !== 'object') return [];
  return Object.entries(buyerFormData).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== '',
  );
}

export function formatBuyerFormForCopy(buyerFormData) {
  return getBuyerFormEntries(buyerFormData)
    .map(([k, v]) => `${FORM_FIELD_LABELS[k] || k}: ${v}`)
    .join('\n');
}

export function hasShippingInfo(shippingInfo) {
  return Boolean(
    shippingInfo && (shippingInfo.carrier || shippingInfo.trackingNo || shippingInfo.remark),
  );
}

export function hasRenderableAvatarFrame(rawMetadata) {
  const frame = parseAvatarFrameMetadata(rawMetadata);
  if (!frame) return false;
  if (isImageAvatarFrame(frame)) {
    return Boolean(frame.imageUrl);
  }
  return Boolean(normalizeCssRing(frame));
}

export function resolveOrderDurationLabel(order, snapshot, orderMeta) {
  if (!order || !itemSupportsDuration(order.itemType)) return null;

  const receiptDays = order.fulfillmentReceipt?.durationDays;
  if (receiptDays !== undefined) {
    return receiptDays && Number(receiptDays) > 0 ? `${receiptDays} 天` : '永久有效';
  }

  if (order.orderType === ORDER_TYPES.ADMIN_GRANT && orderMeta?.durationDays !== undefined) {
    return orderMeta.durationDays && Number(orderMeta.durationDays) > 0
      ? `${orderMeta.durationDays} 天`
      : '永久有效';
  }

  const snapDays = snapshot?.durationDays;
  if (snapDays && Number(snapDays) > 0) {
    const qty = Math.max(1, Number(order.quantity) || 1);
    return `${Number(snapDays) * qty} 天`;
  }
  return '永久有效';
}

export function formatUserLabel(name, username, userId) {
  if (name && username && name !== username) {
    return `${name} (@${username})`;
  }
  if (name || username) return name || `@${username}`;
  return userId ? `#${userId}` : '-';
}
