/**
 * 平台级举报治理服务（装饰为 fastify.reports）
 *
 * 负责适配器注册表、权限/元数据、举报提交建案归并、事务原子结案与组合处置、重开案件、三方通知及举报人硬删除清理；
 * 列表、统计与详情读路径委托至 reportQueryService.js。
 */
import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';
import db from '../../db/index.js';
import { reportCases, reports, users } from '../../db/schema.js';
import {
  applyUserBanGuardedInTx,
  checkCanManageUser,
  finalizeUserBanEffects,
  formatBanDurationLabel,
  getManageUserError,
  hasActiveAdminRole,
  hasOtherActiveAdmin,
  validateBanDuration,
} from '../user/index.js';
import { createServiceError } from '../../utils/http-helpers.js';
import { EVENTS } from '../../constants/events.js';
import { OPLOG_ACTIONS } from '../../constants/oplog.js';
import {
  DEFAULT_CONTENT_REASONS,
  DISMISS_COOLDOWN_HOURS,
  REPORT_SEVERITY,
  computeCasePriority,
  pickHigherSeverity,
} from './constants.js';
import {
  getCaseDetail as queryCaseDetail,
  getPendingCount as queryPendingCount,
  getStat as queryStat,
  listCases as queryListCases,
} from './reportQueryService.js';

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

export class ReportService {
  constructor(fastify) {
    this.fastify = fastify;
    /** @type {Map<string, object>} */
    this.targets = new Map();
  }

  // ============ 适配器注册表、元数据汇总与权限可见性 ============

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

  resolveReasonSeverity(reportType, reasonCategory) {
    const target = this.getTarget(reportType);
    const matched =
      target?.reasons?.find((r) => r.key === reasonCategory) ||
      DEFAULT_CONTENT_REASONS.find((r) => r.key === reasonCategory);
    return matched?.severity || REPORT_SEVERITY.LOW;
  }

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
      this.fastify.log.warn(
        err,
        `[举报] 解析目标权限上下文失败 (${caseRow.reportType}#${caseRow.targetId})`
      );
      return {};
    }
  }

  /**
   * 校验自身举报案件操作权限：
   * - 默认禁止处理/驳回针对自己的举报案件；
   * - 仅在站点不存在其他有效管理员时，允许唯一管理员执行「驳回」兜底，防止单管理员站点恶意举报成为不可关闭死锁。
   */
  async assertNotSelfCaseOrSoleAdminDismiss(request, targetUserId, verdict = null) {
    if (!targetUserId || targetUserId !== request.user.id) {
      return;
    }
    if (
      verdict === 'dismiss' &&
      (await hasActiveAdminRole(request.user.id)) &&
      !(await hasOtherActiveAdmin(request.user.id))
    ) {
      return;
    }
    throw createServiceError(403, '不能处理或驳回针对自己的举报案件', 'SELF_MODERATION_FORBIDDEN');
  }

  // ============ 读路径（委托 reportQueryService）============

  getPendingCount() {
    return queryPendingCount();
  }

  getStat(request) {
    return queryStat(this, request);
  }

  listCases(request, filters) {
    return queryListCases(this, request, filters);
  }

  getCaseDetail(request, caseId) {
    return queryCaseDetail(this, request, caseId);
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

    // 预检同目标活跃案件，阻止被举报人将反向举报归并到以自己为被举报人的案件中
    const [existingPendingPreview] = await db
      .select({ id: reportCases.id, targetUserId: reportCases.targetUserId })
      .from(reportCases)
      .where(
        and(
          eq(reportCases.reportType, reportType),
          eq(reportCases.targetId, targetId),
          eq(reportCases.status, 'pending')
        )
      )
      .limit(1);

    if (existingPendingPreview?.targetUserId && existingPendingPreview.targetUserId === reporterId) {
      throw createServiceError(
        409,
        '该目标已有涉及您的待处理举报案件，暂无法发起反向举报，请等待管理员核实处理',
        'COUNTER_REPORT_CONFLICT'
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
            if (activeCase.targetUserId && activeCase.targetUserId === reporterId) {
              throw createServiceError(
                409,
                '该目标已有涉及您的待处理举报案件，暂无法发起反向举报，请等待管理员核实处理',
                'COUNTER_REPORT_CONFLICT'
              );
            }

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

    await this.assertNotSelfCaseOrSoleAdminDismiss(request, casePreview.targetUserId, verdict);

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
    let validatedBanDuration = null;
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

      if (userAction === 'warn_user') {
        const manageCheck = await checkCanManageUser(request.user.id, targetUserRow);
        if (!manageCheck.allowed) {
          throw createServiceError(403, getManageUserError('warn', manageCheck.code));
        }
      }

      if (userAction === 'ban_user') {
        await this.fastify.permission.check(request, 'dashboard.users');
        const manageCheck = await checkCanManageUser(request.user.id, targetUserRow);
        if (!manageCheck.allowed) {
          throw createServiceError(403, getManageUserError('ban', manageCheck.code));
        }
        validatedBanDuration = validateBanDuration(banDuration);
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
      await this.assertNotSelfCaseOrSoleAdminDismiss(request, locked.targetUserId, verdict);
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

        const wasSkipped = Boolean(actionResult?.skipped);
        executedActions.push({
          scope: 'target',
          key: targetActionDef.key,
          label: targetActionDef.label,
          summary: actionResult?.summary || targetActionDef.label,
          ...(wasSkipped ? { skipped: true } : {}),
          executedAt: now.toISOString(),
        });

        if (!wasSkipped && targetActionDef.notifiesTargetUser) {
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
        const banResult = await applyUserBanGuardedInTx(tx, {
          userId: targetUserRow.id,
          moderatorId: request.user.id,
          duration: validatedBanDuration,
          publicReason: publicBanReason,
          now,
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

      // 重开后再次结案时保留历史处置记录与审计备注，避免抹除先前审计轨迹
      const isReopened = (locked.reopenedCount || 0) > 0;
      const prevActions = Array.isArray(locked.resolutionActions) ? locked.resolutionActions : [];
      const mergedResolutionActions =
        isReopened && prevActions.length > 0
          ? [...prevActions, ...executedActions]
          : executedActions;

      let mergedResolverNote = locked.resolverNote || null;
      if (trimmedNote) {
        if (isReopened && locked.resolverNote) {
          mergedResolverNote = `${locked.resolverNote}\n[第 ${(locked.reopenedCount || 0) + 1} 次结案] ${trimmedNote}`;
        } else {
          mergedResolverNote = trimmedNote;
        }
      } else if (!isReopened) {
        mergedResolverNote = null;
      }

      const [updated] = await tx
        .update(reportCases)
        .set({
          status: nextStatus,
          resolvedBy: request.user.id,
          resolvedAt: now,
          resolutionActions: mergedResolutionActions,
          resolverNote: mergedResolverNote,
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
    const targetDeleted = executedActions.some(
      (a) => !a.skipped && (a.key === 'delete_topic' || a.key === 'delete_post')
    );
    const notificationMeta = {
      caseId: lockedCase.id,
      reportType: lockedCase.reportType,
      targetId: lockedCase.targetId,
      ...extraMeta,
      ...(targetDeleted ? { actionUrl: null } : {}),
    };
    const reporterMessage = getReportNotificationMessage(adapter?.label, verdict);
    const notifType = verdict === 'resolve' ? 'report_resolved' : 'report_dismissed';

    await Promise.all(
      uniqueReporterIds.map(async (uid) => {
        try {
          await this.fastify.notification.send({
            userId: uid,
            type: notifType,
            triggeredByUserId: null,
            targetType: 'report',
            targetId: lockedCase.id,
            actionUrl: targetDeleted ? null : extraMeta?.actionUrl || null,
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
            actions: executedActions.filter((a) => !a.skipped).map((a) => a.label),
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

    if (caseRow.targetUserId && caseRow.targetUserId === request.user.id) {
      throw createServiceError(403, '不能重开针对自己的举报案件', 'SELF_MODERATION_FORBIDDEN');
    }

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

  // ============ 举报人硬删除后的案件聚合指标重算 ============

  /**
   * 采集某举报人关联的全部案件 ID（供 userLifecycle.beforeDelete 调用，纯读无副作用）
   * @param {number} reporterId
   * @returns {Promise<number[]>}
   */
  async findCaseIdsByReporter(reporterId) {
    const rows = await db
      .select({ caseId: reports.caseId })
      .from(reports)
      .where(eq(reports.reporterId, reporterId));
    return [...new Set(rows.map((r) => r.caseId))];
  }

  /**
   * 举报人被硬删除且 reports 明细已级联删除后，重算受影响案件的计数/摘要/严重度/优先级，
   * 并将已无任何剩余举报明细的 pending 案件自动驳回关闭。
   * @param {number[]} caseIds
   */
  async recalculateCasesAfterReporterDelete(caseIds) {
    if (!Array.isArray(caseIds) || caseIds.length === 0) return;

    const now = new Date();
    for (const caseId of caseIds) {
      await db.transaction(async (tx) => {
        const [lockedCase] = await tx
          .select()
          .from(reportCases)
          .where(eq(reportCases.id, caseId))
          .for('update')
          .limit(1);

        if (!lockedCase) return;

        const remainingReports = await tx
          .select({
            reasonCategory: reports.reasonCategory,
            createdAt: reports.createdAt,
          })
          .from(reports)
          .where(eq(reports.caseId, caseId));

        if (remainingReports.length === 0) {
          const patch = {
            reportCount: 0,
            reasonSummary: {},
            maxSeverity: REPORT_SEVERITY.LOW,
            priority: 0,
          };
          if (lockedCase.status === 'pending') {
            patch.status = 'dismissed';
            patch.resolvedAt = now;
            patch.resolverNote = [
              lockedCase.resolverNote,
              '[系统自动关闭] 举报人账号已彻底删除，案件已无有效举报明细',
            ]
              .filter(Boolean)
              .join('\n');
          }
          await tx.update(reportCases).set(patch).where(eq(reportCases.id, caseId));
          return;
        }

        const reasonSummary = {};
        let maxSeverity = REPORT_SEVERITY.LOW;
        let latestReportedAt = remainingReports[0].createdAt || lockedCase.latestReportedAt;

        for (const r of remainingReports) {
          const cat = r.reasonCategory || 'other';
          reasonSummary[cat] = (reasonSummary[cat] || 0) + 1;
          const sev = this.resolveReasonSeverity(lockedCase.reportType, cat);
          maxSeverity = pickHigherSeverity(maxSeverity, sev);
          if (r.createdAt && new Date(r.createdAt) > new Date(latestReportedAt)) {
            latestReportedAt = r.createdAt;
          }
        }

        const nextPriority = computeCasePriority(maxSeverity, remainingReports.length);

        await tx
          .update(reportCases)
          .set({
            reportCount: remainingReports.length,
            reasonSummary,
            maxSeverity,
            priority: nextPriority,
            latestReportedAt,
          })
          .where(eq(reportCases.id, caseId));
      });
    }
  }
}
