/**
 * 环境变量配置中心
 * 集中管理和校验所有环境变量
 */

// 简单的环境变量获取与校验
const getEnv = (key, defaultValue) => {
  const value = process.env[key];
  if (value === undefined) {
    if (defaultValue === undefined) {
      // 关键变量缺失时给出警告或抛错（视策略而定，这里选择抛错以确保基础设施就绪）
      // 对于可选变量，调用时应显式传入 null 或默认值
      return undefined;
    }
    return defaultValue;
  }
  return value;
};

const getRequiredEnv = (key) => {
  const value = getEnv(key);
  if (!value) {
    throw new Error(`❌ Missing required environment variable: ${key}`);
  }
  return value;
};

const getBooleanEnv = (key, defaultValue) => {
  const value = getEnv(key, defaultValue);
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return Boolean(value);
};

const getOptionalBooleanEnv = (key) => {
  const value = getEnv(key);
  if (value === undefined || value === '') return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return Boolean(value);
};

/**
 * 解析 Fastify trustProxy 配置
 * 支持：'true' | 'false' | 非负整数跳数（如 '1'）| 逗号分隔的可信代理网段/关键字（如 'loopback,uniquelocal'）
 * 默认仅信任私网与本机回环代理，防止公网直接伪造最左端 X-Forwarded-For 绕过限速与白名单
 */
const parseTrustProxyEnv = (key, defaultValue = 'loopback, linklocal, uniquelocal') => {
  const raw = getEnv(key);
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  if (trimmed.includes(',')) {
    const items = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return items.length > 0 ? items : defaultValue;
  }
  return trimmed;
};

const env = {
  // 环境信息
  nodeEnv: getEnv('NODE_ENV', 'production'),
  isDev: getEnv('NODE_ENV', 'production') === 'development',
  isProd: getEnv('NODE_ENV', 'production') === 'production',

  // 服务器配置
  app: {
    port: parseInt(getEnv('PORT', '7100'), 10),
    host: getEnv('HOST', '0.0.0.0'),
    trustProxy: parseTrustProxyEnv('TRUST_PROXY', 'loopback, linklocal, uniquelocal'),
  },

  // 数据库
  db: {
    url: getRequiredEnv('DATABASE_URL'),
    poolMax: Math.max(5, Math.min(200, parseInt(getEnv('DB_POOL_MAX', '25'), 10) || 25)),
    connectionTimeoutMs: Math.max(
      1000,
      parseInt(getEnv('DB_CONNECTION_TIMEOUT_MS', '5000'), 10) || 5000
    ),
    // 启动时自动执行待迁移脚本（默认关闭，推荐在生产环境通过 nodebbs upgrade / db:migrate 显式执行）
    autoMigrate: getBooleanEnv('AUTO_MIGRATE', false),
    // 跳过启动前迁移完整性检查（仅限紧急排障场景）
    skipMigrationCheck: getBooleanEnv('SKIP_MIGRATION_CHECK', false),
  },

  // Redis
  redis: {
    url: getEnv('REDIS_URL'), // Redis 可能是可选的
  },

  // 安全与认证
  security: {
    jwtSecret: getEnv('JWT_SECRET', 'your-secret-key-change-this-in-production'),
    jwtExpiresIn: getEnv('JWT_ACCESS_TOKEN_EXPIRES_IN', '7d'),
    // 应用级静态加密主密钥（用于加密 OAuth clientSecret 等配置密钥；未配置时从 jwtSecret 派生）
    encryptionKey: getEnv('ENCRYPTION_KEY') || undefined,
    
    cookieSecret: getEnv('COOKIE_SECRET') || getEnv('JWT_SECRET') || 'cookie-secret-change-this',
    cookieSecure: getOptionalBooleanEnv('COOKIE_SECURE'),
    cookieSameSite: getEnv('COOKIE_SAMESITE', 'lax') || 'lax',
    cookieDomain: getEnv('COOKIE_DOMAIN') || undefined, // undefined 表示当前域

    corsOrigin: getEnv('CORS_ORIGIN'),
  },

  // 缓存配置
  cache: {
    userTtl: parseInt(getEnv('USER_CACHE_TTL', '120'), 10),
  },
};

export default env;

export const { isDev, isProd } = env;
