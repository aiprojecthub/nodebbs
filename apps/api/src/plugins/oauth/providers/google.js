/**
 * Google OAuth 提供商
 */
import jwt from 'jsonwebtoken';
import { BaseOAuthProvider } from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

export class GoogleProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'google',
    defaultDisplayName: 'Google',
    description: 'Google OAuth 2.0 / OIDC 登录',
    supportedClients: ['web'],
    callbackMode: 'frontend_code',
    supportsPkce: true,
    supportsNonce: true,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    defaultScope: ['openid', 'profile', 'email'],
    configFields: [],
  };

  constructor() {
    super();
  }

  async getAuthorizationUrl(config, state, { codeChallenge, nonce } = {}) {
    const scope = this.parseScope(config.scope, ['openid', 'profile', 'email']);

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      scope: scope.join(' '),
      state,
      response_type: 'code',
      // 纯登录场景不强索 offline refresh_token，避免每次登录都弹出授权确认页
      prompt: 'select_account',
    });

    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    if (nonce) {
      params.set('nonce', nonce);
    }

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async handleCallback(config, code, { codeVerifier, nonce } = {}) {
    const tokenPayload = {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.callbackUrl,
      grant_type: 'authorization_code',
    };
    if (codeVerifier) {
      tokenPayload.code_verifier = codeVerifier;
    }

    // 用 code 换取 access_token
    const tokenResponse = await this.fetch(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(tokenPayload),
      }
    );

    if (!tokenResponse.ok) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'Google 授权验证失败，请重试',
        400,
        { status: tokenResponse.status }
      );
    }

    const token = await tokenResponse.json();

    if (token.error) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'Google 授权码无效或已过期，请重试',
        400,
        { error: token.error, description: token.error_description }
      );
    }

    // 从 id_token 解析用户信息
    const idToken = token.id_token;
    if (!idToken) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '未收到 Google 身份凭证',
        400
      );
    }

    // id_token 从 Google 令牌端点直接获取（服务端到服务端 HTTPS），解码后验证关键字段
    const googleUser = jwt.decode(idToken);
    if (!googleUser) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '解析 Google 身份凭证失败',
        400
      );
    }

    // 验证签发者
    if (
      googleUser.iss !== 'https://accounts.google.com' &&
      googleUser.iss !== 'accounts.google.com'
    ) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'Google 身份凭证签发者无效',
        400
      );
    }

    // 验证受众
    if (googleUser.aud !== config.clientId) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'Google 身份凭证受众无效',
        400
      );
    }

    // 验证过期时间（防御 exp 缺失绕过）
    const now = Math.floor(Date.now() / 1000);
    if (typeof googleUser.exp !== 'number' || googleUser.exp < now) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'Google 身份凭证已过期',
        400
      );
    }

    // 验证 OIDC nonce（防 ID Token 重放）
    if (nonce && googleUser.nonce !== nonce) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        'Google 身份凭证校验失败',
        400,
        { reason: 'nonce_mismatch' }
      );
    }

    return {
      identityProvider: this.name,
      profile: normalizeOAuthProfile('google', {
        id: googleUser.sub,
        email: googleUser.email,
        email_verified: googleUser.email_verified,
        name: googleUser.name,
        picture: googleUser.picture,
      }),
      providerAccountId: googleUser.sub,
      providerDisplayName: googleUser.email || googleUser.name || null,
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
