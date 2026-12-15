/**
 * 微信 OAuth 提供商（开放平台、公众号、小程序）
 *
 * 身份归属规则：
 * - 当微信返回 unionid（已在微信开放平台绑定同主体应用）时，identityProvider 统一归一化为 'wechat'，
 *   实现 PC 扫码、微信 H5 与小程序三端账号互通。
 * - 若未返回 unionid，则回退为具体通道名（wechat_open / wechat_mp / wechat_miniprogram）+ openid。
 */
import { BaseOAuthProvider } from './base.js';
import { normalizeOAuthProfile } from './normalize.js';
import { OAuthError, OAuthErrorCode } from '../errors.js';

/**
 * 微信网页授权通用回调（开放平台 & 公众号共用）
 * 注意：微信 API 要求 secret 通过查询参数传递（这是微信的 API 设计规范），
 * 因此必须使用 URLSearchParams 编码，且绝不可将完整 URL 暴露给客户端。
 */
async function wechatWebHandleCallback(provider, config, code) {
  const tokenParams = new URLSearchParams({
    appid: config.clientId,
    secret: config.clientSecret,
    code,
    grant_type: 'authorization_code',
  });
  const tokenUrl = `https://api.weixin.qq.com/sns/oauth2/access_token?${tokenParams.toString()}`;
  const tokenResponse = await provider.fetch(tokenUrl);
  const tokenData = await tokenResponse.json();

  if (tokenData.errcode) {
    throw new OAuthError(
      OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
      '微信授权验证失败，请重试',
      400,
      { errcode: tokenData.errcode, errmsg: tokenData.errmsg }
    );
  }

  const userInfoParams = new URLSearchParams({
    access_token: tokenData.access_token,
    openid: tokenData.openid,
    lang: 'zh_CN',
  });
  const userInfoUrl = `https://api.weixin.qq.com/sns/userinfo?${userInfoParams.toString()}`;
  const userInfoResponse = await provider.fetch(userInfoUrl);
  const wechatUser = await userInfoResponse.json();

  if (wechatUser.errcode) {
    throw new OAuthError(
      OAuthErrorCode.USER_INFO_FAILED,
      '获取微信用户信息失败',
      400,
      { errcode: wechatUser.errcode, errmsg: wechatUser.errmsg }
    );
  }

  const unionid = wechatUser.unionid || tokenData.unionid || null;
  const openid = wechatUser.openid || tokenData.openid;

  return {
    identityProvider: unionid ? 'wechat' : provider.name,
    profile: normalizeOAuthProfile('wechat', { ...wechatUser, unionid, openid }),
    providerAccountId: unionid || openid,
    providerDisplayName: wechatUser.nickname || null,
    tokenData: {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: tokenData.expires_in
        ? new Date(Date.now() + tokenData.expires_in * 1000)
        : null,
      scope: tokenData.scope,
    },
  };
}

/**
 * 微信开放平台（Web 扫码登录）
 */
export class WechatOpenProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'wechat_open',
    defaultDisplayName: '微信扫码',
    description: '微信开放平台网站应用扫码登录（绑定开放平台后与公众号、小程序共享 UnionID）',
    supportedClients: ['web'],
    callbackMode: 'frontend_code',
    supportsPkce: false,
    supportsNonce: false,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    clientIdLabel: 'AppID',
    clientSecretLabel: 'AppSecret',
    defaultScope: ['snsapi_login'],
    configFields: [],
  };

  constructor() {
    super();
  }

  async getAuthorizationUrl(config, state) {
    const params = new URLSearchParams({
      appid: config.clientId,
      redirect_uri: config.callbackUrl,
      response_type: 'code',
      scope: 'snsapi_login',
      state,
    });

    return `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}#wechat_redirect`;
  }

  async handleCallback(config, code) {
    return wechatWebHandleCallback(this, config, code);
  }
}

/**
 * 微信公众号（H5 网页授权）
 */
export class WechatMpProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'wechat_mp',
    defaultDisplayName: '微信公众号',
    description: '微信公众号 H5 网页授权（仅在微信内置浏览器展示）',
    supportedClients: ['wechat_h5'],
    callbackMode: 'frontend_code',
    supportsPkce: false,
    supportsNonce: false,
    supportsLink: true,
    requiresCallbackUrl: true,
    requiresScope: true,
    clientIdLabel: 'AppID',
    clientSecretLabel: 'AppSecret',
    defaultScope: ['snsapi_userinfo'],
    configFields: [],
  };

  constructor() {
    super();
  }

  async getAuthorizationUrl(config, state) {
    const params = new URLSearchParams({
      appid: config.clientId,
      redirect_uri: config.callbackUrl,
      response_type: 'code',
      scope: 'snsapi_userinfo',
      state,
    });

    return `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`;
  }

  async handleCallback(config, code) {
    return wechatWebHandleCallback(this, config, code);
  }
}

/**
 * 微信小程序登录
 */
export class WechatMiniprogramProvider extends BaseOAuthProvider {
  static metadata = {
    type: 'wechat_miniprogram',
    defaultDisplayName: '微信小程序',
    description: '微信小程序 wx.login 凭证登录（不在 Web 端展示）',
    supportedClients: ['miniprogram'],
    callbackMode: 'direct_code',
    supportsPkce: false,
    supportsNonce: false,
    supportsLink: false,
    requiresCallbackUrl: false,
    requiresScope: false,
    clientIdLabel: 'AppID',
    clientSecretLabel: 'AppSecret',
    defaultScope: [],
    configFields: [],
  };

  constructor() {
    super();
  }

  /**
   * 小程序不需要授权 URL（前端直接调用 wx.login）
   */
  async getAuthorizationUrl() {
    throw new OAuthError(
      OAuthErrorCode.UNSUPPORTED_PROVIDER,
      '微信小程序不支持授权 URL，请使用前端 wx.login 获取 code',
      400
    );
  }

  async handleCallback(config, code, extra = {}) {
    const { userInfo } = extra;

    const sessionParams = new URLSearchParams({
      appid: config.clientId,
      secret: config.clientSecret,
      js_code: code,
      grant_type: 'authorization_code',
    });
    const sessionUrl = `https://api.weixin.qq.com/sns/jscode2session?${sessionParams.toString()}`;
    const sessionResponse = await this.fetch(sessionUrl);
    const sessionData = await sessionResponse.json();

    if (sessionData.errcode) {
      throw new OAuthError(
        OAuthErrorCode.TOKEN_EXCHANGE_FAILED,
        '微信小程序登录验证失败，请重试',
        400,
        { errcode: sessionData.errcode, errmsg: sessionData.errmsg }
      );
    }

    const wechatProfile = {
      openid: sessionData.openid,
      unionid: sessionData.unionid,
      nickname: userInfo?.nickName || null,
      headimgurl: userInfo?.avatarUrl || null,
    };

    return {
      identityProvider: sessionData.unionid ? 'wechat' : this.name,
      profile: normalizeOAuthProfile('wechat', wechatProfile),
      providerAccountId: sessionData.unionid || sessionData.openid,
      providerDisplayName: userInfo?.nickName || null,
      tokenData: {
        accessToken: null,
        refreshToken: null,
        expiresAt: null,
      },
    };
  }
}
