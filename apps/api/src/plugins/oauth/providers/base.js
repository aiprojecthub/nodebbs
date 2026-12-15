/**
 * BaseOAuthProvider - 所有 OAuth 提供商的基类
 * 定义统一的 OAuth 流程接口、自描述元数据规范与公共协议工具
 */
import net from 'net';
import { isDev } from '../../../config/env.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

/**
 * 基础元数据默认值
 * 每个子类通过 static metadata 覆写自身能力与配置表单描述，供前后端统一消费
 */
export const DEFAULT_PROVIDER_METADATA = {
  type: 'base',
  defaultDisplayName: '',
  description: '',
  supportedClients: ['web'], // 'web' | 'wechat_h5' | 'miniprogram'
  callbackMode: 'frontend_code', // 'frontend_code' | 'backend_form_post' | 'direct_code'
  supportsPkce: false,
  supportsNonce: false,
  supportsLink: true,
  requiresCallbackUrl: true,
  requiresScope: true,
  clientIdLabel: 'Client ID',
  clientSecretLabel: 'Client Secret',
  clientSecretInputType: 'password', // 'password' | 'textarea'
  defaultScope: [],
  configFields: [],
};

/**
 * 通用 Token 端点鉴权方式字段定义（OIDC / OAuth 2.0 共享）
 */
export const TOKEN_AUTH_METHOD_FIELD = {
  key: 'tokenAuthMethod',
  label: 'Token 端点鉴权方式',
  type: 'select',
  required: false,
  defaultValue: 'body',
  options: [
    { value: 'body', label: '请求体传参 (client_secret_post)' },
    { value: 'basic', label: 'HTTP Basic Auth (client_secret_basic)' },
  ],
};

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
  if (a >= 224) return true; // 组播/保留
  return false;
}

/**
 * 判断主机名是否为内网/本机/云元数据危险地址（防 SSRF）
 */
function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  // 本地与常见云元数据主机名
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
 * 生产环境强制拒绝私网/环回/云元数据地址；开发环境允许 localhost 便于对接本地 IdP 调试。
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

/**
 * 解析可选 JSON 字段映射配置
 */
export function parseClaimMapping(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 安全按点路径读取对象属性（供自定义 OIDC/OAuth2 字段映射使用）
 */
export function getByPath(obj, path) {
  if (!obj || typeof obj !== 'object' || typeof path !== 'string' || !path) {
    return undefined;
  }
  return path.split('.').reduce((acc, segment) => {
    if (acc === null || acc === undefined || typeof acc !== 'object') {
      return undefined;
    }
    if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
      return undefined;
    }
    return acc[segment];
  }, obj);
}

export class BaseOAuthProvider {
  static metadata = DEFAULT_PROVIDER_METADATA;

  constructor() {
    this.name = this.constructor.metadata?.type || 'base';
    this.supportsPkce = Boolean(this.constructor.metadata?.supportsPkce);
    this.supportsNonce = Boolean(this.constructor.metadata?.supportsNonce);
    this.cache = null;
  }

  /**
   * 注入 fastify.cache 实例（供 OIDC Discovery / JWKS 等共享缓存使用）
   */
  setCache(cache) {
    this.cache = cache;
  }

  /**
   * 获取当前提供商完整自描述元数据
   */
  get metadata() {
    return {
      ...DEFAULT_PROVIDER_METADATA,
      ...this.constructor.metadata,
    };
  }

  /**
   * 清除提供商相关的外部元数据缓存（如 OIDC Discovery / JWKS），子类按需覆写
   */
  async invalidateProviderCache(_config) {}

  /**
   * 构建授权 URL
   * @param {object} config - 提供商数据库配置
   * @param {string} state - CSRF state 参数
   * @param {object} [options] - 扩展参数（如 { codeChallenge, nonce }）
   * @returns {Promise<string>} 授权 URL
   */
  async getAuthorizationUrl(config, state, options = {}) {
    throw new OAuthError(
      OAuthErrorCode.UNSUPPORTED_PROVIDER,
      'getAuthorizationUrl() 方法必须由子类实现'
    );
  }

  /**
   * 用授权码换取 token 并获取用户信息
   * @param {object} config - 提供商数据库配置
   * @param {string} code - 授权码
   * @param {object} [extra] - 额外参数（如 Apple 的 user、PKCE codeVerifier、OIDC nonce）
   * @returns {Promise<{ identityProvider?: string, profile: object, tokenData: object, providerAccountId: string, providerDisplayName?: string|null }>}
   */
  async handleCallback(config, code, extra = {}) {
    throw new OAuthError(
      OAuthErrorCode.UNSUPPORTED_PROVIDER,
      'handleCallback() 方法必须由子类实现'
    );
  }

  /**
   * 标准 OAuth 2.0 / OIDC Token 端点换码工具（支持 body / basic 两种鉴权与 PKCE）
   */
  async exchangeStandardOAuthToken(
    tokenEndpoint,
    config,
    code,
    { codeVerifier, authMethod = 'body', errorLabel = '第三方' } = {}
  ) {
    const bodyParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.callbackUrl,
    });
    if (codeVerifier) {
      bodyParams.set('code_verifier', codeVerifier);
    }

    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };

    if (authMethod === 'basic') {
      const credentials = Buffer.from(
        `${config.clientId}:${config.clientSecret}`
      ).toString('base64');
      headers.Authorization = `Basic ${credentials}`;
    } else {
      bodyParams.set('client_id', config.clientId);
      bodyParams.set('client_secret', config.clientSecret);
    }

    const tokenResponse = await this.fetch(tokenEndpoint, {
      method: 'POST',
      headers,
      body: bodyParams,
    });

    if (!tokenResponse.ok) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        `${errorLabel}授权验证失败，请重试`,
        400,
        { status: tokenResponse.status }
      );
    }

    const token = await tokenResponse.json();
    if (token.error) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        `${errorLabel}授权码无效或已过期，请重试`,
        400,
        { error: token.error, description: token.error_description }
      );
    }

    return token;
  }

  /**
   * 解析 scope 配置
   * @param {string|null} scopeStr - 数据库中的 JSON scope 字符串
   * @param {string[]} defaultScope - 默认 scope
   * @returns {string[]}
   */
  parseScope(scopeStr, defaultScope) {
    try {
      if (!scopeStr) return defaultScope;
      const parsed = JSON.parse(scopeStr);
      return Array.isArray(parsed) ? parsed : defaultScope;
    } catch {
      return defaultScope;
    }
  }

  /**
   * 解析 additionalConfig
   * @param {string|null} configStr - JSON 字符串
   * @returns {object}
   */
  parseAdditionalConfig(configStr) {
    try {
      return configStr ? JSON.parse(configStr) : {};
    } catch {
      return {};
    }
  }

  /**
   * 验证配置完整性（同步基础校验）
   * @param {object} config - 提供商配置
   * @returns {{ valid: boolean, message?: string }}
   */
  validateConfig(config) {
    if (!config.clientId) {
      return { valid: false, message: `缺少 ${this.metadata.clientIdLabel}` };
    }
    if (!config.clientSecret) {
      return { valid: false, message: `缺少 ${this.metadata.clientSecretLabel}` };
    }
    if (this.metadata.requiresCallbackUrl && !config.callbackUrl) {
      return { valid: false, message: '缺少回调 URL' };
    }
    return { valid: true };
  }

  /**
   * 测试配置可用性（异步，子类可覆写做真实连通性或密钥格式检测）
   * @param {object} config
   * @returns {Promise<{ success: boolean, message: string }>}
   */
  async testConfig(config) {
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      return { success: false, message: validation.message };
    }
    return { success: true, message: 'OAuth 配置验证通过' };
  }

  /**
   * 带超时的 fetch 请求
   * @param {string} url
   * @param {object} options - fetch options
   * @param {number} timeoutMs - 超时毫秒数，默认 30000
   * @returns {Promise<Response>}
   */
  async fetch(url, options = {}, timeoutMs = 30000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (error.name === 'AbortError') {
        // 脱敏 URL：剥离查询参数，避免微信等在 query 中传 secret 的接口在超时报错中泄露密钥
        let safeEndpoint = url;
        try {
          const parsed = new URL(url);
          safeEndpoint = `${parsed.origin}${parsed.pathname}`;
        } catch {
          safeEndpoint = '(invalid-url)';
        }
        throw new OAuthError(
          OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
          '第三方授权服务响应超时，请稍后重试',
          504,
          { endpoint: safeEndpoint, timeoutMs }
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
