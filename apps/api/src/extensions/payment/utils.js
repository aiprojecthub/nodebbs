/**
 * 支付扩展通用工具函数（复用底座通用实现）
 */
import { safeParseJson } from '../../utils/json.js';
import { scopeIdempotencyKey } from '../../utils/commerce.js';

export function safeJsonParse(raw, fallback = {}) {
  return safeParseJson(raw, fallback);
}

export { scopeIdempotencyKey };
