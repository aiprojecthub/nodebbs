import {
  getShopItems,
  getShopItemById,
  buyItem,
  getUserItems,
  getUserEquippedItems,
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

export default async function shopRoutes(fastify, options) {
  // ============ 公开/用户接口 ============

  // 获取商店商品列表 (RESTful: GET /shop/items)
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
  }, async (request, reply) => {
    try {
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

      // 传递当前用户 ID 用于查询持有量与累计限购状态
      const userId = request.user?.id || null;
      const result = await getShopItems({
        page,
        limit,
        type,
        category,
        fulfillmentMode,
        isActive,
        includeStats: isAdminView,
        userId,
        shop: fastify.shop,
      });
      return result;
    } catch (error) {
      fastify.log.error(error, '[商城] 获取商品列表失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 获取单个商品详情
  fastify.get('/items/:itemId', {
    schema: {
      tags: ['shop'],
      description: '获取单个商品详情',
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      const item = await getShopItemById(itemId);
      if (!item) {
        return reply.code(404).send({ error: '商品不存在' });
      }
      return item;
    } catch (error) {
      fastify.log.error(error, '[商城] 获取商品详情失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 创建商品 (Admin Only: POST /shop/items)
  fastify.post('/items', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '创建商品（仅管理员）',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name', 'type'],
        properties: {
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
        },
      },
    },
  }, async (request, reply) => {
    try {
      const item = await createShopItem(request.body, { shop: fastify.shop });
      return item;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 创建商品失败');
      return reply.code(500).send({ error: '创建失败' });
    }
  });

  // 更新商品 (Admin Only: PATCH /shop/items/:itemId)
  fastify.patch('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '更新商品（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
      body: {
        type: 'object',
        properties: {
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
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      const item = await updateShopItem(itemId, request.body, { shop: fastify.shop });
      return item;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 更新商品失败');
      return reply.code(500).send({ error: '更新失败' });
    }
  });

  // 删除商品 (Admin Only: DELETE /shop/items/:itemId)
  fastify.delete('/items/:itemId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除商品（仅创始人）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      // 检查是否是第一个管理员（创始人）
      const [firstAdmin] = await db
        .select()
        .from(users)
        .where(eq(users.role, 'admin'))
        .orderBy(users.createdAt)
        .limit(1);

      if (!firstAdmin || firstAdmin.id !== request.user.id) {
        return reply.code(403).send({ error: '只有创始人（第一个管理员）可以删除商品' });
      }

      const { itemId } = request.params;
      const result = await deleteShopItem(itemId);
      return result;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 删除商品失败');
      return reply.code(500).send({ error: '删除失败' });
    }
  });

  // 购买商品
  fastify.post('/items/:itemId/buy', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '购买商品',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
      body: {
        type: 'object',
        properties: {
          quantity: { type: 'integer', minimum: 1, maximum: 99, default: 1 },
          buyerFormData: { type: 'object', additionalProperties: true, maxProperties: 15 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      const quantity = request.body?.quantity || 1;
      const buyerFormData = request.body?.buyerFormData || null;
      const idempotencyKey = request.body?.idempotencyKey || request.headers['idempotency-key'] || undefined;
      const result = await buyItem(request.user.id, itemId, quantity, {
        ledger: fastify.ledger,
        shop: fastify.shop,
        idempotencyKey,
        buyerFormData,
      });
      return result;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城] 购买失败');
      return reply.code(500).send({ error: '购买失败' });
    }

  });

  // 赠送商品
  fastify.post('/items/:itemId/gift', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '赠送商品',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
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
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      const { receiverId, message, quantity = 1, buyerFormData = null } = request.body;
      const idempotencyKey = request.body?.idempotencyKey || request.headers['idempotency-key'] || undefined;
      const result = await giftItem(request.user.id, receiverId, itemId, message, quantity, {
        ledger: fastify.ledger,
        shop: fastify.shop,
        idempotencyKey,
        buyerFormData,
      });
      return result;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城] 赠送失败');
      return reply.code(500).send({ error: '赠送失败' });
    }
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
  }, async (request, reply) => {
    try {
      const { page, limit, type } = request.query;
      fastify.log.info(`[商城] 获取我的商品 userId=${request.user.id}, type=${type}`);
      const result = await getUserItems(request.user.id, { page, limit, type });
      return result;
    } catch (error) {
      fastify.log.error(error, '[商城] 获取我的商品失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 装备商品
  fastify.post('/my-items/:userItemId/equip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '装备商品',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userItemId'],
        properties: {
          userItemId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { userItemId } = request.params;
      const result = await equipItem(request.user.id, userItemId, { shop: fastify.shop });
      
      // 只返回 avatarFrame，前端根据操作类型直接更新 isEquipped
      const avatarFrame = await getEquippedAvatarFrame(request.user.id);
      
      return { ...result, avatarFrame };
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      if (error.message.includes('未找到')) {
        return reply.code(404).send({ error: error.message });
      }
      fastify.log.error(error, '[商城] 装备失败');
      return reply.code(500).send({ error: '装备失败' });
    }
  });

  // 卸下商品
  fastify.post('/my-items/:userItemId/unequip', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '卸下商品',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userItemId'],
        properties: {
          userItemId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { userItemId } = request.params;
      const result = await unequipItem(request.user.id, userItemId);
      
      // 只返回 avatarFrame，卸下头像框后为 null
      // 前端根据操作类型直接更新 isEquipped
      const avatarFrame = await getEquippedAvatarFrame(request.user.id);
      
      return { ...result, avatarFrame };
    } catch (error) {
      if (error.message.includes('未找到')) {
        return reply.code(404).send({ error: error.message });
      }
      fastify.log.error(error, '[商城] 卸下失败');
      return reply.code(500).send({ error: '卸下失败' });
    }
  });

  // 使用消耗品
  fastify.post('/my-items/:userItemId/use', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '使用消耗品',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['userItemId'],
        properties: {
          userItemId: { type: 'integer' },
        },
      },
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
  }, async (request, reply) => {
    try {
      const { userItemId } = request.params;
      const result = await useItem(request.user.id, userItemId, request.body, { shop: fastify.shop });
      return result;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      if (error.message.includes('未找到') || error.message.includes('不是消耗品') || error.message.includes('数量不足')) {
        return reply.code(400).send({ error: error.message });
      }
      fastify.log.error(error, '[商城] 使用道具失败');
      return reply.code(500).send({ error: '使用失败' });
    }
  });

  // 查询商城订单列表（默认查本人订单；管理员传 scope=all 或 userId 可查看全站/指定用户）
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
  }, async (request, reply) => {
    try {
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
    } catch (error) {
      fastify.log.error(error, '[商城] 获取订单列表失败');
      return reply.code(500).send({ error: '查询失败' });
    }
  });

  // 管理员手动发放物品给指定用户（支持下架/非卖品头像框、勋章及背包道具）
  fastify.post('/admin/items/:itemId/grant', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员手动发放商城物品给指定用户（支持非卖品与自定义有效天数）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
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
  }, async (request, reply) => {
    try {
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
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 手动发放商品失败');
      return reply.code(500).send({ error: '发放失败' });
    }
  });

  // 管理员：发货 / 人工履约（awaiting_fulfillment -> shipped，或更新已发货物流信息）
  fastify.post('/orders/:orderNo/ship', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员对实物/人工发奖订单执行发货或更新物流信息',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: {
          orderNo: { type: 'string' },
        },
      },
      body: {
        type: 'object',
        properties: {
          carrier: { type: 'string', maxLength: 60 },
          trackingNo: { type: 'string', maxLength: 100 },
          remark: { type: 'string', maxLength: 300 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { orderNo } = request.params;
      const { carrier, trackingNo, remark } = request.body || {};
      return await shipOrder(orderNo, {
        carrier,
        trackingNo,
        remark,
        operatorUserId: request.user.id,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 订单发货失败');
      return reply.code(500).send({ error: '发货失败' });
    }
  });

  // 买家/受赠人/管理员：确认收货（shipped -> fulfilled）
  fastify.post('/orders/:orderNo/confirm', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '确认收货 / 完结已发货商城订单',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: {
          orderNo: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { orderNo } = request.params;
      const isAdmin = await fastify.permission.can(request, 'dashboard.extensions');
      return await confirmOrderReceipt(orderNo, request.user.id, { isAdmin });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城] 确认收货失败');
      return reply.code(500).send({ error: '确认收货失败' });
    }
  });

  // 管理员：站内余额商城订单退款（外部支付订单请前往支付管理原路退款）
  fastify.post('/orders/:orderNo/refund', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '管理员对站内余额结算的商城订单执行退款（收回道具/勋章并冲正账本流水）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: {
          orderNo: { type: 'string' },
        },
      },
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
    try {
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
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 退款失败');
      return reply.code(500).send({ error: '退款失败' });
    }
  });

  // 创建商城商品法币直购支付单（需启用可选 payment 扩展）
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
  }, async (request, reply) => {
    try {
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
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城] 创建法币直购支付单失败');
      return reply.code(500).send({ error: '创建支付单失败' });
    }
  });

  // ============ 卡密池管理（Admin Only）与订单交付物查询 ============

  // 查看商品卡密池列表与统计
  fastify.get('/items/:itemId/codes', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '获取卡密商品的卡密池列表与统计（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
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
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      const { page = 1, limit = 20, status = null, batchNo = null } = request.query;
      return await listItemCodes(itemId, { page, limit, status, batchNo });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 查询卡密池失败');
      return reply.code(500).send({ error: '查询卡密池失败' });
    }
  });

  // 批量导入卡密到商品池（支持一码一用 maxClaims=1、一码多用 maxClaims=N、无限共享 maxClaims=null）
  fastify.post('/items/:itemId/codes/import', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '批量导入卡密到商城商品池（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['itemId'],
        properties: {
          itemId: { type: 'integer' },
        },
      },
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
  }, async (request, reply) => {
    try {
      const { itemId } = request.params;
      return await importCodesToPool(itemId, request.body || {});
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 导入卡密失败');
      return reply.code(500).send({ error: '导入卡密失败' });
    }
  });

  // 启用/禁用单条卡密
  fastify.patch('/codes/:codeId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '启用或禁用单条卡密（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['codeId'],
        properties: {
          codeId: { type: 'integer' },
        },
      },
      body: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['available', 'disabled'] },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { codeId } = request.params;
      return await updatePoolCodeStatus(codeId, request.body.status);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 更新卡密状态失败');
      return reply.code(500).send({ error: '更新失败' });
    }
  });

  // 删除未被领取过的卡密
  fastify.delete('/codes/:codeId', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['shop', 'admin'],
      description: '删除未被领取的卡密（仅管理员）',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['codeId'],
        properties: {
          codeId: { type: 'integer' },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { codeId } = request.params;
      return await deletePoolCode(codeId);
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城管理] 删除卡密失败');
      return reply.code(500).send({ error: '删除失败' });
    }
  });

  // 查询订单交付物（卡密/凭证），reveal=true 时返回明文并记录买家查看时间
  fastify.get('/orders/:orderNo/deliverables', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['shop'],
      description: '查询商城订单交付的卡密/凭证',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['orderNo'],
        properties: {
          orderNo: { type: 'string' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          reveal: { type: 'boolean', default: false },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { orderNo } = request.params;
      const reveal = request.query?.reveal === true || request.query?.reveal === 'true';
      const isAdmin = await fastify.permission.can(request, 'dashboard.extensions');
      return await getOrderDeliverables(orderNo, request.user.id, { isAdmin, reveal });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[商城] 获取订单交付物失败');
      return reply.code(500).send({ error: '查询交付物失败' });
    }
  });
}
