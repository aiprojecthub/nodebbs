/**
 * 从入站请求头提取真实客户端 IP（供 SSR 与 Sitemap 服务端请求向后端 API 透传）
 *
 * 安全策略（防伪造头绕过）：
 * 1. 若通过 TRUST_CLIENT_IP_HEADER 显式指定了入口反代覆写的单 IP 头（如 Cloudflare 部署设置
 *    TRUST_CLIENT_IP_HEADER=cf-connecting-ip，或 Nginx 覆写模式设置 x-real-ip），优先读取该头；
 * 2. 默认按通用标准读取 X-Forwarded-For（配合 TRUST_PROXY_HOPS 从右侧按跳数提取，可抵御客户端
 *    前置伪造链），缺失时回退 X-Real-IP；未显式开启前绝不盲信 CF-Connecting-IP，避免非 CF 场景伪造绕过。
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

function pickFromForwardedFor(rawHeader) {
  if (!rawHeader) return '';
  const parts = String(rawHeader)
    .split(',')
    .map(cleanIpCandidate)
    .filter(Boolean);

  if (parts.length === 0) return '';

  const hops = Number.parseInt(process.env.TRUST_PROXY_HOPS || '', 10);
  if (Number.isInteger(hops) && hops > 0) {
    // 从右侧倒数第 hops 个为可信入口反代记录的真实客户端 IP，抵御客户端前置伪造
    const idx = Math.max(0, parts.length - hops);
    return parts[idx];
  }

  return parts[0];
}

export function extractClientIp(headers) {
  if (!headers) return '';
  const get = (name) =>
    typeof headers.get === 'function' ? headers.get(name) : headers[name];

  const explicitHeader = (process.env.TRUST_CLIENT_IP_HEADER || '').trim().toLowerCase();
  if (explicitHeader) {
    const explicitIp =
      explicitHeader === 'x-forwarded-for'
        ? pickFromForwardedFor(get('x-forwarded-for'))
        : cleanIpCandidate(get(explicitHeader));
    if (explicitIp) {
      return explicitIp;
    }
  }

  return (
    pickFromForwardedFor(get('x-forwarded-for')) ||
    cleanIpCandidate(get('x-real-ip')) ||
    ''
  );
}
