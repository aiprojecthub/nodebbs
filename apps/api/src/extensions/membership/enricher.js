import { and, desc, eq, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { userEnricher } from '../../services/user/index.js';
import { membershipPlans, userMemberships } from './schema.js';
import { getUserMembershipSummary } from './services/membershipStateService.js';

/**
 * 注册会员用户富化器（仅在 scope='self' 即 /api/auth/me 时运行）：
 * 检测到当前 active 已过期时自动触发按需懒结算并同步 RBAC 角色，消除 2 小时定时巡检空窗期。
 */
export function registerMembershipEnricher(fastify = null) {
  userEnricher.register('membership', async (user, context) => {
    if (context?.scope !== 'self' || !user?.id) return;

    const rows = await db
      .select({
        status: userMemberships.status,
        expiresAt: userMemberships.expiresAt,
        planId: membershipPlans.id,
        planSlug: membershipPlans.slug,
        planName: membershipPlans.name,
        tierLevel: membershipPlans.tierLevel,
        color: membershipPlans.color,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(
        and(
          eq(userMemberships.userId, user.id),
          inArray(userMemberships.status, ['active', 'paused', 'queued'])
        )
      )
      .orderBy(desc(membershipPlans.tierLevel));

    const now = new Date();
    const rawActive = rows.find((r) => r.status === 'active') || null;
    const isActiveExpired = Boolean(
      rawActive && rawActive.expiresAt && new Date(rawActive.expiresAt) <= now
    );
    const hasPendingWithoutActive = !rawActive && rows.length > 0;

    // 仅在检测到过期切换或有待晋升队列时触发写事务懒结算（热路径纯读零写开销）
    if (isActiveExpired || hasPendingWithoutActive) {
      try {
        const settled = await getUserMembershipSummary(fastify, user.id);
        user.membership = settled.active
          ? {
              planId: settled.active.plan.id,
              planSlug: settled.active.plan.slug,
              planName: settled.active.plan.name,
              tierLevel: settled.active.plan.tierLevel,
              color: settled.active.plan.color || null,
              expiresAt: settled.active.expiresAt
                ? new Date(settled.active.expiresAt).toISOString()
                : null,
              isLifetime: settled.active.expiresAt === null,
              queuedCount: settled.queued.length,
            }
          : null;
        return;
      } catch (err) {
        fastify?.log?.warn(err, `[会员增强] 用户 ${user.id} 按需懒结算失败，回退只读视图`);
      }
    }

    const activeRow =
      rawActive && (!rawActive.expiresAt || new Date(rawActive.expiresAt) > now)
        ? rawActive
        : null;
    const queuedCount = rows.filter(
      (r) => r.status === 'paused' || r.status === 'queued'
    ).length;

    user.membership = activeRow
      ? {
          planId: activeRow.planId,
          planSlug: activeRow.planSlug,
          planName: activeRow.planName,
          tierLevel: activeRow.tierLevel,
          color: activeRow.color || null,
          expiresAt: activeRow.expiresAt ? new Date(activeRow.expiresAt).toISOString() : null,
          isLifetime: activeRow.expiresAt === null,
          queuedCount,
        }
      : null;
  });
}
