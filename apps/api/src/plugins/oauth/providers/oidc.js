/**
 * 通用 OpenID Connect (OIDC) 提供商驱动
 *
 * 支持任意符合 OIDC 1.0 标准的身份提供商：
 * Keycloak、Authentik、Casdoor、Logto、Authing、GitLab、Okta、Azure AD / Entra ID 等。
 *
 * 特性：
 * - 自动通过 ${issuer}/.well-known/openid-configuration 发现端点，经由 fastify.cache（Redis）缓存 1 小时
 * - 严格校验 Discovery 返回的 issuer 与全部端点 URL（防 XSS 与 SSRF）
 * - 拉取 JWKS 并使用 Node 原生 crypto.createPublicKey + jsonwebtoken 做完整签名验签
 * - 支持 PKCE（S256）+ OIDC nonce 校验 + UserInfo 安全补全 + 可选 claimMapping
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import {
  BaseOAuthProvider,
  TOKEN_AUTH_METHOD_FIELD,
  getByPath,
  isValidExternalHttpUrl,
  parseClaimMapping,
} from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

const CACHE_TTL_SECONDS = 3600; // 1 小时
const ALLOWED_JWT_ALGS = [
  'RS256',
  'RS384',
  'RS512',
  'ES256',
  'ES384',
  'ES512',
  'PS256',
  'PS384',
  'PS512',
];

function discoveryCacheKey(normalizedIssuer) {
  return `oauth:oidc:discovery:${normalizedIssuer}`;
}

function jwksCacheKey(jwksUri) {
  return `oauth:oidc:jwks:${jwksUri}`;
}

export class GenericOIDCProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'oidc',
    defaultDisplayName: 'OpenID Connect (OIDC)',
    description: '通用 OIDC 标准登录（支持 Keycloak / Authentik / Casdoor / Logto / Authing / GitLab 等）',
    supportedClients: ['web'],
    callbackMode: 'frontend_code',
    supportsPkce: true,
    supportsNonce: true,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    defaultScope: ['openid', 'profile', 'email'],
    configFields: [
      {
        key: 'issuer',
        label: 'Issuer URL',
        type: 'url',
        required: true,
        placeholder: 'https://auth.example.com/realms/main',
        helpText: '系统将自动请求 {Issuer}/.well-known/openid-configuration 获取端点与 JWKS',
      },
      TOKEN_AUTH_METHOD_FIELD,
      {
        key: 'claimMapping',
        label: '自定义字段映射 (可选 JSON)',
        type: 'json',
        required: false,
        placeholder: '{"id":"sub","email":"email","name":"name","username":"preferred_username","avatar":"picture"}',
      },
    ],
  };

  constructor() {
    super();
  }

  validateConfig(config) {
    const base = super.validateConfig(config);
    if (!base.valid) return base;

    const additional = this.parseAdditionalConfig(config.additionalConfig);
    if (!isValidExternalHttpUrl(additional.issuer)) {
      return {
        valid: false,
        message: '缺少有效的外部 OIDC Issuer URL（需为合法的 https:// 或 http:// 公网地址）',
      };
    }

    if (additional.claimMapping && typeof additional.claimMapping === 'string') {
      try {
        JSON.parse(additional.claimMapping);
      } catch {
        return { valid: false, message: '自定义字段映射不是合法的 JSON 格式' };
      }
    }

    return { valid: true };
  }

  async invalidateProviderCache(config) {
    if (!this.cache || !config) return;
    const additional = this.parseAdditionalConfig(config.additionalConfig);
    if (!additional.issuer || typeof additional.issuer !== 'string') return;
    const normalizedIssuer = additional.issuer.trim().replace(/\/$/, '');
    const dKey = discoveryCacheKey(normalizedIssuer);

    // 若缓存中存有 jwks_uri，一并清理
    const keysToDelete = [dKey];
    try {
      const cachedDoc = await this.cache.remember(dKey, 1, async () => null);
      if (cachedDoc?.jwks_uri) {
        keysToDelete.push(jwksCacheKey(cachedDoc.jwks_uri));
      }
    } catch {
      // 忽略读取异常
    }
    await this.cache.invalidate(keysToDelete);
  }

  /**
   * 校验 Discovery 文档关键字段与所有端点 URL 的协议及 SSRF 安全性
   */
  validateDiscoveryDocument(doc, configuredIssuer) {
    if (!doc || typeof doc !== 'object') {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, 'OIDC Discovery 响应格式无效', 400);
    }

    if (typeof doc.issuer !== 'string' || !isValidExternalHttpUrl(doc.issuer)) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 缺少有效的 issuer 声明',
        400
      );
    }

    const docIssuer = doc.issuer.trim().replace(/\/$/, '');
    if (docIssuer !== configuredIssuer) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 返回的 issuer 与配置不一致',
        400,
        { configuredIssuer, docIssuer }
      );
    }

    if (!isValidExternalHttpUrl(doc.authorization_endpoint)) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 的 authorization_endpoint 无效或不安全',
        400
      );
    }

    if (!isValidExternalHttpUrl(doc.token_endpoint)) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 的 token_endpoint 无效或不安全',
        400
      );
    }

    if (!isValidExternalHttpUrl(doc.jwks_uri)) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 的 jwks_uri 无效或不安全',
        400
      );
    }

    if (doc.userinfo_endpoint && !isValidExternalHttpUrl(doc.userinfo_endpoint)) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'OIDC Discovery 的 userinfo_endpoint 无效或不安全',
        400
      );
    }

    return doc;
  }

  async getDiscoveryDocument(issuer, { forceRefresh = false } = {}) {
    if (!isValidExternalHttpUrl(issuer)) {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, 'OIDC Issuer URL 无效或不安全', 400);
    }
    const normalizedIssuer = issuer.trim().replace(/\/$/, '');
    const key = discoveryCacheKey(normalizedIssuer);

    if (forceRefresh && this.cache) {
      await this.cache.invalidate(key);
    }

    const fetchDoc = async () => {
      const wellKnownUrl = `${normalizedIssuer}/.well-known/openid-configuration`;
      const response = await this.fetch(wellKnownUrl, {
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new OAuthError(
          OAuthErrorCode.INVALID_CONFIG,
          '获取 OIDC Discovery 元数据失败，请检查 Issuer URL 配置',
          400,
          { status: response.status, endpoint: wellKnownUrl }
        );
      }

      const doc = await response.json();
      return this.validateDiscoveryDocument(doc, normalizedIssuer);
    };

    const doc = this.cache
      ? await this.cache.remember(key, CACHE_TTL_SECONDS, fetchDoc)
      : await fetchDoc();

    return this.validateDiscoveryDocument(doc, normalizedIssuer);
  }

  async getJwks(jwksUri, { forceRefresh = false } = {}) {
    if (!isValidExternalHttpUrl(jwksUri)) {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, 'OIDC JWKS URL 无效或不安全', 400);
    }
    const key = jwksCacheKey(jwksUri);

    if (forceRefresh && this.cache) {
      await this.cache.invalidate(key);
    }

    const fetchKeys = async () => {
      const response = await this.fetch(jwksUri, {
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new OAuthError(
          OAuthErrorCode.USER_INFO_FAILED,
          '获取 OIDC 公钥集（JWKS）失败',
          400,
          { status: response.status }
        );
      }

      const data = await response.json();
      return Array.isArray(data?.keys) ? data.keys : [];
    };

    return this.cache
      ? await this.cache.remember(key, CACHE_TTL_SECONDS, fetchKeys)
      : await fetchKeys();
  }

  findMatchingJwk(keys, { kid, alg }) {
    return keys.find(
      (k) =>
        (!kid || k.kid === kid) &&
        (!k.use || k.use === 'sig') &&
        (!k.alg || k.alg === alg)
    );
  }

  async verifyIdToken(idToken, { discovery, clientId, expectedNonce }) {
    const decodedComplete = jwt.decode(idToken, { complete: true });
    if (!decodedComplete || !decodedComplete.header || !decodedComplete.payload) {
      throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, '无效的 OIDC 身份凭证', 400);
    }

    const { alg, kid } = decodedComplete.header;
    if (!ALLOWED_JWT_ALGS.includes(alg)) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '不支持的 OIDC 签名算法',
        400,
        { alg }
      );
    }

    let keys = await this.getJwks(discovery.jwks_uri);
    let jwk = this.findMatchingJwk(keys, { kid, alg });

    // 密钥轮换兜底：未命中 kid/alg 时强制刷新一次 JWKS
    if (!jwk) {
      keys = await this.getJwks(discovery.jwks_uri, { forceRefresh: true });
      jwk = this.findMatchingJwk(keys, { kid, alg });
    }

    if (!jwk) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '未找到匹配的 OIDC 验签公钥',
        400,
        { kid, alg }
      );
    }

    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });

    let payload;
    try {
      payload = jwt.verify(idToken, publicKey, {
        algorithms: [alg],
        issuer: discovery.issuer,
        audience: clientId,
      });
    } catch (error) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'OIDC 身份凭证签名验证失败',
        400,
        { reason: error.message }
      );
    }

    if (typeof payload.exp !== 'number') {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'OIDC 身份凭证缺少过期时间声明',
        400
      );
    }

    if (expectedNonce && payload.nonce !== expectedNonce) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'OIDC 身份凭证校验失败',
        400,
        { reason: 'nonce_mismatch' }
      );
    }

    return payload;
  }

  async testConfig(config) {
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      return { success: false, message: validation.message };
    }

    const additional = this.parseAdditionalConfig(config.additionalConfig);
    try {
      const discovery = await this.getDiscoveryDocument(additional.issuer, {
        forceRefresh: true,
      });
      const keys = await this.getJwks(discovery.jwks_uri, { forceRefresh: true });
      if (keys.length === 0) {
        return { success: false, message: 'JWKS 公钥集为空' };
      }
      return {
        success: true,
        message: `OIDC Discovery 与 JWKS 验证通过（已发现 ${keys.length} 个签名公钥）`,
      };
    } catch (error) {
      return {
        success: false,
        message:
          error instanceof OAuthError
            ? error.message
            : `OIDC 探测失败: ${error.message}`,
      };
    }
  }

  async getAuthorizationUrl(config, state, { codeChallenge, nonce } = {}) {
    const additional = this.parseAdditionalConfig(config.additionalConfig);
    const discovery = await this.getDiscoveryDocument(additional.issuer);
    const scope = this.parseScope(config.scope, ['openid', 'profile', 'email']);

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      response_type: 'code',
      scope: scope.join(' '),
      state,
    });

    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }
    if (nonce) {
      params.set('nonce', nonce);
    }

    const separator = discovery.authorization_endpoint.includes('?') ? '&' : '?';
    return `${discovery.authorization_endpoint}${separator}${params.toString()}`;
  }

  async handleCallback(config, code, { codeVerifier, nonce } = {}) {
    const additional = this.parseAdditionalConfig(config.additionalConfig);
    const discovery = await this.getDiscoveryDocument(additional.issuer);

    const token = await this.exchangeStandardOAuthToken(
      discovery.token_endpoint,
      config,
      code,
      {
        codeVerifier,
        authMethod: additional.tokenAuthMethod || 'body',
        errorLabel: 'OIDC ',
      }
    );

    if (!token.id_token) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '未收到 OIDC id_token（请确认 scope 包含 openid）',
        400
      );
    }

    const idClaims = await this.verifyIdToken(token.id_token, {
      discovery,
      clientId: config.clientId,
      expectedNonce: nonce,
    });

    // 如 id_token 缺少资料字段且存在 userinfo_endpoint，按 OIDC Core 5.3.4 严格校验 sub 一致后仅补全缺失字段，
    // 绝不让 userInfo 的 null/undefined 或未验签字段覆盖已验签 id_token 中的字段（如 email_verified）
    const mergedClaims = { ...idClaims };
    if (
      token.access_token &&
      discovery.userinfo_endpoint &&
      (!idClaims.email || !idClaims.name || !idClaims.picture)
    ) {
      try {
        const userInfoRes = await this.fetch(discovery.userinfo_endpoint, {
          headers: {
            Authorization: `Bearer ${token.access_token}`,
            Accept: 'application/json',
          },
        });
        if (userInfoRes.ok) {
          const userInfo = await userInfoRes.json();
          if (
            userInfo &&
            typeof userInfo === 'object' &&
            typeof userInfo.sub === 'string' &&
            userInfo.sub === idClaims.sub
          ) {
            for (const [k, v] of Object.entries(userInfo)) {
              if (
                v !== null &&
                v !== undefined &&
                (mergedClaims[k] === undefined || mergedClaims[k] === null)
              ) {
                mergedClaims[k] = v;
              }
            }
          }
        }
      } catch {
        // UserInfo 补全失败不阻断登录
      }
    }

    const mapping = parseClaimMapping(additional.claimMapping);
    const idVal = getByPath(mergedClaims, mapping.id || 'sub') ?? mergedClaims.sub;
    const emailVal = getByPath(mergedClaims, mapping.email || 'email');
    const nameVal = getByPath(mergedClaims, mapping.name || 'name') ?? mergedClaims.nickname;
    const usernameVal =
      getByPath(mergedClaims, mapping.username || 'preferred_username') ??
      mergedClaims.username;
    const avatarVal =
      getByPath(mergedClaims, mapping.avatar || 'picture') ?? mergedClaims.avatar;
    const emailVerifiedVal = getByPath(
      mergedClaims,
      mapping.emailVerified || 'email_verified'
    );

    if (!idVal) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '无法从 OIDC 凭证获取用户唯一标识',
        400
      );
    }

    const profile = normalizeOAuthProfile('oidc', {
      id: String(idVal),
      email: emailVal || null,
      name: nameVal || null,
      username: usernameVal || null,
      avatar: avatarVal || null,
      email_verified: emailVerifiedVal,
    });

    return {
      identityProvider: config.provider,
      profile,
      providerAccountId: String(idVal),
      providerDisplayName: profile.email || profile.username || profile.name || null,
      tokenData: {
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresAt: token.expires_in
          ? new Date(Date.now() + token.expires_in * 1000)
          : null,
        tokenType: token.token_type,
        scope: token.scope,
        idToken: token.id_token,
      },
    };
  }
}
