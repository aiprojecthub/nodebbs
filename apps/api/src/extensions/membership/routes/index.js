import {
  listPlans,
  createPlan,
  updatePlan,
  deletePlan,
  createSku,
  updateSku,
  deleteSku,
  getUserMembershipSummary,
  buyMembershipWithLedger,
  refundMembershipOrder,
  adminGrantMembership,
  adminRevokeUserMembership,
  listUserMemberships,
  listMembershipOrders,
} from '../services/membershipService.js';
import { createMembershipExternalPaymentOrder } from '../services/membershipPaymentService.js';

export default async function membershipRoutes(fastify) {
  // ============ 公开 / 用户端接口 ============

  // 获取会员等级与周期定价列表
  fastify.get('/plans', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['membership'],
      description: '获取会员等级与定价套餐列表',
      querystring: {
        type: 'object',
        properties: {
          includeInactive: { type: 'boolean' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const canManage = await fastify.permission.can(request, 'dashboard.extensions');
      const includeInactive =
        canManage &&
        (request.query?.includeInactive === true || request.query?.includeInactive === 'true');
      const items = await listPlans({ includeInactive });
      return { items };
    } catch (error) {
      fastify.log.error(error, '[会员] 获取等级列表失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 获取当前用户的会员状态与顺延队列
  fastify.get('/me', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['membership'],
      description: '获取我的会员状态、队列与权益',
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return await getUserMembershipSummary(fastify, request.user.id);
    } catch (error) {
      fastify.log.error(error, '[会员] 获取个人会员状态失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 使用站内货币购买/续费/升级会员
  fastify.post('/buy', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['membership'],
      description: '使用站内货币开通或续费会员',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['skuId'],
        properties: {
          skuId: { type: 'integer' },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const idempotencyKey =
        request.body?.idempotencyKey || request.headers['idempotency-key'] || null;
      return await buyMembershipWithLedger(fastify, {
        userId: request.user.id,
        skuId: request.body.skuId,
        idempotencyKey,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员] 余额开通失败');
      return reply.code(500).send({ error: '开通失败' });
    }
  });

  // 人民币在线支付（支付宝 / 微信支付）开通会员
  fastify.post('/orders/pay', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['membership'],
      description: '创建会员法币直购支付单（支付宝 / 微信支付）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['skuId', 'provider'],
        properties: {
          skuId: { type: 'integer' },
          provider: { type: 'string', minLength: 1, maxLength: 30 },
          scene: { type: 'string' },
          returnUrl: { type: 'string', maxLength: 500 },
          openid: { type: 'string', maxLength: 128 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { skuId, provider, scene, returnUrl, openid } = request.body;
      return await createMembershipExternalPaymentOrder(fastify, {
        userId: request.user.id,
        skuId,
        provider,
        scene,
        returnUrl,
        openid,
        idempotencyKey: request.body?.idempotencyKey || request.headers['idempotency-key'] || null,
        clientIp: request.ip,
        request,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员] 创建支付单失败');
      return reply.code(500).send({ error: '创建支付单失败' });
    }
  });

  // 获取会员订单列表（用户查本人，管理员传 scope=all 查全站）
  fastify.get('/orders', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['membership'],
      description: '获取会员订单列表',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
          status: { type: 'string', enum: ['pending', 'fulfilled', 'cancelled', 'refunded'] },
          scope: { type: 'string', enum: ['mine', 'all'], default: 'mine' },
          userId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { page = 1, limit = 20, status = null, scope = 'mine', userId = null } = request.query;
      const canManage = await fastify.permission.can(request, 'dashboard.extensions');
      const isAllScope = canManage && (scope === 'all' || Boolean(userId));
      const targetUserId = isAllScope ? (userId || null) : request.user.id;
      return await listMembershipOrders({ userId: targetUserId, status, page, limit });
    } catch (error) {
      fastify.log.error(error, '[会员] 查询订单失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // ============ 管理后台接口 ============

  // 创建会员等级（支持 autoCreateRole 一键创建同名 RBAC 角色）
  fastify.post('/admin/plans', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '创建会员等级',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['slug', 'name'],
        properties: {
          slug: { type: 'string', maxLength: 50 },
          name: { type: 'string', maxLength: 100 },
          description: { type: 'string' },
          tierLevel: { type: 'integer', minimum: 1 },
          roleId: { type: ['integer', 'null'] },
          autoCreateRole: { type: 'boolean' },
          color: { type: 'string', maxLength: 20 },
          icon: { type: 'string', maxLength: 50 },
          badgeText: { type: 'string', maxLength: 30 },
          features: { type: ['array', 'string'] },
          entitlements: { type: 'object' },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await createPlan(fastify, request.body);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 创建等级失败');
      return reply.code(500).send({ error: '创建失败' });
    }
  });

  fastify.patch('/admin/plans/:planId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '更新会员等级',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['planId'],
        properties: { planId: { type: 'integer' } },
      },
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 100 },
          description: { type: ['string', 'null'] },
          tierLevel: { type: 'integer', minimum: 1 },
          roleId: { type: ['integer', 'string', 'null'] },
          color: { type: ['string', 'null'], maxLength: 20 },
          icon: { type: 'string', maxLength: 50 },
          badgeText: { type: ['string', 'null'], maxLength: 30 },
          features: { type: ['array', 'string'] },
          entitlements: { type: 'object' },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await updatePlan(fastify, request.params.planId, request.body);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 更新等级失败');
      return reply.code(500).send({ error: '更新失败' });
    }
  });

  fastify.delete('/admin/plans/:planId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '删除会员等级（已有持有或订单记录则拒绝）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['planId'],
        properties: { planId: { type: 'integer' } },
      },
    },
  }, async (request, reply) => {
    try {
      return await deletePlan(request.params.planId);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 删除等级失败');
      return reply.code(500).send({ error: '删除失败' });
    }
  });

  // SKU 管理
  fastify.post('/admin/plans/:planId/skus', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '为会员等级新增周期定价规格',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['planId'],
        properties: { planId: { type: 'integer' } },
      },
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 80 },
          billingCycle: { type: 'string', enum: ['monthly', 'quarterly', 'yearly', 'lifetime', 'custom'] },
          durationDays: { type: ['integer', 'string', 'null'] },
          allowLedgerPay: { type: 'boolean' },
          price: { type: 'integer', minimum: 0 },
          currencyCode: { type: 'string', maxLength: 20 },
          fiatPriceFen: { type: ['integer', 'string', 'null'] },
          originalFiatPriceFen: { type: ['integer', 'string', 'null'] },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await createSku(request.params.planId, request.body);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 创建周期定价失败');
      return reply.code(500).send({ error: '创建失败' });
    }
  });

  fastify.patch('/admin/skus/:skuId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '更新周期定价规格',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['skuId'],
        properties: { skuId: { type: 'integer' } },
      },
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 80 },
          billingCycle: { type: 'string', enum: ['monthly', 'quarterly', 'yearly', 'lifetime', 'custom'] },
          durationDays: { type: ['integer', 'string', 'null'] },
          allowLedgerPay: { type: 'boolean' },
          price: { type: 'integer', minimum: 0 },
          currencyCode: { type: 'string', maxLength: 20 },
          fiatPriceFen: { type: ['integer', 'string', 'null'] },
          originalFiatPriceFen: { type: ['integer', 'string', 'null'] },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await updateSku(request.params.skuId, request.body);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 更新周期定价失败');
      return reply.code(500).send({ error: '更新失败' });
    }
  });

  fastify.delete('/admin/skus/:skuId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '删除周期定价规格',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['skuId'],
        properties: { skuId: { type: 'integer' } },
      },
    },
  }, async (request, reply) => {
    try {
      return await deleteSku(request.params.skuId);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 删除周期定价失败');
      return reply.code(500).send({ error: '删除失败' });
    }
  });

  // 用户会员列表、手动授予与撤销
  fastify.get('/admin/members', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '查询用户会员记录列表',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
          userId: { type: 'integer' },
          planId: { type: 'integer' },
          status: { type: 'string', enum: ['active', 'paused', 'queued', 'expired', 'revoked'] },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { page = 1, limit = 20, userId = null, planId = null, status = null } = request.query;
      return await listUserMemberships({ page, limit, userId, planId, status });
    } catch (error) {
      fastify.log.error(error, '[会员管理] 查询会员列表失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  fastify.post('/admin/grant', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员手动授予用户会员时长',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['userId', 'planId'],
        properties: {
          userId: { type: 'integer' },
          planId: { type: 'integer' },
          durationDays: { type: ['integer', 'string', 'null'] },
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await adminGrantMembership(fastify, {
        operatorUserId: request.user.id,
        userId: request.body.userId,
        planId: request.body.planId,
        durationDays: request.body.durationDays,
        reason: request.body.reason,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 手动授予失败');
      return reply.code(500).send({ error: '授予失败' });
    }
  });

  fastify.post('/admin/members/:id/revoke', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员撤销指定用户会员记录',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer' } },
      },
      body: {
        type: 'object',
        properties: {
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await adminRevokeUserMembership(fastify, {
        operatorUserId: request.user.id,
        userMembershipId: request.params.id,
        reason: request.body?.reason,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 撤销失败');
      return reply.code(500).send({ error: '撤销失败' });
    }
  });

  // 管理员退款站内余额结算的会员订单
  fastify.post('/admin/orders/:orderNo/refund', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员对站内余额结算的会员订单执行退款（自动回退时长与 RBAC 角色）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: { orderNo: { type: 'string' } },
      },
      body: {
        type: 'object',
        properties: {
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      return await refundMembershipOrder(fastify, request.params.orderNo, {
        reason: request.body?.reason || '管理员会员退款',
        forbidExternalPayment: true,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[会员管理] 订单退款失败');
      return reply.code(500).send({ error: '退款失败' });
    }
  });
}
