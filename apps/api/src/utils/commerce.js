import { randomBytes } from 'node:crypto';

/**
 * 通用交易/订单薄工具（零扩展静态依赖，供 payment / shop / membership 共享）
 */

/**
 * 生成业务订单号（<= 32 字符，兼容微信/支付宝等外部商户单号长度规范）
 * @param {string} [prefix='ORD']
 * @returns {string}
 */
export function generateOrderNo(prefix = 'ORD') {
  return `${prefix}${Date.now()}${randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * 按作用域隔离客户端幂等键，防止跨用户 IDOR 碰撞
 * @param {string|number} scope
 * @param {string|null|undefined} rawKey
 * @returns {string|null}
 */
export function scopeIdempotencyKey(scope, rawKey) {
  if (!rawKey) return null;
  const trimmed = String(rawKey).trim();
  if (!trimmed) return null;
  return `${scope}:${trimmed}`.slice(0, 128);
}

/**
 * 批量读取账本货币元信息（账本未启用时安全降级为空 Map）
 * @param {object|null|undefined} ledger - fastify.ledger
 * @param {string[]} codes
 * @returns {Promise<Map<string, { code: string, name: string, symbol: string, precision: number, isActive: boolean }>>}
 */
export async function loadLedgerCurrencyMetaMap(ledger, codes = []) {
  const uniqueCodes = [...new Set(codes.filter(Boolean))];
  if (uniqueCodes.length === 0 || !ledger?.getCurrenciesMap) {
    return new Map();
  }
  try {
    return await ledger.getCurrenciesMap(uniqueCodes);
  } catch {
    return new Map();
  }
}
