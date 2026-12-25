/**
 * 平台级通用内容审核服务（装饰为 fastify.moderation）。
 *
 * 负责适配器注册、三层组合决策、并发安全入队/取消、事务行锁审批与批量审批；
 * 查询、分权可见范围汇总与历史记录清理委托至 queryService.js。
 */
import { and, eq, inArray } from 'drizzle-orm';
import db from '../../db/index.js';
import { moderationItems, users } from '../../db/schema.js';
import { EVENTS } from '../../constants/events.js';
import {
  applyUserBanGuardedInTx,
  checkCanManageUser,
  finalizeUserBanEffects,
  formatBanDurationLabel,
  getManageUserError,
  validateBanDuration,
} from '../user/index.js';
import { createServiceError } from '../../utils/http-helpers.js';
import {
  DEFAULT_REJECT_REASONS,
  MAX_BATCH_REVIEW_COUNT,
  MODERATION_ITEM_MODES,
  MODERATION_MODES,
  MODERATION_OPERATIONS,
  MODERATION_STATUSES,
  MODERATION_TRIGGER_SOURCES,
  normalizeSnapshot,
  normalizeTypeMode,
} from './constants.js';
import {
  cleanupExpiredItems as runCleanupExpiredItems,
  getItemDetail as queryItemDetail,
  getPendingCount as queryPendingCount,
  listPending as queryPendingList,
  listQueue as queryQueueList,
  queueStat as queryQueueStat,
  resolveModeratorVisibility,
} from './queryService.js';

const SCREENER_DECISION_RANK = { pass: 0, review: 1, reject: 2 };

export class ModerationService {
  constructor(fastify) {
    this.fastify = fastify;
    /** @type {Map<string, object>} targetType -> adapter */
    this.adapters = new Map();
    /** @type {Map<string, object>} screenerName -> screener */
    this.screeners = new Map();
  }

  // ============ 适配器注册表 ============

  register(adapter) {
    if (!adapter?.type) throw new Error('[内容审核] 适配器缺少 type');
    const defaultMode = normalizeTypeMode(
      adapter.defaultMode,
      adapter.kind === MODERATION_ITEM_MODES.STAGE ? MODERATION_MODES.OFF : MODERATION_MODES.MANUAL
    );

    const normalized = {
      ...adapter,
      label: adapter.label || adapter.type,
      kind: adapter.kind || MODERATION_ITEM_MODES.GATE,
      badgeVariant:
        adapter.badgeVariant ||
        (adapter.kind === MODERATION_ITEM_MODES.STAGE ? 'secondary' : 'default'),
      defaultMode,
      supportsCategoryScope: Boolean(adapter.supportsCategoryScope),
      globalFallbackPermission: adapter.globalFallbackPermission || null,
    };

    this.adapters.set(normalized.type, normalized);
    return this;
  }

  getAdapter(type) {
    return this.adapters.get(type) || null;
  }

  listTypes() {
    return [...this.adapters.keys()];
  }

  listAdapters() {
    return [...this.adapters.values()];
  }

  // ============ 可插拔自动预审扩展点 ============

  registerScreener(name, screener) {
    if (!name || typeof screener?.screen !== 'function') {
      throw new TypeError('[内容审核] registerScreener 需要 name 与 screen 函数');
    }
    this.screeners.set(name, {
      name,
      priority: Number(screener.priority) || 0,
      targetTypes: Array.isArray(screener.targetTypes) ? screener.targetTypes : null,
      failMode: screener.failMode === 'closed' ? 'closed' : 'open',
      screen: screener.screen,
    });
    return this;
  }

  listScreeners() {
    return [...this.screeners.values()].sort((a, b) => b.priority - a.priority);
  }

  async runScreeners(ctx) {
    const ordered = this.listScreeners().filter(
      (s) => !s.targetTypes || s.targetTypes.includes(ctx.targetType)
    );
    if (ordered.length === 0) {
      return { decision: 'pass', signals: [], rejectReason: null };
    }

    let finalDecision = 'pass';
    let rejectReason = null;
    const signals = [];

    for (const screener of ordered) {
      try {
        const res = await screener.screen(ctx);
        if (!res || typeof res !== 'object') continue;
        const decision =
          res.decision === 'reject' || res.decision === 'review' ? res.decision : 'pass';
        if (Array.isArray(res.signals)) {
          for (const sig of res.signals) {
            if (sig && typeof sig === 'object') {
              signals.push({ ...sig, screener: sig.screener || screener.name });
            }
          }
        }
        if (SCREENER_DECISION_RANK[decision] > SCREENER_DECISION_RANK[finalDecision]) {
          finalDecision = decision;
          if (decision === 'reject' && res.reason) rejectReason = res.reason;
        }
        if (finalDecision === 'reject') break;
      } catch (err) {
        this.fastify.log.error(err, `[内容审核] 自动预审器 ${screener.name} 执行失败`);
        if (screener.failMode === 'closed') {
          signals.push({
            code: 'screener_error',
            label: '预审服务异常转人工复核',
            severity: 'medium',
            screener: screener.name,
          });
          if (SCREENER_DECISION_RANK.review > SCREENER_DECISION_RANK[finalDecision]) {
            finalDecision = 'review';
          }
        }
      }
    }

    return { decision: finalDecision, signals, rejectReason };
  }

  // ============ 配置读写 ============

  async getConfig() {
    const raw = await this.fastify.settings.get('moderation_config', null);
    if (!raw || typeof raw !== 'object') return { enabled: false, types: {} };

    const types = {};
    if (raw.types && typeof raw.types === 'object') {
      for (const [key, val] of Object.entries(raw.types)) {
        const adapter = this.getAdapter(key);
        types[key] = normalizeTypeMode(val, adapter?.defaultMode ?? MODERATION_MODES.OFF);
      }
    }
    return { enabled: Boolean(raw.enabled), types };
  }

  async getTypeMode(type) {
    const adapter = this.getAdapter(type);
    if (!adapter) return MODERATION_MODES.OFF;
    const cfg = await this.getConfig();
    if (!cfg.enabled) return MODERATION_MODES.OFF;
    if (Object.prototype.hasOwnProperty.call(cfg.types, type)) {
      return normalizeTypeMode(cfg.types[type], adapter.defaultMode);
    }
    return adapter.defaultMode;
  }

  async isEnabled(type) {
    return (await this.getTypeMode(type)) !== MODERATION_MODES.OFF;
  }

  // ============ 三层组合决策引擎 ============

  async evaluate({
    targetType,
    operation = MODERATION_OPERATIONS.CREATE,
    request = null,
    userId = null,
    context = {},
    content = null,
    media = null,
    meta = null,
  }) {
    const adapter = this.getAdapter(targetType);
    if (!adapter) throw createServiceError(400, `未注册的审核类型: ${targetType}`);

    const typeMode = await this.getTypeMode(targetType);
    if (typeMode === MODERATION_MODES.OFF) {
      return {
        decision: 'approve',
        moderated: false,
        mode: typeMode,
        triggerSource: null,
        riskSignals: null,
        rejectReason: null,
        bypassed: false,
      };
    }

    const effectiveUserId = request?.user?.id ?? userId ?? null;

    // 1. 自动预审管线（若有挂载预审器）
    const screenResult = await this.runScreeners({
      targetType,
      operation,
      userId: effectiveUserId,
      context,
      content,
      media,
      meta,
    });
    const riskSignals = screenResult.signals.length > 0 ? screenResult.signals : null;

    if (screenResult.decision === 'reject') {
      return {
        decision: 'reject',
        moderated: false,
        mode: typeMode,
        triggerSource: MODERATION_TRIGGER_SOURCES.AUTO_SCREENER,
        riskSignals,
        rejectReason: screenResult.rejectReason || '内容未通过安全风控检测，请修改后重试',
        bypassed: false,
      };
    }
    if (screenResult.decision === 'review') {
      return {
        decision: 'review',
        moderated: true,
        mode: typeMode,
        triggerSource: MODERATION_TRIGGER_SOURCES.AUTO_SCREENER,
        riskSignals,
        rejectReason: null,
        bypassed: false,
      };
    }

    // 2. 仅风险触发模式：预审通过即放行
    if (typeMode === MODERATION_MODES.RISK_ONLY) {
      return {
        decision: 'approve',
        moderated: false,
        mode: typeMode,
        triggerSource: null,
        riskSignals: null,
        rejectReason: null,
        bypassed: false,
      };
    }

    // 3. 全量先审模式：校验 RBAC system.bypass_moderation（支持 accountAge / categories / timeRange）
    //    注意：若角色配置的 system.bypass_moderation 带有 categories 条件，则不得泄漏至全局非分类审核类型（!adapter.supportsCategoryScope）
    let bypassed = false;
    if (this.fastify.permission && (request?.user || effectiveUserId)) {
      try {
        if (request?.user?.isAdmin) {
          bypassed = true;
        } else {
          const permCtx = { ...context };
          if (request?.user?.createdAt !== undefined && permCtx.userCreatedAt === undefined) {
            permCtx.userCreatedAt = request.user.createdAt;
          } else if (permCtx.userCreatedAt === undefined && effectiveUserId) {
            const [u] = await db
              .select({ createdAt: users.createdAt })
              .from(users)
              .where(eq(users.id, effectiveUserId))
              .limit(1);
            if (u?.createdAt) permCtx.userCreatedAt = u.createdAt;
          }

          const inspectResult = await this.fastify.permission.inspect(
            effectiveUserId,
            'system.bypass_moderation',
            permCtx
          );

          if (inspectResult.granted) {
            const hasCategoryRestriction = Array.isArray(inspectResult.conditions?.categories);
            if (hasCategoryRestriction && (!adapter.supportsCategoryScope || permCtx.categoryId === undefined)) {
              bypassed = false;
            } else {
              bypassed = true;
            }
          }
        }
      } catch (err) {
        this.fastify.log.warn(err, '[内容审核] 评估 system.bypass_moderation 失败，按需审核降级');
        bypassed = false;
      }
    }

    if (bypassed) {
      return {
        decision: 'approve',
        moderated: false,
        mode: typeMode,
        triggerSource: null,
        riskSignals: null,
        rejectReason: null,
        bypassed: true,
      };
    }

    return {
      decision: 'review',
      moderated: true,
      mode: typeMode,
      triggerSource:
        operation === MODERATION_OPERATIONS.RESUBMIT
          ? MODERATION_TRIGGER_SOURCES.RESUBMIT
          : MODERATION_TRIGGER_SOURCES.MANUAL,
      riskSignals: null,
      rejectReason: null,
      bypassed: false,
    };
  }

  // ============ 队列写入（并发安全 Upsert + 覆盖清理）============

  async _upsertPendingItem(dbx, adapter, data) {
    const {
      targetType,
      targetId,
      mode,
      operation,
      scopeKey,
      field,
      submittedBy,
      triggerSource,
      riskSignals,
      payload,
      snapshot,
      meta,
    } = data;

    let supersededItem = null;
    let savedRow = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [existing] = await dbx
        .select()
        .from(moderationItems)
        .where(
          and(
            eq(moderationItems.targetType, targetType),
            eq(moderationItems.targetId, targetId),
            eq(moderationItems.status, MODERATION_STATUSES.PENDING)
          )
        )
        .limit(1);

      if (existing) {
        const [updated] = await dbx
          .update(moderationItems)
          .set({
            mode,
            operation,
            scopeKey,
            field,
            submittedBy,
            triggerSource,
            riskSignals,
            payload,
            snapshot,
            meta: meta !== undefined ? meta : existing.meta,
            reason: null,
          })
          .where(
            and(
              eq(moderationItems.id, existing.id),
              eq(moderationItems.status, MODERATION_STATUSES.PENDING)
            )
          )
          .returning();
        if (updated) {
          supersededItem = existing;
          savedRow = updated;
          break;
        }
        // 若更新行数为 0，说明旧待审项刚刚被并发审批终结，继续向下插入新的 pending 记录
      }

      try {
        const [inserted] = await dbx
          .insert(moderationItems)
          .values({
            targetType,
            targetId,
            mode,
            operation,
            scopeKey,
            field,
            submittedBy,
            status: MODERATION_STATUSES.PENDING,
            triggerSource,
            riskSignals,
            payload,
            snapshot,
            meta: meta ?? null,
          })
          .returning();
        savedRow = inserted;
        break;
      } catch (err) {
        const pgCode = err?.code || err?.cause?.code;
        const constraint = err?.constraint || err?.cause?.constraint;
        if (pgCode === '23505' && constraint === 'moderation_items_active_pending_uidx' && attempt < 2) {
          continue;
        }
        throw err;
      }
    }

    if (
      supersededItem &&
      supersededItem.mode === MODERATION_ITEM_MODES.STAGE &&
      typeof adapter.onCleanup === 'function'
    ) {
      if (JSON.stringify(supersededItem.payload ?? null) !== JSON.stringify(payload ?? null)) {
        Promise.resolve(adapter.onCleanup(supersededItem, 'superseded')).catch((err) => {
          this.fastify.log.error(err, `[内容审核] 覆盖旧待审项清理失败 (${targetType}#${targetId})`);
        });
      }
    }

    return savedRow;
  }

  _emitItemCreated(item) {
    if (!item || !this.fastify.eventBus) return;
    this.fastify.eventBus.emit(EVENTS.MODERATION_ITEM_CREATED, {
      id: item.id,
      targetType: item.targetType,
      targetId: item.targetId,
      mode: item.mode,
      operation: item.operation,
      triggerSource: item.triggerSource,
      submittedBy: item.submittedBy,
      scopeKey: item.scopeKey,
      createdAt: item.createdAt,
    });
  }

  /**
   * 供在事务内调用 enqueueGate({ tx }) 的调用方在事务提交后补发审核创建事件
   */
  notifyItemCreated(item) {
    this._emitItemCreated(item);
  }

  async enqueueGate({
    targetType,
    targetId,
    operation = MODERATION_OPERATIONS.CREATE,
    submittedBy = null,
    snapshot = null,
    scopeKey = null,
    context = {},
    triggerSource = MODERATION_TRIGGER_SOURCES.MANUAL,
    riskSignals = null,
    meta = undefined,
    tx = null,
    skipSetStatus = false,
  }) {
    const adapter = this.getAdapter(targetType);
    if (!adapter) throw createServiceError(400, `未注册的审核类型: ${targetType}`);

    const dbx = tx || db;
    if (!skipSetStatus && typeof adapter.setStatus === 'function') {
      await adapter.setStatus(dbx, targetId, MODERATION_STATUSES.PENDING);
    }

    const resolvedScope =
      scopeKey ?? (typeof adapter.resolveScope === 'function' ? adapter.resolveScope(context) : null);

    const saved = await this._upsertPendingItem(dbx, adapter, {
      targetType,
      targetId,
      mode: MODERATION_ITEM_MODES.GATE,
      operation,
      scopeKey: resolvedScope,
      field: null,
      submittedBy,
      triggerSource,
      riskSignals,
      payload: null,
      snapshot: snapshot ? normalizeSnapshot(snapshot) : null,
      meta,
    });

    if (!tx) this._emitItemCreated(saved);
    return saved;
  }

  async stageChange({
    targetType,
    targetId,
    field = null,
    operation = MODERATION_OPERATIONS.EDIT,
    value = undefined,
    oldValue = null,
    payload = undefined,
    submittedBy = null,
    snapshot = null,
    scopeKey = null,
    context = {},
    triggerSource = MODERATION_TRIGGER_SOURCES.MANUAL,
    riskSignals = null,
    meta = undefined,
    tx = null,
  }) {
    const adapter = this.getAdapter(targetType);
    if (!adapter) throw createServiceError(400, `未注册的审核类型: ${targetType}`);

    const dbx = tx || db;
    const fieldName = field ?? adapter.field ?? null;
    const finalPayload = payload !== undefined ? payload : { value };
    const resolvedScope =
      scopeKey ?? (typeof adapter.resolveScope === 'function' ? adapter.resolveScope(context) : null);

    const defaultSnap = {
      excerpt: typeof value === 'string' ? value : null,
      content: typeof value === 'string' ? value : null,
      diff: value !== undefined ? { kind: adapter.diffKind || 'text', before: oldValue, after: value } : null,
    };

    const saved = await this._upsertPendingItem(dbx, adapter, {
      targetType,
      targetId,
      mode: MODERATION_ITEM_MODES.STAGE,
      operation,
      scopeKey: resolvedScope,
      field: fieldName,
      submittedBy,
      triggerSource,
      riskSignals,
      payload: finalPayload,
      snapshot: normalizeSnapshot(snapshot || defaultSnap),
      meta,
    });

    if (!tx) this._emitItemCreated(saved);
    return saved;
  }

  // ============ 生命周期撤回 / 取消 / 范围同步 ============

  /**
   * 同步更新待审项的 scopeKey 与可选 snapshot 字段（如话题迁移分类或合并回复时保持审核分权作用域一致）
   */
  async updatePendingItem({
    targetType,
    targetId,
    scopeKey = undefined,
    snapshotPatch = null,
    tx = null,
  }) {
    const dbx = tx || db;
    const [existing] = await dbx
      .select({ id: moderationItems.id, snapshot: moderationItems.snapshot })
      .from(moderationItems)
      .where(
        and(
          eq(moderationItems.targetType, targetType),
          eq(moderationItems.targetId, targetId),
          eq(moderationItems.status, MODERATION_STATUSES.PENDING)
        )
      )
      .limit(1);

    if (!existing) return null;

    const patch = {};
    if (scopeKey !== undefined) patch.scopeKey = scopeKey;
    if (snapshotPatch && typeof snapshotPatch === 'object') {
      const currentSnapshot =
        existing.snapshot && typeof existing.snapshot === 'object' ? existing.snapshot : {};
      patch.snapshot = { ...currentSnapshot, ...snapshotPatch };
    }
    if (Object.keys(patch).length === 0) return existing;

    const [updated] = await dbx
      .update(moderationItems)
      .set(patch)
      .where(
        and(
          eq(moderationItems.id, existing.id),
          eq(moderationItems.status, MODERATION_STATUSES.PENDING)
        )
      )
      .returning();
    return updated || null;
  }

  /**
   * 批量查询给定 targetIds 中当前存在 pending 待审记录的 targetId 集合（单条 SELECT，消除循环内 N+1 探测）
   * @returns {Promise<Set<number>>}
   */
  async getPendingTargetIds({ targetType, targetIds, tx = null }) {
    const ids = [...new Set((targetIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) return new Set();

    const dbx = tx || db;
    const rows = await dbx
      .select({ targetId: moderationItems.targetId })
      .from(moderationItems)
      .where(
        and(
          eq(moderationItems.targetType, targetType),
          inArray(moderationItems.targetId, ids),
          eq(moderationItems.status, MODERATION_STATUSES.PENDING)
        )
      );
    return new Set(rows.map((r) => r.targetId));
  }

  /**
   * 批量同步待审项的 scopeKey（单条 UPDATE，避免话题换版块时对子帖逐条 N+1 查询）
   */
  async updatePendingScopeBatch({ targetType, targetIds, scopeKey, tx = null }) {
    const ids = [...new Set((targetIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0 || scopeKey === undefined) return 0;

    const dbx = tx || db;
    const updated = await dbx
      .update(moderationItems)
      .set({ scopeKey })
      .where(
        and(
          eq(moderationItems.targetType, targetType),
          inArray(moderationItems.targetId, ids),
          eq(moderationItems.status, MODERATION_STATUSES.PENDING)
        )
      )
      .returning({ id: moderationItems.id });
    return updated.length;
  }

  async cancelPending({ targetType, targetId, mode = null, reason = '源内容已删除或变更', tx = null }) {
    return this.cancelPendingBatch({ targetType, targetIds: [targetId], mode, reason, tx });
  }

  async cancelPendingBatch({ targetType, targetIds, mode = null, reason = '源内容已删除或变更', tx = null }) {
    const ids = [...new Set((targetIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) return [];

    const conds = [
      eq(moderationItems.targetType, targetType),
      inArray(moderationItems.targetId, ids),
      eq(moderationItems.status, MODERATION_STATUSES.PENDING),
    ];
    if (mode) {
      conds.push(eq(moderationItems.mode, mode));
    }

    const dbx = tx || db;
    const cancelled = await dbx
      .update(moderationItems)
      .set({
        status: MODERATION_STATUSES.CANCELLED,
        reason,
        reviewedAt: new Date(),
      })
      .where(and(...conds))
      .returning();

    if (cancelled.length > 0 && !tx) {
      await this.runCancelHooks(cancelled, reason);
    }
    return cancelled;
  }

  async cancelPendingBySubmitter({ submittedBy, targetTypes = null, reason = '提交者账号已注销', tx = null }) {
    const dbx = tx || db;
    const conds = [
      eq(moderationItems.submittedBy, submittedBy),
      eq(moderationItems.status, MODERATION_STATUSES.PENDING),
    ];
    if (Array.isArray(targetTypes) && targetTypes.length > 0) {
      conds.push(inArray(moderationItems.targetType, targetTypes));
    }

    const cancelled = await dbx
      .update(moderationItems)
      .set({
        status: MODERATION_STATUSES.CANCELLED,
        reason,
        reviewedAt: new Date(),
      })
      .where(and(...conds))
      .returning();

    if (cancelled.length > 0 && !tx) {
      await this.runCancelHooks(cancelled, reason);
    }
    return cancelled;
  }

  async runCancelHooks(rows, reason) {
    for (const row of rows) {
      const adapter = this.getAdapter(row.targetType);
      if (!adapter) continue;
      try {
        await adapter.onCancelled?.(row, { reason });
      } catch (err) {
        this.fastify.log.error(err, `[内容审核] onCancelled 失败 (item#${row.id})`);
      }
      try {
        await adapter.onCleanup?.(row, 'cancelled');
      } catch (err) {
        this.fastify.log.error(err, `[内容审核] onCleanup 失败 (item#${row.id})`);
      }
    }
  }

  // ============ 权限校验与联动动作 ============

  async assertCanAccessItem(request, item, { forReview = false } = {}) {
    if (!request?.user) throw createServiceError(401, '未登录');
    if (request.user.isAdmin) return;

    const adapter = this.getAdapter(item.targetType);
    if (!adapter) throw createServiceError(400, `未注册的审核类型: ${item.targetType}`);

    const visibility = await resolveModeratorVisibility(this, request);
    if (!visibility.types.includes(item.targetType)) {
      throw createServiceError(403, '无权查看或审核此类型的内容', 'NO_PERMISSION');
    }

    const allowedScopes = visibility.scopeMap.get(item.targetType);
    if (Array.isArray(allowedScopes) && (!item.scopeKey || !allowedScopes.includes(item.scopeKey))) {
      throw createServiceError(403, '该内容不在你的管辖审核范围内', 'NO_PERMISSION');
    }

    if (forReview) {
      const permCtx =
        typeof adapter.getPermissionContext === 'function'
          ? await adapter.getPermissionContext(item)
          : {};
      const canReview = await this.fastify.permission.can(
        request,
        'dashboard.moderation',
        permCtx || {}
      );
      if (!canReview) {
        throw createServiceError(403, '没有权限审批该审核项', 'NO_PERMISSION');
      }
      if (item.submittedBy && item.submittedBy === request.user.id) {
        throw createServiceError(403, '不能审核自己提交的内容', 'SELF_REVIEW_FORBIDDEN');
      }
    }
  }

  async resolveAvailableRejectActions(request, adapter, item) {
    if (!adapter || typeof adapter.getRejectActions !== 'function') return [];
    const raw = (await adapter.getRejectActions(item)) || [];
    const out = [];
    for (const action of raw) {
      if (!action?.key) continue;
      if (action.permission && request?.user && !request.user.isAdmin) {
        const permCtx =
          typeof adapter.getPermissionContext === 'function'
            ? await adapter.getPermissionContext(item)
            : {};
        const allowed = await this.fastify.permission.can(request, action.permission, permCtx || {});
        if (!allowed) continue;
      }
      out.push({
        key: action.key,
        label: action.label || action.key,
        description: action.description || '',
        destructive: Boolean(action.destructive),
      });
    }
    return out;
  }

  // ============ 审批（单条 / 批量，事务行锁 + 联动处置）============

  async review({
    itemId,
    action,
    reviewerId,
    request = null,
    reasonCategory = null,
    reason = null,
    targetAction = null,
    userAction = null,
    banDuration = null,
    ip = null,
  }) {
    if (action !== 'approve' && action !== 'reject') {
      throw createServiceError(400, '无效的审核动作');
    }

    const [preItem] = await db
      .select()
      .from(moderationItems)
      .where(eq(moderationItems.id, itemId))
      .limit(1);

    if (!preItem) throw createServiceError(404, '审核项不存在');
    if (preItem.status !== MODERATION_STATUSES.PENDING) {
      throw createServiceError(400, '该审核项已处理');
    }

    const adapter = this.getAdapter(preItem.targetType);
    if (!adapter) throw createServiceError(400, `未注册的审核类型: ${preItem.targetType}`);

    if (request) {
      await this.assertCanAccessItem(request, preItem, { forReview: true });
    }

    let finalReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    if (action === 'reject' && !finalReason && reasonCategory) {
      const preset = DEFAULT_REJECT_REASONS.find((r) => r.key === reasonCategory);
      if (preset?.defaultReason) finalReason = preset.defaultReason;
    }

    let validatedTargetAction = null;
    if (action === 'reject' && targetAction && targetAction !== 'none') {
      const allowedActions = await this.resolveAvailableRejectActions(request, adapter, preItem);
      const matched = allowedActions.find((a) => a.key === targetAction);
      if (!matched) {
        throw createServiceError(403, '无权执行该联动处置动作或该类型不支持此动作');
      }
      validatedTargetAction = matched;
    }

    let banTargetUser = null;
    let validatedBanDuration = null;
    if (action === 'reject' && userAction === 'ban') {
      if (!preItem.submittedBy) {
        throw createServiceError(400, '该审核项没有关联提交者，无法执行封禁');
      }
      if (request) {
        const canManageUsers = await this.fastify.permission.can(request, 'dashboard.users');
        if (!canManageUsers) {
          throw createServiceError(403, '没有封禁用户的权限（需要 dashboard.users）');
        }
      }
      const [u] = await db
        .select()
        .from(users)
        .where(eq(users.id, preItem.submittedBy))
        .limit(1);
      if (!u || u.isDeleted) throw createServiceError(400, '提交者账号不存在或已注销');
      const manageCheck = await checkCanManageUser(reviewerId, u);
      if (!manageCheck.allowed) {
        throw createServiceError(403, getManageUserError('ban', manageCheck.code));
      }
      validatedBanDuration = validateBanDuration(banDuration);
      banTargetUser = u;
    }

    const newStatus =
      action === 'approve' ? MODERATION_STATUSES.APPROVED : MODERATION_STATUSES.REJECTED;
    const now = new Date();
    const resolutionActions = [];
    let banResult = null;

    const updatedItem = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(moderationItems)
        .where(eq(moderationItems.id, itemId))
        .for('update');

      if (!locked) throw createServiceError(404, '审核项不存在');
      if (locked.status !== MODERATION_STATUSES.PENDING) {
        throw createServiceError(400, '该审核项已被其他审核员处理');
      }

      const settleResult = await adapter.settle(tx, locked, action, {
        targetAction: validatedTargetAction?.key || null,
        reviewerId,
        reason: finalReason,
      });

      if (validatedTargetAction) {
        resolutionActions.push({
          scope: 'target',
          key: validatedTargetAction.key,
          label: validatedTargetAction.label,
          detail: settleResult?.detail || null,
        });
      }

      if (banTargetUser) {
        banResult = await applyUserBanGuardedInTx(tx, {
          userId: banTargetUser.id,
          moderatorId: reviewerId,
          duration: validatedBanDuration,
          publicReason: finalReason || '提交违规内容被审核封禁',
          now,
        });
        resolutionActions.push({
          scope: 'user',
          key: 'ban',
          label: formatBanDurationLabel(banResult.duration),
          userId: banTargetUser.id,
          duration: banResult.duration,
          bannedUntil: banResult.bannedUntil ? banResult.bannedUntil.toISOString() : null,
        });
      }

      const [updated] = await tx
        .update(moderationItems)
        .set({
          status: newStatus,
          reviewedBy: reviewerId,
          reviewedAt: now,
          reason: finalReason,
          resolutionActions: resolutionActions.length > 0 ? resolutionActions : null,
        })
        .where(eq(moderationItems.id, itemId))
        .returning();

      return updated;
    });

    // 事务后副作用（各自独立容错）
    try {
      if (action === 'approve') {
        await adapter.onApproved?.(updatedItem, { reviewerId, request });
      } else {
        await adapter.onRejected?.(updatedItem, {
          reviewerId,
          reason: finalReason,
          targetAction: validatedTargetAction?.key || null,
          request,
        });
        await adapter.onCleanup?.(updatedItem, 'rejected');
      }
    } catch (err) {
      this.fastify.log.error(err, `[内容审核] 通过/驳回副作用失败 (item#${itemId})`);
    }

    if (banResult?.user) {
      try {
        await finalizeUserBanEffects(this.fastify, {
          user: banResult.user,
          moderatorId: reviewerId,
          duration: banResult.duration,
          bannedUntil: banResult.bannedUntil,
          auditReason: finalReason || `内容审核驳回联动封禁（审核项 #${itemId}）`,
          publicReason: finalReason || '提交违规内容被审核封禁',
          ip,
        });
      } catch (err) {
        this.fastify.log.error(err, `[内容审核] 联动封禁后置副作用失败 (item#${itemId})`);
      }
    }

    if (updatedItem.submittedBy && this.fastify.notification) {
      const isEditStage =
        updatedItem.mode === MODERATION_ITEM_MODES.STAGE &&
        updatedItem.operation === MODERATION_OPERATIONS.EDIT;
      const subjectLabel = isEditStage ? `${adapter.label}修改` : adapter.label;
      const notif =
        action === 'approve'
          ? { type: 'moderation_approved', message: `你提交的${subjectLabel}已通过审核` }
          : {
              type: 'moderation_rejected',
              message: `你提交的${subjectLabel}未通过审核${finalReason ? `：${finalReason}` : ''}`,
            };

      let link = null;
      const deletedTarget = validatedTargetAction?.key === 'delete_target';
      if (!deletedTarget && (action === 'approve' || updatedItem.mode === MODERATION_ITEM_MODES.GATE)) {
        try {
          link = adapter.describe?.(updatedItem)?.href ?? updatedItem.snapshot?.href ?? null;
        } catch (err) {
          this.fastify.log.error(err, '[内容审核] 生成通知链接失败');
        }
      }

      try {
        await this.fastify.notification.send({
          userId: updatedItem.submittedBy,
          type: notif.type,
          targetType: 'moderation',
          targetId: updatedItem.id,
          actionUrl: link || null,
          message: notif.message,
          metadata: {
            targetType: updatedItem.targetType,
            mode: updatedItem.mode,
            operation: updatedItem.operation,
            field: updatedItem.field,
            moderationItemId: updatedItem.id,
            link,
          },
        });
      } catch (err) {
        this.fastify.log.error(err, '[内容审核] 结果通知失败');
      }
    }

    try {
      const ot = adapter.oplogTarget?.(updatedItem) || {
        targetType: updatedItem.targetType,
        targetId: updatedItem.targetId,
        targetLabel: updatedItem.snapshot?.title ?? updatedItem.snapshot?.excerpt ?? null,
      };
      await this.fastify.oplog.add({
        action: action === 'approve' ? 'approve' : 'reject',
        targetType: ot.targetType,
        targetId: ot.targetId,
        targetLabel: ot.targetLabel ?? null,
        moderatorId: reviewerId,
        previousStatus: MODERATION_STATUSES.PENDING,
        newStatus,
        reason: finalReason,
        ip,
        metadata: {
          moderationItemId: updatedItem.id,
          moderationType: updatedItem.targetType,
          mode: updatedItem.mode,
          operation: updatedItem.operation,
          field: updatedItem.field,
          reasonCategory: reasonCategory || null,
          resolutionActions: resolutionActions.length > 0 ? resolutionActions : undefined,
        },
      });
    } catch (err) {
      this.fastify.log.error(err, '[内容审核] oplog 记录失败');
    }

    this.fastify.eventBus?.emit(EVENTS.MODERATION_ITEM_REVIEWED, {
      id: updatedItem.id,
      targetType: updatedItem.targetType,
      targetId: updatedItem.targetId,
      mode: updatedItem.mode,
      operation: updatedItem.operation,
      action,
      status: newStatus,
      submittedBy: updatedItem.submittedBy,
      reviewedBy: reviewerId,
      reason: finalReason,
      resolutionActions: updatedItem.resolutionActions,
      reviewedAt: updatedItem.reviewedAt,
    });

    return updatedItem;
  }

  async batchReview({
    itemIds,
    action,
    reviewerId,
    request = null,
    reasonCategory = null,
    reason = null,
    targetAction = null,
    ip = null,
  }) {
    const uniqueIds = [
      ...new Set((itemIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0)),
    ];
    if (uniqueIds.length === 0) throw createServiceError(400, '请选择至少一条待审核项');
    if (uniqueIds.length > MAX_BATCH_REVIEW_COUNT) {
      throw createServiceError(400, `单次批量操作最多支持 ${MAX_BATCH_REVIEW_COUNT} 条`);
    }

    const succeeded = [];
    const failed = [];
    for (const itemId of uniqueIds) {
      try {
        await this.review({
          itemId,
          action,
          reviewerId,
          request,
          reasonCategory,
          reason,
          targetAction,
          ip,
        });
        succeeded.push(itemId);
      } catch (err) {
        failed.push({ id: itemId, error: err?.message || '处理失败' });
      }
    }

    return {
      total: uniqueIds.length,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      succeeded,
      failed,
    };
  }

  // ============ 读路径与清理（委托至 queryService）============

  listQueue(request, filters) {
    return queryQueueList(this, request, filters);
  }

  getItemDetail(request, itemId) {
    return queryItemDetail(this, request, itemId);
  }

  queueStat(request) {
    return queryQueueStat(this, request);
  }

  getPendingCount() {
    return queryPendingCount();
  }

  listPending(params) {
    return queryPendingList(params);
  }

  cleanupExpiredItems() {
    return runCleanupExpiredItems(this.fastify);
  }
}
