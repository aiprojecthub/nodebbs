import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  membershipPlans,
  membershipSkus,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import { eq, and, lt, desc, count, sql } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import {
  SECONDS_PER_DAY,
  memberErr,
  generateOrderNo,
  scopeIdempotencyKey,
  buildPlanSnapshot,
  settleUserMembershipState,
  syncUserMembershipRole,
  assertCanAcquirePlan,
  grantDuration,
} from './membershipStateService.js';

/**
 * 加载有效在售的 SKU 与对应 Plan（buyMembershipWithLedger / createPendingMembershipOrder 共用）
 */
async function loadActiveSkuAndPlan(trx, skuId) {
  const [skuRow] = await trx
    .select({ sku: membershipSkus, plan: membershipPlans })
    .from(membershipSkus)
    .innerJoin(membershipPlans, eq(membershipSkus.planId, membershipPlans.id))
    .where(eq(membershipSkus.id, skuId))
    .limit(1);

  if (!skuRow || !skuRow.sku.isActive || !skuRow.plan.isActive) {
    throw memberErr('该会员套餐不存在或已下架', 404, 'SKU_NOT_FOUND');
  }
  return skuRow;
}

/**
 * 统一派发会员开通站内通知（消除 3 处重复拼装）
 */
function sendMembershipActivatedNotification(
  fastify,
  { userId, orderId, planName, skuName = '', durationDays = undefined, actionType = null, triggeredByUserId = null, isAdminGrant = false }
) {
  if (!userId) return;
  const message = isAdminGrant
    ? `管理员为您开通了「${planName}（${durationDays === null ? '终身' : `${durationDays}天`}）」`
    : `您的「${planName}${skuName ? `（${skuName}）` : ''}」已生效`;

  notificationService
    .send({
      userId,
      type: 'membership_activated',
      ...(triggeredByUserId ? { triggeredByUserId } : {}),
      targetType: 'membership_order',
      targetId: orderId,
      actionUrl: '/profile/membership',
      message,
      metadata: {
        planName,
        ...(skuName ? { skuName } : {}),
        ...(durationDays !== undefined ? { durationDays } : {}),
        ...(actionType ? { actionType } : {}),
      },
    })
    .catch((e) => fastify?.log?.error(e, '[会员] 发送开通通知失败'));
}

/**
 * 校验用户不存在进行中的待支付外部会员订单（同时保护余额购买与外部下单，杜绝并发连开终身会员导致回调失败）
 */
async function assertNoPendingExternalOrder(trx, userId) {
  const [existingPending] = await trx
    .select({ orderNo: membershipOrders.orderNo })
    .from(membershipOrders)
    .where(and(eq(membershipOrders.userId, userId), eq(membershipOrders.status, 'pending')))
    .limit(1);
  if (existingPending) {
    throw memberErr(
      '您已有一笔待支付的会员订单，请先完成支付或取消后再下单',
      400,
      'PENDING_ORDER_EXISTS'
    );
  }
}

/**
 * 站内余额购买会员 SKU（先加用户咨询锁再查幂等 + 拦截待支付外单 + 兜底 23505）
 */
export async function buyMembershipWithLedger(fastify, { userId, skuId, idempotencyKey = null }) {
  if (!fastify.ledger?.deduct) {
    throw memberErr('账本服务未启用，请使用在线支付开通会员', 503, 'LEDGER_UNAVAILABLE');
  }

  const scopedKey = scopeIdempotencyKey(userId, idempotencyKey);
  const afterCommit = [];

  let result;
  try {
    result = await db.transaction(async (tx) => {
      const now = new Date();
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

      if (scopedKey) {
        const [existingOrder] = await tx
          .select()
          .from(membershipOrders)
          .where(
            and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId))
          )
          .limit(1);
        if (existingOrder) {
          return { message: '开通成功', order: existingOrder, deduplicated: true };
        }
      }

      const { sku, plan } = await loadActiveSkuAndPlan(tx, skuId);
      if (!sku.allowLedgerPay) {
        throw memberErr('该套餐仅支持人民币在线支付开通', 400, 'LEDGER_PAY_DISABLED');
      }

      const amount = Number(sku.price || 0);
      if (amount <= 0) {
        throw memberErr('该套餐站内货币售价配置异常，请联系管理员', 400, 'INVALID_LEDGER_PRICE');
      }

      await assertNoPendingExternalOrder(tx, userId);
      await assertCanAcquirePlan(tx, userId, plan, now);

      const orderNo = generateOrderNo();
      const currencyCode = sku.currencyCode || 'credits';
      let ledgerTransactionId = null;
      let newBalance = 0;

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

      const granted = await grantDuration(fastify, {
        tx,
        userId,
        planId: plan.id,
        durationDays: sku.durationDays,
        source: 'purchase',
        orderNo,
        onAfterCommit: (fn) => afterCommit.push(fn),
      });

      const orderMetadata = {
        ...(granted.previousExpiresAt ? { previousExpiresAt: granted.previousExpiresAt } : {}),
        ...(granted.previousRemainingSeconds !== null
          ? { previousRemainingSeconds: granted.previousRemainingSeconds }
          : {}),
      };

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
          metadata: Object.keys(orderMetadata).length > 0 ? orderMetadata : null,
        })
        .returning();

      return {
        message:
          granted.actionType === 'queue'
            ? `已将「${plan.name}」加入顺延队列，将在当前更高阶会员到期后生效`
            : `「${plan.name}」开通成功！`,
        order,
        membership: granted.record,
        actionType: granted.actionType,
        balance: newBalance,
        notifyInfo: { planName: plan.name, skuName: sku.name, actionType: granted.actionType },
      };
    });
  } catch (error) {
    if (scopedKey && (error?.code === '23505' || error?.cause?.code === '23505')) {
      const [existingOrder] = await db
        .select()
        .from(membershipOrders)
        .where(
          and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId))
        )
        .limit(1);
      if (existingOrder) {
        return { message: '开通成功', order: existingOrder, deduplicated: true };
      }
    }
    throw error;
  }

  for (const fn of afterCommit) fn();

  if (result.notifyInfo && !result.deduplicated) {
    sendMembershipActivatedNotification(fastify, {
      userId,
      orderId: result.order.id,
      ...result.notifyInfo,
    });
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
 * 创建待支付外部支付会员订单（锁内幂等检查 + 兜底 23505）
 */
export async function createPendingMembershipOrder(
  fastify,
  { userId, skuId, paymentOrderNo = null, idempotencyKey = null, tx = null }
) {
  const scopedKey = scopeIdempotencyKey(userId, idempotencyKey);

  const run = async (trx) => {
    const now = new Date();
    await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${userId}`}))`);

    if (scopedKey) {
      const [existing] = await trx
        .select()
        .from(membershipOrders)
        .where(
          and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId))
        )
        .limit(1);
      if (existing) return existing;
    }

    const { sku, plan } = await loadActiveSkuAndPlan(trx, skuId);
    if (!sku.fiatPriceFen || Number(sku.fiatPriceFen) <= 0) {
      throw memberErr('该会员套餐暂不支持人民币在线支付', 400, 'FIAT_PRICE_NOT_CONFIGURED');
    }

    await assertCanAcquirePlan(trx, userId, plan, now);
    await assertNoPendingExternalOrder(trx, userId);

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

  try {
    return tx ? await run(tx) : await db.transaction(run);
  } catch (error) {
    if (scopedKey && (error?.code === '23505' || error?.cause?.code === '23505')) {
      const [existing] = await db
        .select()
        .from(membershipOrders)
        .where(
          and(eq(membershipOrders.idempotencyKey, scopedKey), eq(membershipOrders.userId, userId))
        )
        .limit(1);
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * 外部支付回调履约会员订单（幂等安全 + 极端冲突永不回滚支付回调 + 事务提交后发通知）
 */
export async function fulfillMembershipOrder(
  fastify,
  orderNo,
  { tx = null, paymentOrderNo = null, onAfterCommit = null } = {}
) {
  const localAfterCommit = [];
  const registerAfterCommit = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommit.push(fn);
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) throw memberErr('会员订单不存在', 404);
    if (order.status === 'fulfilled' || order.status === 'needs_manual_review') {
      return { order, deduplicated: true };
    }
    if (order.status !== 'pending') {
      throw memberErr(`会员订单状态 '${order.status}' 不允许履约`, 400);
    }

    const snapshot = order.planSnapshot || {};
    const isExternalPaymentTx = Boolean(tx && order.paymentChannel === 'external_payment');

    try {
      const granted = await grantDuration(fastify, {
        tx: trx,
        userId: order.userId,
        planId: order.planId,
        durationDays: snapshot.durationDays ?? null,
        source: 'purchase',
        orderNo: order.orderNo,
        onAfterCommit: registerAfterCommit,
      });

      const nextMetadata = {
        ...(order.metadata || {}),
        ...(granted.previousExpiresAt ? { previousExpiresAt: granted.previousExpiresAt } : {}),
        ...(granted.previousRemainingSeconds !== null
          ? { previousRemainingSeconds: granted.previousRemainingSeconds }
          : {}),
      };

      const [updatedOrder] = await trx
        .update(membershipOrders)
        .set({
          status: 'fulfilled',
          actionType: granted.actionType,
          userMembershipId: granted.record.id,
          fulfilledAt: now,
          ...(paymentOrderNo ? { paymentOrderNo } : {}),
          ...(Object.keys(nextMetadata).length > 0 ? { metadata: nextMetadata } : {}),
        })
        .where(eq(membershipOrders.id, order.id))
        .returning();

      registerAfterCommit(() =>
        sendMembershipActivatedNotification(fastify, {
          userId: order.userId,
          orderId: updatedOrder.id,
          planName: snapshot.planName || granted.plan.name,
          skuName: snapshot.skuName || '',
          actionType: granted.actionType,
        })
      );

      return { order: updatedOrder, membership: granted.record, deduplicated: false };
    } catch (fulfillError) {
      if (!isExternalPaymentTx) throw fulfillError;
      // 外部法币支付已实收资金：绝不回滚支付回调，落为人工复核状态并告警
      fastify?.log?.error(
        fulfillError,
        `[会员] 外部支付订单 ${order.orderNo} 自动履约冲突，已转人工复核`
      );
      const [flaggedOrder] = await trx
        .update(membershipOrders)
        .set({
          status: 'needs_manual_review',
          ...(paymentOrderNo ? { paymentOrderNo } : {}),
          metadata: {
            ...(order.metadata || {}),
            needsManualReview: true,
            fulfillErrorCode: fulfillError?.code || 'FULFILL_FAILED',
            fulfillErrorMessage: fulfillError?.message || '自动履约异常，需管理员人工核查或原路退款',
            failedAt: now.toISOString(),
          },
        })
        .where(eq(membershipOrders.id, order.id))
        .returning();

      return { order: flaggedOrder, membership: null, deduplicated: false };
    }
  };

  const result = tx ? await run(tx) : await db.transaction(run);
  if (!tx) {
    for (const fn of localAfterCommit) fn();
  }

  return {
    order: result.order,
    ...(result.membership ? { membership: result.membership } : {}),
    ...(result.deduplicated ? { deduplicated: true } : {}),
  };
}

/**
 * 取消未支付的外部支付会员订单（清空 idempotencyKey 避免重放同一幂等键被锁死）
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
        idempotencyKey: null,
        metadata: { ...(order.metadata || {}), ...(reason ? { cancelReason: reason } : {}) },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return { order: updated };
  };

  return tx ? await run(tx) : await db.transaction(run);
}

/**
 * 定时清理超期孤儿 pending 会员订单
 */
export async function closeOrphanPendingMembershipOrders(expireMinutes = 45) {
  const cutoff = new Date(Date.now() - expireMinutes * 60 * 1000);
  const expiredOrders = await db
    .select({ orderNo: membershipOrders.orderNo })
    .from(membershipOrders)
    .where(and(eq(membershipOrders.status, 'pending'), lt(membershipOrders.createdAt, cutoff)))
    .limit(100);

  let closed = 0;
  for (const row of expiredOrders) {
    try {
      const res = await cancelMembershipOrder(row.orderNo, { reason: '待支付订单超时自动释放' });
      if (!res.deduplicated) closed += 1;
    } catch {
      // 忽略并发已完成订单
    }
  }
  return closed;
}

/**
 * 退款会员订单：
 * - 拒绝管理员手动免费授予单（admin_grant）
 * - 支持 force: true（外部支付渠道已完成真钱退款，永不抛错回滚 confirmRefundSucceeded）
 * - 修复「终身升级后被暂停再退款」与「合并挂起时长后升终身再退款」丢时长 Bug
 */
export async function refundMembershipOrder(
  fastify,
  orderNo,
  {
    tx = null,
    reason = null,
    forbidExternalPayment = false,
    force = false,
    onAfterCommit = null,
  } = {}
) {
  const localAfterCommit = [];
  const registerAfterCommit = (fn) => {
    if (typeof fn !== 'function') return;
    if (typeof onAfterCommit === 'function') onAfterCommit(fn);
    else localAfterCommit.push(fn);
  };

  const run = async (trx) => {
    const now = new Date();
    const [order] = await trx
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .for('update')
      .limit(1);

    if (!order) {
      if (force) return { order: null, deduplicated: true };
      throw memberErr('会员订单不存在', 404);
    }
    if (forbidExternalPayment && order.paymentChannel === 'external_payment') {
      throw memberErr(
        `该订单通过外部支付（${order.paymentOrderNo || ''}）完成，请前往「支付管理」发起原路退款（将自动联动回收会员时长）`,
        400,
        'EXTERNAL_PAYMENT_REFUND_REQUIRED'
      );
    }
    if (!force && order.paymentChannel === 'admin_grant') {
      throw memberErr('管理员手动授予的记录不支持订单退款，请在「会员列表」中直接撤销', 400, 'ADMIN_GRANT_NOT_REFUNDABLE');
    }
    if (order.status === 'refunded') return { order, deduplicated: true };

    const canRollbackEntitlement = order.status === 'fulfilled';
    if (!canRollbackEntitlement && order.status !== 'needs_manual_review' && !force) {
      throw memberErr(`订单状态 '${order.status}' 不允许退款`, 400);
    }

    if (canRollbackEntitlement && order.userId) {
      await trx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${order.userId}`}))`);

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
            const prevRemSec =
              order.metadata?.previousRemainingSeconds !== undefined &&
              order.metadata?.previousRemainingSeconds !== null
                ? Number(order.metadata.previousRemainingSeconds)
                : null;

            if (record.status === 'active') {
              if (prevExp && !Number.isNaN(prevExp.getTime()) && prevExp > now) {
                await trx
                  .update(userMemberships)
                  .set({ expiresAt: prevExp, expiringNotifiedAt: null })
                  .where(eq(userMemberships.id, record.id));
              } else if (prevRemSec && prevRemSec > 0) {
                await trx
                  .update(userMemberships)
                  .set({
                    expiresAt: new Date(now.getTime() + prevRemSec * 1000),
                    expiringNotifiedAt: null,
                  })
                  .where(eq(userMemberships.id, record.id));
              } else {
                await trx
                  .update(userMemberships)
                  .set({ status: 'revoked', expiresAt: now, remainingSeconds: 0 })
                  .where(eq(userMemberships.id, record.id));
              }
            } else {
              // paused / queued 状态下退终身升级单：优先恢复被合并前的剩余秒数，避免吞掉原先付费时长
              let restoreSec = null;
              if (prevRemSec && prevRemSec > 0) {
                restoreSec = prevRemSec;
              } else if (prevExp && !Number.isNaN(prevExp.getTime()) && prevExp > now) {
                restoreSec = Math.max(1, Math.ceil((prevExp.getTime() - now.getTime()) / 1000));
              }

              if (restoreSec && restoreSec > 0) {
                await trx
                  .update(userMemberships)
                  .set({ remainingSeconds: restoreSec })
                  .where(eq(userMemberships.id, record.id));
              } else {
                await trx
                  .update(userMemberships)
                  .set({ status: 'revoked', expiresAt: now, remainingSeconds: 0 })
                  .where(eq(userMemberships.id, record.id));
              }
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
            } else if (
              (record.status === 'paused' || record.status === 'queued') &&
              record.remainingSeconds !== null
            ) {
              const nextRem =
                Number(record.remainingSeconds) - Number(grantedDays) * SECONDS_PER_DAY;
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

      await settleUserMembershipState(trx, order.userId, now);
      await syncUserMembershipRole(trx, fastify, order.userId, registerAfterCommit);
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
          ...(force ? { forcedRefund: true } : {}),
        },
      })
      .where(eq(membershipOrders.id, order.id))
      .returning();

    return { order: updatedOrder, reversalTx };
  };

  const result = tx ? await run(tx) : await db.transaction(run);
  if (!tx) {
    for (const fn of localAfterCommit) fn();
  }
  return result;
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
  const cleanReason = reason ? String(reason).trim().slice(0, 200) : '管理员手动授予';
  const afterCommit = [];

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
      onAfterCommit: (fn) => afterCommit.push(fn),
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
          reason: cleanReason,
          ...(granted.previousExpiresAt ? { previousExpiresAt: granted.previousExpiresAt } : {}),
          ...(granted.previousRemainingSeconds !== null
            ? { previousRemainingSeconds: granted.previousRemainingSeconds }
            : {}),
        },
      })
      .returning();

    return { order, membership: granted.record, plan: granted.plan, actionType: granted.actionType };
  });

  for (const fn of afterCommit) fn();

  sendMembershipActivatedNotification(fastify, {
    userId,
    orderId: result.order.id,
    planName: result.plan.name,
    durationDays: parsedDays,
    triggeredByUserId: operatorUserId || null,
    isAdminGrant: true,
  });

  return {
    message: '授予成功',
    order: result.order,
    membership: result.membership,
  };
}

/**
 * 管理员撤销用户某条会员记录（持久化撤销原因/操作人/时间 + 自动顺延队列与同步角色 + 发送通知）
 */
export async function adminRevokeUserMembership(
  fastify,
  { operatorUserId, userMembershipId, reason = '' }
) {
  const cleanReason = reason ? String(reason).trim().slice(0, 200) : '管理员手动撤销';
  const afterCommit = [];

  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx
      .select({
        record: userMemberships,
        planName: membershipPlans.name,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(eq(userMemberships.id, userMembershipId))
      .limit(1);

    if (!row) throw memberErr('会员记录不存在', 404);
    const { record, planName } = row;

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${record.userId}`}))`);

    const [updated] = await tx
      .update(userMemberships)
      .set({
        status: 'revoked',
        expiresAt: now,
        remainingSeconds: 0,
        revokedReason: cleanReason,
        revokedBy: operatorUserId || null,
        revokedAt: now,
      })
      .where(eq(userMemberships.id, record.id))
      .returning();

    await settleUserMembershipState(tx, record.userId, now);
    await syncUserMembershipRole(tx, fastify, record.userId, (fn) => afterCommit.push(fn));

    return {
      record: updated,
      userId: record.userId,
      planName,
      previousStatus: record.status,
    };
  });

  for (const fn of afterCommit) fn();

  notificationService
    .send({
      userId: result.userId,
      type: 'membership_expired',
      triggeredByUserId: operatorUserId || null,
      targetType: 'user_membership',
      targetId: result.record.id,
      actionUrl: '/profile/membership',
      message: `您的「${result.planName}」会员已被管理员撤销${cleanReason ? `（原因：${cleanReason}）` : ''}`,
      metadata: { planName: result.planName, reason: cleanReason },
    })
    .catch(() => {});

  return {
    message: '已撤销该会员记录并同步角色权限',
    record: result.record,
    previousStatus: result.previousStatus,
    reason: cleanReason,
    operatorUserId,
  };
}

export async function listUserMemberships({
  userId = null,
  planId = null,
  status = null,
  page = 1,
  limit = 20,
} = {}) {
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
        revokedReason: userMemberships.revokedReason,
        revokedAt: userMemberships.revokedAt,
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

export async function listMembershipOrders({
  userId = null,
  status = null,
  page = 1,
  limit = 20,
  fastify = null,
} = {}) {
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

  let currencyMap = new Map();
  if (rows.length > 0 && fastify?.ledger?.getCurrenciesMap) {
    const codes = rows
      .map((r) => r.order.settledCurrency)
      .filter((c) => Boolean(c) && c !== 'CNY' && c !== 'FREE');
    try {
      currencyMap = await fastify.ledger.getCurrenciesMap(codes);
    } catch {
      currencyMap = new Map();
    }
  }

  const items = rows.map((r) => {
    const curr = currencyMap.get(r.order.settledCurrency);
    return {
      ...r.order,
      username: r.username || null,
      userName: r.userName || null,
      settledCurrencyName:
        r.order.settledCurrency === 'CNY'
          ? '人民币'
          : curr?.name || r.order.settledCurrency,
      settledCurrencySymbol:
        r.order.settledCurrency === 'CNY' ? '¥' : curr?.symbol || '',
      settledCurrencyPrecision:
        r.order.settledCurrency === 'CNY' ? 2 : (curr?.precision ?? 0),
    };
  });

  return { items, total: Number(total), page, limit };
}
