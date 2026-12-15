/**
 * OAuth 认证路由主入口
 *
 * 目录结构：
 * - index.js   # 主入口：配置 CRUD（含自定义 OIDC/OAuth2）、真实连通性测试、账号概览、票据交换
 * - auth.js    # 统一认证流（/:provider/connect、/:provider/callback、小程序兼容别名）
 * - link.js    # 统一账号关联/解绑流（/:provider/link/connect、/:provider/link/callback、/unlink/:provider）
 */
import { oauthProviders, users } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  getUserAccounts,
  getLoginMethods,
  consumeOAuthTicket,
  linkOAuthAccountForUser,
  writeOAuthOplog,
} from '../../services/oauthService.js';
import { OAuthErrorCode, sendOAuthError } from '../../plugins/oauth/errors.js';
import {
  encryptSecret,
  isEncryptedSecret,
  maskSecret,
} from '../../utils/secretCrypto.js';
import {
  txCookieName,
  verifyTxBinding,
  getTxClearCookieOptions,
} from '../../plugins/oauth/txStore.js';

import authRoutes from './auth.js';
import linkRoutes from './link.js';

const EXCHANGE_RATE_LIMIT = {
  max: 30,
  timeWindow: '1 minute',
};

// 保留路径/命名空间关键字，禁止用作自定义提供商 slug
const RESERVED_PROVIDER_SLUGS = new Set([
  'providers',
  'accounts',
  'exchange',
  'unlink',
  'link',
  'wechat',
  'custom',
  'default',
]);

/**
 * 脱敏序列化管理员可见的 OAuth 提供商配置（附带驱动元数据）
 * 绝不下发明文 clientSecret，仅返回配置状态与脱敏掩码。
 */
function serializeAdminProvider(row, metadata) {
  return {
    id: row.id,
    provider: row.provider,
    type: metadata?.type || row.type || row.provider,
    isBuiltin: row.isBuiltin !== false,
    isEnabled: row.isEnabled,
    clientId: row.clientId,
    clientSecret: null,
    hasClientSecret: Boolean(row.clientSecret),
    clientSecretMask: maskSecret(row.clientSecret, {
      isPrivateKey: metadata?.clientSecretInputType === 'textarea',
    }),
    callbackUrl: row.callbackUrl,
    scope: row.scope,
    additionalConfig: row.additionalConfig,
    displayName: row.displayName,
    iconUrl: row.iconUrl || null,
    displayOrder: row.displayOrder,
    metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * OAuth 认证路由
 */
export default async function oauthRoutes(fastify) {
  const db = fastify.db;

  // ============= OAuth 配置管理（固定路径优先注册，避免被 /:provider 匹配）=============

  /**
   * 获取已启用的 OAuth 提供商（公开）
   *
   * 永远只返回已启用的提供商及元数据能力标识，不含敏感信息。
   * 前端据此按终端环境（Web / 微信 H5）自动过滤展示，无需硬编码平台列表。
   */
  fastify.get(
    '/providers',
    {
      schema: {
        tags: ['oauth'],
        description: '获取已启用的 OAuth 提供商（公开，含元数据能力）',
      },
    },
    async (request, reply) => {
      try {
        const rows = await db
          .select({
            provider: oauthProviders.provider,
            type: oauthProviders.type,
            isEnabled: oauthProviders.isEnabled,
            displayName: oauthProviders.displayName,
            iconUrl: oauthProviders.iconUrl,
            displayOrder: oauthProviders.displayOrder,
          })
          .from(oauthProviders)
          .where(eq(oauthProviders.isEnabled, true))
          .orderBy(oauthProviders.displayOrder);

        const items = await Promise.all(
          rows.map(async (row) => {
            let meta = null;
            try {
              meta = await fastify.oauth.getDriverMetadata(row);
            } catch {
              // 未知驱动降级跳过元数据异常
            }
            return {
              provider: row.provider,
              type: meta?.type || row.type || row.provider,
              isEnabled: row.isEnabled,
              displayName: row.displayName || meta?.defaultDisplayName || row.provider,
              iconUrl: row.iconUrl || null,
              displayOrder: row.displayOrder,
              supportedClients: meta?.supportedClients || ['web'],
              callbackMode: meta?.callbackMode || 'frontend_code',
              supportsLink: meta?.supportsLink !== false,
            };
          })
        );

        return { items };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 获取已启用提供商失败');
        return reply.code(500).send({ error: '获取 OAuth 配置失败' });
      }
    }
  );

  /**
   * 获取所有 OAuth 提供商配置与可创建的自定义驱动元数据（管理员，密钥已脱敏）
   */
  fastify.get(
    '/providers/all',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['oauth'],
        description: '获取所有 OAuth 提供商配置（管理员）',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      try {
        const [rows, customTypes] = await Promise.all([
          db.select().from(oauthProviders).orderBy(oauthProviders.displayOrder),
          fastify.oauth.getCustomDriverMetadataList(),
        ]);

        const items = await Promise.all(
          rows.map(async (row) => {
            let meta = null;
            try {
              meta = await fastify.oauth.getDriverMetadata(row);
            } catch {
              meta = null;
            }
            return serializeAdminProvider(row, meta);
          })
        );

        return { items, customTypes };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 获取全部提供商配置失败');
        return reply.code(500).send({ error: '获取 OAuth 配置失败' });
      }
    }
  );

  /**
   * 创建自定义 OAuth / OIDC 提供商（管理员）
   */
  fastify.post(
    '/providers',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['oauth'],
        description: '创建自定义 OIDC / OAuth 2.0 提供商（管理员）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['provider', 'type', 'displayName'],
          properties: {
            provider: { type: 'string', minLength: 2, maxLength: 50 },
            type: { type: 'string', minLength: 1, maxLength: 50 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
            iconUrl: { type: ['string', 'null'], maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const slug = request.body.provider.trim().toLowerCase();
      const { type, displayName, iconUrl } = request.body;

      if (!/^[a-z0-9]+([_-][a-z0-9]+)*$/.test(slug)) {
        return reply.code(400).send({
          error: '标识只能包含小写字母、数字、连字符和下划线，且须以字母或数字开头结尾',
        });
      }

      if (RESERVED_PROVIDER_SLUGS.has(slug)) {
        return reply.code(400).send({ error: `不能使用保留标识 "${slug}"` });
      }

      if (!fastify.oauth.CUSTOM_PROVIDER_TYPES.includes(type)) {
        return reply.code(400).send({
          error: `不支持的自定义驱动类型: ${type}，可选: ${fastify.oauth.CUSTOM_PROVIDER_TYPES.join(', ')}`,
        });
      }

      try {
        const [existing] = await db
          .select({ id: oauthProviders.id })
          .from(oauthProviders)
          .where(eq(oauthProviders.provider, slug))
          .limit(1);

        if (existing) {
          return reply.code(409).send({ error: `提供商标识 "${slug}" 已存在` });
        }

        const [allProviders, meta] = await Promise.all([
          db.select({ displayOrder: oauthProviders.displayOrder }).from(oauthProviders),
          fastify.oauth.getDriverMetadata(type),
        ]);
        const maxOrder =
          allProviders.length > 0
            ? Math.max(...allProviders.map((p) => p.displayOrder || 0))
            : 0;

        const [created] = await db
          .insert(oauthProviders)
          .values({
            provider: slug,
            type,
            isBuiltin: false,
            isEnabled: false,
            displayName: displayName.trim(),
            iconUrl: iconUrl?.trim() || null,
            displayOrder: maxOrder + 1,
            scope:
              meta.defaultScope?.length > 0
                ? JSON.stringify(meta.defaultScope)
                : null,
            additionalConfig: JSON.stringify({}),
          })
          .returning();

        fastify.log.info(`[OAuth] 创建自定义提供商: ${displayName} (${slug}, type=${type})`);

        return {
          message: '自定义 OAuth 提供商已创建',
          provider: serializeAdminProvider(created, meta),
        };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 创建自定义提供商失败');
        return reply.code(500).send({ error: '创建 OAuth 提供商失败' });
      }
    }
  );

  /**
   * 更新 OAuth 提供商配置（管理员）
   * clientSecret 留空或未传时保留原值；传入非空值时使用 AES-256-GCM 静态加密后入库。
   */
  fastify.patch(
    '/providers/:provider',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['oauth'],
        description: '更新 OAuth 提供商配置',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          properties: {
            isEnabled: { type: 'boolean' },
            clientId: { type: 'string' },
            clientSecret: { type: 'string' },
            callbackUrl: { type: 'string' },
            scope: { type: 'string' },
            additionalConfig: { type: 'string' },
            displayName: { type: 'string' },
            iconUrl: { type: ['string', 'null'] },
            displayOrder: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider } = request.params;
      const updateData = request.body || {};

      try {
        const existing = await db
          .select()
          .from(oauthProviders)
          .where(eq(oauthProviders.provider, provider))
          .limit(1);

        if (existing.length === 0) {
          return reply.code(404).send({ error: 'OAuth 提供商不存在' });
        }

        const setData = {};
        const plainFields = [
          'isEnabled',
          'clientId',
          'callbackUrl',
          'scope',
          'additionalConfig',
          'displayName',
          'iconUrl',
          'displayOrder',
        ];
        for (const field of plainFields) {
          if (updateData[field] !== undefined) {
            setData[field] =
              field === 'iconUrl' && typeof updateData[field] === 'string'
                ? updateData[field].trim() || null
                : updateData[field];
          }
        }

        // clientSecret 留空时保留原密文；若存量库中仍为历史明文则顺手升级为密文；传非空值时加密覆盖
        if (
          typeof updateData.clientSecret === 'string' &&
          updateData.clientSecret.trim() !== ''
        ) {
          setData.clientSecret = encryptSecret(updateData.clientSecret);
        } else if (
          existing[0].clientSecret &&
          !isEncryptedSecret(existing[0].clientSecret)
        ) {
          setData.clientSecret = encryptSecret(existing[0].clientSecret);
        }

        const updated =
          Object.keys(setData).length > 0
            ? await db
                .update(oauthProviders)
                .set(setData)
                .where(eq(oauthProviders.provider, provider))
                .returning()
            : existing;

        const row = updated[0];
        let meta = null;
        try {
          meta = await fastify.oauth.getDriverMetadata(row);
        } catch {
          meta = null;
        }

        await fastify.oauth.invalidateCache(
          fastify.oauth.resolveDriverType(row),
          { existingConfig: existing[0], updatedConfig: row }
        );
        fastify.log.info(`[OAuth] 提供商 ${provider} 配置已更新`);

        return {
          message: 'OAuth 配置已更新',
          provider: serializeAdminProvider(row, meta),
        };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 更新提供商配置失败');
        return reply.code(500).send({ error: '更新 OAuth 配置失败' });
      }
    }
  );

  /**
   * 删除自定义 OAuth 提供商（管理员，内置与启用中提供商不可删）
   */
  fastify.delete(
    '/providers/:provider',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['oauth'],
        description: '删除自定义 OAuth 提供商（管理员）',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider } = request.params;

      try {
        const [record] = await db
          .select()
          .from(oauthProviders)
          .where(eq(oauthProviders.provider, provider))
          .limit(1);

        if (!record) {
          return reply.code(404).send({ error: 'OAuth 提供商不存在' });
        }

        if (record.isBuiltin !== false) {
          return reply.code(400).send({ error: '内置 OAuth 提供商不可删除' });
        }

        if (record.isEnabled) {
          return reply.code(400).send({ error: '请先停用该提供商后再删除' });
        }

        await db
          .delete(oauthProviders)
          .where(eq(oauthProviders.provider, provider));

        await fastify.oauth.invalidateCache(
          fastify.oauth.resolveDriverType(record),
          { existingConfig: record }
        );
        fastify.log.info(`[OAuth] 删除自定义提供商: ${record.displayName} (${provider})`);

        return { message: 'OAuth 提供商已删除' };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 删除提供商失败');
        return reply.code(500).send({ error: '删除 OAuth 提供商失败' });
      }
    }
  );

  /**
   * 测试 OAuth 配置（管理员，支持真实连通性与私钥签名检测）
   */
  fastify.post(
    '/providers/:provider/test',
    {
      preHandler: [fastify.requirePermission('dashboard.settings')],
      schema: {
        tags: ['oauth'],
        description: '测试 OAuth 提供商配置',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { provider } = request.params;

      try {
        const providerConfig = await fastify.oauth.getProviderConfig(provider);

        if (!providerConfig) {
          return reply.code(404).send({ error: 'OAuth 提供商不存在' });
        }

        const providerInstance = await fastify.oauth.getProviderForConfig(providerConfig);
        return await providerInstance.testConfig(providerConfig);
      } catch (error) {
        fastify.log.error(error, '[OAuth] 测试提供商配置失败');
        return reply.code(500).send({ error: '测试 OAuth 配置失败' });
      }
    }
  );

  // ============= OAuth 账号管理 =============

  /**
   * 获取当前用户的关联账号概览
   * linkableProviders 由已启用提供商的驱动元数据 supportsLink 动态计算，不再硬编码。
   */
  fastify.get(
    '/accounts',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['auth'],
        description: '获取当前用户的 OAuth 关联账号及可解绑状态',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const userId = request.user.id;

      try {
        const [userAccounts, loginMethods, requiresPassword, enabledRows] =
          await Promise.all([
            getUserAccounts(userId),
            getLoginMethods(userId),
            fastify.settings.get('oauth_unlink_requires_password', true),
            db
              .select({
                provider: oauthProviders.provider,
                type: oauthProviders.type,
              })
              .from(oauthProviders)
              .where(eq(oauthProviders.isEnabled, true)),
          ]);

        // 动态计算支持关联的已启用平台列表
        const linkableProviders = [];
        for (const row of enabledRows) {
          try {
            const meta = await fastify.oauth.getDriverMetadata(row);
            if (meta.supportsLink && meta.callbackMode !== 'direct_code') {
              linkableProviders.push(row.provider);
            }
          } catch {
            // 忽略无效驱动
          }
        }

        const canUnlink =
          loginMethods.hasPassword ||
          loginMethods.hasPhoneLogin ||
          loginMethods.providers.length > 1;

        return {
          accounts: userAccounts,
          canUnlink,
          unlinkRequiresPassword: !!requiresPassword && loginMethods.hasPassword,
          linkableProviders,
          loginMethods: {
            hasPassword: loginMethods.hasPassword,
            hasPhoneLogin: loginMethods.hasPhoneLogin,
            oauthCount: loginMethods.providers.length,
          },
        };
      } catch (error) {
        fastify.log.error(error, '[OAuth] 获取关联账号失败');
        return reply.code(500).send({ error: '获取关联账号失败' });
      }
    }
  );

  /**
   * 消费一次性 OAuth 交换票据（支持登录建会话 + 跨站回调账号关联）
   */
  fastify.post(
    '/exchange',
    {
      config: { rateLimit: EXCHANGE_RATE_LIMIT },
      schema: {
        tags: ['auth'],
        description: '使用一次性 OAuth 票据完成登录或账号关联',
        body: {
          type: 'object',
          required: ['ticket'],
          properties: {
            ticket: { type: 'string', minLength: 1 },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              action: { type: 'string' },
              message: { type: 'string' },
              returnUrl: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { ticket } = request.body;
        const payload = await consumeOAuthTicket(fastify.redis, ticket);

        if (!payload || !payload.userId) {
          return reply.code(400).send({
            error: '授权凭证无效或已过期，请重新操作',
            code: OAuthErrorCode.INVALID_TICKET,
          });
        }

        // 同源绑定 Cookie 二次核验（彻底防御 Apple 等 form_post 模式的 Login/Link CSRF）
        if (payload.channel && payload.txState) {
          const cookieName = txCookieName(payload.channel);
          const cookieToken = request.cookies[cookieName];
          reply.clearCookie(cookieName, getTxClearCookieOptions());

          if (!verifyTxBinding(payload.txState, cookieToken)) {
            return reply.code(400).send({
              error: '授权请求校验失败，请在原浏览器重新发起操作',
              code: OAuthErrorCode.INVALID_STATE,
            });
          }
        }

        const action = payload.action || 'login';

        if (action === 'link') {
          let sessionUserId;
          try {
            await request.jwtVerify();
            sessionUserId = request.user?.id;
          } catch {
            return reply.code(401).send({
              error: '请先登录后再完成账号关联',
              code: OAuthErrorCode.INVALID_TICKET,
            });
          }

          if (sessionUserId !== payload.userId) {
            return reply.code(403).send({
              error: '当前登录账号与发起关联的账号不一致，请重新发起关联',
              code: OAuthErrorCode.INVALID_STATE,
            });
          }

          const [user] = await db
            .select({
              id: users.id,
              username: users.username,
              isDeleted: users.isDeleted,
            })
            .from(users)
            .where(eq(users.id, payload.userId))
            .limit(1);

          if (!user || user.isDeleted) {
            return reply.code(403).send({
              error: '该账号不可用',
              code: OAuthErrorCode.ACCOUNT_DELETED,
            });
          }

          const { alreadyLinked } = await linkOAuthAccountForUser({
            userId: user.id,
            provider: payload.provider,
            providerAccountId: payload.providerAccountId,
            channel: payload.channel || payload.provider,
            providerDisplayName: payload.providerDisplayName || null,
          });

          if (!alreadyLinked) {
            await writeOAuthOplog(fastify, {
              action: 'oauth_link',
              targetType: 'user',
              targetId: user.id,
              moderatorId: user.id,
              newStatus: payload.provider,
              metadata: {
                provider: payload.provider,
                channel: payload.channel || payload.provider,
              },
              ip: request.ip,
              targetLabel: user.username,
            });

            fastify.log.info(
              `[OAuth] 用户 ${user.id} 通过票据关联了 ${payload.provider} 账号`
            );
          }

          return {
            ok: true,
            action: 'link',
            message: alreadyLinked ? '该账号已关联' : '关联成功',
            returnUrl: payload.returnUrl || '/profile/settings',
          };
        }

        // 登录流程
        const [user] = await db
          .select({
            id: users.id,
            isDeleted: users.isDeleted,
          })
          .from(users)
          .where(eq(users.id, payload.userId))
          .limit(1);

        if (!user || user.isDeleted) {
          return reply.code(403).send({
            error: '该账号不可用',
            code: OAuthErrorCode.ACCOUNT_DELETED,
          });
        }

        reply.generateAuthToken({ id: user.id });

        return {
          ok: true,
          action: 'login',
          message: '登录成功',
          returnUrl: payload.returnUrl || '/',
        };
      } catch (error) {
        return sendOAuthError(fastify, reply, error, {
          logContext: '[OAuth] 票据换取失败',
          fallbackMessage: '验证失败，请重试',
          fallbackStatus: 500,
        });
      }
    }
  );

  // ============= 注册统一参数化认证与关联路由 =============
  await fastify.register(authRoutes);
  await fastify.register(linkRoutes);
}
