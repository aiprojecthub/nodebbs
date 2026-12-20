import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { roles, userRoles } from '../../../db/rbac-schema.js';
import {
  membershipPlans,
  membershipSkus,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import {
  eq,
  and,
  or,
  isNull,
  isNotNull,
  gt,
  lte,
  desc,
  asc,
  count,
  inArray,
  sql,
} from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import { EVENTS } from '../../../constants/events.js';

/**
 * 清理用户 RBAC 缓存并广播角色变更事件，确保业务模块（如策略缓存）即时同步
 * @param {object} fastify
 * @param {number|number[]} userIds
 */
function notifyUserRolesChanged(fastify, userIds) {
  const list = Array.isArray(userIds) ? userIds : [userIds];
  for (const uid of list) {
    if (!uid) continue;
    if (fastify?.permission?.clearUserPermissionCache) {
      fastify.permission.clearUserPermissionCache(uid).catch(() => {});
    }
    if (fastify?.eventBus?.emit) {
      fastify.eventBus.emit(EVENTS.RBAC_USER_ROLES_CHANGED, { userId: uid });
    }
  }
}

const SECONDS_PER_DAY = 86400;
const EXPIRING_SOON_DAYS = 3;

function memberErr(message, statusCode = 400, code = 'MEMBERSHIP_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

function generateOrderNo() {
  return `MO${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
}

function scopeIdempotencyKey(userId, key) {
  if (!key) return null;
  const trimmed = String(key).trim();
  if (!trimmed) return null;
  return `u:${userId}:${trimmed}`.slice(0, 128);
}

function buildPlanSnapshot(plan, sku = null, durationDaysOverride = undefined) {
  const durationDays =
    durationDaysOverride !== undefined ? durationDaysOverride : (sku ? sku.durationDays : null);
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

function normalizeFeatures(raw) {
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
 * 结算单个用户可能已到期的 active 会员记录：
 * - 若当前 active 已过期，标记为 expired
 * - 从 paused / queued 记录中按 tierLevel 最高优先晋升一条为 active
 * 必须在已持有 membership:<userId> 咨询锁的事务内调用！
 */
async function settleUserMembershipState(trx, userId, now = new Date()) {
  let expiredPlans = [];

  for (let guard = 0; guard < 5; guard += 1) {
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

    // 当前无 active 记录，检查是否有待恢复（paused）或排队（queued）的记录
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
 * 将用户当前生效会员的 RBAC 角色精确同步到 user_roles（仅管理绑定了会员等级的角色，绝不触碰其他角色）
 */
async function syncUserMembershipRole(trx, fastify, userId) {
  const managedPlans = await trx
    .select({ id: membershipPlans.id, roleId: membershipPlans.roleId })
    .from(membershipPlans)
    .where(isNotNull(membershipPlans.roleId));

  const managedRoleIds = [...new Set(managedPlans.map((p) => p.roleId).filter(Boolean))];
  if (managedRoleIds.length === 0) return;

  const [activeRow] = await trx
    .select({
      expiresAt: userMemberships.expiresAt,
      roleId: membershipPlans.roleId,
    })
    .from(userMemberships)
    .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
    .where(and(eq(userMemberships.userId, userId), eq(userMemberships.status, 'active')))
    .limit(1);

  const targetRoleId = activeRow?.roleId || null;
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

  // 清除 RBAC 权限与角色缓存并派发角色变更事件（兼容事务后立刻生效）
  if (fastify?.permission?.clearUserPermissionCache || fastify?.eventBus?.emit) {
    setImmediate(() => {
      notifyUserRolesChanged(fastify, userId);
    });
  }
}

/**
 * 预检用户是否允许购买指定等级与时长（防止对终身会员重复下单）
 */
async function assertCanAcquirePlan(trx, userId, plan, now = new Date()) {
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
 * 对外暴露于 fastify.membership.grantDuration，供购买、后台授予及未来扩展桥接复用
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
  }
) {
  const run = async (trx) => {
    const now = new Date();
    const lockKey = `membership:${userId}`;
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    // 定位目标等级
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
    if (!plan) {
      throw memberErr('会员等级不存在', 404, 'PLAN_NOT_FOUND');
    }

    const durationSeconds =
      durationDays === null || durationDays === undefined
        ? null
        : Math.max(1, Math.floor(Number(durationDays))) * SECONDS_PER_DAY;

    const { active, activePlan } = await assertCanAcquirePlan(trx, userId, plan, now);

    let actionType = 'purchase';
    let targetRecord;
    let previousExpiresAt = null;

    if (!active) {
      // 场景 1：无生效会员 -> 直接激活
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
      // 场景 2：同等级续费 -> 直接叠加到期时间（记录原到期时间，便于终身升级退款时无损恢复）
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
      // 场景 3：低阶升级到高阶 -> 当前低阶暂停并保留精确剩余秒数，高阶立即生效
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

      // 若之前恰好存在同高阶的暂停/排队记录，合并其剩余秒数一并激活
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
      // 场景 4：高阶期内获得低阶 -> 合并入低阶排队/挂起记录，待高阶到期后顺延生效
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

    await syncUserMembershipRole(trx, fastify, userId);

    return {
      plan,
      record: targetRecord,
      actionType,
      previousExpiresAt,
    };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 站内余额购买会员 SKU
 */
export async function buyMembershipWithLedger(fastify, { userId, skuId, idempotencyKey = null }) {
  if (!fastify.ledger?.deduct) {
    throw memberErr('账本服务未启用，请使用在线支付开通会员', 503, 'LEDGER_UNAVAILABLE');
  }

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const scopedKey = scopeIdempotencyKey(userId, idempotencyKey);
    if (scopedKey) {
      const [existingOrder] = await tx
        .select()
        .from(membershipOrders)
        .where(and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId)))
        .limit(1);
      if (existingOrder) {
        return { message: '开通成功', order: existingOrder, deduplicated: true };
      }
    }

    const [skuRow] = await tx
      .select({ sku: membershipSkus, plan: membershipPlans })
      .from(membershipSkus)
      .innerJoin(membershipPlans, eq(membershipSkus.planId, membershipPlans.id))
      .where(eq(membershipSkus.id, skuId))
      .limit(1);

    if (!skuRow || !skuRow.sku.isActive || !skuRow.plan.isActive) {
      throw memberErr('该会员套餐不存在或已下架', 404, 'SKU_NOT_FOUND');
    }

    const { sku, plan } = skuRow;
    if (!sku.allowLedgerPay) {
      throw memberErr('该套餐仅支持人民币在线支付开通', 400, 'LEDGER_PAY_DISABLED');
    }

    const lockKey = `membership:${userId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    await assertCanAcquirePlan(tx, userId, plan, now);

    const orderNo = generateOrderNo();
    const amount = Number(sku.price || 0);
    const currencyCode = sku.currencyCode || 'credits';
    let ledgerTransactionId = null;
    let newBalance = 0;

    if (amount > 0) {
      try {
        const deductTx = await fastify.ledger.deduct({
          userId,
          amount,
          currencyCode,
          type: 'membership_purchase',
          referenceType: 'membership_order',
          referenceId: orderNo,
          idempotencyKey: `membership_order:${orderNo}`,
          description: `开通会员：${plan.name}（${sku.name}）`,
          metadata: {
            orderNo,
            planId: plan.id,
            planSlug: plan.slug,
            skuId: sku.id,
            durationDays: sku.durationDays,
          },
          tx,
        });
        ledgerTransactionId = deductTx.id;
        newBalance = Number(deductTx.balanceAfter);
      } catch (error) {
        if (error?.code === 'INSUFFICIENT_FUNDS' || /Insufficient funds/i.test(error?.message || '')) {
          throw memberErr('站内货币余额不足，请先充值或切换微信/支付宝支付', 400, 'INSUFFICIENT_FUNDS');
        }
        throw error;
      }
    } else {
      const acc = await fastify.ledger.getAccount?.(userId, currencyCode, tx);
      newBalance = Number(acc?.balance || 0);
    }

    const granted = await grantDuration(fastify, {
      tx,
      userId,
      planId: plan.id,
      durationDays: sku.durationDays,
      source: 'purchase',
      orderNo,
    });

    const [order] = await tx
      .insert(membershipOrders)
      .values({
        orderNo,
        userId,
        planId: plan.id,
        skuId: sku.id,
        planSnapshot: buildPlanSnapshot(plan, sku),
        actionType: granted.actionType,
        paymentChannel: 'ledger',
        settledCurrency: currencyCode,
        settledAmount: amount,
        ledgerTransactionId,
        idempotencyKey: scopedKey,
        status: 'fulfilled',
        userMembershipId: granted.record.id,
        fulfilledAt: now,
        metadata:
          granted.actionType === 'renew' && granted.previousExpiresAt
            ? { previousExpiresAt: granted.previousExpiresAt }
            : null,
      })
      .returning();

    return {
      message: granted.actionType === 'queue'
        ? `已将「${plan.name}」加入顺延队列，将在当前更高阶会员到期后生效`
        : `「${plan.name}」开通成功！`,
      order,
      membership: granted.record,
      actionType: granted.actionType,
      balance: newBalance,
      notifyInfo: { planName: plan.name, skuName: sku.name, actionType: granted.actionType },
    };
  });

  if (result.notifyInfo && !result.deduplicated) {
    notificationService
      .send({
        userId,
        type: 'membership_activated',
        targetType: 'membership_order',
        targetId: result.order.id,
        actionUrl: '/profile/membership',
        message: `您的「${result.notifyInfo.planName}（${result.notifyInfo.skuName}）」已生效`,
        metadata: result.notifyInfo,
      })
      .catch((e) => fastify.log?.error(e, '[会员] 发送开通通知失败'));
  }

  return {
    message: result.message,
    order: result.order,
    membership: result.membership,
    actionType: result.actionType,
    balance: result.balance,
    ...(result.deduplicated ? { deduplicated: true } : {}),
  };
}

/**
 * 创建待支付外部支付会员订单
 */
export async function createPendingMembershipOrder(
  fastify,
  { userId, skuId, paymentOrderNo = null, idempotencyKey = null, tx = null }
) {
  const run = async (trx) => {
    const now = new Date();
    const scopedKey = scopeIdempotencyKey(userId, idempotencyKey);
    if (scopedKey) {
      const [existing] = await trx
        .select()
        .from(membershipOrders)
        .where(and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId)))
        .limit(1);
      if (existing) return existing;
    }

    const [skuRow] = await trx
      .select({ sku: membershipSkus, plan: membershipPlans })
      .from(membershipSkus)
      .innerJoin(membershipPlans, eq(membershipSkus.planId, membershipPlans.id))
      .where(eq(membershipSkus.id, skuId))
      .limit(1);

    if (!skuRow || !skuRow.sku.isActive || !skuRow.plan.isActive) {
      throw memberErr('该会员套餐不存在或已下架', 404, 'SKU_NOT_FOUND');
    }
    const { sku, plan } = skuRow;
    if (!sku.fiatPriceFen || Number(sku.fiatPriceFen) <= 0) {
      throw memberErr('该会员套餐暂不支持人民币在线支付', 400, 'FIAT_PRICE_NOT_CONFIGURED');
    }

    const lockKey = `membership:${userId}`;
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    await assertCanAcquirePlan(trx, userId, plan, now);

    // 同一用户同时仅允许一笔待支付外部支付会员订单，防止并发双重下单（如连开两笔终身会员）
    const [existingPending] = await trx
      .select({ orderNo: membershipOrders.orderNo })
      .from(membershipOrders)
      .where(and(eq(membershipOrders.userId, userId), eq(membershipOrders.status, 'pending')))
      .limit(1);
    if (existingPending) {
      throw memberErr(
        '您已有一笔待支付的会员订单，请先完成支付或等待关单后再下单',
        400,
        'PENDING_ORDER_EXISTS'
      );
    }

    const [order] = await trx
      .insert(membershipOrders)
      .values({
        orderNo: generateOrderNo(),
        userId,
        planId: plan.id,
        skuId: sku.id,
        planSnapshot: buildPlanSnapshot(plan, sku),
        actionType: 'purchase',
        paymentChannel: 'external_payment',
        settledCurrency: 'CNY',
        settledAmount: Number(sku.fiatPriceFen),
        paymentOrderNo,
        idempotencyKey: scopedKey,
        status: 'pending',
      })
      .returning();

    return order;
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 外部支付回调履约会员订单（幂等安全）
 */
export async function fulfillMembershipOrder(
  fastify,
  orderNo,
  { tx = null, paymentOrderNo = null } = {}
) {
  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr('会员订单不存在', 404);
    if (order.status === 'fulfilled') return { order, deduplicated: true };
    if (order.status !== 'pending') {
      throw memberErr(`会员订单状态 '${order.status}' 不允许履约`, 400);
    }

    const snapshot = order.planSnapshot || {};
    const granted = await grantDuration(fastify, {
      tx: trx,
      userId: order.userId,
      planId: order.planId,
      durationDays: snapshot.durationDays ?? null,
      source: 'purchase',
      orderNo: order.orderNo,
    });

    const [updatedOrder] = await trx
      .update(membershipOrders)
      .set({
        status: 'fulfilled',
        actionType: granted.actionType,
        userMembershipId: granted.record.id,
        fulfilledAt: now,
        ...(paymentOrderNo ? { paymentOrderNo } : {}),
        ...(granted.actionType === 'renew' && granted.previousExpiresAt
          ? {
              metadata: {
                ...(order.metadata || {}),
                previousExpiresAt: granted.previousExpiresAt,
              },
            }
          : {}),
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return {
      order: updatedOrder,
      membership: granted.record,
      notifyInfo: {
        userId: order.userId,
        planName: snapshot.planName || granted.plan.name,
        skuName: snapshot.skuName || '',
        actionType: granted.actionType,
      },
    };
  };

  const result = tx ? await run(tx) : await db.transaction(run);

  if (result.notifyInfo?.userId && !result.deduplicated) {
    const dispatch = () => {
      notificationService
        .send({
          userId: result.notifyInfo.userId,
          type: 'membership_activated',
          targetType: 'membership_order',
          targetId: result.order.id,
          actionUrl: '/profile/membership',
          message: `您的「${result.notifyInfo.planName}${result.notifyInfo.skuName ? `（${result.notifyInfo.skuName}）` : ''}」已生效`,
          metadata: result.notifyInfo,
        })
        .catch((e) => fastify.log?.error(e, '[会员] 履约通知发送失败'));
    };
    if (tx) setImmediate(dispatch);
    else dispatch();
  }

  return {
    order: result.order,
    ...(result.membership ? { membership: result.membership } : {}),
    ...(result.deduplicated ? { deduplicated: true } : {}),
  };
}

/**
 * 取消未支付的外部支付会员订单
 */
export async function cancelMembershipOrder(orderNo, { tx = null, reason = null } = {}) {
  const run = async (trx) => {
    const [order] = await trx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr('会员订单不存在', 404);
    if (order.status === 'cancelled') return { order, deduplicated: true };
    if (order.status !== 'pending') {
      throw memberErr(`订单状态 '${order.status}' 不可取消`, 400);
    }

    const [updated] = await trx
      .update(membershipOrders)
      .set({
        status: 'cancelled',
        metadata: { ...(order.metadata || {}), ...(reason ? { cancelReason: reason } : {}) },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return { order: updated };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 退款会员订单（扣除对应时长或撤销记录、自动恢复被挂起的低阶会员并同步 RBAC 角色、站内余额订单自动冲正流水）
 */
export async function refundMembershipOrder(
  fastify,
  orderNo,
  { tx = null, reason = null, forbidExternalPayment = false } = {}
) {
  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr('会员订单不存在', 404);
    if (forbidExternalPayment && order.paymentChannel === 'external_payment') {
      throw memberErr(
        `该订单通过外部支付（${order.paymentOrderNo || ''}）完成，请前往「支付管理」发起原路退款（将自动联动回收会员时长）`,
        400,
        'EXTERNAL_PAYMENT_REFUND_REQUIRED'
      );
    }
    if (order.status === 'refunded') return { order, deduplicated: true };
    if (order.status !== 'fulfilled') {
      throw memberErr(`订单状态 '${order.status}' 不允许退款`, 400);
    }

    if (order.userId) {
      const lockKey = `membership:${order.userId}`;
      await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

      if (order.userMembershipId) {
        const [record] = await trx
          .select()
          .from(userMemberships)
          .where(eq(userMemberships.id, order.userMembershipId))
          .for('update')
          .limit(1);

        if (record && ['active', 'paused', 'queued'].includes(record.status)) {
          const grantedDays = order.planSnapshot?.durationDays ?? null;
          if (grantedDays === null) {
            const prevExp = order.metadata?.previousExpiresAt
              ? new Date(order.metadata.previousExpiresAt)
              : null;
            if (
              record.status === 'active' &&
              prevExp &&
              !Number.isNaN(prevExp.getTime()) &&
              prevExp > now
            ) {
              // 同等级由有限期升级为终身后再退款：恢复升级前的有效到期时间，避免抹掉先前已购时长
              await trx
                .update(userMemberships)
                .set({ expiresAt: prevExp, expiringNotifiedAt: null })
                .where(eq(userMemberships.id, record.id));
            } else {
              // 终身会员退款直接撤销记录
              await trx
                .update(userMemberships)
                .set({ status: 'revoked', expiresAt: now, remainingSeconds: 0 })
                .where(eq(userMemberships.id, record.id));
            }
          } else {
            const deductMs = Number(grantedDays) * SECONDS_PER_DAY * 1000;
            if (record.status === 'active' && record.expiresAt) {
              const nextExp = new Date(new Date(record.expiresAt).getTime() - deductMs);
              if (nextExp <= now) {
                await trx
                  .update(userMemberships)
                  .set({ status: 'revoked', expiresAt: now })
                  .where(eq(userMemberships.id, record.id));
              } else {
                await trx
                  .update(userMemberships)
                  .set({ expiresAt: nextExp })
                  .where(eq(userMemberships.id, record.id));
              }
            } else if ((record.status === 'paused' || record.status === 'queued') && record.remainingSeconds !== null) {
              const nextRem = Number(record.remainingSeconds) - Number(grantedDays) * SECONDS_PER_DAY;
              if (nextRem <= 0) {
                await trx
                  .update(userMemberships)
                  .set({ status: 'revoked', remainingSeconds: 0 })
                  .where(eq(userMemberships.id, record.id));
              } else {
                await trx
                  .update(userMemberships)
                  .set({ remainingSeconds: nextRem })
                  .where(eq(userMemberships.id, record.id));
              }
            }
          }
        }
      }

      // 重新结算队列（若高阶被撤销则自动恢复原暂停的低阶）并同步 RBAC 角色
      await settleUserMembershipState(trx, order.userId, now);
      await syncUserMembershipRole(trx, fastify, order.userId);
    }

    let reversalTx = null;
    if (order.paymentChannel === 'ledger' && order.ledgerTransactionId && fastify.ledger?.reverse) {
      reversalTx = await fastify.ledger.reverse({
        originalTransactionId: order.ledgerTransactionId,
        type: 'membership_refund',
        reason: reason || `会员订单退款: ${order.orderNo}`,
        idempotencyKey: `membership_refund:${order.orderNo}`,
        tx: trx,
      });
    }

    const [updatedOrder] = await trx
      .update(membershipOrders)
      .set({
        status: 'refunded',
        refundedAt: now,
        metadata: {
          ...(order.metadata || {}),
          ...(reason ? { refundReason: reason } : {}),
          ...(reversalTx ? { reversalTransactionId: reversalTx.id } : {}),
        },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return { order: updatedOrder, reversalTx };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 获取用户当前会员状态（自动懒结算已过期状态，返回生效中 + 排队/挂起队列 + 声明式权益）
 */
export async function getUserMembershipSummary(fastify, userId) {
  if (!userId) return { active: null, queued: [], entitlements: {} };

  return await db.transaction(async (tx) => {
    const now = new Date();
    const lockKey = `membership:${userId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const { expiredPlans } = await settleUserMembershipState(tx, userId, now);
    if (expiredPlans.length > 0) {
      await syncUserMembershipRole(tx, fastify, userId);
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
    const queuedRows = rows.filter((r) => r.record.status === 'paused' || r.record.status === 'queued');

    return {
      active: activeRow
        ? {
            ...activeRow.record,
            plan: activeRow.plan,
          }
        : null,
      queued: queuedRows.map((r) => ({
        ...r.record,
        plan: r.plan,
      })),
      entitlements: activeRow?.plan?.entitlements || {},
    };
  });
}

// ============ 公开查询与管理后台 CRUD ============

export async function listPlans({ includeInactive = false } = {}) {
  const planRows = await db
    .select({
      plan: membershipPlans,
      roleName: roles.name,
      roleSlug: roles.slug,
      roleColor: roles.color,
    })
    .from(membershipPlans)
    .leftJoin(roles, eq(membershipPlans.roleId, roles.id))
    .where(includeInactive ? undefined : eq(membershipPlans.isActive, true))
    .orderBy(asc(membershipPlans.displayOrder), asc(membershipPlans.tierLevel), asc(membershipPlans.id));

  const planIds = planRows.map((r) => r.plan.id);
  const skuRows =
    planIds.length > 0
      ? await db
          .select()
          .from(membershipSkus)
          .where(
            includeInactive
              ? inArray(membershipSkus.planId, planIds)
              : and(inArray(membershipSkus.planId, planIds), eq(membershipSkus.isActive, true))
          )
          .orderBy(asc(membershipSkus.displayOrder), asc(membershipSkus.id))
      : [];

  const skusByPlan = new Map();
  for (const sku of skuRows) {
    if (!skusByPlan.has(sku.planId)) skusByPlan.set(sku.planId, []);
    skusByPlan.get(sku.planId).push(sku);
  }

  return planRows.map((r) => ({
    ...r.plan,
    roleName: r.roleName || null,
    roleSlug: r.roleSlug || null,
    roleColor: r.roleColor || null,
    skus: skusByPlan.get(r.plan.id) || [],
  }));
}

/**
 * 校验会员等级绑定的 RBAC 角色合法性（禁止绑定系统内置或默认角色，避免提权或误删基础角色）
 */
async function assertValidMembershipRole(trx, roleId) {
  if (!roleId) return;
  const [role] = await trx
    .select({
      id: roles.id,
      slug: roles.slug,
      isSystem: roles.isSystem,
      isDefault: roles.isDefault,
    })
    .from(roles)
    .where(eq(roles.id, roleId))
    .limit(1);

  if (!role) {
    throw memberErr('所选绑定的 RBAC 角色不存在', 404, 'ROLE_NOT_FOUND');
  }
  if (role.isSystem || role.isDefault) {
    throw memberErr(
      '不可绑定系统内置或默认角色（如 admin/user），请绑定专属会员角色或选择自动创建',
      400,
      'SYSTEM_ROLE_FORBIDDEN'
    );
  }
}

export async function createPlan(fastify, data) {
  const slug = String(data.slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const name = String(data.name || '').trim();
  if (!slug || !name) {
    throw memberErr('等级标识（slug）与名称不能为空', 400);
  }

  const tierLevel = Math.max(1, Math.floor(Number(data.tierLevel) || 10));
  const color = data.color ? String(data.color).trim().slice(0, 20) : '#f59e0b';
  const features = normalizeFeatures(data.features);
  const entitlements =
    data.entitlements && typeof data.entitlements === 'object' ? data.entitlements : {};

  let roleCreated = false;
  const plan = await db.transaction(async (tx) => {
    const [dup] = await tx
      .select({ id: membershipPlans.id })
      .from(membershipPlans)
      .where(eq(membershipPlans.slug, slug))
      .limit(1);
    if (dup) {
      throw memberErr(`会员等级标识「${slug}」已存在`, 409, 'DUPLICATE_SLUG');
    }

    let roleId = data.roleId ? Number(data.roleId) : null;
    if (roleId) {
      await assertValidMembershipRole(tx, roleId);
    }

    // 一键自动创建同名 RBAC 角色（不污染系统种子数据，按需创建）
    if (data.autoCreateRole && !roleId) {
      let roleSlug = `member_${slug}`.slice(0, 50);
      const [existingRole] = await tx
        .select({ id: roles.id, isSystem: roles.isSystem, isDefault: roles.isDefault })
        .from(roles)
        .where(eq(roles.slug, roleSlug))
        .limit(1);
      if (existingRole) {
        if (existingRole.isSystem || existingRole.isDefault) {
          throw memberErr('同名角色为系统内置或默认角色，请手动选择或更换等级标识', 400, 'SYSTEM_ROLE_FORBIDDEN');
        }
        roleId = existingRole.id;
      } else {
        const [newRole] = await tx
          .insert(roles)
          .values({
            slug: roleSlug,
            name,
            description: data.description ? String(data.description).trim() : `${name}专属角色`,
            color,
            isSystem: false,
            isDefault: false,
            isDisplayed: true,
            priority: Math.min(90, 20 + tierLevel),
          })
          .returning();
        roleId = newRole.id;
        roleCreated = true;
      }
    }

    const [created] = await tx
      .insert(membershipPlans)
      .values({
        slug,
        name: name.slice(0, 100),
        description: data.description ? String(data.description).trim() : null,
        tierLevel,
        roleId,
        color,
        icon: data.icon ? String(data.icon).trim().slice(0, 50) : 'Crown',
        badgeText: data.badgeText ? String(data.badgeText).trim().slice(0, 30) : null,
        features,
        entitlements,
        isActive: data.isActive !== false,
        displayOrder: Number(data.displayOrder) || 0,
      })
      .returning();

    return created;
  });

  if (roleCreated && fastify?.permission?.invalidateRolesDisplayCache) {
    fastify.permission.invalidateRolesDisplayCache().catch(() => {});
  }

  return plan;
}

export async function updatePlan(fastify, planId, data) {
  const { updated, affectedUserIds } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(membershipPlans)
      .where(eq(membershipPlans.id, planId))
      .for('update')
      .limit(1);
    if (!existing) throw memberErr('会员等级不存在', 404);

    const patch = {};
    if (data.name !== undefined) {
      const name = String(data.name || '').trim();
      if (!name) throw memberErr('等级名称不能为空', 400);
      patch.name = name.slice(0, 100);
    }
    if (data.description !== undefined) {
      patch.description = data.description ? String(data.description).trim() : null;
    }
    if (data.tierLevel !== undefined) {
      patch.tierLevel = Math.max(1, Math.floor(Number(data.tierLevel) || 10));
    }
    if (data.roleId !== undefined) {
      patch.roleId = data.roleId === null || data.roleId === '' ? null : Number(data.roleId);
      if (patch.roleId) {
        await assertValidMembershipRole(tx, patch.roleId);
      }
    }
    if (data.color !== undefined) {
      patch.color = data.color ? String(data.color).trim().slice(0, 20) : null;
    }
    if (data.icon !== undefined) {
      patch.icon = data.icon ? String(data.icon).trim().slice(0, 50) : 'Crown';
    }
    if (data.badgeText !== undefined) {
      patch.badgeText = data.badgeText ? String(data.badgeText).trim().slice(0, 30) : null;
    }
    if (data.features !== undefined) {
      patch.features = normalizeFeatures(data.features);
    }
    if (data.entitlements !== undefined && typeof data.entitlements === 'object') {
      patch.entitlements = data.entitlements || {};
    }
    if (data.isActive !== undefined) patch.isActive = Boolean(data.isActive);
    if (data.displayOrder !== undefined) patch.displayOrder = Number(data.displayOrder) || 0;

    const [saved] = await tx
      .update(membershipPlans)
      .set(patch)
      .where(eq(membershipPlans.id, planId))
      .returning();

    // 若变更了绑定的 RBAC 角色，批量同步该等级下所有当前生效会员的 user_roles
    let syncedUserIds = [];
    if (patch.roleId !== undefined && patch.roleId !== existing.roleId) {
      const activeMembers = await tx
        .select({
          userId: userMemberships.userId,
          expiresAt: userMemberships.expiresAt,
        })
        .from(userMemberships)
        .where(and(eq(userMemberships.planId, planId), eq(userMemberships.status, 'active')));

      syncedUserIds = [...new Set(activeMembers.map((m) => m.userId))];

      if (syncedUserIds.length > 0) {
        if (existing.roleId) {
          await tx
            .delete(userRoles)
            .where(and(inArray(userRoles.userId, syncedUserIds), eq(userRoles.roleId, existing.roleId)));
        }
        if (patch.roleId) {
          for (const member of activeMembers) {
            const [existingUr] = await tx
              .select({ id: userRoles.id })
              .from(userRoles)
              .where(and(eq(userRoles.userId, member.userId), eq(userRoles.roleId, patch.roleId)))
              .limit(1);
            if (existingUr) {
              await tx
                .update(userRoles)
                .set({ expiresAt: member.expiresAt || null })
                .where(eq(userRoles.id, existingUr.id));
            } else {
              await tx.insert(userRoles).values({
                userId: member.userId,
                roleId: patch.roleId,
                expiresAt: member.expiresAt || null,
              });
            }
          }
        }
      }
    }

    return { updated: saved, affectedUserIds: syncedUserIds };
  });

  if (affectedUserIds.length > 0) {
    notifyUserRolesChanged(fastify, affectedUserIds);
  }

  return updated;
}

export async function deletePlan(planId) {
  const [{ count: memberCount }] = await db
    .select({ count: count() })
    .from(userMemberships)
    .where(eq(userMemberships.planId, planId));
  if (Number(memberCount) > 0) {
    throw memberErr('该会员等级已有用户持有记录，无法删除，请改为停用', 409, 'PLAN_IN_USE');
  }

  const [{ count: orderCount }] = await db
    .select({ count: count() })
    .from(membershipOrders)
    .where(eq(membershipOrders.planId, planId));
  if (Number(orderCount) > 0) {
    throw memberErr('该会员等级存在历史订单记录，无法删除，请改为停用', 409, 'PLAN_IN_USE');
  }

  const deleted = await db
    .delete(membershipPlans)
    .where(eq(membershipPlans.id, planId))
    .returning({ id: membershipPlans.id });
  if (deleted.length === 0) throw memberErr('会员等级不存在', 404);
  return { message: '删除成功' };
}

function sanitizeSkuData(data, existing = null) {
  const payload = {};
  if (data.name !== undefined) {
    const name = String(data.name || '').trim();
    if (!name) throw memberErr('周期名称不能为空', 400);
    payload.name = name.slice(0, 80);
  }
  if (data.billingCycle !== undefined) {
    payload.billingCycle = ['monthly', 'quarterly', 'yearly', 'lifetime', 'custom'].includes(data.billingCycle)
      ? data.billingCycle
      : 'monthly';
  }
  if (data.durationDays !== undefined) {
    payload.durationDays =
      data.durationDays === null || data.durationDays === ''
        ? null
        : Math.max(1, Math.floor(Number(data.durationDays)));
  }
  if (payload.billingCycle === 'lifetime') {
    payload.durationDays = null;
  }
  if (data.allowLedgerPay !== undefined) payload.allowLedgerPay = Boolean(data.allowLedgerPay);
  if (data.price !== undefined) payload.price = Math.max(0, Math.floor(Number(data.price) || 0));
  if (data.currencyCode !== undefined) {
    payload.currencyCode = String(data.currencyCode || 'credits').trim().slice(0, 20);
  }
  if (data.fiatPriceFen !== undefined) {
    const n = data.fiatPriceFen === null || data.fiatPriceFen === '' ? null : Math.floor(Number(data.fiatPriceFen));
    payload.fiatPriceFen = n && n > 0 ? n : null;
  }
  if (data.originalFiatPriceFen !== undefined) {
    const n =
      data.originalFiatPriceFen === null || data.originalFiatPriceFen === ''
        ? null
        : Math.floor(Number(data.originalFiatPriceFen));
    payload.originalFiatPriceFen = n && n > 0 ? n : null;
  }
  if (data.isActive !== undefined) payload.isActive = Boolean(data.isActive);
  if (data.displayOrder !== undefined) payload.displayOrder = Number(data.displayOrder) || 0;

  const effectiveAllowLedger =
    payload.allowLedgerPay !== undefined
      ? payload.allowLedgerPay
      : (existing ? existing.allowLedgerPay : true);
  const effectiveFiatFen =
    payload.fiatPriceFen !== undefined ? payload.fiatPriceFen : (existing?.fiatPriceFen ?? null);

  if (!effectiveAllowLedger && (!effectiveFiatFen || effectiveFiatFen <= 0)) {
    throw memberErr('关闭站内货币支付时，必须配置大于 0 的人民币售价', 400);
  }
  return payload;
}

export async function createSku(planId, data) {
  const [plan] = await db
    .select({ id: membershipPlans.id })
    .from(membershipPlans)
    .where(eq(membershipPlans.id, planId))
    .limit(1);
  if (!plan) throw memberErr('会员等级不存在', 404);

  const sanitized = sanitizeSkuData(data);
  const [created] = await db
    .insert(membershipSkus)
    .values({
      planId,
      name: sanitized.name || '月卡',
      billingCycle: sanitized.billingCycle || 'monthly',
      durationDays: sanitized.durationDays === undefined ? 30 : sanitized.durationDays,
      allowLedgerPay: sanitized.allowLedgerPay !== undefined ? sanitized.allowLedgerPay : true,
      price: sanitized.price ?? 0,
      currencyCode: sanitized.currencyCode || 'credits',
      fiatPriceFen: sanitized.fiatPriceFen ?? null,
      originalFiatPriceFen: sanitized.originalFiatPriceFen ?? null,
      isActive: sanitized.isActive !== undefined ? sanitized.isActive : true,
      displayOrder: sanitized.displayOrder ?? 0,
    })
    .returning();
  return created;
}

export async function updateSku(skuId, data) {
  const [existing] = await db
    .select()
    .from(membershipSkus)
    .where(eq(membershipSkus.id, skuId))
    .limit(1);
  if (!existing) throw memberErr('周期规格不存在', 404);

  const patch = sanitizeSkuData(data, existing);
  const [updated] = await db
    .update(membershipSkus)
    .set(patch)
    .where(eq(membershipSkus.id, skuId))
    .returning();
  return updated;
}

export async function deleteSku(skuId) {
  const deleted = await db
    .delete(membershipSkus)
    .where(eq(membershipSkus.id, skuId))
    .returning({ id: membershipSkus.id });
  if (deleted.length === 0) throw memberErr('周期规格不存在', 404);
  return { message: '删除成功' };
}

/**
 * 管理员手动授予用户会员时长
 */
export async function adminGrantMembership(
  fastify,
  { operatorUserId, userId, planId, durationDays = 30, reason = '' }
) {
  const [targetUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!targetUser) throw memberErr('目标用户不存在', 404);

  const parsedDays =
    durationDays === null || durationDays === ''
      ? null
      : Math.max(1, Math.floor(Number(durationDays)));

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const orderNo = generateOrderNo();
    const granted = await grantDuration(fastify, {
      tx,
      userId,
      planId,
      durationDays: parsedDays,
      source: 'admin_grant',
      orderNo,
    });

    const [order] = await tx
      .insert(membershipOrders)
      .values({
        orderNo,
        userId,
        planId: granted.plan.id,
        skuId: null,
        planSnapshot: buildPlanSnapshot(granted.plan, null, parsedDays),
        actionType: 'admin_grant',
        paymentChannel: 'admin_grant',
        settledCurrency: 'FREE',
        settledAmount: 0,
        status: 'fulfilled',
        userMembershipId: granted.record.id,
        fulfilledAt: now,
        metadata: {
          operatorUserId,
          reason: reason ? String(reason).trim().slice(0, 200) : '管理员手动授予',
          ...(granted.actionType === 'renew' && granted.previousExpiresAt
            ? { previousExpiresAt: granted.previousExpiresAt }
            : {}),
        },
      })
      .returning();

    return { order, membership: granted.record, plan: granted.plan, actionType: granted.actionType };
  });

  notificationService
    .send({
      userId,
      type: 'membership_activated',
      triggeredByUserId: operatorUserId || null,
      targetType: 'membership_order',
      targetId: result.order.id,
      actionUrl: '/profile/membership',
      message: `管理员为您开通了「${result.plan.name}（${parsedDays === null ? '终身' : `${parsedDays}天`}）」`,
      metadata: { planName: result.plan.name, durationDays: parsedDays },
    })
    .catch(() => {});

  return {
    message: '授予成功',
    order: result.order,
    membership: result.membership,
  };
}

/**
 * 管理员撤销用户某条会员记录（若撤销的是 active 记录，自动顺延队列并同步 RBAC 角色）
 */
export async function adminRevokeUserMembership(
  fastify,
  { operatorUserId, userMembershipId, reason = '' }
) {
  return await db.transaction(async (tx) => {
    const now = new Date();
    const [record] = await tx
      .select()
      .from(userMemberships)
      .where(eq(userMemberships.id, userMembershipId))
      .limit(1);

    if (!record) throw memberErr('会员记录不存在', 404);

    const lockKey = `membership:${record.userId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [updated] = await tx
      .update(userMemberships)
      .set({ status: 'revoked', expiresAt: now, remainingSeconds: 0 })
      .where(eq(userMemberships.id, record.id))
      .returning();

    await settleUserMembershipState(tx, record.userId, now);
    await syncUserMembershipRole(tx, fastify, record.userId);

    return {
      message: '已撤销该会员记录并同步角色权限',
      record: updated,
      reason,
      operatorUserId,
    };
  });
}

export async function listUserMemberships({ userId = null, planId = null, status = null, page = 1, limit = 20 } = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];
  if (userId) conditions.push(eq(userMemberships.userId, userId));
  if (planId) conditions.push(eq(userMemberships.planId, planId));
  if (status) conditions.push(eq(userMemberships.status, status));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ count: total }]] = await Promise.all([
    db
      .select({
        id: userMemberships.id,
        userId: userMemberships.userId,
        username: users.username,
        userName: users.name,
        userAvatar: users.avatar,
        planId: userMemberships.planId,
        planName: membershipPlans.name,
        planSlug: membershipPlans.slug,
        planColor: membershipPlans.color,
        tierLevel: membershipPlans.tierLevel,
        status: userMemberships.status,
        startsAt: userMemberships.startsAt,
        expiresAt: userMemberships.expiresAt,
        remainingSeconds: userMemberships.remainingSeconds,
        source: userMemberships.source,
        lastOrderNo: userMemberships.lastOrderNo,
        createdAt: userMemberships.createdAt,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .leftJoin(users, eq(userMemberships.userId, users.id))
      .where(whereClause)
      .orderBy(desc(userMemberships.createdAt), desc(userMemberships.id))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(userMemberships).where(whereClause),
  ]);

  return { items: rows, total: Number(total), page, limit };
}

export async function listMembershipOrders({ userId = null, status = null, page = 1, limit = 20 } = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];
  if (userId) conditions.push(eq(membershipOrders.userId, userId));
  if (status) conditions.push(eq(membershipOrders.status, status));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ count: total }]] = await Promise.all([
    db
      .select({
        order: membershipOrders,
        username: users.username,
        userName: users.name,
      })
      .from(membershipOrders)
      .leftJoin(users, eq(membershipOrders.userId, users.id))
      .where(whereClause)
      .orderBy(desc(membershipOrders.createdAt), desc(membershipOrders.id))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(membershipOrders).where(whereClause),
  ]);

  const items = rows.map((r) => ({
    ...r.order,
    username: r.username || null,
    userName: r.userName || null,
  }));

  return { items, total: Number(total), page, limit };
}

/**
 * 定时生命周期巡检（由 fastify.cleanup 定时调用）：
 * 1. 自动结算已过期会员（若队列有次级会员则无缝顺延，否则回收角色并发送到期通知）
 * 2. 对 3 天内即将到期的活跃会员发送一次续费提醒通知
 */
export async function processMembershipLifecycle(fastify) {
  const now = new Date();
  let settledCount = 0;
  let remindedCount = 0;

  // 1. 扫描已到期的 active 记录
  const expiredRows = await db
    .select({
      userId: userMemberships.userId,
      planName: membershipPlans.name,
    })
    .from(userMemberships)
    .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
    .where(
      and(
        eq(userMemberships.status, 'active'),
        isNotNull(userMemberships.expiresAt),
        lte(userMemberships.expiresAt, now)
      )
    )
    .limit(100);

  const uniqueExpiredUserIds = [...new Set(expiredRows.map((r) => r.userId))];
  const expiredNameByUser = new Map(expiredRows.map((r) => [r.userId, r.planName]));

  for (const uid of uniqueExpiredUserIds) {
    try {
      const nextActive = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${uid}`}))`);
        const { active } = await settleUserMembershipState(tx, uid, now);
        await syncUserMembershipRole(tx, fastify, uid);
        return active;
      });
      settledCount += 1;

      if (!nextActive) {
        await notificationService
          .send({
            userId: uid,
            type: 'membership_expired',
            actionUrl: '/profile/membership',
            message: `您的「${expiredNameByUser.get(uid) || '会员'}」已到期，如需继续享受专属权益请前往续费`,
            metadata: { planName: expiredNameByUser.get(uid) || '会员' },
          })
          .catch(() => {});
      }
    } catch (error) {
      fastify.log?.error(error, `[会员巡检] 结算用户 ${uid} 过期会员失败`);
    }
  }

  // 2. 扫描 3 天内即将到期且尚未提醒过的 active 记录
  const remindHorizon = new Date(now.getTime() + EXPIRING_SOON_DAYS * SECONDS_PER_DAY * 1000);
  const expiringRows = await db
    .select({
      id: userMemberships.id,
      userId: userMemberships.userId,
      expiresAt: userMemberships.expiresAt,
      planName: membershipPlans.name,
    })
    .from(userMemberships)
    .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
    .where(
      and(
        eq(userMemberships.status, 'active'),
        isNotNull(userMemberships.expiresAt),
        gt(userMemberships.expiresAt, now),
        lte(userMemberships.expiresAt, remindHorizon),
        isNull(userMemberships.expiringNotifiedAt)
      )
    )
    .limit(100);

  for (const row of expiringRows) {
    try {
      const daysLeft = Math.max(
        1,
        Math.ceil((new Date(row.expiresAt).getTime() - now.getTime()) / (SECONDS_PER_DAY * 1000))
      );
      await db
        .update(userMemberships)
        .set({ expiringNotifiedAt: now })
        .where(eq(userMemberships.id, row.id));

      await notificationService.send({
        userId: row.userId,
        type: 'membership_expiring',
        actionUrl: '/profile/membership',
        message: `您的「${row.planName}」将在 ${daysLeft} 天内到期，续费可无缝延续权益`,
        metadata: { planName: row.planName, daysLeft, expiresAt: row.expiresAt },
      });
      remindedCount += 1;
    } catch (error) {
      fastify.log?.error(error, `[会员巡检] 发送即将到期提醒失败 userId=${row.userId}`);
    }
  }

  return { settledCount, remindedCount };
}
