/**
 * 支付扩展通用工具函数
 */

export function safeJsonParse(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * 将客户端传入的幂等键按作用域隔离，防止跨用户 IDOR 碰撞
 * @param {string} scope - 例如 `u:${userId}` 或 `refund:${orderNo}`
 * @param {string|null|undefined} rawKey
 * @returns {string|null}
 */
export function scopeIdempotencyKey(scope, rawKey) {
  if (!rawKey) return null;
  const trimmed = String(rawKey).trim();
  if (!trimmed) return null;
  const scoped = `${scope}:${trimmed}`;
  return scoped.slice(0, 128);
}
