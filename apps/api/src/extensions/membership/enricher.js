import { and, desc, eq, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { userEnricher } from '../../services/user/index.js';
import { membershipPlans, userMemberships } from './schema.js';

/**
 * 注册会员用户富化器（仅在 scope='self' 即 /api/auth/me 时运行，不暴露他人到期时间、不影响列表接口性能）
 */
export function registerMembershipEnricher() {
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
    const activeRow =
      rows.find(
        (r) => r.status === 'active' && (!r.expiresAt || new Date(r.expiresAt) > now)
      ) || null;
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
