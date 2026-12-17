import db from '../db/index.js';
import { systemSettings } from '../db/schema.js';
import { SETTING_KEYS } from '../config/systemSettings.js';
import {
  LEGACY_RATE_LIMIT_KEYS,
  buildCompatRateLimitConfigFromMap,
} from '../utils/rateLimitConfig.js';

// 全量缓存 - 一次查询加载所有设置，避免逐 key 查询或路由层重复查库
let allCache = null; // { [key]: value }
let detailedCache = null; // { [key]: { value, valueType, description } }
let cacheTimestamp = 0;
const CACHE_TTL = 60000; // 1分钟缓存

/**
 * 将数据库中的字符串形式值根据 valueType 转换为真实的 JS 类型
 */
function parseSettingValue(settingValue, valueType, key) {
  let value = settingValue;

  if (valueType === 'boolean') {
    value = settingValue === 'true';
  } else if (valueType === 'number') {
    value = parseFloat(settingValue);
  } else if (valueType === 'json') {
    try {
      value = JSON.parse(settingValue);
    } catch (error) {
      console.error(`[设置] JSON 格式解析失败 (key: ${key}):`, error);
    }
  }

  return value;
}

// 防止并发请求重复加载，并通过 cacheEpoch 避免 clearSettingsCache 后在途查询把旧配置回写进缓存
let loadingPromise = null;
let cacheEpoch = 0;

/**
 * 加载全部设置到缓存（同时构建值映射与含元数据的完整配置映射）
 */
async function loadSettingsSnapshot() {
  const now = Date.now();
  if (allCache && detailedCache && now - cacheTimestamp < CACHE_TTL) {
    return { all: allCache, detailed: detailedCache };
  }

  // 避免缓存失效瞬间多个并发请求同时查库
  if (loadingPromise) {
    return loadingPromise;
  }

  const startEpoch = cacheEpoch;
  const currentPromise = (async () => {
    const settings = await db
      .select({
        key: systemSettings.key,
        value: systemSettings.value,
        valueType: systemSettings.valueType,
        description: systemSettings.description,
      })
      .from(systemSettings);

    const nextAll = {};
    const nextDetailed = Object.values(SETTING_KEYS).reduce((acc, config) => {
      acc[config.key] = {
        value: parseSettingValue(config.defaultValue, config.valueType, config.key),
        valueType: config.valueType,
        description: config.description,
      };
      return acc;
    }, {});

    const dbKeys = new Set();
    for (const setting of settings) {
      dbKeys.add(setting.key);
      const parsed = parseSettingValue(setting.value, setting.valueType, setting.key);
      nextAll[setting.key] = parsed;
      nextDetailed[setting.key] = {
        value: parsed,
        valueType: setting.valueType,
        description: setting.description,
      };
    }

    // 兼容存量站点：若数据库已有非空 site_analytics_scripts 但尚未保存过 site_analytics_config，
    // 自动在内存中启用 customScriptsEnabled，确保升级后存量统计脚本不中断；
    // 一旦管理员在后台保存过 site_analytics_config，则完全以数据库值为准。
    if (
      !dbKeys.has('site_analytics_config') &&
      typeof nextAll.site_analytics_scripts === 'string' &&
      nextAll.site_analytics_scripts.trim() !== '' &&
      nextDetailed.site_analytics_config?.value &&
      typeof nextDetailed.site_analytics_config.value === 'object'
    ) {
      const compatConfig = {
        ...nextDetailed.site_analytics_config.value,
        customScriptsEnabled: true,
      };
      nextAll.site_analytics_config = compatConfig;
      nextDetailed.site_analytics_config = {
        ...nextDetailed.site_analytics_config,
        value: compatConfig,
      };
    }

    // 兼容存量站点：若数据库尚未保存过 rate_limit_config，但存在旧版 4 个 rate_limit_* 键，
    // 自动映射构建一份分级限速配置，确保升级后存量站点的限速开关与阈值平滑过渡；
    // 一旦管理员在新后台保存过 rate_limit_config，则完全以数据库值为准。
    if (
      !dbKeys.has('rate_limit_config') &&
      LEGACY_RATE_LIMIT_KEYS.some((legacyKey) => dbKeys.has(legacyKey))
    ) {
      const compatRateLimit = buildCompatRateLimitConfigFromMap(nextAll);
      nextAll.rate_limit_config = compatRateLimit;
      nextDetailed.rate_limit_config = {
        ...nextDetailed.rate_limit_config,
        value: compatRateLimit,
      };
    }

    // 仅在加载期间未发生 clearSettingsCache 时回写缓存，防止旧配置覆盖新值
    if (cacheEpoch === startEpoch) {
      allCache = nextAll;
      detailedCache = nextDetailed;
      cacheTimestamp = Date.now();
    }

    return { all: nextAll, detailed: nextDetailed };
  })();

  loadingPromise = currentPromise;
  try {
    return await currentPromise;
  } finally {
    if (loadingPromise === currentPromise) {
      loadingPromise = null;
    }
  }
}

/**
 * 获取系统配置值
 * @param {string} key - 配置键名
 * @param {any} defaultValue - 默认值
 * @returns {Promise<any>} 配置值
 */
export async function getSetting(key, defaultValue = null) {
  try {
    const { all } = await loadSettingsSnapshot();
    return key in all ? all[key] : defaultValue;
  } catch (error) {
    // 表不存在时（数据库未初始化），静默返回默认值
    if (error?.cause?.code === '42P01') {
      return defaultValue;
    }
    console.error('[设置] 获取配置项失败:', error);
    return defaultValue;
  }
}

// 多实例缓存失效通知回调（由 plugins/settings.js 接入 Redis Pub/Sub 注册）
let cacheInvalidateBroadcaster = null;

/**
 * 注册跨实例缓存失效广播器（由插件启动时注入）
 * @param {() => void} fn
 */
export function setSettingsCacheBroadcaster(fn) {
  cacheInvalidateBroadcaster = typeof fn === 'function' ? fn : null;
}

/**
 * 仅清理本进程配置缓存（供收到跨实例广播时调用，避免回环）
 */
export function clearLocalSettingsCache() {
  cacheEpoch += 1;
  allCache = null;
  detailedCache = null;
  loadingPromise = null;
  cacheTimestamp = 0;
}

/**
 * 清除配置缓存（并通知其他多实例节点同步失效）
 */
export function clearSettingsCache() {
  clearLocalSettingsCache();
  if (cacheInvalidateBroadcaster) {
    try {
      cacheInvalidateBroadcaster();
    } catch {
      // 广播失败不影响本地清理，其他节点最迟 60s 自动过期
    }
  }
}

/**
 * 获取系统配置值（getSetting 的别名）
 */
export const getSettingValue = getSetting;

/**
 * 获取所有系统配置（key -> value）
 * @returns {Promise<Object>} 所有配置
 */
export async function getAllSettings() {
  try {
    const { all } = await loadSettingsSnapshot();
    return all;
  } catch (error) {
    console.error('[设置] 获取所有配置项失败:', error);
    return {};
  }
}

/**
 * 获取含元数据的所有系统配置（以 SETTING_KEYS 默认值为基底，叠加数据库配置）
 * @returns {Promise<Record<string, { value: any, valueType: string, description: string }>>}
 */
export async function getDetailedSettings() {
  const { detailed } = await loadSettingsSnapshot();
  return detailed;
}
