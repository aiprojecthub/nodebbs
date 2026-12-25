import {
  getShopItems,
  getShopItemById,
  buyItem,
  getUserItems,
  equipItem,
  unequipItem,
  createShopItem,
  updateShopItem,
  deleteShopItem,
  giftItem,
  getEquippedAvatarFrame,
  getShopOrders,
  shipOrder,
  adminGrantShopItem,
  adminRevokeShopGrant,
  cleanupStalePendingShopOrders,
} from '../services/shopService.js';
import {
  VALID_SHOP_ITEM_TYPES,
  VALID_SHOP_ORDER_STATUSES,
  VALID_BUYER_FORM_TYPES,
  SHOP_ITEM_STATUS_FILTERS,
  VALID_SHOP_ITEM_STATUS_FILTERS,
} from '../constants.js';
import {
  listItemCodes,
  importCodesToPool,
  updatePoolCodeStatus,
  deletePoolCode,
} from '../services/codePoolService.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../../constants/oplog.js';
import {
  createShopExternalPaymentOrder,
  initiateShopExternalRefund,
} from '../services/shopPaymentService.js';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { and, eq } from 'drizzle-orm';

/** 共享商品创建/编辑字段 Schema */
const SHOP_ITEM_BODY_PROPERTIES = {
  type: { type: 'string', enum: VALID_SHOP_ITEM_TYPES },
  name: { type: 'string', maxLength: 100 },
  description: { type: 'string' },
  allowLedgerPay: { type: 'boolean' },
  price: { type: 'integer', minimum: 0 },
  currencyCode: { type: 'string' },
  fiatPriceFen: { type: ['integer', 'string', 'null'] },
  imageUrl: { type: 'string' },
  stock: { type: ['integer', 'string', 'null'] },
  durationDays: { type: ['integer', 'string', 'null'] },
  isGiftable: { type: 'boolean' },
  buyerFormType: { type: 'string', enum: VALID_BUYER_FORM_TYPES },
  isActive: { type: 'boolean' },
  displayOrder: { type: 'integer' },
  metadata: { type: ['string', 'null'] },
};

const ITEM_ID_PARAMS = {
  type: 'object',
  required: ['itemId'],
  properties: { itemId: { type: 'integer' } },
};

const USER_ITEM_ID_PARAMS = {
  type: 'object',
  required: ['userItemId'],
  properties: { userItemId: { type: 'integer' } },
};

const ORDER_NO_PARAMS = {
  type: 'object',
  required: ['orderNo'],
  properties: { orderNo: { type: 'string' } },
};

export default async function shopRoutes(fastify) {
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
    fastify.log.error(error, `[商城] ${request.method} ${request.url} 处理失败`);
    if (error.statusCode && error.statusCode > 500 && error.message) {
      return reply.code(error.statusCode).send({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }
    return reply.code(error.statusCode || 500).send({ error: '服务器内部错误，请稍后重试' });
  });

  // ============ 公开/用户接口 ============

  fastify.get('/items', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['shop'],
      description: '获取商店商品列表',
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1 },
          limit: { type: 'integer', default: 20 },
          type: { type: 'string' },
          includeInactive: { type: 'boolean' },
          status: { type: 'string', enum: VALID_SHOP_ITEM_STATUS_FILTERS },
        },
      },
    },
  }, async (request) => {
    const { page = 1, limit = 20, type = null, includeInactive = false, status = null } = request.query;
    const canManageShop = await fastify.permission.can(request, 'dashboard.extensions');

    let isActiveFilter = true;
    if (canManageShop) {
      if (status === SHOP_ITEM_STATUS_FILTERS.ALL) isActiveFilter = null;
      else if (status === SHOP_ITEM_STATUS_FILTERS.ACTIVE) isActiveFilter = true;
      else if (status === SHOP_ITEM_STATUS_FILTERS.INACTIVE) isActiveFilter = false;
      else if (includeInactive === true || includeInactive === 'true') isActiveFilter = null;
    }

    const isAdminManagementQuery =
      canManageShop &&
      (Boolean(status) || includeInactive === true || includeInactive === 'true');

    return await getShopItems({
      page,
      limit,
      type,
      isActive: isActiveFilter,
      includeStats: isAdminManagementQuery,
      userId: request.user?.id || null,
      shop: fastify.shop,
    });
  });

  fastify.get('/items/:itemId', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['shop'],
      description: '获取单个商品详情',
      params: ITEM_ID_PARAMS,
    },
  }, async (request, reply) => {
    const canManageShop = await fastify.permission.can(request, 'dashboard.extensions');
    const item = await getShopItemById(request.params.itemId, {
      includeInactive: canManageShop,
      userId: request.user?.id || null,
      shop: fastify.shop,
    });
    if (!item) return reply.code(404).send({ error: '商品不存在' });
    return item;
  });

  fastify.post('/items/:itemId/buy', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '购买商品（站内货币结算）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          idempotencyKey: { type: 'string', maxLength: 128 },
          buyerFormData: { type: ['object', 'null'] },
        },
      },
    },
  }, async (request) => {
    const { quantity = 1, buyerFormData = null } = request.body || {};
    const idempotencyKey =
      request.body?.idempotencyKey || request.headers['idempotency-key'] || null;
    await cleanupStalePendingShopOrders({
      recipientUserId: request.user.id,
      itemId: request.params.itemId,
      payment: fastify.payment,
    });
    return await buyItem(request.user.id, request.params.itemId, quantity, {
      ledger: fastify.ledger,
      shop: fastify.shop,
      idempotencyKey,
      buyerFormData,
    });
  });

  fastify.post('/items/:itemId/gift', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '赠送商品给其他用户',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          recipientId: { type: 'integer', minimum: 1 },
          receiverId: { type: 'integer', minimum: 1 },
          message: { type: 'string', maxLength: 200 },
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          idempotencyKey: { type: 'string', maxLength: 128 },
          buyerFormData: { type: ['object', 'null'] },
        },
      },
    },
  }, async (request, reply) => {
    const { recipientId, receiverId, message, quantity = 1, buyerFormData = null } = request.body || {};
    const targetRecipientId = recipientId ?? receiverId;
    if (!targetRecipientId) {
      return reply.code(400).send({ error: '请指定获赠用户' });
    }
    const idempotencyKey =
      request.body?.idempotencyKey || request.headers['idempotency-key'] || null;
    await cleanupStalePendingShopOrders({
      recipientUserId: targetRecipientId,
      itemId: request.params.itemId,
      payment: fastify.payment,
    });
    return await giftItem(request.user.id, targetRecipientId, request.params.itemId, message, quantity, {
      ledger: fastify.ledger,
      shop: fastify.shop,
      idempotencyKey,
      buyerFormData,
    });
  });

  fastify.get('/my-items', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '获取我的背包物品',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1 },
          limit: { type: 'integer', default: 50 },
          type: { type: 'string' },
        },
      },
    },
  }, async (request) => {
    const { page = 1, limit = 50, type = null } = request.query;
    return await getUserItems(request.user.id, { page, limit, type }, { shop: fastify.shop });
  });

  fastify.post('/my-items/:userItemId/equip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '装备物品',
      security: [{ bearerAuth: [] }],
      params: USER_ITEM_ID_PARAMS,
    },
  }, async (request) => {
    const result = await equipItem(request.user.id, request.params.userItemId);
    const avatarFrame = await getEquippedAvatarFrame(request.user.id);
    return { ...result, avatarFrame };
  });

  fastify.post('/my-items/:userItemId/unequip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '卸下物品',
      security: [{ bearerAuth: [] }],
      params: USER_ITEM_ID_PARAMS,
    },
  }, async (request) => {
    const result = await unequipItem(request.user.id, request.params.userItemId);
    const avatarFrame = await getEquippedAvatarFrame(request.user.id);
    return { ...result, avatarFrame };
  });

  fastify.get('/users/:userId/avatar-frame', {
    schema: {
      tags: ['shop'],
      description: '获取用户当前装备的头像框',
      params: {
        type: 'object',
        required: ['userId'],
        properties: { userId: { type: 'integer' } },
      },
    },
  }, async (request) => {
    return { avatarFrame: await getEquippedAvatarFrame(request.params.userId) };
  });

  // ============ 订单接口 ============

  fastify.get('/orders', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '获取商城订单列表',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
          status: { type: 'string', enum: VALID_SHOP_ORDER_STATUSES },
          paymentChannel: { type: 'string', enum: ['ledger', 'external_payment', 'admin_grant'] },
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
    const canManageShop = await fastify.permission.can(request, 'dashboard.extensions');
    const isAllScope = canManageShop && (scope === 'all' || Boolean(userId));
    const targetUserId = isAllScope ? (userId || null) : request.user.id;
    return await getShopOrders({
      userId: targetUserId,
      viewerUserId: request.user.id,
      status,
      paymentChannel,
      keyword,
      page,
      limit,
      isAdmin: isAllScope,
      ledger: fastify.ledger,
    });
  });

  fastify.post('/orders/pay', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '使用外部支付渠道直接购买商城商品（法币直购）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['itemId', 'provider'],
        properties: {
          itemId: { type: 'integer' },
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          recipientId: { type: 'integer', minimum: 1 },
          receiverId: { type: 'integer', minimum: 1 },
          giftMessage: { type: 'string', maxLength: 200 },
          buyerFormData: { type: ['object', 'null'] },
          provider: { type: 'string', minLength: 1, maxLength: 30 },
          scene: { type: 'string' },
          returnUrl: { type: 'string', maxLength: 500 },
          openid: { type: 'string', maxLength: 128 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request, reply) => {
    const {
      itemId,
      quantity = 1,
      recipientId = null,
      receiverId = null,
      giftMessage = null,
      buyerFormData = null,
      provider,
      scene,
      returnUrl,
      openid,
    } = request.body;
    const targetRecipientId = recipientId ?? receiverId ?? null;

    if (targetRecipientId && targetRecipientId === request.user.id) {
      return reply.code(400).send({ error: '不能赠送给自己，请直接购买' });
    }
    if (targetRecipientId) {
      const [receiver] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, targetRecipientId), eq(users.isDeleted, false)))
        .limit(1);
      if (!receiver) return reply.code(404).send({ error: '接收用户不存在' });
    }

    await cleanupStalePendingShopOrders({
      recipientUserId: targetRecipientId || request.user.id,
      itemId,
      payment: fastify.payment,
    });

    return await createShopExternalPaymentOrder(fastify, {
      userId: request.user.id,
      recipientUserId: targetRecipientId || request.user.id,
      itemId,
      quantity,
      giftMessage,
      buyerFormData,
      provider,
      scene,
      returnUrl,
      openid,
      idempotencyKey: request.body?.idempotencyKey || request.headers['idempotency-key'] || null,
      clientIp: request.ip,
      request,
    });
  });

  // ============ 管理员接口 ============

  fastify.post('/items', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '创建商品（管理员）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name', 'type'],
        properties: SHOP_ITEM_BODY_PROPERTIES,
      },
    },
  }, async (request) => {
    return await createShopItem(request.body, { shop: fastify.shop });
  });

  fastify.patch('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '更新商品（管理员）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: SHOP_ITEM_BODY_PROPERTIES,
      },
    },
  }, async (request) => {
    return await updateShopItem(request.params.itemId, request.body, { shop: fastify.shop });
  });

  fastify.delete('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除商品（管理员）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
    },
  }, async (request) => {
    return await deleteShopItem(request.params.itemId);
  });

  fastify.post('/admin/items/:itemId/grant', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员手动发放商城物品给指定用户',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'integer' },
          durationDays: { type: ['integer', 'string', 'null'] },
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request) => {
    const { userId, durationDays, reason = '' } = request.body;
    const res = await adminGrantShopItem({
      operatorUserId: request.user.id,
      userId,
      itemId: request.params.itemId,
      durationDays,
      reason,
      shop: fastify.shop,
    });
    fastify.oplog
      ?.add({
        action: OPLOG_ACTIONS.SHOP_GRANT,
        targetType: OPLOG_TARGET_TYPES.USER,
        targetId: userId,
        moderatorId: request.user.id,
        reason: reason || '管理员手动发放商城物品',
        metadata: {
          itemId: request.params.itemId,
          durationDays: durationDays ?? null,
          orderNo: res?.order?.orderNo || null,
        },
        ip: request.ip,
      })
      .catch(() => {});
    return res;
  });

  fastify.post('/orders/:orderNo/ship', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员标记实物/人工订单发货并完成',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
      body: {
        type: 'object',
        properties: {
          carrier: { type: 'string', maxLength: 60 },
          trackingNo: { type: 'string', maxLength: 100 },
          remark: { type: 'string', maxLength: 300 },
        },
      },
    },
  }, async (request) => {
    const { carrier = '', trackingNo = '', remark = '' } = request.body || {};
    const res = await shipOrder(request.params.orderNo, {
      carrier,
      trackingNo,
      remark,
      operatorUserId: request.user.id,
    });
    if (res?.order?.buyerUserId || res?.order?.recipientUserId) {
      fastify.oplog
        ?.add({
          action: OPLOG_ACTIONS.SHOP_SHIP,
          targetType: OPLOG_TARGET_TYPES.USER,
          targetId: res.order.recipientUserId || res.order.buyerUserId,
          moderatorId: request.user.id,
          reason: remark || '管理员发货',
          metadata: { orderNo: request.params.orderNo, carrier, trackingNo },
          ip: request.ip,
        })
        .catch(() => {});
    }
    return res;
  });

  fastify.post('/orders/:orderNo/refund', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员对商城订单执行退款（支持站内货币冲正与外部法币原路全额退款）',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
      body: {
        type: 'object',
        properties: {
          reason: { type: 'string', maxLength: 200 },
          restock: { type: 'boolean', default: false },
          force: { type: 'boolean', default: false },
        },
      },
    },
  }, async (request) => {
    const { reason = '管理员订单退款', restock = false, force = false } = request.body || {};
    const externalResult = await initiateShopExternalRefund(fastify, {
      orderNo: request.params.orderNo,
      reason,
      restock,
      operatorUserId: request.user.id,
      request,
    });
    const res =
      externalResult ||
      (await fastify.shop.refundOrder(request.params.orderNo, {
        reason,
        restock,
        force,
        forbidExternalPayment: true,
      }));
    if (!res?.alreadyRefunded) {
      const uid = res?.order?.buyerUserId || res?.order?.recipientUserId || 0;
      fastify.oplog
        ?.add({
          action: OPLOG_ACTIONS.SHOP_REFUND,
          targetType: OPLOG_TARGET_TYPES.USER,
          targetId: uid,
          moderatorId: request.user.id,
          reason,
          metadata: {
            orderNo: request.params.orderNo,
            restock: Boolean(restock),
            asyncPending: Boolean(res?.asyncPending),
          },
          ip: request.ip,
        })
        .catch(() => {});
    }
    return res;
  });

  fastify.post('/orders/:orderNo/revoke', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员单笔撤回商城手动发放（admin_grant）记录并重算用户权益',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
      body: {
        type: 'object',
        properties: {
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request) => {
    const { reason = '管理员撤回手动发放' } = request.body || {};
    const res = await adminRevokeShopGrant(request.params.orderNo, {
      operatorUserId: request.user.id,
      reason,
      shop: fastify.shop,
    });
    if (!res?.alreadyRevoked) {
      const uid = res?.order?.recipientUserId || res?.order?.buyerUserId || 0;
      fastify.oplog
        ?.add({
          action: OPLOG_ACTIONS.SHOP_REVOKE,
          targetType: OPLOG_TARGET_TYPES.USER,
          targetId: uid,
          moderatorId: request.user.id,
          reason,
          metadata: { orderNo: request.params.orderNo },
          ip: request.ip,
        })
        .catch(() => {});
    }
    return res;
  });

  // ============ 卡密池管理（管理员） ============

  fastify.get('/items/:itemId/codes', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '查看商品卡密池列表与统计',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
          status: { type: 'string', enum: ['available', 'claimed', 'disabled'] },
        },
      },
    },
  }, async (request) => {
    const { page = 1, limit = 20, status = null } = request.query;
    return await listItemCodes(request.params.itemId, { page, limit, status });
  });

  fastify.post('/items/:itemId/codes/import', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '批量导入卡密到商品卡密池',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          rawText: { type: 'string', maxLength: 200000 },
          items: {
            type: 'array',
            maxItems: 1000,
            items: {
              type: 'object',
              required: ['code'],
              properties: {
                code: { type: 'string', minLength: 1, maxLength: 500 },
                secret: { type: ['string', 'null'], maxLength: 500 },
                note: { type: ['string', 'null'], maxLength: 200 },
              },
            },
          },
          note: { type: ['string', 'null'], maxLength: 200 },
        },
      },
    },
  }, async (request) => {
    return await importCodesToPool(request.params.itemId, request.body || {});
  });

  fastify.patch('/codes/:codeId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '启用或停用未发放卡密',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['codeId'],
        properties: { codeId: { type: 'integer' } },
      },
      body: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['available', 'disabled'] },
        },
      },
    },
  }, async (request) => {
    return await updatePoolCodeStatus(request.params.codeId, request.body.status);
  });

  fastify.delete('/codes/:codeId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除单条未发放卡密',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['codeId'],
        properties: { codeId: { type: 'integer' } },
      },
    },
  }, async (request) => {
    return await deletePoolCode(request.params.codeId);
  });
}
