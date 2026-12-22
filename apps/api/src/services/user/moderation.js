import db from '../../db/index.js';
import { users, userRoles, roles } from '../../db/schema.js';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { EVENTS } from '../../constants/events.js';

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
 * 在指定数据库执行器（db 或事务 tx）内写入用户封禁状态
 * @param {object} executor - db 或 Drizzle tx
 * @param {{ userId: number, moderatorId: number, duration?: number|null, publicReason?: string|null }} params
 */
export async function applyUserBanDb(
  executor,
  { userId, moderatorId, duration = null, publicReason = null }
) {
  const parsedDuration = duration != null && Number(duration) > 0 ? Number(duration) : null;
  const bannedUntil = parsedDuration
    ? new Date(Date.now() + parsedDuration * 60 * 1000)
    : null;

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
