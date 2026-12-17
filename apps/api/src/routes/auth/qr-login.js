import db from '../../db/index.js';
import { users, qrLoginRequests } from '../../db/schema.js';
import env from '../../config/env.js';
import {
  DEFAULT_QR_LOGIN_URL_PREFIX,
  buildQrLoginUrl,
} from '../../utils/qrLoginUrl.js';
import { eq, and, gt, or, inArray, isNotNull } from 'drizzle-orm';
import crypto from 'crypto';

const QR_POLL_COOKIE_NAME = 'qr_login_poll';

/**
 * 基于服务端密钥与 requestId 计算发起端轮询凭证（HMAC-SHA256）
 * 仅下发给发起 /generate 的客户端（HttpOnly Cookie + 响应体），不会写入二维码内容。
 */
function computePollToken(requestId) {
  return crypto
    .createHmac('sha256', env.security.cookieSecret)
    .update(`qr-poll:${requestId}`)
    .digest('hex');
}

/**
 * 常量时间校验轮询凭证
 */
function verifyPollToken(requestId, candidate) {
  if (!candidate || typeof candidate !== 'string') {
    return false;
  }
  const expected = computePollToken(requestId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * 校验发起端轮询凭证：Header 与 Cookie 分别校验，任一合法即放行
 * 避免多标签页场景下新标签页覆盖 Cookie 遮蔽旧标签页携带的 X-QR-Poll-Token。
 */
function hasValidPollToken(request, requestId) {
  const headerToken = request.headers['x-qr-poll-token'];
  const cookieToken = request.cookies?.[QR_POLL_COOKIE_NAME];
  return (
    verifyPollToken(requestId, headerToken) ||
    verifyPollToken(requestId, cookieToken)
  );
}

/**
 * 校验扫码登录功能开关
 */
async function ensureQrLoginEnabled(fastify, reply) {
  const qrLoginEnabled = await fastify.settings.get('qr_login_enabled', false);
  if (!qrLoginEnabled) {
    reply.code(403).send({ error: '扫码登录功能未启用' });
    return false;
  }
  return true;
}

/**
 * 构造可认领/操作的原子更新条件：未过期，且为 pending 或由当前用户扫描的 scanned
 */
function buildClaimableWhere(requestId, userId, now) {
  return and(
    eq(qrLoginRequests.requestId, requestId),
    gt(qrLoginRequests.expiresAt, now),
    or(
      eq(qrLoginRequests.status, 'pending'),
      and(
        eq(qrLoginRequests.status, 'scanned'),
        eq(qrLoginRequests.userId, userId)
      )
    )
  );
}

/**
 * 查询扫码请求基础元信息（用于原子更新未命中时的精确错误分类）
 */
async function findQrLoginMeta(requestId) {
  const [existing] = await db
    .select({
      status: qrLoginRequests.status,
      userId: qrLoginRequests.userId,
      expiresAt: qrLoginRequests.expiresAt,
    })
    .from(qrLoginRequests)
    .where(eq(qrLoginRequests.requestId, requestId))
    .limit(1);
  return existing || null;
}

/**
 * 判断扫码请求是否已被其他用户扫描且尚未过期
 */
function isScannedByOtherUser(record, userId, now) {
  return Boolean(
    record &&
      record.status === 'scanned' &&
      record.userId !== userId &&
      record.expiresAt > now
  );
}

export default async function qrLoginRoutes(fastify, options) {
  // 生成二维码登录请求
  fastify.post(
    '/generate',
    {
      config: { rateLimitTier: 'auth' },
      schema: {
        tags: ['auth'],
        description: '生成扫码登录请求',
        response: {
          200: {
            type: 'object',
            properties: {
              requestId: { type: 'string' },
              expiresAt: { type: 'string' },
              expiresIn: { type: 'number' },
              qrCodeUrl: { type: 'string' },
              pollToken: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        if (!(await ensureQrLoginEnabled(fastify, reply))) {
          return;
        }

        // 获取二维码有效期与链接前缀配置
        const [timeout, urlPrefix] = await Promise.all([
          fastify.settings.get('qr_login_timeout', 300),
          fastify.settings.get('qr_login_url_prefix', DEFAULT_QR_LOGIN_URL_PREFIX),
        ]);

        // 生成唯一的请求ID
        const requestId = crypto.randomBytes(32).toString('hex');

        // 计算过期时间
        const expiresAt = new Date(Date.now() + timeout * 1000);

        // 创建登录请求记录
        await db.insert(qrLoginRequests).values({
          requestId,
          status: 'pending',
          expiresAt,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });

        // 计算发起端轮询凭证并写入 HttpOnly Cookie（Web/非浏览器客户端亦可同时携带 X-QR-Poll-Token 头）
        const pollToken = computePollToken(requestId);
        reply.setCookie(
          QR_POLL_COOKIE_NAME,
          pollToken,
          fastify.getAuthCookieOptions(request, timeout)
        );

        // 生成二维码URL（App端扫码后解析，不包含 pollToken）
        const qrCodeUrl = buildQrLoginUrl(urlPrefix, requestId);

        return {
          requestId,
          expiresAt: expiresAt.toISOString(),
          expiresIn: timeout,
          qrCodeUrl,
          pollToken,
        };
      } catch (error) {
        fastify.log.error(error, '[扫码登录] 生成二维码请求失败');
        return reply.code(500).send({ error: '生成扫码登录请求失败' });
      }
    }
  );

  // 查询登录请求状态
  fastify.get(
    '/status/:requestId',
    {
      schema: {
        tags: ['auth'],
        description: '查询扫码登录状态',
        params: {
          type: 'object',
          required: ['requestId'],
          properties: {
            requestId: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              requestId: { type: 'string' },
              status: { type: 'string' },
              token: { type: 'string' },
              ipAddress: { type: ['string', 'null'] },
              userAgent: { type: ['string', 'null'] },
              expiresAt: { type: 'string' },
              createdAt: { type: 'string' },
              user: {
                type: 'object',
                properties: {
                  id: { type: 'number' },
                  username: { type: 'string' },
                  email: { type: ['string', 'null'] },
                  name: { type: 'string' },
                  avatar: { type: 'string' },
                  role: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { requestId } = request.params;

        const [loginRequest] = await db
          .select()
          .from(qrLoginRequests)
          .where(eq(qrLoginRequests.requestId, requestId))
          .limit(1);

        if (!loginRequest) {
          return reply.code(404).send({ error: '登录请求不存在' });
        }

        // 终态直接返回，避免被后续逻辑覆盖
        if (loginRequest.status === 'expired') {
          return { status: 'expired' };
        }
        if (loginRequest.status === 'used' || loginRequest.status === 'cancelled') {
          return {
            requestId: loginRequest.requestId,
            status: loginRequest.status,
          };
        }

        // 检查是否过期（使用 >= 与数据库 gt(expiresAt, now) 边界严格对齐，过期时清空 token）
        const now = new Date();
        if (now >= loginRequest.expiresAt) {
          await db
            .update(qrLoginRequests)
            .set({ status: 'expired', token: null })
            .where(
              and(
                eq(qrLoginRequests.requestId, requestId),
                inArray(qrLoginRequests.status, ['pending', 'scanned', 'confirmed'])
              )
            );

          return { status: 'expired' };
        }

        // 如果已确认，仅允许持有有效轮询凭证的发起端一次性领取 token
        if (loginRequest.status === 'confirmed' && loginRequest.token) {
          if (!hasValidPollToken(request, requestId)) {
            // 非发起端只返回状态，不消费也不泄露 token
            return {
              requestId: loginRequest.requestId,
              status: 'confirmed',
            };
          }

          const issuedToken = loginRequest.token;

          // 原子消费：将状态置为 used 并清空 token，防止并发轮询或重放重复领取
          const [consumed] = await db
            .update(qrLoginRequests)
            .set({ status: 'used', token: null })
            .where(
              and(
                eq(qrLoginRequests.requestId, requestId),
                eq(qrLoginRequests.status, 'confirmed'),
                gt(qrLoginRequests.expiresAt, now),
                isNotNull(qrLoginRequests.token)
              )
            )
            .returning({ id: qrLoginRequests.id, userId: qrLoginRequests.userId });

          if (!consumed) {
            return {
              requestId: loginRequest.requestId,
              status: 'used',
            };
          }

          const [user] = await db
            .select()
            .from(users)
            .where(eq(users.id, consumed.userId))
            .limit(1);

          // 清理一次性轮询凭证 Cookie
          reply.clearCookie(QR_POLL_COOKIE_NAME, fastify.getAuthCookieOptions(request));

          if (!user || user.isDeleted) {
            return reply.code(403).send({ error: '该账号不可用或已被删除' });
          }

          delete user.passwordHash;

          // 设置 Auth Cookie
          reply.setAuthCookie(issuedToken);

          return {
            status: 'confirmed',
            token: issuedToken,
            user,
          };
        }

        // pending / scanned 状态返回请求信息供预览与轮询
        return {
          requestId: loginRequest.requestId,
          status: loginRequest.status,
          ipAddress: loginRequest.ipAddress,
          userAgent: loginRequest.userAgent,
          expiresAt: loginRequest.expiresAt.toISOString(),
          createdAt: loginRequest.createdAt.toISOString(),
        };
      } catch (error) {
        fastify.log.error(error, '[扫码登录] 查询状态失败');
        return reply.code(500).send({ error: '查询扫码登录状态失败' });
      }
    }
  );

  // App端标记已扫码（进入待确认态并返回 Web 端设备信息）
  fastify.post(
    '/scan',
    {
      preHandler: [fastify.authenticate],
      // 与确认登录一致，被封禁用户同样允许扫码登录（Web 端仅只读）
      config: { skipBanCheck: true },
      schema: {
        tags: ['auth'],
        description: 'App端标记二维码已被扫描并获取待确认设备信息',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['requestId'],
          properties: {
            requestId: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              requestId: { type: 'string' },
              status: { type: 'string' },
              ipAddress: { type: ['string', 'null'] },
              userAgent: { type: ['string', 'null'] },
              expiresAt: { type: 'string' },
              createdAt: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        if (!(await ensureQrLoginEnabled(fastify, reply))) {
          return;
        }

        const { requestId } = request.body;
        const userId = request.user.id;
        const now = new Date();

        // 原子将 pending 置为 scanned 并绑定扫码用户；同一用户重复扫描幂等放行
        const [scannedRequest] = await db
          .update(qrLoginRequests)
          .set({
            status: 'scanned',
            userId,
          })
          .where(buildClaimableWhere(requestId, userId, now))
          .returning();

        if (!scannedRequest) {
          const existing = await findQrLoginMeta(requestId);
          if (!existing) {
            return reply.code(404).send({ error: '登录请求不存在' });
          }
          if (isScannedByOtherUser(existing, userId, now)) {
            return reply.code(409).send({ error: '该二维码已被其他设备扫描' });
          }
          if (existing.expiresAt <= now || existing.status === 'expired') {
            return reply.code(404).send({ error: '二维码已过期' });
          }
          return reply.code(409).send({ error: '登录请求已失效或已被使用' });
        }

        return {
          requestId: scannedRequest.requestId,
          status: scannedRequest.status,
          ipAddress: scannedRequest.ipAddress,
          userAgent: scannedRequest.userAgent,
          expiresAt: scannedRequest.expiresAt.toISOString(),
          createdAt: scannedRequest.createdAt.toISOString(),
        };
      } catch (error) {
        fastify.log.error(error, '[扫码登录] 标记已扫码失败');
        return reply.code(500).send({ error: '标记扫码状态失败' });
      }
    }
  );

  // App端确认登录
  fastify.post(
    '/confirm',
    {
      preHandler: [fastify.authenticate],
      // 这是「登录」动作而非写内容，被封禁用户同样允许（与账号密码/验证码登录一致）
      config: { skipBanCheck: true },
      schema: {
        tags: ['auth'],
        description: 'App端确认扫码登录',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['requestId'],
          properties: {
            requestId: { type: 'string' },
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
      try {
        if (!(await ensureQrLoginEnabled(fastify, reply))) {
          return;
        }

        const { requestId } = request.body;
        const userId = request.user.id;
        const now = new Date();

        // 生成Web端JWT token (只包含用户ID，其他信息从数据库实时获取)
        const token = fastify.jwt.sign({
          id: userId,
        });

        // 原子更新登录请求状态（允许 pending 直接确认，或由同一扫码用户从 scanned 确认）
        const [confirmedRequest] = await db
          .update(qrLoginRequests)
          .set({
            status: 'confirmed',
            userId,
            token,
            confirmedAt: now,
            confirmedIp: request.ip,
          })
          .where(buildClaimableWhere(requestId, userId, now))
          .returning({ id: qrLoginRequests.id });

        if (!confirmedRequest) {
          const existing = await findQrLoginMeta(requestId);
          if (isScannedByOtherUser(existing, userId, now)) {
            return reply.code(403).send({ error: '该二维码已被其他设备扫描' });
          }

          return reply.code(404).send({ error: '登录请求不存在或已过期' });
        }

        // 更新登录 IP
        await db
          .update(users)
          .set({ lastLoginIp: request.ip })
          .where(eq(users.id, userId));

        return { message: '登录确认成功' };
      } catch (error) {
        fastify.log.error(error, '[扫码登录] 确认登录失败');
        return reply.code(500).send({ error: '确认扫码登录失败' });
      }
    }
  );

  // 取消登录请求
  fastify.post(
    '/cancel',
    {
      preHandler: [fastify.authenticate],
      config: { skipBanCheck: true },
      schema: {
        tags: ['auth'],
        description: '取消扫码登录请求',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['requestId'],
          properties: {
            requestId: { type: 'string' },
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
      try {
        const { requestId } = request.body;
        const userId = request.user.id;
        const now = new Date();

        // 仅允许取消尚未过期的 pending 或本人已扫描的 scanned 请求
        const [cancelledRequest] = await db
          .update(qrLoginRequests)
          .set({
            status: 'cancelled',
            token: null,
          })
          .where(buildClaimableWhere(requestId, userId, now))
          .returning({ id: qrLoginRequests.id });

        if (!cancelledRequest) {
          const existing = await findQrLoginMeta(requestId);
          if (!existing) {
            return reply.code(404).send({ error: '登录请求不存在' });
          }
          if (existing.status === 'cancelled') {
            return { message: '已取消登录请求' };
          }
          if (isScannedByOtherUser(existing, userId, now)) {
            return reply.code(403).send({ error: '无权取消其他设备已扫描的登录请求' });
          }
          return reply.code(409).send({ error: '该登录请求已完成或已过期，无法取消' });
        }

        return { message: '已取消登录请求' };
      } catch (error) {
        fastify.log.error(error, '[扫码登录] 取消登录请求失败');
        return reply.code(500).send({ error: '取消扫码登录请求失败' });
      }
    }
  );
}
