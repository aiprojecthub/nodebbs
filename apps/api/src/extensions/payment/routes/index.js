import { VALID_PAYMENT_PROVIDERS } from '../constants.js';

/**
 * 支付扩展公开与用户接口
 */
export default async function paymentUserRoutes(fastify) {
  // 1. 获取已启用的支付渠道列表（公开）
  fastify.get(
    '/providers',
    {
      schema: {
        tags: ['payment'],
        description: '获取已启用的支付渠道与支持场景',
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.providerService.listPublicProviders();
      } catch (error) {
        fastify.log.error(error, '[支付] 获取支付渠道列表失败');
        return reply.code(500).send({ error: '获取支付渠道失败' });
      }
    }
  );

  // 2. 获取上架中的充值套餐（公开）
  fastify.get(
    '/recharge-packages',
    {
      schema: {
        tags: ['payment'],
        description: '获取上架中的法币充值套餐列表',
      },
    },
    async (request, reply) => {
      try {
        return await fastify.payment.listRechargePackages({ includeInactive: false });
      } catch (error) {
        fastify.log.error(error, '[支付] 获取充值套餐失败');
        return reply.code(500).send({ error: '获取充值套餐失败' });
      }
    }
  );

  // 3. 创建充值支付单
  fastify.post(
    '/orders/recharge',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '创建法币充值支付单',
        body: {
          type: 'object',
          required: ['packageId', 'provider'],
          properties: {
            packageId: { type: 'integer' },
            provider: { type: 'string', enum: VALID_PAYMENT_PROVIDERS },
            scene: { type: 'string' },
            returnUrl: { type: 'string', maxLength: 500 },
            openid: { type: 'string', maxLength: 128 },
            idempotencyKey: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { packageId, provider, scene, returnUrl, openid, idempotencyKey } = request.body;
        return await fastify.payment.createRechargeOrder({
          userId: request.user.id,
          packageId,
          provider,
          scene,
          returnUrl,
          openid,
          idempotencyKey: idempotencyKey || request.headers['idempotency-key'] || undefined,
          clientIp: request.ip,
          request,
        });
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付] 创建充值订单失败');
        return reply.code(500).send({ error: '创建支付单失败' });
      }
    }
  );

  // 4. 创建商城商品法币直购支付单
  fastify.post(
    '/orders/shop',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '创建商城商品法币直购支付单',
        body: {
          type: 'object',
          required: ['itemId', 'provider'],
          properties: {
            itemId: { type: 'integer' },
            quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
            receiverId: { type: 'integer' },
            giftMessage: { type: 'string', maxLength: 200 },
            provider: { type: 'string', enum: VALID_PAYMENT_PROVIDERS },
            scene: { type: 'string' },
            returnUrl: { type: 'string', maxLength: 500 },
            openid: { type: 'string', maxLength: 128 },
            idempotencyKey: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const {
          itemId,
          quantity = 1,
          receiverId,
          giftMessage,
          provider,
          scene,
          returnUrl,
          openid,
          idempotencyKey,
        } = request.body;
        return await fastify.payment.createShopOrder({
          userId: request.user.id,
          recipientUserId: receiverId || null,
          itemId,
          quantity,
          giftMessage,
          provider,
          scene,
          returnUrl,
          openid,
          idempotencyKey: idempotencyKey || request.headers['idempotency-key'] || undefined,
          clientIp: request.ip,
          request,
        });
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付] 创建商城直购订单失败');
        return reply.code(500).send({ error: '创建支付单失败' });
      }
    }
  );

  // 5. 获取我的支付订单列表
  fastify.get(
    '/orders',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '获取我的支付记录',
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'integer', default: 1, minimum: 1 },
            limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
            status: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { page, limit, status } = request.query;
        return await fastify.payment.listOrders({
          userId: request.user.id,
          status: status || null,
          page,
          limit,
        });
      } catch (error) {
        fastify.log.error(error, '[支付] 查询我的支付记录失败');
        return reply.code(500).send({ error: '查询支付记录失败' });
      }
    }
  );

  // 6. 轮询支付订单状态（先鉴权校验归属，再触发节流主动查单补单）
  fastify.get(
    '/orders/:orderNo/status',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '查询支付订单最新状态（pending 时自动节流查单补单）',
        params: {
          type: 'object',
          required: ['orderNo'],
          properties: { orderNo: { type: 'string' } },
        },
      },
    },
    async (request, reply) => {
      try {
        // 先读取本地记录并鉴权，严禁未授权用户触发外部支付宝/微信查单接口
        const localOrder = await fastify.payment.getOrderByNo(request.params.orderNo);
        if (!localOrder) {
          return reply.code(404).send({ error: '支付单不存在' });
        }
        const canManage = await fastify.permission.can(request, 'dashboard.extensions');
        if (!canManage && localOrder.userId !== request.user.id) {
          return reply.code(403).send({ error: '无权查看该支付单' });
        }

        const order = await fastify.payment.syncOrderStatus(request.params.orderNo);
        return {
          orderNo: order.orderNo,
          status: order.status,
          amount: order.amount,
          provider: order.provider,
          bizType: order.bizType,
          paidAt: order.paidAt,
          fulfilledAt: order.fulfilledAt,
          expiresAt: order.expiresAt,
        };
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付] 查询订单状态失败');
        return reply.code(500).send({ error: '查询状态失败' });
      }
    }
  );

  // 7. 用户取消待支付订单
  fastify.post(
    '/orders/:orderNo/cancel',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '取消待支付订单',
        params: {
          type: 'object',
          required: ['orderNo'],
          properties: { orderNo: { type: 'string' } },
        },
      },
    },
    async (request, reply) => {
      try {
        const canManage = await fastify.permission.can(request, 'dashboard.extensions');
        const order = await fastify.payment.cancelOrder(request.params.orderNo, {
          userId: request.user.id,
          isAdmin: canManage,
        });
        return { order };
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付] 取消订单失败');
        return reply.code(500).send({ error: '取消订单失败' });
      }
    }
  );
}
