/**
 * 举报案件读路径服务：待处理统计、案件列表（批量实时状态与累犯画像）、详情与权限化可用动作清单
 */
import { and, count, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import db from '../../db/index.js';
import { reportCases, reports, users } from '../../db/schema.js';
import {
  BAN_DURATION_OPTIONS,
  checkCanManageUser,
  isUserEffectivelyBanned,
} from '../user/index.js';
import { createServiceError } from '../../utils/http-helpers.js';

/**
 * 案件列表与详情共用的基础列投影
 */
function buildBaseCaseSelect(resolverUsers) {
  return {
    id: reportCases.id,
    reportType: reportCases.reportType,
    targetId: reportCases.targetId,
    targetUserId: reportCases.targetUserId,
    status: reportCases.status,
    reportCount: reportCases.reportCount,
    priority: reportCases.priority,
    maxSeverity: reportCases.maxSeverity,
    reasonSummary: reportCases.reasonSummary,
    targetSnapshot: reportCases.targetSnapshot,
    latestReportedAt: reportCases.latestReportedAt,
    resolvedBy: reportCases.resolvedBy,
    resolvedAt: reportCases.resolvedAt,
    resolutionActions: reportCases.resolutionActions,
    resolverNote: reportCases.resolverNote,
    reopenedCount: reportCases.reopenedCount,
    createdAt: reportCases.createdAt,
    resolverUsername: resolverUsers.username,
    resolverName: resolverUsers.name,
  };
}

function isTargetActionAvailableForLiveStatus(action, liveStatus, caseRow) {
  if (typeof action.isAvailable === 'function') {
    return Boolean(action.isAvailable(liveStatus, caseRow));
  }
  if (!liveStatus) return true;
  if (liveStatus.isDeleted || liveStatus.exists === false) {
    return false;
  }
  return true;
}

export async function getPendingCount() {
  const [{ total }] = await db
    .select({ total: count() })
    .from(reportCases)
    .where(eq(reportCases.status, 'pending'));
  return Number(total) || 0;
}

export async function getStat(service, request) {
  const visibleTypes = await service.getVisibleTargetTypes(request);
  if (visibleTypes.length === 0) {
    return {
      pendingTotal: 0,
      byType: {},
      byStatus: { pending: 0, resolved: 0, dismissed: 0 },
      types: [],
      reasonCategories: service.getAllReasonCategories(),
    };
  }

  const [typeRows, statusRows] = await Promise.all([
    db
      .select({
        reportType: reportCases.reportType,
        total: count(),
      })
      .from(reportCases)
      .where(
        and(
          eq(reportCases.status, 'pending'),
          inArray(reportCases.reportType, visibleTypes)
        )
      )
      .groupBy(reportCases.reportType),
    db
      .select({
        status: reportCases.status,
        total: count(),
      })
      .from(reportCases)
      .where(inArray(reportCases.reportType, visibleTypes))
      .groupBy(reportCases.status),
  ]);

  const byType = {};
  let pendingTotal = 0;
  for (const row of typeRows) {
    const n = Number(row.total) || 0;
    byType[row.reportType] = n;
    pendingTotal += n;
  }

  const byStatus = { pending: 0, resolved: 0, dismissed: 0 };
  for (const row of statusRows) {
    byStatus[row.status] = Number(row.total) || 0;
  }

  const types = visibleTypes.map((type) => {
    const target = service.getTarget(type);
    return {
      type,
      label: target?.label || type,
      badgeVariant: target?.badgeVariant || 'secondary',
      pendingCount: byType[type] || 0,
    };
  });

  return {
    pendingTotal,
    byType,
    byStatus,
    types,
    reasonCategories: service.getAllReasonCategories(),
  };
}

export async function listCases(
  service,
  request,
  {
    reportType = 'all',
    status = 'pending',
    reasonCategory = 'all',
    targetUserId = null,
    search = '',
    sort = 'priority',
    page = 1,
    limit = 20,
  } = {}
) {
  const visibleTypes = await service.getVisibleTargetTypes(request);
  if (visibleTypes.length === 0) {
    return { items: [], page, limit, total: 0 };
  }

  if (reportType !== 'all' && !visibleTypes.includes(reportType)) {
    return { items: [], page, limit, total: 0 };
  }

  const offset = (page - 1) * limit;
  const conditions = [inArray(reportCases.reportType, visibleTypes)];

  if (reportType !== 'all') {
    conditions.push(eq(reportCases.reportType, reportType));
  }
  if (status !== 'all') {
    conditions.push(eq(reportCases.status, status));
  }
  if (reasonCategory && reasonCategory !== 'all') {
    conditions.push(sql`${reportCases.reasonSummary} ? ${reasonCategory}`);
  }
  if (targetUserId) {
    conditions.push(eq(reportCases.targetUserId, Number(targetUserId)));
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const pattern = `%${trimmedSearch}%`;
    conditions.push(
      or(
        sql`COALESCE(${reportCases.targetSnapshot}::text, '') ILIKE ${pattern}`,
        sql`COALESCE(${reportCases.resolverNote}, '') ILIKE ${pattern}`,
        sql`EXISTS (
          SELECT 1 FROM reports r
          LEFT JOIN users ru ON ru.id = r.reporter_id
          WHERE r.case_id = ${reportCases.id}
            AND (r.reason ILIKE ${pattern} OR ru.username ILIKE ${pattern} OR COALESCE(ru.name, '') ILIKE ${pattern})
        )`,
        sql`EXISTS (
          SELECT 1 FROM users tu
          WHERE tu.id = ${reportCases.targetUserId}
            AND (tu.username ILIKE ${pattern} OR COALESCE(tu.name, '') ILIKE ${pattern})
        )`
      )
    );
  }

  const targetUsers = alias(users, 'targetUsers');
  const resolverUsers = alias(users, 'resolverUsers');

  const orderClauses =
    sort === 'latest'
      ? [desc(reportCases.latestReportedAt), desc(reportCases.id)]
      : sort === 'count'
        ? [desc(reportCases.reportCount), desc(reportCases.latestReportedAt)]
        : [desc(reportCases.priority), desc(reportCases.latestReportedAt), desc(reportCases.id)];

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        ...buildBaseCaseSelect(resolverUsers),
        targetUsername: targetUsers.username,
        targetName: targetUsers.name,
        targetAvatar: targetUsers.avatar,
        targetIsBanned: targetUsers.isBanned,
        targetBannedUntil: targetUsers.bannedUntil,
      })
      .from(reportCases)
      .leftJoin(targetUsers, eq(reportCases.targetUserId, targetUsers.id))
      .leftJoin(resolverUsers, eq(reportCases.resolvedBy, resolverUsers.id))
      .where(and(...conditions))
      .orderBy(...orderClauses)
      .limit(limit)
      .offset(offset),
    db
      .select({ total: count() })
      .from(reportCases)
      .where(and(...conditions)),
  ]);

  // 1. 按 reportType 分组批量查询目标当前存活状态（每种类型至多 1 条 SQL）
  const idsByType = new Map();
  for (const row of rows) {
    if (!idsByType.has(row.reportType)) {
      idsByType.set(row.reportType, new Set());
    }
    idsByType.get(row.reportType).add(row.targetId);
  }

  const liveStatusByType = new Map();
  await Promise.all(
    Array.from(idsByType.entries()).map(async ([type, idSet]) => {
      const adapter = service.getTarget(type);
      if (typeof adapter?.batchGetLiveStatus !== 'function') return;
      try {
        const map = await adapter.batchGetLiveStatus(Array.from(idSet));
        liveStatusByType.set(type, map);
      } catch (err) {
        service.fastify.log.error(err, `[举报] 批量获取 ${type} 存活状态失败`);
      }
    })
  );

  // 2. 批量统计被举报用户的历史总案件数与已核实违规数（累犯画像）
  const uniqueTargetUserIds = [
    ...new Set(rows.map((r) => r.targetUserId).filter((id) => id != null)),
  ];
  const targetUserHistoryMap = new Map();
  if (uniqueTargetUserIds.length > 0) {
    const historyRows = await db
      .select({
        targetUserId: reportCases.targetUserId,
        totalCases: count(),
        resolvedCases: sql`COUNT(*) FILTER (WHERE ${reportCases.status} = 'resolved')`,
      })
      .from(reportCases)
      .where(inArray(reportCases.targetUserId, uniqueTargetUserIds))
      .groupBy(reportCases.targetUserId);

    for (const hr of historyRows) {
      targetUserHistoryMap.set(hr.targetUserId, {
        totalCases: Number(hr.totalCases) || 0,
        resolvedCases: Number(hr.resolvedCases) || 0,
      });
    }
  }

  const items = rows.map((row) => {
    const adapter = service.getTarget(row.reportType);
    const liveStatus = liveStatusByType.get(row.reportType)?.get(row.targetId) || null;
    const history = row.targetUserId ? targetUserHistoryMap.get(row.targetUserId) : null;
    const targetUser = row.targetUserId
      ? {
          id: row.targetUserId,
          username: row.targetUsername,
          name: row.targetName,
          avatar: row.targetAvatar,
          isBanned: isUserEffectivelyBanned({
            isBanned: row.targetIsBanned,
            bannedUntil: row.targetBannedUntil,
          }),
          totalCases: history?.totalCases || 0,
          resolvedCases: history?.resolvedCases || 0,
        }
      : null;

    return {
      id: row.id,
      reportType: row.reportType,
      reportTypeLabel: adapter?.label || row.reportType,
      badgeVariant: adapter?.badgeVariant || 'secondary',
      targetId: row.targetId,
      targetUserId: row.targetUserId,
      targetUser,
      status: row.status,
      reportCount: row.reportCount,
      priority: row.priority,
      maxSeverity: row.maxSeverity,
      reasonSummary: row.reasonSummary || {},
      targetSnapshot: row.targetSnapshot || null,
      liveStatus,
      latestReportedAt: row.latestReportedAt,
      createdAt: row.createdAt,
      resolvedBy: row.resolvedBy,
      resolvedAt: row.resolvedAt,
      resolverUsername: row.resolverUsername,
      resolverName: row.resolverName,
      resolutionActions: row.resolutionActions || [],
      resolverNote: row.resolverNote,
      reopenedCount: row.reopenedCount || 0,
    };
  });

  return {
    items,
    page,
    limit,
    total: Number(total) || 0,
  };
}

async function getAvailableActionsForCase(
  service,
  request,
  caseRow,
  targetUserRow,
  liveStatus = null
) {
  // 禁止处理针对自己的举报案件，前端不暴露任何处置动作
  if (caseRow.targetUserId && request?.user?.id && caseRow.targetUserId === request.user.id) {
    return { targetActions: [], userActions: [] };
  }

  const adapter = service.getTarget(caseRow.reportType);
  const permContext = await service.resolvePermissionContext(adapter, caseRow);
  const targetActions = [];

  if (adapter && Array.isArray(adapter.actions)) {
    for (const action of adapter.actions) {
      if (!isTargetActionAvailableForLiveStatus(action, liveStatus, caseRow)) {
        continue;
      }
      const perm = action.permission || 'dashboard.reports';
      const allowed = await service.fastify.permission.can(request, perm, permContext);
      if (!allowed) continue;
      targetActions.push({
        key: action.key,
        label: action.label,
        description: action.description || '',
        variant: action.variant || 'default',
      });
    }
  }

  const userActions = [];
  if (caseRow.targetUserId && targetUserRow && !targetUserRow.isDeleted) {
    const manageCheck = await checkCanManageUser(request.user.id, targetUserRow);
    if (manageCheck.allowed) {
      userActions.push({
        key: 'warn_user',
        label: '发送违规警告',
        description: '向被举报用户发送匿名违规警告通知（不泄露举报人）',
        variant: 'outline',
      });

      const canBanPerm = await service.fastify.permission.can(request, 'dashboard.users');
      if (canBanPerm && !isUserEffectivelyBanned(targetUserRow)) {
        userActions.push({
          key: 'ban_user',
          label: '封禁该用户',
          description: '对被举报用户执行临时或永久封禁',
          variant: 'destructive',
          supportsDuration: true,
          durationOptions: BAN_DURATION_OPTIONS,
        });
      }
    }
  }

  return { targetActions, userActions };
}

export async function getCaseDetail(service, request, caseId) {
  const resolverUsers = alias(users, 'resolverUsers');

  const [caseRow] = await db
    .select(buildBaseCaseSelect(resolverUsers))
    .from(reportCases)
    .leftJoin(resolverUsers, eq(reportCases.resolvedBy, resolverUsers.id))
    .where(eq(reportCases.id, caseId))
    .limit(1);

  if (!caseRow) {
    throw createServiceError(404, '举报案件不存在');
  }

  await service.assertCanViewTargetType(request, caseRow.reportType);

  const adapter = service.getTarget(caseRow.reportType);

  const [reportRows, liveStatusMap, targetUserRow, targetUserHistory] = await Promise.all([
    db
      .select({
        id: reports.id,
        caseId: reports.caseId,
        reporterId: reports.reporterId,
        reporterUsername: users.username,
        reporterName: users.name,
        reporterAvatar: users.avatar,
        reasonCategory: reports.reasonCategory,
        reason: reports.reason,
        evidenceSnapshot: reports.evidenceSnapshot,
        createdAt: reports.createdAt,
      })
      .from(reports)
      .innerJoin(users, eq(reports.reporterId, users.id))
      .where(eq(reports.caseId, caseId))
      .orderBy(desc(reports.createdAt)),
    typeof adapter?.batchGetLiveStatus === 'function'
      ? adapter.batchGetLiveStatus([caseRow.targetId]).catch(() => new Map())
      : Promise.resolve(new Map()),
    caseRow.targetUserId
      ? db
          .select({
            id: users.id,
            username: users.username,
            name: users.name,
            avatar: users.avatar,
            role: users.role,
            isDeleted: users.isDeleted,
            isBanned: users.isBanned,
            bannedUntil: users.bannedUntil,
            bannedReason: users.bannedReason,
          })
          .from(users)
          .where(eq(users.id, caseRow.targetUserId))
          .limit(1)
          .then((r) => r[0] || null)
      : Promise.resolve(null),
    caseRow.targetUserId
      ? db
          .select({
            totalCases: count(),
            resolvedCases: sql`COUNT(*) FILTER (WHERE ${reportCases.status} = 'resolved')`,
            dismissedCases: sql`COUNT(*) FILTER (WHERE ${reportCases.status} = 'dismissed')`,
            pendingCases: sql`COUNT(*) FILTER (WHERE ${reportCases.status} = 'pending')`,
          })
          .from(reportCases)
          .where(eq(reportCases.targetUserId, caseRow.targetUserId))
          .then((r) => r[0] || null)
      : Promise.resolve(null),
  ]);

  const liveStatus = liveStatusMap.get(caseRow.targetId) || null;
  const availableActions = await getAvailableActionsForCase(
    service,
    request,
    caseRow,
    targetUserRow,
    liveStatus
  );

  const reasonLabelMap = new Map();
  for (const r of service.getAllReasonCategories()) {
    reasonLabelMap.set(r.key, r.label);
  }

  return {
    ...caseRow,
    reportTypeLabel: adapter?.label || caseRow.reportType,
    badgeVariant: adapter?.badgeVariant || 'secondary',
    liveStatus,
    targetUser: targetUserRow
      ? {
          id: targetUserRow.id,
          username: targetUserRow.username,
          name: targetUserRow.name,
          avatar: targetUserRow.avatar,
          isDeleted: Boolean(targetUserRow.isDeleted),
          isBanned: isUserEffectivelyBanned(targetUserRow),
          bannedUntil: targetUserRow.bannedUntil,
          bannedReason: targetUserRow.bannedReason,
          totalCases: Number(targetUserHistory?.totalCases) || 0,
          resolvedCases: Number(targetUserHistory?.resolvedCases) || 0,
          dismissedCases: Number(targetUserHistory?.dismissedCases) || 0,
          pendingCases: Number(targetUserHistory?.pendingCases) || 0,
        }
      : null,
    reports: reportRows.map((item) => ({
      ...item,
      reasonCategoryLabel: reasonLabelMap.get(item.reasonCategory) || item.reasonCategory,
    })),
    availableActions,
  };
}
