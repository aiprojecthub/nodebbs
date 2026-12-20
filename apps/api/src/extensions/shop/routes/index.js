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
  useItem,
  getShopOrders,
  shipOrder,
  confirmOrderReceipt,
  adminGrantShopItem,
} from '../services/shopService.js';
import {
  VALID_FULFILLMENT_MODES,
  VALID_STOCK_MODES,
  VALID_SHOP_ORDER_STATUSES,
  SHOP_ITEM_STATUS_FILTERS,
  VALID_SHOP_ITEM_STATUS_FILTERS,
} from '../constants.js';
import {
  listItemCodes,
  importCodesToPool,
  updatePoolCodeStatus,
  deletePoolCode,
  getOrderDeliverables,
} from '../services/codePoolService.js';
import { shopOrders } from '../schema.js';
import { createShopExternalPaymentOrder } from '../services/shopPaymentService.js';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { eq } from 'drizzle-orm';

/** 共享商品创建/编辑字段 Schema（避免 POST 与 PATCH 重复维护 24 个字段） */
const SHOP_ITEM_BODY_PROPERTIES = {
  name: { type: 'string', maxLength: 100 },
  description: { type: 'string' },
  price: { type: 'integer', minimum: 0 },
  type: { type: 'string', maxLength: 30 },
  category: { type: 'string', maxLength: 40 },
  fulfillmentMode: { type: 'string', enum: VALID_FULFILLMENT_MODES },
  stockMode: { type: 'string', enum: VALID_STOCK_MODES },
  consumeType: { type: 'string', enum: ['non_consumable', 'consumable'] },
  allowLedgerPay: { type: 'boolean' },
  fiatPriceFen: { type: ['integer', 'string', 'null'] },
  imageUrl: { type: 'string' },
  stock: { type: ['integer', 'string', 'null'] },
  maxOwn: { type: ['integer', 'string', 'null'] },
  maxPurchasePerUser: { type: ['integer', 'string', 'null'] },
  durationDays: { type: ['integer', 'string', 'null'] },
  isGiftable: { type: 'boolean' },
  saleStartAt: { type: ['string', 'null'] },
  saleEndAt: { type: ['string', 'null'] },
  checkoutSchema: { type: ['object', 'string', 'null'] },
  isActive: { type: 'boolean' },
  displayOrder: { type: 'integer' },
  metadata: { type: ['string', 'null'] },
  currencyCode: { type: 'string' },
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
  // 插件级统一错误处理：自动将业务异常 statusCode/code 转为标准 { error, code } 响应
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
    return reply.code(error.statusCode || 500).send({ error: '服务器内部错误，请稍后重试' });
  });

  // ============ 公开/用户接口 ============

  // 获取商店商品列表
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
          category: { type: 'string' },
          fulfillmentMode: { type: 'string', enum: VALID_FULFILLMENT_MODES },
          includeInactive: { type: 'boolean' },
          status: { type: 'string', enum: VALID_SHOP_ITEM_STATUS_FILTERS },
        },
      },
    },
  }, async (request) => {
    const {
      page,
      limit,
      type,
      category,
      fulfillmentMode,
      includeInactive: includeInactiveParam,
      status,
    } = request.query;

    const canManage = await fastify.permission.can(request, 'dashboard.extensions');
    const isAdminView =
      canManage &&
      (includeInactiveParam === true ||
        includeInactiveParam === 'true' ||
        status !== undefined);
    const isActive = !isAdminView
      ? true
      : status === SHOP_ITEM_STATUS_FILTERS.ACTIVE
        ? true
        : status === SHOP_ITEM_STATUS_FILTERS.INACTIVE
          ? false
          : null;

    return await getShopItems({
      page,
      limit,
      type,
      category,
      fulfillmentMode,
      isActive,
      includeStats: isAdminView,
      userId: request.user?.id || null,
      shop: fastify.shop,
    });
  });

  // 获取单个商品详情（非管理员不可读取已下架商品，登录态补齐 owned/purchasedCount）
  fastify.get('/items/:itemId', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['shop'],
      description: '获取单个商品详情',
      params: ITEM_ID_PARAMS,
    },
  }, async (request, reply) => {
    const { itemId } = request.params;
    const canManage = await fastify.permission.can(request, 'dashboard.extensions');
    const item = await getShopItemById(itemId, {
      includeInactive: canManage,
      userId: request.user?.id || null,
      shop: fastify.shop,
    });
    if (!item) {
      return reply.code(404).send({ error: '商品不存在' });
    }
    return item;
  });

  // 创建商品 (Admin Only)
  fastify.post('/items', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '创建商品（仅管理员）',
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

  // 更新商品 (Admin Only)
  fastify.patch('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '更新商品（仅管理员）',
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

  // 删除商品 (Admin Only / Founder)
  fastify.delete('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除商品（仅创始人）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
    },
  }, async (request, reply) => {
    const [firstAdmin] = await db
      .select()
      .from(users)
      .where(eq(users.role, 'admin'))
      .orderBy(users.createdAt)
      .limit(1);

    if (!firstAdmin || firstAdmin.id !== request.user.id) {
      return reply.code(403).send({ error: '只有创始人（第一个管理员）可以删除商品' });
    }

    return await deleteShopItem(request.params.itemId);
  });

  // 购买商品（站内余额）
  fastify.post('/items/:itemId/buy', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '购买商品',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          buyerFormData: { type: 'object', additionalProperties: true, maxProperties: 15 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request) => {
    const { itemId } = request.params;
    const quantity = request.body?.quantity || 1;
    const buyerFormData = request.body?.buyerFormData || null;
    const idempotencyKey =
      request.body?.idempotencyKey || request.headers['idempotency-key'] || undefined;
    return await buyItem(request.user.id, itemId, quantity, {
      ledger: fastify.ledger,
      shop: fastify.shop,
      idempotencyKey,
      buyerFormData,
    });
  });

  // 赠送商品（站内余额）
  fastify.post('/items/:itemId/gift', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '赠送商品',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        required: ['receiverId'],
        properties: {
          receiverId: { type: 'integer' },
          message: { type: 'string', maxLength: 200 },
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          buyerFormData: { type: 'object', additionalProperties: true, maxProperties: 15 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request) => {
    const { itemId } = request.params;
    const { receiverId, message, quantity = 1, buyerFormData = null } = request.body;
    const idempotencyKey =
      request.body?.idempotencyKey || request.headers['idempotency-key'] || undefined;
    return await giftItem(request.user.id, receiverId, itemId, message, quantity, {
      ledger: fastify.ledger,
      shop: fastify.shop,
      idempotencyKey,
      buyerFormData,
    });
  });

  // 获取我的商品列表
  fastify.get('/my-items', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '获取我的商品列表',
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
    const { page, limit, type } = request.query;
    return await getUserItems(request.user.id, { page, limit, type }, { shop: fastify.shop });
  });

  // 装备商品
  fastify.post('/my-items/:userItemId/equip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '装备商品',
      security: [{ bearerAuth: [] }],
      params: USER_ITEM_ID_PARAMS,
    },
  }, async (request) => {
    const result = await equipItem(request.user.id, request.params.userItemId);
    const avatarFrame = await getEquippedAvatarFrame(request.user.id);
    return { ...result, avatarFrame };
  });

  // 卸下商品
  fastify.post('/my-items/:userItemId/unequip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '卸下商品',
      security: [{ bearerAuth: [] }],
      params: USER_ITEM_ID_PARAMS,
    },
  }, async (request) => {
    const result = await unequipItem(request.user.id, request.params.userItemId);
    const avatarFrame = await getEquippedAvatarFrame(request.user.id);
    return { ...result, avatarFrame };
  });

  // 使用消耗品
  fastify.post('/my-items/:userItemId/use', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '使用消耗品',
      security: [{ bearerAuth: [] }],
      params: USER_ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          targetType: { type: 'string', maxLength: 20 },
          targetId: { type: 'integer' },
          metadata: { type: 'object', additionalProperties: true, maxProperties: 10 },
        },
        additionalProperties: false,
      },
    },
  }, async (request) => {
    return await useItem(request.user.id, request.params.userItemId, request.body);
  });

  // 查询商城订单列表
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
          fulfillmentMode: { type: 'string', enum: VALID_FULFILLMENT_MODES },
          userId: { type: 'integer' },
          scope: { type: 'string', enum: ['mine', 'all'], default: 'mine' },
        },
      },
    },
  }, async (request) => {
    const {
      page = 1,
      limit = 20,
      status = null,
      fulfillmentMode = null,
      userId = null,
      scope = 'mine',
    } = request.query;
    const canManage = await fastify.permission.can(request, 'dashboard.extensions');
    const isAllScope = canManage && (scope === 'all' || Boolean(userId));
    const targetUserId = isAllScope ? (userId || null) : request.user.id;
    return await getShopOrders({
      userId: targetUserId,
      status,
      fulfillmentMode,
      page,
      limit,
      isAdmin: isAllScope,
    });
  });

  // 管理员手动发放物品给指定用户
  fastify.post('/admin/items/:itemId/grant', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员手动发放商城物品给指定用户（支持非卖品与自定义有效天数）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'integer' },
          durationDays: { type: ['integer', 'string', 'null'] },
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          reason: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (request) => {
    const { itemId } = request.params;
    const { userId, durationDays, quantity = 1, reason = '' } = request.body;
    return await adminGrantShopItem({
      operatorUserId: request.user.id,
      userId,
      itemId,
      durationDays,
      quantity,
      reason,
      shop: fastify.shop,
    });
  });

  // 管理员发货 / 人工履约
  fastify.post('/orders/:orderNo/ship', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员对实物/人工发奖订单执行发货或更新物流信息',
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
    const { carrier, trackingNo, remark } = request.body || {};
    return await shipOrder(request.params.orderNo, {
      carrier,
      trackingNo,
      remark,
      operatorUserId: request.user.id,
    });
  });

  // 买家/受赠人/管理员：确认收货
  fastify.post('/orders/:orderNo/confirm', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '确认收货 / 完结已发货商城订单',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
    },
  }, async (request) => {
    const isAdmin = await fastify.permission.can(request, 'dashboard.extensions');
    return await confirmOrderReceipt(request.params.orderNo, request.user.id, { isAdmin });
  });

  // 管理员：站内余额商城订单退款
  fastify.post('/orders/:orderNo/refund', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员对站内余额结算的商城订单执行退款（收回道具/勋章并冲正账本流水）',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
      body: {
        type: 'object',
        properties: {
          reason: { type: 'string', maxLength: 200 },
          force: { type: 'boolean' },
          restock: { type: ['boolean', 'null'] },
        },
      },
    },
  }, async (request, reply) => {
    const { orderNo } = request.params;
    const reason = request.body?.reason || '管理员商城退款';
    const force = Boolean(request.body?.force);
    const restock = typeof request.body?.restock === 'boolean' ? request.body.restock : null;

    const [existing] = await db
      .select({ paymentChannel: shopOrders.paymentChannel, paymentOrderNo: shopOrders.paymentOrderNo })
      .from(shopOrders)
      .where(eq(shopOrders.orderNo, orderNo))
      .limit(1);

    if (!existing) {
      return reply.code(404).send({ error: '订单不存在' });
    }
    if (existing.paymentChannel === 'external_payment') {
      return reply.code(400).send({
        error: `该订单通过外部支付（${existing.paymentOrderNo || ''}）完成，请前往「支付管理」发起原路退款（将自动联动收回商品）`,
      });
    }

    return await fastify.shop.refundOrder(orderNo, { reason, force, restock });
  });

  // 创建商城商品法币直购支付单
  fastify.post('/orders/pay', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '创建商城商品法币直购支付单（支付宝 / 微信支付）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['itemId', 'provider'],
        properties: {
          itemId: { type: 'integer' },
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          receiverId: { type: 'integer' },
          giftMessage: { type: 'string', maxLength: 200 },
          buyerFormData: { type: 'object', additionalProperties: true, maxProperties: 15 },
          provider: { type: 'string', minLength: 1, maxLength: 30 },
          scene: { type: 'string' },
          returnUrl: { type: 'string', maxLength: 500 },
          openid: { type: 'string', maxLength: 128 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request) => {
    const {
      itemId,
      quantity = 1,
      receiverId,
      giftMessage,
      buyerFormData = null,
      provider,
      scene,
      returnUrl,
      openid,
    } = request.body;
    return await createShopExternalPaymentOrder(fastify, {
      userId: request.user.id,
      recipientUserId: receiverId || null,
      itemId,
      quantity,
      giftMessage,
      buyerFormData,
      provider,
      scene,
      returnUrl,
      openid,
      idempotencyKey: request.body.idempotencyKey || request.headers['idempotency-key'] || null,
      clientIp: request.ip,
      request,
    });
  });

  // ============ 卡密池管理（Admin Only）与订单交付物查询 ============

  fastify.get('/items/:itemId/codes', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '获取卡密商品的卡密池列表与统计（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', default: 1, minimum: 1 },
          limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
          status: { type: 'string', enum: ['available', 'exhausted', 'disabled'] },
          batchNo: { type: 'string', maxLength: 64 },
        },
      },
    },
  }, async (request) => {
    const { page = 1, limit = 20, status = null, batchNo = null } = request.query;
    return await listItemCodes(request.params.itemId, { page, limit, status, batchNo });
  });

  fastify.post('/items/:itemId/codes/import', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '批量导入卡密到商城商品池（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: ITEM_ID_PARAMS,
      body: {
        type: 'object',
        properties: {
          rawText: { type: 'string' },
          codes: { type: 'array', items: { type: ['string', 'object'] } },
          maxClaims: { type: ['integer', 'string', 'null'] },
          expiresAt: { type: ['string', 'null'] },
          batchNo: { type: 'string', maxLength: 64 },
          note: { type: 'string', maxLength: 200 },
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
      description: '启用或禁用单条卡密（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['codeId'],
        properties: { codeId: { type: 'integer' } },
      },
      body: {
        type: 'object',
        required: ['status'],
        properties: { status: { type: 'string', enum: ['available', 'disabled'] } },
      },
    },
  }, async (request) => {
    return await updatePoolCodeStatus(request.params.codeId, request.body.status);
  });

  fastify.delete('/codes/:codeId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除未被领取的卡密（仅管理员）',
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

  fastify.get('/orders/:orderNo/deliverables', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '查询商城订单交付的卡密/凭证',
      security: [{ bearerAuth: [] }],
      params: ORDER_NO_PARAMS,
      querystring: {
        type: 'object',
        properties: { reveal: { type: 'boolean', default: false } },
      },
    },
  }, async (request) => {
    const reveal = request.query?.reveal === true || request.query?.reveal === 'true';
    const isAdmin = await fastify.permission.can(request, 'dashboard.extensions');
    return await getOrderDeliverables(request.params.orderNo, request.user.id, { isAdmin, reveal });
  });
}
