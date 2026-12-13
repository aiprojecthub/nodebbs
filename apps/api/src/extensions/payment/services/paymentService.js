import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import {
  paymentOrders,
  paymentRechargePackages,
  paymentRefunds,
  paymentWebhookEvents,
} from '../schema.js';
import { sysCurrencies } from '../../ledger/schema.js';
import { and, asc, count, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { safeJsonParse, scopeIdempotencyKey } from '../utils.js';
import {
  DEFAULT_FIAT_CURRENCY,
  DEFAULT_ORDER_TTL_MINUTES,
  PAYMENT_BIZ_TYPES,
  PAYMENT_ORDER_STATUS,
  PAYMENT_REFUND_STATUS,
  PROVIDER_DEFAULT_SCENES,
} from '../constants.js';

function payErr(message, statusCode = 400, code = 'PAYMENT_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * 生成商户订单号（25 字符，严格满足微信 out_trade_no <= 32 字节规范）
 */
function generatePaymentNo(prefix = 'PO') {
  return `${prefix}${Date.now()}${randomBytes(5).toString('hex').toUpperCase()}`;
}

/**
 * 统一支付服务
 * - 维护业务履约处理器注册表（ledger_recharge 内置，shop_order 等按需注册）
 * - 处理建单、Webhook 验签入账、主动查单补单、超时关单与原路退款闭环
 */
export class PaymentService {
  constructor(fastify, providerService) {
    this.fastify = fastify;
    this.providerService = providerService;
    this.bizHandlers = new Map();

    // 内置法币充值虚拟币业务处理器（仅支持全额退款，避免退 99% 款却保留 100% 充值币/赠金）
    this.registerBizHandler(PAYMENT_BIZ_TYPES.LEDGER_RECHARGE, {
      allowPartialRefund: false,
      onPaid: async ({ tx, order }) => {
        const ledger = this.fastify.ledger;
        if (!ledger) {
          throw payErr('账本服务不可用，无法完成充值入账', 503);
        }
        const payload = safeJsonParse(order.bizPayload, {});
        const targetCurrencyCode = payload.targetCurrencyCode;
        const creditAmount = Number(payload.creditAmount || 0);
        const bonusCurrencyCode = payload.bonusCurrencyCode || targetCurrencyCode;
        const bonusAmount = Number(payload.bonusAmount || 0);

        if (!targetCurrencyCode || creditAmount <= 0) {
          throw payErr('充值订单快照缺少有效币种或数量', 500);
        }

        const mainTx = await ledger.grant({
          userId: order.userId,
          amount: creditAmount,
          currencyCode: targetCurrencyCode,
          type: 'payment_recharge',
          referenceType: 'payment_order',
          referenceId: order.orderNo,
          idempotencyKey: `pay_recharge:${order.orderNo}`,
          description: `法币充值：${payload.packageName || order.subject}`,
          metadata: {
            paymentOrderNo: order.orderNo,
            provider: order.provider,
            fiatAmount: Number(order.amount),
            fiatCurrency: order.fiatCurrency,
            packageId: payload.packageId || null,
          },
          tx,
          allowInactiveCurrency: true,
          ignoreFrozen: true,
        });

        let bonusTx = null;
        if (bonusAmount > 0 && bonusCurrencyCode) {
          bonusTx = await ledger.grant({
            userId: order.userId,
            amount: bonusAmount,
            currencyCode: bonusCurrencyCode,
            type: 'payment_recharge_bonus',
            referenceType: 'payment_order',
            referenceId: order.orderNo,
            idempotencyKey: `pay_recharge_bonus:${order.orderNo}`,
            description: `充值赠送：${payload.packageName || order.subject}`,
            metadata: {
              paymentOrderNo: order.orderNo,
              provider: order.provider,
              packageId: payload.packageId || null,
            },
            tx,
            allowInactiveCurrency: true,
            ignoreFrozen: true,
          });
        }

        return {
          ledgerTransactionId: mainTx.id,
          bonusLedgerTransactionId: bonusTx?.id || null,
        };
      },

      onRefunded: async ({ tx, order, refund, isFullRefund }) => {
        if (!isFullRefund) return;
        const ledger = this.fastify.ledger;
        if (!ledger) return;

        const payload = safeJsonParse(order.bizPayload, {});
        const fulfillResult = payload.fulfillResult || {};

        if (fulfillResult.ledgerTransactionId) {
          await ledger.reverse({
            originalTransactionId: fulfillResult.ledgerTransactionId,
            type: 'payment_recharge_refund',
            reason: refund.reason || `充值订单退款: ${order.orderNo}`,
            idempotencyKey: `pay_refund:${refund.refundNo}:main`,
            allowNegative: true,
            tx,
          });
        }
        if (fulfillResult.bonusLedgerTransactionId) {
          await ledger.reverse({
            originalTransactionId: fulfillResult.bonusLedgerTransactionId,
            type: 'payment_recharge_bonus_refund',
            reason: refund.reason || `充值赠金退款收回: ${order.orderNo}`,
            idempotencyKey: `pay_refund:${refund.refundNo}:bonus`,
            allowNegative: true,
            tx,
          });
        }
      },
    });
  }

  /**
   * 注册业务履约处理器
   * @param {string} bizType
   * @param {{ onPaid?: Function, onClosed?: Function, onRefunded?: Function }} handler
   */
  registerBizHandler(bizType, handler) {
    this.bizHandlers.set(bizType, handler);
    this.fastify?.log?.debug(`[支付] 已注册业务处理器: ${bizType}`);
  }

  getBizHandler(bizType) {
    return this.bizHandlers.get(bizType) || null;
  }

  // ============ 充值套餐管理 ============

  async listRechargePackages({ includeInactive = false } = {}) {
    const query = db
      .select({
        id: paymentRechargePackages.id,
        name: paymentRechargePackages.name,
        description: paymentRechargePackages.description,
        priceAmount: paymentRechargePackages.priceAmount,
        fiatCurrency: paymentRechargePackages.fiatCurrency,
        targetCurrencyCode: paymentRechargePackages.targetCurrencyCode,
        targetCurrencyName: sysCurrencies.name,
        targetCurrencySymbol: sysCurrencies.symbol,
        targetCurrencyPrecision: sysCurrencies.precision,
        creditAmount: paymentRechargePackages.creditAmount,
        bonusCurrencyCode: paymentRechargePackages.bonusCurrencyCode,
        bonusAmount: paymentRechargePackages.bonusAmount,
        isActive: paymentRechargePackages.isActive,
        displayOrder: paymentRechargePackages.displayOrder,
        createdAt: paymentRechargePackages.createdAt,
        updatedAt: paymentRechargePackages.updatedAt,
      })
      .from(paymentRechargePackages)
      .leftJoin(sysCurrencies, eq(paymentRechargePackages.targetCurrencyCode, sysCurrencies.code));

    if (!includeInactive) {
      query.where(eq(paymentRechargePackages.isActive, true));
    }

    const rows = await query.orderBy(asc(paymentRechargePackages.displayOrder), asc(paymentRechargePackages.id));

    // 补充赠金币种的名称/符号/精度（解决跨币种赠送前端精度错乱）
    const bonusCodes = [...new Set(rows.map((r) => r.bonusCurrencyCode).filter(Boolean))];
    const bonusCurrencyMap = new Map();
    if (bonusCodes.length > 0) {
      const bonusRows = await db
        .select({
          code: sysCurrencies.code,
          name: sysCurrencies.name,
          symbol: sysCurrencies.symbol,
          precision: sysCurrencies.precision,
        })
        .from(sysCurrencies)
        .where(inArray(sysCurrencies.code, bonusCodes));
      bonusRows.forEach((c) => bonusCurrencyMap.set(c.code, c));
    }

    return rows.map((row) => {
      const bonusCurr = row.bonusCurrencyCode ? bonusCurrencyMap.get(row.bonusCurrencyCode) : null;
      return {
        ...row,
        bonusCurrencyName: bonusCurr?.name || row.targetCurrencyName || row.targetCurrencyCode,
        bonusCurrencySymbol: bonusCurr?.symbol ?? row.targetCurrencySymbol ?? '',
        bonusCurrencyPrecision: bonusCurr ? bonusCurr.precision : (row.targetCurrencyPrecision ?? 0),
      };
    });
  }

  async createRechargePackage(data) {
    const [pkg] = await db
      .insert(paymentRechargePackages)
      .values({
        name: data.name,
        description: data.description || null,
        priceAmount: Number(data.priceAmount),
        fiatCurrency: data.fiatCurrency || DEFAULT_FIAT_CURRENCY,
        targetCurrencyCode: data.targetCurrencyCode,
        creditAmount: Number(data.creditAmount),
        bonusCurrencyCode: data.bonusCurrencyCode || null,
        bonusAmount: Number(data.bonusAmount || 0),
        isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
        displayOrder: Number(data.displayOrder || 0),
      })
      .returning();
    return pkg;
  }

  async updateRechargePackage(id, data) {
    const updateData = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.description !== undefined) updateData.description = data.description || null;
    if (data.priceAmount !== undefined) updateData.priceAmount = Number(data.priceAmount);
    if (data.fiatCurrency !== undefined) updateData.fiatCurrency = data.fiatCurrency;
    if (data.targetCurrencyCode !== undefined) updateData.targetCurrencyCode = data.targetCurrencyCode;
    if (data.creditAmount !== undefined) updateData.creditAmount = Number(data.creditAmount);
    if (data.bonusCurrencyCode !== undefined) updateData.bonusCurrencyCode = data.bonusCurrencyCode || null;
    if (data.bonusAmount !== undefined) updateData.bonusAmount = Number(data.bonusAmount || 0);
    if (data.isActive !== undefined) updateData.isActive = Boolean(data.isActive);
    if (data.displayOrder !== undefined) updateData.displayOrder = Number(data.displayOrder);

    const [pkg] = await db
      .update(paymentRechargePackages)
      .set(updateData)
      .where(eq(paymentRechargePackages.id, id))
      .returning();

    if (!pkg) throw payErr('充值套餐不存在', 404);
    return pkg;
  }

  async deleteRechargePackage(id) {
    const [deleted] = await db
      .delete(paymentRechargePackages)
      .where(eq(paymentRechargePackages.id, id))
      .returning();
    if (!deleted) throw payErr('充值套餐不存在', 404);
    return { success: true };
  }

  // ============ 通用建单入口（任意业务模块即插即用） ============

  assertSceneSupported(providerRecord, scene) {
    const scenes = safeJsonParse(
      providerRecord.supportedScenes,
      PROVIDER_DEFAULT_SCENES[providerRecord.provider] || []
    );
    if (!scenes.includes(scene)) {
      throw payErr(`渠道 ${providerRecord.displayName} 未开启支付场景: ${scene}`, 400, 'SCENE_NOT_ENABLED');
    }
  }

  /**
   * 通用创建外部支付单（供任意扩展/业务模块如 ads / membership / mall 直接调用）
   *
   * 配合 fastify.payment.registerBizHandler(bizType, { onPaid, onClosed, onRefunded }) 使用：
   * 业务方建好自身业务单后调用本方法即可获得前端 <PaymentCheckoutDialog /> 所需的 { order, payment }。
   *
   * @param {object} params
   * @param {number} params.userId - 下单用户 ID
   * @param {string} params.bizType - 业务类型标识（如 'ad_order' / 'membership_order' / 'mall_order'）
   * @param {string|number|null} [params.bizOrderNo] - 关联业务单号
   * @param {string} params.subject - 支付单标题（显示在支付宝/微信账单中）
   * @param {number} params.amount - 应付法币金额（单位：分，正安全整数）
   * @param {string} [params.fiatCurrency='CNY'] - 法币币种
   * @param {string} params.provider - 支付渠道（'alipay' | 'wechat'）
   * @param {string} [params.scene] - 支付场景（留空取渠道默认首场景）
   * @param {string} [params.orderNo] - 可选预生成商户订单号（<= 32 字符）
   * @param {number} [params.ttlMinutes=15] - 订单有效时长（分钟）
   * @param {object|null} [params.bizPayload] - 业务快照对象
   * @param {string|null} [params.idempotencyKey] - 幂等键
   * @param {string|null} [params.clientIp] - 客户端 IP（微信 H5 必填）
   * @param {string|null} [params.openid] - 微信 JSAPI 场景 openid
   * @param {string|null} [params.returnUrl] - 网页跳转支付同步回跳地址
   * @param {object|null} [params.request] - Fastify request（用于自动推断回调域名）
   * @param {Function|null} [params.onChannelError] - 渠道下单失败时的清理回调（如释库存/档期）
   * @returns {Promise<{ order: object, payment: object, deduplicated?: boolean }>}
   */
  async createOrder({
    userId,
    bizType,
    bizOrderNo = null,
    subject,
    amount,
    fiatCurrency = DEFAULT_FIAT_CURRENCY,
    provider,
    scene = null,
    orderNo = null,
    ttlMinutes = DEFAULT_ORDER_TTL_MINUTES,
    bizPayload = null,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
    onChannelError = null,
  }) {
    if (!bizType || typeof bizType !== 'string') {
      throw payErr('缺少有效的 bizType 业务类型', 400, 'INVALID_BIZ_TYPE');
    }
    if (!subject || !String(subject).trim()) {
      throw payErr('缺少支付单标题 subject', 400, 'INVALID_SUBJECT');
    }
    const normalizedAmount = Number(amount);
    if (!Number.isSafeInteger(normalizedAmount) || normalizedAmount <= 0) {
      throw payErr('支付金额必须为正整数（单位：分）', 400, 'INVALID_AMOUNT');
    }

    // 按用户隔离幂等键，彻底杜绝跨用户 IDOR 读取他人订单/二维码
    const scopedIdempotencyKey = scopeIdempotencyKey(`u:${userId ?? 'anon'}`, idempotencyKey);

    if (scopedIdempotencyKey) {
      const [existing] = await db
        .select()
        .from(paymentOrders)
        .where(
          and(
            eq(paymentOrders.idempotencyKey, scopedIdempotencyKey),
            userId != null ? eq(paymentOrders.userId, userId) : undefined
          )
        )
        .limit(1);
      if (existing) {
        return {
          order: existing,
          payment: safeJsonParse(existing.channelPayload, null),
          deduplicated: true,
        };
      }
    }

    const { adapter, record: providerRecord } = await this.providerService.getAdapter(provider, {
      requireEnabled: true,
    });
    const effectiveScene =
      scene ||
      safeJsonParse(providerRecord.supportedScenes, PROVIDER_DEFAULT_SCENES[provider])[0];
    this.assertSceneSupported(providerRecord, effectiveScene);

    const finalOrderNo = orderNo || generatePaymentNo('PO');
    const safeTtl = Math.max(1, Math.min(24 * 60, Number(ttlMinutes) || DEFAULT_ORDER_TTL_MINUTES));
    const expiresAt = new Date(Date.now() + safeTtl * 60 * 1000);

    const [order] = await db
      .insert(paymentOrders)
      .values({
        orderNo: finalOrderNo,
        userId: userId ?? null,
        provider,
        scene: effectiveScene,
        bizType,
        bizOrderNo: bizOrderNo != null ? String(bizOrderNo) : null,
        subject: String(subject).trim().slice(0, 128),
        amount: normalizedAmount,
        fiatCurrency: fiatCurrency || DEFAULT_FIAT_CURRENCY,
        status: PAYMENT_ORDER_STATUS.PENDING,
        idempotencyKey: scopedIdempotencyKey,
        expiresAt,
        bizPayload: bizPayload ? JSON.stringify(bizPayload) : null,
        clientIp: clientIp || null,
      })
      .returning();

    const notifyUrl = this.providerService.resolveNotifyUrl(provider, providerRecord, request);

    try {
      const payment = await adapter.createPayment({
        order,
        notifyUrl,
        returnUrl,
        clientIp,
        openid,
      });

      const [updated] = await db
        .update(paymentOrders)
        .set({ channelPayload: JSON.stringify(payment) })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      return { order: updated, payment };
    } catch (error) {
      await db
        .update(paymentOrders)
        .set({ status: PAYMENT_ORDER_STATUS.FAILED, closedAt: new Date() })
        .where(eq(paymentOrders.id, order.id));

      if (typeof onChannelError === 'function') {
        try {
          await onChannelError(error, order);
        } catch (cleanupErr) {
          this.fastify?.log?.error(cleanupErr, `[支付] 渠道下单失败清理回调异常: ${order.orderNo}`);
        }
      }
      throw error;
    }
  }

  /**
   * 创建法币充值支付单（基于通用 createOrder）
   */
  async createRechargeOrder({
    userId,
    packageId,
    provider,
    scene,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
  }) {
    const [pkg] = await db
      .select()
      .from(paymentRechargePackages)
      .where(eq(paymentRechargePackages.id, packageId))
      .limit(1);

    if (!pkg || !pkg.isActive) {
      throw payErr('充值套餐不存在或已下架', 404);
    }

    return await this.createOrder({
      userId,
      bizType: PAYMENT_BIZ_TYPES.LEDGER_RECHARGE,
      bizOrderNo: String(pkg.id),
      subject: `账户充值 - ${pkg.name}`,
      amount: Number(pkg.priceAmount),
      fiatCurrency: pkg.fiatCurrency || DEFAULT_FIAT_CURRENCY,
      provider,
      scene,
      bizPayload: {
        packageId: pkg.id,
        packageName: pkg.name,
        targetCurrencyCode: pkg.targetCurrencyCode,
        creditAmount: Number(pkg.creditAmount),
        bonusCurrencyCode: pkg.bonusCurrencyCode || pkg.targetCurrencyCode,
        bonusAmount: Number(pkg.bonusAmount || 0),
      },
      idempotencyKey,
      clientIp,
      openid,
      returnUrl,
      request,
    });
  }

  /**
   * 创建商城商品法币直购支付单（基于通用 createOrder + P1 shop_orders 预扣库存与履约闭环）
   */
  async createShopOrder({
    userId,
    recipientUserId = null,
    itemId,
    quantity = 1,
    giftMessage = null,
    provider,
    scene,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
  }) {
    if (!this.fastify.shop?.createPendingOrder) {
      throw payErr('商城扩展未启用，无法发起商品直购', 400);
    }

    // 预检同用户幂等重入，避免重复创建 pending 商城单
    const scopedPayKey = scopeIdempotencyKey(`u:${userId}`, idempotencyKey);
    if (scopedPayKey) {
      const [existing] = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.idempotencyKey, scopedPayKey), eq(paymentOrders.userId, userId)))
        .limit(1);
      if (existing) {
        return {
          order: existing,
          payment: safeJsonParse(existing.channelPayload, null),
          deduplicated: true,
        };
      }
    }

    // 预校验渠道与场景，避免无效请求先建商城待支付单
    const { record: providerRecord } = await this.providerService.getAdapter(provider, {
      requireEnabled: true,
    });
    const effectiveScene =
      scene ||
      safeJsonParse(providerRecord.supportedScenes, PROVIDER_DEFAULT_SCENES[provider])[0];
    this.assertSceneSupported(providerRecord, effectiveScene);

    const paymentOrderNo = generatePaymentNo('PO');

    // 1. 先创建待支付商城订单并预扣库存
    const shopOrder = await this.fastify.shop.createPendingOrder({
      buyerUserId: userId,
      recipientUserId: recipientUserId || userId,
      itemId,
      quantity,
      paymentChannel: 'external_payment',
      paymentOrderNo,
      giftMessage,
      idempotencyKey: idempotencyKey ? `shop_pay:${idempotencyKey}` : null,
    });

    // 2. 确定法币直购金额（分）：
    //    优先读取商品 metadata.fiatPriceFen；否则要求商品币种为 fiat_balance (precision=2)
    const snapshot = safeJsonParse(shopOrder.itemSnapshot, {});
    const itemMeta = safeJsonParse(snapshot.metadata, {});
    let fiatUnitFen = null;

    if (itemMeta.fiatPriceFen && Number.isSafeInteger(Number(itemMeta.fiatPriceFen)) && Number(itemMeta.fiatPriceFen) > 0) {
      fiatUnitFen = Number(itemMeta.fiatPriceFen);
    } else {
      const [curr] = await db
        .select({ kind: sysCurrencies.kind, precision: sysCurrencies.precision })
        .from(sysCurrencies)
        .where(eq(sysCurrencies.code, shopOrder.currencyCode))
        .limit(1);

      if (curr?.kind === 'fiat_balance' && Number(curr.precision) === 2 && Number(shopOrder.unitPrice) > 0) {
        fiatUnitFen = Number(shopOrder.unitPrice);
      }
    }

    if (!fiatUnitFen || fiatUnitFen <= 0) {
      await this.fastify.shop.cancelOrder(shopOrder.orderNo, { reason: '未配置法币直购价格' }).catch(() => {});
      throw payErr('该商品暂不支持人民币直接支付，请先充值后使用余额购买', 400, 'FIAT_PRICE_NOT_CONFIGURED');
    }

    const totalFiatFen = fiatUnitFen * Number(shopOrder.quantity);

    const result = await this.createOrder({
      userId,
      bizType: PAYMENT_BIZ_TYPES.SHOP_ORDER,
      bizOrderNo: shopOrder.orderNo,
      orderNo: paymentOrderNo,
      subject: `商城商品 - ${snapshot.name || '商品'}${shopOrder.quantity > 1 ? ` ×${shopOrder.quantity}` : ''}`,
      amount: totalFiatFen,
      fiatCurrency: DEFAULT_FIAT_CURRENCY,
      provider,
      scene: effectiveScene,
      bizPayload: {
        shopOrderNo: shopOrder.orderNo,
        itemId: shopOrder.itemId,
        itemName: snapshot.name,
        quantity: shopOrder.quantity,
        recipientUserId: shopOrder.recipientUserId,
        orderType: shopOrder.orderType,
      },
      idempotencyKey,
      clientIp,
      openid,
      returnUrl,
      request,
      onChannelError: async () => {
        await this.fastify.shop.cancelOrder(shopOrder.orderNo, { reason: '外部渠道下单失败' });
      },
    });

    return { ...result, shopOrder };
  }

  // ============ 支付成功确认 / 主动查单 / 关单 / 退款 ============

  /**
   * 原子确认支付单已支付并执行对应业务履约（Webhook 与主动查单共用，绝对幂等）
   */
  async confirmOrderPaid(orderNo, { providerTradeNo = null, paidAmount = null, paidAt = null } = {}) {
    return await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.orderNo, orderNo))
        .for('update')
        .limit(1);

      if (!order) {
        throw payErr(`支付单 ${orderNo} 不存在`, 404, 'ORDER_NOT_FOUND');
      }

      if (
        order.status === PAYMENT_ORDER_STATUS.PAID ||
        order.status === PAYMENT_ORDER_STATUS.PARTIAL_REFUNDED ||
        order.status === PAYMENT_ORDER_STATUS.REFUNDED
      ) {
        return { order, deduplicated: true };
      }

      if (paidAmount != null && Number(paidAmount) !== Number(order.amount)) {
        throw payErr(
          `支付金额不匹配：订单 ${order.amount} 分，渠道回报 ${paidAmount} 分`,
          400,
          'AMOUNT_MISMATCH'
        );
      }

      if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
        this.fastify?.log?.warn(
          { orderNo, status: order.status, providerTradeNo },
          '[支付] 非待支付订单收到支付成功通知（可能关单后延迟到账），需人工核对或退款'
        );
        return { order, ignored: true };
      }

      const now = new Date();
      const effectivePaidAt = paidAt ? new Date(paidAt) : now;

      const [paidOrder] = await tx
        .update(paymentOrders)
        .set({
          status: PAYMENT_ORDER_STATUS.PAID,
          providerTradeNo: providerTradeNo || order.providerTradeNo,
          paidAt: effectivePaidAt,
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      // 执行业务履约
      const bizHandler = this.getBizHandler(paidOrder.bizType);
      let fulfillResult = null;
      if (bizHandler?.onPaid) {
        fulfillResult = await bizHandler.onPaid({ tx, order: paidOrder });
      }

      const nextPayload = {
        ...safeJsonParse(paidOrder.bizPayload, {}),
        ...(fulfillResult ? { fulfillResult } : {}),
      };

      const [finalOrder] = await tx
        .update(paymentOrders)
        .set({
          fulfilledAt: now,
          bizPayload: JSON.stringify(nextPayload),
        })
        .where(eq(paymentOrders.id, paidOrder.id))
        .returning();

      return { order: finalOrder, deduplicated: false };
    });
  }

  /**
   * 内部关单（同一事务内流转状态并释放业务预留资源）
   */
  async closeOrderInternal(orderNo, reason = '超时自动关单') {
    return await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.orderNo, orderNo))
        .for('update')
        .limit(1);

      if (!order) throw payErr('订单不存在', 404);
      if (order.status === PAYMENT_ORDER_STATUS.CLOSED) {
        return { order, deduplicated: true };
      }
      if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
        return { order, ignored: true };
      }

      const now = new Date();
      const [closedOrder] = await tx
        .update(paymentOrders)
        .set({
          status: PAYMENT_ORDER_STATUS.CLOSED,
          closedAt: now,
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      const bizHandler = this.getBizHandler(closedOrder.bizType);
      if (bizHandler?.onClosed) {
        await bizHandler.onClosed({ tx, order: closedOrder, reason });
      }

      return { order: closedOrder, deduplicated: false };
    });
  }

  /**
   * 按订单号读取本地支付单（不触发外部网关，供鉴权前置校验）
   */
  async getOrderByNo(orderNo) {
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderNo, orderNo))
      .limit(1);
    return order || null;
  }

  /**
   * 查询订单状态（若仍 pending 则按 5 秒节流向支付渠道主动查单补单）
   */
  async syncOrderStatus(orderNo, { force = false } = {}) {
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderNo, orderNo))
      .limit(1);

    if (!order) throw payErr('支付单不存在', 404);
    if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
      return order;
    }

    // 非强制同步时，5 秒内节流避免前端高频轮询打爆第三方接口
    if (!force && this.fastify.cache?.remember) {
      const throttleKey = `payment:sync:${orderNo}`;
      let shouldQuery = false;
      await this.fastify.cache.remember(throttleKey, 5, async () => {
        shouldQuery = true;
        return '1';
      });
      if (!shouldQuery) {
        return order;
      }
    }

    try {
      const { adapter } = await this.providerService.getAdapter(order.provider, {
        requireEnabled: false,
      });
      const remote = await adapter.queryPayment({ orderNo: order.orderNo });

      if (remote.status === 'paid') {
        const res = await this.confirmOrderPaid(order.orderNo, {
          providerTradeNo: remote.providerTradeNo,
          paidAmount: remote.paidAmount,
          paidAt: remote.paidAt,
        });
        return res.order;
      }

      if (remote.status === 'closed') {
        const res = await this.closeOrderInternal(order.orderNo, '渠道交易已关闭');
        return res.order;
      }
    } catch (error) {
      this.fastify?.log?.warn(error, `[支付] 主动查单 ${orderNo} 失败（暂返回本地状态）`);
    }

    return order;
  }

  /**
   * 主动取消待支付订单（先查渠道确认未支付再关单，避免误关已付单）
   */
  async cancelOrder(orderNo, { userId = null, isAdmin = false, reason = '用户主动取消' } = {}) {
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.orderNo, orderNo))
      .limit(1);

    if (!order) throw payErr('支付单不存在', 404);
    if (!isAdmin && order.userId !== userId) {
      throw payErr('无权操作该支付单', 403);
    }
    if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
      throw payErr(`当前订单状态 (${order.status}) 不可取消`, 400);
    }

    // 关单前向渠道确认一次，若实际已支付则直接补单入账
    const synced = await this.syncOrderStatus(orderNo, { force: true });
    if (synced.status !== PAYMENT_ORDER_STATUS.PENDING) {
      return synced;
    }

    try {
      const { adapter } = await this.providerService.getAdapter(order.provider, {
        requireEnabled: false,
      });
      await adapter.closePayment({ orderNo: order.orderNo });
    } catch (error) {
      this.fastify?.log?.warn(error, `[支付] 渠道关单 ${orderNo} 失败，继续执行本地关单`);
    }

    const res = await this.closeOrderInternal(orderNo, reason);
    return res.order;
  }

  /**
   * 定时任务：自动关闭超时未支付订单并释放商城预扣库存
   */
  async closeExpiredOrders(batchLimit = 50) {
    const expired = await db
      .select({ orderNo: paymentOrders.orderNo })
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.status, PAYMENT_ORDER_STATUS.PENDING),
          lt(paymentOrders.expiresAt, new Date())
        )
      )
      .limit(batchLimit);

    let closedCount = 0;
    for (const row of expired) {
      try {
        const result = await this.cancelOrder(row.orderNo, {
          isAdmin: true,
          reason: '支付超时自动关闭',
        });
        if (result.status === PAYMENT_ORDER_STATUS.CLOSED) {
          closedCount++;
        }
      } catch (error) {
        this.fastify?.log?.error(error, `[支付] 自动关单 ${row.orderNo} 失败`);
      }
    }
    return closedCount;
  }

  /**
   * 管理员发起原路退款（并发安全：扣减已退 + 在途 pending 退款；不可拆分业务强制全额退款）
   */
  async initiateRefund({
    orderNo,
    amount = null,
    reason = '管理员发起退款',
    operatorUserId,
    idempotencyKey = null,
    request = null,
  }) {
    const scopedRefundKey = scopeIdempotencyKey(`refund:${orderNo}`, idempotencyKey);
    if (scopedRefundKey) {
      const [existing] = await db
        .select()
        .from(paymentRefunds)
        .where(eq(paymentRefunds.idempotencyKey, scopedRefundKey))
        .limit(1);
      if (existing) return { refund: existing, deduplicated: true };
    }

    // 1. 事务内锁定支付单，计入已退 + 在途 pending 退款，杜绝异步并发超额退款
    const { order, refund } = await db.transaction(async (tx) => {
      const [lockedOrder] = await tx
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.orderNo, orderNo))
        .for('update')
        .limit(1);

      if (!lockedOrder) throw payErr('支付单不存在', 404);
      if (
        lockedOrder.status !== PAYMENT_ORDER_STATUS.PAID &&
        lockedOrder.status !== PAYMENT_ORDER_STATUS.PARTIAL_REFUNDED
      ) {
        throw payErr(`订单状态 (${lockedOrder.status}) 不可退款`, 400);
      }

      const [pendingAgg] = await tx
        .select({ total: sql`COALESCE(SUM(${paymentRefunds.amount}), 0)` })
        .from(paymentRefunds)
        .where(
          and(
            eq(paymentRefunds.paymentOrderId, lockedOrder.id),
            eq(paymentRefunds.status, PAYMENT_REFUND_STATUS.PENDING)
          )
        );
      const pendingAmount = Number(pendingAgg?.total || 0);
      const remaining = Number(lockedOrder.amount) - Number(lockedOrder.refundedAmount || 0) - pendingAmount;

      if (remaining <= 0) {
        throw payErr('该订单已无剩余可退金额（可能存在处理中的在途退款）', 400, 'NO_REFUNDABLE_AMOUNT');
      }

      const refundAmount = amount != null ? Number(amount) : remaining;
      if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
        throw payErr('退款金额必须为正整数（分）', 400);
      }
      if (refundAmount > remaining) {
        throw payErr(
          `退款金额超出剩余可退金额（最多可退 ${remaining} 分${pendingAmount > 0 ? `，另有 ${pendingAmount} 分退款处理中` : ''}）`,
          400
        );
      }

      const bizHandler = this.getBizHandler(lockedOrder.bizType);
      if (bizHandler?.allowPartialRefund === false && refundAmount < Number(lockedOrder.amount)) {
        throw payErr(
          '该业务订单仅支持全额退款，以确保充值币或商城商品权益完整收回',
          400,
          'PARTIAL_REFUND_NOT_SUPPORTED'
        );
      }

      const [createdRefund] = await tx
        .insert(paymentRefunds)
        .values({
          refundNo: generatePaymentNo('PR'),
          paymentOrderId: lockedOrder.id,
          amount: refundAmount,
          status: PAYMENT_REFUND_STATUS.PENDING,
          reason: reason || '管理员发起退款',
          operatorUserId: operatorUserId || null,
          idempotencyKey: scopedRefundKey,
        })
        .returning();

      return { order: lockedOrder, refund: createdRefund };
    });

    // 2. 调用支付渠道原路退款接口
    const { adapter, record: providerRecord } = await this.providerService.getAdapter(order.provider, {
      requireEnabled: false,
    });
    const notifyUrl = this.providerService.resolveNotifyUrl(order.provider, providerRecord, request);

    try {
      const remote = await adapter.createRefund({ order, refund, notifyUrl });
      if (remote.status === 'succeeded') {
        const confirmed = await this.confirmRefundSucceeded(refund.refundNo, {
          providerRefundNo: remote.providerRefundNo,
          refundedAt: new Date(),
          raw: remote.raw,
        });
        return confirmed;
      }

      // 微信异步退款受理中（PROCESSING），先记录 providerRefundNo 等待退款回调
      const [processingRefund] = await db
        .update(paymentRefunds)
        .set({
          providerRefundNo: remote.providerRefundNo || null,
          rawResponse: remote.raw ? JSON.stringify(remote.raw) : null,
        })
        .where(eq(paymentRefunds.id, refund.id))
        .returning();

      return { refund: processingRefund, order };
    } catch (error) {
      await db
        .update(paymentRefunds)
        .set({
          status: PAYMENT_REFUND_STATUS.FAILED,
          rawResponse: JSON.stringify({ error: error.message, raw: error.raw || null }),
        })
        .where(eq(paymentRefunds.id, refund.id));
      throw error;
    }
  }

  /**
   * 原子确认退款成功并触发业务回退（冲正充值币 / 收回商城商品）
   */
  async confirmRefundSucceeded(refundNo, { providerRefundNo = null, refundedAt = null, raw = null } = {}) {
    return await db.transaction(async (tx) => {
      const [refund] = await tx
        .select()
        .from(paymentRefunds)
        .where(eq(paymentRefunds.refundNo, refundNo))
        .for('update')
        .limit(1);

      if (!refund) throw payErr(`退款单 ${refundNo} 不存在`, 404);
      if (refund.status === PAYMENT_REFUND_STATUS.SUCCEEDED) {
        const [order] = await tx
          .select()
          .from(paymentOrders)
          .where(eq(paymentOrders.id, refund.paymentOrderId))
          .limit(1);
        return { refund, order, deduplicated: true };
      }

      const [order] = await tx
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.id, refund.paymentOrderId))
        .for('update')
        .limit(1);

      if (!order) throw payErr('原支付单不存在', 404);

      const now = refundedAt ? new Date(refundedAt) : new Date();
      const newRefundedAmount = Number(order.refundedAmount || 0) + Number(refund.amount);
      if (newRefundedAmount > Number(order.amount)) {
        throw payErr(
          `退款总额 (${newRefundedAmount}) 超过订单实付金额 (${order.amount})，已拦截并需人工核查`,
          500,
          'REFUND_OVERFLOW'
        );
      }
      const isFullRefund = newRefundedAmount === Number(order.amount);
      const nextOrderStatus = isFullRefund
        ? PAYMENT_ORDER_STATUS.REFUNDED
        : PAYMENT_ORDER_STATUS.PARTIAL_REFUNDED;

      const [updatedRefund] = await tx
        .update(paymentRefunds)
        .set({
          status: PAYMENT_REFUND_STATUS.SUCCEEDED,
          providerRefundNo: providerRefundNo || refund.providerRefundNo,
          refundedAt: now,
          ...(raw ? { rawResponse: JSON.stringify(raw) } : {}),
        })
        .where(eq(paymentRefunds.id, refund.id))
        .returning();

      const [updatedOrder] = await tx
        .update(paymentOrders)
        .set({
          refundedAmount: newRefundedAmount,
          status: nextOrderStatus,
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      const bizHandler = this.getBizHandler(updatedOrder.bizType);
      if (bizHandler?.onRefunded) {
        await bizHandler.onRefunded({
          tx,
          order: updatedOrder,
          refund: updatedRefund,
          isFullRefund,
        });
      }

      return { refund: updatedRefund, order: updatedOrder, deduplicated: false };
    });
  }

  /**
   * 统一处理支付渠道异步回调（验签 -> 事件幂等落库 -> 状态流转 -> 渠道标准回包）
   */
  async handleWebhook(provider, { headers, rawBody, parsedBody }) {
    let adapter;
    try {
      ({ adapter } = await this.providerService.getAdapter(provider, { requireEnabled: false }));
    } catch (error) {
      return {
        statusCode: 400,
        contentType: 'application/json',
        body: { error: error.message },
      };
    }

    let event;
    try {
      event = await adapter.verifyAndParseWebhook({ headers, rawBody, parsedBody });
    } catch (error) {
      this.fastify?.log?.warn(error, `[支付 Webhook] ${provider} 验签或解析失败`);
      return adapter.formatWebhookResponse(false, error.message);
    }

    // 落库 Webhook 事件做审计与防重放
    const inserted = await db
      .insert(paymentWebhookEvents)
      .values({
        provider,
        eventId: String(event.eventId),
        eventType: event.eventType || null,
        orderNo: event.orderNo || null,
        verified: true,
        processStatus: 'received',
        rawHeaders: JSON.stringify(headers || {}),
        rawBody: rawBody || JSON.stringify(parsedBody || {}),
      })
      .onConflictDoNothing({
        target: [paymentWebhookEvents.provider, paymentWebhookEvents.eventId],
      })
      .returning();

    if (inserted.length === 0) {
      const [existingEvent] = await db
        .select()
        .from(paymentWebhookEvents)
        .where(
          and(
            eq(paymentWebhookEvents.provider, provider),
            eq(paymentWebhookEvents.eventId, String(event.eventId))
          )
        )
        .limit(1);

      if (existingEvent?.processStatus === 'processed' || existingEvent?.processStatus === 'ignored') {
        return adapter.formatWebhookResponse(true);
      }
    }

    try {
      if (event.kind === 'payment' && event.status === 'paid') {
        await this.confirmOrderPaid(event.orderNo, {
          providerTradeNo: event.providerTradeNo,
          paidAmount: event.amount,
          paidAt: event.paidAt,
        });
      } else if (event.kind === 'payment' && event.status === 'closed') {
        await this.closeOrderInternal(event.orderNo, '渠道异步通知已关单');
      } else if (event.kind === 'refund' && event.status === 'succeeded' && event.refundNo) {
        await this.confirmRefundSucceeded(event.refundNo, {
          providerRefundNo: event.providerRefundNo,
          refundedAt: event.refundedAt,
          raw: event.raw,
        });
      } else if (event.kind === 'refund' && event.status === 'failed' && event.refundNo) {
        await db
          .update(paymentRefunds)
          .set({
            status: PAYMENT_REFUND_STATUS.FAILED,
            rawResponse: JSON.stringify(event.raw || {}),
          })
          .where(eq(paymentRefunds.refundNo, event.refundNo));
      } else {
        await db
          .update(paymentWebhookEvents)
          .set({ processStatus: 'ignored' })
          .where(
            and(
              eq(paymentWebhookEvents.provider, provider),
              eq(paymentWebhookEvents.eventId, String(event.eventId))
            )
          );
        return adapter.formatWebhookResponse(true);
      }

      await db
        .update(paymentWebhookEvents)
        .set({ processStatus: 'processed' })
        .where(
          and(
            eq(paymentWebhookEvents.provider, provider),
            eq(paymentWebhookEvents.eventId, String(event.eventId))
          )
        );

      return adapter.formatWebhookResponse(true);
    } catch (error) {
      this.fastify?.log?.error(error, `[支付 Webhook] 处理 ${provider} 事件 ${event.eventId} 失败`);
      await db
        .update(paymentWebhookEvents)
        .set({ processStatus: 'failed', errorMessage: error.message })
        .where(
          and(
            eq(paymentWebhookEvents.provider, provider),
            eq(paymentWebhookEvents.eventId, String(event.eventId))
          )
        );
      return adapter.formatWebhookResponse(false, error.message);
    }
  }

  // ============ 订单查询 ============

  async listOrders({ userId = null, status = null, provider = null, bizType = null, keyword = null, page = 1, limit = 20 } = {}) {
    const offset = (page - 1) * limit;
    const conditions = [];
    if (userId) conditions.push(eq(paymentOrders.userId, userId));
    if (status) conditions.push(eq(paymentOrders.status, status));
    if (provider) conditions.push(eq(paymentOrders.provider, provider));
    if (bizType) conditions.push(eq(paymentOrders.bizType, bizType));
    if (keyword && String(keyword).trim()) {
      const pattern = `%${String(keyword).trim()}%`;
      conditions.push(
        or(
          ilike(paymentOrders.orderNo, pattern),
          ilike(paymentOrders.providerTradeNo, pattern),
          ilike(paymentOrders.bizOrderNo, pattern)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const items = await db
      .select()
      .from(paymentOrders)
      .where(whereClause)
      .orderBy(desc(paymentOrders.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(paymentOrders)
      .where(whereClause);

    return { items, total: Number(total), page, limit };
  }
}
