/**
 * 外部 HTTP(S) URL 校验工具（防 SSRF / javascript: 协议注入）
 *
 * 生产环境强制拒绝私网、环回、链路本地（含云元数据 169.254.169.254）与保留网段地址；
 * 开发环境放行 localhost 便于对接本地 IdP / 邮件 / Webhook 调试服务。
 */
import net from 'net';
import { isDev } from '../config/env.js';

/**
 * 判断 IPv4 地址是否属于私网、环回、链路本地（云元数据）或未指定段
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
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // 组播 / 保留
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

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    return isPrivateIpv4(host);
  }
  if (ipVersion === 6) {
    if (host === '::1' || host === '::') return true;
    // IPv4 映射 IPv6（如 ::ffff:169.254.169.254）
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
      return true;
    }
    // 唯一本地地址 fc00::/7 与链路本地 fe80::/10
    if (/^(fc|fd|fe[89ab])/i.test(host)) return true;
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
