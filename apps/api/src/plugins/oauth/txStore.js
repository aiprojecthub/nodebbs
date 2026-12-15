/**
 * OAuth 服务端事务状态机（基于 Redis + 同源浏览器绑定 Cookie）
 *
 * 解决的问题：
 * 1. 原子单次消费（MULTI GET+DEL），彻底防 state 重放；
 * 2. 按平台隔离的同源绑定 Cookie（oauth_tx_<provider>，SameSite=Lax）+ HMAC 校验：
 *    - 前端 code 回调：在 POST /:provider/callback 直接核验绑定 Cookie 并清除；
 *    - 跨站 form_post 回调（Apple）：跨站 POST 期间不读写同源 Cookie，仅靠 Redis 单次 state 签发
 *      60 秒一次性 ticket，最终在同源 POST /oauth/exchange 核验绑定 Cookie 后清除——既免疫 Safari ITP
 *      丢第三方 Cookie，又彻底防 Apple Login CSRF；
 * 3. Cookie 的 secure / domain 与 plugins/auth.js（COOKIE_SECURE / COOKIE_DOMAIN）保持一致，
 *    避免 HTTP 内网/Docker 部署下因硬编码 secure: isProd 导致全量 INVALID_STATE。
 */
import crypto from 'crypto';
import env from '../../config/env.js';
import { OAuthError, OAuthErrorCode } from './errors.js';
import {
  generateRandomState,
  generateLinkState,
  isLinkState,
} from '../../services/oauthService.js';

const OAUTH_TX_PREFIX = 'oauth:tx:';
const OAUTH_TX_TTL_SECONDS = 600;

/**
 * 校验并净化站内回跳路径（严格防 Open Redirect）
 * 仅允许单斜杠开头的站内相对路径，排除 //evil.com、/\evil.com 及 /auth/* 循环页
 * @param {string|null|undefined} rawUrl
 * @param {string} [fallback='/']
 * @returns {string}
 */
export function sanitizeReturnUrl(rawUrl, fallback = '/') {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return fallback;
  if (/[\r\n]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  if (/^\/auth(\/|\?|$)/i.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

/**
 * 生成 PKCE S256 密钥对（RFC 7636）
 */
export function createPkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

/**
 * 生成 OIDC nonce
 */
export function generateNonce() {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * 生成与浏览器绑定 Cookie 比对的 HMAC 令牌
 */
export function computeTxBinding(state) {
  return crypto
    .createHmac('sha256', env.security.cookieSecret)
    .update(`oauth-tx-binding:${state}`)
    .digest('hex');
}

/**
 * 常量时间比对绑定 Cookie 与 state HMAC
 */
export function verifyTxBinding(state, cookieToken) {
  if (typeof state !== 'string' || typeof cookieToken !== 'string' || !state || !cookieToken) {
    return false;
  }
  const expected = computeTxBinding(state);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(cookieToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * 按平台隔离的绑定 Cookie 名
 */
export function txCookieName(provider) {
  const safeProvider = String(provider).replace(/[^a-z0-9_-]/gi, '');
  return `oauth_tx_${safeProvider}`;
}

/**
 * 获取与系统鉴权 Cookie 一致的绑定 Cookie 选项（对齐 plugins/auth.js 的 buildAuthCookieOptions）
 * 统一使用 SameSite=Lax 同源 Cookie（含 Apple：在同源 /oauth/exchange 中二次核验）
 */
export function getTxCookieOptions(request) {
  const secure =
    env.security.cookieSecure !== undefined
      ? env.security.cookieSecure
      : request?.protocol === 'https';

  const options = {
    path: '/',
    httpOnly: true,
    secure,
    maxAge: OAUTH_TX_TTL_SECONDS,
    sameSite: 'lax',
  };

  if (env.security.cookieDomain) {
    options.domain = env.security.cookieDomain;
  }

  return options;
}

/**
 * 获取清除绑定 Cookie 的选项（需与写入时的 path / domain 保持一致）
 */
export function getTxClearCookieOptions() {
  const options = { path: '/' };
  if (env.security.cookieDomain) {
    options.domain = env.security.cookieDomain;
  }
  return options;
}

/**
 * 创建 OAuth 事务并写入 Redis
 */
export async function createOAuthTx(
  redis,
  {
    action,
    provider,
    userId = null,
    returnUrl,
    frontendOrigin = '',
    usePkce = false,
    useNonce = false,
  }
) {
  if (!redis) {
    throw new OAuthError(
      OAuthErrorCode.LOGIN_FAILED,
      '认证服务暂不可用，请稍后重试',
      503,
      { reason: 'redis_unavailable' }
    );
  }

  const state = action === 'link' ? generateLinkState() : generateRandomState();
  const defaultReturn = action === 'link' ? '/profile/settings' : '/';
  const safeReturnUrl = sanitizeReturnUrl(returnUrl, defaultReturn);

  let codeVerifier = null;
  let codeChallenge = null;
  if (usePkce) {
    const pkce = createPkcePair();
    codeVerifier = pkce.codeVerifier;
    codeChallenge = pkce.codeChallenge;
  }

  const nonce = useNonce ? generateNonce() : null;

  const payload = {
    action,
    provider,
    userId,
    codeVerifier,
    nonce,
    returnUrl: safeReturnUrl,
    frontendOrigin: frontendOrigin || '',
    createdAt: Date.now(),
  };

  await redis.setex(
    `${OAUTH_TX_PREFIX}${state}`,
    OAUTH_TX_TTL_SECONDS,
    JSON.stringify(payload)
  );

  return {
    state,
    codeChallenge,
    nonce,
    bindingToken: computeTxBinding(state),
    cookieName: txCookieName(provider),
  };
}

/**
 * 尝试消费并返回可能存在的事务上下文（用于用户取消授权时优雅取回 frontendOrigin）
 */
export async function tryConsumeOAuthTx(redis, state) {
  if (!redis || typeof state !== 'string' || !state) return null;
  const key = `${OAUTH_TX_PREFIX}${state}`;
  try {
    const results = await redis.multi().get(key).del(key).exec();
    const raw = results?.[0]?.[1];
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * 校验并原子消费 OAuth 事务
 *
 * @param {object} redis - fastify.redis
 * @param {object} params
 * @param {string} params.state
 * @param {string} params.provider
 * @param {'login'|'link'} params.expectedAction
 * @param {string|undefined} params.cookieToken
 * @param {boolean} [params.requireCookie=true] - frontend_code 传 true 立即校验；backend_form_post 传 false，改在同源 /oauth/exchange 中强制校验绑定 Cookie
 * @returns {Promise<object>} 事务上下文
 */
export async function consumeOAuthTx(
  redis,
  { state, provider, expectedAction, cookieToken, requireCookie = true }
) {
  const invalidMsg =
    expectedAction === 'link'
      ? '关联请求已失效，请重新发起关联'
      : '登录请求已失效，请重新发起登录';

  if (!redis) {
    throw new OAuthError(
      OAuthErrorCode.LOGIN_FAILED,
      '认证服务暂不可用，请稍后重试',
      503,
      { reason: 'redis_unavailable' }
    );
  }

  if (typeof state !== 'string' || !state) {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400);
  }

  // 结构性隔离：校验 state 前缀与期望流程一致
  const stateIsLink = isLinkState(state);
  if (
    (expectedAction === 'link' && !stateIsLink) ||
    (expectedAction === 'login' && stateIsLink)
  ) {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400);
  }

  // 在消费 Redis 之前先校验浏览器绑定 Cookie，防止无 Cookie 攻击者打掉受害者待完成的事务
  if (requireCookie) {
    if (!verifyTxBinding(state, cookieToken)) {
      throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400, {
        reason: 'binding_cookie_mismatch',
      });
    }
  } else if (cookieToken && !verifyTxBinding(state, cookieToken)) {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400, {
      reason: 'binding_cookie_tampered',
    });
  }

  const key = `${OAUTH_TX_PREFIX}${state}`;
  const results = await redis.multi().get(key).del(key).exec();
  const raw = results?.[0]?.[1];

  if (!raw) {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400, {
      reason: 'tx_not_found_or_expired',
    });
  }

  let tx;
  try {
    tx = JSON.parse(raw);
  } catch {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400, {
      reason: 'tx_corrupted',
    });
  }

  if (tx.provider !== provider || tx.action !== expectedAction) {
    throw new OAuthError(OAuthErrorCode.INVALID_STATE, invalidMsg, 400, {
      reason: 'tx_context_mismatch',
    });
  }

  return tx;
}
