/**
 * 扫码登录二维码 URL 前缀校验与拼接工具
 *
 * 支持自定义 App Scheme（如 nodebbs://qr-login、myapp://auth/qr）
 * 以及 Universal Links / App Links（如 https://example.com/qr-login）。
 */

export const DEFAULT_QR_LOGIN_URL_PREFIX = 'nodebbs://qr-login';

const SCHEME_WITH_AUTHORITY_REGEX = /^[a-z][a-z0-9+.-]*:\/\//i;
const FORBIDDEN_PROTOCOLS = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
]);

/**
 * 校验并规范化扫码登录 URL 前缀
 * @param {string} raw
 * @returns {{ valid: true, value: string } | { valid: false, error: string }}
 */
export function validateQrLoginUrlPrefix(raw) {
  if (typeof raw !== 'string') {
    return { valid: false, error: '二维码链接前缀必须为字符串' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: '二维码链接前缀不能为空' };
  }

  if (trimmed.length > 512) {
    return { valid: false, error: '二维码链接前缀长度不能超过 512 个字符' };
  }

  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return { valid: false, error: '二维码链接前缀不能包含空格或控制字符' };
  }

  if (trimmed.includes('#')) {
    return { valid: false, error: '链接前缀不支持包含 # 片段标识' };
  }

  if (!SCHEME_WITH_AUTHORITY_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: '格式无效，请输入包含协议头的链接前缀（如 nodebbs://qr-login 或 https://example.com/qr-login）',
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: '链接前缀格式无效，请输入如 nodebbs://qr-login 或 https://example.com/qr-login',
    };
  }

  if (FORBIDDEN_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
    return { valid: false, error: `不支持的协议: ${parsed.protocol}` };
  }

  if (!parsed.host) {
    return {
      valid: false,
      error: '链接前缀缺少目标主机或路径（如 nodebbs://qr-login 或 https://example.com/qr-login）',
    };
  }

  // 返回标准化后的 URL（统一小写 scheme / host，确保落库值与生成值一致）
  return { valid: true, value: parsed.toString() };
}

/**
 * 基于配置的 URL 前缀生成完整的扫码登录二维码链接
 * 若配置值异常或为空，自动回退到 DEFAULT_QR_LOGIN_URL_PREFIX。
 *
 * @param {string} prefix
 * @param {string} requestId
 * @returns {string}
 */
export function buildQrLoginUrl(prefix, requestId) {
  const checked = validateQrLoginUrlPrefix(prefix);
  const safePrefix = checked.valid ? checked.value : DEFAULT_QR_LOGIN_URL_PREFIX;
  const url = new URL(safePrefix);
  url.searchParams.set('requestId', requestId);
  return url.toString();
}
