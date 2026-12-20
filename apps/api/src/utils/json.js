/**
 * 通用安全 JSON 解析工具（兼容对象、单层 JSON 字符串、历史双层 stringify 字符串）
 * @param {unknown} raw
 * @param {*} [fallback={}]
 * @returns {*}
 */
export function safeParseJson(raw, fallback = {}) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return fallback;
  try {
    let parsed = JSON.parse(raw);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}
