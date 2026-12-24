/**
 * 举报治理路由模块（挂载于 /api/moderation）
 *
 * 用户侧：
 *   GET  /reports/meta               - 获取各目标类型与举报原因预设（零硬编码）
 *   POST /reports                    - 提交举报（自动建案/归并 + 固化双层取证快照）
 *
 * 管理侧：
 *   GET  /report-cases/stat          - 待处理统计 + 动态类型/原因元数据
 *   GET  /report-cases               - 案件聚合列表（优先级/筛选/搜索，零 N+1）
 *   GET  /report-cases/:id           - 案件详情 + 举报明细 + 累犯画像 + 权限化处置动作清单
 *   POST /report-cases/:id/resolve   - 案件结案（支持组合处置 + 三方通知闭环）
 *   POST /report-cases/:id/reopen    - 重开已结案件
 */

function sendServiceError(reply, err, fallbackMessage = '操作失败') {
  const statusCode =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;
  const message = statusCode >= 500 ? fallbackMessage : err?.message || fallbackMessage;
  const payload = { error: message };
  if (statusCode < 500 && err?.code) payload.code = err.code;
  return reply.code(statusCode).send(payload);
}

export default async function reportRoutes(fastify) {
  // ============= 用户侧举报接口 =============

  // 获取举报目标与原因预设元数据
  fastify.get(
    '/reports/meta',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['moderation'],
        description: '获取可举报目标类型与专属举报原因预设',
        security: [{ bearerAuth: [] }],
      },
    },
    async () => {
      return fastify.reports.getPublicMeta();
    }
  );

  // 提交举报（RBAC report.create + sensitive 限速 + 案件自动归并）
  fastify.post(
    '/reports',
    {
      preHandler: [fastify.requirePermission('report.create')],
      config: {
        rateLimitTier: 'sensitive',
      },
      schema: {
        tags: ['moderation'],
        description: '提交违规举报（自动按目标归并案件并固化取证快照）',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['reportType', 'targetId'],
          properties: {
            reportType: { type: 'string', minLength: 1, maxLength: 50 },
            targetId: { type: 'number' },
            reasonCategory: { type: 'string', maxLength: 50 },
            reason: { type: 'string', maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { reportType, targetId, reasonCategory, reason } = request.body;
        const result = await fastify.reports.createReport({
          reportType,
          targetId,
          reporterId: request.user.id,
          reasonCategory,
          reason,
        });
        return {
          message: '举报提交成功，我们会尽快核实处理',
          report: result.report,
          caseId: result.reportCase.id,
        };
      } catch (err) {
        if (!err?.statusCode || err.statusCode >= 500) {
          fastify.log.error(err, '[举报] 提交举报失败');
        }
        return sendServiceError(reply, err, '提交举报失败');
      }
    }
  );

  // ============= 管理侧举报案件接口 =============

  // 获取待处理统计与动态元数据
  fastify.get(
    '/report-cases/stat',
    {
      preHandler: [fastify.requirePermission('dashboard.reports')],
      schema: {
        tags: ['moderation'],
        description: '获取举报案件统计与可见目标/原因元数据',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      try {
        return await fastify.reports.getStat(request);
      } catch (err) {
        fastify.log.error(err, '[举报] 获取统计失败');
        return sendServiceError(reply, err, '获取举报统计失败');
      }
    }
  );

  // 获取举报案件列表
  fastify.get(
    '/report-cases',
    {
      preHandler: [fastify.requirePermission('dashboard.reports')],
      schema: {
        tags: ['moderation'],
        description: '获取举报案件列表（支持聚合排序、类型/状态/原因/被举报人筛选与搜索）',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            reportType: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'resolved', 'dismissed', 'all'] },
            reasonCategory: { type: 'string' },
            targetUserId: { type: 'number' },
            search: { type: 'string' },
            sort: { type: 'string', enum: ['priority', 'latest', 'count'] },
            page: { type: 'number', default: 1, minimum: 1 },
            limit: { type: 'number', default: 20, minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.reports.listCases(request, request.query);
      } catch (err) {
        fastify.log.error(err, '[举报] 获取案件列表失败');
        return sendServiceError(reply, err, '获取举报案件列表失败');
      }
    }
  );

  // 获取举报案件详情
  fastify.get(
    '/report-cases/:id',
    {
      preHandler: [fastify.requirePermission('dashboard.reports')],
      schema: {
        tags: ['moderation'],
        description: '获取单个举报案件详情、全部举报明细及当前操作人有权限执行的处置动作',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.reports.getCaseDetail(request, request.params.id);
      } catch (err) {
        if (!err?.statusCode || err.statusCode >= 500) {
          fastify.log.error(err, '[举报] 获取案件详情失败');
        }
        return sendServiceError(reply, err, '获取案件详情失败');
      }
    }
  );

  // 结案处理（确认违规并可选组合处置 / 驳回举报）
  fastify.post(
    '/report-cases/:id/resolve',
    {
      preHandler: [fastify.requirePermission('dashboard.reports')],
      schema: {
        tags: ['moderation'],
        description: '处理或驳回举报案件，支持组合执行目标内容动作与用户级处罚',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          required: ['verdict'],
          properties: {
            verdict: { type: 'string', enum: ['resolve', 'dismiss'] },
            targetAction: { type: ['string', 'null'] },
            userAction: { type: ['string', 'null'], enum: ['warn_user', 'ban_user', null] },
            banDuration: { type: ['number', 'null'] },
            note: { type: 'string', maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.reports.resolveCase(request, request.params.id, request.body);
      } catch (err) {
        if (!err?.statusCode || err.statusCode >= 500) {
          fastify.log.error(err, '[举报] 结案处理失败');
        }
        return sendServiceError(reply, err, '处理举报案件失败');
      }
    }
  );

  // 重新打开已结案件
  fastify.post(
    '/report-cases/:id/reopen',
    {
      preHandler: [fastify.requirePermission('dashboard.reports')],
      schema: {
        tags: ['moderation'],
        description: '重新打开已结案的举报案件',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'number' },
          },
        },
        body: {
          type: 'object',
          properties: {
            note: { type: 'string', maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.reports.reopenCase(request, request.params.id, request.body || {});
      } catch (err) {
        if (!err?.statusCode || err.statusCode >= 500) {
          fastify.log.error(err, '[举报] 重开案件失败');
        }
        return sendServiceError(reply, err, '重开案件失败');
      }
    }
  );
}
