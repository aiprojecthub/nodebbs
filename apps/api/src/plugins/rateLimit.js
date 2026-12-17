import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import {
  RATE_LIMIT_TIERS,
  CONFIGURABLE_TIERS,
  normalizeRateLimitConfig,
  normalizeIpAddress,
  isValidIpAddress,
  createIpWhitelistMatcher,
} from '../utils/rateLimitConfig.js';

const REDIS_NAMESPACE = 'rl:';
const EXEMPT_TIER = RATE_LIMIT_TIERS.EXEMPT;
const AUTH_TIER = RATE_LIMIT_TIERS.AUTH;

function createBadRequestError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

/**
 * 解析当前请求所属的限速分级
 *
 * 优先级：
 * 1. 显式豁免（route.config.rateLimit === false / rateLimitTier === 'exempt' / OPTIONS / 健康检查 / 静态资源）
 * 2. 路由显式声明的语义分级（route.config.rateLimitTier: 'auth' | 'sensitive' | 'write' | 'read'）
 * 3. 按 HTTP 方法自动归类（GET/HEAD → read，写方法 → write），保证核心/扩展/未来业务模块零配置可用
 *
 * @param {import('fastify').FastifyRequest} request
 * @returns {'exempt'|'read'|'write'|'auth'|'sensitive'}
 */
export function resolveRequestTier(request) {
  if (request.method === 'OPTIONS') {
    return EXEMPT_TIER;
  }

  const routeConfig = request.routeOptions?.config;
  if (routeConfig?.rateLimit === false || routeConfig?.rateLimitTier === EXEMPT_TIER) {
    return EXEMPT_TIER;
  }

  const url = request.url || '';
  if (
    url === '/api' ||
    url === '/api/' ||
    url.startsWith('/api/?')
  ) {
    return EXEMPT_TIER;
  }

  const explicitTier = routeConfig?.rateLimitTier;
  if (explicitTier && CONFIGURABLE_TIERS.includes(explicitTier)) {
    return explicitTier;
  }

  const method = (request.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return RATE_LIMIT_TIERS.READ;
  }

  return RATE_LIMIT_TIERS.WRITE;
}

async function rateLimitPlugin(fastify) {
  // 按引用缓存已归一化配置与编译后的 IP/CIDR 白名单匹配器，避免逐请求重复解析
  let cachedRawRef = Symbol('uninitialized');
  let cachedState = {
    config: normalizeRateLimitConfig(null),
    isWhitelistedIp: () => false,
  };

  async function getCompiledRateLimitState() {
    try {
      const rawConfig = await fastify.settings.get('rate_limit_config', null);
      if (rawConfig !== cachedRawRef) {
        const config = normalizeRateLimitConfig(rawConfig);
        cachedRawRef = rawConfig;
        cachedState = {
          config,
          isWhitelistedIp: createIpWhitelistMatcher(config.whitelistIps),
        };
      }
      return cachedState;
    } catch {
      return cachedState;
    }
  }

  // 标记当前请求对应的用户是否处于有效封禁期（封禁用户不享受豁免与倍率放大）
  fastify.decorateRequest('rateLimitUserBanned', false);

  // 在限速判断前尝试轻量化可选认证，以便对普通读/写/高成本分级按用户 ID 维度限速；
  // 豁免路径与 auth 认证防爆破分级跳过验签（auth 强制按 IP 计数且不受角色权限豁免，防止持权 Token 绕过防爆破）。
  fastify.addHook('onRequest', async (request) => {
    const tier = resolveRequestTier(request);
    if (tier === EXEMPT_TIER || tier === AUTH_TIER) {
      return;
    }

    if (!request.user?.id) {
      try {
        await request.jwtVerify();
      } catch {
        request.user = null;
        return;
      }
    }

    // 校验用户存在性与删除/封禁态（复用 Redis 缓存 user:${id}，避免已删/被封禁账号凭未过期 JWT 绕过限速）
    if (request.user?.id && typeof fastify.getUserInfo === 'function') {
      try {
        const user = await fastify.getUserInfo(request.user.id);
        if (!user || user.isDeleted) {
          request.user = null;
          return;
        }
        const isActiveBan = Boolean(
          user.isBanned && (!user.bannedUntil || new Date(user.bannedUntil) > new Date())
        );
        request.rateLimitUserBanned = isActiveBan;
      } catch {
        // 查库/缓存异常时 fail-closed：退回匿名 IP 限速，禁止享受特权豁免与倍率放大
        request.user = null;
      }
    }
  });

  // 注册 @fastify/rate-limit 插件（Redis 支撑多实例，skipOnError 防止 Redis 抖动误杀正常流量）
  await fastify.register(rateLimit, {
    global: true,
    redis: fastify.redis || undefined,
    nameSpace: REDIS_NAMESPACE,
    skipOnError: true,
    keyGenerator: (request) => {
      const tier = resolveRequestTier(request);
      const ip = normalizeIpAddress(request.ip) || 'unknown';

      // auth 认证防爆破分级强制按 IP 计数，防止攻击者通过多账号或切换 Token 放大爆破速率
      if (tier === AUTH_TIER) {
        return `${tier}:ip:${ip}`;
      }

      return request.user?.id ? `${tier}:user:${request.user.id}` : `${tier}:ip:${ip}`;
    },
    allowList: async (request) => {
      const tier = resolveRequestTier(request);
      if (tier === EXEMPT_TIER) {
        return true;
      }

      try {
        const { config, isWhitelistedIp } = await getCompiledRateLimitState();

        // 1. IP / CIDR 白名单放行（监控、内网、可信出口等）
        if (isWhitelistedIp(request.ip)) {
          return true;
        }

        // 2. 开关判定：auth 防爆破分级受 enforceAuthGuard 独立守护，防止误关总开关导致撞库失防；
        // 且 auth 分级不可通过 RBAC system.bypass_rate_limit 绕过，仅可由显式 IP 白名单放行。
        if (tier === AUTH_TIER) {
          return !config.enabled && !config.enforceAuthGuard;
        }

        if (!config.enabled) {
          return true;
        }

        // 3. RBAC 权限豁免（admin 角色在 permission.inspect 中自动短路放行；其他角色可按需授予 system.bypass_rate_limit）
        // 被封禁用户禁止触发权限豁免
        if (request.user?.id && !request.rateLimitUserBanned && fastify.permission?.hasPermission) {
          return await fastify.permission.hasPermission(
            request.user.id,
            'system.bypass_rate_limit'
          );
        }

        return false;
      } catch {
        // 数据库未初始化等异常时默认执行限速保护
        return false;
      }
    },
    max: async (request) => {
      const tier = resolveRequestTier(request);
      const { config } = await getCompiledRateLimitState();
      const tierCfg = config.tiers[tier] || config.tiers.read;

      // auth 防爆破分级不受已登录倍率放大
      if (tier === AUTH_TIER) {
        return tierCfg.max;
      }

      if (request.user?.id && !request.rateLimitUserBanned) {
        return Math.max(1, Math.floor(tierCfg.max * config.authMultiplier));
      }

      return tierCfg.max;
    },
    timeWindow: async (request) => {
      const tier = resolveRequestTier(request);
      const { config } = await getCompiledRateLimitState();
      const tierCfg = config.tiers[tier] || config.tiers.read;
      return tierCfg.windowSec * 1000;
    },
    onExceeded: (request, key) => {
      const tier = resolveRequestTier(request);
      fastify.log.warn(
        {
          rateLimit: {
            tier,
            key,
            ip: normalizeIpAddress(request.ip),
            userId: request.user?.id || null,
            method: request.method,
            url: request.url,
          },
        },
        `[RateLimit] 请求触发分级限速 (tier=${tier}, key=${key})`
      );
    },
    errorResponseBuilder: (request, context) => {
      const tier = resolveRequestTier(request);
      const retryAfter = Math.max(1, Math.ceil((context.ttl || 0) / 1000));
      const errorMessage =
        tier === AUTH_TIER
          ? '认证或验证操作过于频繁，请稍后再试'
          : '请求过于频繁，请稍后再试';

      return {
        error: errorMessage,
        statusCode: 429,
        code: 'RATE_LIMITED',
        tier,
        retryAfter,
        resetTime: new Date(Date.now() + (context.ttl || retryAfter * 1000)).toISOString(),
      };
    },
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
  });

  // 暴露应急运维工具（单 IP / 单用户按精确键 O(1) 清理，全量清理使用非阻塞 SCAN + UNLINK）
  fastify.decorate('rateLimitAdmin', {
    /**
     * 清理限速计数
     * @param {{ scope: 'ip'|'user'|'all', target?: string, tier?: string }} params
     * @returns {Promise<{ cleared: number, storage: 'redis'|'memory' }>}
     */
    async resetCounters({ scope, target = '', tier = 'all' } = {}) {
      if (!fastify.redis) {
        return { cleared: 0, storage: 'memory' };
      }

      const tiersToClear =
        tier && tier !== 'all' && CONFIGURABLE_TIERS.includes(tier)
          ? [tier]
          : CONFIGURABLE_TIERS;

      const unlinkKeys = async (keys) => {
        if (keys.length === 0) return 0;
        if (typeof fastify.redis.unlink === 'function') {
          return await fastify.redis.unlink(...keys);
        }
        return await fastify.redis.del(...keys);
      };

      if (scope === 'ip') {
        const normalizedIp = normalizeIpAddress(String(target));
        if (!isValidIpAddress(normalizedIp)) {
          throw createBadRequestError('请输入有效的 IPv4 或 IPv6 地址');
        }
        const exactKeys = tiersToClear.map((t) => `${REDIS_NAMESPACE}${t}:ip:${normalizedIp}`);
        const cleared = await unlinkKeys(exactKeys);
        return { cleared, storage: 'redis' };
      }

      if (scope === 'user') {
        const userId = String(target).trim();
        if (!/^\d+$/.test(userId)) {
          throw createBadRequestError('请输入有效的数字用户 ID');
        }
        if (tier === AUTH_TIER) {
          throw createBadRequestError('认证防爆破（auth）分级强制按 IP 计数，请改用「按 IP 地址」方式清理');
        }
        const userTiers = tiersToClear.filter((t) => t !== AUTH_TIER);
        const exactKeys = userTiers.map((t) => `${REDIS_NAMESPACE}${t}:user:${userId}`);
        const cleared = await unlinkKeys(exactKeys);
        return { cleared, storage: 'redis' };
      }

      if (scope !== 'all') {
        throw createBadRequestError('不支持的清理范围');
      }

      const tierPart = tiersToClear.length === 1 ? tiersToClear[0] : '*';
      const matchPattern = `${REDIS_NAMESPACE}${tierPart}:*`;

      let cursor = '0';
      let cleared = 0;
      do {
        const [nextCursor, keys] = await fastify.redis.scan(
          cursor,
          'MATCH',
          matchPattern,
          'COUNT',
          200
        );
        cursor = nextCursor;
        cleared += await unlinkKeys(keys);
      } while (cursor !== '0');

      return { cleared, storage: 'redis' };
    },
  });
}

export default fp(rateLimitPlugin, {
  name: 'rate-limit',
  dependencies: ['settings', 'auth', 'redis'],
});
