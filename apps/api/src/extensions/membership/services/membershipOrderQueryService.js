import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  membershipPlans,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import { eq, and, or, lt, gt, isNull, ilike, desc, sql, count, inArray } from 'drizzle-orm';
import { loadLedgerCurrencyMetaMap } from '../../../utils/commerce.js';
import { checkGrantOrderRevokeEligibility } from './membershipStateService.js';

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
  const now = new Date();
  const offset = (page - 1) * limit;
  const conditions = [];
  if (userId) conditions.push(eq(userMemberships.userId, userId));
  if (planId) conditions.push(eq(userMemberships.planId, planId));
  if (status === 'active') {
    conditions.push(
      and(
        eq(userMemberships.status, 'active'),
        or(isNull(userMemberships.expiresAt), gt(userMemberships.expiresAt, now))
      )
    );
  } else if (status === 'expired') {
    conditions.push(
      or(
        eq(userMemberships.status, 'expired'),
        and(eq(userMemberships.status, 'active'), lt(userMemberships.expiresAt, now))
      )
    );
  } else if (status) {
    conditions.push(eq(userMemberships.status, status));
  }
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
    items: rows.map((r) => {
      const isExpiredNow =
        r.record.status === 'active' &&
        r.record.expiresAt != null &&
        new Date(r.record.expiresAt) <= now;
      return {
        ...r.record,
        status: isExpiredNow ? 'expired' : r.record.status,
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
      };
    }),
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
        ilike(membershipOrders.paymentOrderNo, pattern),
        ilike(users.username, pattern),
        ilike(users.name, pattern)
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
    db
      .select({ total: count() })
      .from(membershipOrders)
      .leftJoin(users, eq(membershipOrders.userId, users.id))
      .where(whereClause),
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
