import db from '../../../db/index.js';
import { membershipPlans, userMemberships } from '../schema.js';
import { eq, and, isNull, isNotNull, gt, lte, sql } from 'drizzle-orm';
import { notificationService } from '../../../services/notificationService.js';
import {
  SECONDS_PER_DAY,
  settleUserMembershipState,
  syncUserMembershipRole,
} from './membershipStateService.js';

const EXPIRING_SOON_DAYS = 3;
const BATCH_SIZE = 100;
const MAX_BATCHES_PER_RUN = 50;

/**
 * 定时生命周期巡检（分批循环直至处理完或达到安全批上限，由 fastify.cleanup 定时调用）：
 * 1. 自动结算已过期会员（若队列有次级会员则无缝顺延，否则回收角色并发送到期通知）
 * 2. 对 3 天内即将到期的活跃会员发送一次续费提醒通知
 */
export async function processMembershipLifecycle(fastify) {
  const now = new Date();
  let settledCount = 0;
  let remindedCount = 0;

  // 1. 分批扫描并结算所有已到期的 active 记录
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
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
      .limit(BATCH_SIZE);

    if (expiredRows.length === 0) break;

    const uniqueExpiredUserIds = [...new Set(expiredRows.map((r) => r.userId))];
    const expiredNameByUser = new Map(expiredRows.map((r) => [r.userId, r.planName]));
    let batchSettled = 0;

    for (const uid of uniqueExpiredUserIds) {
      try {
        const afterCommit = [];
        const nextActive = await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${uid}`}))`);
          const { active } = await settleUserMembershipState(tx, uid, now);
          await syncUserMembershipRole(tx, fastify, uid, (fn) => afterCommit.push(fn));
          return active;
        });
        for (const fn of afterCommit) fn();
        settledCount += 1;
        batchSettled += 1;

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
        fastify?.log?.error(error, `[会员巡检] 结算用户 ${uid} 过期会员失败`);
      }
    }

    if (expiredRows.length < BATCH_SIZE || batchSettled === 0) break;
  }

  // 2. 分批扫描 3 天内即将到期且尚未提醒过的 active 记录
  const remindHorizon = new Date(now.getTime() + EXPIRING_SOON_DAYS * SECONDS_PER_DAY * 1000);
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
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
      .limit(BATCH_SIZE);

    if (expiringRows.length === 0) break;

    let batchReminded = 0;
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
        batchReminded += 1;
      } catch (error) {
        fastify?.log?.error(error, `[会员巡检] 发送即将到期提醒失败 userId=${row.userId}`);
      }
    }

    if (expiringRows.length < BATCH_SIZE || batchReminded === 0) break;
  }

  return {
    settledCount,
    remindedCount,
    totalProcessed: settledCount + remindedCount,
  };
}
