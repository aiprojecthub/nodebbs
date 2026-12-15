/**
 * Apple OAuth 提供商
 */
import jwt from 'jsonwebtoken';
import { BaseOAuthProvider } from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

/**
 * 生成 Apple Client Secret (JWT)
 */
function generateAppleClientSecret(clientId, teamId, keyId, privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 15777000; // 6个月

  return jwt.sign(
    {
      iss: teamId,
      iat: now,
      exp: exp,
      aud: 'https://appleid.apple.com',
      sub: clientId,
    },
    privateKey,
    {
      algorithm: 'ES256',
      header: {
        kid: keyId,
        typ: undefined,
      },
    }
  );
}

/**
 * 验证 Apple ID Token
 */
async function verifyAppleIdToken(idToken, clientId, expectedNonce) {
  const decoded = jwt.decode(idToken);

  if (!decoded) {
    throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, '无效的 Apple 身份凭证', 400);
  }

  if (decoded.iss !== 'https://appleid.apple.com') {
    throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, 'Apple 身份凭证签发者无效', 400);
  }

  if (decoded.aud !== clientId) {
    throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, 'Apple 身份凭证受众无效', 400);
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof decoded.exp !== 'number' || decoded.exp < now) {
    throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, 'Apple 身份凭证已过期', 400);
  }

  if (expectedNonce && decoded.nonce !== expectedNonce) {
    throw new OAuthError(
      OAuthErrorCode.USER_INFO_FAILED,
      'Apple 身份凭证校验失败',
      400,
      { reason: 'nonce_mismatch' }
    );
  }

  return decoded;
}

export class AppleProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'apple',
    defaultDisplayName: 'Apple',
    description: 'Sign in with Apple（使用 .p8 私钥签发 ES256 Client Secret）',
    supportedClients: ['web'],
    callbackMode: 'backend_form_post',
    supportsPkce: false,
    supportsNonce: true,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    clientIdLabel: 'Service ID (Client ID)',
    clientSecretLabel: 'Private Key (.p8 Content)',
    clientSecretInputType: 'textarea',
    defaultScope: ['name', 'email'],
    configFields: [
      {
        key: 'teamId',
        label: 'Team ID',
        type: 'text',
        required: true,
        placeholder: 'App ID Prefix (e.g. A1B2C3D4E5)',
      },
      {
        key: 'keyId',
        label: 'Key ID',
        type: 'text',
        required: true,
        placeholder: 'Key ID (e.g. ABC1234567)',
      },
    ],
  };

  constructor() {
    super();
  }

  async getAuthorizationUrl(config, state, { nonce } = {}) {
    const scope = this.parseScope(config.scope, ['name', 'email']);

    if (!config.callbackUrl) {
      throw new OAuthError(OAuthErrorCode.INVALID_CONFIG, 'Apple OAuth 需要配置回调 URL', 400);
    }

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      scope: scope.join(' '),
      state,
      // 后端统一通过 /auth/token 换取 id_token，前通道仅请求 code，避免无 nonce 的 id_token 暴露
      response_type: 'code',
      response_mode: 'form_post',
    });

    if (nonce) {
      params.set('nonce', nonce);
    }

    return `https://appleid.apple.com/auth/authorize?${params.toString()}`;
  }

  validateConfig(config) {
    const base = super.validateConfig(config);
    if (!base.valid) return base;

    const additional = this.parseAdditionalConfig(config.additionalConfig);
    if (!additional.teamId) {
      return { valid: false, message: '缺少 Team ID' };
    }
    if (!additional.keyId) {
      return { valid: false, message: '缺少 Key ID' };
    }
    return { valid: true };
  }

  async testConfig(config) {
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      return { success: false, message: validation.message };
    }

    const additional = this.parseAdditionalConfig(config.additionalConfig);
    try {
      // 真实试签 ES256 Client Secret，校验 .p8 私钥格式合法性
      generateAppleClientSecret(
        config.clientId,
        additional.teamId,
        additional.keyId,
        config.clientSecret
      );
      return { success: true, message: 'Apple 配置及 .p8 私钥签名验证通过' };
    } catch (error) {
      return {
        success: false,
        message: `Apple 私钥格式无效，无法完成 ES256 签名: ${error.message}`,
      };
    }
  }

  async handleCallback(config, code, extra = {}) {
    const { user: appleUserRaw, nonce } = extra;

    // 解析 Apple 用户信息（仅首次授权时 Apple form_post 会以 JSON 字符串传入）
    let appleUserWrap = null;
    if (appleUserRaw) {
      try {
        appleUserWrap = typeof appleUserRaw === 'string' ? JSON.parse(appleUserRaw) : appleUserRaw;
      } catch {
        // ignore parse error
      }
    }

    const additionalConfig = this.parseAdditionalConfig(config.additionalConfig);
    const { teamId, keyId } = additionalConfig;

    if (!config.clientId || !config.clientSecret || !teamId || !keyId) {
      throw new OAuthError(
        OAuthErrorCode.INVALID_CONFIG,
        'Apple OAuth 配置不完整',
        400
      );
    }

    // 生成 Client Secret
    const clientSecret = generateAppleClientSecret(
      config.clientId,
      teamId,
      keyId,
      config.clientSecret
    );

    // 获取 Token
    const tokenResponse = await this.fetch(
      'https://appleid.apple.com/auth/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: config.callbackUrl,
          grant_type: 'authorization_code',
        }),
      }
    );

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'Apple 授权验证失败，请重试',
        400,
        { status: tokenResponse.status, body: errorText }
      );
    }

    const token = await tokenResponse.json();

    if (token.error) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        'Apple 授权码无效或已过期，请重试',
        400,
        { error: token.error, description: token.error_description }
      );
    }

    const idToken = token.id_token;
    if (!idToken) {
      throw new OAuthError(OAuthErrorCode.USER_INFO_FAILED, '未收到 Apple 身份凭证', 400);
    }

    const payload = await verifyAppleIdToken(idToken, config.clientId, nonce);

    // 提取用户名
    let fullName = null;
    if (appleUserWrap?.name) {
      const { firstName, lastName } = appleUserWrap.name;
      if (firstName && lastName) {
        fullName = `${firstName} ${lastName}`;
      } else {
        fullName = firstName || lastName || null;
      }
    }

    const profileData = {
      ...payload,
      name: fullName,
    };

    return {
      identityProvider: this.name,
      profile: normalizeOAuthProfile('apple', profileData),
      providerAccountId: payload.sub,
      providerDisplayName: payload.email || fullName || null,
      tokenData: {
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresAt: token.expires_in
          ? new Date(Date.now() + token.expires_in * 1000)
          : null,
        tokenType: token.token_type,
        idToken,
      },
    };
  }
}
