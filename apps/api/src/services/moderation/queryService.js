/**
 * 内容审核队列查询、分权可见范围计算、详情汇总与历史清理模块。
 * 从 ModerationService 拆出，避免核心服务类职责过载。
 */
import { and, count, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import db from '../../db/index.js';
import { moderationItems, users } from '../../db/schema.js';
import { checkCanManageUser, isUserEffectivelyBanned } from '../user/index.js';
import { BAN_DURATION_OPTIONS } from '../reports/constants.js';
import {
  DEFAULT_REJECT_REASONS,
  MODERATION_ITEM_MODES,
  MODERATION_STATUSES,
  normalizeSnapshot,
} from './constants.js';

function createServiceError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/**
 * 列表与详情共用的基础列投影（消除重复 JOIN 投影定义）
 */
function buildBaseItemSelect(submitter, reviewer) {
  return {
    id: moderationItems.id,
    targetType: moderationItems.targetType,
    targetId: moderationItems.targetId,
    mode: moderationItems.mode,
    operation: moderationItems.operation,
    scopeKey: moderationItems.scopeKey,
    field: moderationItems.field,
    status: moderationItems.status,
    triggerSource: moderationItems.triggerSource,
    riskSignals: moderationItems.riskSignals,
    payload: moderationItems.payload,
    snapshot: moderationItems.snapshot,
    reason: moderationItems.reason,
    resolutionActions: moderationItems.resolutionActions,
    submittedBy: moderationItems.submittedBy,
    reviewedBy: moderationItems.reviewedBy,
    createdAt: moderationItems.createdAt,
    reviewedAt: moderationItems.reviewedAt,
    submitterUsername: submitter.username,
    submitterName: submitter.name,
    submitterAvatar: submitter.avatar,
    reviewerUsername: reviewer.username,
    reviewerName: reviewer.name,
  };
}

/**
 * 计算当前审核员可见的内容类型及每个类型的 scopeKey 范围限制。
 *
 * - Admin：全部类型无限制。
 * - 全站审核员（dashboard.moderation 无 categories 限制）：全部类型无限制。
 * - 分类版主（dashboard.moderation 配了 categories 条件）：
 *   - supportsCategoryScope=true 的类型：仅可见管辖分类（含子分类）的 scopeKey；
 *   - 全局类型：仅当同时持有 globalFallbackPermission（如 dashboard.users）时可见。
 */
export async function resolveModeratorVisibility(service, request) {
  const allAdapters = service.listAdapters();
  if (!request?.user) {
    return { types: [], scopeMap: new Map(), isScopedModerator: false };
  }

  if (request.user.isAdmin) {
    const scopeMap = new Map();
    for (const adapter of allAdapters) scopeMap.set(adapter.type, null);
    return { types: allAdapters.map((a) => a.type), scopeMap, isScopedModerator: false };
  }

  const moderationCategories = await service.fastify.permission.getAllowedCategories(
    request,
    'dashboard.moderation'
  );
  if (Array.isArray(moderationCategories) && moderationCategories.length === 0) {
    return { types: [], scopeMap: new Map(), isScopedModerator: true };
  }

  const isScopedModerator = Array.isArray(moderationCategories);
  const allowedCategoryScopeKeys = isScopedModerator
    ? moderationCategories.map((id) => `category:${id}`)
    : null;

  const visibleTypes = [];
  const scopeMap = new Map();

  for (const adapter of allAdapters) {
    if (adapter.supportsCategoryScope) {
      visibleTypes.push(adapter.type);
      scopeMap.set(adapter.type, allowedCategoryScopeKeys);
      continue;
    }

    if (!isScopedModerator) {
      visibleTypes.push(adapter.type);
      scopeMap.set(adapter.type, null);
    } else if (adapter.globalFallbackPermission) {
      const hasFallback = await service.fastify.permission.can(
        request,
        adapter.globalFallbackPermission
      );
      if (hasFallback) {
        visibleTypes.push(adapter.type);
        scopeMap.set(adapter.type, null);
      }
    }
  }

  return { types: visibleTypes, scopeMap, isScopedModerator };
}

export function buildVisibilityWhere(visibility, requestedType = 'all') {
  const targetTypes =
    requestedType && requestedType !== 'all'
      ? visibility.types.filter((t) => t === requestedType)
      : visibility.types;

  if (targetTypes.length === 0) return null;

  const typeClauses = [];
  for (const type of targetTypes) {
    const scopes = visibility.scopeMap.get(type);
    if (scopes === null || scopes === undefined) {
      typeClauses.push(eq(moderationItems.targetType, type));
    } else if (scopes.length > 0) {
      typeClauses.push(
        and(eq(moderationItems.targetType, type), inArray(moderationItems.scopeKey, scopes))
      );
    }
  }

  if (typeClauses.length === 0) return null;
  return typeClauses.length === 1 ? typeClauses[0] : or(...typeClauses);
}

export async function enrichLiveStatus(service, rows) {
  const byType = new Map();
  for (const row of rows) {
    if (!byType.has(row.targetType)) byType.set(row.targetType, new Set());
    byType.get(row.targetType).add(row.targetId);
  }

  const liveMaps = new Map();
  await Promise.all(
    [...byType.entries()].map(async ([targetType, idSet]) => {
      const adapter = service.getAdapter(targetType);
      if (typeof adapter?.batchGetLiveStatus !== 'function') return;
      try {
        const map = await adapter.batchGetLiveStatus([...idSet]);
        liveMaps.set(targetType, map);
      } catch (err) {
        service.fastify.log.warn(err, `[内容审核] 探测 ${targetType} 实时状态失败`);
      }
    })
  );

  return liveMaps;
}

export async function listQueue(
  service,
  request,
  {
    type = 'all',
    status = MODERATION_STATUSES.PENDING,
    operation = 'all',
    triggerSource = 'all',
    search = '',
    submittedBy = null,
    page = 1,
    limit = 20,
  } = {}
) {
  const visibility = await resolveModeratorVisibility(service, request);
  const visWhere = buildVisibilityWhere(visibility, type);
  if (!visWhere) {
    return { items: [], page, limit, total: 0 };
  }

  const conditions = [visWhere];
  if (status && status !== 'all') conditions.push(eq(moderationItems.status, status));
  if (operation && operation !== 'all') conditions.push(eq(moderationItems.operation, operation));
  if (triggerSource && triggerSource !== 'all') {
    conditions.push(eq(moderationItems.triggerSource, triggerSource));
  }
  if (submittedBy != null) conditions.push(eq(moderationItems.submittedBy, Number(submittedBy)));

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  const submitter = alias(users, 'submitter');
  const reviewer = alias(users, 'reviewer');

  if (trimmedSearch) {
    const pattern = `%${trimmedSearch}%`;
    conditions.push(
      or(
        sql`${moderationItems.snapshot}::text ILIKE ${pattern}`,
        sql`${moderationItems.reason} ILIKE ${pattern}`,
        sql`${submitter.username} ILIKE ${pattern}`,
        sql`${submitter.name} ILIKE ${pattern}`
      )
    );
  }

  const where = and(...conditions);

  const [rows, [{ value: total }]] = await Promise.all([
    db
      .select(buildBaseItemSelect(submitter, reviewer))
      .from(moderationItems)
      .leftJoin(submitter, eq(moderationItems.submittedBy, submitter.id))
      .leftJoin(reviewer, eq(moderationItems.reviewedBy, reviewer.id))
      .where(where)
      .orderBy(desc(moderationItems.createdAt), desc(moderationItems.id))
      .limit(limit)
      .offset((page - 1) * limit),
    db
      .select({ value: count() })
      .from(moderationItems)
      .leftJoin(submitter, eq(moderationItems.submittedBy, submitter.id))
      .where(where),
  ]);

  const liveMaps = await enrichLiveStatus(service, rows);

  const items = rows.map((row) => {
    const adapter = service.getAdapter(row.targetType);
    return {
      ...row,
      typeLabel: adapter?.label || row.targetType,
      badgeVariant: adapter?.badgeVariant || 'secondary',
      detail: normalizeSnapshot(adapter?.describe ? adapter.describe(row) : row.snapshot),
      liveStatus: liveMaps.get(row.targetType)?.get(row.targetId) ?? null,
    };
  });

  return { items, page, limit, total: Number(total) || 0 };
}

export async function getItemDetail(service, request, itemId) {
  const submitter = alias(users, 'submitter');
  const reviewer = alias(users, 'reviewer');

  const [row] = await db
    .select({
      ...buildBaseItemSelect(submitter, reviewer),
      submitterRole: submitter.role,
      submitterIsBanned: submitter.isBanned,
      submitterBannedUntil: submitter.bannedUntil,
      submitterIsDeleted: submitter.isDeleted,
    })
    .from(moderationItems)
    .leftJoin(submitter, eq(moderationItems.submittedBy, submitter.id))
    .leftJoin(reviewer, eq(moderationItems.reviewedBy, reviewer.id))
    .where(eq(moderationItems.id, itemId))
    .limit(1);

  if (!row) throw createServiceError(404, '审核项不存在');

  await service.assertCanAccessItem(request, row, { forReview: false });

  const adapter = service.getAdapter(row.targetType);
  const detail = normalizeSnapshot(adapter?.describe ? adapter.describe(row) : row.snapshot);
  const liveMaps = await enrichLiveStatus(service, [row]);
  const liveStatus = liveMaps.get(row.targetType)?.get(row.targetId) ?? null;

  const isPending = row.status === MODERATION_STATUSES.PENDING;
  const isSelfSubmission = Boolean(
    row.submittedBy && request?.user?.id === row.submittedBy && !request?.user?.isAdmin
  );

  let hasReviewPerm = Boolean(request?.user?.isAdmin);
  if (!hasReviewPerm && isPending && !isSelfSubmission && request?.user) {
    const permCtx =
      typeof adapter?.getPermissionContext === 'function'
        ? await adapter.getPermissionContext(row)
        : {};
    hasReviewPerm = await service.fastify.permission.can(
      request,
      'dashboard.moderation',
      permCtx || {}
    );
  }

  const rejectActions =
    isPending && hasReviewPerm
      ? await service.resolveAvailableRejectActions(request, adapter, row)
      : [];

  let canBanSubmitter = false;
  if (isPending && hasReviewPerm && row.submittedBy && !row.submitterIsDeleted && request?.user) {
    const canManageUsers = await service.fastify.permission.can(request, 'dashboard.users');
    if (canManageUsers) {
      const manageCheck = await checkCanManageUser(request.user.id, {
        id: row.submittedBy,
        role: row.submitterRole,
      });
      canBanSubmitter = Boolean(manageCheck.allowed);
    }
  }

  return {
    ...row,
    typeLabel: adapter?.label || row.targetType,
    badgeVariant: adapter?.badgeVariant || 'secondary',
    detail,
    liveStatus,
    submitter: row.submittedBy
      ? {
          id: row.submittedBy,
          username: row.submitterUsername,
          name: row.submitterName,
          avatar: row.submitterAvatar,
          isDeleted: Boolean(row.submitterIsDeleted),
          isBanned: isUserEffectivelyBanned({
            isBanned: row.submitterIsBanned,
            bannedUntil: row.submitterBannedUntil,
          }),
          bannedUntil: row.submitterBannedUntil,
        }
      : null,
    reviewer: row.reviewedBy
      ? {
          id: row.reviewedBy,
          username: row.reviewerUsername,
          name: row.reviewerName,
        }
      : null,
    capabilities: {
      canReview: isPending && hasReviewPerm && !isSelfSubmission,
      isSelfSubmission,
      canBanSubmitter,
      rejectActions,
    },
    rejectReasons: DEFAULT_REJECT_REASONS,
    banDurationOptions: BAN_DURATION_OPTIONS,
  };
}

export async function queueStat(service, request) {
  const visibility = await resolveModeratorVisibility(service, request);
  const visWhere = buildVisibilityWhere(visibility, 'all');

  const [canManageConfig, canBanUser] = request?.user
    ? await Promise.all([
        service.fastify.permission.can(request, 'dashboard.settings'),
        service.fastify.permission.can(request, 'dashboard.users'),
      ])
    : [false, false];

  const types = visibility.types.map((t) => {
    const adapter = service.getAdapter(t);
    return {
      type: t,
      label: adapter?.label || t,
      kind: adapter?.kind || MODERATION_ITEM_MODES.GATE,
      badgeVariant: adapter?.badgeVariant || 'secondary',
    };
  });

  const hasScreeners = service.listScreeners().length > 0;

  if (!visWhere) {
    return {
      total: 0,
      byType: {},
      byStatus: { pending: 0, approved: 0, rejected: 0, cancelled: 0 },
      types,
      hasScreeners,
      rejectReasons: DEFAULT_REJECT_REASONS,
      banDurationOptions: BAN_DURATION_OPTIONS,
      capabilities: { canBanUser, canManageConfig },
    };
  }

  const [typeRows, statusRows] = await Promise.all([
    db
      .select({ targetType: moderationItems.targetType, value: count() })
      .from(moderationItems)
      .where(and(visWhere, eq(moderationItems.status, MODERATION_STATUSES.PENDING)))
      .groupBy(moderationItems.targetType),
    db
      .select({ status: moderationItems.status, value: count() })
      .from(moderationItems)
      .where(visWhere)
      .groupBy(moderationItems.status),
  ]);

  const byType = {};
  let total = 0;
  for (const r of typeRows) {
    const n = Number(r.value) || 0;
    byType[r.targetType] = n;
    total += n;
  }
  for (const t of visibility.types) {
    if (!(t in byType)) byType[t] = 0;
  }

  const byStatus = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  for (const r of statusRows) {
    byStatus[r.status] = Number(r.value) || 0;
  }

  return {
    total,
    byType,
    byStatus,
    types,
    hasScreeners,
    rejectReasons: DEFAULT_REJECT_REASONS,
    banDurationOptions: BAN_DURATION_OPTIONS,
    capabilities: { canBanUser, canManageConfig },
  };
}

export async function getPendingCount() {
  const [{ value }] = await db
    .select({ value: count() })
    .from(moderationItems)
    .where(eq(moderationItems.status, MODERATION_STATUSES.PENDING));
  return Number(value) || 0;
}

export async function listPending({
  submittedBy = null,
  targetId = null,
  targetTypes = null,
  mode = null,
  status = MODERATION_STATUSES.PENDING,
}) {
  const conds = [eq(moderationItems.status, status)];
  if (submittedBy != null) conds.push(eq(moderationItems.submittedBy, submittedBy));
  if (targetId != null) conds.push(eq(moderationItems.targetId, targetId));
  if (mode != null) conds.push(eq(moderationItems.mode, mode));
  if (targetTypes?.length) conds.push(inArray(moderationItems.targetType, targetTypes));

  const rows = await db
    .select({
      id: moderationItems.id,
      targetType: moderationItems.targetType,
      targetId: moderationItems.targetId,
      mode: moderationItems.mode,
      operation: moderationItems.operation,
      field: moderationItems.field,
      payload: moderationItems.payload,
      createdAt: moderationItems.createdAt,
    })
    .from(moderationItems)
    .where(and(...conds));

  return rows.map((r) => ({
    id: r.id,
    targetType: r.targetType,
    targetId: r.targetId,
    mode: r.mode,
    operation: r.operation,
    field: r.field,
    value: r.payload?.value ?? null,
    payload: r.payload ?? null,
    createdAt: r.createdAt,
  }));
}

export async function cleanupExpiredItems(fastify) {
  const retentionDays = await fastify.settings.get('moderation_log_retention_days', 180);
  if (!retentionDays || retentionDays <= 0) return 0;

  const threshold = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const result = await db
    .delete(moderationItems)
    .where(
      and(
        inArray(moderationItems.status, [
          MODERATION_STATUSES.APPROVED,
          MODERATION_STATUSES.REJECTED,
          MODERATION_STATUSES.CANCELLED,
        ]),
        or(
          lt(moderationItems.reviewedAt, threshold),
          and(isNull(moderationItems.reviewedAt), lt(moderationItems.createdAt, threshold))
        )
      )
    );

  return result.rowCount || 0;
}
