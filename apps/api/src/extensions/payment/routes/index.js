/**
 * 支付扩展公开与用户接口（纯通用收单：渠道查询 / 订单列表 / 状态同步 / 取消订单）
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

  // 2. 获取我的支付订单列表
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
            bizType: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { page, limit, status, bizType } = request.query;
        return await fastify.payment.listOrders({
          userId: request.user.id,
          status: status || null,
          bizType: bizType || null,
          page,
          limit,
        });
      } catch (error) {
        fastify.log.error(error, '[支付] 查询我的支付记录失败');
        return reply.code(500).send({ error: '查询支付记录失败' });
      }
    }
  );

  // 3. 轮询支付订单状态（先鉴权校验归属，再触发节流主动查单补单）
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

  // 3.5 获取待支付订单的收银台载荷（支持用户关闭收银台后「继续支付」）
  fastify.get(
    '/orders/:orderNo/checkout',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['payment'],
        description: '获取待支付订单的收银台支付载荷（用于继续支付）',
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
        return await fastify.payment.getCheckoutPayload(request.params.orderNo, {
          userId: request.user.id,
          isAdmin: canManage,
        });
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[支付] 获取收银台载荷失败');
        return reply.code(500).send({ error: '获取支付信息失败' });
      }
    }
  );

  // 4. 用户取消待支付订单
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
