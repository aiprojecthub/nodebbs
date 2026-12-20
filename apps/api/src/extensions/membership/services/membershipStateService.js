import db from '../../../db/index.js';
import { userRoles } from '../../../db/rbac-schema.js';
import { membershipPlans, userMemberships, membershipOrders } from '../schema.js';
import { eq, ne, and, or, desc, gt, isNull, isNotNull, sql } from 'drizzle-orm';
import { computeStackedExpiry, recomputeExpiryFromGrants } from '../../../utils/duration.js';
import { generateOrderNo, scopeIdempotencyKey } from '../../../utils/commerce.js';

export const SECONDS_PER_DAY = 86400;

export function memberErr(message, statusCode = 400, code = 'MEMBERSHIP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

export function generateMembershipOrderNo() {
  return generateOrderNo('MO');
}

export function scopeMembershipIdempotencyKey(userId, rawKey) {
  return scopeIdempotencyKey(`member:${userId}`, rawKey);
}

/**
 * 规范化权益卖点列表（仅支持字符串数组或换行分隔字符串）
 */
export function normalizeFeatures(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/\r?\n/);
  return list
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 30);
}

/**
 * 批量失效用户 RBAC 权限与基础信息缓存（仅在事务提交后调用）
 */
export function clearUserPermissionCaches(fastify, userIds = []) {
  if (!fastify) return;
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  for (const uid of uniqueIds) {
    if (fastify.permission?.clearUserPermissionCache) {
      fastify.permission.clearUserPermissionCache(uid).catch(() => {});
    }
    if (fastify.clearUserCache) {
      fastify.clearUserCache(uid).catch(() => {});
    }
  }
}

/**
 * 构建会员订单不可变快照
 */
export function buildPlanSnapshot(plan, sku = null, durationDaysOverride = undefined) {
  const durationDays =
    durationDaysOverride !== undefined ? durationDaysOverride : (sku?.durationDays ?? null);
  return {
    planId: plan.id,
    planSlug: plan.slug,
    planName: plan.name,
    tierLevel: plan.tierLevel,
    color: plan.color || null,
    skuId: sku?.id || null,
    skuName: sku?.name || (durationDays ? `${durationDays} 天` : '终身会员'),
    billingCycle: sku?.billingCycle || (durationDays ? 'custom' : 'lifetime'),
    durationDays,
  };
}

/**
 * 判断一条 user_memberships 记录在当前时刻是否有效
 */
export function isMembershipRecordActive(record, now = new Date()) {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt === null) return true;
  return new Date(record.expiresAt).getTime() > now.getTime();
}

/**
 * 同步用户在指定角色上的 RBAC 绑定（并行多等级模型：每个等级只维护自己绑定的 roleId）
 */
export async function syncUserPlanRole(
  tx,
  fastify,
  userId,
  roleId,
  { active, expiresAt = null, onAfterCommit = null }
) {
  if (!roleId) return;

  if (active) {
    await tx
      .insert(userRoles)
      .values({
        userId,
        roleId,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        assignedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [userRoles.userId, userRoles.roleId],
        set: {
          expiresAt: expiresAt ? new Date(expiresAt) : null,
        },
      });
  } else {
    await tx
      .delete(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.roleId, roleId)));
  }

  const flush = () => clearUserPermissionCaches(fastify, [userId]);
  if (typeof onAfterCommit === 'function') {
    onAfterCommit(flush);
  } else {
    flush();
  }
}

/**
 * 校验用户是否可购买指定等级（仅当已永久持有同一等级时拦截）
 */
export async function assertCanAcquirePlan(tx, userId, plan, now = new Date()) {
  const [existing] = await tx
    .select()
    .from(userMemberships)
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.planId, plan.id)))
    .limit(1);

  if (existing && isMembershipRecordActive(existing, now) && existing.expiresAt === null) {
    throw memberErr(`您已是「${plan.name}」终身会员，无需重复购买`, 400, 'ALREADY_LIFETIME');
  }
  return existing || null;
}

/**
 * 在事务内授予用户指定会员等级时长（复用 utils/duration.js 叠加算法）
 */
export async function grantPlanDurationInTx(
  tx,
  fastify,
  { userId, plan, durationDays = null, source = 'purchase', orderNo = null, now = new Date(), onAfterCommit = null }
) {
  const existing = await assertCanAcquirePlan(tx, userId, plan, now);
  const currentlyActive = isMembershipRecordActive(existing, now);

  const { expiresAt } = computeStackedExpiry(
    currentlyActive ? existing.expiresAt : null,
    durationDays,
    now,
    { exists: currentlyActive }
  );

  const nextStartsAt = currentlyActive && existing.startsAt ? existing.startsAt : now;
  const actionType = source === 'admin_grant' ? 'admin_grant' : currentlyActive ? 'renew' : 'purchase';

  const [saved] = await tx
    .insert(userMemberships)
    .values({
      userId,
      planId: plan.id,
      status: 'active',
      startsAt: nextStartsAt,
      expiresAt,
      source,
      lastOrderNo: orderNo,
      expiringNotifiedAt: null,
      revokedReason: null,
      revokedBy: null,
      revokedAt: null,
    })
    .onConflictDoUpdate({
      target: [userMemberships.userId, userMemberships.planId],
      set: {
        status: 'active',
        startsAt: nextStartsAt,
        expiresAt,
        source,
        lastOrderNo: orderNo,
        expiringNotifiedAt: null,
        revokedReason: null,
        revokedBy: null,
        revokedAt: null,
        updatedAt: now,
      },
    })
    .returning();

  await syncUserPlanRole(tx, fastify, userId, plan.roleId, {
    active: true,
    expiresAt,
    onAfterCommit,
  });

  return {
    record: saved,
    actionType,
    expiresAt,
  };
}

/**
 * 退款后基于该等级剩余有效订单按时间正序重放重算到期时间（复用 utils/duration.js，彻底消除多单扣减偏差）
 */
export async function recomputeUserPlanAfterRefund(
  tx,
  fastify,
  { userId, plan, excludeOrderId, now = new Date(), onAfterCommit = null }
) {
  const [record] = await tx
    .select()
    .from(userMemberships)
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.planId, plan.id)))
    .limit(1);

  if (!record || record.status === 'revoked') {
    return null;
  }

  const remainingOrders = await tx
    .select({
      fulfilledAt: membershipOrders.fulfilledAt,
      createdAt: membershipOrders.createdAt,
      planSnapshot: membershipOrders.planSnapshot,
      metadata: membershipOrders.metadata,
    })
    .from(membershipOrders)
    .where(
      and(
        eq(membershipOrders.userId, userId),
        eq(membershipOrders.planId, plan.id),
        eq(membershipOrders.status, 'fulfilled'),
        ne(membershipOrders.id, excludeOrderId)
      )
    );

  const grants = remainingOrders.map((o) => ({
    grantedAt: o.fulfilledAt || o.createdAt,
    durationDays:
      o.planSnapshot?.durationDays !== undefined
        ? o.planSnapshot.durationDays
        : (o.metadata?.durationDays ?? null),
  }));

  const recomputed = recomputeExpiryFromGrants(grants);
  const stillActive =
    recomputed.hasAny &&
    (recomputed.isPermanent || (recomputed.expiresAt && recomputed.expiresAt.getTime() > now.getTime()));

  const nextStatus = stillActive ? 'active' : 'expired';
  const nextExpiresAt = stillActive
    ? recomputed.isPermanent
      ? null
      : recomputed.expiresAt
    : (recomputed.expiresAt || now);

  const [updated] = await tx
    .update(userMemberships)
    .set({
      status: nextStatus,
      expiresAt: nextExpiresAt,
      expiringNotifiedAt: null,
      updatedAt: now,
    })
    .where(eq(userMemberships.id, record.id))
    .returning();

  await syncUserPlanRole(tx, fastify, userId, plan.roleId, {
    active: stillActive,
    expiresAt: nextExpiresAt,
    onAfterCommit,
  });

  return updated;
}

/**
 * 供前端会员中心获取用户当前会员状态（纯读查询，无写事务与锁开销）
 */
export async function getUserMembershipSummary(userId) {
  const now = new Date();
  const [rows, pendingRows] = await Promise.all([
    db
      .select({
        record: userMemberships,
        plan: membershipPlans,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(
        and(
          eq(userMemberships.userId, userId),
          eq(userMemberships.status, 'active'),
          or(isNull(userMemberships.expiresAt), gt(userMemberships.expiresAt, now))
        )
      )
      .orderBy(desc(membershipPlans.tierLevel)),
    db
      .select()
      .from(membershipOrders)
      .where(
        and(
          eq(membershipOrders.userId, userId),
          eq(membershipOrders.status, 'pending')
        )
      )
      .orderBy(desc(membershipOrders.createdAt))
      .limit(1),
  ]);

  const activeMemberships = rows.map(({ record, plan }) => ({
    ...record,
    plan: {
      id: plan.id,
      slug: plan.slug,
      name: plan.name,
      tierLevel: plan.tierLevel,
      color: plan.color,
      badgeText: plan.badgeText,
      features: plan.features,
    },
    isLifetime: record.expiresAt === null,
    remainingSeconds:
      record.expiresAt === null
        ? null
        : Math.max(0, Math.floor((new Date(record.expiresAt).getTime() - now.getTime()) / 1000)),
  }));

  return {
    active: activeMemberships[0] || null,
    activeMemberships,
    pendingOrder: pendingRows[0] || null,
  };
}

/**
 * 查询所有被会员等级托管的 RBAC 角色映射（供 roleLifecycle 保护使用）
 */
export async function getManagedMembershipRoles() {
  const rows = await db
    .select({
      roleId: membershipPlans.roleId,
      planName: membershipPlans.name,
    })
    .from(membershipPlans)
    .where(isNotNull(membershipPlans.roleId));

  const map = new Map();
  for (const row of rows) {
    if (row.roleId) {
      map.set(row.roleId, {
        source: 'membership',
        label: `会员等级「${row.planName}」`,
      });
    }
  }
  return map;
}

/**
 * 校验角色是否仍被会员等级绑定（供 roleLifecycle.beforeDelete 钩子使用）
 */
export async function assertRoleNotBoundToPlan(roleId) {
  const [bound] = await db
    .select({ id: membershipPlans.id, name: membershipPlans.name })
    .from(membershipPlans)
    .where(eq(membershipPlans.roleId, roleId))
    .limit(1);

  if (bound) {
    throw memberErr(
      `该角色正被会员等级「${bound.name}」绑定，请先在会员管理中解绑后再删除`,
      409,
      'ROLE_BOUND_TO_MEMBERSHIP'
    );
  }
}
