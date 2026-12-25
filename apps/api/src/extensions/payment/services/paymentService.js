import { randomBytes } from 'node:crypto';
import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import {
  paymentOrders,
  paymentRefunds,
  paymentWebhookEvents,
} from '../schema.js';
import { and, count, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { safeJsonParse, scopeIdempotencyKey } from '../utils.js';
import {
  DEFAULT_FIAT_CURRENCY,
  DEFAULT_ORDER_TTL_MINUTES,
  PAYMENT_ORDER_STATUS,
  PAYMENT_REFUND_STATUS,
  PROVIDER_DEFAULT_SCENES,
} from '../constants.js';
import { EVENTS } from '../../../constants/events.js';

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
 * 统一支付服务（纯收单内核，无具体业务扩展依赖）
 * - 维护业务履约处理器注册表（各业务扩展通过 registerBizHandler 按需注册）
 * - 处理建单、Webhook 验签入账、主动查单补单、超时关单与原路退款闭环
 */
export class PaymentService {
  constructor(fastify, providerService) {
    this.fastify = fastify;
    this.providerService = providerService;
    this.bizHandlers = new Map();
  }

  /**
   * 生成符合微信/支付宝规范的商户订单号（<= 32 字符）
   * @param {string} [prefix='PO']
   */
  generateOrderNo(prefix = 'PO') {
    return generatePaymentNo(prefix);
  }

  /**
   * 按用户隔离幂等键查询已存在的支付单（供业务方在预扣资源前防重入）
   */
  async findByIdempotencyKey(userId, idempotencyKey) {
    const scopedKey = scopeIdempotencyKey(`u:${userId ?? 'anon'}`, idempotencyKey);
    if (!scopedKey) return null;
    const [existing] = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.idempotencyKey, scopedKey),
          userId != null ? eq(paymentOrders.userId, userId) : undefined
        )
      )
      .limit(1);
    if (!existing) return null;
    return {
      order: existing,
      payment: safeJsonParse(existing.channelPayload, null),
      deduplicated: true,
    };
  }

  /**
   * 预校验支付渠道与支付场景是否可用，并返回 adapter / record / scene
   */
  async resolveProviderScene(provider, scene = null) {
    const { adapter, record: providerRecord } = await this.providerService.getAdapter(provider, {
      requireEnabled: true,
    });
    const effectiveScene =
      scene ||
      safeJsonParse(providerRecord.supportedScenes, PROVIDER_DEFAULT_SCENES[provider])[0];
    this.assertSceneSupported(providerRecord, effectiveScene);
    return { adapter, providerRecord, scene: effectiveScene };
  }

  /**
   * 通用业务外部支付建单编排（供 shop / membership 等独立业务扩展复用，消除重复编排与泄漏）
   * 流程：幂等预检 -> 渠道场景校验 -> 业务待支付单创建 -> 渠道建单 -> 任意异常自动取消业务单
   *
   * @param {object} params
   * @param {number} params.userId
   * @param {string} params.bizType
   * @param {string} [params.orderPrefix='PO'] - payment_orders 订单号前缀
   * @param {string} params.provider
   * @param {string|null} [params.scene]
   * @param {string|null} [params.idempotencyKey]
   * @param {string|null} [params.clientIp]
   * @param {string|null} [params.openid]
   * @param {string|null} [params.returnUrl]
   * @param {object|null} [params.request]
   * @param {string} [params.bizOrderKey='bizOrder'] - 返回体中业务单字段名（如 'shopOrder' / 'membershipOrder'）
   * @param {(bizOrderNo: string) => Promise<object|null>} [params.findBizOrder]
   * @param {(ctx: { paymentOrderNo: string, effectiveScene: string }) => Promise<object>} params.createPendingBizOrder
   * @param {(bizOrder: object) => Promise<{ subject: string, amount: number, fiatCurrency?: string, bizPayload?: object, updatedBizOrder?: object }>} params.buildPaymentParams
   * @param {(bizOrderNo: string, reason: string) => Promise<void>} params.cancelBizOrder
   */
  async createBizExternalOrder({
    userId,
    bizType,
    orderPrefix = 'PO',
    provider,
    scene = null,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
    bizOrderKey = 'bizOrder',
    findBizOrder = null,
    createPendingBizOrder,
    buildPaymentParams,
    cancelBizOrder,
  }) {
    // 1. 幂等重入预检
    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(userId, idempotencyKey);
      if (existing) {
        const existingBizOrder =
          existing.order?.bizOrderNo && findBizOrder
            ? await findBizOrder(existing.order.bizOrderNo)
            : null;
        return { ...existing, [bizOrderKey]: existingBizOrder };
      }
    }

    // 2. 预校验支付渠道与场景
    const { scene: effectiveScene } = await this.resolveProviderScene(provider, scene);
    const paymentOrderNo = this.generateOrderNo(orderPrefix);

    // 3. 创建业务待支付单（预扣库存/资格校验）
    let bizOrder = await createPendingBizOrder({ paymentOrderNo, effectiveScene });
    if (!bizOrder || bizOrder.status !== 'pending') {
      throw payErr(
        `关联业务订单当前状态（${bizOrder?.status || 'unknown'}）不可发起支付，请刷新后重新下单`,
        409,
        'BIZ_ORDER_NOT_PENDING'
      );
    }

    let released = false;
    const safeCancelBizOrder = async (reason) => {
      if (released) return;
      released = true;
      try {
        await cancelBizOrder(bizOrder.orderNo, reason);
      } catch (releaseErr) {
        this.fastify?.log?.error(
          releaseErr,
          `[支付编排:${bizType}] 自动取消业务单 ${bizOrder.orderNo} 失败`
        );
      }
    };

    try {
      // 4. 基于已锁定的业务单核算最终法币支付参数
      const paymentSpec = await buildPaymentParams(bizOrder);
      if (paymentSpec.updatedBizOrder) {
        bizOrder = paymentSpec.updatedBizOrder;
      }

      const amount = Number(paymentSpec.amount || 0);
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw payErr('法币支付金额配置异常，请稍后重试', 400, 'INVALID_FIAT_AMOUNT');
      }

      // 5. 创建外部支付单
      const result = await this.createOrder({
        userId,
        bizType,
        bizOrderNo: bizOrder.orderNo,
        orderNo: bizOrder.paymentOrderNo || paymentOrderNo,
        subject: paymentSpec.subject,
        amount,
        fiatCurrency: paymentSpec.fiatCurrency || DEFAULT_FIAT_CURRENCY,
        provider,
        scene: effectiveScene,
        bizPayload: paymentSpec.bizPayload || null,
        idempotencyKey,
        clientIp,
        openid,
        returnUrl,
        request,
        onChannelError: async () => {
          await safeCancelBizOrder('外部渠道下单失败');
        },
      });

      return { ...result, [bizOrderKey]: bizOrder };
    } catch (error) {
      await safeCancelBizOrder(error.message || '创建外部支付单失败');
      throw error;
    }
  }

  /**
   * 通用外部法币业务订单原路退款编排（供 shop / membership 等业务扩展复用，避免各扩展重复校验与回查骨架）
   */
  async initiateBizExternalRefund({
    bizOrder,
    reloadBizOrder,
    refundableStatuses = ['fulfilled'],
    refundedStatus = 'refunded',
    reason = '管理员发起退款',
    refundMeta = null,
    operatorUserId = null,
    request = null,
  }) {
    if (!bizOrder || bizOrder.paymentChannel !== 'external_payment') {
      return null;
    }
    if (bizOrder.status === refundedStatus) {
      return {
        order: bizOrder,
        alreadyRefunded: true,
        asyncPending: false,
        paymentOrderNo: bizOrder.paymentOrderNo || null,
      };
    }
    if (!refundableStatuses.includes(bizOrder.status)) {
      throw payErr(`当前订单状态（${bizOrder.status}）不可退款`, 409, 'INVALID_ORDER_STATUS');
    }
    if (!bizOrder.paymentOrderNo) {
      throw payErr(
        '该外部支付订单缺少关联支付单号，请前往「支付管理」核查',
        400,
        'PAYMENT_ORDER_MISSING'
      );
    }

    const payRes = await this.initiateRefund({
      orderNo: bizOrder.paymentOrderNo,
      reason,
      refundMeta,
      operatorUserId,
      request,
    });

    const latestOrder = typeof reloadBizOrder === 'function' ? await reloadBizOrder() : null;

    return {
      order: latestOrder || bizOrder,
      refund: payRes?.refund || null,
      paymentOrder: payRes?.order || null,
      paymentOrderNo: bizOrder.paymentOrderNo,
      asyncPending: payRes?.refund?.status === PAYMENT_REFUND_STATUS.PENDING,
      alreadyRefunded: false,
    };
  }

  /**
   * 注册业务履约处理器
   * @param {string} bizType
   * @param {{ allowPartialRefund?: boolean, onPaid?: Function, onClosed?: Function, onRefunded?: Function }} handler
   */
  registerBizHandler(bizType, handler) {
    this.bizHandlers.set(bizType, handler);
    this.fastify?.log?.debug(`[支付] 已注册业务处理器: ${bizType}`);
  }

  getBizHandler(bizType) {
    return this.bizHandlers.get(bizType) || null;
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
      const existing = await this.findByIdempotencyKey(userId, idempotencyKey);
      if (existing) {
        return existing;
      }
    }

    const { adapter, providerRecord, scene: effectiveScene } = await this.resolveProviderScene(
      provider,
      scene
    );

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
        .set({ status: PAYMENT_ORDER_STATUS.FAILED, idempotencyKey: null, closedAt: new Date() })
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

  // ============ 支付成功确认 / 主动查单 / 关单 / 退款 ============

  /**
   * 原子确认支付单已支付并执行对应业务履约（Webhook 与主动查单共用，绝对幂等）
   */
  async confirmOrderPaid(orderNo, { providerTradeNo = null, paidAmount = null, paidAt = null } = {}) {
    const afterCommitHooks = [];
    const txResult = await db.transaction(async (tx) => {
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
        // 关单失败等极端场景下用户完成延迟付款：固化实付凭据与异常标记，便于后台核查并支持原路退款
        const prevPayload = safeJsonParse(order.bizPayload, {});
        const effectivePaidAt = paidAt ? new Date(paidAt) : new Date();
        const nextPayload = {
          ...prevPayload,
          latePaid: true,
          latePaidAt: effectivePaidAt.toISOString(),
          latePaidTradeNo: providerTradeNo || order.providerTradeNo || null,
          latePaidAmount: paidAmount != null ? Number(paidAmount) : Number(order.amount),
        };
        const [flaggedOrder] = await tx
          .update(paymentOrders)
          .set({
            providerTradeNo: providerTradeNo || order.providerTradeNo,
            paidAt: order.paidAt || effectivePaidAt,
            bizPayload: JSON.stringify(nextPayload),
          })
          .where(eq(paymentOrders.id, order.id))
          .returning();

        this.fastify?.log?.warn(
          { orderNo, status: order.status, providerTradeNo },
          '[支付] 非待支付订单收到支付成功通知（关单后延迟到账），已标记 latePaid 供后台原路核退'
        );
        return { order: flaggedOrder || order, ignored: true, latePaid: true };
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

      // 执行业务履约（允许注册事务提交后的异步副作用，如站内信/缓存清理）
      const bizHandler = this.getBizHandler(paidOrder.bizType);
      let fulfillResult = null;
      if (bizHandler?.onPaid) {
        fulfillResult = await bizHandler.onPaid({
          tx,
          order: paidOrder,
          onAfterCommit: (fn) => {
            if (typeof fn === 'function') afterCommitHooks.push(fn);
          },
        });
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

    for (const hook of afterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        this.fastify?.log?.error(err, `[支付] 支付单 ${orderNo} 事务提交后副作用执行失败`);
      }
    }

    if (!txResult.deduplicated && !txResult.ignored && txResult.order) {
      const paid = txResult.order;
      this.fastify?.eventBus?.emit(EVENTS.PAYMENT_ORDER_PAID, {
        orderNo: paid.orderNo,
        bizType: paid.bizType,
        bizOrderNo: paid.bizOrderNo,
        userId: paid.userId,
        amount: paid.amount,
        currency: paid.fiatCurrency,
        provider: paid.provider,
        paidAt: paid.paidAt,
      });
    }

    return txResult;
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
   * 定时任务：自动关闭超时未支付订单并触发各业务方的关单补偿回调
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
    refundMeta = null,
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
      const lockedPayload = safeJsonParse(lockedOrder.bizPayload, {});
      const isLatePaidClosedOrder =
        lockedOrder.status === PAYMENT_ORDER_STATUS.CLOSED &&
        Boolean(lockedPayload?.latePaid) &&
        Boolean(lockedOrder.providerTradeNo || lockedOrder.paidAt);

      if (
        lockedOrder.status !== PAYMENT_ORDER_STATUS.PAID &&
        lockedOrder.status !== PAYMENT_ORDER_STATUS.PARTIAL_REFUNDED &&
        !isLatePaidClosedOrder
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
          '该业务订单仅支持全额退款，不支持部分退款',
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

      let orderForReturn = lockedOrder;
      if (refundMeta && typeof refundMeta === 'object') {
        const prevPayload = safeJsonParse(lockedOrder.bizPayload, {});
        const nextPayload = {
          ...prevPayload,
          refundMetaByNo: {
            ...(prevPayload.refundMetaByNo || {}),
            [createdRefund.refundNo]: refundMeta,
          },
        };
        const [updatedPayloadOrder] = await tx
          .update(paymentOrders)
          .set({ bizPayload: JSON.stringify(nextPayload) })
          .where(eq(paymentOrders.id, lockedOrder.id))
          .returning();
        if (updatedPayloadOrder) {
          orderForReturn = updatedPayloadOrder;
        }
      }

      return { order: orderForReturn, refund: createdRefund };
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
   * 原子确认退款成功并触发对应业务处理器的退款回退回调
   */
  async confirmRefundSucceeded(refundNo, { providerRefundNo = null, refundedAt = null, raw = null } = {}) {
    const refundAfterCommitHooks = [];
    const txResult = await db.transaction(async (tx) => {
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
      if (refund.status !== PAYMENT_REFUND_STATUS.PENDING) {
        throw payErr(
          `退款单 ${refundNo} 当前状态为 ${refund.status}，无法确认退款成功`,
          409,
          'INVALID_REFUND_STATUS'
        );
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

      const prevOrderPayload = safeJsonParse(order.bizPayload, {});
      const wasLatePaidClosed =
        order.status === PAYMENT_ORDER_STATUS.CLOSED && Boolean(prevOrderPayload?.latePaid);

      const [updatedOrder] = await tx
        .update(paymentOrders)
        .set({
          refundedAmount: newRefundedAmount,
          status: nextOrderStatus,
          ...(wasLatePaidClosed
            ? {
                bizPayload: JSON.stringify({
                  ...prevOrderPayload,
                  latePaidRefundedAt: now.toISOString(),
                }),
              }
            : {}),
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      // 已关闭但延迟到账的异常单从未执行过业务履约，退款时跳过 bizHandler.onRefunded
      const bizHandler = wasLatePaidClosed ? null : this.getBizHandler(updatedOrder.bizType);
      if (bizHandler?.onRefunded) {
        const orderPayload = safeJsonParse(updatedOrder.bizPayload, {});
        const refundMeta = orderPayload?.refundMetaByNo?.[updatedRefund.refundNo] || null;
        await bizHandler.onRefunded({
          tx,
          order: updatedOrder,
          refund: updatedRefund,
          refundMeta,
          isFullRefund,
          onAfterCommit: (fn) => {
            if (typeof fn === 'function') refundAfterCommitHooks.push(fn);
          },
        });
      }

      return { refund: updatedRefund, order: updatedOrder, deduplicated: false };
    });

    for (const hook of refundAfterCommitHooks) {
      try {
        await hook();
      } catch (err) {
        this.fastify?.log?.error(err, `[支付] 退款单 ${refundNo} 事务提交后副作用执行失败`);
      }
    }

    return txResult;
  }

  /**
   * 主动向支付渠道查询在途退款单状态并同步落库（解决微信/支付宝异步退款回调漏收卡死）
   */
  async syncRefundStatus(refundNo) {
    const [refund] = await db
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.refundNo, refundNo))
      .limit(1);

    if (!refund) throw payErr(`退款单 ${refundNo} 不存在`, 404, 'REFUND_NOT_FOUND');

    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, refund.paymentOrderId))
      .limit(1);

    if (!order) throw payErr('关联支付单不存在', 404, 'ORDER_NOT_FOUND');

    if (refund.status !== PAYMENT_REFUND_STATUS.PENDING) {
      return { refund, order, synced: false };
    }

    const { adapter } = await this.providerService.getAdapter(order.provider, {
      requireEnabled: false,
    });
    if (typeof adapter.queryRefund !== 'function') {
      throw payErr(`支付渠道 ${order.provider} 暂不支持主动查单退款状态`, 400, 'QUERY_REFUND_UNSUPPORTED');
    }

    const remote = await adapter.queryRefund({ order, refund });
    if (remote.status === 'succeeded') {
      const confirmed = await this.confirmRefundSucceeded(refund.refundNo, {
        providerRefundNo: remote.providerRefundNo,
        refundedAt: new Date(),
        raw: remote.raw,
      });
      return { ...confirmed, synced: true };
    }

    if (remote.status === 'failed') {
      const [failedRefund] = await db
        .update(paymentRefunds)
        .set({
          status: PAYMENT_REFUND_STATUS.FAILED,
          providerRefundNo: remote.providerRefundNo || refund.providerRefundNo,
          rawResponse: remote.raw ? JSON.stringify(remote.raw) : refund.rawResponse,
        })
        .where(eq(paymentRefunds.id, refund.id))
        .returning();
      return { refund: failedRefund, order, synced: true };
    }

    return { refund, order, synced: false };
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

    const rows = await db
      .select({
        order: paymentOrders,
        username: users.username,
        userName: users.name,
        userAvatar: users.avatar,
      })
      .from(paymentOrders)
      .leftJoin(users, eq(paymentOrders.userId, users.id))
      .where(whereClause)
      .orderBy(desc(paymentOrders.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(paymentOrders)
      .where(whereClause);

    const orderIds = rows.map((r) => r.order.id);
    const refundRows =
      orderIds.length > 0
        ? await db
            .select()
            .from(paymentRefunds)
            .where(inArray(paymentRefunds.paymentOrderId, orderIds))
            .orderBy(desc(paymentRefunds.createdAt))
        : [];
    const refundsByOrderId = new Map();
    for (const rf of refundRows) {
      if (!refundsByOrderId.has(rf.paymentOrderId)) {
        refundsByOrderId.set(rf.paymentOrderId, []);
      }
      refundsByOrderId.get(rf.paymentOrderId).push(rf);
    }

    const items = rows.map((row) => {
      const payload = safeJsonParse(row.order.bizPayload, {});
      const orderRefunds = refundsByOrderId.get(row.order.id) || [];
      const pendingRefund = orderRefunds.find((rf) => rf.status === PAYMENT_REFUND_STATUS.PENDING) || null;
      const bizHandler = this.getBizHandler(row.order.bizType);
      const allowPartialRefund = bizHandler?.allowPartialRefund !== false;

      return {
        ...row.order,
        latePaid: Boolean(payload?.latePaid),
        latePaidAt: payload?.latePaidAt || null,
        pendingRefundNo: pendingRefund?.refundNo || null,
        pendingRefundAmount: pendingRefund ? Number(pendingRefund.amount) : 0,
        allowPartialRefund,
        user: row.order.userId
          ? {
              id: row.order.userId,
              username: row.username,
              name: row.userName,
              avatar: row.userAvatar,
            }
          : null,
      };
    });

    return { items, total: Number(total), page, limit };
  }

  /**
   * 惰性校验并关闭已超过有效期的 pending 支付单（供下单防阻塞校验调用，避免用户被 2 小时定时清理锁死）
   */
  async expirePendingOrderIfStale(orderNo) {
    if (!orderNo) return { expired: false, status: null };
    const order = await this.getOrderByNo(orderNo);
    if (!order) return { expired: true, status: 'missing' };
    if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
      return { expired: order.status !== PAYMENT_ORDER_STATUS.PAID, status: order.status };
    }
    const now = new Date();
    if (!order.expiresAt || new Date(order.expiresAt) > now) {
      return { expired: false, status: order.status };
    }
    // 过期前先强制查单一次防误关已付款单
    try {
      const synced = await this.syncOrderStatus(orderNo, { force: true });
      if (synced.status !== PAYMENT_ORDER_STATUS.PENDING) {
        return { expired: synced.status !== PAYMENT_ORDER_STATUS.PAID, status: synced.status };
      }
    } catch {
      // 查单失败继续执行关单
    }
    try {
      const { adapter } = await this.providerService.getAdapter(order.provider, {
        requireEnabled: false,
      });
      await adapter.closePayment({ orderNo: order.orderNo }).catch(() => {});
    } catch {
      // 忽略渠道关单异常，优先落库本地关单
    }
    await this.closeOrderInternal(order.orderNo, '订单超时自动关闭（下单惰性清理）');
    return { expired: true, status: PAYMENT_ORDER_STATUS.CLOSED };
  }

  /**
   * 获取待支付订单的收银台载荷（用于用户关闭弹窗后「继续支付」）
   */
  async getCheckoutPayload(orderNo, { userId = null, isAdmin = false } = {}) {
    const localOrder = await this.getOrderByNo(orderNo);
    if (!localOrder) {
      throw payErr('支付单不存在', 404, 'ORDER_NOT_FOUND');
    }
    if (!isAdmin && localOrder.userId !== userId) {
      throw payErr('无权访问该支付单', 403, 'FORBIDDEN');
    }

    // 先向渠道强制同步一次状态（若用户已付款则直接完成履约返回 paid）
    let order = localOrder;
    if (localOrder.status === PAYMENT_ORDER_STATUS.PENDING) {
      try {
        order = await this.syncOrderStatus(orderNo, { force: true });
      } catch {
        order = localOrder;
      }
    }

    if (order.status !== PAYMENT_ORDER_STATUS.PENDING) {
      return { order, payment: null };
    }

    if (order.expiresAt && new Date(order.expiresAt) <= new Date()) {
      await this.expirePendingOrderIfStale(orderNo);
      throw payErr('该待支付订单已超时关闭，请重新下单', 409, 'ORDER_EXPIRED');
    }

    const payment = safeJsonParse(order.channelPayload, null);
    if (!payment) {
      throw payErr('支付凭据已失效，请取消后重新下单', 409, 'CHECKOUT_PAYLOAD_MISSING');
    }

    return { order, payment };
  }
}
