import { and, eq, inArray } from 'drizzle-orm';
import db from '../../../db/index.js';
import {
  systemSettings,
  users,
  permissions,
  rolePermissions,
} from '../../../db/schema.js';
import { EVENTS } from '../../../constants/events.js';
import { createConversationError } from './conversationService.js';

const CONFIG_SETTING_KEY = 'conversations_config';
const CONFIG_CACHE_KEY = 'conversations:config';
const CONFIG_CACHE_TTL_SECONDS = 60;
const RBAC_PERM_CACHE_TTL_SECONDS = 120;

const PERIOD_SECONDS = {
  minute: 60,
  hour: 3600,
  day: 86400,
};

const PERIOD_LABELS = {
  minute: '分钟',
  hour: '小时',
  day: '天',
};

/**
 * 站内信风控与治理默认配置
 * - enabled / blockedWords / maxMessageLength / recallWindowSeconds 始终全站生效
 * - rateLimitPerMinute / dailyNewDirectLimit / minAccountAgeHours 作为全站默认值，
 *   可由角色在 RBAC（conversation.send / conversation.initiate）中配置条件按需覆写
 */
export const DEFAULT_CONVERSATIONS_CONFIG = Object.freeze({
  enabled: true,
  maxMessageLength: 2000,
  recallWindowSeconds: 120,
  rateLimitPerMinute: 20,
  dailyNewDirectLimit: 15,
  minAccountAgeHours: 0,
  blockedWords: [],
});

export function normalizeBlockedWords(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    list = raw.split(/[\r\n,，]+/);
  }
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed.slice(0, 100));
    if (result.length >= 1000) break;
  }
  return result;
}

export function normalizeConversationsConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};

  const clampInt = (val, fallback, min, max) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
  };

  return {
    enabled:
      typeof input.enabled === 'boolean'
        ? input.enabled
        : DEFAULT_CONVERSATIONS_CONFIG.enabled,
    maxMessageLength: clampInt(
      input.maxMessageLength,
      DEFAULT_CONVERSATIONS_CONFIG.maxMessageLength,
      100,
      20000
    ),
    recallWindowSeconds: clampInt(
      input.recallWindowSeconds,
      DEFAULT_CONVERSATIONS_CONFIG.recallWindowSeconds,
      0,
      86400
    ),
    rateLimitPerMinute: clampInt(
      input.rateLimitPerMinute,
      DEFAULT_CONVERSATIONS_CONFIG.rateLimitPerMinute,
      0,
      600
    ),
    dailyNewDirectLimit: clampInt(
      input.dailyNewDirectLimit,
      DEFAULT_CONVERSATIONS_CONFIG.dailyNewDirectLimit,
      0,
      500
    ),
    minAccountAgeHours: clampInt(
      input.minAccountAgeHours,
      DEFAULT_CONVERSATIONS_CONFIG.minAccountAgeHours,
      0,
      8760
    ),
    blockedWords: normalizeBlockedWords(input.blockedWords),
  };
}

function parseConditionsJson(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function rateLimitPerDayScore(rl) {
  if (!rl || !rl.count || !rl.period) return 0;
  const secs = PERIOD_SECONDS[rl.period] || 60;
  return (Number(rl.count) * 86400) / secs;
}

function isWithinSingleTimeRange(timeRange, currentMinutes) {
  if (!timeRange?.start || !timeRange?.end) return true;
  const toMinutes = (str) => {
    const [h, m] = String(str).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const start = toMinutes(timeRange.start);
  const end = toMinutes(timeRange.end);
  return start <= end
    ? currentMinutes >= start && currentMinutes <= end
    : currentMinutes >= start || currentMinutes <= end;
}

/**
 * 校验当前时间是否落在允许的时间段集合中（精确支持跨午夜与多角色分段区间并集）
 * @param {Array<{ start: string, end: string }>|undefined} timeRanges
 */
function checkTimeRanges(timeRanges) {
  if (!Array.isArray(timeRanges) || timeRanges.length === 0) {
    return { allowed: true };
  }
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();

  if (timeRanges.some((tr) => isWithinSingleTimeRange(tr, current))) {
    return { allowed: true };
  }

  const label = timeRanges.map((tr) => `${tr.start}-${tr.end}`).join(' / ');
  return {
    allowed: false,
    statusCode: 403,
    reason: `当前时段不允许发送站内信，开放时段：${label}`,
  };
}

/**
 * 创建站内信风控与治理服务（全局默认值 + RBAC 角色条件按需覆写）
 * @param {import('fastify').FastifyInstance} fastify
 */
export function createGovernanceService(fastify) {
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const memoryBuckets = new Map();
  let rbacEpoch = 1;

  // 角色权限变更时递增 epoch，立即让按角色集合缓存的权限条件失效
  if (fastify.eventBus) {
    fastify.eventBus.on(
      EVENTS.RBAC_ROLE_PERMISSIONS_CHANGED,
      () => {
        rbacEpoch += 1;
      },
      { source: 'conversations-governance' }
    );
  }

  async function loadConfigFromDb() {
    const [row] = await db
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, CONFIG_SETTING_KEY))
      .limit(1);

    if (!row?.value) {
      return { ...DEFAULT_CONVERSATIONS_CONFIG };
    }

    try {
      return normalizeConversationsConfig(JSON.parse(row.value));
    } catch (error) {
      fastify.log.warn(
        { err: error },
        '[会话治理] conversations_config 解析失败，使用默认配置'
      );
      return { ...DEFAULT_CONVERSATIONS_CONFIG };
    }
  }

  async function getConfig() {
    if (fastify.cache) {
      const cached = await fastify.cache.remember(
        CONFIG_CACHE_KEY,
        CONFIG_CACHE_TTL_SECONDS,
        loadConfigFromDb
      );
      return normalizeConversationsConfig(cached);
    }
    return loadConfigFromDb();
  }

  async function updateConfig(patch, adminUserId, meta = {}) {
    const current = await getConfig();
    const merged = normalizeConversationsConfig({ ...current, ...patch });
    const serialized = JSON.stringify(merged);

    await db
      .insert(systemSettings)
      .values({
        key: CONFIG_SETTING_KEY,
        value: serialized,
        valueType: 'json',
        description: '站内信（会话系统）风控与治理配置',
        updatedBy: adminUserId || null,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: {
          value: serialized,
          valueType: 'json',
          updatedBy: adminUserId || null,
          updatedAt: new Date(),
        },
      });

    if (fastify.cache) {
      await fastify.cache.invalidate(CONFIG_CACHE_KEY);
    }

    if (fastify.oplog?.log && adminUserId) {
      await fastify.oplog.log({
        action: 'update',
        targetType: 'setting',
        targetId: 0,
        moderatorId: adminUserId,
        targetLabel: '站内信风控与治理配置',
        reason: '更新站内信配置',
        metadata: {
          enabled: merged.enabled,
          maxMessageLength: merged.maxMessageLength,
          recallWindowSeconds: merged.recallWindowSeconds,
          rateLimitPerMinute: merged.rateLimitPerMinute,
          dailyNewDirectLimit: merged.dailyNewDirectLimit,
          minAccountAgeHours: merged.minAccountAgeHours,
          blockedWordsCount: merged.blockedWords.length,
        },
        ip: meta.ip || null,
      });
    }

    return merged;
  }

  /**
   * 判断用户是否持有「穿透站内信限制」权限（conversation.bypass_privacy，admin 自动拥有）
   * @param {number} userId
   * @returns {Promise<boolean>}
   */
  async function hasPrivacyBypass(userId) {
    if (!userId) return false;
    if (fastify.permission?.hasPermission) {
      try {
        const granted = await fastify.permission.hasPermission(
          userId,
          'conversation.bypass_privacy'
        );
        if (granted) return true;
      } catch {
        // 回退至基础角色判定
      }
    }
    const [u] = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u?.role === 'admin';
  }

  /**
   * 解析指定角色集合在站内信 RBAC 权限点上的授权状态与「显式覆写条件」（按角色集合缓存，避免逐请求裸查）
   *
   * 合并原则：
   * - 角色未配某条件（null）代表「继承全局默认」，不会覆盖另一高阶角色（如 VIP）的显式提额；
   * - 多角色同时显式配置同一条件时取更宽松值（rateLimit 取更高配额、accountAge 取更低天数）；
   * - timeRanges：仅当全部授予角色均配置了 timeRange 时生效，保留完整区间列表做精确并集判断。
   */
  async function resolveRolePermission(userId, permissionSlug) {
    if (!userId) return { granted: false, conditions: {} };
    if (!fastify.permission) return { granted: true, conditions: {} };

    if (await fastify.permission.hasRole(userId, 'admin')) {
      return { granted: true, conditions: {} };
    }

    const userRoles = await fastify.permission.getUserRoles(userId);
    const roleIds = userRoles
      .map((r) => r.id)
      .filter(Boolean)
      .sort((a, b) => a - b);
    if (roleIds.length === 0) {
      return { granted: false, conditions: {} };
    }

    const fetcher = async () => {
      const rows = await db
        .select({
          roleId: rolePermissions.roleId,
          conditions: rolePermissions.conditions,
        })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(
          and(
            inArray(rolePermissions.roleId, roleIds),
            eq(permissions.slug, permissionSlug)
          )
        );

      if (rows.length === 0) {
        return { granted: false, conditions: {} };
      }

      const parsedList = rows.map((r) => parseConditionsJson(r.conditions) || {});
      const effective = {};

      const explicitRateLimits = parsedList
        .map((c) => c.rateLimit)
        .filter((rl) => rl && Number(rl.count) > 0 && PERIOD_SECONDS[rl.period]);
      if (explicitRateLimits.length > 0) {
        effective.rateLimit = explicitRateLimits.reduce((best, curr) =>
          rateLimitPerDayScore(curr) > rateLimitPerDayScore(best) ? curr : best
        );
      }

      const explicitAges = parsedList
        .map((c) => c.accountAge)
        .filter((v) => v !== undefined && v !== null && Number.isFinite(Number(v)));
      if (explicitAges.length > 0) {
        effective.accountAge = Math.min(
          ...explicitAges.map((v) => Math.max(0, Number(v)))
        );
      }

      const allHaveTimeRange = parsedList.every(
        (c) => c.timeRange?.start && c.timeRange?.end
      );
      if (allHaveTimeRange) {
        effective.timeRanges = parsedList.map((c) => ({
          start: c.timeRange.start,
          end: c.timeRange.end,
        }));
      }

      return { granted: true, conditions: effective };
    };

    if (fastify.cache) {
      const cacheKey = `conversations:rbac:v${rbacEpoch}:${roleIds.join(',')}:${permissionSlug}`;
      return fastify.cache.remember(cacheKey, RBAC_PERM_CACHE_TTL_SECONDS, fetcher);
    }

    return fetcher();
  }

  function checkSensitiveWords(content, config) {
    const words = config?.blockedWords;
    if (!Array.isArray(words) || words.length === 0 || !content) {
      return { allowed: true };
    }

    const lower = content.toLowerCase();
    for (const word of words) {
      if (word && lower.includes(word.toLowerCase())) {
        return {
          allowed: false,
          statusCode: 400,
          reason: '消息包含不允许的内容，请修改后重试',
        };
      }
    }

    return { allowed: true };
  }

  function checkAccountAgeWithOverride(createdAt, rbacAccountAgeDays, config) {
    if (!createdAt) return { allowed: true };

    if (rbacAccountAgeDays !== undefined) {
      if (rbacAccountAgeDays <= 0) return { allowed: true };
      const ageDays = Math.floor(
        (Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60 * 24)
      );
      if (ageDays < rbacAccountAgeDays) {
        return {
          allowed: false,
          statusCode: 403,
          reason: `账号注册需满 ${rbacAccountAgeDays} 天才能执行此操作（当前 ${ageDays} 天）`,
        };
      }
      return { allowed: true };
    }

    const minHours = Number(config?.minAccountAgeHours || 0);
    if (minHours <= 0) return { allowed: true };

    const ageMs = Date.now() - new Date(createdAt).getTime();
    if (ageMs < minHours * 3600 * 1000) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `新注册账号需满 ${minHours} 小时后才能发送站内信`,
      };
    }
    return { allowed: true };
  }

  /**
   * 通用原子频控计数器（Redis 优先，异常降级内存桶）
   */
  async function consumeWindowQuota(redisKey, maxCount, windowSeconds, errorMessage) {
    if (!maxCount || maxCount <= 0) return { allowed: true };

    if (fastify.redis) {
      try {
        const current = await fastify.redis.incr(redisKey);
        if (current === 1) {
          await fastify.redis.expire(redisKey, windowSeconds);
        }
        if (current > maxCount) {
          return {
            allowed: false,
            statusCode: 429,
            reason: errorMessage,
          };
        }
        return { allowed: true };
      } catch (error) {
        fastify.log.warn(
          { err: error, redisKey },
          '[会话治理] Redis 频控不可用，降级为内存计数'
        );
      }
    }

    const now = Date.now();
    let bucket = memoryBuckets.get(redisKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowSeconds * 1000 };
    }
    bucket.count += 1;
    memoryBuckets.set(redisKey, bucket);

    if (memoryBuckets.size > 5000) {
      for (const [k, b] of memoryBuckets.entries()) {
        if (now >= b.resetAt) memoryBuckets.delete(k);
      }
    }

    if (bucket.count > maxCount) {
      return {
        allowed: false,
        statusCode: 429,
        reason: errorMessage,
      };
    }
    return { allowed: true };
  }

  /**
   * 发信前预检（不消耗频控配额，返回预检结果供 enforceOnSend 直接复用避免重复查库）
   */
  async function checkPreSendPolicy({
    senderId,
    senderCreatedAt,
    conversation = null,
    hasBypass = false,
  }) {
    const config = await getConfig();

    if (hasBypass) {
      return {
        allowed: true,
        config,
        isInitiation: false,
        sendConditions: {},
        initiateConditions: {},
      };
    }

    if (!config.enabled) {
      return {
        allowed: false,
        statusCode: 403,
        reason: '站点管理员已暂时关闭站内信功能',
      };
    }

    const sendPerm = await resolveRolePermission(senderId, 'conversation.send');
    if (!sendPerm.granted) {
      return {
        allowed: false,
        statusCode: 403,
        reason: '你当前的角色暂不支持发送站内信',
      };
    }

    const sendTimeCheck = checkTimeRanges(sendPerm.conditions.timeRanges);
    if (!sendTimeCheck.allowed) return sendTimeCheck;

    const sendAgeCheck = checkAccountAgeWithOverride(
      senderCreatedAt,
      sendPerm.conditions.accountAge,
      config
    );
    if (!sendAgeCheck.allowed) return sendAgeCheck;

    const isInitiation =
      !conversation ||
      (conversation.type === 'direct' && conversation.lastMessageId == null);

    let initiateConditions = {};
    if (isInitiation) {
      const initPerm = await resolveRolePermission(
        senderId,
        'conversation.initiate'
      );
      if (!initPerm.granted) {
        return {
          allowed: false,
          statusCode: 403,
          reason: '你当前的角色暂不支持向陌生人发起新站内信',
        };
      }

      const initTimeCheck = checkTimeRanges(initPerm.conditions.timeRanges);
      if (!initTimeCheck.allowed) return initTimeCheck;

      const initAgeCheck = checkAccountAgeWithOverride(
        senderCreatedAt,
        initPerm.conditions.accountAge,
        config
      );
      if (!initAgeCheck.allowed) return initAgeCheck;

      initiateConditions = initPerm.conditions;
    }

    return {
      allowed: true,
      config,
      isInitiation,
      sendConditions: sendPerm.conditions,
      initiateConditions,
    };
  }

  /**
   * 真正发信时的风控与配额消费（复用 checkPreSendPolicy 结果，不再二次重复查权限）
   * - 新建陌生人会话统一按「首次发信时间窗口」原子计数，彻底堵住隔日建空会话绕过漏洞
   */
  async function enforceOnSend({
    senderId,
    senderCreatedAt,
    conversation,
    content,
    hasBypass = false,
    prePolicy = null,
  }) {
    const pre =
      prePolicy ||
      (await checkPreSendPolicy({
        senderId,
        senderCreatedAt,
        conversation,
        hasBypass,
      }));
    if (!pre.allowed) {
      throw createConversationError(pre.statusCode || 403, pre.reason);
    }

    const config = pre.config;
    if (hasBypass) return config;

    // 1. 全站敏感词同步拦截（放在配额消费前，避免命中敏感词浪费配额）
    const wordCheck = checkSensitiveWords(content, config);
    if (!wordCheck.allowed) {
      throw createConversationError(wordCheck.statusCode || 400, wordCheck.reason);
    }

    // 2. 新建陌生人会话配额（RBAC conversation.initiate.rateLimit 覆写 > 全局 dailyNewDirectLimit）
    if (pre.isInitiation) {
      const initRl = pre.initiateConditions?.rateLimit;
      const limitCount = initRl ? Number(initRl.count) : Number(config.dailyNewDirectLimit || 0);
      const period = initRl ? initRl.period : 'day';
      if (limitCount > 0) {
        const secs = PERIOD_SECONDS[period] || 86400;
        const label = PERIOD_LABELS[period] || period;
        const res = await consumeWindowQuota(
          `conversations:rl:init:${senderId}:${period}`,
          limitCount,
          secs,
          `发起新会话过于频繁，每${label}最多向 ${limitCount} 位新用户发起站内信`
        );
        if (!res.allowed) {
          throw createConversationError(res.statusCode || 429, res.reason);
        }
      }
    }

    // 3. 发送频率控制（RBAC conversation.send.rateLimit 覆写 > 全局 rateLimitPerMinute）
    const sendRl = pre.sendConditions?.rateLimit;
    const sendCount = sendRl ? Number(sendRl.count) : Number(config.rateLimitPerMinute || 0);
    const sendPeriod = sendRl ? sendRl.period : 'minute';
    if (sendCount > 0) {
      const secs = PERIOD_SECONDS[sendPeriod] || 60;
      const label = PERIOD_LABELS[sendPeriod] || sendPeriod;
      const res = await consumeWindowQuota(
        `conversations:rl:send:${senderId}:${sendPeriod}`,
        sendCount,
        secs,
        `发送过于频繁，每${label}最多发送 ${sendCount} 条消息，请稍后再试`
      );
      if (!res.allowed) {
        throw createConversationError(res.statusCode || 429, res.reason);
      }
    }

    return config;
  }

  return {
    getConfig,
    updateConfig,
    hasPrivacyBypass,
    resolveRolePermission,
    checkSensitiveWords,
    checkPreSendPolicy,
    enforceOnSend,
  };
}
