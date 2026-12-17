/**
 * 从入站请求头提取真实客户端 IP（供 SSR 与 Sitemap 服务端请求向后端 API 透传）
 *
 * 安全策略：
 * - 严格校验 IPv4 与 RFC 4291 IPv6 语法，拦截伪造非法字符串
 * - 对 X-Forwarded-For 采用「从右向左」提取最右侧非内网/回环的有效 IP，
 *   防止公网客户端在追加式反代前伪造最左端 X-Forwarded-For 绕过限速或白名单；
 *   若全链路均为内网/本地地址（本地开发或纯内网部署），则回退取最右侧非回环（再回退最右侧）有效 IP
 * - 支持 Web Headers 与大小写不敏感的普通对象 headers
 *
 * @param {Headers | Record<string, string> | null | undefined} headers
 * @returns {string}
 */

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_HEX_GROUP_RE = /^[0-9a-fA-F]{1,4}$/;

function isValidIpv4(ip) {
  if (!IPV4_RE.test(ip)) return false;
  const octets = ip.split('.');
  for (const part of octets) {
    if (part.length > 1 && part.startsWith('0')) return false;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
  }
  return true;
}

function isValidIpv6(ip) {
  if (!ip || ip.length > 45 || !ip.includes(':')) return false;

  // 禁止 3 个及以上连续冒号，或出现超过一次 '::'
  if (ip.includes(':::')) return false;
  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return false;

  const hasCompression = doubleColonParts.length === 2;
  const leftGroups = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const rightGroups = hasCompression && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];

  // 边缘单个冒号非法（如 ':1:2' 或 '1:2:'）
  if (
    (!hasCompression && (ip.startsWith(':') || ip.endsWith(':'))) ||
    leftGroups.some((g) => g === '') ||
    rightGroups.some((g) => g === '')
  ) {
    return false;
  }

  // 检查末尾是否存在内嵌 IPv4（占 2 个 16-bit 组）
  const tailList = hasCompression ? rightGroups : leftGroups;
  let ipv4GroupWeight = 0;
  if (tailList.length > 0 && tailList[tailList.length - 1].includes('.')) {
    const maybeV4 = tailList.pop();
    if (!isValidIpv4(maybeV4)) return false;
    ipv4GroupWeight = 2;
  }

  for (const group of [...leftGroups, ...rightGroups]) {
    if (!IPV6_HEX_GROUP_RE.test(group)) return false;
  }

  const totalGroups = leftGroups.length + rightGroups.length + ipv4GroupWeight;
  return hasCompression ? totalGroups < 8 : totalGroups === 8;
}

function isLoopbackIp(ip) {
  if (ip === '::1' || ip === '0:0:0:0:0:0:0:1') return true;
  if (isValidIpv4(ip)) {
    return Number(ip.split('.')[0]) === 127;
  }
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (isLoopbackIp(ip)) return true;

  if (isValidIpv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 0) return true; // 0.0.0.0/8
    return false;
  }

  const lower = ip.toLowerCase();
  // :: / fc00::/7 (ULA) / fe80::/10 (link-local)
  if (lower === '::') return true;
  const firstGroup = lower.split(':')[0];
  if (firstGroup) {
    const val = Number.parseInt(firstGroup, 16);
    if (Number.isFinite(val)) {
      if ((val & 0xfe00) === 0xfc00) return true; // fc00::/7
      if ((val & 0xffc0) === 0xfe80) return true; // fe80::/10
    }
  }
  return false;
}

function cleanIpCandidate(raw) {
  if (typeof raw !== 'string') return '';
  let candidate = raw.trim();
  if (!candidate) return '';

  // 去掉可选引号（如 Forwarded 代理头或异常代理）
  if (candidate.startsWith('"') && candidate.endsWith('"') && candidate.length > 2) {
    candidate = candidate.slice(1, -1).trim();
  }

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
    const portPart = candidate.slice(lastColon + 1);
    if (isValidIpv4(hostPart) && /^\d{1,5}$/.test(portPart)) {
      candidate = hostPart;
    }
  }

  if (candidate.toLowerCase().startsWith('::ffff:')) {
    const v4 = candidate.slice(7);
    if (isValidIpv4(v4)) {
      return v4;
    }
  }

  if (isValidIpv4(candidate)) {
    return candidate;
  }

  if (isValidIpv6(candidate)) {
    return candidate.toLowerCase();
  }

  return '';
}

function pickClientIpFromXff(rawHeader) {
  if (!rawHeader) return '';
  const parts = String(rawHeader).split(',');
  const validIps = [];
  for (const part of parts) {
    const cleaned = cleanIpCandidate(part);
    if (cleaned) validIps.push(cleaned);
  }
  if (validIps.length === 0) return '';

  // 从右向左优先选择最右侧公网 IP，跳过内部代理链，忽略客户端在左侧伪造的 IP
  for (let i = validIps.length - 1; i >= 0; i -= 1) {
    if (!isPrivateOrReservedIp(validIps[i])) {
      return validIps[i];
    }
  }

  // 纯内网/开发环境：优先取最右侧非回环内网 IP，最后回退最右侧有效 IP
  for (let i = validIps.length - 1; i >= 0; i -= 1) {
    if (!isLoopbackIp(validIps[i])) {
      return validIps[i];
    }
  }

  return validIps[validIps.length - 1];
}

function readHeader(headers, name) {
  if (typeof headers.get === 'function') {
    return headers.get(name);
  }
  if (headers[name] !== undefined) {
    return headers[name];
  }
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      return headers[key];
    }
  }
  return undefined;
}

export function extractClientIp(headers) {
  if (!headers) return '';

  return (
    pickClientIpFromXff(readHeader(headers, 'x-forwarded-for')) ||
    cleanIpCandidate(readHeader(headers, 'x-real-ip')) ||
    ''
  );
}
