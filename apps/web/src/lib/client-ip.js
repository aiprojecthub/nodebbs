/**
 * 从入站请求头提取真实客户端 IP（供 SSR 与 Sitemap 服务端请求向后端 API 透传）
 * 优先级：X-Forwarded-For（由入口反代覆写）→ CF-Connecting-IP → X-Real-IP
 *
 * @param {Headers | Record<string, string> | null | undefined} headers
 * @returns {string}
 */
export function extractClientIp(headers) {
  if (!headers) return '';
  const get = (name) =>
    typeof headers.get === 'function' ? headers.get(name) : headers[name];
  return String(
    get('x-forwarded-for') ||
      get('cf-connecting-ip') ||
      get('x-real-ip') ||
      ''
  ).trim();
}
