/**
 * 三方账号「关联 / 解绑」路由
 *
 * 与登录流程的关系：
 * - 统一使用 Redis 事务状态机（txStore）记录 action='link'、userId、PKCE、nonce 与同源绑定 Cookie，
 *   结构性隔离登录态与关联态：关联 state 无法用于登录回调，反之亦然。
 * - 是否支持关联完全由驱动元数据 provider.metadata.supportsLink 动态决定，无需硬编码白名单，
 *   自定义 OIDC / OAuth 2.0 平台天然支持关联与解绑。
 * - Apple 等 backend_form_post 平台：/link/connect 写入 Redis tx 与同源 Cookie 后，跨站回调签发 60 秒
 *   一次性 ticket，最终由前端同源 POST /oauth/exchange 核验绑定 Cookie 与登录态后落库。
 */
import db from '../../db/index.js';
import { accounts, users } from '../../db/schema.js';
import { and, eq, inArray } from 'drizzle-orm';
import {
  isWechatChannel,
  linkOAuthAccountForUser,
  unlinkOAuthAccount,
  writeOAuthOplog,
} from '../../services/oauthService.js';
import { sendOAuthError } from '../../plugins/oauth/errors.js';
import {
  createOAuthTx,
  consumeOAuthTx,
  txCookieName,
  getTxCookieOptions,
  getTxClearCookieOptions,
} from '../../plugins/oauth/txStore.js';
import { getFrontendOrigin } from '../../utils/http-helpers.js';

const LINK_RATE_LIMIT = {
  max: 30,
  timeWindow: '1 minute',
};

export default async function oauthLinkRoutes(fastify) {
  /**
   * 发起关联：返回授权链接
   */
  fastify.get(
    '/:provider/link/connect',
    {
      preHandler: [fastify.authenticate],
      config: { rateLimit: LINK_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '获取三方账号关联授权链接（需登录）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string' },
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
      const userId = request.user.id;

      try {
        const providerConfig = await fastify.oauth.getProviderConfig(providerName);
        if (!providerConfig || !providerConfig.isEnabled) {
          return reply.code(400).send({ error: '该平台未启用' });
        }

        const provider = await fastify.oauth.getProviderForConfig(providerConfig);
        const { supportsLink, callbackMode, supportsPkce, supportsNonce } =
          provider.metadata;

        if (!supportsLink || callbackMode === 'direct_code') {
          return reply.code(400).send({ error: '该平台暂不支持关联' });
        }

        const validation = provider.validateConfig(providerConfig);
        if (!validation.valid) {
          return reply
            .code(400)
            .send({ error: `该平台配置不完整: ${validation.message}` });
        }

        // 提前拦截：已关联同平台（含统一微信域 'wechat'）时不必跳一圈授权再失败
        const checkProviders = isWechatChannel(providerName)
          ? [providerName, 'wechat']
          : [providerName];
        const [existing] = await db
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, userId),
              inArray(accounts.provider, checkProviders)
            )
          )
          .limit(1);

        if (existing) {
          return reply.code(409).send({
            error: '已关联该平台账号，请先解绑后再关联新账号',
            code: 'PROVIDER_ALREADY_LINKED',
          });
        }

        const isCrossSiteCallback = callbackMode === 'backend_form_post';
        const { state, codeChallenge, nonce, bindingToken, cookieName } =
          await createOAuthTx(fastify.redis, {
            action: 'link',
            provider: providerName,
            userId,
            returnUrl: '/profile/settings',
            frontendOrigin: isCrossSiteCallback ? getFrontendOrigin(request) : '',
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
          logContext: '[OAuth] 发起账号关联失败',
          fallbackMessage: '操作失败，请稍后重试',
        });
      }
    }
  );

  /**
   * 关联回调：用 code 换取三方身份并写入 accounts（前端 code 回调模式）
   */
  fastify.post(
    '/:provider/link/callback',
    {
      preHandler: [fastify.authenticate],
      // 账号安全类操作：被封禁用户仍可管理自己的登录方式
      config: { skipBanCheck: true, rateLimit: LINK_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '三方账号关联回调（需登录）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          required: ['code'],
          properties: {
            code: { type: 'string' },
            state: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              account: {
                type: 'object',
                properties: {
                  id: { type: 'number' },
                  provider: { type: 'string' },
                  createdAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider: providerName } = request.params;
      const { code, state } = request.body;
      const userId = request.user.id;

      try {
        const providerConfig = await fastify.oauth.getProviderConfig(providerName);
        if (!providerConfig || !providerConfig.isEnabled) {
          return reply.code(400).send({ error: '该平台未启用' });
        }

        const provider = await fastify.oauth.getProviderForConfig(providerConfig);
        if (!provider.metadata.supportsLink) {
          return reply.code(400).send({ error: '该平台暂不支持关联' });
        }

        const cookieName = txCookieName(providerName);
        const tx = await consumeOAuthTx(fastify.redis, {
          state,
          provider: providerName,
          expectedAction: 'link',
          cookieToken: request.cookies[cookieName],
          requireCookie: true,
        });
        reply.clearCookie(cookieName, getTxClearCookieOptions());

        if (tx.userId && tx.userId !== userId) {
          return reply
            .code(403)
            .send({ error: '当前登录账号与发起关联的账号不一致，请重新发起关联' });
        }

        const {
          identityProvider,
          providerAccountId,
          providerDisplayName,
          tokenData,
        } = await provider.handleCallback(providerConfig, code, {
          codeVerifier: tx.codeVerifier,
          nonce: tx.nonce,
        });
        const resolvedProvider = identityProvider || providerName;

        const { account, alreadyLinked } = await linkOAuthAccountForUser({
          userId,
          provider: resolvedProvider,
          providerAccountId,
          channel: providerName,
          providerDisplayName,
          tokenData,
        });

        if (!alreadyLinked) {
          await writeOAuthOplog(fastify, {
            action: 'oauth_link',
            targetType: 'user',
            targetId: userId,
            moderatorId: userId,
            newStatus: resolvedProvider,
            metadata: { provider: resolvedProvider, channel: providerName },
            ip: request.ip,
            targetLabel: request.user.username,
          });

          fastify.log.info(
            `[OAuth] 用户 ${userId} 关联了 ${resolvedProvider} 账号 (通道: ${providerName})`
          );
        }

        return {
          message: alreadyLinked ? '该账号已关联' : '关联成功',
          account: {
            id: account.id,
            provider: account.provider,
            createdAt: account.createdAt,
          },
        };
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: '[OAuth] 账号关联失败',
          fallbackMessage: '操作失败，请稍后重试',
        });
      }
    }
  );

  /**
   * 解除关联
   *
   * 用 POST 而非 DELETE：apiClient.delete 会把参数拼进 query string，
   * 密码不能出现在 URL 里（会进访问日志）。
   */
  fastify.post(
    '/unlink/:provider',
    {
      preHandler: [fastify.authenticate],
      // 刻意不加 skipBanCheck：解绑会「释放」三方身份，配合换邮箱即可用同一个
      // GitHub/微信身份注册新号，构成封禁规避。关联（link）不释放任何东西，故放行。
      config: { rateLimit: LINK_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '解除三方账号关联',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          properties: {
            password: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider: providerName } = request.params;
      const { password } = request.body || {};
      const userId = request.user.id;

      try {
        const [user] = await db
          .select({
            username: users.username,
            passwordHash: users.passwordHash,
          })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);

        if (!user) {
          return reply.code(404).send({ error: '用户不存在' });
        }

        // 无密码用户（纯三方注册）自动跳过验证，否则无从解绑
        const requiresPassword = await fastify.settings.get(
          'oauth_unlink_requires_password',
          true
        );

        if (requiresPassword && user.passwordHash) {
          if (!password) {
            return reply.code(400).send({ error: '请提供当前密码' });
          }
          const isValidPassword = await fastify.verifyPassword(
            password,
            user.passwordHash
          );
          if (!isValidPassword) {
            return reply.code(400).send({ error: '当前密码不正确' });
          }
        }

        await unlinkOAuthAccount(userId, providerName);

        await writeOAuthOplog(fastify, {
          action: 'oauth_unlink',
          targetType: 'user',
          targetId: userId,
          moderatorId: userId,
          previousStatus: providerName,
          metadata: { provider: providerName },
          ip: request.ip,
          targetLabel: user.username,
        });

        fastify.log.info(`[OAuth] 用户 ${userId} 解绑了 ${providerName} 账号`);

        return { message: '已解除关联' };
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: '[OAuth] 账号解绑失败',
          fallbackMessage: '操作失败，请稍后重试',
        });
      }
    }
  );
}
