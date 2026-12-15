/**
 * 通用 OAuth 2.0 提供商驱动
 *
 * 用于对接非标准 OIDC 的 OAuth 2.0 授权平台（如 Discord、Gitee、飞书、钉钉、企业自建 OAuth2 等）。
 * 通过自定义 authorizationUrl / tokenUrl / userInfoUrl 与 claimMapping 实现零代码扩展。
 */
import {
  BaseOAuthProvider,
  TOKEN_AUTH_METHOD_FIELD,
  getByPath,
  isValidExternalHttpUrl,
  parseClaimMapping,
} from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

export class GenericOAuth2Provider extends BaseOAuthProvider {
  static metadata = {
    type: 'oauth2',
    defaultDisplayName: '通用 OAuth 2.0',
    description: '自定义 OAuth 2.0 授权端点与用户信息映射（适用于 Discord / Gitee / 飞书等非 OIDC 平台）',
    supportedClients: ['web'],
    callbackMode: 'frontend_code',
    supportsPkce: true,
    supportsNonce: false,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    defaultScope: [],
    configFields: [
      {
        key: 'authorizationUrl',
        label: '授权端点 (Authorization URL)',
        type: 'url',
        required: true,
        placeholder: 'https://provider.example.com/oauth/authorize',
      },
      {
        key: 'tokenUrl',
        label: '令牌端点 (Token URL)',
        type: 'url',
        required: true,
        placeholder: 'https://provider.example.com/oauth/token',
      },
      {
        key: 'userInfoUrl',
        label: '用户信息端点 (UserInfo URL)',
        type: 'url',
        required: true,
        placeholder: 'https://provider.example.com/api/user',
      },
      TOKEN_AUTH_METHOD_FIELD,
      {
        key: 'claimMapping',
        label: '用户信息字段映射 (可选 JSON，支持点路径)',
        type: 'json',
        required: false,
        placeholder: '{"id":"id","email":"email","name":"name","username":"username","avatar":"avatar","emailVerified":"email_verified"}',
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
    if (!isValidExternalHttpUrl(additional.authorizationUrl)) {
      return { valid: false, message: '缺少有效的外部授权端点 URL' };
    }
    if (!isValidExternalHttpUrl(additional.tokenUrl)) {
      return { valid: false, message: '缺少有效的外部令牌端点 URL' };
    }
    if (!isValidExternalHttpUrl(additional.userInfoUrl)) {
      return { valid: false, message: '缺少有效的外部用户信息端点 URL' };
    }
    if (additional.claimMapping && typeof additional.claimMapping === 'string') {
      try {
        JSON.parse(additional.claimMapping);
      } catch {
        return { valid: false, message: '用户信息字段映射不是合法的 JSON 格式' };
      }
    }
    return { valid: true };
  }

  async getAuthorizationUrl(config, state, { codeChallenge } = {}) {
    const additional = this.parseAdditionalConfig(config.additionalConfig);
    if (!isValidExternalHttpUrl(additional.authorizationUrl)) {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, '授权端点 URL 无效或不安全', 400);
    }

    const scope = this.parseScope(config.scope, []);

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      response_type: 'code',
      state,
    });

    if (scope.length > 0) {
      params.set('scope', scope.join(' '));
    }

    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    const separator = additional.authorizationUrl.includes('?') ? '&' : '?';
    return `${additional.authorizationUrl.trim()}${separator}${params.toString()}`;
  }

  async handleCallback(config, code, { codeVerifier } = {}) {
    const additional = this.parseAdditionalConfig(config.additionalConfig);
    if (
      !isValidExternalHttpUrl(additional.tokenUrl) ||
      !isValidExternalHttpUrl(additional.userInfoUrl)
    ) {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, 'OAuth 2.0 端点 URL 无效或不安全', 400);
    }

    const token = await this.exchangeStandardOAuthToken(
      additional.tokenUrl.trim(),
      config,
      code,
      {
        codeVerifier,
        authMethod: additional.tokenAuthMethod || 'body',
        errorLabel: '第三方',
      }
    );

    if (!token.access_token) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        '第三方未返回有效访问令牌',
        400
      );
    }

    const userInfoResponse = await this.fetch(additional.userInfoUrl.trim(), {
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        Accept: 'application/json',
        'User-Agent': 'NodeBBS-OAuth-Client',
      },
    });

    if (!userInfoResponse.ok) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '获取第三方用户信息失败',
        400,
        { status: userInfoResponse.status }
      );
    }

    const rawUser = await userInfoResponse.json();
    const mapping = parseClaimMapping(additional.claimMapping);

    const idVal =
      getByPath(rawUser, mapping.id || 'id') ??
      rawUser.sub ??
      rawUser.user_id ??
      rawUser.uid;
    const emailVal = getByPath(rawUser, mapping.email || 'email');
    const nameVal =
      getByPath(rawUser, mapping.name || 'name') ??
      rawUser.nickname ??
      rawUser.display_name;
    const usernameVal =
      getByPath(rawUser, mapping.username || 'username') ??
      rawUser.login ??
      rawUser.preferred_username;
    const avatarVal =
      getByPath(rawUser, mapping.avatar || 'avatar') ??
      rawUser.avatar_url ??
      rawUser.picture;
    const emailVerifiedVal = getByPath(
      rawUser,
      mapping.emailVerified || 'email_verified'
    );

    if (idVal === undefined || idVal === null || String(idVal).trim() === '') {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '无法从第三方用户信息中提取唯一用户 ID，请检查字段映射配置',
        400
      );
    }

    const profile = normalizeOAuthProfile('oauth2', {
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
      },
    };
  }
}
