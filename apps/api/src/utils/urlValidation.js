/**
 * 外部 HTTP(S) URL 校验工具（防 SSRF / javascript: 协议注入）
 *
 * 生产环境强制拒绝私网、环回、链路本地（含云元数据 169.254.169.254）与保留网段地址；
 * 开发环境放行 localhost 便于对接本地 IdP / 邮件 / Webhook 调试服务。
 */
import net from 'net';
import { isDev } from '../config/env.js';

/**
 * 判断 IPv4 地址是否属于私网、环回、链路本地（云元数据）、基准测试或保留网段
 */
function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // 链路本地 / 云元数据 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT (100.64.0.0/10)
  if (a === 198 && (b === 18 || b === 19)) return true; // 基准测试保留段 (198.18.0.0/15)
  if (a >= 224) return true; // 组播 (224.0.0.0/4) / 保留与广播 (240.0.0.0/4)
  return false;
}

/**
 * 将任意合法 IPv6 地址（含压缩 ::、前导零与内嵌 IPv4 点分格式）展开为 8 个 16-bit 整数
 * @param {string} rawIp
 * @returns {number[] | null}
 */
function parseIpv6Groups(rawIp) {
  const zoneIdx = rawIp.indexOf('%');
  let ip = zoneIdx >= 0 ? rawIp.slice(0, zoneIdx) : rawIp;

  // 处理内嵌点分十进制 IPv4（如 ::ffff:169.254.169.254、::127.0.0.1、64:ff9b::127.0.0.1）
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const ipv4Part = ip.slice(lastColon + 1);
    if (net.isIP(ipv4Part) !== 4) return null;
    const octets = ipv4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  let rawGroups;
  if (doubleColonParts.length === 2) {
    const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    const right = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    rawGroups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    rawGroups = ip.split(':');
    if (rawGroups.length !== 8) return null;
  }

  const groups = [];
  for (const part of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

/**
 * 判断 IPv6 地址是否属于本地、私网、组播、隧道或 IPv4 转换高危前缀
 */
function isBlockedIpv6(ip) {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // ::/96（涵盖未指定 ::、环回 ::1 以及已废弃的 IPv4-compatible IPv6 ::a.b.c.d）
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96) —— 提取内嵌 IPv4 按私网规则校验
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const mappedIpv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isPrivateIpv4(mappedIpv4);
  }

  // IPv4-translated IPv6 (::ffff:0:0:0/96)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return true;
  }

  // NAT64 知名转换前缀 (64:ff9b::/96) 与本地使用前缀 (64:ff9b:1::/48)
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)
  ) {
    return true;
  }

  // Teredo 隧道 (2001:0000::/32)
  if (g0 === 0x2001 && g1 === 0x0000) {
    return true;
  }

  // 6to4 隧道 (2002::/16)
  if (g0 === 0x2002) {
    return true;
  }

  // 唯一本地地址 ULA (fc00::/7)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // 链路本地 fe80::/10 与已废弃站点本地 fec0::/10
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // IPv6 组播 (ff00::/8)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * 判断主机名是否为内网 / 本机 / 云元数据危险地址（防 SSRF）
 */
export function isBlockedHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  const hostWithoutZone = host.includes('%') ? host.slice(0, host.indexOf('%')) : host;
  const ipVersion = net.isIP(hostWithoutZone);
  if (ipVersion === 4) {
    return isPrivateIpv4(hostWithoutZone);
  }
  if (ipVersion === 6) {
    return isBlockedIpv6(hostWithoutZone);
  }

  return false;
}

/**
 * 校验外部 HTTP(S) 端点 URL 合法性（防 javascript: XSS 与 SSRF）
 * @param {string} value
 * @returns {boolean}
 */
export function isValidExternalHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (!isDev && isBlockedHost(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
