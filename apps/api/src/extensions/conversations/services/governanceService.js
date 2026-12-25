import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { systemSettings, users } from '../../../db/schema.js';
import { createConversationError } from './conversationService.js';

const CONFIG_SETTING_KEY = 'conversations_config';
const CONFIG_CACHE_KEY = 'conversations:config';
const CONFIG_CACHE_TTL_SECONDS = 60;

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

function rateLimitPerDayScore(rl) {
  if (!rl || !Number(rl.count) || !PERIOD_SECONDS[rl.period]) return 0;
  return (Number(rl.count) * 86400) / PERIOD_SECONDS[rl.period];
}

function isWithinTimeRange(timeRange, currentMinutes) {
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
 * 合并多角色的原始条件列表（显式覆写优先于 null 全局默认值）：
 * - accountAge：任一角色显式配置了数值时取最小值（更低门槛），否则回退全局默认值
 * - rateLimit：任一角色显式配置了频控时按单位时间速率取最宽松，否则回退全局默认值
 * - timeRange：仅当所有授权角色均配置了时段限制时取区间并集，任一角色不限时段则不限制
 */
function mergeGovernanceRoleConditions(roleConditions) {
  const merged = {};
  let minAccountAge;
  let bestRateLimit = null;
  let bestRateScore = -1;
  let allHaveTimeRange = roleConditions.length > 0;
  const timeRanges = [];

  for (const cond of roleConditions) {
    if (cond && typeof cond.accountAge === 'number' && Number.isFinite(cond.accountAge)) {
      minAccountAge =
        minAccountAge === undefined ? cond.accountAge : Math.min(minAccountAge, cond.accountAge);
    }

    if (cond?.rateLimit && Number(cond.rateLimit.count) > 0 && PERIOD_SECONDS[cond.rateLimit.period]) {
      const score = rateLimitPerDayScore(cond.rateLimit);
      if (score > bestRateScore) {
        bestRateScore = score;
        bestRateLimit = cond.rateLimit;
      }
    }

    if (cond?.timeRange?.start && cond?.timeRange?.end) {
      timeRanges.push(cond.timeRange);
    } else {
      allHaveTimeRange = false;
    }
  }

  if (minAccountAge !== undefined) merged.accountAge = minAccountAge;
  if (bestRateLimit) merged.rateLimit = bestRateLimit;
  if (allHaveTimeRange && timeRanges.length > 0) merged.timeRanges = timeRanges;
  return merged;
}

// 原子频控脚本：单次 EVAL 完成 INCR + 首次/无 TTL 补设 EXPIRE，避免进程崩溃导致永久限流 key
const ATOMIC_RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 or redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return current
`;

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

/**
 * 创建站内信风控与治理服务（全局默认值 + 委托 fastify.permission 评估 RBAC 条件覆写）
 * @param {import('fastify').FastifyInstance} fastify
 */
export function createGovernanceService(fastify) {
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const memoryBuckets = new Map();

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

    if (fastify.oplog?.add && adminUserId) {
      await fastify.oplog
        .add({
          action: 'setting_update',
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
        })
        .catch((err) => fastify.log?.warn?.(err, '[站内信] 写入配置审计日志失败'));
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
        if (
          await fastify.permission.hasPermission(
            userId,
            'conversation.bypass_privacy'
          )
        ) {
          return true;
        }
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

  function checkDefaultAccountAge(createdAt, config) {
    if (!createdAt) return { allowed: true };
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
   * 校验单个权限点与非频控条件（accountAge / timeRange）：
   * 读取多角色原始条件列表（避免底座 mergePermissionConditions 将 default user 的 null 条件吞并 VIP 覆写），
   * 未配置 accountAge 时回退至 conversations_config.minAccountAgeHours 默认值。
   */
  async function inspectPermissionWithFallback(
    userId,
    permissionSlug,
    senderCreatedAt,
    config,
    denyMessage
  ) {
    if (!fastify.permission) {
      const ageCheck = checkDefaultAccountAge(senderCreatedAt, config);
      return ageCheck.allowed ? { allowed: true, conditions: {} } : ageCheck;
    }

    const raw = await fastify.permission.getRawPermissionConditions(
      userId,
      permissionSlug
    );
    if (raw.isAdmin) {
      return { allowed: true, conditions: {} };
    }
    if (!raw.granted) {
      return {
        allowed: false,
        statusCode: 403,
        reason: denyMessage,
      };
    }

    const conditions = mergeGovernanceRoleConditions(raw.roleConditions);

    if (Array.isArray(conditions.timeRanges) && conditions.timeRanges.length > 0) {
      const now = new Date();
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      if (!conditions.timeRanges.some((tr) => isWithinTimeRange(tr, currentMinutes))) {
        const label = conditions.timeRanges.map((tr) => `${tr.start}-${tr.end}`).join(' / ');
        return {
          allowed: false,
          statusCode: 403,
          reason: `当前时段不允许发送站内信，开放时段：${label}`,
        };
      }
    }

    if (conditions.accountAge !== undefined) {
      const minDays = Number(conditions.accountAge);
      if (minDays > 0 && senderCreatedAt) {
        const ageDays = (Date.now() - new Date(senderCreatedAt).getTime()) / 86400000;
        if (ageDays < minDays) {
          return {
            allowed: false,
            statusCode: 403,
            reason: `账号需注册满 ${minDays} 天后才能执行此操作`,
          };
        }
      }
    } else {
      const ageCheck = checkDefaultAccountAge(senderCreatedAt, config);
      if (!ageCheck.allowed) return ageCheck;
    }

    return { allowed: true, conditions };
  }

  /**
   * 通用原子频控计数器（Redis EVAL Lua 原子递增与 TTL 保护，异常降级内存桶）
   */
  async function consumeWindowQuota(
    redisKey,
    maxCount,
    windowSeconds,
    errorMessage
  ) {
    if (!maxCount || maxCount <= 0) return { allowed: true };

    if (fastify.redis) {
      try {
        const current = Number(
          await fastify.redis.eval(
            ATOMIC_RATE_LIMIT_LUA,
            1,
            redisKey,
            windowSeconds
          )
        );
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

    const sendCheck = await inspectPermissionWithFallback(
      senderId,
      'conversation.send',
      senderCreatedAt,
      config,
      '你当前的角色暂不支持发送站内信'
    );
    if (!sendCheck.allowed) return sendCheck;

    const isInitiation =
      !conversation ||
      (conversation.type === 'direct' && conversation.lastMessageId == null);

    let initiateConditions = {};
    if (isInitiation) {
      const initCheck = await inspectPermissionWithFallback(
        senderId,
        'conversation.initiate',
        senderCreatedAt,
        config,
        '你当前的角色暂不支持向陌生人发起新站内信'
      );
      if (!initCheck.allowed) return initCheck;
      initiateConditions = initCheck.conditions;
    }

    return {
      allowed: true,
      config,
      isInitiation,
      sendConditions: sendCheck.conditions,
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
      const hasCustomInitRl =
        initRl && Number(initRl.count) > 0 && PERIOD_SECONDS[initRl.period];
      const limitCount = hasCustomInitRl
        ? Number(initRl.count)
        : Number(config.dailyNewDirectLimit || 0);
      const period = hasCustomInitRl ? initRl.period : 'day';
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
    const hasCustomSendRl =
      sendRl && Number(sendRl.count) > 0 && PERIOD_SECONDS[sendRl.period];
    const sendCount = hasCustomSendRl
      ? Number(sendRl.count)
      : Number(config.rateLimitPerMinute || 0);
    const sendPeriod = hasCustomSendRl ? sendRl.period : 'minute';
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
    checkSensitiveWords,
    checkPreSendPolicy,
    enforceOnSend,
  };
}
