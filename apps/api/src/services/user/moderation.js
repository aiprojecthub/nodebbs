import db from '../../db/index.js';
import { users, userRoles, roles } from '../../db/schema.js';
import { and, eq, gt, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import { EVENTS } from '../../constants/events.js';
import { createServiceError } from '../../utils/http-helpers.js';

/**
 * 通用封禁时长选项（单位：分钟；null 表示永久封禁）
 */
export const BAN_DURATION_OPTIONS = [
  { value: 1440, label: '封禁 1 天' },
  { value: 4320, label: '封禁 3 天' },
  { value: 10080, label: '封禁 7 天' },
  { value: 43200, label: '封禁 30 天' },
  { value: null, label: '永久封禁' },
];

/**
 * 临时封禁时长上限（单位：分钟，100 年 = 36500 天 = 52560000 分钟，防止 Date 溢出）
 */
export const MAX_BAN_DURATION_MINUTES = 36500 * 1440;

/**
 * 将封禁时长（分钟）格式化为可读中文文案
 * @param {number|null|undefined} durationMinutes
 * @returns {string}
 */
export function formatBanDurationLabel(durationMinutes) {
  if (durationMinutes == null) return '永久封禁';
  const matched = BAN_DURATION_OPTIONS.find((item) => item.value === durationMinutes);
  if (matched) return matched.label;
  if (durationMinutes % 1440 === 0) {
    return `封禁 ${durationMinutes / 1440} 天`;
  }
  if (durationMinutes % 60 === 0) {
    return `封禁 ${durationMinutes / 60} 小时`;
  }
  return `封禁 ${durationMinutes} 分钟`;
}

/**
 * 拒绝管理目标用户的原因码
 */
export const USER_MANAGE_DENY_CODES = {
  INVALID: 'invalid',
  SELF: 'self',
  FOUNDER: 'founder',
  ADMIN_REQUIRES_FOUNDER: 'admin_requires_founder',
};

const MANAGE_USER_ERRORS = {
  ban: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能封禁自己',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能封禁第一个管理员（创始人）',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以封禁其他管理员',
  },
  warn: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能警告自己',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能警告第一个管理员（创始人）',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以警告其他管理员',
  },
  unban: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能解封自己',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能操作第一个管理员（创始人）',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以解封其他管理员',
  },
  change_role: {
    [USER_MANAGE_DENY_CODES.SELF]: '不能修改自己的角色',
    [USER_MANAGE_DENY_CODES.FOUNDER]: '不能修改第一个管理员（创始人）的角色',
    [USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER]: '只有第一个管理员可以修改其他管理员的角色',
  },
};

export function getManageUserError(action, code) {
  return MANAGE_USER_ERRORS[action]?.[code] || '无权执行此操作';
}

/**
 * 校验并规范化封禁时长（单位：分钟）
 * - null / undefined 表示永久封禁
 * - 临时封禁必须为 1 至 MAX_BAN_DURATION_MINUTES（36500 天）之间的有限正整数
 * @param {number|null|undefined} duration
 * @returns {number|null}
 */
export function validateBanDuration(duration) {
  if (duration === null || duration === undefined) {
    return null;
  }
  if (
    typeof duration === 'boolean' ||
    (typeof duration === 'string' && duration.trim() === '')
  ) {
    throw createServiceError(
      400,
      `封禁时长无效，请填写 1 至 ${MAX_BAN_DURATION_MINUTES} 之间的正整数（单位：分钟），或留空表示永久封禁`,
      'INVALID_BAN_DURATION'
    );
  }
  const numeric = typeof duration === 'number' ? duration : Number(duration);
  if (
    !Number.isFinite(numeric) ||
    !Number.isInteger(numeric) ||
    numeric < 1 ||
    numeric > MAX_BAN_DURATION_MINUTES
  ) {
    throw createServiceError(
      400,
      `封禁时长无效，请填写 1 至 ${MAX_BAN_DURATION_MINUTES} 之间的正整数（单位：分钟），或留空表示永久封禁`,
      'INVALID_BAN_DURATION'
    );
  }
  return numeric;
}

/**
 * 在指定数据库执行器（db 或事务 tx）内写入用户封禁状态
 * @param {object} executor - db 或 Drizzle tx
 * @param {{ userId: number, moderatorId: number, duration?: number|null, publicReason?: string|null }} params
 */
export async function applyUserBanDb(
  executor,
  { userId, moderatorId, duration = null, publicReason = null }
) {
  const parsedDuration = validateBanDuration(duration);
  const bannedUntil = parsedDuration !== null
    ? new Date(Date.now() + parsedDuration * 60 * 1000)
    : null;

  if (bannedUntil && Number.isNaN(bannedUntil.getTime())) {
    throw createServiceError(400, '封禁截止时间超出有效范围', 'INVALID_BAN_DURATION');
  }

  const [updated] = await executor
    .update(users)
    .set({
      isBanned: true,
      bannedUntil,
      bannedReason: publicReason || null,
      bannedBy: moderatorId,
    })
    .where(eq(users.id, userId))
    .returning();

  return {
    user: updated,
    duration: parsedDuration,
    bannedUntil,
  };
}

/**
 * 事务内行锁校验并执行封禁（防止永久封禁或更长临时封禁被降级覆盖）
 * 供内容审核与举报处置复用，确保并发下封禁边界一致。
 */
export async function applyUserBanGuardedInTx(
  tx,
  {
    userId,
    moderatorId,
    duration = null,
    publicReason = null,
    now = new Date(),
  }
) {
  const parsedDuration = validateBanDuration(duration);
  const [lockedUser] = await tx
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .for('update')
    .limit(1);

  if (!lockedUser || lockedUser.isDeleted) {
    throw createServiceError(404, '目标用户不存在或已注销');
  }

  if (isUserEffectivelyBanned(lockedUser)) {
    const incomingUntilMs =
      parsedDuration !== null
        ? now.getTime() + parsedDuration * 60 * 1000
        : Infinity;
    const existingUntilMs = lockedUser.bannedUntil
      ? new Date(lockedUser.bannedUntil).getTime()
      : Infinity;
    if (existingUntilMs >= incomingUntilMs) {
      throw createServiceError(
        409,
        !lockedUser.bannedUntil
          ? '该用户已处于永久封禁状态，无法降级覆盖为更短期限封禁'
          : '该用户已处于更长期限的封禁状态，无法降级覆盖封禁',
        'USER_ALREADY_BANNED'
      );
    }
  }

  return applyUserBanDb(tx, {
    userId,
    moderatorId,
    duration: parsedDuration,
    publicReason,
  });
}

/**
 * 封禁落库后的统一副作用（审计日志 + 清用户缓存 + 广播 USER_BANNED 事件）
 */
export async function finalizeUserBanEffects(
  fastify,
  { user, moderatorId, duration, bannedUntil, auditReason = null, publicReason = null, ip, metadata = {} }
) {
  await fastify.oplog.add({
    action: 'ban',
    targetType: 'user',
    targetId: user.id,
    moderatorId,
    reason: auditReason || publicReason || null,
    previousStatus: 'active',
    newStatus: 'banned',
    metadata: { duration, bannedUntil, ...metadata },
    ip,
    targetLabel: user.username,
  });

  await fastify.clearUserCache(user.id);

  fastify.eventBus?.emit(EVENTS.USER_BANNED, {
    userId: user.id,
    username: user.username,
    bannedBy: moderatorId,
    reason: publicReason || null,
    bannedUntil: bannedUntil ? bannedUntil.toISOString() : null,
  });
}

/**
 * 判断用户当前是否处于有效封禁状态（临时封禁已过期视作未封禁）
 * @param {Object|null|undefined} user
 * @returns {boolean}
 */
export function isUserEffectivelyBanned(user) {
  return Boolean(
    user?.isBanned && (!user.bannedUntil || new Date(user.bannedUntil) > new Date())
  );
}

/**
 * 判断指定用户当前是否持有有效的 RBAC 管理员（admin）角色
 * @param {number} userId
 * @returns {Promise<boolean>}
 */
export async function hasActiveAdminRole(userId) {
  if (!userId) return false;

  const now = new Date();
  const [adminRow] = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(
      and(
        eq(userRoles.userId, userId),
        eq(roles.slug, 'admin'),
        or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now))
      )
    )
    .limit(1);

  return Boolean(adminRow);
}

/**
 * 判断除指定用户外，系统内是否存在其他持有有效 RBAC admin 角色的管理员
 * 用于单管理员站点避免针对自身的举报成为不可关闭死锁。
 * @param {number} excludeUserId
 * @returns {Promise<boolean>}
 */
export async function hasOtherActiveAdmin(excludeUserId) {
  const now = new Date();
  const conditions = [
    eq(roles.slug, 'admin'),
    or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
    eq(users.isDeleted, false),
    or(
      eq(users.isBanned, false),
      and(isNotNull(users.bannedUntil), lte(users.bannedUntil, now))
    ),
  ];
  if (excludeUserId) {
    conditions.push(ne(userRoles.userId, excludeUserId));
  }

  const [otherAdmin] = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(users, eq(userRoles.userId, users.id))
    .where(and(...conditions))
    .limit(1);

  return Boolean(otherAdmin);
}

/**
 * 获取第一个管理员（创始人）的用户 ID（优先按 RBAC 有效 admin 角色、按 userId 升序，兜底兼容旧 users.role）
 * @returns {Promise<number|null>}
 */
export async function getFounderId() {
  const now = new Date();
  const [firstRbacAdmin] = await db
    .select({ id: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(
      and(
        eq(roles.slug, 'admin'),
        or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now))
      )
    )
    .orderBy(userRoles.userId)
    .limit(1);

  if (firstRbacAdmin?.id) {
    return firstRbacAdmin.id;
  }

  const [firstLegacyAdmin] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .orderBy(users.id)
    .limit(1);

  return firstLegacyAdmin?.id ?? null;
}

/**
 * 同步判定当前操作者是否可以管理目标用户（适用于已预取 founderId 与 RBAC 角色的列表场景，避免 N+1 查询）
 * @param {number|null|undefined} actorId - 当前操作者用户 ID
 * @param {Object|null|undefined} targetUser - 目标用户对象（至少包含 id）
 * @param {{ founderId?: number|null, isTargetAdmin?: boolean }} [options]
 * @returns {{ allowed: boolean, code: string|null }}
 */
export function evaluateCanManageUser(
  actorId,
  targetUser,
  { founderId = null, isTargetAdmin } = {}
) {
  if (!actorId || !targetUser) {
    return { allowed: false, code: USER_MANAGE_DENY_CODES.INVALID };
  }

  if (targetUser.id === actorId) {
    return { allowed: false, code: USER_MANAGE_DENY_CODES.SELF };
  }

  const targetIsAdmin = isTargetAdmin ?? targetUser.role === 'admin';
  if (targetIsAdmin) {
    if (founderId && targetUser.id === founderId) {
      return { allowed: false, code: USER_MANAGE_DENY_CODES.FOUNDER };
    }
    if (!founderId || actorId !== founderId) {
      return { allowed: false, code: USER_MANAGE_DENY_CODES.ADMIN_REQUIRES_FOUNDER };
    }
  }

  return { allowed: true, code: null };
}

/**
 * 异步校验当前操作者是否可以管理目标用户（基于 RBAC 有效 admin 角色，遵循禁止操作自己及创始人/管理员层级规则）
 * @param {number} actorId - 当前操作者用户 ID
 * @param {Object} targetUser - 目标用户对象（至少包含 id）
 * @returns {Promise<{ allowed: boolean, code: string|null }>}
 */
export async function checkCanManageUser(actorId, targetUser) {
  if (!actorId || !targetUser) {
    return { allowed: false, code: USER_MANAGE_DENY_CODES.INVALID };
  }

  if (targetUser.id === actorId) {
    return { allowed: false, code: USER_MANAGE_DENY_CODES.SELF };
  }

  const isTargetAdmin = await hasActiveAdminRole(targetUser.id);
  const founderId = isTargetAdmin ? await getFounderId() : null;
  return evaluateCanManageUser(actorId, targetUser, { founderId, isTargetAdmin });
}
