import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import bcrypt from 'bcryptjs';
import db from '../db/index.js';
import { users } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import ms from 'ms';
import env from '../config/env.js';
import { userEnricher } from '../services/user/index.js';

async function authPlugin(fastify) {
  // 注入日志实例到 userEnricher（需在注册 enrichers 之前）
  userEnricher.setLogger(fastify.log);

  // RBAC（permission 引擎 + 用户角色富化 + 条件注册表）由 plugins/rbac 插件统一接线，
  // 此处仅在请求期通过 fastify.permission 使用。

  // 注册 Cookie 插件
  await fastify.register(import('@fastify/cookie'), {
    secret: env.security.cookieSecret,
    parseOptions: {} 
  });

  // 构造统一的安全 Cookie 选项（供 auth_token 与扫码登录等辅助 Cookie 复用）
  function buildAuthCookieOptions(request, maxAge) {
    const options = {
      path: '/',
      httpOnly: true,
      // 开发环境：
      // - Secure: 自动检测 (HTTPS时为true，HTTP时为false)
      // - SameSite: Lax (localhost 不同端口视为同站，允许发送)
      secure:
        env.security.cookieSecure !== undefined
          ? env.security.cookieSecure
          : request.protocol === 'https',
      sameSite: env.security.cookieSameSite,
      domain: env.security.cookieDomain, // 生产环境如果是子域名部署，需要设置主域名 (如 .example.com)
    };
    if (maxAge !== undefined) {
      options.maxAge = maxAge;
    }
    return options;
  }

  fastify.decorate('getAuthCookieOptions', buildAuthCookieOptions);

  // 设置 Auth Cookie 的辅助函数
  fastify.decorateReply('setAuthCookie', function (token) {
    const expiresIn = env.security.jwtExpiresIn;
    this.setCookie(
      'auth_token',
      token,
      buildAuthCookieOptions(this.request, ms(expiresIn) / 1000)
    );
  });

  // 生成 Token 并设置 Cookie
  fastify.decorateReply('generateAuthToken', function(payload) {
    const token = fastify.jwt.sign(payload);
    this.setAuthCookie(token);
    return token;
  });

  // 注册 JWT 插件
  await fastify.register(jwt, {
    secret: env.security.jwtSecret,
    cookie: {
      cookieName: 'auth_token',
      signed: false,
    },
    sign: {
      expiresIn: env.security.jwtExpiresIn
    }
  });

  // 用户信息缓存 TTL（秒）- 默认 2 分钟
  const USER_CACHE_TTL = env.cache.userTtl;

  // ============ 封禁状态检查 ============

  /**
   * 检查用户封禁状态（支持临时封禁）
   * @param {Object} user - 用户对象
   * @returns {{ isBanned: boolean, reason?: string, until?: Date }}
   */
  async function checkUserBanStatus(user) {
    if (!user.isBanned) {
      return { isBanned: false };
    }

    // 检查封禁是否已过期
    if (user.bannedUntil) {
      const now = new Date();
      if (new Date(user.bannedUntil) <= now) {
        // 封禁已过期，自动解除。
        //
        // 落库失败不能让请求挂掉：本函数现在跑在读路径上（见 resolveUser），
        // 而 getUserInfo 可能是从 Redis 命中的，此时 DB 抖动原本不影响 GET /auth/me。
        // 「已过期」是墙上时钟事实，落库只是持久化，失败就等下个请求重试。
        try {
          await db
            .update(users)
            .set({
              isBanned: false,
              bannedUntil: null,
              bannedReason: null,
              bannedBy: null,
            })
            .where(eq(users.id, user.id));

          // 清除缓存
          await fastify.cache.invalidate([`user:${user.id}`]);
        } catch (error) {
          fastify.log.warn(error, `[鉴权] 用户 ${user.id} 临时封禁到期自动解除失败，将在下次请求重试`);
        }

        return { isBanned: false };
      }
    }

    return {
      isBanned: true,
      reason: user.bannedReason,
      until: user.bannedUntil,
    };
  }

  /**
   * 生成封禁错误消息
   * @param {{ reason?: string, until?: Date }} banInfo
   * @returns {string}
   */
  function getBanMessage(banInfo) {
    let message = '你的账号已被封禁';
    if (banInfo.until) {
      message += `，解封时间: ${new Date(banInfo.until).toLocaleString('zh-CN')}`;
    }
    if (banInfo.reason) {
      message += `，原因: ${banInfo.reason}`;
    }
    return message;
  }

  /**
   * 构造封禁 403 响应体
   *
   * 形状与 requireEmailVerification（plugins/emailVerification.js）对齐：带机器可读的 code，
   * 前端据此把「被封禁」与其它 403 区分开，统一提示而非抛原始报错。
   *
   * @param {{ reason?: string, until?: Date }} banInfo
   */
  function buildBanResponse(banInfo) {
    return {
      error: '账号已被封禁',
      message: getBanMessage(banInfo),
      code: 'USER_BANNED',
      ban: {
        reason: banInfo.reason ?? null,
        until: banInfo.until ?? null,
      },
    };
  }

  // 暴露封禁工具供其他路由/服务复用（登录链路已不做封禁判断，被封禁用户可正常登录）
  fastify.decorate('checkUserBanStatus', checkUserBanStatus);
  fastify.decorate('getBanMessage', getBanMessage);
  fastify.decorate('buildBanResponse', buildBanResponse);

  // ============ 用户信息获取与缓存 ============

  // 获取用户信息（带缓存）
  async function getUserInfo(userId) {
    const cacheKey = `user:${userId}`;
    
    return await fastify.cache.remember(cacheKey, USER_CACHE_TTL, async () => {
      // 从数据库查询
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      
      if (!user) {
        return null;
      }
  
      delete user.passwordHash;
      return user;
    });
  }
  
  // 暴露只读缓存查询供底座插件（如限速插件校验封禁/删除态）复用
  fastify.decorate('getUserInfo', getUserInfo);

  // 清除用户缓存（当用户信息更新时调用）
  fastify.decorate('clearUserCache', async function(userId) {
    await fastify.cache.invalidate([`user:${userId}`]);
    // 同时清除权限缓存
    await fastify.permission.clearUserPermissionCache(userId);
    fastify.log.info(`[鉴权] 已清除用户 ${userId} 的缓存`);
  });

  /**
   * 公共用户解析：JWT 验证 → 获取用户 → 删除/封禁检查 → RBAC 权限增强
   * 所有需要认证的 preHandler 共用此逻辑
   *
   * 封禁状态**无条件**检查（不受 checkBan 影响），checkBan 只决定是否据此拒绝请求：
   * checkUserBanStatus 内含「临时封禁到期自动解除」，读请求也要跑到，否则已过期的
   * 封禁会一直挂在 /auth/me 上（前端横幅撤不掉），直到用户偶然发起一次写操作才解除。
   * 注意该行为只覆盖走本函数的守卫（authenticate / requireAdmin / requirePermission）；
   * optionalAuth 不走这里，匿名可读接口不承担解封职责。
   *
   * @param {Object} request - Fastify request 对象
   * @param {Object} reply - Fastify reply 对象
   * @param {Object} options - 配置选项
   * @param {boolean} options.checkBan - 封禁时是否拒绝请求，默认 false
   * @returns {Promise<Object|null>} 用户对象，验证失败时返回 null（已发送错误响应）
   */
  async function resolveUser(request, reply, { checkBan = false } = {}) {
    try {
      await request.jwtVerify();
    } catch (error) {
      reply.code(401).send({ error: '未授权', message: '令牌无效或已过期' });
      return null;
    }

    const user = await getUserInfo(request.user.id);

    if (!user) {
      reply.code(401).send({ error: '未授权', message: '用户不存在' });
      return null;
    }

    if (user.isDeleted) {
      reply.code(403).send({ error: '访问被拒绝', message: '该账号已被删除' });
      return null;
    }

    const banStatus = await checkUserBanStatus(user);

    // 自动解除后同步内存副本：DB 与缓存已由 checkUserBanStatus 处理，但 user 是本次
    // 请求已取到的旧快照，不同步会让本次响应仍带着过期的封禁字段。
    user.isBanned = banStatus.isBanned;
    if (!banStatus.isBanned) {
      user.bannedUntil = null;
      user.bannedReason = null;
    }

    if (checkBan && banStatus.isBanned) {
      reply.code(403).send(buildBanResponse(banStatus));
      return null;
    }

    request.user = await fastify.permission.enrichUser(user);
    return request.user;
  }

  // ============ 认证装饰器 ============

  /**
   * 基础认证：验证 JWT 并注入用户信息到 request.user
   *
   * 被封禁用户可正常登录与浏览，仅写操作（POST/PUT/PATCH/DELETE）被拒（403 + code:USER_BANNED）。
   * 这是 fail-closed 的默认值：新增写路由自动受保护，需放行的（账号安全类、通知已读等）
   * 在路由 config 中显式声明 skipBanCheck: true。
   */
  fastify.decorate('authenticate', async function(request, reply) {
    const isWriteMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
    const skipBanCheck = request.routeOptions?.config?.skipBanCheck === true;
    const checkBan = isWriteMethod && !skipBanCheck;
    await resolveUser(request, reply, { checkBan });
  });

  /**
   * 管理员认证：验证 JWT + 检查封禁 + 检查管理员权限
   */
  fastify.decorate('requireAdmin', async function(request, reply) {
    const user = await resolveUser(request, reply, { checkBan: true });
    if (!user) return;

    if (!request.user?.isAdmin) {
      return reply.code(403).send({ error: '禁止访问', message: '需要管理员权限' });
    }
  });

  /**
   * 细粒度权限校验：验证 JWT + 检查封禁 + 检查特定权限
   */
  fastify.decorate('requirePermission', function(permissionSlugs, options = {}) {
    return async function(request, reply) {
      const { checkBan = true, any = false } = options;
      const user = await resolveUser(request, reply, { checkBan });
      if (!user) return;

      try {
        await fastify.permission.check(request, permissionSlugs, {}, { any });
      } catch (error) {
        if (error.statusCode === 403 || error.code === 'NO_PERMISSION') {
          return reply.code(403).send({ error: '禁止访问', message: error.message, code: error.code });
        }
        throw error;
      }
    };
  });

  /**
   * 可选认证：不要求登录，但如已登录则注入用户信息
   * 用于公开页面需要根据登录状态显示不同内容的场景
   */
  fastify.decorate('optionalAuth', async function(request) {
    try {
      await request.jwtVerify();
      const user = await getUserInfo(request.user.id);

      if (user) {
        request.user = await fastify.permission.enrichUser(user);
      } else {
        request.user = null;
      }
    } catch (error) {
      request.user = null;
    }
  });

  // ============ 密码工具 ============

  fastify.decorate('hashPassword', async function(password) {
    return await bcrypt.hash(password, 10);
  });

  fastify.decorate('verifyPassword', async function(password, hash) {
    return await bcrypt.compare(password, hash);
  });
}

export default fp(authPlugin, {
  name: 'auth',
  dependencies: ['redis'],
});
