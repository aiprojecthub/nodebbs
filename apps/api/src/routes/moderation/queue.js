import db from '../../db/index.js';
import { systemSettings } from '../../db/schema.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../constants/oplog.js';
import { MAX_BAN_DURATION_MINUTES } from '../../services/user/index.js';
import { sendServiceError } from '../../utils/http-helpers.js';
import {
  MAX_BATCH_REVIEW_COUNT,
  MODERATION_MODES,
  normalizeTypeMode,
} from '../../services/moderation/constants.js';

/**
 * 通用内容审核队列与策略配置路由（挂载在 /api/moderation 下）
 */
export default async function queueModerationRoutes(fastify) {
  // 获取统一审核队列（支持多维筛选、搜索、实时状态与分权范围过滤）
  fastify.get('/queue', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取统一审核队列（支持按类型、状态、操作、触发来源与关键词筛选）',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'cancelled', 'all'] },
          operation: { type: 'string', enum: ['create', 'edit', 'resubmit', 'all'] },
          triggerSource: { type: 'string', enum: ['manual', 'auto_screener', 'resubmit', 'all'] },
          search: { type: 'string' },
          submittedBy: { type: 'integer', minimum: 1 },
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
        },
      },
    },
  }, async (request) => {
    const {
      type = 'all',
      status = 'pending',
      operation = 'all',
      triggerSource = 'all',
      search = '',
      submittedBy = null,
      page = 1,
      limit = 20,
    } = request.query;

    return fastify.moderation.listQueue(request, {
      type,
      status,
      operation,
      triggerSource,
      search,
      submittedBy,
      page,
      limit,
    });
  });

  // 审核队列统计与元数据（按当前审核员可见范围汇总）
  fastify.get('/queue/stat', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取审核队列各类型待审计数及审核台元数据',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    return fastify.moderation.queueStat(request);
  });

  // 单条审核项完整详情（含全文快照、实时存活状态、可用联动动作）
  fastify.get('/queue/:id', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '获取单条审核项完整详情（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer', minimum: 1 } },
      },
    },
  }, async (request, reply) => {
    try {
      return await fastify.moderation.getItemDetail(request, request.params.id);
    } catch (err) {
      return sendServiceError(reply, err, '获取审核项详情失败', {
        log: fastify.log,
        logMessage: '[内容审核] 获取审核项详情失败',
      });
    }
  });

  // 批量通过或批量驳回
  fastify.post('/queue/batch', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '批量通过或批量驳回待审核项',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['itemIds', 'action'],
        properties: {
          itemIds: {
            type: 'array',
            items: { type: 'integer', minimum: 1 },
            minItems: 1,
            maxItems: MAX_BATCH_REVIEW_COUNT,
          },
          action: { type: 'string', enum: ['approve', 'reject'] },
          reasonCategory: { type: 'string', maxLength: 50 },
          reason: { type: 'string', maxLength: 500 },
          targetAction: { type: 'string', maxLength: 50 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { itemIds, action, reasonCategory, reason, targetAction } = request.body;
      const result = await fastify.moderation.batchReview({
        itemIds,
        action,
        reviewerId: request.user.id,
        request,
        reasonCategory: reasonCategory || null,
        reason: reason || null,
        targetAction: targetAction || null,
        ip: request.ip,
      });
      return {
        message:
          result.failedCount === 0
            ? `已批量${action === 'approve' ? '通过' : '驳回'} ${result.succeededCount} 项`
            : `处理完成：成功 ${result.succeededCount} 项，失败 ${result.failedCount} 项`,
        ...result,
      };
    } catch (err) {
      return sendServiceError(reply, err, '批量审核操作失败', {
        log: fastify.log,
        logMessage: '[内容审核] 批量审核失败',
      });
    }
  });

  // 通过单个审核项
  fastify.post('/queue/:id/approve', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '通过单个审核项（管理员/版主）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer', minimum: 1 } },
      },
    },
  }, async (request, reply) => {
    try {
      const item = await fastify.moderation.review({
        itemId: request.params.id,
        action: 'approve',
        reviewerId: request.user.id,
        request,
        ip: request.ip,
      });
      return { message: '已通过', item };
    } catch (err) {
      return sendServiceError(reply, err, '审核通过失败', {
        log: fastify.log,
        logMessage: '[内容审核] 审核通过失败',
      });
    }
  });

  // 驳回单个审核项（支持原因预设 + 可选内容删帖/提交者封禁联动）
  fastify.post('/queue/:id/reject', {
    preHandler: [fastify.requirePermission('dashboard.moderation')],
    schema: {
      tags: ['moderation'],
      description: '驳回单个审核项，支持原因预设与可选联动处置',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer', minimum: 1 } },
      },
      body: {
        type: 'object',
        properties: {
          reasonCategory: { type: 'string', maxLength: 50 },
          reason: { type: 'string', maxLength: 500 },
          targetAction: { type: 'string', maxLength: 50 },
          userAction: { type: 'string', enum: ['none', 'ban'] },
          banDuration: {
            type: ['integer', 'null'],
            minimum: 1,
            maximum: MAX_BAN_DURATION_MINUTES,
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { reasonCategory, reason, targetAction, userAction, banDuration } = request.body || {};
      const item = await fastify.moderation.review({
        itemId: request.params.id,
        action: 'reject',
        reviewerId: request.user.id,
        request,
        reasonCategory: reasonCategory || null,
        reason: reason || null,
        targetAction: targetAction || null,
        userAction: userAction === 'ban' ? 'ban' : null,
        banDuration: banDuration ?? null,
        ip: request.ip,
      });
      return { message: '已驳回', item };
    } catch (err) {
      return sendServiceError(reply, err, '审核驳回失败', {
        log: fastify.log,
        logMessage: '[内容审核] 审核驳回失败',
      });
    }
  });

  // 读取内容审核策略配置（需 dashboard.settings 权限）
  fastify.get('/config', {
    preHandler: [fastify.requirePermission('dashboard.settings')],
    schema: {
      tags: ['moderation'],
      description: '读取内容审核策略配置（需系统配置权限）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    const cfg = await fastify.moderation.getConfig();
    const availableTypes = fastify.moderation.listAdapters().map((adapter) => ({
      type: adapter.type,
      label: adapter.label,
      kind: adapter.kind,
      defaultMode: adapter.defaultMode,
    }));
    const screeners = fastify.moderation.listScreeners().map((s) => ({
      name: s.name,
      priority: s.priority,
      targetTypes: s.targetTypes,
    }));
    return { ...cfg, availableTypes, screeners };
  });

  // 保存内容审核策略配置（收紧至 dashboard.settings 权限）
  fastify.put('/config', {
    preHandler: [fastify.requirePermission('dashboard.settings')],
    schema: {
      tags: ['moderation'],
      description: '保存内容审核策略配置（需系统配置权限）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          types: {
            type: 'object',
            additionalProperties: {
              anyOf: [
                { type: 'string', enum: ['off', 'risk_only', 'manual'] },
                { type: 'boolean' },
              ],
            },
          },
        },
      },
    },
  }, async (request) => {
    const current = await fastify.moderation.getConfig();
    const incomingTypes = request.body?.types || {};
    const mergedTypes = { ...current.types };

    for (const [key, rawVal] of Object.entries(incomingTypes)) {
      const adapter = fastify.moderation.getAdapter(key);
      mergedTypes[key] = normalizeTypeMode(rawVal, adapter?.defaultMode ?? MODERATION_MODES.OFF);
    }

    const next = {
      enabled: request.body?.enabled ?? current.enabled,
      types: mergedTypes,
    };

    const value = JSON.stringify(next);
    const [savedSetting] = await db
      .insert(systemSettings)
      .values({
        key: 'moderation_config',
        value,
        valueType: 'json',
        description: '内容审核配置：主开关 enabled + 分类型策略 types（off / risk_only / manual）',
        updatedBy: request.user.id,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value, updatedBy: request.user.id },
      })
      .returning({ id: systemSettings.id });

    fastify.settings.clearCache();

    if (savedSetting?.id) {
      await fastify.oplog.add({
        action: OPLOG_ACTIONS.SETTING_UPDATE,
        targetType: OPLOG_TARGET_TYPES.SETTING,
        targetId: savedSetting.id,
        targetLabel: '内容审核配置',
        moderatorId: request.user.id,
        ip: request.ip,
        metadata: { key: 'moderation_config', previous: current, next },
      }).catch((err) => fastify.log.warn(err, '[内容审核] 记录配置变更日志失败'));
    }

    return next;
  });
}
