import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  membershipPlans,
  membershipSkus,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import { eq, and, or, ilike, lt, desc, sql, count, inArray } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import { normalizeDurationDays } from '../../../utils/duration.js';
import { loadLedgerCurrencyMetaMap } from '../../../utils/commerce.js';
import {
  memberErr,
  generateMembershipOrderNo,
  scopeMembershipIdempotencyKey,
  buildPlanSnapshot,
  buildRevokePlanSnapshot,
  isMembershipRecordActive,
  checkGrantOrderRevokeEligibility,
  getLatestPlanRevokeOrder,
  assertCanAcquirePlan,
  grantPlanDurationInTx,
  recomputeUserPlanFromOrders,
  syncUserPlanRole,
} from './membershipStateService.js';

function normalizeReason(reason, fallback = null) {
  const trimmed = reason != null ? String(reason).trim().slice(0, 200) : '';
  return trimmed || fallback;
}

function rethrowLedgerError(error) {
  const msg = error?.message || '';
  if (msg.includes('余额不足') || msg.includes('Insufficient')) {
    throw memberErr(msg, 400, 'INSUFFICIENT_BALANCE');
  }
  if (msg.includes('货币系统') || msg.includes('未启用') || msg.includes('不存在') || msg.includes('冻结')) {
    throw memberErr(msg, 400, 'LEDGER_ERROR');
  }
  throw error;
}

async function loadPurchasableSkuAndPlan(tx, skuId) {
  const [row] = await tx
    .select({ sku: membershipSkus, plan: membershipPlans })
    .from(membershipSkus)
    .innerJoin(membershipPlans, eq(membershipSkus.planId, membershipPlans.id))
    .where(eq(membershipSkus.id, skuId))
    .limit(1);

  if (!row) throw memberErr('所选会员周期规格不存在', 404, 'SKU_NOT_FOUND');
  if (!row.plan.isActive || !row.sku.isActive) {
    throw memberErr('该会员等级或周期套餐暂未开放购买', 400, 'SKU_INACTIVE');
  }
  return row;
}

async function assertNoPendingExternalOrder(tx, userId) {
  const [pending] = await tx
    .select({ orderNo: membershipOrders.orderNo })
    .from(membershipOrders)
    .where(and(eq(membershipOrders.userId, userId), eq(membershipOrders.status, 'pending')))
    .limit(1);
  if (pending) {
    throw memberErr(
      `您有一笔待支付的会员订单（${pending.orderNo}），请先完成支付或取消后再下单`,
      409,
      'PENDING_ORDER_EXISTS'
    );
  }
}

async function sendMembershipActivatedNotice({ userId, planName, durationDays, source }) {
  const durationText = durationDays ? `${durationDays} 天` : '终身有效';
  const prefix = source === 'admin_grant' ? '管理员为您授予了' : '您已成功开通';
  await notificationService
    .send({
      userId,
      type: 'membership_activated',
      actionUrl: '/profile/membership',
      message: `${prefix}「${planName}」（${durationText}）`,
      metadata: { planName, durationDays, source },
    })
    .catch(() => {});
}

/**
 * 站内货币购买/续费会员（强原子事务 + 幂等防重入）
 */
export async function buyMembershipWithLedger(fastify, { userId, skuId, idempotencyKey = null }) {
  if (!fastify.ledger?.deduct) {
    throw memberErr('账本系统未启用，暂不支持站内货币购买', 400, 'LEDGER_DISABLED');
  }

  const scopedKey = scopeMembershipIdempotencyKey(userId, idempotencyKey);
  const afterCommit = [];

  let txResult;
  try {
    txResult = await db.transaction(async (tx) => {
      const now = new Date();
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

      if (scopedKey) {
        const [existingOrder] = await tx
          .select()
          .from(membershipOrders)
          .where(eq(membershipOrders.idempotencyKey, scopedKey))
          .limit(1);
        if (existingOrder) {
          return { order: existingOrder, deduplicated: true };
        }
      }

      const { sku, plan } = await loadPurchasableSkuAndPlan(tx, skuId);
      if (!sku.allowLedgerPay) {
        throw memberErr('该周期套餐仅支持人民币在线直购', 400, 'LEDGER_PAY_DISABLED');
      }

      const price = Number(sku.price || 0);
      if (price <= 0) {
        throw memberErr('该周期套餐站内货币售价配置异常，请联系管理员', 400, 'INVALID_LEDGER_PRICE');
      }

      await assertNoPendingExternalOrder(tx, userId);

      const orderNo = generateMembershipOrderNo();
      const snapshot = buildPlanSnapshot(plan, sku);

      let ledgerTxId = null;
      try {
        const ledgerRes = await fastify.ledger.deduct({
          userId,
          amount: price,
          currencyCode: sku.currencyCode || 'credits',
          type: 'membership_purchase',
          referenceType: 'membership_order',
          referenceId: orderNo,
          description: `开通会员: ${plan.name}（${sku.name}）`,
          metadata: { orderNo, planId: plan.id, skuId: sku.id },
          tx,
        });
        ledgerTxId = ledgerRes?.id ?? ledgerRes?.transaction?.id ?? null;
      } catch (err) {
        rethrowLedgerError(err);
      }

      const granted = await grantPlanDurationInTx(tx, fastify, {
        userId,
        plan,
        durationDays: sku.durationDays,
        source: 'purchase',
        orderNo,
        now,
        onAfterCommit: (fn) => afterCommit.push(fn),
      });

      const [order] = await tx
        .insert(membershipOrders)
        .values({
          orderNo,
          userId,
          planId: plan.id,
          skuId: sku.id,
          planSnapshot: snapshot,
          actionType: granted.actionType,
          paymentChannel: 'ledger',
          settledCurrency: sku.currencyCode || 'credits',
          settledAmount: price,
          ledgerTransactionId: ledgerTxId,
          idempotencyKey: scopedKey,
          status: 'fulfilled',
          userMembershipId: granted.record.id,
          fulfilledAt: now,
          metadata: { durationDays: sku.durationDays ?? null },
        })
        .returning();

      return {
        order,
        record: granted.record,
        plan,
        sku,
        deduplicated: false,
      };
    });
  } catch (error) {
    if (scopedKey && error?.code === '23505') {
      const [existingOrder] = await db
        .select()
        .from(membershipOrders)
        .where(eq(membershipOrders.idempotencyKey, scopedKey))
        .limit(1);
      if (existingOrder) {
        return { message: '开通成功', order: existingOrder, deduplicated: true };
      }
    }
    throw error;
  }

  for (const fn of afterCommit) fn();

  if (!txResult.deduplicated) {
    await sendMembershipActivatedNotice({
      userId,
      planName: txResult.plan.name,
      durationDays: txResult.sku.durationDays,
      source: 'purchase',
    });
  }

  return {
    message: '开通成功',
    order: txResult.order,
    deduplicated: txResult.deduplicated,
  };
}

/**
 * 创建待支付会员订单（供外部人民币直购使用）
 */
export async function createPendingMembershipOrder(
  fastify,
  { userId, skuId, paymentOrderNo = null, idempotencyKey = null }
) {
  const scopedKey = scopeMembershipIdempotencyKey(userId, idempotencyKey);

  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

      if (scopedKey) {
        const [existing] = await tx
          .select()
          .from(membershipOrders)
          .where(eq(membershipOrders.idempotencyKey, scopedKey))
          .limit(1);
        if (existing) return existing;
      }

      const { sku, plan } = await loadPurchasableSkuAndPlan(tx, skuId);
      const fiatPriceFen = Number(sku.fiatPriceFen || 0);
      if (!Number.isSafeInteger(fiatPriceFen) || fiatPriceFen <= 0) {
        throw memberErr('该会员周期套餐未配置人民币直购价', 400, 'FIAT_PRICE_NOT_CONFIGURED');
      }

      await assertNoPendingExternalOrder(tx, userId);
      const existing = await assertCanAcquirePlan(tx, userId, plan, now);
      const actionType =
        existing && existing.status === 'active' && (existing.expiresAt === null || existing.expiresAt > now)
          ? 'renew'
          : 'purchase';

      const orderNo = generateMembershipOrderNo();
      const snapshot = buildPlanSnapshot(plan, sku);

      const [order] = await tx
        .insert(membershipOrders)
        .values({
          orderNo,
          userId,
          planId: plan.id,
          skuId: sku.id,
          planSnapshot: snapshot,
          actionType,
          paymentChannel: 'external_payment',
          settledCurrency: 'CNY',
          settledAmount: fiatPriceFen,
          paymentOrderNo,
          idempotencyKey: scopedKey,
          status: 'pending',
          metadata: { durationDays: sku.durationDays ?? null },
        })
        .returning();

      return order;
    });
  } catch (error) {
    if (scopedKey && error?.code === '23505') {
      const [existing] = await db
        .select()
        .from(membershipOrders)
        .where(eq(membershipOrders.idempotencyKey, scopedKey))
        .limit(1);
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * 支付成功后履约待支付会员订单（幂等，支持复用外部支付事务）
 */
export async function fulfillMembershipOrder(
  fastify,
  orderNo,
  { tx: externalTx = null, paymentOrderNo = null, onAfterCommit = null } = {}
) {
  const localAfterCommit = [];
  const registerHook = (fn) => {
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommit.push(fn);
  };

  const run = async (tx) => {
    const now = new Date();
    const [order] = await tx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr(`会员订单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
    if (order.status === 'fulfilled') return { order, alreadyFulfilled: true };
    if (order.status !== 'pending') {
      throw memberErr(`会员订单状态为 ${order.status}，无法履约`, 409, 'INVALID_ORDER_STATUS');
    }

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${order.userId}`}))`);

    const [plan] = await tx
      .select()
      .from(membershipPlans)
      .where(eq(membershipPlans.id, order.planId))
      .limit(1);
    if (!plan) throw memberErr('关联会员等级不存在', 404, 'PLAN_NOT_FOUND');

    const snapshot = order.planSnapshot || {};
    const durationDays = snapshot.durationDays ?? null;

    const granted = await grantPlanDurationInTx(tx, fastify, {
      userId: order.userId,
      plan,
      durationDays,
      source: 'purchase',
      orderNo: order.orderNo,
      now,
      onAfterCommit: registerHook,
    });

    const [updatedOrder] = await tx
      .update(membershipOrders)
      .set({
        status: 'fulfilled',
        actionType: granted.actionType,
        paymentOrderNo: paymentOrderNo || order.paymentOrderNo,
        userMembershipId: granted.record.id,
        fulfilledAt: now,
        metadata: { ...(order.metadata || {}), durationDays },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return {
      order: updatedOrder,
      alreadyFulfilled: false,
      planName: plan.name,
      durationDays,
    };
  };

  const result = externalTx ? await run(externalTx) : await db.transaction(run);

  if (!externalTx) {
    for (const fn of localAfterCommit) fn();
  }

  if (!result.alreadyFulfilled && result.order?.userId) {
    const notify = () =>
      sendMembershipActivatedNotice({
        userId: result.order.userId,
        planName: result.planName || result.order.planSnapshot?.planName || '会员',
        durationDays: result.durationDays,
        source: 'purchase',
      });
    if (typeof onAfterCommit === 'function') onAfterCommit(notify);
    else await notify();
  }

  return result;
}

/**
 * 取消待支付会员订单
 */
export async function cancelMembershipOrder(orderNo, { tx: externalTx = null, reason = null } = {}) {
  const run = async (tx) => {
    const [order] = await tx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) return { cancelled: false };
    if (order.status === 'cancelled') return { cancelled: true, order, alreadyCancelled: true };
    if (order.status !== 'pending') return { cancelled: false, order };

    const [updated] = await tx
      .update(membershipOrders)
      .set({
        status: 'cancelled',
        idempotencyKey: null,
        metadata: {
          ...(order.metadata || {}),
          cancelReason: reason || '支付取消或超时',
          cancelledAt: new Date().toISOString(),
        },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return { cancelled: true, order: updated, alreadyCancelled: false };
  };

  return externalTx ? await run(externalTx) : await db.transaction(run);
}

/**
 * 清理超时的孤儿 pending 会员订单
 */
export async function closeOrphanPendingMembershipOrders(olderThanMinutes = 45) {
  const cutoff = new Date(Date.now() - Math.max(5, olderThanMinutes) * 60 * 1000);
  const stale = await db
    .select({ orderNo: membershipOrders.orderNo })
    .from(membershipOrders)
    .where(and(eq(membershipOrders.status, 'pending'), lt(membershipOrders.createdAt, cutoff)))
    .limit(100);

  let closedCount = 0;
  for (const row of stale) {
    try {
      const res = await cancelMembershipOrder(row.orderNo, { reason: '待支付订单超时自动关闭' });
      if (res.cancelled && !res.alreadyCancelled) closedCount += 1;
    } catch {
      // 忽略单笔失败
    }
  }
  return closedCount;
}

/**
 * 退款会员订单（按剩余有效订单重放精确重算到期时间与 RBAC 角色）
 */
export async function refundMembershipOrder(
  fastify,
  orderNo,
  {
    tx: externalTx = null,
    reason = '会员订单退款',
    force = false,
    forbidExternalPayment = false,
    onAfterCommit = null,
  } = {}
) {
  const localAfterCommit = [];
  const registerHook = (fn) => {
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommit.push(fn);
  };

  const run = async (tx) => {
    const now = new Date();
    const [order] = await tx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr(`会员订单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
    if (order.status === 'refunded') return { order, alreadyRefunded: true };

    if (order.paymentChannel === 'admin_grant') {
      throw memberErr(
        '后台手动授予记录不可执行退款，请直接对该记录执行「撤回」操作',
        400,
        'ADMIN_GRANT_NOT_REFUNDABLE'
      );
    }

    if (order.actionType === 'admin_revoke') {
      throw memberErr('后台撤销记录不可执行退款', 400, 'ADMIN_REVOKE_NOT_REFUNDABLE');
    }

    if (forbidExternalPayment && order.paymentChannel === 'external_payment') {
      throw memberErr(
        '该订单为微信/支付宝直购订单，请前往「支付管理」发起原路退款',
        400,
        'EXTERNAL_PAYMENT_REFUND_USE_PAYMENT_ADMIN'
      );
    }

    if (order.status !== 'fulfilled' && !force) {
      throw memberErr(`订单当前状态为 ${order.status}，无法退款`, 409, 'INVALID_ORDER_STATUS');
    }

    if (order.userId) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${order.userId}`}))`);
    }

    const [updatedOrder] = await tx
      .update(membershipOrders)
      .set({
        status: 'refunded',
        refundedAt: now,
        metadata: { ...(order.metadata || {}), refundReason: reason },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    // 站内货币原路冲正
    if (order.paymentChannel === 'ledger' && order.ledgerTransactionId) {
      if (!fastify.ledger?.reverse) {
        throw memberErr('账本系统未启用，无法执行站内货币退款', 400, 'LEDGER_DISABLED');
      }
      await fastify.ledger.reverse({
        originalTransactionId: order.ledgerTransactionId,
        reason,
        metadata: {
          orderNo: order.orderNo,
          referenceType: 'membership_order_refund',
        },
        tx,
      });
    }

    // 基于该等级剩余有效订单精确重算会员状态与 RBAC 角色
    if (order.userId && order.status === 'fulfilled') {
      const [plan] = await tx
        .select()
        .from(membershipPlans)
        .where(eq(membershipPlans.id, order.planId))
        .limit(1);
      if (plan) {
        await recomputeUserPlanFromOrders(tx, fastify, {
          userId: order.userId,
          plan,
          emptyStatus: 'expired',
          now,
          onAfterCommit: registerHook,
        });
      }
    }

    return { order: updatedOrder, alreadyRefunded: false };
  };

  const result = externalTx ? await run(externalTx) : await db.transaction(run);
  if (!externalTx) {
    for (const fn of localAfterCommit) fn();
  }
  return result;
}

/**
 * 管理员手动授予用户会员
 */
export async function adminGrantMembership(
  fastify,
  { operatorUserId, userId, planId, durationDays = null, reason = null }
) {
  const normalizedDays = normalizeDurationDays(durationDays);
  const afterCommit = [];

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [[targetUser], [plan]] = await Promise.all([
      tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1),
      tx.select().from(membershipPlans).where(eq(membershipPlans.id, planId)).limit(1),
    ]);
    if (!targetUser) throw memberErr('目标用户不存在', 404, 'USER_NOT_FOUND');
    if (!plan) throw memberErr('会员等级不存在', 404, 'PLAN_NOT_FOUND');

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

    const orderNo = generateMembershipOrderNo();
    const granted = await grantPlanDurationInTx(tx, fastify, {
      userId,
      plan,
      durationDays: normalizedDays,
      source: 'admin_grant',
      orderNo,
      now,
      onAfterCommit: (fn) => afterCommit.push(fn),
    });

    const snapshot = buildPlanSnapshot(plan, null, normalizedDays);
    const [order] = await tx
      .insert(membershipOrders)
      .values({
        orderNo,
        userId,
        planId: plan.id,
        skuId: null,
        planSnapshot: snapshot,
        actionType: 'admin_grant',
        paymentChannel: 'admin_grant',
        settledCurrency: 'FREE',
        settledAmount: 0,
        status: 'fulfilled',
        userMembershipId: granted.record.id,
        fulfilledAt: now,
        metadata: {
          operatorUserId,
          durationDays: normalizedDays,
          reason: normalizeReason(reason, null),
        },
      })
      .returning();

    return { order, record: granted.record, plan };
  });

  for (const fn of afterCommit) fn();

  await sendMembershipActivatedNotice({
    userId,
    planName: result.plan.name,
    durationDays: normalizedDays,
    source: 'admin_grant',
  });

  return { message: '授予成功', order: result.order, record: result.record };
}

/**
 * 管理员撤销指定用户会员记录（整卡撤销：清零该等级当前权益并写入一条后台撤销流水作为重放截断点）
 */
export async function adminRevokeUserMembership(
  fastify,
  { operatorUserId, userMembershipId, reason = null }
) {
  const safeReason = normalizeReason(reason, '管理员手动撤销');
  const afterCommit = [];

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    // 先无锁获取 userId，再按统一锁序获取 advisory lock -> user_memberships 行锁，避免与授予/撤回并发 AB-BA 死锁
    const [target] = await tx
      .select({ userId: userMemberships.userId })
      .from(userMemberships)
      .where(eq(userMemberships.id, userMembershipId))
      .limit(1);

    if (!target) throw memberErr('会员记录不存在', 404, 'RECORD_NOT_FOUND');

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${target.userId}`}))`);

    const [row] = await tx
      .select({ record: userMemberships, plan: membershipPlans })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(eq(userMemberships.id, userMembershipId))
      .for('update')
      .limit(1);

    if (!row) throw memberErr('会员记录不存在', 404, 'RECORD_NOT_FOUND');
    if (row.record.status === 'revoked') {
      throw memberErr('该会员记录已被撤销', 400, 'ALREADY_REVOKED');
    }
    if (!isMembershipRecordActive(row.record, now)) {
      throw memberErr('该会员记录已过期，无需撤销', 400, 'MEMBERSHIP_NOT_ACTIVE');
    }

    const [updated] = await tx
      .update(userMemberships)
      .set({
        status: 'revoked',
        revokedReason: safeReason,
        revokedBy: operatorUserId,
        revokedAt: now,
        updatedAt: now,
      })
      .where(eq(userMemberships.id, row.record.id))
      .returning();

    await syncUserPlanRole(tx, fastify, row.record.userId, row.plan.roleId, {
      active: false,
      onAfterCommit: (fn) => afterCommit.push(fn),
    });

    const orderNo = generateMembershipOrderNo();
    const snapshot = buildRevokePlanSnapshot(row.plan, row.record, now);
    const [revokeOrder] = await tx
      .insert(membershipOrders)
      .values({
        orderNo,
        userId: row.record.userId,
        planId: row.plan.id,
        skuId: null,
        planSnapshot: snapshot,
        actionType: 'admin_revoke',
        paymentChannel: 'admin_revoke',
        settledCurrency: 'FREE',
        settledAmount: 0,
        status: 'revoked',
        userMembershipId: updated.id,
        fulfilledAt: now,
        metadata: {
          operatorUserId,
          reason: safeReason,
          previousStatus: row.record.status,
          previousExpiresAt: row.record.expiresAt
            ? new Date(row.record.expiresAt).toISOString()
            : null,
        },
      })
      .returning();

    return {
      record: updated,
      order: revokeOrder,
      previousStatus: row.record.status,
      planName: row.plan.name,
      reason: safeReason,
    };
  });

  for (const fn of afterCommit) fn();

  await notificationService
    .send({
      userId: result.record.userId,
      type: 'membership_revoked',
      actionUrl: '/profile/membership?tab=orders',
      message: `您的「${result.planName}」已被管理员撤销（原因：${result.reason}）`,
      metadata: {
        planName: result.planName,
        reason: result.reason,
        scope: 'membership',
        orderNo: result.order?.orderNo || null,
      },
    })
    .catch(() => {});

  return { message: '已撤销该会员记录', ...result };
}

/**
 * 管理员单笔撤回后台手动授予订单（标记原授予单为 revoked，并按时间线重放重算剩余有效期）
 */
export async function adminRevokeGrantOrder(
  fastify,
  { operatorUserId, orderNo, reason = null }
) {
  const safeReason = normalizeReason(reason, '管理员撤回后台授予');
  const afterCommit = [];

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [order] = await tx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr(`会员订单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
    if (order.paymentChannel === 'admin_grant' && order.status === 'revoked') {
      return { order, alreadyRevoked: true };
    }
    if (!order.userId) {
      throw memberErr('关联用户已不存在，无法撤回该授予记录', 400, 'USER_NOT_FOUND');
    }

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${order.userId}`}))`);

    const [[membership], [plan], latestRevoke] = await Promise.all([
      tx
        .select()
        .from(userMemberships)
        .where(and(eq(userMemberships.userId, order.userId), eq(userMemberships.planId, order.planId)))
        .limit(1),
      tx.select().from(membershipPlans).where(eq(membershipPlans.id, order.planId)).limit(1),
      getLatestPlanRevokeOrder(tx, order.userId, order.planId),
    ]);

    if (!plan) throw memberErr('关联会员等级不存在', 404, 'PLAN_NOT_FOUND');

    const eligibility = checkGrantOrderRevokeEligibility(order, membership, latestRevoke, now);
    if (!eligibility.eligible) {
      throw memberErr(eligibility.message, eligibility.statusCode, eligibility.code);
    }

    const [updatedOrder] = await tx
      .update(membershipOrders)
      .set({
        status: 'revoked',
        metadata: {
          ...(order.metadata || {}),
          revokeReason: safeReason,
          revokedBy: operatorUserId,
          revokedAt: now.toISOString(),
        },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    const recomputed = await recomputeUserPlanFromOrders(tx, fastify, {
      userId: order.userId,
      plan,
      emptyStatus: 'revoked',
      revokeMeta: { reason: safeReason, operatorUserId },
      now,
      onAfterCommit: (fn) => afterCommit.push(fn),
    });

    const durationDays =
      order.planSnapshot?.durationDays !== undefined
        ? order.planSnapshot.durationDays
        : (order.metadata?.durationDays ?? null);

    return {
      order: updatedOrder,
      record: recomputed?.record || null,
      stillActive: Boolean(recomputed?.stillActive),
      expiresAt: recomputed?.expiresAt || null,
      planName: plan.name,
      durationDays,
      reason: safeReason,
      alreadyRevoked: false,
    };
  });

  for (const fn of afterCommit) fn();

  if (result.alreadyRevoked) {
    return { message: '该授予记录已撤回', ...result };
  }

  const durationText = result.durationDays ? `${result.durationDays} 天` : '终身有效';
  const outcomeText = result.stillActive ? '当前有效期已同步更新' : '该等级会员已失效';

  await notificationService
    .send({
      userId: result.order.userId,
      type: 'membership_revoked',
      actionUrl: '/profile/membership?tab=orders',
      message: `管理员撤回了一笔「${result.planName}」后台授予（${durationText}），原因：${result.reason}，${outcomeText}`,
      metadata: {
        planName: result.planName,
        durationDays: result.durationDays,
        reason: result.reason,
        scope: 'order',
        orderNo: result.order.orderNo,
        stillActive: result.stillActive,
      },
    })
    .catch(() => {});

  return {
    message: result.stillActive ? '已撤回该笔授予并重算有效期' : '已撤回该笔授予并回收会员权限',
    ...result,
  };
}

/**
 * 分页查询用户会员列表（管理端）
 */
export async function listUserMemberships({
  page = 1,
  limit = 20,
  userId = null,
  planId = null,
  status = null,
} = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];
  if (userId) conditions.push(eq(userMemberships.userId, userId));
  if (planId) conditions.push(eq(userMemberships.planId, planId));
  if (status) conditions.push(eq(userMemberships.status, status));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        record: userMemberships,
        planName: membershipPlans.name,
        planSlug: membershipPlans.slug,
        planColor: membershipPlans.color,
        tierLevel: membershipPlans.tierLevel,
        username: users.username,
        userName: users.name,
        userAvatar: users.avatar,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .innerJoin(users, eq(userMemberships.userId, users.id))
      .where(whereClause)
      .orderBy(desc(userMemberships.updatedAt), desc(userMemberships.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(userMemberships).where(whereClause),
  ]);

  return {
    items: rows.map((r) => ({
      ...r.record,
      planName: r.planName,
      planSlug: r.planSlug,
      planColor: r.planColor,
      tierLevel: r.tierLevel,
      user: {
        id: r.record.userId,
        username: r.username,
        name: r.userName,
        avatar: r.userAvatar,
      },
    })),
    page,
    limit,
    total: Number(total || 0),
  };
}

/**
 * 分页查询会员订单列表（用户端 & 管理端共用）
 */
export async function listMembershipOrders({
  userId = null,
  status = null,
  paymentChannel = null,
  keyword = null,
  page = 1,
  limit = 20,
  includeCanRevoke = false,
  fastify = null,
} = {}) {
  const offset = (page - 1) * limit;
  const conditions = [];
  if (userId) conditions.push(eq(membershipOrders.userId, userId));
  if (status) conditions.push(eq(membershipOrders.status, status));
  if (paymentChannel) conditions.push(eq(membershipOrders.paymentChannel, paymentChannel));
  if (keyword && String(keyword).trim()) {
    const pattern = `%${String(keyword).trim()}%`;
    conditions.push(
      or(
        ilike(membershipOrders.orderNo, pattern),
        ilike(membershipOrders.paymentOrderNo, pattern)
      )
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        order: membershipOrders,
        username: users.username,
        userName: users.name,
        userAvatar: users.avatar,
      })
      .from(membershipOrders)
      .leftJoin(users, eq(membershipOrders.userId, users.id))
      .where(whereClause)
      .orderBy(desc(membershipOrders.createdAt), desc(membershipOrders.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(membershipOrders).where(whereClause),
  ]);

  const ledgerCodes = rows
    .filter((r) => r.order.paymentChannel === 'ledger' && r.order.settledCurrency)
    .map((r) => r.order.settledCurrency);
  const currencyMap = await loadLedgerCurrencyMetaMap(fastify?.ledger, ledgerCodes);

  // 管理端批量计算后台授予单是否处于可撤回状态
  const membershipMap = new Map();
  const latestRevokeMap = new Map();
  const now = new Date();
  if (includeCanRevoke) {
    const grantCandidates = rows.filter(
      (r) => r.order.paymentChannel === 'admin_grant' && r.order.status === 'fulfilled' && r.order.userId
    );
    if (grantCandidates.length > 0) {
      const candidateUserIds = [...new Set(grantCandidates.map((r) => r.order.userId))];
      const candidatePlanIds = [...new Set(grantCandidates.map((r) => r.order.planId))];
      const [membershipRows, revokeRows] = await Promise.all([
        db
          .select()
          .from(userMemberships)
          .where(
            and(
              inArray(userMemberships.userId, candidateUserIds),
              inArray(userMemberships.planId, candidatePlanIds)
            )
          ),
        db
          .select({
            id: membershipOrders.id,
            userId: membershipOrders.userId,
            planId: membershipOrders.planId,
            fulfilledAt: membershipOrders.fulfilledAt,
            createdAt: membershipOrders.createdAt,
          })
          .from(membershipOrders)
          .where(
            and(
              inArray(membershipOrders.userId, candidateUserIds),
              inArray(membershipOrders.planId, candidatePlanIds),
              eq(membershipOrders.actionType, 'admin_revoke')
            )
          )
          .orderBy(
            desc(sql`COALESCE(${membershipOrders.fulfilledAt}, ${membershipOrders.createdAt})`),
            desc(membershipOrders.id)
          ),
      ]);

      for (const m of membershipRows) {
        membershipMap.set(`${m.userId}:${m.planId}`, m);
      }
      for (const rev of revokeRows) {
        const key = `${rev.userId}:${rev.planId}`;
        if (!latestRevokeMap.has(key)) {
          latestRevokeMap.set(key, rev);
        }
      }
    }
  }

  return {
    items: rows.map((r) => {
      const curr =
        r.order.paymentChannel === 'ledger' ? currencyMap.get(r.order.settledCurrency) : null;
      const pairKey = r.order.userId ? `${r.order.userId}:${r.order.planId}` : null;
      const canRevoke =
        includeCanRevoke && pairKey
          ? checkGrantOrderRevokeEligibility(
              r.order,
              membershipMap.get(pairKey) || null,
              latestRevokeMap.get(pairKey) || null,
              now
            ).eligible
          : false;
      return {
        ...r.order,
        ...(includeCanRevoke ? { canRevoke } : {}),
        currencyName: curr?.name || r.order.settledCurrency,
        currencySymbol: curr?.symbol || '',
        currencyPrecision: curr?.precision ?? 0,
        user: r.order.userId
          ? {
              id: r.order.userId,
              username: r.username,
              name: r.userName,
              avatar: r.userAvatar,
            }
          : null,
      };
    }),
    page,
    limit,
    total: Number(total || 0),
  };
}
