import { VALID_PAYMENT_PROVIDERS } from '../constants.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../../constants/oplog.js';

/**
 * 支付管理后台接口（均需 dashboard.extensions 权限；仅含支付渠道 / 订单 / 退款）
 */
export default async function paymentAdminRoutes(fastify) {
  const adminPreHandler = [fastify.requirePermission('dashboard.extensions')];

  // 1. 获取所有支付渠道（敏感密钥已脱敏）
  fastify.get(
    '/admin/providers',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '获取支付渠道配置列表（敏感密钥脱敏）',
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.providerService.listAdminProviders();
      } catch (error) {
        fastify.log.error(error, '[支付管理] 获取支付渠道失败');
        return reply.code(500).send({ error: '获取支付渠道失败' });
      }
    }
  );

  // 2. 更新指定支付渠道配置
  fastify.patch(
    '/admin/providers/:provider',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '更新支付渠道配置（仅管理员）',
        params: {
          type: 'object',
          required: ['provider'],
          properties: {
            provider: { type: 'string', enum: VALID_PAYMENT_PROVIDERS },
          },
        },
        body: {
          type: 'object',
          properties: {
            displayName: { type: 'string', maxLength: 100 },
            isEnabled: { type: 'boolean' },
            isSandbox: { type: 'boolean' },
            supportedScenes: { type: 'array', items: { type: 'string' } },
            displayOrder: { type: 'integer' },
            config: { type: 'object', additionalProperties: true },
            publicConfig: { type: 'object', additionalProperties: true },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { provider } = request.params;
        const saved = await fastify.payment.providerService.updateProvider(provider, request.body);
        fastify.oplog
          ?.add({
            action: OPLOG_ACTIONS.PAYMENT_PROVIDER_UPDATE,
            targetType: OPLOG_TARGET_TYPES.SETTING,
            targetId: 0,
            moderatorId: request.user.id,
            targetLabel: `支付渠道 (${provider})`,
            reason: `更新支付渠道 ${provider} 配置`,
            metadata: {
              provider,
              isEnabled: request.body?.isEnabled,
              isSandbox: request.body?.isSandbox,
              hasSecretPatch: Boolean(request.body?.config && Object.keys(request.body.config).length > 0),
            },
            ip: request.ip,
          })
          .catch(() => {});
        return saved;
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 更新渠道配置失败');
        return reply.code(500).send({ error: '更新渠道配置失败' });
      }
    }
  );

  // 3. 全局支付订单查询
  fastify.get(
    '/admin/orders',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '查询全局支付订单列表',
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'integer', default: 1, minimum: 1 },
            limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
            status: { type: 'string' },
            provider: { type: 'string' },
            bizType: { type: 'string' },
            userId: { type: 'integer' },
            keyword: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.listOrders(request.query);
      } catch (error) {
        fastify.log.error(error, '[支付管理] 获取支付订单失败');
        return reply.code(500).send({ error: '获取支付订单失败' });
      }
    }
  );

  // 4. 手动向渠道同步查单
  fastify.post(
    '/admin/orders/:orderNo/sync',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '向支付渠道强制同步订单状态',
        params: {
          type: 'object',
          required: ['orderNo'],
          properties: { orderNo: { type: 'string' } },
        },
      },
    },
    async (request, reply) => {
      try {
        const order = await fastify.payment.syncOrderStatus(request.params.orderNo, { force: true });
        return { order };
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 同步订单失败');
        return reply.code(500).send({ error: '同步订单失败' });
      }
    }
  );

  // 5. 管理员发起原路退款
  fastify.post(
    '/admin/orders/:orderNo/refund',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '发起原路退款（全额或部分）',
        params: {
          type: 'object',
          required: ['orderNo'],
          properties: { orderNo: { type: 'string' } },
        },
        body: {
          type: 'object',
          properties: {
            amount: { type: 'integer', minimum: 1 },
            reason: { type: 'string', maxLength: 200 },
            idempotencyKey: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { orderNo } = request.params;
        const { amount, reason, idempotencyKey } = request.body || {};
        const res = await fastify.payment.initiateRefund({
          orderNo,
          amount,
          reason,
          operatorUserId: request.user.id,
          idempotencyKey: idempotencyKey || request.headers['idempotency-key'] || undefined,
          request,
        });
        if (!res?.deduplicated) {
          fastify.oplog
            ?.add({
              action: OPLOG_ACTIONS.PAYMENT_REFUND,
              targetType: OPLOG_TARGET_TYPES.USER,
              targetId: res?.order?.userId || 0,
              moderatorId: request.user.id,
              reason: reason || '管理员后台原路退款',
              metadata: {
                orderNo,
                refundNo: res?.refund?.refundNo || null,
                amount: res?.refund?.amount ?? amount ?? null,
              },
              ip: request.ip,
            })
            .catch(() => {});
        }
        return res;
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 退款失败');
        return reply.code(500).send({ error: error.message || '退款失败' });
      }
    }
  );

  // 6. 管理员主动向支付渠道同步在途退款单状态
  fastify.post(
    '/admin/refunds/:refundNo/sync',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '向支付渠道主动查询并同步在途退款单状态',
        params: {
          type: 'object',
          required: ['refundNo'],
          properties: { refundNo: { type: 'string' } },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.syncRefundStatus(request.params.refundNo);
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 同步退款状态失败');
        return reply.code(500).send({ error: error.message || '同步退款状态失败' });
      }
    }
  );
}
