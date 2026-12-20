import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { userEnricher } from '../../services/user/index.js';
import { membershipPlans, userMemberships } from './schema.js';

/**
 * 注册会员用户富化器（仅在 scope='self' 即 /api/auth/me 时运行，纯读零写开销）：
 * 取用户当前最高 tierLevel 的有效会员作为主身份摘要。
 */
export function registerMembershipEnricher() {
  userEnricher.register('membership', async (user, context) => {
    if (context?.scope !== 'self' || !user?.id) return;

    const now = new Date();
    const [top] = await db
      .select({
        planId: membershipPlans.id,
        planSlug: membershipPlans.slug,
        planName: membershipPlans.name,
        tierLevel: membershipPlans.tierLevel,
        color: membershipPlans.color,
        expiresAt: userMemberships.expiresAt,
      })
      .from(userMemberships)
      .innerJoin(membershipPlans, eq(userMemberships.planId, membershipPlans.id))
      .where(
        and(
          eq(userMemberships.userId, user.id),
          eq(userMemberships.status, 'active'),
          or(isNull(userMemberships.expiresAt), gt(userMemberships.expiresAt, now))
        )
      )
      .orderBy(desc(membershipPlans.tierLevel))
      .limit(1);

    user.membership = top
      ? {
          planId: top.planId,
          planSlug: top.planSlug,
          planName: top.planName,
          tierLevel: top.tierLevel,
          color: top.color || null,
          expiresAt: top.expiresAt ? new Date(top.expiresAt).toISOString() : null,
          isLifetime: top.expiresAt === null,
        }
      : null;
  });
}
