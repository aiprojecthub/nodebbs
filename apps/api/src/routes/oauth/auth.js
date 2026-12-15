/**
 * 统一 OAuth / OIDC 认证路由
 *
 * 通过参数化 :provider 路由和 Provider 元数据（callbackMode）承接全部内置与自定义平台：
 * - frontend_code     : GitHub / Google / 微信开放平台 / 微信公众号 / 自定义 OIDC / 自定义 OAuth 2.0
 * - backend_form_post : Apple（同时承接登录、关联与取消授权，通过 60 秒一次性 ticket 回跳前端 /oauth/exchange 核验同源绑定 Cookie）
 * - direct_code       : 微信小程序（前端 wx.login 直接传 code，同时保留 /wechat_miniprogram/login 兼容别名）
 */
import {
  handleOAuthLogin,
  isLinkState,
  createOAuthTicket,
} from '../../services/oauthService.js';
import { getFrontendOrigin } from '../../utils/http-helpers.js';
import {
  OAuthError,
  OAuthErrorCode,
  sendOAuthError,
} from '../../plugins/oauth/errors.js';
import {
  createOAuthTx,
  consumeOAuthTx,
  tryConsumeOAuthTx,
  txCookieName,
  getTxCookieOptions,
  getTxClearCookieOptions,
} from '../../plugins/oauth/txStore.js';

const OAUTH_RATE_LIMIT = {
  max: 30,
  timeWindow: '1 minute',
};

/**
 * 构造安全的跨站回调前端重定向地址
 * 当 frontendOrigin 缺失时回退站内相对路径，避免 new URL('//...') 抛出异常
 */
function buildCallbackRedirectUrl(frontendOrigin, providerName, query) {
  const search = new URLSearchParams(query).toString();
  const path = `/auth/${encodeURIComponent(providerName)}/callback?${search}`;
  if (frontendOrigin && /^https?:\/\//i.test(frontendOrigin)) {
    return `${frontendOrigin.replace(/\/$/, '')}${path}`;
  }
  return path;
}

/**
 * 统一处理 direct_code 登录（如微信小程序 wx.login）
 */
async function handleDirectCodeLogin(fastify, request, reply, providerName) {
  const { code, userInfo } = request.body || {};
  if (!code) {
    return reply.code(400).send({ error: '缺少授权码 code' });
  }

  const providerConfig = await fastify.oauth.getProviderConfig(providerName);
  if (!providerConfig || !providerConfig.isEnabled) {
    return reply.code(400).send({ error: '该登录方式未启用' });
  }

  const provider = await fastify.oauth.getProviderForConfig(providerConfig);
  if (provider.metadata.callbackMode !== 'direct_code') {
    return reply.code(400).send({ error: '该登录方式不支持直连 code 登录' });
  }

  const { identityProvider, profile, providerAccountId, providerDisplayName, tokenData } =
    await provider.handleCallback(providerConfig, code, { userInfo });

  const result = await handleOAuthLogin(
    fastify,
    identityProvider || providerName,
    providerAccountId,
    profile,
    tokenData,
    { ip: request.ip, channel: providerName, providerDisplayName }
  );

  const authToken = reply.generateAuthToken({
    id: result.user.id,
  });

  return { ...result, token: authToken };
}

export default async function oauthAuthRoutes(fastify) {
  /**
   * 统一发起 OAuth 授权：GET /oauth/:provider/connect
   */
  fastify.get(
    '/:provider/connect',
    {
      config: { rateLimit: OAUTH_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '获取三方登录授权链接（支持全部内置与自定义 OIDC/OAuth2 提供商）',
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string' },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            returnUrl: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              authorizationUri: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider: providerName } = request.params;

      try {
        const providerConfig = await fastify.oauth.getProviderConfig(providerName);
        if (!providerConfig || !providerConfig.isEnabled) {
          return reply.code(400).send({ error: '该登录方式未启用' });
        }

        const provider = await fastify.oauth.getProviderForConfig(providerConfig);
        const { callbackMode, supportsPkce, supportsNonce } = provider.metadata;

        if (callbackMode === 'direct_code') {
          return reply.code(400).send({ error: '该登录方式不支持网页跳转授权' });
        }

        const validation = provider.validateConfig(providerConfig);
        if (!validation.valid) {
          return reply
            .code(400)
            .send({ error: `该登录方式配置不完整: ${validation.message}` });
        }

        const isCrossSite = callbackMode === 'backend_form_post';
        const frontendOrigin = isCrossSite ? getFrontendOrigin(request) : '';

        const { state, codeChallenge, nonce, bindingToken, cookieName } =
          await createOAuthTx(fastify.redis, {
            action: 'login',
            provider: providerName,
            returnUrl: request.query?.returnUrl,
            frontendOrigin,
            usePkce: supportsPkce,
            useNonce: supportsNonce,
          });

        const authorizationUri = await provider.getAuthorizationUrl(
          providerConfig,
          state,
          { codeChallenge, nonce }
        );

        // 统一写入 SameSite=Lax 同源绑定 Cookie（Apple 在同源 /oauth/exchange 二次核验）
        reply.setCookie(cookieName, bindingToken, getTxCookieOptions(request));

        return { authorizationUri };
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: `[OAuth] 获取 ${providerName} 授权链接失败`,
          fallbackMessage: '获取授权链接失败，请稍后重试',
          fallbackStatus: 500,
        });
      }
    }
  );

  /**
   * 统一 OAuth 回调：POST /oauth/:provider/callback
   * 根据 provider.metadata.callbackMode 自动分发处理逻辑
   */
  fastify.post(
    '/:provider/callback',
    {
      config: { rateLimit: OAUTH_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '处理三方登录回调（自动适配前端 code 回调、Apple form_post 与小程序直连）',
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          // 不将 code 设为必填：Apple 用户取消授权时会 POST { error: 'user_cancelled_authorize', state }（无 code）
          properties: {
            code: { type: 'string' },
            state: { type: 'string' },
            error: { type: 'string' },
            error_description: { type: 'string' },
            // Apple form_post 首次授权可能以 JSON 字符串传入 user
            user: { type: ['string', 'object'] },
            // 微信小程序可选用户信息
            userInfo: {
              type: 'object',
              properties: {
                nickName: { type: 'string' },
                avatarUrl: { type: 'string' },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider: providerName } = request.params;
      const { code, state, error: oauthError, user } = request.body || {};

      let providerConfig;
      let provider;
      try {
        providerConfig = await fastify.oauth.getProviderConfig(providerName);
        if (!providerConfig) {
          return reply.code(400).send({ error: '不支持的登录方式' });
        }
        provider = await fastify.oauth.getProviderForConfig(providerConfig);
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: `[OAuth] 解析提供商 ${providerName} 失败`,
          fallbackMessage: '不支持的登录方式',
        });
      }

      const { callbackMode } = provider.metadata;

      // 模式 1：小程序等直连 code 模式
      if (callbackMode === 'direct_code') {
        try {
          return await handleDirectCodeLogin(fastify, request, reply, providerName);
        } catch (error) {
          return sendOAuthError(fastify, reply, error, {
            logContext: `[OAuth] ${providerName} 直连登录失败`,
            fallbackMessage: '登录失败，请稍后重试',
          });
        }
      }

      // 模式 2：Apple 等跨站 form_post 模式（服务端重定向 + 一次性 ticket）
      if (callbackMode === 'backend_form_post') {
        const expectedAction = isLinkState(state) ? 'link' : 'login';
        let frontendOrigin = '';

        // 处理用户取消授权或第三方返回 error（无 code）
        if (oauthError || !code) {
          const canceledTx = await tryConsumeOAuthTx(fastify.redis, state);
          frontendOrigin = canceledTx?.frontendOrigin || '';
          const mappedError =
            oauthError === 'user_cancelled_authorize'
              ? 'access_denied'
              : oauthError || 'access_denied';
          const query = { error: mappedError, status: 'error' };
          if (expectedAction === 'link') {
            query.flow = 'link';
          }
          return reply.redirect(
            buildCallbackRedirectUrl(frontendOrigin, providerName, query)
          );
        }

        try {
          // 跨站 POST 期间不读取/不清除同源 SameSite=Lax 的 oauth_tx_<provider> Cookie，
          // 留待前端同源 POST /oauth/exchange 时强制核验并清除，彻底防 Login CSRF 且免疫 Safari ITP
          const tx = await consumeOAuthTx(fastify.redis, {
            state,
            provider: providerName,
            expectedAction,
            cookieToken: undefined,
            requireCookie: false,
          });
          frontendOrigin = tx.frontendOrigin || '';

          if (!providerConfig.isEnabled) {
            throw new OAuthError(
              OAuthErrorCode.PROVIDER_DISABLED,
              '该登录方式未启用',
              400
            );
          }

          const {
            identityProvider,
            profile,
            providerAccountId,
            providerDisplayName,
            tokenData,
          } = await provider.handleCallback(providerConfig, code, {
            user,
            codeVerifier: tx.codeVerifier,
            nonce: tx.nonce,
          });

          const resolvedProvider = identityProvider || providerName;

          if (expectedAction === 'link') {
            const ticket = await createOAuthTicket(
              fastify.redis,
              {
                action: 'link',
                userId: tx.userId,
                provider: resolvedProvider,
                channel: providerName,
                txState: state,
                providerAccountId,
                providerDisplayName: providerDisplayName || null,
                returnUrl: tx.returnUrl || '/profile/settings',
              },
              60
            );

            return reply.redirect(
              buildCallbackRedirectUrl(frontendOrigin, providerName, {
                ticket,
                flow: 'link',
                status: 'success',
              })
            );
          }

          const result = await handleOAuthLogin(
            fastify,
            resolvedProvider,
            providerAccountId,
            profile,
            tokenData,
            { ip: request.ip, channel: providerName, providerDisplayName }
          );

          const ticket = await createOAuthTicket(
            fastify.redis,
            {
              action: 'login',
              userId: result.user.id,
              channel: providerName,
              txState: state,
              returnUrl: tx.returnUrl || '/',
            },
            60
          );

          return reply.redirect(
            buildCallbackRedirectUrl(frontendOrigin, providerName, {
              ticket,
              status: 'success',
            })
          );
        } catch (error) {
          fastify.log.error(error, `[OAuth] ${providerName} 跨站回调处理失败`);

          const safeErrorMsg =
            error instanceof OAuthError
              ? error.message
              : expectedAction === 'link'
                ? '账号关联失败，请稍后重试'
                : '登录失败，请稍后重试';

          const query = { error: safeErrorMsg, status: 'error' };
          if (expectedAction === 'link') {
            query.flow = 'link';
          }

          return reply.redirect(
            buildCallbackRedirectUrl(frontendOrigin, providerName, query)
          );
        }
      }

      // 模式 3：标准前端 code 回调模式（GitHub / Google / 微信开放平台 & 公众号 / OIDC / OAuth2）
      if (!code) {
        return reply.code(400).send({ error: '缺少授权码 code' });
      }

      try {
        const cookieName = txCookieName(providerName);
        const tx = await consumeOAuthTx(fastify.redis, {
          state,
          provider: providerName,
          expectedAction: 'login',
          cookieToken: request.cookies[cookieName],
          requireCookie: true,
        });
        reply.clearCookie(cookieName, getTxClearCookieOptions());

        if (!providerConfig.isEnabled) {
          return reply.code(400).send({ error: '该登录方式未启用' });
        }

        const {
          identityProvider,
          profile,
          providerAccountId,
          providerDisplayName,
          tokenData,
        } = await provider.handleCallback(providerConfig, code, {
          codeVerifier: tx.codeVerifier,
          nonce: tx.nonce,
        });

        const result = await handleOAuthLogin(
          fastify,
          identityProvider || providerName,
          providerAccountId,
          profile,
          tokenData,
          { ip: request.ip, channel: providerName, providerDisplayName }
        );

        const authToken = reply.generateAuthToken({
          id: result.user.id,
        });

        return { ...result, token: authToken, returnUrl: tx.returnUrl };
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: `[OAuth] ${providerName} 回调处理失败`,
          fallbackMessage: '第三方登录失败，请稍后重试',
        });
      }
    }
  );

  /**
   * 微信小程序登录（历史路径兼容别名，等价于 POST /oauth/wechat_miniprogram/callback）
   */
  fastify.post(
    '/wechat_miniprogram/login',
    {
      config: { rateLimit: OAUTH_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '微信小程序登录',
        body: {
          type: 'object',
          required: ['code'],
          properties: {
            code: { type: 'string' },
            userInfo: {
              type: 'object',
              description: '小程序获取的用户信息（可选）',
              properties: {
                nickName: { type: 'string' },
                avatarUrl: { type: 'string' },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await handleDirectCodeLogin(
          fastify,
          request,
          reply,
          'wechat_miniprogram'
        );
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: '[OAuth] 微信小程序登录失败',
          fallbackMessage: '微信小程序登录失败，请稍后重试',
        });
      }
    }
  );
}
