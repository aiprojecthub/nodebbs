import { VALID_PAYMENT_PROVIDERS } from '../constants.js';

/**
 * 支付管理后台接口（均需 dashboard.extensions 权限）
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
        return await fastify.payment.providerService.updateProvider(provider, request.body);
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 更新渠道配置失败');
        return reply.code(500).send({ error: '更新渠道配置失败' });
      }
    }
  );

  // 3. 充值套餐 CRUD
  fastify.get(
    '/admin/packages',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '获取所有充值套餐（含下架）',
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.listRechargePackages({ includeInactive: true });
      } catch (error) {
        fastify.log.error(error, '[支付管理] 获取充值套餐失败');
        return reply.code(500).send({ error: '获取充值套餐失败' });
      }
    }
  );

  fastify.post(
    '/admin/packages',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '创建充值套餐',
        body: {
          type: 'object',
          required: ['name', 'priceAmount', 'targetCurrencyCode', 'creditAmount'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string' },
            priceAmount: { type: 'integer', minimum: 1 },
            fiatCurrency: { type: 'string', maxLength: 10 },
            targetCurrencyCode: { type: 'string', minLength: 1, maxLength: 20 },
            creditAmount: { type: 'integer', minimum: 1 },
            bonusCurrencyCode: { type: ['string', 'null'], maxLength: 20 },
            bonusAmount: { type: 'integer', minimum: 0 },
            isActive: { type: 'boolean' },
            displayOrder: { type: 'integer' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.createRechargePackage(request.body);
      } catch (error) {
        fastify.log.error(error, '[支付管理] 创建充值套餐失败');
        return reply.code(error.statusCode || 500).send({ error: error.message || '创建失败' });
      }
    }
  );

  fastify.patch(
    '/admin/packages/:id',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '更新充值套餐',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer' } },
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: ['string', 'null'] },
            priceAmount: { type: 'integer', minimum: 1 },
            fiatCurrency: { type: 'string', maxLength: 10 },
            targetCurrencyCode: { type: 'string', minLength: 1, maxLength: 20 },
            creditAmount: { type: 'integer', minimum: 1 },
            bonusCurrencyCode: { type: ['string', 'null'], maxLength: 20 },
            bonusAmount: { type: 'integer', minimum: 0 },
            isActive: { type: 'boolean' },
            displayOrder: { type: 'integer' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.updateRechargePackage(request.params.id, request.body);
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        fastify.log.error(error, '[支付管理] 更新充值套餐失败');
        return reply.code(500).send({ error: '更新失败' });
      }
    }
  );

  fastify.delete(
    '/admin/packages/:id',
    {
      preHandler: adminPreHandler,
      schema: {
        tags: ['payment', 'admin'],
        description: '删除充值套餐',
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer' } },
        },
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.deleteRechargePackage(request.params.id);
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        fastify.log.error(error, '[支付管理] 删除充值套餐失败');
        return reply.code(500).send({ error: '删除失败' });
      }
    }
  );

  // 4. 全局支付订单查询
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

  // 5. 手动向渠道同步查单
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

  // 6. 管理员发起原路退款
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
        return await fastify.payment.initiateRefund({
          orderNo,
          amount,
          reason,
          operatorUserId: request.user.id,
          idempotencyKey: idempotencyKey || request.headers['idempotency-key'] || undefined,
          request,
        });
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付管理] 退款失败');
        return reply.code(500).send({ error: error.message || '退款失败' });
      }
    }
  );
}
