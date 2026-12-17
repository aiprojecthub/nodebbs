/**
 * 前端分级访问限速配置模型、预设档位与归一化工具
 * 与后端 apps/api/src/utils/rateLimitConfig.js 保持字段与边界一致。
 */

export const CONFIGURABLE_TIERS = ['read', 'write', 'auth', 'sensitive'];

export const AUTH_MULTIPLIER_MIN = 1;
export const AUTH_MULTIPLIER_MAX = 20;
export const MAX_WHITELIST_ENTRIES = 200;

export const TIER_META = {
  read: {
    key: 'read',
    label: '常规读取',
    shortLabel: '读取 (read)',
    description: '默认覆盖所有 GET / HEAD 接口（含 SSR 页面并发与轮询）',
    dimension: '账号 ID / IP',
    appliesMultiplier: true,
    bounds: { minWindowSec: 5, maxWindowSec: 3600, minMax: 10, maxMax: 100000 },
  },
  write: {
    key: 'write',
    label: '常规写入',
    shortLabel: '写入 (write)',
    description: '默认覆盖所有 POST / PUT / PATCH / DELETE 变更类接口',
    dimension: '账号 ID / IP',
    appliesMultiplier: true,
    bounds: { minWindowSec: 5, maxWindowSec: 3600, minMax: 3, maxMax: 10000 },
  },
  auth: {
    key: 'auth',
    label: '认证防爆破',
    shortLabel: '认证 (auth)',
    description: '登录、注册、改密、发码/验码、扫码生成与 OAuth 认证/关联',
    dimension: '强制按 IP（不放大）',
    appliesMultiplier: false,
    bounds: { minWindowSec: 10, maxWindowSec: 3600, minMax: 3, maxMax: 1000 },
  },
  sensitive: {
    key: 'sensitive',
    label: '高成本接口',
    shortLabel: '高成本 (sensitive)',
    description: '全文搜索、文件上传中转/预签名、Webhook 连通测试等高开销接口',
    dimension: '账号 ID / IP',
    appliesMultiplier: true,
    bounds: { minWindowSec: 5, maxWindowSec: 3600, minMax: 3, maxMax: 10000 },
  },
};

export const RATE_LIMIT_PRESETS = {
  relaxed: {
    key: 'relaxed',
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
    key: 'standard',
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
    key: 'strict',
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

export function detectPresetName(authMultiplier, tiers) {
  for (const [name, preset] of Object.entries(RATE_LIMIT_PRESETS)) {
    if (roundToOneDecimal(Number(authMultiplier)) !== preset.authMultiplier) {
      continue;
    }
    const allMatch = CONFIGURABLE_TIERS.every(
      (tier) =>
        Number(tiers?.[tier]?.windowSec) === preset.tiers[tier].windowSec &&
        Number(tiers?.[tier]?.max) === preset.tiers[tier].max
    );
    if (allMatch) return name;
  }
  return 'custom';
}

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
    const { bounds } = TIER_META[tier];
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

  const whitelistIps = Array.isArray(obj.whitelistIps)
    ? obj.whitelistIps
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
        .slice(0, MAX_WHITELIST_ENTRIES)
    : [];

  return {
    enabled,
    enforceAuthGuard,
    preset: detectPresetName(authMultiplier, tiers),
    authMultiplier,
    tiers,
    whitelistIps,
  };
}

export function parseWhitelistText(text) {
  if (typeof text !== 'string') return [];
  const seen = new Set();
  const result = [];
  for (const line of text.split(/[\r\n,]+/)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function formatWhitelistText(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list.join('\n');
}
