/**
 * 通用商业/交易前端纯函数工具（零扩展静态依赖，可供 shop / membership 等任意扩展共用且安全通过 ext:prune）
 */

export const PAY_MODES = [
  { value: 'ledger', label: '仅站内货币' },
  { value: 'fiat', label: '仅人民币直购' },
  { value: 'both', label: '两者皆可' },
];

export const DURATION_PRESETS = [
  { label: '7 天', days: 7, value: '7' },
  { label: '30 天', days: 30, value: '30' },
  { label: '90 天', days: 90, value: '90' },
  { label: '365 天', days: 365, value: '365' },
];

/**
 * 从 allowLedgerPay 与 fiatPriceFen 推导三态定价模式
 * @param {boolean} allowLedgerPay
 * @param {number|string|null|undefined} fiatPriceFen
 * @returns {'ledger'|'fiat'|'both'}
 */
export function detectPayMode(allowLedgerPay, fiatPriceFen) {
  const hasLedger = allowLedgerPay !== false;
  const hasFiat = Number(fiatPriceFen) > 0;
  if (hasLedger && hasFiat) return 'both';
  if (!hasLedger && hasFiat) return 'fiat';
  return 'ledger';
}

/**
 * 统一格式化人民币金额（分 -> 两位小数元字符串，如 1990 -> '19.90'）
 */
export function formatFen(fen) {
  return (Number(fen || 0) / 100).toFixed(2);
}

/**
 * 紧凑人民币金额展示（去掉末尾多余 .00 / 0，适合定价卡片大字，如 2000 -> '20'、1990 -> '19.9'）
 */
export function formatFenCompact(fen) {
  const n = Number(fen || 0) / 100;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, '');
}

/**
 * 通用站内货币金额格式化兜底实现（在未启用 ledger 扩展时与 ledger/utils/formatters 保持一致语义）
 */
export function fallbackFormatCurrencyAmount(amount, precision = 0) {
  const value = Number(amount || 0);
  if (!precision) return value.toLocaleString();
  return (value / 10 ** precision).toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function fallbackParseCurrencyInput(input, precision = 0) {
  const n = Number(input);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10 ** precision);
}

export function fallbackToEditableCurrencyValue(amount, precision = 0) {
  const value = Number(amount || 0);
  if (!precision) return String(Math.trunc(value));
  return (value / 10 ** precision).toFixed(precision);
}

/**
 * 生成客户端幂等键（支持浏览器 crypto.randomUUID 与降级兜底）
 */
export function generateIdemKey(prefix = 'order') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 根据可用支付渠道推导默认支付方式（'ledger' 或渠道 provider 名）
 */
export function resolveDefaultPayMethod({
  canLedgerPay,
  canFiatPay,
  paymentProviders = [],
}) {
  if (canLedgerPay) return 'ledger';
  if (canFiatPay && paymentProviders.length > 0) {
    return paymentProviders[0].provider;
  }
  return 'ledger';
}

/**
 * 将剩余秒数格式化为向上取整的天数文案
 */
export function formatRemainingDays(seconds) {
  if (seconds === null || seconds === undefined) return '终身';
  const days = Math.max(1, Math.ceil(Number(seconds) / 86400));
  return `${days} 天`;
}

function buildAdminUrl(pathname, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * 构造管理后台单据深链（集中维护路由与参数约定，避免各模块散落拼接）
 */
export function buildAdminPaymentOrderHref({ keyword, bizType } = {}) {
  return buildAdminUrl('/dashboard/payment', { tab: 'orders', bizType, keyword });
}

export function buildAdminLedgerTxHref({ keyword, type } = {}) {
  return buildAdminUrl('/dashboard/ledger', { tab: 'transactions', type, keyword });
}

export function buildAdminShopOrderHref({ keyword, paymentChannel } = {}) {
  return buildAdminUrl('/dashboard/shop', { tab: 'orders', paymentChannel, keyword });
}

export function buildAdminMembershipOrderHref({ keyword, paymentChannel } = {}) {
  return buildAdminUrl('/dashboard/membership', { tab: 'orders', paymentChannel, keyword });
}
