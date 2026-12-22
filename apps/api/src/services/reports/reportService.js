import { and, count, desc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import db from '../../db/index.js';
import { reportCases, reports, users } from '../../db/schema.js';
import {
  applyUserBanDb,
  checkCanManageUser,
  finalizeUserBanEffects,
  getManageUserError,
  isUserEffectivelyBanned,
} from '../user/index.js';
import { EVENTS } from '../../constants/events.js';
import { OPLOG_ACTIONS } from '../../constants/oplog.js';
import {
  BAN_DURATION_OPTIONS,
  DEFAULT_CONTENT_REASONS,
  DISMISS_COOLDOWN_HOURS,
  REPORT_SEVERITY,
  computeCasePriority,
  pickHigherSeverity,
} from './constants.js';

function createServiceError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function getReportNotificationMessage(label, verdict) {
  const typeText = label || '内容';
  if (verdict === 'resolve') {
    return `您举报的${typeText}已被核实处理，感谢您帮助维护社区秩序`;
  }
  if (verdict === 'dismiss') {
    return `您举报的${typeText}暂未发现明显违规，感谢您的关注`;
  }
  return '您的举报已被处理';
}

function formatBanDurationLabel(durationMinutes) {
  if (!durationMinutes || durationMinutes <= 0) return '永久封禁';
  const matched = BAN_DURATION_OPTIONS.find((item) => item.value === durationMinutes);
  if (matched) return matched.label;
  if (durationMinutes % 1440 === 0) {
    return `封禁 ${durationMinutes / 1440} 天`;
  }
  if (durationMinutes % 60 === 0) {
    return `封禁 ${durationMinutes / 60} 小时`;
  }
  return `封禁 ${durationMinutes} 分钟`;
}

/**
 * 平台级举报治理服务（装饰为 fastify.reports）
 *
 * - 统一管理目标适配器注册表（底座 user + 业务模块 + 可选扩展）
 * - 案件聚合（report_cases）+ 举报明细（reports）+ 底座双层取证快照
 * - 事务原子结案、组合联动处置（内容级动作 + 通用用户级处罚）与 RBAC 权限校验
 * - 完整三方通知闭环（批量通知举报人 + 实质处罚匿名通知被举报人 + 待办计数）
 */
export class ReportService {
  constructor(fastify) {
    this.fastify = fastify;
    /** @type {Map<string, object>} */
    this.targets = new Map();
  }

  // ============ 适配器注册表 ============

  registerTarget(type, handler) {
    if (!type || typeof type !== 'string') {
      throw new TypeError('[举报] registerTarget 需要有效的 type');
    }
    const normalizedReasons =
      Array.isArray(handler.reasons) && handler.reasons.length > 0
        ? handler.reasons
        : DEFAULT_CONTENT_REASONS;

    const entry = {
      type,
      label: handler.label || type,
      badgeVariant: handler.badgeVariant || 'secondary',
      viewPermission: handler.viewPermission || null,
      reasons: normalizedReasons,
      resolveTarget: handler.resolveTarget,
      captureTargetSnapshot: handler.captureTargetSnapshot,
      captureEvidenceSnapshot: handler.captureEvidenceSnapshot || null,
      batchGetLiveStatus: handler.batchGetLiveStatus || null,
      getPermissionContext: handler.getPermissionContext || null,
      actions: Array.isArray(handler.actions) ? handler.actions : [],
      getNotificationMeta: handler.getNotificationMeta || null,
      buildNotificationLink: handler.buildNotificationLink || null,
    };

    this.targets.set(type, entry);
    this.fastify.log.debug(`[举报] 已注册举报目标适配器: ${type} (${entry.label})`);
    return this;
  }

  hasTarget(type) {
    return this.targets.has(type);
  }

  getTarget(type) {
    return this.targets.get(type) || null;
  }

  listTargetTypes() {
    return Array.from(this.targets.keys());
  }

  listTargets() {
    return Array.from(this.targets.values());
  }

  /**
   * 汇总所有已注册目标的原因分类字典（去重，供后台筛选与展示）
   */
  getAllReasonCategories() {
    const map = new Map();
    for (const reason of DEFAULT_CONTENT_REASONS) {
      map.set(reason.key, {
        key: reason.key,
        label: reason.label,
        severity: reason.severity || REPORT_SEVERITY.LOW,
      });
    }
    for (const target of this.targets.values()) {
      for (const reason of target.reasons) {
        if (!map.has(reason.key)) {
          map.set(reason.key, {
            key: reason.key,
            label: reason.label,
            severity: reason.severity || REPORT_SEVERITY.LOW,
          });
        }
      }
    }
    return Array.from(map.values());
  }

  /**
   * 用户端举报弹窗元数据（零硬编码）
   */
  getPublicMeta() {
    const targets = {};
    for (const target of this.targets.values()) {
      targets[target.type] = {
        type: target.type,
        label: target.label,
        badgeVariant: target.badgeVariant,
        reasons: target.reasons.map((r) => ({
          key: r.key,
          label: r.label,
          defaultReason: r.defaultReason || '',
          severity: r.severity || REPORT_SEVERITY.LOW,
          requireDetail: Boolean(r.requireDetail),
        })),
      };
    }
    return {
      targets,
      defaultReasons: DEFAULT_CONTENT_REASONS,
    };
  }

  /**
   * 计算当前请求用户有权查看的举报目标类型集合（无适配器声明 viewPermission 时快路径直接返回）
   */
  async getVisibleTargetTypes(request) {
    const allTargets = this.listTargets();
    if (!allTargets.some((t) => t.viewPermission)) {
      return allTargets.map((t) => t.type);
    }

    const visible = [];
    for (const target of allTargets) {
      if (!target.viewPermission || (await this.fastify.permission.can(request, target.viewPermission))) {
        visible.push(target.type);
      }
    }
    return visible;
  }

  async assertCanViewTargetType(request, reportType) {
    const target = this.getTarget(reportType);
    if (!target?.viewPermission) return;
    const allowed = await this.fastify.permission.can(request, target.viewPermission);
    if (!allowed) {
      throw createServiceError(403, '无权查看此类型的举报案件', 'NO_PERMISSION');
    }
  }

  async resolvePermissionContext(adapter, caseRow) {
    if (typeof adapter?.getPermissionContext !== 'function') {
      return {};
    }
    try {
      const ctx = await adapter.getPermissionContext(caseRow);
      return ctx && typeof ctx === 'object' ? ctx : {};
    } catch (err) {
      this.fastify.log.warn(err, `[举报] 解析目标权限上下文失败 (${caseRow.reportType}#${caseRow.targetId})`);
      return {};
    }
  }

  // ============ 提交举报（建案 / 归并）============

  async createReport({ reportType, targetId, reporterId, reasonCategory, reason }) {
    const target = this.getTarget(reportType);
    if (!target) {
      throw createServiceError(400, `不支持的举报类型: ${reportType}`);
    }

    const resolved = await target.resolveTarget(targetId, { reporterId });
    if (!resolved?.exists) {
      throw createServiceError(404, resolved?.rejectReason || '举报目标不存在或已被删除');
    }

    const targetUserId = resolved.targetUserId ?? null;
    if (targetUserId && targetUserId === reporterId) {
      throw createServiceError(400, '不能举报自己或自己发布的内容');
    }

    // 校验并规范化举报原因分类
    const normalizedCategoryKey =
      typeof reasonCategory === 'string' && reasonCategory.trim()
        ? reasonCategory.trim()
        : 'other';
    const matchedReason =
      target.reasons.find((r) => r.key === normalizedCategoryKey) ||
      target.reasons.find((r) => r.key === 'other') ||
      target.reasons[0];

    const finalCategory = matchedReason?.key || 'other';
    const severity = matchedReason?.severity || REPORT_SEVERITY.LOW;

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    let finalReason = trimmedReason;
    if (!finalReason && matchedReason && !matchedReason.requireDetail && matchedReason.defaultReason) {
      finalReason = matchedReason.defaultReason;
    }

    if (matchedReason?.requireDetail && finalReason.length < 10) {
      throw createServiceError(400, '请详细说明举报原因（至少 10 个字符）');
    }
    if (finalReason.length < 2) {
      throw createServiceError(400, '请提供有效的举报原因');
    }
    if (finalReason.length > 500) {
      throw createServiceError(400, '举报原因不能超过 500 个字符');
    }

    // 驳回冷却期校验：同用户对同目标最近一次举报所在案件被驳回未满 24 小时，拒绝重复提交
    const cooldownSince = new Date(Date.now() - DISMISS_COOLDOWN_HOURS * 60 * 60 * 1000);
    const [recentDismissed] = await db
      .select({ caseId: reportCases.id })
      .from(reports)
      .innerJoin(reportCases, eq(reports.caseId, reportCases.id))
      .where(
        and(
          eq(reports.reportType, reportType),
          eq(reports.targetId, targetId),
          eq(reports.reporterId, reporterId),
          eq(reportCases.status, 'dismissed'),
          gt(reportCases.resolvedAt, cooldownSince)
        )
      )
      .orderBy(desc(reportCases.resolvedAt))
      .limit(1);

    if (recentDismissed) {
      throw createServiceError(
        400,
        `您此前对该内容的举报已被驳回，请在 ${DISMISS_COOLDOWN_HOURS} 小时后再试`
      );
    }

    // 1. 先采集可选的举报人视角取证快照（如站内信上下文），供目标快照直接复用避免双查
    let evidenceSnapshot = null;
    if (typeof target.captureEvidenceSnapshot === 'function') {
      try {
        evidenceSnapshot = await target.captureEvidenceSnapshot(targetId, { reporterId });
      } catch (err) {
        this.fastify.log.error(err, `[举报] 采集证据快照失败 (${reportType}#${targetId})`);
      }
    }

    // 2. 若当前尚无活跃案件，提前采集公共目标快照
    let preCapturedTargetSnapshot = null;
    const [existingPendingPreview] = await db
      .select({ id: reportCases.id })
      .from(reportCases)
      .where(
        and(
          eq(reportCases.reportType, reportType),
          eq(reportCases.targetId, targetId),
          eq(reportCases.status, 'pending')
        )
      )
      .limit(1);

    if (!existingPendingPreview && typeof target.captureTargetSnapshot === 'function') {
      try {
        preCapturedTargetSnapshot = await target.captureTargetSnapshot(targetId, {
          reporterId,
          evidenceSnapshot,
        });
      } catch (err) {
        this.fastify.log.error(err, `[举报] 采集目标快照失败 (${reportType}#${targetId})`);
      }
    }

    const now = new Date();
    let result = null;

    // 事务内行锁并发安全建案或归并（遇到活跃案件唯一索引冲突自动重试 1 次）
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        result = await db.transaction(async (tx) => {
          const [activeCase] = await tx
            .select()
            .from(reportCases)
            .where(
              and(
                eq(reportCases.reportType, reportType),
                eq(reportCases.targetId, targetId),
                eq(reportCases.status, 'pending')
              )
            )
            .for('update')
            .limit(1);

          if (activeCase) {
            const [dup] = await tx
              .select({ id: reports.id })
              .from(reports)
              .where(and(eq(reports.caseId, activeCase.id), eq(reports.reporterId, reporterId)))
              .limit(1);

            if (dup) {
              throw createServiceError(400, '您已经举报过此内容，请等待处理');
            }

            const [newReport] = await tx
              .insert(reports)
              .values({
                caseId: activeCase.id,
                reportType,
                targetId,
                reporterId,
                reasonCategory: finalCategory,
                reason: finalReason,
                evidenceSnapshot,
              })
              .returning();

            const nextCount = (activeCase.reportCount || 1) + 1;
            const nextSeverity = pickHigherSeverity(activeCase.maxSeverity, severity);
            const nextPriority = computeCasePriority(nextSeverity, nextCount);
            const prevSummary =
              activeCase.reasonSummary && typeof activeCase.reasonSummary === 'object'
                ? { ...activeCase.reasonSummary }
                : {};
            prevSummary[finalCategory] = (Number(prevSummary[finalCategory]) || 0) + 1;

            const [updatedCase] = await tx
              .update(reportCases)
              .set({
                reportCount: nextCount,
                maxSeverity: nextSeverity,
                priority: nextPriority,
                reasonSummary: prevSummary,
                latestReportedAt: now,
                targetUserId: activeCase.targetUserId ?? targetUserId,
                targetSnapshot: activeCase.targetSnapshot || preCapturedTargetSnapshot || null,
              })
              .where(eq(reportCases.id, activeCase.id))
              .returning();

            return { report: newReport, reportCase: updatedCase, isNewCase: false };
          }

          let targetSnapshot = preCapturedTargetSnapshot;
          if (!targetSnapshot && typeof target.captureTargetSnapshot === 'function') {
            try {
              targetSnapshot = await target.captureTargetSnapshot(targetId, {
                reporterId,
                evidenceSnapshot,
              });
            } catch (err) {
              this.fastify.log.error(err, `[举报] 建案采集目标快照失败 (${reportType}#${targetId})`);
            }
          }

          const priority = computeCasePriority(severity, 1);
          const [createdCase] = await tx
            .insert(reportCases)
            .values({
              reportType,
              targetId,
              targetUserId,
              status: 'pending',
              reportCount: 1,
              priority,
              maxSeverity: severity,
              reasonSummary: { [finalCategory]: 1 },
              targetSnapshot,
              latestReportedAt: now,
            })
            .returning();

          const [newReport] = await tx
            .insert(reports)
            .values({
              caseId: createdCase.id,
              reportType,
              targetId,
              reporterId,
              reasonCategory: finalCategory,
              reason: finalReason,
              evidenceSnapshot,
            })
            .returning();

          return { report: newReport, reportCase: createdCase, isNewCase: true };
        });
        break;
      } catch (err) {
        const pgCode = err?.code || err?.cause?.code;
        const constraint = err?.constraint || err?.cause?.constraint;
        if (pgCode === '23505' && constraint === 'reports_case_reporter_uidx') {
          throw createServiceError(400, '您已经举报过此内容，请等待处理');
        }
        if (pgCode === '23505' && constraint === 'report_cases_active_target_uidx' && attempt === 0) {
          continue;
        }
        throw err;
      }
    }

    this.fastify.eventBus?.emit(EVENTS.REPORT_CREATED, {
      id: result.report.id,
      caseId: result.reportCase.id,
      reportType: result.report.reportType,
      targetId: result.report.targetId,
      targetUserId: result.reportCase.targetUserId,
      reporterId: result.report.reporterId,
      reasonCategory: result.report.reasonCategory,
      severity,
      reportCount: result.reportCase.reportCount,
      reason: result.report.reason,
      createdAt: result.report.createdAt,
    });

    return result;
  }

  // ============ 统计与概览 ============

  async getPendingCount() {
    const [{ total }] = await db
      .select({ total: count() })
      .from(reportCases)
      .where(eq(reportCases.status, 'pending'));
    return Number(total) || 0;
  }

  async getStat(request) {
    const visibleTypes = await this.getVisibleTargetTypes(request);
    if (visibleTypes.length === 0) {
      return {
        pendingTotal: 0,
        byType: {},
        byStatus: { pending: 0, resolved: 0, dismissed: 0 },
        types: [],
        reasonCategories: this.getAllReasonCategories(),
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
      const target = this.getTarget(type);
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
      reasonCategories: this.getAllReasonCategories(),
    };
  }

  // ============ 案件列表（批量状态解析，零 N+1）============

  async listCases(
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
    const visibleTypes = await this.getVisibleTargetTypes(request);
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
          targetUsername: targetUsers.username,
          targetName: targetUsers.name,
          targetAvatar: targetUsers.avatar,
          targetIsBanned: targetUsers.isBanned,
          targetBannedUntil: targetUsers.bannedUntil,
          resolverUsername: resolverUsers.username,
          resolverName: resolverUsers.name,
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
        const adapter = this.getTarget(type);
        if (typeof adapter?.batchGetLiveStatus !== 'function') return;
        try {
          const map = await adapter.batchGetLiveStatus(Array.from(idSet));
          liveStatusByType.set(type, map);
        } catch (err) {
          this.fastify.log.error(err, `[举报] 批量获取 ${type} 存活状态失败`);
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
      const adapter = this.getTarget(row.reportType);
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

  // ============ 案件详情 + 权限化处置清单 ============

  async getAvailableActionsForCase(request, caseRow, targetUserRow) {
    const adapter = this.getTarget(caseRow.reportType);
    const permContext = await this.resolvePermissionContext(adapter, caseRow);
    const targetActions = [];

    if (adapter && Array.isArray(adapter.actions)) {
      for (const action of adapter.actions) {
        const perm = action.permission || 'dashboard.reports';
        const allowed = await this.fastify.permission.can(request, perm, permContext);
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
      userActions.push({
        key: 'warn_user',
        label: '发送违规警告',
        description: '向被举报用户发送匿名违规警告通知（不泄露举报人）',
        variant: 'outline',
      });

      const canBanPerm = await this.fastify.permission.can(request, 'dashboard.users');
      if (canBanPerm && !isUserEffectivelyBanned(targetUserRow)) {
        const manageCheck = await checkCanManageUser(request.user.id, targetUserRow);
        if (manageCheck.allowed) {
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

  async getCaseDetail(request, caseId) {
    const resolverUsers = alias(users, 'resolverUsers');

    const [caseRow] = await db
      .select({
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
      })
      .from(reportCases)
      .leftJoin(resolverUsers, eq(reportCases.resolvedBy, resolverUsers.id))
      .where(eq(reportCases.id, caseId))
      .limit(1);

    if (!caseRow) {
      throw createServiceError(404, '举报案件不存在');
    }

    await this.assertCanViewTargetType(request, caseRow.reportType);

    const adapter = this.getTarget(caseRow.reportType);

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

    const availableActions = await this.getAvailableActionsForCase(
      request,
      caseRow,
      targetUserRow
    );

    const reasonLabelMap = new Map();
    for (const r of this.getAllReasonCategories()) {
      reasonLabelMap.set(r.key, r.label);
    }

    return {
      ...caseRow,
      reportTypeLabel: adapter?.label || caseRow.reportType,
      badgeVariant: adapter?.badgeVariant || 'secondary',
      liveStatus: liveStatusMap.get(caseRow.targetId) || null,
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

  // ============ 结案与组合处置（事务原子执行）============

  async resolveCase(
    request,
    caseId,
    { verdict, targetAction = null, userAction = null, banDuration = null, note = '' } = {}
  ) {
    if (!['resolve', 'dismiss'].includes(verdict)) {
      throw createServiceError(400, '无效的结案类型');
    }

    const [casePreview] = await db
      .select()
      .from(reportCases)
      .where(eq(reportCases.id, caseId))
      .limit(1);

    if (!casePreview) {
      throw createServiceError(404, '举报案件不存在');
    }

    await this.assertCanViewTargetType(request, casePreview.reportType);

    if (casePreview.status !== 'pending') {
      throw createServiceError(400, '该举报案件已结案，如需修改请先重新打开');
    }

    const adapter = this.getTarget(casePreview.reportType);
    const trimmedNote = typeof note === 'string' ? note.trim() : '';

    // 执行前集中校验所有请求的动作权限（含版块等目标上下文），避免进入事务后半途拒权
    let targetActionDef = null;
    if (verdict === 'resolve' && targetAction) {
      targetActionDef = adapter?.actions?.find((a) => a.key === targetAction) || null;
      if (!targetActionDef) {
        throw createServiceError(400, `不支持的目标处置动作: ${targetAction}`);
      }
      const perm = targetActionDef.permission || 'dashboard.reports';
      const permContext = await this.resolvePermissionContext(adapter, casePreview);
      await this.fastify.permission.check(request, perm, permContext);
    }

    let targetUserRow = null;
    if (verdict === 'resolve' && userAction) {
      if (!['warn_user', 'ban_user'].includes(userAction)) {
        throw createServiceError(400, `不支持的用户处罚动作: ${userAction}`);
      }
      if (!casePreview.targetUserId) {
        throw createServiceError(400, '该案件未关联具体用户，无法执行用户级处罚');
      }
      const [u] = await db
        .select()
        .from(users)
        .where(eq(users.id, casePreview.targetUserId))
        .limit(1);
      if (!u || u.isDeleted) {
        throw createServiceError(404, '被举报用户不存在或已注销');
      }
      targetUserRow = u;

      if (userAction === 'ban_user') {
        await this.fastify.permission.check(request, 'dashboard.users');
        const manageCheck = await checkCanManageUser(request.user.id, targetUserRow);
        if (!manageCheck.allowed) {
          throw createServiceError(403, getManageUserError('ban', manageCheck.code));
        }
      }
    }

    const now = new Date();
    const nextStatus = verdict === 'resolve' ? 'resolved' : 'dismissed';
    const executedActions = [];
    const targetUserNotices = [];
    const afterCommitHooks = [];
    let banCommitInfo = null;

    // 同一事务内加行锁原子执行：锁定案件 → 执行内容/用户写库 → 更新案件状态
    const { updatedCase, lockedCase } = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(reportCases)
        .where(eq(reportCases.id, caseId))
        .for('update')
        .limit(1);

      if (!locked) {
        throw createServiceError(404, '举报案件不存在');
      }
      if (locked.status !== 'pending') {
        throw createServiceError(400, '该举报案件已被其他管理员处理');
      }

      if (targetActionDef) {
        const actionResult = await targetActionDef.execute({
          targetId: locked.targetId,
          caseRow: locked,
          moderator: request.user,
          ip: request.ip,
          fastify: this.fastify,
          tx,
        });

        if (typeof actionResult?.afterCommit === 'function') {
          afterCommitHooks.push(actionResult.afterCommit);
        }

        executedActions.push({
          scope: 'target',
          key: targetActionDef.key,
          label: targetActionDef.label,
          summary: actionResult?.summary || targetActionDef.label,
          executedAt: now.toISOString(),
        });

        if (targetActionDef.notifiesTargetUser) {
          targetUserNotices.push(
            actionResult?.targetUserMessage ||
              targetActionDef.targetUserMessage ||
              `您相关的${adapter?.label || '内容'}因违反社区规范已被处理（${targetActionDef.label}）`
          );
        }
      }

      if (verdict === 'resolve' && userAction === 'warn_user' && targetUserRow) {
        executedActions.push({
          scope: 'user',
          key: 'warn_user',
          label: '发送违规警告',
          summary: `已向 @${targetUserRow.username} 发送违规警告`,
          executedAt: now.toISOString(),
        });
        targetUserNotices.push('管理员因核实到您的违规行为向您发出一次警告，请遵守社区规范');
      }

      if (verdict === 'resolve' && userAction === 'ban_user' && targetUserRow) {
        // 对外封禁说明严格与内部审计备注（resolverNote）隔离，防止泄露内部信息
        const publicBanReason = '因违规内容或行为经核实违反社区规范，账号已被封禁';
        const banResult = await applyUserBanDb(tx, {
          userId: targetUserRow.id,
          moderatorId: request.user.id,
          duration: banDuration,
          publicReason: publicBanReason,
        });
        banCommitInfo = {
          ...banResult,
          publicReason: publicBanReason,
          auditReason: trimmedNote || `因举报案件 #${locked.id} 核实封禁`,
        };

        const durationLabel = formatBanDurationLabel(banResult.duration);
        executedActions.push({
          scope: 'user',
          key: 'ban_user',
          label: durationLabel,
          params: { duration: banResult.duration },
          summary: `已对 @${targetUserRow.username} 执行${durationLabel}`,
          executedAt: now.toISOString(),
        });
        targetUserNotices.push(`您的账号因违反社区规范已被执行${durationLabel}`);
      }

      if (verdict === 'resolve' && executedActions.length === 0) {
        executedActions.push({
          scope: 'case',
          key: 'mark_resolved',
          label: '仅标记已处理',
          summary: '已核实并标记结案',
          executedAt: now.toISOString(),
        });
      }

      const [updated] = await tx
        .update(reportCases)
        .set({
          status: nextStatus,
          resolvedBy: request.user.id,
          resolvedAt: now,
          resolutionActions: executedActions,
          resolverNote: trimmedNote || null,
        })
        .where(and(eq(reportCases.id, caseId), eq(reportCases.status, 'pending')))
        .returning();

      if (!updated) {
        throw createServiceError(400, '该举报案件已被其他管理员处理');
      }

      return { updatedCase: updated, lockedCase: locked };
    });

    // 事务提交后执行外部副作用（缓存失效 / SSE 广播 / 审计日志 / 三方通知 / 事件）
    for (const hook of afterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        this.fastify.log.error(err, `[举报] 案件 #${caseId} 动作后置副作用执行失败`);
      }
    }

    if (verdict === 'resolve' && userAction === 'warn_user' && targetUserRow) {
      await this.fastify.oplog.add({
        action: OPLOG_ACTIONS.WARN,
        targetType: 'user',
        targetId: targetUserRow.id,
        moderatorId: request.user.id,
        reason: trimmedNote || `因举报案件 #${lockedCase.id} 触发违规警告`,
        metadata: { caseId: lockedCase.id, reportType: lockedCase.reportType },
        ip: request.ip,
        targetLabel: targetUserRow.username,
      });
    }

    if (banCommitInfo?.user) {
      await finalizeUserBanEffects(this.fastify, {
        user: banCommitInfo.user,
        moderatorId: request.user.id,
        duration: banCommitInfo.duration,
        bannedUntil: banCommitInfo.bannedUntil,
        auditReason: banCommitInfo.auditReason,
        publicReason: banCommitInfo.publicReason,
        ip: request.ip,
        metadata: { caseId: lockedCase.id },
      });
    }

    await this.fastify.oplog.add({
      action: verdict === 'resolve' ? OPLOG_ACTIONS.REPORT_RESOLVE : OPLOG_ACTIONS.REPORT_DISMISS,
      targetType: 'report',
      targetId: lockedCase.id,
      moderatorId: request.user.id,
      reason: trimmedNote || null,
      previousStatus: 'pending',
      newStatus: nextStatus,
      metadata: {
        caseId: lockedCase.id,
        reportType: lockedCase.reportType,
        targetId: lockedCase.targetId,
        targetUserId: lockedCase.targetUserId,
        reportCount: lockedCase.reportCount,
        resolutionActions: executedActions.map((a) => a.key),
      },
      ip: request.ip,
      targetLabel: `案件#${lockedCase.id} (${lockedCase.reportType}#${lockedCase.targetId})`,
    });

    // 批量通知全部举报人（标准结论文案，不泄露内部备注）
    const reporterRows = await db
      .select({ reporterId: reports.reporterId })
      .from(reports)
      .where(eq(reports.caseId, caseId));
    const uniqueReporterIds = [...new Set(reporterRows.map((r) => r.reporterId))];

    const extraMeta = adapter?.getNotificationMeta
      ? await adapter.getNotificationMeta(lockedCase.targetSnapshot, lockedCase)
      : {};
    const notificationMeta = {
      caseId: lockedCase.id,
      reportType: lockedCase.reportType,
      targetId: lockedCase.targetId,
      ...extraMeta,
    };
    const reporterMessage = getReportNotificationMessage(adapter?.label, verdict);
    const notifType = verdict === 'resolve' ? 'report_resolved' : 'report_dismissed';

    await Promise.all(
      uniqueReporterIds.map(async (uid) => {
        try {
          await this.fastify.notification.send({
            userId: uid,
            type: notifType,
            triggeredByUserId: request.user.id,
            targetType: 'report',
            targetId: lockedCase.id,
            actionUrl: extraMeta?.actionUrl || null,
            message: reporterMessage,
            metadata: notificationMeta,
          });
        } catch (err) {
          this.fastify.log.error(err, `[举报] 通知举报人 #${uid} 失败`);
        }
      })
    );

    // 产生实质处罚或警告时，匿名告知被举报人（绝不泄露举报人信息）
    if (verdict === 'resolve' && lockedCase.targetUserId && targetUserNotices.length > 0) {
      try {
        await this.fastify.notification.send({
          userId: lockedCase.targetUserId,
          type: 'report_action_taken',
          triggeredByUserId: null,
          targetType: 'report',
          targetId: lockedCase.id,
          actionUrl: null,
          message: targetUserNotices.join('；'),
          metadata: {
            reportType: lockedCase.reportType,
            actions: executedActions.map((a) => a.label),
          },
        });
      } catch (err) {
        this.fastify.log.error(
          err,
          `[举报] 匿名通知被举报人 #${lockedCase.targetUserId} 失败`
        );
      }
    }

    this.fastify.eventBus?.emit(EVENTS.REPORT_CASE_RESOLVED, {
      caseId: updatedCase.id,
      reportType: updatedCase.reportType,
      targetId: updatedCase.targetId,
      targetUserId: updatedCase.targetUserId,
      verdict,
      resolvedBy: request.user.id,
      resolutionActions: executedActions,
      resolvedAt: now.toISOString(),
    });

    return {
      message: verdict === 'resolve' ? '举报案件已处理' : '举报案件已驳回',
      reportCase: updatedCase,
      notifiedReporters: uniqueReporterIds.length,
    };
  }

  // ============ 重开已结案件（原子状态更新 + 并发唯一索引保护）============

  async reopenCase(request, caseId, { note = '' } = {}) {
    const [caseRow] = await db
      .select()
      .from(reportCases)
      .where(eq(reportCases.id, caseId))
      .limit(1);

    if (!caseRow) {
      throw createServiceError(404, '举报案件不存在');
    }

    await this.assertCanViewTargetType(request, caseRow.reportType);

    if (caseRow.status === 'pending') {
      throw createServiceError(400, '该案件当前处于待处理状态，无需重开');
    }

    const trimmedNote = typeof note === 'string' ? note.trim() : '';
    const mergedNote = trimmedNote
      ? [caseRow.resolverNote, `[重开说明] ${trimmedNote}`].filter(Boolean).join('\n')
      : caseRow.resolverNote;

    let updatedCase = null;
    try {
      const [updated] = await db
        .update(reportCases)
        .set({
          status: 'pending',
          resolvedBy: null,
          resolvedAt: null,
          resolverNote: mergedNote,
          reopenedCount: sql`${reportCases.reopenedCount} + 1`,
        })
        .where(and(eq(reportCases.id, caseId), ne(reportCases.status, 'pending')))
        .returning();

      updatedCase = updated || null;
    } catch (err) {
      const pgCode = err?.code || err?.cause?.code;
      const constraint = err?.constraint || err?.cause?.constraint;
      if (pgCode === '23505' && constraint === 'report_cases_active_target_uidx') {
        throw createServiceError(
          409,
          '该目标已存在另一条待处理案件，无法重开当前历史案件'
        );
      }
      throw err;
    }

    if (!updatedCase) {
      throw createServiceError(400, '该案件当前处于待处理状态，无需重开');
    }

    await this.fastify.oplog.add({
      action: OPLOG_ACTIONS.REPORT_REOPEN,
      targetType: 'report',
      targetId: caseRow.id,
      moderatorId: request.user.id,
      reason: trimmedNote || null,
      previousStatus: caseRow.status,
      newStatus: 'pending',
      metadata: {
        caseId: caseRow.id,
        reportType: caseRow.reportType,
        targetId: caseRow.targetId,
      },
      ip: request.ip,
      targetLabel: `案件#${caseRow.id} (${caseRow.reportType}#${caseRow.targetId})`,
    });

    return {
      message: '案件已重新打开',
      reportCase: updatedCase,
    };
  }
}
