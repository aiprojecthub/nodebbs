import { eq } from 'drizzle-orm';
import db from '../../../db/index.js';
import { membershipOrders } from '../schema.js';
import {
  listPlans,
  listAssignableRoles,
  createPlan,
  updatePlan,
  deletePlan,
  createSku,
  updateSku,
  deleteSku,
  getUserMembershipSummary,
  buyMembershipWithLedger,
  cancelMembershipOrder,
  refundMembershipOrder,
  adminGrantMembership,
  adminRevokeUserMembership,
  adminRevokeGrantOrder,
  listUserMemberships,
  listMembershipOrders,
} from '../services/membershipService.js';
import {
  createMembershipExternalPaymentOrder,
  initiateMembershipExternalRefund,
} from '../services/membershipPaymentService.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../../constants/oplog.js';

/** 共享 Plan 字段 Schema（消除 POST/PATCH 重复定义，已移除空壳 entitlements） */
const PLAN_COMMON_PROPERTIES = {
  name: { type: 'string', maxLength: 100 },
  description: { type: ['string', 'null'] },
  tierLevel: { type: 'integer', minimum: 1 },
  roleId: { type: ['integer', 'string', 'null'] },
  color: { type: ['string', 'null'], maxLength: 20 },
  badgeText: { type: ['string', 'null'], maxLength: 30 },
  features: { type: ['array', 'string'] },
  isActive: { type: 'boolean' },
  displayOrder: { type: 'integer' },
};

/** 共享 SKU 字段 Schema */
const SKU_COMMON_PROPERTIES = {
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
};

const PLAN_ID_PARAMS = {
  type: 'object',
  required: ['planId'],
  properties: { planId: { type: 'integer' } },
};

const SKU_ID_PARAMS = {
  type: 'object',
  required: ['skuId'],
  properties: { skuId: { type: 'integer' } },
};

function recordOplog(fastify, request, payload) {
  if (!fastify.oplog?.add || !request.user?.id) return;
  fastify.oplog
    .add({
      moderatorId: request.user.id,
      ip: request.ip,
      ...payload,
    })
    .catch((err) => fastify.log.warn(err, '[会员管理] 写入操作日志失败'));
}

export default async function membershipRoutes(fastify) {
  // 插件级统一错误处理
  fastify.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({ error: error.message || '请求参数校验失败' });
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }
    fastify.log.error(error, `[会员] ${request.method} ${request.url} 处理失败`);
    if (error.statusCode && error.statusCode > 500 && error.message) {
      return reply.code(error.statusCode).send({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }
    return reply.code(error.statusCode || 500).send({ error: '服务器内部错误，请稍后重试' });
  });

  // ============ 公开 / 用户端接口 ============

  fastify.get('/plans', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['membership'],
      description: '获取会员等级与定价套餐列表',
      querystring: {
        type: 'object',
        properties: { includeInactive: { type: 'boolean' } },
      },
    },
  }, async (request) => {
    const canManage = await fastify.permission.can(request, 'dashboard.extensions');
    const includeInactive =
      canManage &&
      (request.query?.includeInactive === true || request.query?.includeInactive === 'true');
    const items = await listPlans({ includeInactive, fastify });
    return { items };
  });

  fastify.get('/me', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['membership'],
      description: '获取我的会员状态',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    return await getUserMembershipSummary(request.user.id);
  });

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
  }, async (request) => {
    const idempotencyKey =
      request.body?.idempotencyKey || request.headers['idempotency-key'] || null;
    return await buyMembershipWithLedger(fastify, {
      userId: request.user.id,
      skuId: request.body.skuId,
      idempotencyKey,
    });
  });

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
  }, async (request) => {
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
  });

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
          status: {
            type: 'string',
            enum: ['pending', 'fulfilled', 'cancelled', 'refunded', 'revoked'],
          },
          paymentChannel: {
            type: 'string',
            enum: ['ledger', 'external_payment', 'admin_grant', 'admin_revoke'],
          },
          keyword: { type: 'string', maxLength: 128 },
          scope: { type: 'string', enum: ['mine', 'all'], default: 'mine' },
          userId: { type: 'integer' },
        },
      },
    },
  }, async (request) => {
    const {
      page = 1,
      limit = 20,
      status = null,
      paymentChannel = null,
      keyword = null,
      scope = 'mine',
      userId = null,
    } = request.query;
    const canManage = await fastify.permission.can(request, 'dashboard.extensions');
    const isAllScope = canManage && (scope === 'all' || Boolean(userId));
    const targetUserId = isAllScope ? (userId || null) : request.user.id;
    return await listMembershipOrders({
      userId: targetUserId,
      status,
      paymentChannel,
      keyword,
      page,
      limit,
      includeCanRevoke: isAllScope,
      fastify,
    });
  });

  // ============ 管理后台接口（带审计操作日志） ============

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
          autoCreateRole: { type: 'boolean' },
          ...PLAN_COMMON_PROPERTIES,
        },
      },
    },
  }, async (request) => {
    const plan = await createPlan(fastify, request.body);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: plan.id,
      targetLabel: `会员等级: ${plan.name}`,
      reason: '创建会员等级',
      metadata: { op: 'create_plan', slug: plan.slug, tierLevel: plan.tierLevel, roleId: plan.roleId },
    });
    return plan;
  });

  fastify.patch('/admin/plans/:planId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '更新会员等级',
      security: [{ bearerAuth: [] }],
      params: PLAN_ID_PARAMS,
      body: {
        type: 'object',
        properties: PLAN_COMMON_PROPERTIES,
      },
    },
  }, async (request) => {
    const plan = await updatePlan(fastify, request.params.planId, request.body);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: plan.id,
      targetLabel: `会员等级: ${plan.name}`,
      reason: '更新会员等级配置',
      metadata: { op: 'update_plan', tierLevel: plan.tierLevel, roleId: plan.roleId },
    });
    return plan;
  });

  fastify.delete('/admin/plans/:planId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '删除会员等级',
      security: [{ bearerAuth: [] }],
      params: PLAN_ID_PARAMS,
    },
  }, async (request) => {
    const res = await deletePlan(request.params.planId, fastify);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: request.params.planId,
      targetLabel: `会员等级 #${request.params.planId}`,
      reason: '删除会员等级',
      metadata: { op: 'delete_plan' },
    });
    return res;
  });

  fastify.post('/admin/plans/:planId/skus', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '为会员等级新增周期定价规格',
      security: [{ bearerAuth: [] }],
      params: PLAN_ID_PARAMS,
      body: {
        type: 'object',
        required: ['name'],
        properties: SKU_COMMON_PROPERTIES,
      },
    },
  }, async (request) => {
    const sku = await createSku(request.params.planId, request.body, fastify);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: sku.id,
      targetLabel: `会员套餐: ${sku.name}`,
      reason: '新增会员周期套餐',
      metadata: { op: 'create_sku', planId: request.params.planId, billingCycle: sku.billingCycle },
    });
    return sku;
  });

  fastify.patch('/admin/skus/:skuId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '更新周期定价规格',
      security: [{ bearerAuth: [] }],
      params: SKU_ID_PARAMS,
      body: {
        type: 'object',
        properties: SKU_COMMON_PROPERTIES,
      },
    },
  }, async (request) => {
    const sku = await updateSku(request.params.skuId, request.body, fastify);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: sku.id,
      targetLabel: `会员套餐: ${sku.name}`,
      reason: '更新会员周期套餐',
      metadata: { op: 'update_sku', planId: sku.planId },
    });
    return sku;
  });

  fastify.delete('/admin/skus/:skuId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '删除周期定价规格',
      security: [{ bearerAuth: [] }],
      params: SKU_ID_PARAMS,
    },
  }, async (request) => {
    const res = await deleteSku(request.params.skuId, fastify);
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_PLAN_UPDATE,
      targetType: OPLOG_TARGET_TYPES.SETTING,
      targetId: request.params.skuId,
      targetLabel: `会员套餐 #${request.params.skuId}`,
      reason: '删除会员周期套餐',
      metadata: { op: 'delete_sku' },
    });
    return res;
  });

  fastify.get('/admin/roles', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '获取可供会员等级绑定的非系统 RBAC 角色列表（无需额外 dashboard.roles 权限）',
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    return await listAssignableRoles();
  });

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
          status: { type: 'string', enum: ['active', 'expired', 'revoked'] },
        },
      },
    },
  }, async (request) => {
    const { page = 1, limit = 20, userId = null, planId = null, status = null } = request.query;
    return await listUserMemberships({ page, limit, userId, planId, status });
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
  }, async (request) => {
    const result = await adminGrantMembership(fastify, {
      operatorUserId: request.user.id,
      userId: request.body.userId,
      planId: request.body.planId,
      durationDays: request.body.durationDays,
      reason: request.body.reason,
    });
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_GRANT,
      targetType: OPLOG_TARGET_TYPES.USER,
      targetId: request.body.userId,
      reason: request.body.reason || '管理员手动授予会员',
      metadata: {
        planId: request.body.planId,
        durationDays: request.body.durationDays ?? null,
        orderNo: result.order?.orderNo,
      },
    });
    return result;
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
        properties: { reason: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (request) => {
    const result = await adminRevokeUserMembership(fastify, {
      operatorUserId: request.user.id,
      userMembershipId: request.params.id,
      reason: request.body?.reason,
    });
    recordOplog(fastify, request, {
      action: OPLOG_ACTIONS.MEMBERSHIP_REVOKE,
      targetType: OPLOG_TARGET_TYPES.USER,
      targetId: result.record.userId,
      previousStatus: result.previousStatus,
      newStatus: 'revoked',
      reason: result.reason,
      metadata: {
        scope: 'membership',
        userMembershipId: result.record.id,
        planId: result.record.planId,
        orderNo: result.order?.orderNo || null,
      },
    });
    return result;
  });

  fastify.post('/admin/orders/:orderNo/revoke', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员单笔撤回后台手动授予订单（自动重算会员有效期与 RBAC 角色）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: { orderNo: { type: 'string' } },
      },
      body: {
        type: 'object',
        properties: { reason: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (request) => {
    const result = await adminRevokeGrantOrder(fastify, {
      operatorUserId: request.user.id,
      orderNo: request.params.orderNo,
      reason: request.body?.reason,
    });
    if (!result.alreadyRevoked && result.order?.userId) {
      recordOplog(fastify, request, {
        action: OPLOG_ACTIONS.MEMBERSHIP_REVOKE,
        targetType: OPLOG_TARGET_TYPES.USER,
        targetId: result.order.userId,
        previousStatus: 'fulfilled',
        newStatus: 'revoked',
        reason: result.reason,
        metadata: {
          scope: 'order',
          orderNo: result.order.orderNo,
          planId: result.order.planId,
          stillActive: result.stillActive,
        },
      });
    }
    return result;
  });

  fastify.post('/admin/orders/:orderNo/refund', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员对会员订单执行退款（支持站内货币冲正与外部法币原路全额退款，自动回退时长与 RBAC 角色）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: { orderNo: { type: 'string' } },
      },
      body: {
        type: 'object',
        properties: { reason: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (request) => {
    const reason = request.body?.reason || '管理员会员退款';
    const externalResult = await initiateMembershipExternalRefund(fastify, {
      orderNo: request.params.orderNo,
      reason,
      operatorUserId: request.user.id,
      request,
    });
    const result =
      externalResult ||
      (await refundMembershipOrder(fastify, request.params.orderNo, {
        reason,
        forbidExternalPayment: true,
      }));
    if (!result.alreadyRefunded && result.order?.userId) {
      recordOplog(fastify, request, {
        action: OPLOG_ACTIONS.MEMBERSHIP_REFUND,
        targetType: OPLOG_TARGET_TYPES.USER,
        targetId: result.order.userId,
        previousStatus: 'fulfilled',
        newStatus: result.asyncPending ? 'refund_pending' : 'refunded',
        reason,
        metadata: {
          orderNo: result.order.orderNo,
          amount: result.order.settledAmount,
          ...(result.paymentOrderNo ? { paymentOrderNo: result.paymentOrderNo } : {}),
        },
      });
    }
      return result;
  });

  fastify.post('/admin/orders/:orderNo/cancel', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['membership', 'admin'],
      description: '管理员手动关闭待支付会员订单（若关联外部支付单会自动查单并同步关单）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: { orderNo: { type: 'string' } },
      },
      body: {
        type: 'object',
        properties: { reason: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (request, reply) => {
    const { orderNo } = request.params;
    const reason = request.body?.reason || '管理员手动关闭待支付订单';
    const [order] = await db
      .select()
      .from(membershipOrders)
      .where(eq(membershipOrders.orderNo, orderNo))
      .limit(1);

    if (!order) {
      return reply.code(404).send({ error: '会员订单不存在' });
    }
    if (order.status !== 'pending') {
      return reply.code(409).send({ error: `订单当前状态为 ${order.status}，无法取消` });
    }

    if (order.paymentOrderNo && fastify.payment?.cancelOrder) {
      const payOrder = await fastify.payment.cancelOrder(order.paymentOrderNo, {
        userId: request.user.id,
        isAdmin: true,
      });
      return {
        cancelled: payOrder.status !== 'paid',
        paymentStatus: payOrder.status,
        order: payOrder,
      };
    }

    return await cancelMembershipOrder(orderNo, { reason });
  });
}
