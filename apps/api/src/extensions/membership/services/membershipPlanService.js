import db from '../../../db/index.js';
import { roles, userRoles } from '../../../db/rbac-schema.js';
import {
  membershipPlans,
  membershipSkus,
  userMemberships,
  membershipOrders,
} from '../schema.js';
import { eq, ne, and, or, asc, gt, isNull, count, inArray } from 'drizzle-orm';
import { loadLedgerCurrencyMetaMap } from '../../../utils/commerce.js';
import { normalizeDurationDays } from '../../../utils/duration.js';
import {
  memberErr,
  normalizeFeatures,
  clearUserPermissionCaches,
} from './membershipStateService.js';

function parseOptionalPositiveInt(raw, fieldLabel, code = 'INVALID_PARAMETER') {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw memberErr(`${fieldLabel}必须为正整数`, 400, code);
  }
  return n;
}

const PUBLIC_PLANS_CACHE_KEY = 'membership:public_plans';
const PUBLIC_PLANS_CACHE_TTL = 300;

async function invalidatePublicPlansCache(fastify) {
  if (fastify?.cache?.invalidate) {
    await fastify.cache.invalidate(PUBLIC_PLANS_CACHE_KEY).catch(() => {});
  }
}

/**
 * 查询会员等级与周期定价列表（按需补齐账本货币元数据，零强依赖 ledger）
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

    const [currencyMap, publicProviders] = await Promise.all([
      loadLedgerCurrencyMetaMap(
        fastify?.ledger,
        skuRows.map((s) => s.currencyCode)
      ),
      !includeInactive && fastify?.payment?.providerService?.listPublicProviders
        ? fastify.payment.providerService.listPublicProviders().catch(() => [])
        : Promise.resolve([]),
    ]);
    const hasOnlinePayment = Array.isArray(publicProviders) && publicProviders.length > 0;

    const skusByPlan = new Map();
    for (const sku of skuRows) {
      const curr = currencyMap.get(sku.currencyCode);
      // 公开售卖视角下过滤掉“既无可用站内币种、也无已启用在线支付渠道”的假可购 SKU
      if (!includeInactive) {
        const ledgerPayable = Boolean(sku.allowLedgerPay && Number(sku.price || 0) > 0 && curr?.isActive);
        const fiatPayable = Boolean(Number(sku.fiatPriceFen || 0) > 0 && hasOnlinePayment);
        if (!ledgerPayable && !fiatPayable) {
          continue;
        }
      }
      const enrichedSku = {
        ...sku,
        currencyName: curr?.name || sku.currencyCode,
        currencySymbol: curr?.symbol || '',
        currencyPrecision: curr?.precision ?? 0,
      };
      if (!skusByPlan.has(sku.planId)) skusByPlan.set(sku.planId, []);
      skusByPlan.get(sku.planId).push(enrichedSku);
    }

    const plans = planRows.map((r) => ({
      ...r.plan,
      roleName: r.roleName || null,
      roleSlug: r.roleSlug || null,
      roleColor: r.roleColor || null,
      skus: skusByPlan.get(r.plan.id) || [],
    }));

    return includeInactive ? plans : plans.filter((p) => p.skus.length > 0);
  };

  if (!includeInactive && fastify?.cache?.remember) {
    return await fastify.cache.remember(PUBLIC_PLANS_CACHE_KEY, PUBLIC_PLANS_CACHE_TTL, compute);
  }
  return await compute();
}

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

  const conditions = [eq(membershipPlans.roleId, roleId)];
  if (excludePlanId) conditions.push(ne(membershipPlans.id, excludePlanId));
  const [bound] = await trx
    .select({ id: membershipPlans.id, name: membershipPlans.name })
    .from(membershipPlans)
    .where(and(...conditions))
    .limit(1);

  if (bound) {
    throw memberErr(
      `该 RBAC 角色已被会员等级「${bound.name}」绑定，请为每个等级绑定独立角色`,
      409,
      'DUPLICATE_PLAN_ROLE'
    );
  }

  // 防止绑定已有普通人工授权记录的自定义角色（避免会员到期/撤销时误删用户原有角色）
  const [{ total: existingAssignments }] = await trx
    .select({ total: count() })
    .from(userRoles)
    .where(eq(userRoles.roleId, roleId));

  if (Number(existingAssignments || 0) > 0) {
    throw memberErr(
      '该角色已被手动分配给站内用户，不可直接绑定为会员专属托管角色（避免会员到期后误删原有角色），请新建空角色或使用自动创建专属角色',
      409,
      'ROLE_ALREADY_ASSIGNED'
    );
  }
}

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

    let roleId = parseOptionalPositiveInt(data.roleId, '绑定角色 ID', 'INVALID_ROLE_ID');
    if (roleId) {
      await assertValidMembershipRole(tx, roleId);
    }

    const willBeActive = data.isActive !== false;
    const shouldAutoCreateRole = Boolean(data.autoCreateRole) || (willBeActive && !roleId);

    if (shouldAutoCreateRole && !roleId) {
      const roleSlug = `member_${slug}`.slice(0, 50);
      const [existingRole] = await tx
        .select({ id: roles.id })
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
      patch.roleId = parseOptionalPositiveInt(data.roleId, '绑定角色 ID', 'INVALID_ROLE_ID');
      if (patch.roleId && patch.roleId !== existing.roleId) {
        await assertValidMembershipRole(tx, patch.roleId, planId);
      }
    }
    if (data.color !== undefined) {
      patch.color = data.color ? String(data.color).trim().slice(0, 20) : null;
    }
    if (data.badgeText !== undefined) {
      patch.badgeText = data.badgeText ? String(data.badgeText).trim().slice(0, 30) : null;
    }
    if (data.features !== undefined) {
      patch.features = normalizeFeatures(data.features);
    }
    if (data.isActive !== undefined) patch.isActive = Boolean(data.isActive);
    if (data.displayOrder !== undefined) patch.displayOrder = Number(data.displayOrder) || 0;

    const nextIsActive = patch.isActive !== undefined ? patch.isActive : existing.isActive;
    const nextRoleId = patch.roleId !== undefined ? patch.roleId : existing.roleId;
    if (nextIsActive && !nextRoleId) {
      throw memberErr(
        '上架状态的会员等级必须绑定专属 RBAC 角色（用于承载会员权益与社区公开标识）',
        400,
        'ACTIVE_PLAN_REQUIRES_ROLE'
      );
    }

    const [saved] = await tx
      .update(membershipPlans)
      .set(patch)
      .where(eq(membershipPlans.id, planId))
      .returning();

    // 编辑会员等级的名称、主题色或权重时，同步更新所绑定专属 RBAC 角色的展示属性与优先级
    let roleMetadataUpdated = false;
    if (saved.roleId && (patch.name !== undefined || patch.color !== undefined || patch.tierLevel !== undefined)) {
      const rolePatch = {};
      if (patch.name !== undefined) rolePatch.name = saved.name;
      if (patch.color !== undefined) rolePatch.color = saved.color;
      if (patch.tierLevel !== undefined) rolePatch.priority = Math.min(90, 20 + saved.tierLevel);
      if (Object.keys(rolePatch).length > 0) {
        await tx.update(roles).set(rolePatch).where(eq(roles.id, saved.roleId));
        roleMetadataUpdated = true;
      }
    }

    const roleChanged = patch.roleId !== undefined && patch.roleId !== existing.roleId;
    let syncedUserIds = [];

    // 并行独立计时模型下修改 tierLevel 无需改写任何用户行；仅变更 roleId 时做批量角色切换
    if (roleChanged) {
      const activeHolders = await tx
        .select({
          userId: userMemberships.userId,
          expiresAt: userMemberships.expiresAt,
        })
        .from(userMemberships)
        .where(
          and(
            eq(userMemberships.planId, planId),
            eq(userMemberships.status, 'active'),
            or(isNull(userMemberships.expiresAt), gt(userMemberships.expiresAt, now))
          )
        );

      syncedUserIds = activeHolders.map((h) => h.userId);
      if (syncedUserIds.length > 0) {
        if (existing.roleId) {
          await tx
            .delete(userRoles)
            .where(
              and(
                eq(userRoles.roleId, existing.roleId),
                inArray(userRoles.userId, syncedUserIds)
              )
            );
        }
        if (saved.roleId) {
          for (const holder of activeHolders) {
            await tx
              .insert(userRoles)
              .values({
                userId: holder.userId,
                roleId: saved.roleId,
                expiresAt: holder.expiresAt,
                assignedAt: now,
              })
              .onConflictDoUpdate({
                target: [userRoles.userId, userRoles.roleId],
                set: { expiresAt: holder.expiresAt },
              });
          }
        }
      }
    }

    return { updated: saved, affectedUserIds: syncedUserIds, roleMetadataUpdated };
  });

  if (affectedUserIds.length > 0) {
    clearUserPermissionCaches(fastify, affectedUserIds);
  }
  if (updated?.roleId && fastify?.permission?.invalidateRolesDisplayCache) {
    fastify.permission.invalidateRolesDisplayCache().catch(() => {});
  }
  await invalidatePublicPlansCache(fastify);

  return updated;
}

export async function listAssignableRoles() {
  const [roleRows, boundPlanRows, assignmentRows] = await Promise.all([
    db
      .select({
        id: roles.id,
        slug: roles.slug,
        name: roles.name,
        color: roles.color,
        isSystem: roles.isSystem,
        isDefault: roles.isDefault,
        isDisplayed: roles.isDisplayed,
        priority: roles.priority,
      })
      .from(roles)
      .orderBy(asc(roles.id)),
    db
      .select({ id: membershipPlans.id, name: membershipPlans.name, roleId: membershipPlans.roleId })
      .from(membershipPlans),
    db
      .select({ roleId: userRoles.roleId, total: count() })
      .from(userRoles)
      .groupBy(userRoles.roleId),
  ]);

  const planByRoleId = new Map();
  for (const p of boundPlanRows) {
    if (p.roleId) planByRoleId.set(p.roleId, { id: p.id, name: p.name });
  }
  const assignCountByRoleId = new Map(
    assignmentRows.map((a) => [a.roleId, Number(a.total || 0)])
  );

  return roleRows
    .filter((r) => !r.isSystem && !r.isDefault)
    .map((r) => {
      const boundPlan = planByRoleId.get(r.id) || null;
      return {
        ...r,
        boundPlanId: boundPlan?.id || null,
        boundPlanName: boundPlan?.name || null,
        assignedCount: assignCountByRoleId.get(r.id) || 0,
      };
    });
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
  const effectiveBillingCycle = payload.billingCycle ?? existing?.billingCycle ?? 'monthly';
  if (effectiveBillingCycle === 'lifetime') {
    payload.durationDays = null;
  } else if (data.durationDays !== undefined) {
    payload.durationDays = normalizeDurationDays(data.durationDays);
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
