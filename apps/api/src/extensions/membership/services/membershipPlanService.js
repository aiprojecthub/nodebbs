import db from '../../../db/index.js';
import { roles } from '../../../db/rbac-schema.js';
import {
  membershipPlans,
  membershipSkus,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import { eq, ne, and, asc, count, inArray, sql } from 'drizzle-orm';
import {
  memberErr,
  normalizeFeatures,
  syncUserMembershipRole,
  reconcileUserMembershipPriority,
  clearUserPermissionCaches,
} from './membershipStateService.js';

const PUBLIC_PLANS_CACHE_KEY = 'membership:public_plans';
const PUBLIC_PLANS_CACHE_TTL = 300;

async function invalidatePublicPlansCache(fastify) {
  if (fastify?.cache?.invalidate) {
    await fastify.cache.invalidate(PUBLIC_PLANS_CACHE_KEY).catch(() => {});
  }
}

/**
 * 查询会员等级与周期定价列表（按需通过 fastify.ledger 补齐币种展示元数据，不强依赖 ledger）
 */
export async function listPlans({ includeInactive = false, fastify = null } = {}) {
  const compute = async () => {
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

    let currencyMap = new Map();
    if (skuRows.length > 0 && fastify?.ledger?.getCurrenciesMap) {
      const codes = skuRows.map((s) => s.currencyCode).filter(Boolean);
      try {
        currencyMap = await fastify.ledger.getCurrenciesMap(codes);
      } catch {
        currencyMap = new Map();
      }
    }

    const skusByPlan = new Map();
    for (const sku of skuRows) {
      const curr = currencyMap.get(sku.currencyCode);
      const enrichedSku = {
        ...sku,
        currencyName: curr?.name || sku.currencyCode,
        currencySymbol: curr?.symbol || '',
        currencyPrecision: curr?.precision ?? 0,
      };
      if (!skusByPlan.has(sku.planId)) skusByPlan.set(sku.planId, []);
      skusByPlan.get(sku.planId).push(enrichedSku);
    }

    return planRows.map((r) => ({
      ...r.plan,
      roleName: r.roleName || null,
      roleSlug: r.roleSlug || null,
      roleColor: r.roleColor || null,
      skus: skusByPlan.get(r.plan.id) || [],
    }));
  };

  if (!includeInactive && fastify?.cache?.remember) {
    return await fastify.cache.remember(
      PUBLIC_PLANS_CACHE_KEY,
      PUBLIC_PLANS_CACHE_TTL,
      compute,
    );
  }
  return await compute();
}

/**
 * 校验会员等级绑定的 RBAC 角色合法性与唯一性
 */
async function assertValidMembershipRole(trx, roleId, excludePlanId = null) {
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

  const dupRoleConditions = [eq(membershipPlans.roleId, roleId)];
  if (excludePlanId) dupRoleConditions.push(ne(membershipPlans.id, excludePlanId));
  const [bound] = await trx
    .select({ id: membershipPlans.id, name: membershipPlans.name })
    .from(membershipPlans)
    .where(and(...dupRoleConditions))
    .limit(1);

  if (bound) {
    throw memberErr(
      `该 RBAC 角色已被会员等级「${bound.name}」绑定，请为每个等级绑定独立角色`,
      409,
      'DUPLICATE_PLAN_ROLE'
    );
  }
}

/**
 * 校验会员等级权重 tierLevel 唯一性（避免同权重计划导致升降级语义模糊）
 */
async function assertUniqueTierLevel(trx, tierLevel, excludePlanId = null) {
  const conditions = [eq(membershipPlans.tierLevel, tierLevel)];
  if (excludePlanId) conditions.push(ne(membershipPlans.id, excludePlanId));
  const [dup] = await trx
    .select({ id: membershipPlans.id, name: membershipPlans.name })
    .from(membershipPlans)
    .where(and(...conditions))
    .limit(1);

  if (dup) {
    throw memberErr(
      `等级权重 ${tierLevel} 已被「${dup.name}」占用，请使用不同的权重数值以区分高低阶`,
      409,
      'DUPLICATE_TIER_LEVEL'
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

    await assertUniqueTierLevel(tx, tierLevel);

    let roleId = data.roleId ? Number(data.roleId) : null;
    if (roleId) {
      await assertValidMembershipRole(tx, roleId);
    }

    if (data.autoCreateRole && !roleId) {
      const roleSlug = `member_${slug}`.slice(0, 50);
      const [existingRole] = await tx
        .select({ id: roles.id, isSystem: roles.isSystem, isDefault: roles.isDefault })
        .from(roles)
        .where(eq(roles.slug, roleSlug))
        .limit(1);
      if (existingRole) {
        await assertValidMembershipRole(tx, existingRole.id);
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
        isActive: data.isActive !== false,
        displayOrder: Number(data.displayOrder) || 0,
      })
      .returning();

    return created;
  });

  if (roleCreated && fastify?.permission?.invalidateRolesDisplayCache) {
    fastify.permission.invalidateRolesDisplayCache().catch(() => {});
  }
  await invalidatePublicPlansCache(fastify);

  return plan;
}

export async function updatePlan(fastify, planId, data) {
  const afterCommit = [];
  const { updated, affectedUserIds } = await db.transaction(async (tx) => {
    const now = new Date();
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
      const nextTier = Math.max(1, Math.floor(Number(data.tierLevel) || 10));
      if (nextTier !== existing.tierLevel) {
        await assertUniqueTierLevel(tx, nextTier, planId);
      }
      patch.tierLevel = nextTier;
    }
    if (data.roleId !== undefined) {
      patch.roleId = data.roleId === null || data.roleId === '' ? null : Number(data.roleId);
      if (patch.roleId && patch.roleId !== existing.roleId) {
        await assertValidMembershipRole(tx, patch.roleId, planId);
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
    if (data.isActive !== undefined) patch.isActive = Boolean(data.isActive);
    if (data.displayOrder !== undefined) patch.displayOrder = Number(data.displayOrder) || 0;

    const [saved] = await tx
      .update(membershipPlans)
      .set(patch)
      .where(eq(membershipPlans.id, planId))
      .returning();

    const tierChanged = patch.tierLevel !== undefined && patch.tierLevel !== existing.tierLevel;
    const roleChanged = patch.roleId !== undefined && patch.roleId !== existing.roleId;
    const syncedUserIds = [];

    if (tierChanged || roleChanged) {
      // 查询持有该等级的活跃或排队用户，逐个加用户级锁重排队列并统一经 syncUserMembershipRole 同步角色
      const memberRows = await tx
        .select({ userId: userMemberships.userId })
        .from(userMemberships)
        .where(
          and(
            eq(userMemberships.planId, planId),
            inArray(
              userMemberships.status,
              tierChanged ? ['active', 'paused', 'queued'] : ['active']
            )
          )
        );

      const uniqueUids = [...new Set(memberRows.map((m) => m.userId))].sort((a, b) => a - b);
      for (const uid of uniqueUids) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`membership:${uid}`}))`);
        if (tierChanged) {
          await reconcileUserMembershipPriority(tx, fastify, uid, now, (fn) => afterCommit.push(fn));
        } else {
          await syncUserMembershipRole(tx, fastify, uid, (fn) => afterCommit.push(fn));
        }
        syncedUserIds.push(uid);
      }
    }

    return { updated: saved, affectedUserIds: syncedUserIds };
  });

  for (const fn of afterCommit) fn();
  if (affectedUserIds.length > 0 && afterCommit.length === 0) {
    clearUserPermissionCaches(fastify, affectedUserIds);
  }
  await invalidatePublicPlansCache(fastify);

  return updated;
}

export async function deletePlan(planId, fastify = null) {
  const result = await db.transaction(async (tx) => {
    const [[{ count: memberCount }], [{ count: orderCount }]] = await Promise.all([
      tx.select({ count: count() }).from(userMemberships).where(eq(userMemberships.planId, planId)),
      tx.select({ count: count() }).from(membershipOrders).where(eq(membershipOrders.planId, planId)),
    ]);

    if (Number(memberCount) > 0) {
      throw memberErr('该会员等级已有用户持有记录，无法删除，请改为停用', 409, 'PLAN_IN_USE');
    }
    if (Number(orderCount) > 0) {
      throw memberErr('该会员等级存在历史订单记录，无法删除，请改为停用', 409, 'PLAN_IN_USE');
    }

    const deleted = await tx
      .delete(membershipPlans)
      .where(eq(membershipPlans.id, planId))
      .returning({ id: membershipPlans.id });
    if (deleted.length === 0) throw memberErr('会员等级不存在', 404);
    return { message: '删除成功' };
  });
  await invalidatePublicPlansCache(fastify);
  return result;
}

async function sanitizeSkuData(data, existing = null, fastify = null) {
  const payload = {};
  if (data.name !== undefined) {
    const name = String(data.name || '').trim();
    if (!name) throw memberErr('周期名称不能为空', 400);
    payload.name = name.slice(0, 80);
  }
  if (data.billingCycle !== undefined) {
    payload.billingCycle = ['monthly', 'quarterly', 'yearly', 'lifetime', 'custom'].includes(
      data.billingCycle
    )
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
    const n =
      data.fiatPriceFen === null || data.fiatPriceFen === ''
        ? null
        : Math.floor(Number(data.fiatPriceFen));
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
      : existing
        ? existing.allowLedgerPay
        : true;
  const effectivePrice = payload.price !== undefined ? payload.price : (existing?.price ?? 0);
  const effectiveCurrencyCode =
    payload.currencyCode !== undefined ? payload.currencyCode : (existing?.currencyCode || 'credits');
  const effectiveFiatFen =
    payload.fiatPriceFen !== undefined ? payload.fiatPriceFen : (existing?.fiatPriceFen ?? null);

  if (!effectiveAllowLedger && (!effectiveFiatFen || effectiveFiatFen <= 0)) {
    throw memberErr('关闭站内货币支付时，必须配置大于 0 的人民币售价', 400);
  }
  if (effectiveAllowLedger && effectivePrice <= 0) {
    throw memberErr(
      '开启站内货币支付时售价必须大于 0（免费赠送请使用「手动授予」功能）',
      400,
      'INVALID_LEDGER_PRICE'
    );
  }

  // 若账本扩展已启用，校验 currencyCode 确实存在于 sys_currencies
  if (effectiveAllowLedger && fastify?.ledger?.getCurrenciesMap) {
    const map = await fastify.ledger.getCurrenciesMap([effectiveCurrencyCode]);
    if (!map.has(effectiveCurrencyCode)) {
      throw memberErr(`站内货币「${effectiveCurrencyCode}」不存在`, 400, 'INVALID_CURRENCY');
    }
  }

  return payload;
}

export async function createSku(planId, data, fastify = null) {
  const [plan] = await db
    .select({ id: membershipPlans.id })
    .from(membershipPlans)
    .where(eq(membershipPlans.id, planId))
    .limit(1);
  if (!plan) throw memberErr('会员等级不存在', 404);

  const sanitized = await sanitizeSkuData(data, null, fastify);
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
  await invalidatePublicPlansCache(fastify);
  return created;
}

export async function updateSku(skuId, data, fastify = null) {
  const [existing] = await db
    .select()
    .from(membershipSkus)
    .where(eq(membershipSkus.id, skuId))
    .limit(1);
  if (!existing) throw memberErr('周期规格不存在', 404);

  const patch = await sanitizeSkuData(data, existing, fastify);
  const [updated] = await db
    .update(membershipSkus)
    .set(patch)
    .where(eq(membershipSkus.id, skuId))
    .returning();
  await invalidatePublicPlansCache(fastify);
  return updated;
}

export async function deleteSku(skuId, fastify = null) {
  const deleted = await db
    .delete(membershipSkus)
    .where(eq(membershipSkus.id, skuId))
    .returning({ id: membershipSkus.id });
  if (deleted.length === 0) throw memberErr('周期规格不存在', 404);
  await invalidatePublicPlansCache(fastify);
  return { message: '删除成功' };
}
