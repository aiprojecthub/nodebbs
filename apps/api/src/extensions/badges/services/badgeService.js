import db from '../../../db/index.js';
import { badges, userBadges } from '../schema.js';
import { users } from '../../../db/schema.js';
import { eq, and, or, isNull, gt, inArray, count } from 'drizzle-orm';
import { EVENTS } from '../../../constants/events.js';
import { computeStackedExpiry, recomputeExpiryFromGrants } from '../../../utils/duration.js';

const BADGE_EFFECTS_CACHE_TTL = 600; // 10 分钟

function badgeEffectsCacheKey(userId) {
  return `badges:effects:${userId}`;
}

/**
 * 失效指定用户（或一批用户）的勋章被动效果缓存
 */
export async function invalidateBadgeEffectsCache(cache, userIds) {
  if (!cache?.invalidate) return;
  const list = Array.isArray(userIds) ? userIds : [userIds];
  const keys = [...new Set(list.filter(Boolean).map((id) => badgeEffectsCacheKey(id)))];
  if (keys.length === 0) return;
  try {
    await cache.invalidate(keys);
  } catch (error) {
    console.warn('[勋章] 清除被动效果缓存失败:', error);
  }
}

/**
 * 勋章未过期过滤条件
 */
function notExpiredBadgeCondition(now = new Date()) {
  return or(isNull(userBadges.expiresAt), gt(userBadges.expiresAt, now));
}

/**
 * 勋章解锁指标计算器注册表
 * 勋章扩展仅内置通用核心指标（registration_days）；
 * 其他扩展/业务指标（如 rewards 的 checkin_streak、forum 的 post_count 等）由对应扩展或业务模块主动注入。
 */
const metricProviders = new Map([
  [
    'registration_days',
    {
      label: '注册天数 (Days Registered)',
      provider: async (_userId, user) =>
        Math.floor((Date.now() - new Date(user.createdAt).getTime()) / (1000 * 60 * 60 * 24)),
    },
  ],
]);

/**
 * 注册自定义勋章解锁指标计算器
 * @param {string} type - 指标类型名（与 unlockCondition.type 对应）
 * @param {(userId: number, user: object) => Promise<number>} provider - 返回该用户当前指标数值
 * @param {{ label?: string }} [meta] - 展示标签（供管理后台下拉选项动态渲染）
 */
export function registerBadgeMetric(type, provider, meta = {}) {
  metricProviders.set(type, {
    label: meta.label || type,
    provider,
  });
}

/**
 * 列出所有可用解锁条件类型（包含内置 manual 与所有已注册指标）
 * @returns {Array<{ type: string, label: string }>}
 */
export function listBadgeMetrics() {
  return [
    { type: 'manual', label: '人工发放 (Manual)' },
    ...Array.from(metricProviders.entries()).map(([type, entry]) => ({
      type,
      label: entry.label,
    })),
  ];
}

const SECONDS_PER_DAY = 86400;

/**
 * 根据 ID 获取单枚勋章定义
 * @param {number} badgeId
 * @param {object} [tx=db]
 * @returns {Promise<object|null>}
 */
export async function getBadgeById(badgeId, tx = db) {
  const [badge] = await tx
    .select()
    .from(badges)
    .where(eq(badges.id, badgeId))
    .limit(1);
  return badge || null;
}

/**
 * 查询用户对某枚勋章的有效持有态（含是否永久与到期时间）
 * @param {number} userId
 * @param {number} badgeId
 * @param {object} [tx=db]
 * @returns {Promise<{ owned: boolean, isPermanent: boolean, expiresAt: Date|null }>}
 */
export async function getUserBadgeOwnership(userId, badgeId, tx = db) {
  const [existing] = await tx
    .select({ id: userBadges.id, expiresAt: userBadges.expiresAt })
    .from(userBadges)
    .where(
      and(
        eq(userBadges.userId, userId),
        eq(userBadges.badgeId, badgeId),
        notExpiredBadgeCondition()
      )
    )
    .limit(1);
  if (!existing) {
    return { owned: false, isPermanent: false, expiresAt: null };
  }
  return {
    owned: true,
    isPermanent: existing.expiresAt === null,
    expiresAt: existing.expiresAt || null,
  };
}

/**
 * 批量查询用户对一组勋章的有效持有态
 * @param {number} userId
 * @param {number[]} badgeIds
 * @param {object} [tx=db]
 * @returns {Promise<Map<number, { owned: boolean, isPermanent: boolean, expiresAt: Date|null }>>}
 */
export async function getUserOwnedBadgesMap(userId, badgeIds, tx = db) {
  const result = new Map();
  if (!userId || !Array.isArray(badgeIds) || badgeIds.length === 0) return result;
  const rows = await tx
    .select({ badgeId: userBadges.badgeId, expiresAt: userBadges.expiresAt })
    .from(userBadges)
    .where(
      and(
        eq(userBadges.userId, userId),
        inArray(userBadges.badgeId, badgeIds),
        notExpiredBadgeCondition()
      )
    );
  for (const row of rows) {
    result.set(row.badgeId, {
      owned: true,
      isPermanent: row.expiresAt === null,
      expiresAt: row.expiresAt || null,
    });
  }
  return result;
}

/**
 * 检查用户是否已拥有指定有效（未过期）勋章
 * @param {number} userId
 * @param {number} badgeId
 * @param {object} [tx=db]
 * @returns {Promise<boolean>}
 */
export async function hasUserBadge(userId, badgeId, tx = db) {
  const ownership = await getUserBadgeOwnership(userId, badgeId, tx);
  return ownership.owned;
}

/**
 * 授予用户徽章（基于唯一索引 ON CONFLICT DO NOTHING 保证并发幂等，支持外部事务透传、原因与过期时间/有效天数叠加）
 * 若用户曾拥有但已过期，则自动重新激活；若用户正持有有限期徽章，则顺延天数或升级为永久。
 * @param {number} userId - 用户 ID
 * @param {number} badgeId - 徽章 ID
 * @param {string} [source='system'] - 徽章来源
 * @param {{ tx?: object, reason?: string|null, expiresAt?: Date|string|null, durationDays?: number|null, cache?: object }} [options]
 * @returns {Promise<object>} 徽章记录及 isNew / previousExpiresAt 标记
 */
export async function grantBadge(
  userId,
  badgeId,
  source = 'system',
  { tx = db, reason = null, expiresAt = null, durationDays = undefined, cache = null, onAfterCommit = null } = {}
) {
  const now = new Date();
  const scheduleInvalidate = async () => {
    if (!cache) return;
    if (typeof onAfterCommit === 'function') {
      onAfterCommit(() => invalidateBadgeEffectsCache(cache, userId));
    } else if (tx === db) {
      await invalidateBadgeEffectsCache(cache, userId);
    } else {
      setImmediate(() => {
        invalidateBadgeEffectsCache(cache, userId).catch(() => {});
      });
    }
  };

  const normalizedDays =
    durationDays !== undefined && durationDays !== null
      ? Math.max(1, Math.floor(Number(durationDays)))
      : durationDays;
  const parsedExpiresAt =
    normalizedDays && normalizedDays > 0
      ? new Date(now.getTime() + normalizedDays * 86400 * 1000)
      : normalizedDays === null
        ? null
        : expiresAt
          ? new Date(expiresAt)
          : null;

  const inserted = await tx
    .insert(userBadges)
    .values({
      userId,
      badgeId,
      source,
      reason: reason || null,
      expiresAt: parsedExpiresAt,
      earnedAt: now,
    })
    .onConflictDoNothing({
      target: [userBadges.userId, userBadges.badgeId],
    })
    .returning();

  if (inserted.length > 0) {
    await scheduleInvalidate();
    return { ...inserted[0], isNew: true, previousExpiresAt: null };
  }

  const [existing] = await tx
    .select()
    .from(userBadges)
    .where(and(eq(userBadges.userId, userId), eq(userBadges.badgeId, badgeId)))
    .for('update')
    .limit(1);

  if (!existing) {
    return { isNew: false, previousExpiresAt: null };
  }

  // 若旧记录已过期，允许重新激活并刷新过期时间与来源
  if (existing.expiresAt && new Date(existing.expiresAt) <= now) {
    const [reactivated] = await tx
      .update(userBadges)
      .set({
        source,
        reason: reason || existing.reason,
        expiresAt: parsedExpiresAt,
        earnedAt: now,
      })
      .where(eq(userBadges.id, existing.id))
      .returning();

    await scheduleInvalidate();
    return { ...reactivated, isNew: true, previousExpiresAt: null };
  }

  // 若当前为有限期有效徽章，复用底座通用时长叠加工具顺延或升级永久
  if (existing.expiresAt && new Date(existing.expiresAt) > now) {
    const isExplicitDays = normalizedDays !== undefined;
    if (isExplicitDays || expiresAt === null) {
      const stacked = computeStackedExpiry(
        existing.expiresAt,
        normalizedDays ?? null,
        now,
        { exists: true }
      );
      // 保留非商城原生来源（admin_manual / system_rule），避免后续商城退款误删原非商城授予的勋章
      const SHOP_SOURCES = new Set(['shop_buy', 'shop_gift', 'admin_grant']);
      const preservedSource =
        existing.source && !SHOP_SOURCES.has(existing.source) ? existing.source : source;
      const [updated] = await tx
        .update(userBadges)
        .set({
          source: preservedSource,
          reason: reason || existing.reason,
          expiresAt: stacked.expiresAt,
        })
        .where(eq(userBadges.id, existing.id))
        .returning();
      await scheduleInvalidate();
      return {
        ...updated,
        isNew: false,
        extended: true,
        previousExpiresAt: stacked.previousExpiresAt ? stacked.previousExpiresAt.toISOString() : null,
        previousSource: existing.source || null,
      };
    }
  }

  return { ...existing, isNew: false, previousExpiresAt: null };
}

/**
 * 撤销用户的徽章（支持基于剩余有效授予记录精确重算，杜绝多单续期退款误删剩余时长或复活已退时长）
 * @param {number} userId - 用户 ID
 * @param {number} badgeId - 徽章 ID
 * @param {{ tx?: object, cache?: object, onAfterCommit?: Function, remainingGrants?: Array|null, deductDays?: number|null, restoreExpiresAt?: Date|string|null }} [options]
 * @returns {Promise<boolean>}
 */
export async function revokeUserBadge(
  userId,
  badgeId,
  {
    tx = db,
    cache = null,
    onAfterCommit = null,
    remainingGrants = null,
    deductDays = null,
    restoreExpiresAt = null,
  } = {}
) {
  const now = new Date();
  const scheduleInvalidate = async () => {
    if (!cache) return;
    if (typeof onAfterCommit === 'function') {
      onAfterCommit(() => invalidateBadgeEffectsCache(cache, userId));
    } else if (tx === db) {
      await invalidateBadgeEffectsCache(cache, userId);
    } else {
      setImmediate(() => {
        invalidateBadgeEffectsCache(cache, userId).catch(() => {});
      });
    }
  };

  const [current] = await tx
    .select()
    .from(userBadges)
    .where(and(eq(userBadges.userId, userId), eq(userBadges.badgeId, badgeId)))
    .for('update')
    .limit(1);

  if (!current) return false;

  // 优先路径：调用方传入剩余未退授予记录（商城多笔订单重算）
  if (Array.isArray(remainingGrants)) {
    const SHOP_SOURCES = new Set(['shop_buy', 'shop_gift', 'admin_grant']);
    const isNonShopOrigin = Boolean(current.source && !SHOP_SOURCES.has(current.source));
    const recomputed = recomputeExpiryFromGrants(remainingGrants);

    if (isNonShopOrigin) {
      // 用户原本拥有非商城授予（如后台手动授予/系统成就）的勋章，商城退款仅回退商城叠加时长，严禁误删原勋章
      const candidates = [];
      if (recomputed.hasAny && recomputed.isPermanent) {
        await tx.update(userBadges).set({ expiresAt: null }).where(eq(userBadges.id, current.id));
        await scheduleInvalidate();
        return true;
      }
      if (recomputed.hasAny && recomputed.expiresAt && recomputed.expiresAt > now) {
        candidates.push(recomputed.expiresAt.getTime());
      }
      if (restoreExpiresAt) {
        const parsedRestore = new Date(restoreExpiresAt);
        if (!Number.isNaN(parsedRestore.getTime()) && parsedRestore > now) {
          candidates.push(parsedRestore.getTime());
        }
      }
      if (candidates.length > 0) {
        const nextDate = new Date(Math.max(...candidates));
        await tx.update(userBadges).set({ expiresAt: nextDate }).where(eq(userBadges.id, current.id));
        await scheduleInvalidate();
        return true;
      }
      const parsedDeduct = deductDays && Number(deductDays) > 0 ? Math.floor(Number(deductDays)) : null;
      if (parsedDeduct && current.expiresAt) {
        const rolledBack = new Date(new Date(current.expiresAt).getTime() - parsedDeduct * 86400 * 1000);
        if (rolledBack > now) {
          await tx.update(userBadges).set({ expiresAt: rolledBack }).where(eq(userBadges.id, current.id));
          await scheduleInvalidate();
          return true;
        }
      }
      // 既无剩余有效期也非永久：不物理删除非商城来源记录，仅若原本就是限时且已过则保留过期态或忽略
      return false;
    }

    if (recomputed.hasAny && (recomputed.isPermanent || (recomputed.expiresAt && recomputed.expiresAt > now))) {
      await tx
        .update(userBadges)
        .set({ expiresAt: recomputed.isPermanent ? null : recomputed.expiresAt })
        .where(eq(userBadges.id, current.id));
      await scheduleInvalidate();
      return true;
    }
    const deleted = await tx
      .delete(userBadges)
      .where(eq(userBadges.id, current.id))
      .returning();
    if (deleted.length > 0) await scheduleInvalidate();
    return deleted.length > 0;
  }

  // 兼容旧调用方式（无 remainingGrants 时）
  const parsedDeductDays = deductDays && Number(deductDays) > 0 ? Math.floor(Number(deductDays)) : null;
  if (parsedDeductDays) {
    if (current.expiresAt === null) return false;
    const nextExp = new Date(new Date(current.expiresAt).getTime() - parsedDeductDays * 86400 * 1000);
    if (nextExp > now) {
      await tx.update(userBadges).set({ expiresAt: nextExp }).where(eq(userBadges.id, current.id));
      await scheduleInvalidate();
      return true;
    }
  } else if (restoreExpiresAt) {
    const prevDate = new Date(restoreExpiresAt);
    if (!Number.isNaN(prevDate.getTime()) && prevDate > now) {
      await tx.update(userBadges).set({ expiresAt: prevDate }).where(eq(userBadges.id, current.id));
      await scheduleInvalidate();
      return true;
    }
  }

  const result = await tx.delete(userBadges).where(eq(userBadges.id, current.id)).returning();
  if (result.length > 0) {
    await scheduleInvalidate();
  }
  return result.length > 0;
}

/**
 * 批量统计指定勋章的有效持有用户数（供商城管理端展示勋章商品持有统计）
 * @param {number[]} badgeIds
 * @returns {Promise<Map<number, number>>}
 */
export async function getBadgeHolderCountsMap(badgeIds) {
  const map = new Map();
  if (!Array.isArray(badgeIds) || badgeIds.length === 0) return map;

  const rows = await db
    .select({ badgeId: userBadges.badgeId, total: count() })
    .from(userBadges)
    .where(and(inArray(userBadges.badgeId, badgeIds), notExpiredBadgeCondition()))
    .groupBy(userBadges.badgeId);

  for (const row of rows) {
    map.set(row.badgeId, Number(row.total || 0));
  }
  return map;
}

/**
 * 获取所有徽章（可选按类别筛选）
 * @param {Object} options
 * @param {number} options.page - 页码
 * @param {number} options.limit - 每页数量
 * @param {string} [options.category] - 按类别筛选
 * @param {boolean} [options.includeInactive] - 是否包含未激活的徽章 (默认: false)
 */
export async function getBadges(options = {}) {
  const { page = 1, limit = 20, category = null, includeInactive = false } = options;
  const offset = (page - 1) * limit;

  const conditions = [];
  
  if (!includeInactive) {
    conditions.push(eq(badges.isActive, true));
  }
  
  if (category) {
    conditions.push(eq(badges.category, category));
  }
  
  let query = db.select().from(badges);
  let countQuery = db.select({ count: count() }).from(badges);

  if (conditions.length > 0) {
    const condition = and(...conditions);
    query = query.where(condition);
    countQuery = countQuery.where(condition);
  }
  
  const items = await query
    .orderBy(badges.displayOrder)
    .limit(limit)
    .offset(offset);

  const [{ count: total }] = await countQuery;
  
  return {
    items,
    page,
    limit,
    total,
  };
}

/**
 * 获取用户拥有的有效（未过期）徽章
 */
export async function getUserBadges(userId) {
  return await db
    .select({
      id: userBadges.id,
      earnedAt: userBadges.earnedAt,
      expiresAt: userBadges.expiresAt,
      reason: userBadges.reason,
      isDisplayed: userBadges.isDisplayed,
      badge: badges,
    })
    .from(userBadges)
    .innerJoin(badges, eq(userBadges.badgeId, badges.id))
    .where(
      and(
        eq(userBadges.userId, userId),
        eq(badges.isActive, true),
        notExpiredBadgeCondition()
      )
    )
    .orderBy(userBadges.displayOrder);
}

/**
 * 批量获取用户的有效（未过期）徽章
 * @param {number[]} userIds
 * @returns {Promise<Object>} Map of userId -> badges array
 */
export async function getUsersBadges(userIds) {
  if (!userIds || userIds.length === 0) return {};

  const result = await db
    .select({
      userId: userBadges.userId,
      id: userBadges.id,
      earnedAt: userBadges.earnedAt,
      expiresAt: userBadges.expiresAt,
      isDisplayed: userBadges.isDisplayed,
      badge: badges,
    })
    .from(userBadges)
    .innerJoin(badges, eq(userBadges.badgeId, badges.id))
    .where(
      and(
        inArray(userBadges.userId, userIds),
        eq(badges.isActive, true),
        notExpiredBadgeCondition()
      )
    )
    .orderBy(userBadges.displayOrder);

  // Group by userId
  const map = {};
  userIds.forEach((id) => (map[id] = []));

  result.forEach((item) => {
    if (map[item.userId]) {
      map[item.userId].push({
        id: item.id,
        earnedAt: item.earnedAt,
        expiresAt: item.expiresAt,
        isDisplayed: item.isDisplayed,
        badge: item.badge,
      });
    }
  });

  return map;
}

/**
 * 创建新徽章
 */
export async function createBadge(data) {
  const [badge] = await db.insert(badges).values(data).returning();
  return badge;
}

/**
 * 更新徽章（同步失效持有该勋章用户的被动效果缓存）
 */
export async function updateBadge(id, data, fastify = null) {
  const [badge] = await db
    .update(badges)
    .set({ ...data })
    .where(eq(badges.id, id))
    .returning();

  if (badge && fastify?.cache) {
    const holders = await db
      .select({ userId: userBadges.userId })
      .from(userBadges)
      .where(eq(userBadges.badgeId, id));
    await invalidateBadgeEffectsCache(
      fastify.cache,
      holders.map((h) => h.userId)
    );
  }

  if (badge && badge.isActive === false && fastify?.shop?.disableItemsByPredicate) {
    await fastify.shop
      .disableItemsByPredicate('badge', (meta) => Number(meta?.badgeId) === Number(id))
      .catch((err) => fastify.log?.warn?.(err, `[勋章] 禁用勋章 #${id} 联动下架商城商品失败`));
  }

  return badge;
}

// ... existing code ...

/**
 * 检查并授予用户符合条件的徽章
 * @param {number} userId - 用户 ID
 * @param {{ metricTypes?: string[] }} [options] - 可选指标过滤（仅评估与当前触发事件相关的勋章）
 */
export async function checkBadgeConditions(userId, { metricTypes } = {}) {
  // 1. 获取用户基础信息
  const [user] = await db
    .select({
      id: users.id,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) return [];

  // 2. 并行获取所有激活勋章与用户当前有效（未过期）勋章 ID，直接跳过已拥有勋章
  const [allBadges, ownedRows] = await Promise.all([
    db.select().from(badges).where(eq(badges.isActive, true)),
    db
      .select({ badgeId: userBadges.badgeId })
      .from(userBadges)
      .where(and(eq(userBadges.userId, userId), notExpiredBadgeCondition())),
  ]);

  const ownedBadgeIds = new Set(ownedRows.map((r) => r.badgeId));
  const metricFilter = Array.isArray(metricTypes) && metricTypes.length > 0 ? new Set(metricTypes) : null;

  // 3. 按需延迟计算各类指标（同一用户本次检查内缓存结果，避免无谓查询）
  const metricCache = new Map();
  const getMetricValue = async (metricType) => {
    if (metricCache.has(metricType)) {
      return metricCache.get(metricType);
    }
    const entry = metricProviders.get(metricType);
    if (!entry?.provider) {
      metricCache.set(metricType, null);
      return null;
    }
    const value = Number(await entry.provider(userId, user)) || 0;
    metricCache.set(metricType, value);
    return value;
  };

  // 4. 评估条件
  const newBadges = [];

  for (const badge of allBadges) {
    if (ownedBadgeIds.has(badge.id)) continue;
    if (!badge.unlockCondition) continue;

    try {
      const condition = JSON.parse(badge.unlockCondition);
      if (!condition?.type || condition.type === 'manual') continue;
      if (metricFilter && !metricFilter.has(condition.type)) continue;

      const currentValue = await getMetricValue(condition.type);
      const qualified = currentValue !== null && currentValue >= (condition.threshold || 0);

      if (qualified) {
        // 尝试授予徽章（数据库唯一索引幂等）
        const result = await grantBadge(userId, badge.id, 'system_rule');
        if (result && result.isNew) {
          newBadges.push(badge);
          ownedBadgeIds.add(badge.id);
        }
      }
    } catch (error) {
      console.error(`[勋章] 解析勋章 ${badge.id} 的解锁条件失败:`, error);
    }
  }

  return newBadges;
}

/**
 * 删除徽章（通过 EVENTS.BADGE_DELETED 通知商城等监听者联动下架关联商品，并清理效果缓存）
 * @param {number} id
 * @param {import('fastify').FastifyInstance} [fastify]
 */
export async function deleteBadge(id, fastify = null) {
  let holderUserIds = [];
  if (fastify?.cache) {
    const holders = await db
      .select({ userId: userBadges.userId })
      .from(userBadges)
      .where(eq(userBadges.badgeId, id));
    holderUserIds = holders.map((h) => h.userId);
  }

  await db.delete(badges).where(eq(badges.id, id));

  if (holderUserIds.length > 0) {
    await invalidateBadgeEffectsCache(fastify.cache, holderUserIds);
  }

  if (fastify?.eventBus) {
    fastify.eventBus.emit(EVENTS.BADGE_DELETED, { badgeId: Number(id) });
  }

  return true;
}

/**
 * 获取用户当前佩戴（isDisplayed = true）且未过期勋章的所有被动效果（支持缓存）
 * @param {number} userId
 * @param {object|null} [cache=null] - 可选 fastify.cache 实例
 * @returns {Promise<Object>} { checkInBonus: 0, checkInBonusPercent: 0, replyCostReductionPercent: 0, ... }
 */
export async function getPassiveEffects(userId, cache = null) {
  const compute = async () => {
    // 1. 获取用户拥有且启用中的有效勋章，仅统计已佩戴展示（isDisplayed !== false）的勋章
    const userBadgeList = await getUserBadges(userId);

    // 2. 初始化效果汇总
    const effects = {
      checkInBonus: 0, // 签到额外固定积分
      checkInBonusPercent: 0, // 签到额外百分比
      replyCostReductionPercent: 0, // 回复消耗减免百分比
    };

    // 3. 遍历已佩戴勋章计算效果
    for (const item of userBadgeList) {
      if (item.isDisplayed === false) continue;
      const badge = item.badge;
      if (!badge.isActive) continue;

      try {
        if (!badge.metadata) continue;

        const metadata =
          typeof badge.metadata === 'string'
            ? JSON.parse(badge.metadata)
            : badge.metadata;

        if (metadata.effects) {
          const badgeEffects = metadata.effects;

          if (badgeEffects.checkInBonus) {
            effects.checkInBonus += Number(badgeEffects.checkInBonus) || 0;
          }
          if (badgeEffects.checkInBonusPercent) {
            effects.checkInBonusPercent += Number(badgeEffects.checkInBonusPercent) || 0;
          }
          if (badgeEffects.replyCostReductionPercent) {
            effects.replyCostReductionPercent += Number(badgeEffects.replyCostReductionPercent) || 0;
          }
        }
      } catch (error) {
        console.warn(`[勋章] 勋章 ${badge.id} 元数据解析错误:`, error);
      }
    }

    // 限制百分比上限 (例如减免不能超过 100%)
    if (effects.replyCostReductionPercent > 100) effects.replyCostReductionPercent = 100;

    return effects;
  };

  try {
    if (cache?.remember) {
      return await cache.remember(badgeEffectsCacheKey(userId), BADGE_EFFECTS_CACHE_TTL, compute);
    }
    return await compute();
  } catch (error) {
    console.error('[勋章] 获取被动效果失败:', error);
    return {};
  }
}

/**
 * 更新用户勋章的展示设置
 * @param {number} userBadgeId - userBadges 表的主键 ID
 * @param {number} userId - 用户 ID（用于权限校验）
 * @param {Object} data - { isDisplayed?: boolean, displayOrder?: number }
 * @returns {Promise<object|null>} 更新后的记录，或 null 表示未找到/无权限
 */
export async function updateUserBadgeDisplay(userBadgeId, userId, data) {
  const updateData = {};
  
  if (data.isDisplayed !== undefined) {
    updateData.isDisplayed = data.isDisplayed;
  }
  if (data.displayOrder !== undefined) {
    updateData.displayOrder = data.displayOrder;
  }
  
  if (Object.keys(updateData).length === 0) {
    return null;
  }
  
  const [result] = await db
    .update(userBadges)
    .set(updateData)
    .where(
      and(
        eq(userBadges.id, userBadgeId),
        eq(userBadges.userId, userId),
        notExpiredBadgeCondition()
      )
    )
    .returning();
  
  return result || null;
}
