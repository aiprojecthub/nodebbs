import net from 'node:net';

/**
 * 分级访问限速配置模型、预设档位、安全校验与 IP/CIDR 白名单匹配工具
 *
 * 供底座限速插件（plugins/rateLimit.js）、系统设置校验（config/systemSettings.js）
 * 及存量站点平滑兼容（services/settingsService.js、scripts/init/settings.js）共享。
 */

export const RATE_LIMIT_TIERS = {
  READ: 'read',
  WRITE: 'write',
  AUTH: 'auth',
  SENSITIVE: 'sensitive',
  EXEMPT: 'exempt',
};

export const CONFIGURABLE_TIERS = ['read', 'write', 'auth', 'sensitive'];

export const LEGACY_RATE_LIMIT_KEYS = [
  'rate_limit_enabled',
  'rate_limit_window_ms',
  'rate_limit_max_requests',
  'rate_limit_auth_multiplier',
];

export const TIER_BOUNDS = {
  read: { minMax: 10, maxMax: 100000, minWindowSec: 5, maxWindowSec: 3600 },
  write: { minMax: 3, maxMax: 10000, minWindowSec: 5, maxWindowSec: 3600 },
  auth: { minMax: 3, maxMax: 1000, minWindowSec: 10, maxWindowSec: 3600 },
  sensitive: { minMax: 3, maxMax: 10000, minWindowSec: 5, maxWindowSec: 3600 },
};

export const AUTH_MULTIPLIER_MIN = 1;
export const AUTH_MULTIPLIER_MAX = 20;
export const MAX_WHITELIST_ENTRIES = 200;

export const RATE_LIMIT_PRESETS = {
  relaxed: {
    label: '宽松',
    description: '适合内网社区、高并发读取或测试环境，尽量避免误杀',
    authMultiplier: 2,
    tiers: {
      read: { windowSec: 60, max: 300 },
      write: { windowSec: 60, max: 60 },
      auth: { windowSec: 60, max: 30 },
      sensitive: { windowSec: 60, max: 40 },
    },
  },
  standard: {
    label: '标准',
    description: '推荐默认策略，平衡正常 SSR 并发/轮询与防刷防爆破',
    authMultiplier: 2,
    tiers: {
      read: { windowSec: 60, max: 180 },
      write: { windowSec: 60, max: 30 },
      auth: { windowSec: 60, max: 15 },
      sensitive: { windowSec: 60, max: 20 },
    },
  },
  strict: {
    label: '严格',
    description: '适合遭受爬取、撞库或高风险公网场景',
    authMultiplier: 1.5,
    tiers: {
      read: { windowSec: 60, max: 90 },
      write: { windowSec: 60, max: 15 },
      auth: { windowSec: 60, max: 6 },
      sensitive: { windowSec: 60, max: 10 },
    },
  },
};

export const DEFAULT_RATE_LIMIT_CONFIG = {
  enabled: true,
  enforceAuthGuard: true,
  preset: 'standard',
  authMultiplier: RATE_LIMIT_PRESETS.standard.authMultiplier,
  tiers: {
    read: { ...RATE_LIMIT_PRESETS.standard.tiers.read },
    write: { ...RATE_LIMIT_PRESETS.standard.tiers.write },
    auth: { ...RATE_LIMIT_PRESETS.standard.tiers.auth },
    sensitive: { ...RATE_LIMIT_PRESETS.standard.tiers.sensitive },
  },
  whitelistIps: [],
};

export const DEFAULT_RATE_LIMIT_CONFIG_JSON = JSON.stringify(DEFAULT_RATE_LIMIT_CONFIG);

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function roundToOneDecimal(num) {
  return Math.round(num * 10) / 10;
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return NaN;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * 将合法 IPv6 地址规范为小写 + RFC 5952 最长零段压缩形式，
 * 确保运行期限速键与应急重置/白名单比对在各种写法下严格一致。
 */
function canonicalizeIpv6(ip) {
  const lower = ip.toLowerCase();
  let work = lower;

  // 处理尾部内嵌 IPv4（如 ::ffff:192.0.2.1 或 64:ff9b::192.0.2.1）
  const lastColon = work.lastIndexOf(':');
  const tail = work.slice(lastColon + 1);
  if (tail.includes('.') && net.isIP(tail) === 4) {
    const octets = tail.split('.').map((n) => Number.parseInt(n, 10));
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = work.split('::');
  if (parts.length > 2) return lower;

  let groups;
  if (parts.length === 2) {
    const left = parts[0] ? parts[0].split(':') : [];
    const right = parts[1] ? parts[1].split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 0) return lower;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = work.split(':');
  }

  if (groups.length !== 8) return lower;

  const normalized = groups.map((g) => {
    const parsed = Number.parseInt(g, 16);
    return Number.isFinite(parsed) ? parsed.toString(16) : g;
  });

  // 寻找最长连续全 0 区间（长度 >= 2 才按 RFC 5952 压缩）
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (normalized[i] === '0') {
      if (curStart === -1) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return normalized.join(':');
  }

  const before = normalized.slice(0, bestStart).join(':');
  const after = normalized.slice(bestStart + bestLen).join(':');
  return `${before}::${after}`;
}

/**
 * 归一化 IP 地址：
 * - 将 IPv4 映射的 IPv6 地址（如 ::ffff:127.0.0.1）归一化为标准 IPv4
 * - 将合法 IPv6 统一为小写与 RFC 5952 压缩形式
 */
export function normalizeIpAddress(rawIp) {
  if (typeof rawIp !== 'string') return '';
  const trimmed = rawIp.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    const v4 = trimmed.slice(7);
    if (net.isIP(v4) === 4) return v4;
  }
  const family = net.isIP(trimmed);
  if (family === 6) {
    return canonicalizeIpv6(trimmed);
  }
  return trimmed;
}

export function isValidIpAddress(rawIp) {
  const normalized = normalizeIpAddress(rawIp);
  return Boolean(normalized && net.isIP(normalized) !== 0);
}

/**
 * 解析并校验单条 IP 或 CIDR 记录
 * @param {string} rawEntry
 * @returns {{ valid: boolean, normalized?: string, type?: 'ipv4'|'ipv6', ip?: string, prefix?: number, error?: string }}
 */
export function parseIpOrCidr(rawEntry) {
  if (typeof rawEntry !== 'string') {
    return { valid: false, error: 'IP 白名单条目必须是字符串' };
  }
  const entry = rawEntry.trim();
  if (!entry) {
    return { valid: false, error: 'IP 白名单条目不能为空' };
  }

  const slashIdx = entry.indexOf('/');
  if (slashIdx === -1) {
    const ip = normalizeIpAddress(entry);
    const family = net.isIP(ip);
    if (family === 0) {
      return { valid: false, error: `无效的 IP 地址: ${entry}` };
    }
    return {
      valid: true,
      normalized: ip,
      type: family === 4 ? 'ipv4' : 'ipv6',
      ip,
    };
  }

  // CIDR 格式校验
  if (entry.indexOf('/', slashIdx + 1) !== -1) {
    return { valid: false, error: `无效的 CIDR 格式: ${entry}` };
  }

  const rawIp = entry.slice(0, slashIdx).trim();
  const rawPrefix = entry.slice(slashIdx + 1).trim();
  if (!/^\d{1,3}$/.test(rawPrefix)) {
    return { valid: false, error: `CIDR 掩码位数无效: ${entry}` };
  }

  const ip = normalizeIpAddress(rawIp);
  const family = net.isIP(ip);
  if (family === 0) {
    return { valid: false, error: `CIDR 中的 IP 地址无效: ${entry}` };
  }

  const prefix = Number.parseInt(rawPrefix, 10);
  const minPrefix = family === 4 ? 8 : 7;
  const maxPrefix = family === 4 ? 32 : 128;
  if (prefix < minPrefix || prefix > maxPrefix) {
    return {
      valid: false,
      error: `CIDR 掩码位数必须在 ${minPrefix}-${maxPrefix} 之间（禁止过宽网段）: ${entry}`,
    };
  }

  return {
    valid: true,
    normalized: `${ip}/${prefix}`,
    type: family === 4 ? 'ipv4' : 'ipv6',
    ip,
    prefix,
  };
}

/**
 * 推导当前参数命中的预设档位（relaxed / standard / strict / custom）
 */
export function detectPresetName(authMultiplier, tiers) {
  for (const [name, preset] of Object.entries(RATE_LIMIT_PRESETS)) {
    if (roundToOneDecimal(authMultiplier) !== preset.authMultiplier) {
      continue;
    }
    const allMatch = CONFIGURABLE_TIERS.every(
      (tier) =>
        tiers[tier]?.windowSec === preset.tiers[tier].windowSec &&
        tiers[tier]?.max === preset.tiers[tier].max
    );
    if (allMatch) return name;
  }
  return 'custom';
}

/**
 * 严格校验并归一化 rate_limit_config（用于 PATCH /api/settings/rate_limit_config）
 */
export function validateRateLimitConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: '访问限速配置必须为 JSON 对象' };
  }

  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    return { valid: false, error: 'enabled 必须为布尔值' };
  }
  if (raw.enforceAuthGuard !== undefined && typeof raw.enforceAuthGuard !== 'boolean') {
    return { valid: false, error: 'enforceAuthGuard 必须为布尔值' };
  }
  const enabled = raw.enabled === undefined ? DEFAULT_RATE_LIMIT_CONFIG.enabled : raw.enabled;
  const enforceAuthGuard =
    raw.enforceAuthGuard === undefined
      ? DEFAULT_RATE_LIMIT_CONFIG.enforceAuthGuard
      : raw.enforceAuthGuard;

  // 校验已登录倍率
  const rawMultiplier =
    raw.authMultiplier === undefined ? DEFAULT_RATE_LIMIT_CONFIG.authMultiplier : raw.authMultiplier;
  if (typeof rawMultiplier !== 'number' || !Number.isFinite(rawMultiplier)) {
    return { valid: false, error: '已登录用户限速倍数必须为有效数字' };
  }
  if (rawMultiplier < AUTH_MULTIPLIER_MIN || rawMultiplier > AUTH_MULTIPLIER_MAX) {
    return {
      valid: false,
      error: `已登录用户限速倍数必须在 ${AUTH_MULTIPLIER_MIN} 到 ${AUTH_MULTIPLIER_MAX} 之间`,
    };
  }
  const authMultiplier = roundToOneDecimal(rawMultiplier);

  // 校验四级分桶参数
  if (
    raw.tiers !== undefined &&
    (!raw.tiers || typeof raw.tiers !== 'object' || Array.isArray(raw.tiers))
  ) {
    return { valid: false, error: 'tiers 必须为对象' };
  }
  const rawTiers = raw.tiers || {};
  const tiers = {};
  const tierLabels = {
    read: '常规读取',
    write: '常规写入',
    auth: '认证防爆破',
    sensitive: '高成本接口',
  };

  for (const tier of CONFIGURABLE_TIERS) {
    const bounds = TIER_BOUNDS[tier];
    const defaults = DEFAULT_RATE_LIMIT_CONFIG.tiers[tier];
    const item = rawTiers[tier];

    if (item !== undefined && (!item || typeof item !== 'object' || Array.isArray(item))) {
      return { valid: false, error: `${tierLabels[tier]}分级配置格式无效` };
    }

    const rawWindowSec = item?.windowSec === undefined ? defaults.windowSec : item.windowSec;
    const rawMax = item?.max === undefined ? defaults.max : item.max;

    if (typeof rawWindowSec !== 'number' || !Number.isFinite(rawWindowSec) || !Number.isInteger(rawWindowSec)) {
      return { valid: false, error: `${tierLabels[tier]}时间窗口必须为整数（秒）` };
    }
    if (rawWindowSec < bounds.minWindowSec || rawWindowSec > bounds.maxWindowSec) {
      return {
        valid: false,
        error: `${tierLabels[tier]}时间窗口必须在 ${bounds.minWindowSec} 到 ${bounds.maxWindowSec} 秒之间`,
      };
    }

    if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || !Number.isInteger(rawMax)) {
      return { valid: false, error: `${tierLabels[tier]}最大请求数必须为整数` };
    }
    if (rawMax < bounds.minMax || rawMax > bounds.maxMax) {
      return {
        valid: false,
        error: `${tierLabels[tier]}最大请求数必须在 ${bounds.minMax} 到 ${bounds.maxMax} 之间`,
      };
    }

    tiers[tier] = {
      windowSec: rawWindowSec,
      max: rawMax,
    };
  }

  // 校验 IP / CIDR 白名单
  const rawWhitelist = raw.whitelistIps === undefined ? [] : raw.whitelistIps;
  if (!Array.isArray(rawWhitelist)) {
    return { valid: false, error: 'IP 白名单必须为数组' };
  }
  if (rawWhitelist.length > MAX_WHITELIST_ENTRIES) {
    return { valid: false, error: `IP 白名单最多支持 ${MAX_WHITELIST_ENTRIES} 条记录` };
  }

  const seen = new Set();
  const whitelistIps = [];
  for (const rawEntry of rawWhitelist) {
    if (typeof rawEntry === 'string' && rawEntry.trim() === '') continue;
    const parsed = parseIpOrCidr(rawEntry);
    if (!parsed.valid) {
      return { valid: false, error: parsed.error };
    }
    if (!seen.has(parsed.normalized)) {
      seen.add(parsed.normalized);
      whitelistIps.push(parsed.normalized);
    }
  }

  const preset = detectPresetName(authMultiplier, tiers);

  return {
    valid: true,
    value: {
      enabled,
      enforceAuthGuard,
      preset,
      authMultiplier,
      tiers,
      whitelistIps,
    },
  };
}

/**
 * 容错归一化（运行期读取配置，任何脏值安全回退到默认边界，绝不抛异常）
 */
export function normalizeRateLimitConfig(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = null;
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return {
      ...DEFAULT_RATE_LIMIT_CONFIG,
      tiers: {
        read: { ...DEFAULT_RATE_LIMIT_CONFIG.tiers.read },
        write: { ...DEFAULT_RATE_LIMIT_CONFIG.tiers.write },
        auth: { ...DEFAULT_RATE_LIMIT_CONFIG.tiers.auth },
        sensitive: { ...DEFAULT_RATE_LIMIT_CONFIG.tiers.sensitive },
      },
      whitelistIps: [],
    };
  }

  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_RATE_LIMIT_CONFIG.enabled;
  const enforceAuthGuard =
    typeof obj.enforceAuthGuard === 'boolean'
      ? obj.enforceAuthGuard
      : DEFAULT_RATE_LIMIT_CONFIG.enforceAuthGuard;

  const rawMult = toFiniteNumber(obj.authMultiplier);
  const authMultiplier = Number.isFinite(rawMult)
    ? roundToOneDecimal(clamp(rawMult, AUTH_MULTIPLIER_MIN, AUTH_MULTIPLIER_MAX))
    : DEFAULT_RATE_LIMIT_CONFIG.authMultiplier;

  const rawTiers =
    obj.tiers && typeof obj.tiers === 'object' && !Array.isArray(obj.tiers) ? obj.tiers : {};
  const tiers = {};
  for (const tier of CONFIGURABLE_TIERS) {
    const bounds = TIER_BOUNDS[tier];
    const defaults = DEFAULT_RATE_LIMIT_CONFIG.tiers[tier];
    const rawW = toFiniteNumber(rawTiers[tier]?.windowSec);
    const rawM = toFiniteNumber(rawTiers[tier]?.max);
    tiers[tier] = {
      windowSec: Number.isFinite(rawW)
        ? Math.trunc(clamp(rawW, bounds.minWindowSec, bounds.maxWindowSec))
        : defaults.windowSec,
      max: Number.isFinite(rawM)
        ? Math.trunc(clamp(rawM, bounds.minMax, bounds.maxMax))
        : defaults.max,
    };
  }

  const whitelistIps = [];
  if (Array.isArray(obj.whitelistIps)) {
    const seen = new Set();
    for (const entry of obj.whitelistIps) {
      if (whitelistIps.length >= MAX_WHITELIST_ENTRIES) break;
      const parsed = parseIpOrCidr(entry);
      if (parsed.valid && !seen.has(parsed.normalized)) {
        seen.add(parsed.normalized);
        whitelistIps.push(parsed.normalized);
      }
    }
  }

  return {
    enabled,
    enforceAuthGuard,
    preset: detectPresetName(authMultiplier, tiers),
    authMultiplier,
    tiers,
    whitelistIps,
  };
}

/**
 * 兼容存量站点：从旧版 4 个 rate_limit_* 配置推导出分级配置
 */
export function buildCompatRateLimitConfigFromLegacy({
  enabled,
  windowMs,
  maxRequests,
  authMultiplier,
} = {}) {
  const base = normalizeRateLimitConfig(DEFAULT_RATE_LIMIT_CONFIG);

  if (typeof enabled === 'boolean') {
    base.enabled = enabled;
  }

  const parsedWindowMs = toFiniteNumber(windowMs);
  if (Number.isFinite(parsedWindowMs) && parsedWindowMs >= 5000) {
    const windowSec = Math.trunc(
      clamp(Math.round(parsedWindowMs / 1000), TIER_BOUNDS.read.minWindowSec, TIER_BOUNDS.read.maxWindowSec)
    );
    base.tiers.read.windowSec = windowSec;
    base.tiers.write.windowSec = windowSec;
  }

  const parsedMax = toFiniteNumber(maxRequests);
  if (Number.isFinite(parsedMax) && parsedMax >= TIER_BOUNDS.read.minMax) {
    const readMax = Math.trunc(clamp(parsedMax, TIER_BOUNDS.read.minMax, TIER_BOUNDS.read.maxMax));
    base.tiers.read.max = readMax;
    base.tiers.write.max = Math.trunc(
      clamp(Math.floor(readMax * 0.5), TIER_BOUNDS.write.minMax, TIER_BOUNDS.write.maxMax)
    );
  }

  const parsedMult = toFiniteNumber(authMultiplier);
  if (Number.isFinite(parsedMult)) {
    base.authMultiplier = roundToOneDecimal(
      clamp(parsedMult, AUTH_MULTIPLIER_MIN, AUTH_MULTIPLIER_MAX)
    );
  }

  base.preset = detectPresetName(base.authMultiplier, base.tiers);
  return base;
}

/**
 * 从键值映射对象（支持原始字符串值或已解析类型值）提取旧版 4 键并构建兼容分级配置
 * @param {Record<string, any>} map
 */
export function buildCompatRateLimitConfigFromMap(map = {}) {
  const rawEnabled = map.rate_limit_enabled;
  const enabled =
    typeof rawEnabled === 'boolean'
      ? rawEnabled
      : rawEnabled === 'true'
        ? true
        : rawEnabled === 'false'
          ? false
          : undefined;

  return buildCompatRateLimitConfigFromLegacy({
    enabled,
    windowMs: toFiniteNumber(map.rate_limit_window_ms),
    maxRequests: toFiniteNumber(map.rate_limit_max_requests),
    authMultiplier: toFiniteNumber(map.rate_limit_auth_multiplier),
  });
}

/**
 * 为旧版 3 个数值配置提供边界校验，防止外部直接 PATCH 写入非法值
 */
export function validateLegacyWindowMs(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val)) {
    return { valid: false, error: '限速时间窗口必须为整数（毫秒）' };
  }
  if (val < 5000 || val > 3600000) {
    return { valid: false, error: '限速时间窗口必须在 5000 到 3600000 毫秒之间' };
  }
  return { valid: true, value: val };
}

export function validateLegacyMaxRequests(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val)) {
    return { valid: false, error: '最大请求数必须为整数' };
  }
  if (val < 10 || val > 100000) {
    return { valid: false, error: '最大请求数必须在 10 到 100000 之间' };
  }
  return { valid: true, value: val };
}

export function validateLegacyAuthMultiplier(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return { valid: false, error: '已登录用户限速倍数必须为有效数字' };
  }
  if (val < AUTH_MULTIPLIER_MIN || val > AUTH_MULTIPLIER_MAX) {
    return {
      valid: false,
      error: `已登录用户限速倍数必须在 ${AUTH_MULTIPLIER_MIN} 到 ${AUTH_MULTIPLIER_MAX} 之间`,
    };
  }
  return { valid: true, value: roundToOneDecimal(val) };
}

/**
 * 编译 IP / CIDR 白名单匹配器（基于 Node 原生 net.BlockList，支持 IPv4 / IPv6 与 CIDR）
 * @param {string[]} whitelistIps
 * @returns {(ip: string) => boolean}
 */
export function createIpWhitelistMatcher(whitelistIps = []) {
  if (!Array.isArray(whitelistIps) || whitelistIps.length === 0) {
    return () => false;
  }

  const blockList = new net.BlockList();
  let count = 0;

  for (const entry of whitelistIps) {
    const parsed = parseIpOrCidr(entry);
    if (!parsed.valid) continue;
    try {
      if (parsed.prefix !== undefined) {
        blockList.addSubnet(parsed.ip, parsed.prefix, parsed.type);
      } else {
        blockList.addAddress(parsed.ip, parsed.type);
      }
      count += 1;
    } catch {
      // 忽略异常条目
    }
  }

  if (count === 0) {
    return () => false;
  }

  return (rawIp) => {
    const ip = normalizeIpAddress(rawIp);
    const family = net.isIP(ip);
    if (family === 0) return false;
    try {
      return blockList.check(ip, family === 4 ? 'ipv4' : 'ipv6');
    } catch {
      return false;
    }
  };
}
