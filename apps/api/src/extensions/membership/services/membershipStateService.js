import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { userRoles } from '../../../db/rbac-schema.js';
import { membershipPlans, userMemberships } from '../schema.js';
import { eq, and, isNotNull, desc, asc, inArray, sql } from 'drizzle-orm';

export const SECONDS_PER_DAY = 86400;

export function memberErr(message, statusCode = 400, code = 'MEMBERSHIP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

export function generateOrderNo() {
  return `MO${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
}

export function scopeIdempotencyKey(userId, key) {
  if (!key) return null;
  const trimmed = String(key).trim();
  if (!trimmed) return null;
  return `u:${userId}:${trimmed}`.slice(0, 128);
}

export function buildPlanSnapshot(plan, sku = null, durationDaysOverride = undefined) {
  const durationDays =
    durationDaysOverride !== undefined ? durationDaysOverride : sku ? sku.durationDays : null;
  return {
    planId: plan.id,
    planSlug: plan.slug,
    planName: plan.name,
    tierLevel: plan.tierLevel,
    color: plan.color || null,
    skuId: sku?.id || null,
    skuName: sku?.name || (durationDays === null ? '终身会员' : `${durationDays}天`),
    billingCycle: sku?.billingCycle || (durationDays === null ? 'lifetime' : 'custom'),
    durationDays,
  };
}

export function normalizeFeatures(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 20);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

/**
 * 清理用户 RBAC 权限缓存（支持事务提交后通过 onAfterCommit 触发）
 */
export function clearUserPermissionCaches(fastify, userIds) {
  const list = Array.isArray(userIds) ? userIds : [userIds];
  for (const uid of list) {
    if (!uid) continue;
    if (fastify?.permission?.clearUserPermissionCache) {
      fastify.permission.clearUserPermissionCache(uid).catch(() => {});
    }
  }
}

/**
 * 供底座 fastify.roleLifecycle.registerManagedRoleProvider 调用，返回所有会员等级托管的角色列表
 */
export async function getManagedMembershipRoles() {
  const rows = await db
    .select({ roleId: membershipPlans.roleId, name: membershipPlans.name })
    .from(membershipPlans)
    .where(isNotNull(membershipPlans.roleId));

  return rows
    .filter((r) => typeof r.roleId === 'number')
    .map((r) => ({ roleId: r.roleId, label: `会员等级「${r.name}」` }));
}

/**
 * 供底座 fastify.roleLifecycle.registerBeforeDelete 调用，阻止误删仍绑定在会员等级上的角色
 */
export async function assertRoleNotBoundToPlan(role) {
  if (!role?.id) return;
  const [boundPlan] = await db
    .select({ id: membershipPlans.id, name: membershipPlans.name })
    .from(membershipPlans)
    .where(eq(membershipPlans.roleId, role.id))
    .limit(1);

  if (boundPlan) {
    throw memberErr(
      `该角色正被会员等级「${boundPlan.name}」绑定，请先在会员管理中解除或更换绑定角色后再删除`,
      400,
      'ROLE_BOUND_TO_MEMBERSHIP_PLAN'
    );
  }
}

/**
 * 结算单个用户可能已到期的 active 会员记录：
 * - 若当前 active 已过期，标记为 expired
 * - 从 paused / queued 记录中按 tierLevel 最高优先晋升一条为 active
 * 必须在已持有 membership:<userId> 咨询锁的事务内调用！
 */
export async function settleUserMembershipState(trx, userId, now = new Date()) {
  const expiredPlans = [];

  for (let guard = 0; guard < 10; guard += 1) {
    const [active] = await trx
      .select()
      .from(userMemberships)
      .where(and(eq(userMemberships.userId, userId), eq(userMemberships.status, 'active')))
      .orderBy(desc(userMemberships.id))
      .limit(1);

    if (active && active.expiresAt && new Date(active.expiresAt) <= now) {
      await trx
        .update(userMemberships)
        .set({ status: 'expired' })
        .where(eq(userMemberships.id, active.id));
      expiredPlans.push(active.planId);
      continue;
    }

    if (active) {
      return { active, expiredPlans };
    }

    const pendingRows = await trx
      .select({
        record: userMemberships,
        tierLevel: membershipPlans.tierLevel,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(
        and(
          eq(userMemberships.userId, userId),
          inArray(userMemberships.status, ['paused', 'queued'])
        )
      )
      .orderBy(desc(membershipPlans.tierLevel), asc(userMemberships.createdAt), asc(userMemberships.id));

    if (pendingRows.length === 0) {
      return { active: null, expiredPlans };
    }

    const next = pendingRows[0].record;
    const remSec = next.remainingSeconds;
    const nextExpiresAt =
      remSec === null || remSec === undefined
        ? null
        : new Date(now.getTime() + Math.max(1, Number(remSec)) * 1000);

    const [promoted] = await trx
      .update(userMemberships)
      .set({
        status: 'active',
        startsAt: now,
        expiresAt: nextExpiresAt,
        remainingSeconds: null,
        expiringNotifiedAt: null,
      })
      .where(eq(userMemberships.id, next.id))
      .returning();

    return { active: promoted, expiredPlans };
  }

  return { active: null, expiredPlans };
}

/**
 * 重排单个用户的会员队列优先级（当后台调整某计划 tierLevel 后调用）：
 * 若存在 paused/queued 记录的 tierLevel 高于当前 active 记录，则暂停当前 active 并激活更高阶记录。
 * 必须在已持有 membership:<userId> 咨询锁的事务内调用！
 */
export async function reconcileUserMembershipPriority(trx, fastify, userId, now = new Date(), onAfterCommit = null) {
  await settleUserMembershipState(trx, userId, now);

  const rows = await trx
    .select({
      record: userMemberships,
      tierLevel: membershipPlans.tierLevel,
    })
    .from(userMemberships)
    .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
    .where(
      and(
        eq(userMemberships.userId, userId),
        inArray(userMemberships.status, ['active', 'paused', 'queued'])
      )
    )
    .orderBy(desc(membershipPlans.tierLevel), asc(userMemberships.createdAt), asc(userMemberships.id));

  if (rows.length <= 1) {
    await syncUserMembershipRole(trx, fastify, userId, onAfterCommit);
    return false;
  }

  const top = rows[0];
  const currentActive = rows.find((r) => r.record.status === 'active');

  if (currentActive && currentActive.record.id !== top.record.id) {
    // 暂停当前低阶 active
    const curRemainingSec =
      currentActive.record.expiresAt === null
        ? null
        : Math.max(
            1,
            Math.ceil((new Date(currentActive.record.expiresAt).getTime() - now.getTime()) / 1000)
          );
    await trx
      .update(userMemberships)
      .set({
        status: 'paused',
        remainingSeconds: curRemainingSec,
        expiresAt: null,
      })
      .where(eq(userMemberships.id, currentActive.record.id));

    // 激活最高阶记录
    const nextRemSec = top.record.remainingSeconds;
    const nextExpiresAt =
      nextRemSec === null || nextRemSec === undefined
        ? null
        : new Date(now.getTime() + Math.max(1, Number(nextRemSec)) * 1000);
    await trx
      .update(userMemberships)
      .set({
        status: 'active',
        startsAt: now,
        expiresAt: nextExpiresAt,
        remainingSeconds: null,
        expiringNotifiedAt: null,
      })
      .where(eq(userMemberships.id, top.record.id));

    await syncUserMembershipRole(trx, fastify, userId, onAfterCommit);
    return true;
  }

  await syncUserMembershipRole(trx, fastify, userId, onAfterCommit);
  return false;
}

/**
 * 将用户当前生效会员的 RBAC 角色精确同步到 user_roles（唯一实现，供所有状态变更与计划改绑共用）
 */
export async function syncUserMembershipRole(trx, fastify, userId, onAfterCommit = null) {
  const managedPlans = await trx
    .select({ id: membershipPlans.id, roleId: membershipPlans.roleId })
    .from(membershipPlans)
    .where(isNotNull(membershipPlans.roleId));

  const managedRoleIds = [...new Set(managedPlans.map((p) => p.roleId).filter(Boolean))];
  if (managedRoleIds.length === 0) return;

  const now = new Date();
  const [activeRow] = await trx
    .select({
      expiresAt: userMemberships.expiresAt,
      roleId: membershipPlans.roleId,
    })
    .from(userMemberships)
    .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.status, 'active')))
    .limit(1);

  const isEffective =
    Boolean(activeRow?.roleId) &&
    (!activeRow.expiresAt || new Date(activeRow.expiresAt) > now);
  const targetRoleId = isEffective ? activeRow.roleId : null;
  const roleIdsToRemove = targetRoleId
    ? managedRoleIds.filter((rid) => rid !== targetRoleId)
    : managedRoleIds;

  if (roleIdsToRemove.length > 0) {
    await trx
      .delete(userRoles)
      .where(and(eq(userRoles.userId, userId), inArray(userRoles.roleId, roleIdsToRemove)));
  }

  if (targetRoleId) {
    const [existingRole] = await trx
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.roleId, targetRoleId)))
      .limit(1);

    if (existingRole) {
      await trx
        .update(userRoles)
        .set({ expiresAt: activeRow.expiresAt || null })
        .where(eq(userRoles.id, existingRole.id));
    } else {
      await trx.insert(userRoles).values({
        userId,
        roleId: targetRoleId,
        expiresAt: activeRow.expiresAt || null,
      });
    }
  }

  const clearFn = () => clearUserPermissionCaches(fastify, userId);
  if (typeof onAfterCommit === 'function') {
    onAfterCommit(clearFn);
  } else {
    setImmediate(clearFn);
  }
}

/**
 * 预检用户是否允许购买指定等级（防止对终身会员重复下单或低阶无意义购买）
 */
export async function assertCanAcquirePlan(trx, userId, plan, now = new Date()) {
  const { active } = await settleUserMembershipState(trx, userId, now);
  if (!active) return { active: null, activePlan: null };

  const [activePlan] = await trx
    .select()
    .from(membershipPlans)
    .where(eq(membershipPlans.id, active.planId))
    .limit(1);

  if (active.expiresAt === null) {
    if (active.planId === plan.id) {
      throw memberErr(`您已是「${plan.name}」终身会员，无需重复开通`, 400, 'ALREADY_LIFETIME');
    }
    if (activePlan && plan.tierLevel <= activePlan.tierLevel) {
      throw memberErr(
        `您已拥有同级或更高等级的「${activePlan.name}」终身会员，无需重复开通`,
        400,
        'HIGHER_LIFETIME_ACTIVE'
      );
    }
  }

  return { active, activePlan };
}

/**
 * 核心发时长引擎：实现「高阶优先 + 低阶挂起顺延（队列制）」并同步 RBAC 角色
 */
export async function grantDuration(
  fastify,
  {
    tx = null,
    userId,
    planId = null,
    planSlug = null,
    durationDays = 30,
    source = 'purchase',
    orderNo = null,
    onAfterCommit = null,
  }
) {
  const run = async (trx) => {
    const now = new Date();
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

    let plan;
    if (planId) {
      [plan] = await trx
        .select()
        .from(membershipPlans)
        .where(eq(membershipPlans.id, planId))
        .limit(1);
    } else if (planSlug) {
      [plan] = await trx
        .select()
        .from(membershipPlans)
        .where(eq(membershipPlans.slug, planSlug))
        .limit(1);
    }
    if (!plan) throw memberErr('会员等级不存在', 404, 'PLAN_NOT_FOUND');

    const durationSeconds =
      durationDays === null || durationDays === undefined
        ? null
        : Math.max(1, Math.floor(Number(durationDays))) * SECONDS_PER_DAY;

    const { active, activePlan } = await assertCanAcquirePlan(trx, userId, plan, now);

    let actionType = 'purchase';
    let targetRecord;
    let previousExpiresAt = null;
    let previousRemainingSeconds = null;

    if (!active) {
      const expiresAt =
        durationSeconds === null ? null : new Date(now.getTime() + durationSeconds * 1000);
      const [created] = await trx
        .insert(userMemberships)
        .values({
          userId,
          planId: plan.id,
          status: 'active',
          startsAt: now,
          expiresAt,
          remainingSeconds: null,
          source,
          lastOrderNo: orderNo,
        })
        .returning();
      targetRecord = created;
      actionType = 'purchase';
    } else if (active.planId === plan.id) {
      previousExpiresAt = active.expiresAt ? new Date(active.expiresAt).toISOString() : null;
      const nextExpiresAt =
        durationSeconds === null
          ? null
          : new Date(new Date(active.expiresAt).getTime() + durationSeconds * 1000);
      const [updated] = await trx
        .update(userMemberships)
        .set({
          expiresAt: nextExpiresAt,
          lastOrderNo: orderNo || active.lastOrderNo,
          expiringNotifiedAt: null,
        })
        .where(eq(userMemberships.id, active.id))
        .returning();
      targetRecord = updated;
      actionType = 'renew';
    } else if (!activePlan || plan.tierLevel > activePlan.tierLevel) {
      const currentRemainingSec =
        active.expiresAt === null
          ? null
          : Math.max(1, Math.ceil((new Date(active.expiresAt).getTime() - now.getTime()) / 1000));

      await trx
        .update(userMemberships)
        .set({
          status: 'paused',
          remainingSeconds: currentRemainingSec,
          expiresAt: null,
        })
        .where(eq(userMemberships.id, active.id));

      const [existingHigherPending] = await trx
        .select()
        .from(userMemberships)
        .where(
          and(
            eq(userMemberships.userId, userId),
            eq(userMemberships.planId, plan.id),
            inArray(userMemberships.status, ['paused', 'queued'])
          )
        )
        .limit(1);

      let totalSec = durationSeconds;
      if (existingHigherPending) {
        previousRemainingSeconds =
          existingHigherPending.remainingSeconds !== null &&
          existingHigherPending.remainingSeconds !== undefined
            ? Number(existingHigherPending.remainingSeconds)
            : null;
        if (totalSec === null || existingHigherPending.remainingSeconds === null) {
          totalSec = null;
        } else {
          totalSec += Number(existingHigherPending.remainingSeconds);
        }
        const expiresAt = totalSec === null ? null : new Date(now.getTime() + totalSec * 1000);
        const [promoted] = await trx
          .update(userMemberships)
          .set({
            status: 'active',
            startsAt: now,
            expiresAt,
            remainingSeconds: null,
            source,
            lastOrderNo: orderNo || existingHigherPending.lastOrderNo,
            expiringNotifiedAt: null,
          })
          .where(eq(userMemberships.id, existingHigherPending.id))
          .returning();
        targetRecord = promoted;
      } else {
        const expiresAt =
          durationSeconds === null ? null : new Date(now.getTime() + durationSeconds * 1000);
        const [created] = await trx
          .insert(userMemberships)
          .values({
            userId,
            planId: plan.id,
            status: 'active',
            startsAt: now,
            expiresAt,
            remainingSeconds: null,
            source,
            lastOrderNo: orderNo,
          })
          .returning();
        targetRecord = created;
      }
      actionType = 'upgrade';
    } else {
      const [existingLowerPending] = await trx
        .select()
        .from(userMemberships)
        .where(
          and(
            eq(userMemberships.userId, userId),
            eq(userMemberships.planId, plan.id),
            inArray(userMemberships.status, ['paused', 'queued'])
          )
        )
        .limit(1);

      if (existingLowerPending) {
        previousRemainingSeconds =
          existingLowerPending.remainingSeconds !== null &&
          existingLowerPending.remainingSeconds !== undefined
            ? Number(existingLowerPending.remainingSeconds)
            : null;
        const nextRemSec =
          durationSeconds === null || existingLowerPending.remainingSeconds === null
            ? null
            : Number(existingLowerPending.remainingSeconds) + durationSeconds;
        const [updated] = await trx
          .update(userMemberships)
          .set({
            remainingSeconds: nextRemSec,
            lastOrderNo: orderNo || existingLowerPending.lastOrderNo,
          })
          .where(eq(userMemberships.id, existingLowerPending.id))
          .returning();
        targetRecord = updated;
      } else {
        const [created] = await trx
          .insert(userMemberships)
          .values({
            userId,
            planId: plan.id,
            status: 'queued',
            startsAt: null,
            expiresAt: null,
            remainingSeconds: durationSeconds,
            source,
            lastOrderNo: orderNo,
          })
          .returning();
        targetRecord = created;
      }
      actionType = 'queue';
    }

    await syncUserMembershipRole(trx, fastify, userId, onAfterCommit);

    return {
      plan,
      record: targetRecord,
      actionType,
      previousExpiresAt,
      previousRemainingSeconds,
    };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 获取用户当前会员状态（自动懒结算已过期状态，返回生效中 + 排队/挂起队列）
 */
export async function getUserMembershipSummary(fastify, userId) {
  if (!userId) return { active: null, queued: [] };

  const afterCommit = [];
  const summary = await db.transaction(async (tx) => {
    const now = new Date();
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

    const { expiredPlans } = await settleUserMembershipState(tx, userId, now);
    if (expiredPlans.length > 0) {
      await syncUserMembershipRole(tx, fastify, userId, (fn) => afterCommit.push(fn));
    }

    const rows = await tx
      .select({
        record: userMemberships,
        plan: membershipPlans,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(
        and(
          eq(userMemberships.userId, userId),
          inArray(userMemberships.status, ['active', 'paused', 'queued'])
        )
      )
      .orderBy(desc(membershipPlans.tierLevel), asc(userMemberships.createdAt));

    const activeRow = rows.find((r) => r.record.status === 'active') || null;
    const queuedRows = rows.filter(
      (r) => r.record.status === 'paused' || r.record.status === 'queued'
    );

    return {
      active: activeRow
        ? { ...activeRow.record, plan: activeRow.plan }
        : null,
      queued: queuedRows.map((r) => ({ ...r.record, plan: r.plan })),
    };
  });

  for (const fn of afterCommit) fn();
  return summary;
}
