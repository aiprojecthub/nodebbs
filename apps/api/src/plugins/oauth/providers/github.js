/**
 * GitHub OAuth 提供商
 */
import { BaseOAuthProvider } from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

export class GitHubProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'github',
    defaultDisplayName: 'GitHub',
    description: 'GitHub OAuth App 登录',
    supportedClients: ['web'],
    callbackMode: 'frontend_code',
    supportsPkce: true,
    supportsNonce: false,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    defaultScope: ['user:email', 'read:user'],
    configFields: [],
  };

  constructor() {
    super();
  }

  async getAuthorizationUrl(config, state, { codeChallenge } = {}) {
    const scope = this.parseScope(config.scope, ['user:email', 'read:user']);

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      scope: scope.join(' '),
      state,
    });

    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  async handleCallback(config, code, { codeVerifier } = {}) {
    const tokenPayload = {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.callbackUrl,
    };
    if (codeVerifier) {
      tokenPayload.code_verifier = codeVerifier;
    }

    // 用 code 换取 access_token
    const tokenResponse = await this.fetch(
      'https://github.com/login/oauth/access_token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(tokenPayload),
      }
    );

    if (!tokenResponse.ok) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'GitHub 授权验证失败，请重试',
        400,
        { status: tokenResponse.status }
      );
    }

    const token = await tokenResponse.json();

    if (token.error) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'GitHub 授权码无效或已过期，请重试',
        400,
        { error: token.error, description: token.error_description }
      );
    }

    // 获取用户信息
    const userInfoResponse = await this.fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'User-Agent': 'NodeBBS-OAuth-Client',
      },
    });

    if (!userInfoResponse.ok) {
      throw new OAuthError(
        OAuthErrorCode.USER_INFO_FAILED,
        '获取 GitHub 用户信息失败',
        400,
        { status: userInfoResponse.status }
      );
    }

    const githubUser = await userInfoResponse.json();

    // 始终查询 /user/emails 核验邮箱验证状态：
    // /user 返回的公开 email 不保证已验证，不能直接信任其用于邮箱合并。
    githubUser.email_verified = false;
    const emailResponse = await this.fetch(
      'https://api.github.com/user/emails',
      {
        headers: {
          Authorization: `Bearer ${token.access_token}`,
          'User-Agent': 'NodeBBS-OAuth-Client',
        },
      }
    );

    if (emailResponse.ok) {
      const emails = await emailResponse.json();
      if (Array.isArray(emails)) {
        const primaryVerified = emails.find((e) => e.primary && e.verified);
        if (primaryVerified) {
          githubUser.email = primaryVerified.email;
          githubUser.email_verified = true;
        } else if (githubUser.email) {
          const matchedVerified = emails.some(
            (e) =>
              e.verified &&
              typeof e.email === 'string' &&
              e.email.toLowerCase() === githubUser.email.toLowerCase()
          );
          githubUser.email_verified = matchedVerified;
        }
      }
    }

    return {
      identityProvider: this.name,
      profile: normalizeOAuthProfile('github', githubUser),
      providerAccountId: githubUser.id.toString(),
      providerDisplayName: githubUser.login
        ? `@${githubUser.login}`
        : githubUser.email || null,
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
