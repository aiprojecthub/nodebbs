/**
 * 从入站请求头提取真实客户端 IP（供 SSR 与 Sitemap 服务端请求向后端 API 透传）
 * 优先级：X-Forwarded-For（由入口反代覆写，取首个合法 IP）→ X-Real-IP
 *
 * @param {Headers | Record<string, string> | null | undefined} headers
 * @returns {string}
 */

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-fA-F:]+(?:\.\d{1,3}){0,3}$/;

function cleanIpCandidate(raw) {
  if (typeof raw !== 'string') return '';
  let candidate = raw.trim();
  if (!candidate) return '';

  // 剥离带端口的 IPv6 方括号形式如 [2001:db8::1]:1234
  if (candidate.startsWith('[')) {
    const endBracket = candidate.indexOf(']');
    if (endBracket > 1) {
      candidate = candidate.slice(1, endBracket);
    }
  } else if (candidate.includes('.') && candidate.includes(':')) {
    // 剥离 IPv4:port 形式（保留 ::ffff:1.2.3.4 映射地址）
    const lastColon = candidate.lastIndexOf(':');
    const hostPart = candidate.slice(0, lastColon);
    if (IPV4_RE.test(hostPart)) {
      candidate = hostPart;
    }
  }

  if (candidate.toLowerCase().startsWith('::ffff:')) {
    const v4 = candidate.slice(7);
    if (IPV4_RE.test(v4)) {
      candidate = v4;
    }
  }

  if (IPV4_RE.test(candidate)) {
    const octets = candidate.split('.').map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return candidate;
    }
    return '';
  }

  if (candidate.includes(':') && candidate.length <= 45 && IPV6_RE.test(candidate)) {
    return candidate;
  }

  return '';
}

function pickFirstValidIp(rawHeader) {
  if (!rawHeader) return '';
  for (const part of String(rawHeader).split(',')) {
    const cleaned = cleanIpCandidate(part);
    if (cleaned) return cleaned;
  }
  return '';
}

export function extractClientIp(headers) {
  if (!headers) return '';
  const get = (name) =>
    typeof headers.get === 'function' ? headers.get(name) : headers[name];

  return (
    pickFirstValidIp(get('x-forwarded-for')) ||
    cleanIpCandidate(get('x-real-ip')) ||
    ''
  );
}
