import db from '../../../db/index.js';
import { userRoles } from '../../../db/rbac-schema.js';
import { membershipPlans, userMemberships, membershipOrders } from '../schema.js';
import { eq, and, or, desc, gt, isNull, isNotNull, sql } from 'drizzle-orm';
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
 * 构建管理员整卡撤销记录的不可变快照
 */
export function buildRevokePlanSnapshot(plan, record, now = new Date()) {
  let skuName = '撤销全部权益';
  if (record?.status === 'active') {
    if (record.expiresAt === null) {
      skuName = '撤销全部权益（原为终身）';
    } else {
      const remainingMs = new Date(record.expiresAt).getTime() - now.getTime();
      if (remainingMs > 0) {
        const remainingDays = Math.max(1, Math.ceil(remainingMs / (SECONDS_PER_DAY * 1000)));
        skuName = `撤销全部权益（原余 ${remainingDays} 天）`;
      }
    }
  }
  return {
    planId: plan.id,
    planSlug: plan.slug,
    planName: plan.name,
    tierLevel: plan.tierLevel,
    color: plan.color || null,
    skuId: null,
    skuName,
    billingCycle: 'revoke',
    durationDays: null,
  };
}

/**
 * 判断一条订单是否晚于最近一次整卡撤销截断点（同毫秒以主键 id 兜底排序）
 */
export function isOrderAfterRevokeBarrier(order, latestRevoke) {
  if (!latestRevoke) return true;
  const orderTs = new Date(order.fulfilledAt || order.createdAt).getTime();
  const revokeTs = new Date(latestRevoke.fulfilledAt || latestRevoke.createdAt).getTime();
  if (orderTs !== revokeTs) return orderTs > revokeTs;
  return Number(order.id) > Number(latestRevoke.id);
}

/**
 * 统一校验单笔 admin_grant 订单当前是否允许撤回（供列表 canRevoke 与撤回接口共用，消除双写漂移）
 */
export function checkGrantOrderRevokeEligibility(order, membership, latestRevoke, now = new Date()) {
  if (!order || order.paymentChannel !== 'admin_grant') {
    return {
      eligible: false,
      statusCode: 400,
      code: 'NOT_ADMIN_GRANT_ORDER',
      message: '仅后台手动授予的记录支持撤回，付费订单请使用退款功能',
    };
  }
  if (order.status !== 'fulfilled') {
    return {
      eligible: false,
      statusCode: 409,
      code: 'INVALID_ORDER_STATUS',
      message: `订单当前状态为 ${order.status}，无法撤回`,
    };
  }
  if (!isMembershipRecordActive(membership, now)) {
    return {
      eligible: false,
      statusCode: 400,
      code: 'MEMBERSHIP_NOT_ACTIVE',
      message: '该用户该等级会员当前未生效，无需撤回此授予记录',
    };
  }
  if (!isOrderAfterRevokeBarrier(order, latestRevoke)) {
    return {
      eligible: false,
      statusCode: 400,
      code: 'ORDER_SUPERSEDED_BY_REVOKE',
      message: '该授予记录已被后续整卡撤销覆盖，无法重复撤回',
    };
  }
  if (membership.startsAt) {
    const orderTs = new Date(order.fulfilledAt || order.createdAt).getTime();
    const startsTs = new Date(membership.startsAt).getTime();
    if (orderTs < startsTs) {
      return {
        eligible: false,
        statusCode: 400,
        code: 'ORDER_OUTSIDE_ACTIVE_PERIOD',
        message: '该授予记录属于已过期周期，不再计入当前有效期，无需撤回',
      };
    }
  }
  return { eligible: true };
}

/**
 * 查询某用户某等级最近一次管理员整卡撤销记录（COALESCE 避免 PG DESC NULLS FIRST 错序）
 */
export async function getLatestPlanRevokeOrder(tx, userId, planId) {
  const [latest] = await tx
    .select({
      id: membershipOrders.id,
      fulfilledAt: membershipOrders.fulfilledAt,
      createdAt: membershipOrders.createdAt,
    })
    .from(membershipOrders)
    .where(
      and(
        eq(membershipOrders.userId, userId),
        eq(membershipOrders.planId, planId),
        eq(membershipOrders.actionType, 'admin_revoke')
      )
    )
    .orderBy(
      desc(sql`COALESCE(${membershipOrders.fulfilledAt}, ${membershipOrders.createdAt})`),
      desc(membershipOrders.id)
    )
    .limit(1);
  return latest || null;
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
export async function assertCanAcquirePlan(
  tx,
  userId,
  plan,
  now = new Date(),
  { isAdminGrant = false } = {}
) {
  const [existing] = await tx
    .select()
    .from(userMemberships)
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.planId, plan.id)))
    .limit(1);

  if (existing && isMembershipRecordActive(existing, now) && existing.expiresAt === null) {
    throw memberErr(
      isAdminGrant
        ? `目标用户已是「${plan.name}」终身会员，无需重复授予`
        : `您已是「${plan.name}」终身会员，无需重复购买`,
      400,
      'ALREADY_LIFETIME'
    );
  }
  return existing || null;
}

/**
 * 在事务内授予用户指定会员等级时长（复用 utils/duration.js 叠加算法）
 */
export async function grantPlanDurationInTx(
  tx,
  fastify,
  {
    userId,
    plan,
    durationDays = null,
    source = 'purchase',
    orderNo = null,
    now = new Date(),
    onAfterCommit = null,
    allowExistingLifetime = false,
  }
) {
  let existing = null;
  if (allowExistingLifetime) {
    const [found] = await tx
      .select()
      .from(userMemberships)
      .where(and(eq(userMemberships.userId, userId), eq(userMemberships.planId, plan.id)))
      .limit(1);
    existing = found || null;
  } else {
    existing = await assertCanAcquirePlan(tx, userId, plan, now, {
      isAdminGrant: source === 'admin_grant',
    });
  }
  const currentlyActive = isMembershipRecordActive(existing, now);
  const alreadyLifetime = Boolean(currentlyActive && existing.expiresAt === null);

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
        source: alreadyLifetime ? existing.source : source,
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
    alreadyLifetime,
  };
}

/**
 * 基于该等级当前生效周期与最近一次整卡撤销之后的剩余有效订单按时间正序重放，精确重算到期时间与 RBAC 角色
 * 供「退款」与「单笔撤回后台授予」共用（调用前需已将目标订单状态改离 fulfilled）
 */
export async function recomputeUserPlanFromOrders(
  tx,
  fastify,
  {
    userId,
    plan,
    emptyStatus = 'expired',
    revokeMeta = null,
    now = new Date(),
    onAfterCommit = null,
  }
) {
  const [record] = await tx
    .select()
    .from(userMemberships)
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.planId, plan.id)))
    .limit(1);

  if (!record || record.status === 'revoked') {
    return null;
  }

  const latestRevoke = await getLatestPlanRevokeOrder(tx, userId, plan.id);
  const startsTs = record.startsAt ? new Date(record.startsAt).getTime() : null;

  const candidateOrders = await tx
    .select({
      id: membershipOrders.id,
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
        eq(membershipOrders.status, 'fulfilled')
      )
    );

  // 同时按整卡撤销截断点与当前生效周期 startsAt 过滤，兼顾新流水与存量历史撤销记录防复活
  const remainingOrders = candidateOrders.filter((o) => {
    if (!isOrderAfterRevokeBarrier(o, latestRevoke)) return false;
    if (startsTs !== null) {
      const orderTs = new Date(o.fulfilledAt || o.createdAt).getTime();
      if (orderTs < startsTs) return false;
    }
    return true;
  });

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

  const nextStatus = stillActive ? 'active' : emptyStatus;
  const nextExpiresAt = stillActive
    ? recomputed.isPermanent
      ? null
      : recomputed.expiresAt
    : (recomputed.expiresAt || now);

  const updateFields = {
    status: nextStatus,
    expiresAt: nextExpiresAt,
    expiringNotifiedAt: null,
    updatedAt: now,
  };

  if (!stillActive && nextStatus === 'revoked') {
    updateFields.revokedReason = revokeMeta?.reason || '管理员撤回后台授予';
    updateFields.revokedBy = revokeMeta?.operatorUserId || null;
    updateFields.revokedAt = now;
  }

  const [updated] = await tx
    .update(userMemberships)
    .set(updateFields)
    .where(eq(userMemberships.id, record.id))
    .returning();

  await syncUserPlanRole(tx, fastify, userId, plan.roleId, {
    active: stillActive,
    expiresAt: nextExpiresAt,
    onAfterCommit,
  });

  return {
    record: updated,
    stillActive,
    expiresAt: nextExpiresAt,
  };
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
 * 查询所有被会员等级托管的 RBAC 角色列表（供 roleLifecycle.managedRoleProvider 使用）
 * @returns {Promise<Array<{ roleId: number, label: string }>>}
 */
export async function getManagedMembershipRoles() {
  const rows = await db
    .select({
      roleId: membershipPlans.roleId,
      planName: membershipPlans.name,
    })
    .from(membershipPlans)
    .where(isNotNull(membershipPlans.roleId));

  return rows
    .filter((row) => typeof row.roleId === 'number')
    .map((row) => ({
      roleId: row.roleId,
      label: `会员等级「${row.planName}」`,
    }));
}

/**
 * 校验角色是否仍被会员等级绑定（供 roleLifecycle.beforeDelete 钩子使用）
 * 钩子入参为完整 role 对象，同时兼容直接传整型 roleId
 */
export async function assertRoleNotBoundToPlan(roleOrId) {
  const roleId = typeof roleOrId === 'object' && roleOrId !== null ? roleOrId.id : roleOrId;
  if (!roleId) return;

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
