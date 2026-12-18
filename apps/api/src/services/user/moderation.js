import db from '../../db/index.js';
import { users, userRoles, roles } from '../../db/schema.js';
import { and, eq, gt, isNull, or } from 'drizzle-orm';

/**
 * 拒绝管理目标用户的原因码
 */
export const USER_MANAGE_DENY_CODES = {
  INVALID: 'invalid',
  SELF: 'self',
  FOUNDER: 'founder',
  ADMIN_REQUIRES_FOUNDER: 'admin_requires_founder',
};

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
