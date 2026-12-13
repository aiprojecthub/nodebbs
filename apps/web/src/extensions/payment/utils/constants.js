/**
 * 支付扩展前端共享常量与格式化工具
 */

export const PAYMENT_ORDER_STATUS_META = {
  pending: { label: '待支付', variant: 'outline' },
  paid: { label: '已支付', variant: 'default' },
  closed: { label: '已关闭', variant: 'secondary' },
  failed: { label: '失败', variant: 'destructive' },
  partial_refunded: { label: '部分退款', variant: 'secondary' },
  refunded: { label: '已退款', variant: 'secondary' },
};

export const PAYMENT_PROVIDER_LABELS = {
  alipay: '支付宝',
  wechat: '微信支付',
};

/**
 * 将人民币分格式化为两位小数元字符串
 * @param {number|string} fen
 * @returns {string}
 */
export function formatFen(fen) {
  return (Number(fen || 0) / 100).toFixed(2);
}

/**
 * 将用户输入的元金额（字符串/数字）安全解析为整数分（避免浮点精度误差；超过 2 位小数或非法格式返回 null）
 * @param {string|number} value
 * @returns {number|null}
 */
export function parseYuanToFen(value) {
  const str = String(value ?? '').trim();
  if (!str) return null;
  const match = str.match(/^(\d*)(?:\.(\d*))?$/);
  if (!match) return null;
  const [, intPart, fracPart] = match;
  if (!intPart && !fracPart) return null;
  if (fracPart && fracPart.length > 2) return null;
  const fen = Number(intPart || '0') * 100 + Number((fracPart || '').padEnd(2, '0'));
  return Number.isSafeInteger(fen) ? fen : null;
}

/**
 * 根据支付渠道配置和当前视口尺寸选择默认支付场景
 * @param {{ provider: string, supportedScenes?: string[] }} providerObj
 * @returns {string}
 */
export function pickDefaultScene(providerObj) {
  if (!providerObj) return '';
  const scenes = providerObj.supportedScenes || [];
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  if (providerObj.provider === 'alipay') {
    if (isMobile && scenes.includes('alipay_wap')) return 'alipay_wap';
    if (scenes.includes('alipay_qr')) return 'alipay_qr';
    if (scenes.includes('alipay_page')) return 'alipay_page';
  }
  if (providerObj.provider === 'wechat') {
    if (isMobile && scenes.includes('wechat_h5')) return 'wechat_h5';
    if (scenes.includes('wechat_native')) return 'wechat_native';
  }
  return scenes[0] || '';
}
