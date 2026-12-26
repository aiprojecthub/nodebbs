import db from '../../db/index.js';
import { users, accounts, userRoles, roles, sessions } from '../../db/schema.js';
import { eq, desc, and, or, ilike, isNull, isNotNull, inArray, count } from 'drizzle-orm';
import {
  userEnricher,
  anonymizeUser,
  needsUsernameSetup,
  validateRegistrationUsername,
  finalizeRegistrationUsername,
  getUserUniqueConflictMessage,
  USER_MANAGE_DENY_CODES,
  isUserEffectivelyBanned,
  getFounderId,
  evaluateCanManageUser,
  checkCanManageUser,
} from '../../services/user/index.js';
import { validateUsername, parseReservedUsernames } from '../../utils/validateUsername.js';
import { normalizeEmail, normalizeUsername, normalizePhone, isPhoneNumber, isEmailAddress } from '../../utils/normalization.js';
import { VerificationCodeType } from '../../constants/verificationCode.js';
import { verifyCode, deleteVerificationCode } from '../../services/verificationService.js';

import { EVENTS } from '../../constants/events.js';

const MANAGE_USER_ERRORS = {
  update: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能通过管理接口修改自己的账号，请使用个人设置',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能修改创始人账号',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有创始人可以修改其他管理员账号',
  },
  delete: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能通过管理接口删除自己的账号',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能删除创始人账号',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有创始人可以删除其他管理员账号',
  },
  update_roles: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能修改自己的角色',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能修改创始人的角色',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有创始人可以修改其他管理员的角色',
  },
};

function getManageUserError(action, code) {
  return MANAGE_USER_ERRORS[action]?.[code] || '无权执行此操作';
}

export default async function userRoutes(fastify, options) {
  const { permission } = fastify;
  // 创建用户（仅管理员）
  fastify.post('/', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['users'],
      description: '创建用户（仅管理员）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          username: { type: 'string', maxLength: 50 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 6 },
          name: { type: 'string', maxLength: 255 },
          role: { type: 'string', enum: ['user', 'admin'], default: 'user' },
          isEmailVerified: { type: 'boolean', default: false }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            username: { type: 'string' },
            email: { type: ['string', 'null'] },
            name: { type: 'string' },
            role: { type: 'string' },
            isEmailVerified: { type: 'boolean' },
            oauthProviders: {
              type: 'array',
              items: { type: 'string' }
            },
            createdAt: { type: 'string' }
          }
        }
      }
    }
  }, async (request, reply) => {
    let { username, email, password, name, role = 'user', isEmailVerified = false } = request.body;

    // 规范化邮箱
    email = normalizeEmail(email);

    const reservedUsernamesRaw = await fastify.settings.get('reserved_usernames', null);
    const usernameCheck = validateRegistrationUsername(username, {
      requireUsername: false,
      reservedUsernamesRaw,
    });

    if (!usernameCheck.valid) {
      return reply.code(400).send({ error: usernameCheck.error });
    }

    // 检查用户是否存在
    const [existingEmail] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existingEmail) {
      return reply.code(400).send({ error: '邮箱已被注册' });
    }

    const resolvedUsername = await finalizeRegistrationUsername({
      isAutoUsername: usernameCheck.isAutoUsername,
      normalizedUsername: usernameCheck.normalizedUsername,
      source: 'email',
    });
    if (!resolvedUsername.valid) {
      return reply.code(400).send({ error: resolvedUsername.error });
    }

    // 密码哈希处理
    const passwordHash = await fastify.hashPassword(password);

    const trimmedName = typeof name === 'string' ? name.trim() : '';

    // 创建用户（兜底并发场景下的邮箱/用户名唯一约束冲突）
    let newUser;
    try {
      [newUser] = await db.insert(users).values({
        username: resolvedUsername.username,
        email,
        passwordHash,
        name: trimmedName || resolvedUsername.fallbackName,
        role,
        isEmailVerified
      }).returning();
    } catch (err) {
      const conflictMsg = getUserUniqueConflictMessage(err);
      if (conflictMsg) {
        return reply.code(400).send({ error: conflictMsg });
      }
      throw err;
    }

    // 分配 RBAC 角色（与 users.role 字段保持一致）
    if (role === 'admin') {
      const adminRole = await permission.getRoleBySlug('admin');
      if (adminRole) {
        await permission.assignRoleToUser(newUser.id, adminRole.id, { assignedBy: request.user.id });
      }
    } else {
      await permission.assignDefaultRoleToUser(newUser.id, { assignedBy: request.user.id });
    }

    // 移除敏感数据
    delete newUser.passwordHash;

    return newUser;
  });

  // 获取用户列表（需要 dashboard.users 权限）
  fastify.get('/', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '获取用户列表（需要用户管理权限）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
          search: { type: 'string' },
          role: { type: 'string', enum: ['user', 'admin'] },
          isBanned: { type: 'boolean' },
          isDeleted: { type: 'boolean' },
          pendingDeletion: { type: 'boolean' },
          isEmailVerified: { type: 'boolean' },
        }
      }
    }
  }, async (request, reply) => {
    // 检查用户管理权限
    await fastify.permission.check(request, 'dashboard.users');

    const {
      page = 1,
      limit = 20,
      search,
      role,
      isBanned,
      isDeleted,
      pendingDeletion,
      isEmailVerified,
    } = request.query;
    const offset = (page - 1) * limit;

    let query = db.select({
      id: users.id,
      username: users.username,
      email: users.email,
      name: users.name,
      avatar: users.avatar,
      role: users.role,
      isBanned: users.isBanned,
      isDeleted: users.isDeleted,
      isEmailVerified: users.isEmailVerified,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
      registrationIp: users.registrationIp,
      lastLoginIp: users.lastLoginIp,
      deletionRequestedAt: users.deletionRequestedAt,
    }).from(users);

    // 应用筛选条件
    const conditions = [];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(users.username, pattern),
          ilike(users.email, pattern),
          ilike(users.name, pattern)
        )
      );
    }
    if (role) {
      conditions.push(eq(users.role, role));
    }
    if (isBanned !== undefined) {
      conditions.push(eq(users.isBanned, isBanned));
    }
    if (pendingDeletion) {
      conditions.push(eq(users.isDeleted, true));
      conditions.push(isNotNull(users.deletionRequestedAt));
    } else if (isDeleted !== undefined) {
      conditions.push(eq(users.isDeleted, isDeleted));
      if (isDeleted) {
        conditions.push(isNull(users.deletionRequestedAt));
      }
    }
    if (isEmailVerified !== undefined) {
      conditions.push(eq(users.isEmailVerified, isEmailVerified));
    }

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const usersList = await query
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset);

    // 获取总数量
    let countQuery = db.select({ count: count() }).from(users);
    if (conditions.length > 0) {
      countQuery = countQuery.where(and(...conditions));
    }
    const [{ count: total }] = await countQuery;

    // 获取创始人（第一个管理员）ID
    const founderId = await getFounderId();
    const currentUserId = request.user.id;

    // 批量获取 OAuth 账号信息
    let accountsMap = {};
    let userRolesMap = {};
    if (usersList.length > 0) {
      const userIds = usersList.map(u => u.id);
      const allAccounts = await db
        .select({
          userId: accounts.userId,
          provider: accounts.provider
        })
        .from(accounts)
        .where(inArray(accounts.userId, userIds));

      allAccounts.forEach(acc => {
        if (!accountsMap[acc.userId]) {
          accountsMap[acc.userId] = [];
        }
        accountsMap[acc.userId].push(acc.provider);
      });

      // 批量获取用户角色（从 user_roles 表）
      const now = new Date();
      const allUserRoles = await db
        .select({
          userId: userRoles.userId,
          roleId: userRoles.roleId,
          roleSlug: roles.slug,
          roleName: roles.name,
          roleColor: roles.color,
          roleIcon: roles.icon,
          rolePriority: roles.priority,
          expiresAt: userRoles.expiresAt,
        })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(inArray(userRoles.userId, userIds));

      allUserRoles.forEach(ur => {
        if (ur.expiresAt && new Date(ur.expiresAt) <= now) {
          return;
        }
        if (!userRolesMap[ur.userId]) {
          userRolesMap[ur.userId] = [];
        }
        userRolesMap[ur.userId].push({
          id: ur.roleId,
          slug: ur.roleSlug,
          name: ur.roleName,
          color: ur.roleColor,
          icon: ur.roleIcon,
          priority: ur.rolePriority,
        });
      });

      // 按优先级排序每个用户的角色
      Object.keys(userRolesMap).forEach(userId => {
        userRolesMap[userId].sort((a, b) => (b.priority || 0) - (a.priority || 0));
      });
    }

    // 添加权限标识
    const enrichedItems = usersList.map(user => {
      const rolesForUser = userRolesMap[user.id] || [];
      const isFounder = Boolean(founderId && user.id === founderId);
      const isTargetAdmin = rolesForUser.some(r => r.slug === 'admin');
      const { allowed: canManage } = evaluateCanManageUser(currentUserId, user, {
        founderId,
        isTargetAdmin,
      });

      return {
        ...user,
        isFounder,
        canManage,
        oauthProviders: accountsMap[user.id] || [],
        userRoles: rolesForUser,
      };
    });

    return {
      items: enrichedItems,
      page,
      limit,
      total,
    };
  });

  // 根据用户名获取用户资料
  fastify.get('/:username', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['users'],
      description: '根据用户名获取用户资料',
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' }
        }
      },
      response: {
        200: {
          type: 'object',
          additionalProperties: true,
          properties: {
            id: { type: 'number' },
            username: { type: 'string' },
            name: { type: 'string' },
            bio: { type: 'string' },
            avatar: { type: 'string' },
            role: { type: 'string' },
            isBanned: { type: 'boolean' },
            bannedUntil: { type: ['string', 'null'] },
            bannedReason: { type: ['string', 'null'] },
            canManage: { type: 'boolean' },
            createdAt: { type: 'string' },
            messagePermission: { type: 'string' },
            contentVisibility: { type: 'string' },
            topicCount: { type: 'number' },
            postCount: { type: 'number' },
            avatarFrame: {
              type: ['object', 'null'],
              properties: {
                id: { type: 'number' },
                itemType: { type: 'string' },
                itemName: { type: 'string' },
                itemMetadata: { type: ['string', 'null'] },
                imageUrl: { type: ['string', 'null'] }
              }
            },
            displayRole: {
              type: ['object', 'null'],
              properties: {
                slug: { type: 'string' },
                name: { type: 'string' },
                color: { type: ['string', 'null'] },
                icon: { type: ['string', 'null'] }
              }
            },
            displayRoles: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  slug: { type: 'string' },
                  name: { type: 'string' },
                  color: { type: ['string', 'null'] },
                  icon: { type: ['string', 'null'] }
                }
              }
            },
            badges: {
              type: 'array',
              // 勋章条目结构与返回字段保持一致
            }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { username } = request.params;

    // 检查 user.read 权限（guest 角色已被授予此权限，所以默认允许访问）
    // 如果没有权限，静默返回 404（避免信息泄露）
    const canRead = await permission.can(request, 'user.read');
    if (!canRead) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 检查访问者权限
    const canManageUsers = await permission.can(request, 'dashboard.users');

    // 如果用户已被删除且访问者没有管理权限，返回 404
    if (user.isDeleted && !canManageUsers) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // contentVisibility 只控制「内容（话题/回复）」的可见性，不隐藏资料本身：
    // 基础资料（身份/头像/统计）对所有人可见，便于前端统一展示「侧栏 + 友好提示」；
    // 话题/回复内容由 /topics、/posts 接口按 contentVisibility 各自拦截（私密/需登录时返回空）。

    // 临时封禁到期视为未封禁（避免已过期但尚未触发登录自动解封时误展示封禁态）
    const isEffectivelyBanned = isUserEffectivelyBanned(user);

    // 如果用户被封禁且访问者没有管理权限，隐藏头像
    if (isEffectivelyBanned && !canManageUsers) {
      user.avatar = null;
    }

    // 计算当前访问者是否可以管理该用户（与封禁接口的创始人/管理员层级规则一致）
    let canManage;
    if (canManageUsers && request.user) {
      const manageCheck = await checkCanManageUser(request.user.id, user);
      canManage = manageCheck.allowed;
    }

    // 显式挑选公开资料字段，避免开启 additionalProperties 后透出邮箱/密码/IP 等内部列
    const userView = {
      id: user.id,
      username: user.username,
      name: user.name,
      bio: user.bio,
      avatar: user.avatar,
      role: user.role,
      createdAt: user.createdAt,
      messagePermission: user.messagePermission,
      contentVisibility: user.contentVisibility,
      isBanned: isEffectivelyBanned,
      // 封禁到期时间与原因仅对有用户管理权限的访问者返回
      bannedUntil: canManageUsers && isEffectivelyBanned ? user.bannedUntil : undefined,
      bannedReason: canManageUsers && isEffectivelyBanned ? user.bannedReason : undefined,
      canManage,
    };

    // 补充用户对象信息（勋章、头像框等）及主页聚合统计（如论坛 topicCount/postCount、社交 followerCount/followingCount/isFollowing）
    await Promise.all([
      userEnricher.enrich(userView),
      userEnricher.enrichProfile(userView, { request }),
    ]);

    return userView;
  });

  // 更新当前用户资料
  fastify.patch('/me', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '更新当前用户资料',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 255 },
          bio: { type: 'string' },
          avatar: { type: 'string', maxLength: 500 },
          messagePermission: { type: 'string', enum: ['everyone', 'existing_only', 'disabled'] },
          contentVisibility: { type: 'string', enum: ['everyone', 'authenticated', 'private'] }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            username: { type: 'string' },
            email: { type: ['string', 'null'] },
            name: { type: 'string' },
            bio: { type: 'string' },
            avatar: { type: 'string' },
            pendingFields: { type: 'array', items: { type: 'string' } }
          }
        }
      }
    }
  }, async (request, reply) => {
    const userId = request.user.id;

    // 读取当前值：作为审核快照的旧值 + 用户名展示
    const [current] = await db
      .select({ username: users.username, name: users.name, bio: users.bio, avatar: users.avatar })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // UGC 字段先统一前置决策（任一字段被自动拦截则整次拒绝，避免部分写入后吞错）
    const pendingFields = [];
    const ugcFields = [
      ['name', 'user_name', '昵称', 'text'],
      ['bio', 'user_bio', '个人简介', 'text'],
      ['avatar', 'user_avatar', '头像', 'image'],
    ];

    const changedUgc = [];
    for (const [field, targetType, fieldLabel, diffKind] of ugcFields) {
      const value = request.body[field];
      if (value === undefined || value === (current?.[field] ?? null)) continue;
      const evalResult = await fastify.moderation.evaluate({
        targetType,
        operation: 'edit',
        request,
        content: diffKind === 'text' ? value : null,
        media: diffKind === 'image' && value ? [{ type: 'image', url: value, label: '新头像' }] : null,
      });
      if (evalResult.decision === 'reject') {
        return reply.code(400).send({
          error: `${fieldLabel}未通过安全检测：${evalResult.rejectReason || '请修改后重试'}`,
        });
      }
      changedUgc.push({ field, targetType, fieldLabel, diffKind, value, evalResult });
    }

    for (const { field, targetType, fieldLabel, diffKind, value, evalResult } of changedUgc) {
      try {
        if (evalResult.decision === 'approve') {
          const adapter = fastify.moderation.getAdapter(targetType);
          await adapter.apply(db, userId, { value });
          await fastify.moderation.cancelPending({
            targetType,
            targetId: userId,
            reason: '用户已提交新版本直接生效',
          });
        } else {
          await fastify.moderation.stageChange({
            targetType,
            targetId: userId,
            operation: 'edit',
            field,
            value,
            oldValue: current?.[field] ?? null,
            submittedBy: userId,
            triggerSource: evalResult.triggerSource || 'manual',
            riskSignals: evalResult.riskSignals || null,
            snapshot: {
              title: `${current?.username || `用户 #${userId}`} 修改${fieldLabel}`,
              excerpt: diffKind === 'text' ? (value || '（清空）') : '更换新头像',
              content: diffKind === 'text' ? (value || '') : null,
              href: current?.username ? `/users/${current.username}` : null,
              hrefLabel: '查看用户主页',
              diff: {
                kind: diffKind,
                before: current?.[field] ?? null,
                after: value,
              },
              media: diffKind === 'image' && value ? [{ type: 'image', url: value, label: '待审头像' }] : null,
              meta: current?.username ? [{ label: '用户', value: `@${current.username}` }] : [],
            },
          });
          pendingFields.push(field);
        }
      } catch (e) {
        fastify.log.error(e, `[资料更新] 字段 ${field} 处理失败（跳过，不阻断其余字段）`);
      }
    }

    // 非 UGC 字段直接写
    const updates = {};
    if (request.body.messagePermission !== undefined) updates.messagePermission = request.body.messagePermission;
    if (request.body.contentVisibility !== undefined) updates.contentVisibility = request.body.contentVisibility;
    if (Object.keys(updates).length > 0) {
      await db.update(users).set(updates).where(eq(users.id, userId));
    }

    if (request.body.messagePermission !== undefined || request.body.contentVisibility !== undefined) {
      await fastify.eventBus?.emitAsync(EVENTS.USER_PREFERENCE_UPDATED, {
        userId,
        messagePermission: request.body.messagePermission,
        contentVisibility: request.body.contentVisibility,
      });
    }

    // 清除用户缓存
    await fastify.clearUserCache(userId);

    // 返回最新用户（已应用字段已写入；待审字段仍为旧值），并附待审字段列表
    const [updatedUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    delete updatedUser.passwordHash;

    return { ...updatedUser, pendingFields };
  });

  // 当前用户待审核的资料字段（本人侧回显"审核中"状态：昵称/简介/头像）
  fastify.get('/me/pending-fields', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '获取当前用户待审核的资料字段（昵称/简介/头像）',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    const userId = request.user.id;
    const rows = await fastify.moderation.listPending({
      submittedBy: userId,
      targetId: userId,
      targetTypes: ['user_name', 'user_bio', 'user_avatar'],
    });
    const out = {};
    for (const r of rows) {
      const key = r.field || r.targetType;
      out[key] = { value: r.value, createdAt: r.createdAt };
    }
    return out;
  });

  // 修改密码
  fastify.post('/me/change-password', {
    preHandler: [fastify.authenticate],
    // 账号安全类操作：被封禁用户仍可自救账号；纳入 auth 防爆破分级
    config: { skipBanCheck: true, rateLimitTier: 'auth' },
    schema: {
      tags: ['users'],
      description: '修改密码',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['newPassword'],
        properties: {
          currentPassword: { type: 'string' },
          newPassword: { type: 'string', minLength: 6 }
        }
      },
    }
  }, async (request, reply) => {
    const { currentPassword, newPassword } = request.body;

    const [user] = await db.select().from(users).where(eq(users.id, request.user.id)).limit(1);

    // 如果用户已有密码，则必须验证当前密码
    if (user.passwordHash) {
      if (!currentPassword) {
        return reply.code(400).send({ error: '请提供当前密码' });
      }
      const isValidPassword = await fastify.verifyPassword(currentPassword, user.passwordHash);
      if (!isValidPassword) {
        return reply.code(400).send({ error: '当前密码不正确' });
      }
    }

    const passwordHash = await fastify.hashPassword(newPassword);
    await db.update(users).set({ passwordHash }).where(eq(users.id, user.id));

    return { message: 'Password changed successfully' };
  });

  // 修改用户名
  fastify.post('/me/change-username', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '修改用户名',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['newUsername'],
        properties: {
          newUsername: { type: 'string', minLength: 3, maxLength: 50 },
          password: { type: 'string' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            username: { type: 'string' },
            nextChangeAvailableAt: { type: ['string', 'null'] },
            remainingChanges: { type: 'number' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { newUsername, password } = request.body;
    const userId = request.user.id;

    // 获取当前用户信息（提前到设置检查之前）
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    // 判断是否为首次设置用户名（自动生成用户名且从未修改过）
    const isInitialSetup = needsUsernameSetup(user);

    // 预取设置项（非首次设置时使用，避免重复查询）
    let changeLimit = 0;
    let cooldownDays = 0;

    // 非首次设置时，执行常规限制检查
    if (!isInitialSetup) {
      // 并行获取所有设置项
      const [allowUsernameChange, requiresPassword, changeLimitVal, cooldownDaysVal] = await Promise.all([
        fastify.settings.get('allow_username_change', false),
        fastify.settings.get('username_change_requires_password', true),
        fastify.settings.get('username_change_limit', 3),
        fastify.settings.get('username_change_cooldown_days', 30),
      ]);

      changeLimit = changeLimitVal;
      cooldownDays = cooldownDaysVal;

      if (!allowUsernameChange) {
        return reply.code(403).send({ error: '系统暂不允许修改用户名' });
      }

      // 检查是否需要密码验证
      if (requiresPassword) {
        if (!password) {
          return reply.code(400).send({ error: '请提供当前密码' });
        }
        const isValidPassword = await fastify.verifyPassword(password, user.passwordHash);
        if (!isValidPassword) {
          return reply.code(400).send({ error: '当前密码不正确' });
        }
      }

      // 检查用户名修改次数限制
      if (changeLimit > 0 && user.usernameChangeCount >= changeLimit) {
        return reply.code(400).send({
          error: `已达到用户名修改次数上限（${changeLimit}次）`
        });
      }

      // 检查冷却期
      if (user.usernameChangedAt) {
        const lastChangeDate = new Date(user.usernameChangedAt);
        const now = new Date();
        const daysSinceLastChange = Math.floor((now - lastChangeDate) / (1000 * 60 * 60 * 24));

        if (daysSinceLastChange < cooldownDays) {
          const nextAvailableDate = new Date(lastChangeDate);
          nextAvailableDate.setDate(nextAvailableDate.getDate() + cooldownDays);

          return reply.code(400).send({
            error: `用户名修改冷却期未过，下次可修改时间：${nextAvailableDate.toLocaleDateString('zh-CN')}`,
            nextChangeAvailableAt: nextAvailableDate.toISOString()
          });
        }
      }
    }

    // 规范化并验证用户名格式
    const normalizedUsername = normalizeUsername(newUsername);
    const reservedUsernamesRaw = await fastify.settings.get('reserved_usernames', null);
    const usernameValidation = validateUsername(normalizedUsername, {
      reservedUsernames: parseReservedUsernames(reservedUsernamesRaw),
    });

    if (!usernameValidation.valid) {
      return reply.code(400).send({ error: usernameValidation.error });
    }

    // 检查用户名是否与当前用户名相同
    if (normalizedUsername === user.username) {
      return reply.code(400).send({ error: '新用户名与当前用户名相同' });
    }

    // 检查用户名是否已被占用
    const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.username, normalizedUsername)).limit(1);
    if (existingUser) {
      return reply.code(400).send({ error: '用户名已被占用' });
    }

    // 更新用户名
    const now = new Date();
    const updateData = {
      username: normalizedUsername,
      usernameChangedAt: now,
      updatedAt: now
    };
    // 首次设置不消耗修改配额
    if (!isInitialSetup) {
      updateData.usernameChangeCount = user.usernameChangeCount + 1;
    }
    const [updatedUser] = await db.update(users).set(updateData).where(eq(users.id, userId)).returning();

    // 清除用户缓存
    await fastify.clearUserCache(userId);

    // 记录操作日志
    await fastify.oplog.add({
      action: 'username_change',
      targetType: 'user',
      targetId: userId,
      moderatorId: userId,
      previousStatus: user.username,
      newStatus: normalizedUsername,
      metadata: {
        oldUsername: user.username,
        newUsername: normalizedUsername,
        changeCount: updatedUser.usernameChangeCount
      },
      ip: request.ip,
      targetLabel: user.username,
    });

    // 计算下次可修改时间
    let nextChangeAvailableAt = null;
    if (!isInitialSetup && cooldownDays > 0) {
      const nextDate = new Date(now);
      nextDate.setDate(nextDate.getDate() + cooldownDays);
      nextChangeAvailableAt = nextDate.toISOString();
    }

    // 计算剩余修改次数
    const remainingChanges = !isInitialSetup && changeLimit > 0
      ? changeLimit - updatedUser.usernameChangeCount
      : -1;

    return {
      message: isInitialSetup ? '用户名设置成功' : '用户名修改成功',
      username: normalizedUsername,
      nextChangeAvailableAt,
      remainingChanges
    };
  });

  // 绑定邮箱（无邮箱用户）
  fastify.post('/me/bind-email', {
    preHandler: [fastify.authenticate],
    // 账号安全类操作：被封禁用户仍可自救账号；纳入 auth 防爆破分级
    config: { skipBanCheck: true, rateLimitTier: 'auth' },
    schema: {
      tags: ['users'],
      description: '绑定邮箱 - 仅限当前无邮箱的用户',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['email', 'code'],
        properties: {
          email: { type: 'string', format: 'email', description: '要绑定的邮箱地址' },
          code: { type: 'string', description: '邮箱验证码' },
          password: { type: 'string', description: '当前密码（可选，取决于系统设置）' },
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            email: { type: ['string', 'null'] }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { email, code, password } = request.body;
    const userId = request.user.id;

    // 获取当前用户信息
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 验证用户当前无邮箱
    if (user.email) {
      return reply.code(400).send({ error: '您已绑定邮箱，请使用修改邮箱功能' });
    }

    // 检查是否需要密码验证（复用 email_change_requires_password 设置，无密码用户跳过）
    const requiresPassword = await fastify.settings.get('email_change_requires_password', true);
    if (requiresPassword && user.passwordHash) {
      if (!password) {
        return reply.code(400).send({ error: '请提供当前密码' });
      }
      const isValidPassword = await fastify.verifyPassword(password, user.passwordHash);
      if (!isValidPassword) {
        return reply.code(400).send({ error: '当前密码不正确' });
      }
    }

    try {
      // 验证邮箱格式
      if (!isEmailAddress(email)) {
        return reply.code(400).send({ error: '请输入有效的邮箱地址' });
      }

      const emailLower = normalizeEmail(email);

      // 检查邮箱是否已被其他用户使用
      const [existingUser] = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
      if (existingUser && existingUser.id !== userId) {
        return reply.code(400).send({ error: '该邮箱已被其他用户使用' });
      }

      // 验证邮箱验证码
      const codeResult = await verifyCode(
        emailLower,
        code,
        VerificationCodeType.EMAIL_BIND
      );

      if (!codeResult.valid) {
        return reply.code(400).send({
          error: codeResult.error || '邮箱验证码错误或已过期'
        });
      }

      // 更新邮箱
      await db.update(users).set({
        email: emailLower,
        isEmailVerified: true,
      }).where(eq(users.id, userId));

      // 删除已使用的验证码
      await deleteVerificationCode(
        emailLower,
        VerificationCodeType.EMAIL_BIND
      );

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      // 记录操作日志
      await fastify.oplog.add({
        action: 'email_bind',
        targetType: 'user',
        targetId: userId,
        moderatorId: userId,
        previousStatus: null,
        newStatus: emailLower,
        metadata: {
          newEmail: emailLower
        },
        ip: request.ip,
        targetLabel: user.username,
      });

      fastify.log.info(`[邮箱绑定] 用户 ${userId} 绑定邮箱: ${emailLower}`);

      return {
        message: '邮箱绑定成功',
        email: emailLower
      };
    } catch (error) {
      fastify.log.error(error, '[邮箱绑定] 验证失败');
      return reply.code(500).send({ error: '验证失败，请稍后重试' });
    }
  });

  // 绑定手机号 - 仅限当前无手机号的用户
  fastify.post('/me/bind-phone', {
    preHandler: [fastify.authenticate],
    // 账号安全类操作：被封禁用户仍可自救账号；纳入 auth 防爆破分级
    config: { skipBanCheck: true, rateLimitTier: 'auth' },
    schema: {
      tags: ['users'],
      description: '绑定手机号 - 仅限当前无手机号的用户',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['phone', 'code'],
        properties: {
          phone: { type: 'string', description: '要绑定的手机号' },
          code: { type: 'string', description: '手机验证码' },
          password: { type: 'string', description: '当前密码（可选，取决于系统设置）' },
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            phone: { type: ['string', 'null'] }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { phone, code, password } = request.body;
    const userId = request.user.id;

    // 获取当前用户信息
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 验证用户当前无手机号
    if (user.phone) {
      return reply.code(400).send({ error: '已绑定手机号，请使用修改手机号功能' });
    }

    // 检查是否需要密码验证（复用 phone_change_requires_password 设置，无密码用户跳过）
    const requiresPassword = await fastify.settings.get('phone_change_requires_password', true);
    if (requiresPassword && user.passwordHash) {
      if (!password) {
        return reply.code(400).send({ error: '请提供当前密码' });
      }
      const isValidPassword = await fastify.verifyPassword(password, user.passwordHash);
      if (!isValidPassword) {
        return reply.code(400).send({ error: '当前密码不正确' });
      }
    }

    try {
      // 验证手机号格式
      if (!isPhoneNumber(phone)) {
        return reply.code(400).send({ error: '请输入有效的手机号' });
      }

      const normalizedPhone = normalizePhone(phone);

      // 检查手机号是否已被其他用户使用
      const [existingUser] = await db.select().from(users).where(eq(users.phone, normalizedPhone)).limit(1);
      if (existingUser && existingUser.id !== userId) {
        return reply.code(400).send({ error: '该手机号已被其他用户使用' });
      }

      // 验证手机验证码
      const codeResult = await verifyCode(
        normalizedPhone,
        code,
        VerificationCodeType.PHONE_BIND
      );

      if (!codeResult.valid) {
        return reply.code(400).send({
          error: codeResult.error || '手机验证码错误或已过期'
        });
      }

      // 更新手机号
      await db.update(users).set({
        phone: normalizedPhone,
        isPhoneVerified: true,
      }).where(eq(users.id, userId));

      // 删除已使用的验证码
      await deleteVerificationCode(
        normalizedPhone,
        VerificationCodeType.PHONE_BIND
      );

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      // 记录操作日志
      await fastify.oplog.add({
        action: 'phone_bind',
        targetType: 'user',
        targetId: userId,
        moderatorId: userId,
        previousStatus: null,
        newStatus: normalizedPhone,
        metadata: {
          newPhone: normalizedPhone
        },
        ip: request.ip,
        targetLabel: user.username,
      });

      fastify.log.info(`[手机绑定] 用户 ${userId} 绑定手机号: ${normalizedPhone}`);

      return {
        message: '手机号绑定成功',
        phone: normalizedPhone
      };
    } catch (error) {
      fastify.log.error(error, '[手机绑定] 验证失败');
      return reply.code(500).send({ error: '验证失败，请稍后重试' });
    }
  });

  // 修改邮箱 - 统一的邮箱修改入口
  fastify.post('/me/change-email', {
    preHandler: [fastify.authenticate],
    config: { rateLimitTier: 'auth' },
    // 刻意不加 skipBanCheck：换邮箱会「释放」旧邮箱，被封禁用户可据此用原邮箱
    // 重新注册一个干净账号，构成封禁规避。改密码（自救）已放行，够用了。
    schema: {
      tags: ['users'],
      description: '修改邮箱 - 一次性验证旧邮箱和新邮箱',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['oldEmailCode', 'newEmail', 'newEmailCode'],
        properties: {
          password: { type: 'string', description: '当前密码（可选，取决于系统设置）' },
          oldEmailCode: { type: 'string', description: '旧邮箱验证码' },
          newEmail: { type: 'string', format: 'email', description: '新邮箱地址' },
          newEmailCode: { type: 'string', description: '新邮箱验证码' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            email: { type: ['string', 'null'] }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { password, oldEmailCode, newEmail, newEmailCode } = request.body;
    const userId = request.user.id;

    // 获取系统设置
    const allowEmailChange = await fastify.settings.get('allow_email_change', true);
    if (!allowEmailChange) {
      return reply.code(403).send({ error: '系统暂不允许修改邮箱' });
    }

    // 获取当前用户信息
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 检查是否需要密码验证（无密码用户跳过）
    const requiresPassword = await fastify.settings.get('email_change_requires_password', true);
    if (requiresPassword && user.passwordHash) {
      if (!password) {
        return reply.code(400).send({ error: '请提供当前密码' });
      }
      const isValidPassword = await fastify.verifyPassword(password, user.passwordHash);
      if (!isValidPassword) {
        return reply.code(400).send({ error: '当前密码不正确' });
      }
    }

    try {
      // 步骤 1：如果原邮箱已验证，则必须验证旧邮箱验证码
      if (user.isEmailVerified) {
        const oldEmailResult = await verifyCode(
          user.email,
          oldEmailCode,
          VerificationCodeType.EMAIL_CHANGE_OLD
        );

        if (!oldEmailResult.valid) {
          return reply.code(400).send({
            error: oldEmailResult.error || '旧邮箱验证码错误或已过期'
          });
        }
      }

      // 步骤 2：验证邮箱格式
      if (!isEmailAddress(newEmail)) {
        return reply.code(400).send({ error: '请输入有效的邮箱地址' });
      }

      const newEmailLower = normalizeEmail(newEmail);

      // 检查新邮箱是否已被其他用户使用
      const [existingUser] = await db.select().from(users).where(eq(users.email, newEmailLower)).limit(1);
      if (existingUser && existingUser.id !== userId) {
        return reply.code(400).send({ error: '该邮箱已被其他用户使用' });
      }

      // 步骤 3：验证新邮箱验证码
      const newEmailResult = await verifyCode(
        newEmailLower,
        newEmailCode,
        VerificationCodeType.EMAIL_CHANGE_NEW
      );

      if (!newEmailResult.valid) {
        return reply.code(400).send({
          error: newEmailResult.error || '新邮箱验证码错误或已过期'
        });
      }

      const oldEmail = user.email;

      // 步骤 4：更新邮箱
      await db.update(users).set({
        email: newEmailLower,
        isEmailVerified: true,
      }).where(eq(users.id, userId));

      // 删除已使用的验证码
      if (user.isEmailVerified) {
        await deleteVerificationCode(
          user.email,
          VerificationCodeType.EMAIL_CHANGE_OLD
        );
      }
      await deleteVerificationCode(
        newEmailLower,
        VerificationCodeType.EMAIL_CHANGE_NEW
      );

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      // 记录操作日志
      await fastify.oplog.add({
        action: 'email_change',
        targetType: 'user',
        targetId: userId,
        moderatorId: userId,
        previousStatus: oldEmail,
        newStatus: newEmailLower,
        metadata: {
          oldEmail,
          newEmail: newEmailLower
        },
        ip: request.ip,
        targetLabel: user.username,
      });

      fastify.log.info(`[邮箱修改] 完成邮箱更换: ${oldEmail} → ${newEmailLower}`);

      return {
        message: '邮箱修改成功',
        email: newEmailLower
      };
    } catch (error) {
      fastify.log.error(error, '[邮箱修改] 验证失败');
      return reply.code(500).send({ error: '验证失败，请稍后重试' });
    }
  });

  // 修改手机号 - 统一的手机号修改入口
  fastify.post('/me/change-phone', {
    preHandler: [fastify.authenticate],
    config: { rateLimitTier: 'auth' },
    // 刻意不加 skipBanCheck：换手机号会「释放」旧号码，而 /auth/phone-login 对
    // 未知号码是自动注册，被封禁用户可据此拿原号码开一个干净账号，构成封禁规避。
    schema: {
      tags: ['users'],
      description: '修改手机号 - 一次性验证旧手机号和新手机号',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['oldPhoneCode', 'newPhone', 'newPhoneCode'],
        properties: {
          password: { type: 'string', description: '当前密码（可选，取决于系统设置）' },
          oldPhoneCode: { type: 'string', description: '旧手机号验证码' },
          newPhone: { type: 'string', description: '新手机号' },
          newPhoneCode: { type: 'string', description: '新手机号验证码' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            phone: { type: ['string', 'null'] }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { password, oldPhoneCode, newPhone, newPhoneCode } = request.body;
    const userId = request.user.id;

    // 获取系统设置
    const allowPhoneChange = await fastify.settings.get('allow_phone_change', true);
    if (!allowPhoneChange) {
      return reply.code(403).send({ error: '系统暂不允许修改手机号' });
    }

    // 获取当前用户信息
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 检查用户是否有手机号
    if (!user.phone) {
      return reply.code(400).send({ error: '当前账号未绑定手机号' });
    }

    // 检查是否需要密码验证（无密码用户跳过）
    const requiresPassword = await fastify.settings.get('phone_change_requires_password', true);
    if (requiresPassword && user.passwordHash) {
      if (!password) {
        return reply.code(400).send({ error: '请提供当前密码' });
      }
      const isValidPassword = await fastify.verifyPassword(password, user.passwordHash);
      if (!isValidPassword) {
        return reply.code(400).send({ error: '当前密码不正确' });
      }
    }

    try {
      // 步骤 1：验证旧手机号验证码
      const oldPhoneResult = await verifyCode(
        user.phone,
        oldPhoneCode,
        VerificationCodeType.PHONE_CHANGE_OLD
      );

      if (!oldPhoneResult.valid) {
        return reply.code(400).send({
          error: oldPhoneResult.error || '旧手机号验证码错误或已过期'
        });
      }

      // 步骤 2：验证新手机号格式
      if (!isPhoneNumber(newPhone)) {
        return reply.code(400).send({ error: '请输入有效的手机号' });
      }

      const normalizedPhone = normalizePhone(newPhone);

      // 检查新手机号是否已被其他用户使用
      const [existingUser] = await db.select().from(users).where(eq(users.phone, normalizedPhone)).limit(1);
      if (existingUser && existingUser.id !== userId) {
        return reply.code(400).send({ error: '该手机号已被其他用户使用' });
      }

      // 步骤 3：验证新手机号验证码
      const newPhoneResult = await verifyCode(
        normalizedPhone,
        newPhoneCode,
        VerificationCodeType.PHONE_CHANGE_NEW
      );

      if (!newPhoneResult.valid) {
        return reply.code(400).send({
          error: newPhoneResult.error || '新手机号验证码错误或已过期'
        });
      }

      const oldPhone = user.phone;

      // 步骤 4：更新手机号
      await db.update(users).set({
        phone: normalizedPhone,
        isPhoneVerified: true,
      }).where(eq(users.id, userId));

      // 删除已使用的验证码
      await deleteVerificationCode(
        user.phone,
        VerificationCodeType.PHONE_CHANGE_OLD
      );
      await deleteVerificationCode(
        normalizedPhone,
        VerificationCodeType.PHONE_CHANGE_NEW
      );

      // 清除用户缓存
      await fastify.clearUserCache(userId);

      // 记录操作日志
      await fastify.oplog.add({
        action: 'phone_change',
        targetType: 'user',
        targetId: userId,
        moderatorId: userId,
        previousStatus: oldPhone,
        newStatus: normalizedPhone,
        metadata: {
          oldPhone,
          newPhone: normalizedPhone
        },
        ip: request.ip,
        targetLabel: user.username,
      });

      fastify.log.info(`[手机号修改] 完成手机号更换: ${oldPhone} → ${normalizedPhone}`);

      return {
        message: '手机号修改成功',
        phone: normalizedPhone
      };
    } catch (error) {
      fastify.log.error(error, '[手机号修改] 验证失败');
      return reply.code(500).send({ error: '验证失败，请稍后重试' });
    }
  });

  // 关注/粉丝路由已迁入 extensions/social/routes/follows.js

  // 管理员更新用户
  fastify.patch('/:userId', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['users'],
      description: '更新用户信息（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        properties: {
          username: { type: 'string', minLength: 3, maxLength: 50 },
          email: { type: 'string', format: 'email' },
          name: { type: 'string', maxLength: 255 },
          role: { type: 'string', enum: ['user', 'admin'] },
          isEmailVerified: { type: 'boolean' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            username: { type: 'string' },
            email: { type: ['string', 'null'] },
            name: { type: 'string' },
            role: { type: 'string' },
            isEmailVerified: { type: 'boolean' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { userId } = request.params;
    const { username, email, name, role, isEmailVerified } = request.body;

    // 检查用户是否存在
    const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!targetUser) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, targetUser);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('update', manageCheck.code) });
    }

    const updates = {};

    // 如果修改用户名，需要验证格式和唯一性
    if (username !== undefined && username !== targetUser.username) {
      const normalizedUsername = normalizeUsername(username);
      const reservedUsernamesRaw = await fastify.settings.get('reserved_usernames', null);
      const usernameValidation = validateUsername(normalizedUsername, {
        reservedUsernames: parseReservedUsernames(reservedUsernamesRaw),
      });

      if (!usernameValidation.valid) {
        return reply.code(400).send({ error: usernameValidation.error });
      }

      const [existingUsername] = await db.select().from(users).where(eq(users.username, normalizedUsername)).limit(1);
      if (existingUsername && existingUsername.id !== userId) {
        return reply.code(400).send({ error: '用户名已被占用' });
      }

      updates.username = normalizedUsername;
    }

    // 如果修改邮箱，需要验证唯一性
    if (email !== undefined && email !== targetUser.email) {
      const normalizedEmail = normalizeEmail(email);
      
      const [existingEmail] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
      if (existingEmail && existingEmail.id !== userId) {
        return reply.code(400).send({ error: '邮箱已被注册' });
      }

      updates.email = normalizedEmail;
    }

    // 其他字段直接更新
    if (name !== undefined) updates.name = name;
    if (role !== undefined) updates.role = role;
    if (isEmailVerified !== undefined) updates.isEmailVerified = isEmailVerified;

    updates.updatedAt = new Date();

    // 如果没有要更新的字段，返回当前用户信息
    if (Object.keys(updates).length === 1 && updates.updatedAt) {
      delete targetUser.passwordHash;
      return targetUser;
    }

    const [updatedUser] = await db.update(users).set(updates).where(eq(users.id, userId)).returning();

    // 清除用户缓存
    await fastify.clearUserCache(userId);

    delete updatedUser.passwordHash;

    return updatedUser;
  });

  // 删除用户（仅管理员）
  fastify.delete('/:userId', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['users'],
      description: '删除用户（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'number' }
        }
      },
      querystring: {
        type: 'object',
        properties: {
          permanent: { type: 'boolean', default: false }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { userId } = request.params;
    const { permanent = false } = request.query;

    // 检查用户是否存在
    const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!targetUser) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, targetUser);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('delete', manageCheck.code) });
    }

    if (permanent) {
      // 硬删除前先执行各业务模块注册的同步清理钩子（如解除非 cascade 外键关联、采集待删文件快照）
      const lifecycleCtx = {};
      if (fastify.userLifecycle) {
        await fastify.userLifecycle.runBeforeDelete(userId, lifecycleCtx);
      }

      await db.delete(users).where(eq(users.id, userId));

      // 数据库删除成功后再执行不可逆外部资源清理（如对象存储物理文件）
      if (fastify.userLifecycle?.runAfterDelete) {
        await fastify.userLifecycle.runAfterDelete(userId, lifecycleCtx);
      }

      // 触发用户删除事件
      if (fastify.eventBus) {
        fastify.eventBus.emit(EVENTS.USER_DELETED, {
          userId,
          username: targetUser.username,
        });
      }

      return { message: '用户已彻底删除' };
    } else {
      // 软删除
      await db.update(users).set({
        isDeleted: true,
        deletedAt: new Date(),
      }).where(eq(users.id, userId));
      await fastify.clearUserCache(userId);
      return { message: '用户已删除' };
    }
  });

  // 更新用户角色（仅管理员）
  fastify.put('/:userId/roles', {
    preHandler: [fastify.requirePermission('dashboard.roles')],
    schema: {
      tags: ['users'],
      description: '更新用户角色（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'number' }
        }
      },
      body: {
        type: 'object',
        required: ['roleIds'],
        properties: {
          roleIds: {
            type: 'array',
            items: { type: 'number' },
            minItems: 0,
            description: '要分配给用户的角色ID列表'
          }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            roles: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'number' },
                  slug: { type: 'string' },
                  name: { type: 'string' }
                }
              }
            }
          }
        }
      }
    }
  }, async (request, reply) => {
    const { userId } = request.params;
    const { roleIds } = request.body;

    // 检查用户是否存在
    const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!targetUser) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const manageCheck = await checkCanManageUser(request.user.id, targetUser);
    if (!manageCheck.allowed) {
      return reply.code(403).send({ error: getManageUserError('update_roles', manageCheck.code) });
    }

    // 校验所有 roleId 是否存在
    const uniqueRequestedRoleIds = [...new Set(roleIds)];
    if (uniqueRequestedRoleIds.length > 0) {
      const existingRoles = await db
        .select({ id: roles.id })
        .from(roles)
        .where(inArray(roles.id, uniqueRequestedRoleIds));
      const existingRoleIds = new Set(existingRoles.map(r => r.id));
      const invalidRoleIds = uniqueRequestedRoleIds.filter(id => !existingRoleIds.has(id));
      if (invalidRoleIds.length > 0) {
        return reply.code(400).send({ error: `以下角色ID不存在: ${invalidRoleIds.join(', ')}` });
      }
    }

    // 保护扩展托管角色（如会员等级绑定的角色），防止人工编辑误改 expiresAt 或手动强行增删
    const managedRolesMap = fastify.roleLifecycle?.getManagedRoles
      ? await fastify.roleLifecycle.getManagedRoles()
      : new Map();

    const currentUserRoles = await db
      .select()
      .from(userRoles)
      .where(eq(userRoles.userId, userId));

    const currentManagedRoleIds = new Set(
      currentUserRoles
        .filter((ur) => managedRolesMap.has(ur.roleId))
        .map((ur) => ur.roleId)
    );

    // 若请求中试图手动新增一个用户当前并不拥有的托管角色，直接提示应通过对应扩展操作
    for (const rid of uniqueRequestedRoleIds) {
      if (managedRolesMap.has(rid) && !currentManagedRoleIds.has(rid)) {
        const meta = managedRolesMap.get(rid);
        return reply.code(400).send({
          error: `角色已由「${meta?.label || '系统扩展'}」托管，请前往对应管理页面授予或变更，勿在此手动分配`,
        });
      }
    }

    // 仅替换非托管角色，保留托管角色行及其 expiresAt 原样不动
    const nonManagedRequestedIds = uniqueRequestedRoleIds.filter((rid) => !managedRolesMap.has(rid));
    const nonManagedCurrentIds = currentUserRoles
      .filter((ur) => !managedRolesMap.has(ur.roleId))
      .map((ur) => ur.roleId);

    await db.transaction(async (tx) => {
      if (nonManagedCurrentIds.length > 0) {
        await tx
          .delete(userRoles)
          .where(
            and(
              eq(userRoles.userId, userId),
              inArray(userRoles.roleId, nonManagedCurrentIds)
            )
          );
      }

      if (nonManagedRequestedIds.length > 0) {
        const newUserRoles = nonManagedRequestedIds.map((roleId) => ({
          userId,
          roleId,
          assignedBy: request.user.id,
          assignedAt: new Date(),
        }));
        await tx.insert(userRoles).values(newUserRoles).onConflictDoNothing();
      }
    });

    // 获取更新后的角色
    const updatedRoles = await db
      .select({
        id: roles.id,
        slug: roles.slug,
        name: roles.name,
        color: roles.color,
        icon: roles.icon,
        priority: roles.priority,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, userId))
      .orderBy(desc(roles.priority));

    // 同步更新 users.role 兼容字段，避免 RBAC 管理员与旧字段失步
    const hasAdminRole = updatedRoles.some((r) => r.slug === 'admin');
    await db
      .update(users)
      .set({ role: hasAdminRole ? 'admin' : 'user' })
      .where(eq(users.id, userId));

    // 清除用户缓存
    await fastify.clearUserCache(userId);

    // 同时清除权限缓存
    await permission.clearUserPermissionCache(userId);

    return {
      message: '用户角色已更新',
      roles: updatedRoles
    };
  });

  // ============ 账号注销相关端点 ============

  // 用户自助注销
  fastify.post('/me/request-deletion', {
    preHandler: [fastify.authenticate],
    config: { rateLimitTier: 'auth' },
    schema: {
      tags: ['users'],
      description: '用户自助注销账号',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        properties: {
          password: { type: 'string' },
          confirmText: { type: 'string' },
          reason: { type: 'string', maxLength: 500 },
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
  }, async (request, reply) => {
    // 检查注销功能是否开放
    const deletionEnabled = await fastify.settings.get('account_deletion_enabled', true);
    if (!deletionEnabled) {
      return reply.code(403).send({ error: '账号注销功能未开放' });
    }

    const userId = request.user.id;
    const { password, confirmText, reason } = request.body;

    // 获取用户信息
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 已停用账号不可重复请求
    if (user.isDeleted) {
      return reply.code(400).send({ error: '账号已处于停用状态' });
    }

    // 禁止管理员自注销（同时检查 role 字段和 RBAC 角色）
    const isAdmin = user.role === 'admin' || await permission.hasRole(userId, 'admin');
    if (isAdmin) {
      return reply.code(403).send({ error: '管理员账号不可自行注销，请联系其他管理员处理' });
    }

    // 身份验证
    if (user.passwordHash) {
      // 有密码的用户必须输入密码
      if (!password) {
        return reply.code(400).send({ error: '请输入密码以确认注销' });
      }
      const isValid = await fastify.verifyPassword(password, user.passwordHash);
      if (!isValid) {
        return reply.code(400).send({ error: '密码不正确' });
      }
    } else {
      // OAuth-only 用户须输入确认文本
      if (confirmText !== 'DELETE') {
        return reply.code(400).send({ error: '请输入 DELETE 以确认注销' });
      }
    }

    // 软删除 + 记录注销请求时间
    await db.update(users).set({
      isDeleted: true,
      deletedAt: new Date(),
      deletionRequestedAt: new Date(),
      deletionReason: reason || null,
    }).where(eq(users.id, userId));

    // 记录审计日志（匿名化后管理员仍可追溯）
    await fastify.oplog.add({
      action: 'request_deletion',
      targetType: 'user',
      targetId: userId,
      moderatorId: userId,
      reason: reason || null,
      previousStatus: 'active',
      newStatus: 'pending_deletion',
      metadata: {
        username: user.username,
        email: user.email,
        name: user.name,
      },
      ip: request.ip,
      targetLabel: user.username,
    });

    // 清除所有 sessions（立即登出所有设备）
    await db.delete(sessions).where(eq(sessions.userId, userId));

    // 清除用户缓存
    await fastify.clearUserCache(userId);

    // 触发注销请求事件
    if (fastify.eventBus) {
      fastify.eventBus.emit(EVENTS.USER_DELETION_REQUESTED, {
        userId,
        username: user.username,
      });
    }

    const cooldownDays = await fastify.settings.get('account_deletion_cooldown_days', 30);
    return { message: cooldownDays > 0 ? `注销请求已提交，账号已停用。${cooldownDays}天内可联系管理员恢复。` : '注销请求已提交，账号已停用。' };
  });

  // 管理员恢复注销用户
  fastify.post('/:userId/restore', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['users'],
      description: '恢复待注销用户（管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'number' },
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
  }, async (request, reply) => {
    const { userId } = request.params;

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    // 已匿名化的用户不可恢复（PII 已清除，恢复后无法登录）
    if (user.username?.startsWith('~deleted_')) {
      return reply.code(400).send({ error: '该用户已匿名化，无法恢复' });
    }

    if (!user.isDeleted || !user.deletionRequestedAt) {
      return reply.code(400).send({ error: '该用户不在注销待处理状态' });
    }

    // 检查是否在冷静期内
    const cooldownDays = await fastify.settings.get('account_deletion_cooldown_days', 30);
    if (cooldownDays > 0) {
      const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
      const threshold = new Date(Date.now() - cooldownMs);
      if (new Date(user.deletionRequestedAt) < threshold) {
        return reply.code(400).send({ error: `已超过${cooldownDays}天冷静期，无法恢复` });
      }
    }

    // 恢复用户
    await db.update(users).set({
      isDeleted: false,
      deletedAt: null,
      deletionRequestedAt: null,
      deletionReason: null,
    }).where(eq(users.id, userId));

    // 记录审计日志
    await fastify.oplog.add({
      action: 'restore',
      targetType: 'user',
      targetId: userId,
      moderatorId: request.user.id,
      previousStatus: 'pending_deletion',
      newStatus: 'active',
      ip: request.ip,
      targetLabel: user.username,
    });

    await fastify.clearUserCache(userId);

    return { message: '用户已恢复' };
  });

  // 管理员手动触发匿名化
  fastify.post('/:userId/anonymize', {
    preHandler: [fastify.requirePermission('dashboard.users')],
    schema: {
      tags: ['users'],
      description: '匿名化用户数据（管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'number' },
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
  }, async (request, reply) => {
    const { userId } = request.params;

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    if (!user.isDeleted) {
      return reply.code(400).send({ error: '只能匿名化已删除的用户' });
    }

    if (user.username?.startsWith('~deleted_')) {
      return reply.code(400).send({ error: '该用户已匿名化，无需重复操作' });
    }

    // 在匿名化之前记录审计日志（之后 PII 将被清除）
    await fastify.oplog.add({
      action: 'anonymize',
      targetType: 'user',
      targetId: userId,
      moderatorId: request.user.id,
      previousStatus: 'deleted',
      newStatus: 'anonymized',
      metadata: {
        username: user.username,
        email: user.email,
        name: user.name,
        deletionReason: user.deletionReason,
      },
      ip: request.ip,
      targetLabel: user.username,
    });

    await anonymizeUser(userId);
    await fastify.clearUserCache(userId);

    // 触发用户删除事件
    if (fastify.eventBus) {
      fastify.eventBus.emit(EVENTS.USER_DELETED, {
        userId,
        username: user.username,
      });
    }

    return { message: '用户数据已匿名化' };
  });

}
