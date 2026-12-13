import { and, asc, eq, inArray } from 'drizzle-orm';
import db from '../../../db/index.js';
import { ledgerRechargePackages, sysCurrencies } from '../schema.js';

export const LEDGER_RECHARGE_BIZ_TYPE = 'ledger_recharge';

function rechargeErr(message, statusCode = 400, code = 'RECHARGE_ERROR') {
  return Object.assign(new Error(message), { statusCode, code });
}

function safeJsonParse(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * 查询法币充值套餐列表（自动补充主币种与赠金币种元数据）
 */
export async function listRechargePackages({ includeInactive = false } = {}) {
  const query = db
    .select({
      id: ledgerRechargePackages.id,
      name: ledgerRechargePackages.name,
      description: ledgerRechargePackages.description,
      priceAmount: ledgerRechargePackages.priceAmount,
      fiatCurrency: ledgerRechargePackages.fiatCurrency,
      targetCurrencyCode: ledgerRechargePackages.targetCurrencyCode,
      targetCurrencyName: sysCurrencies.name,
      targetCurrencySymbol: sysCurrencies.symbol,
      targetCurrencyPrecision: sysCurrencies.precision,
      creditAmount: ledgerRechargePackages.creditAmount,
      bonusCurrencyCode: ledgerRechargePackages.bonusCurrencyCode,
      bonusAmount: ledgerRechargePackages.bonusAmount,
      isActive: ledgerRechargePackages.isActive,
      displayOrder: ledgerRechargePackages.displayOrder,
      createdAt: ledgerRechargePackages.createdAt,
      updatedAt: ledgerRechargePackages.updatedAt,
    })
    .from(ledgerRechargePackages)
    .leftJoin(sysCurrencies, eq(ledgerRechargePackages.targetCurrencyCode, sysCurrencies.code));

  if (!includeInactive) {
    query.where(
      and(
        eq(ledgerRechargePackages.isActive, true),
        eq(sysCurrencies.isActive, true),
      ),
    );
  }

  const rows = await query.orderBy(
    asc(ledgerRechargePackages.displayOrder),
    asc(ledgerRechargePackages.id)
  );

  // 补充赠金币种的名称/符号/精度与启用状态（解决跨币种赠送前端精度错乱与停用币种过滤）
  const bonusCodes = [...new Set(rows.map((r) => r.bonusCurrencyCode).filter(Boolean))];
  const bonusCurrencyMap = new Map();
  if (bonusCodes.length > 0) {
    const bonusRows = await db
      .select({
        code: sysCurrencies.code,
        name: sysCurrencies.name,
        symbol: sysCurrencies.symbol,
        precision: sysCurrencies.precision,
        isActive: sysCurrencies.isActive,
      })
      .from(sysCurrencies)
      .where(inArray(sysCurrencies.code, bonusCodes));
    bonusRows.forEach((c) => bonusCurrencyMap.set(c.code, c));
  }

  const visibleRows = includeInactive
    ? rows
    : rows.filter((row) => {
        if (
          Number(row.bonusAmount || 0) > 0 &&
          row.bonusCurrencyCode &&
          row.bonusCurrencyCode !== row.targetCurrencyCode
        ) {
          const bonusCurr = bonusCurrencyMap.get(row.bonusCurrencyCode);
          return Boolean(bonusCurr?.isActive);
        }
        return true;
      });

  return visibleRows.map((row) => {
    const bonusCurr = row.bonusCurrencyCode ? bonusCurrencyMap.get(row.bonusCurrencyCode) : null;
    return {
      ...row,
      bonusCurrencyName: bonusCurr?.name || row.targetCurrencyName || row.targetCurrencyCode,
      bonusCurrencySymbol: bonusCurr?.symbol ?? row.targetCurrencySymbol ?? '',
      bonusCurrencyPrecision: bonusCurr ? bonusCurr.precision : (row.targetCurrencyPrecision ?? 0),
    };
  });
}

async function assertCurrencyExists(code, label = '货币') {
  const [curr] = await db
    .select({ code: sysCurrencies.code })
    .from(sysCurrencies)
    .where(eq(sysCurrencies.code, code))
    .limit(1);
  if (!curr) {
    throw rechargeErr(`${label} (${code}) 不存在`, 400, 'INVALID_CURRENCY');
  }
}

export async function createRechargePackage(data) {
  await assertCurrencyExists(data.targetCurrencyCode, '到账货币');
  if (data.bonusCurrencyCode) {
    await assertCurrencyExists(data.bonusCurrencyCode, '赠送货币');
  }

  const [pkg] = await db
    .insert(ledgerRechargePackages)
    .values({
      name: data.name,
      description: data.description || null,
      priceAmount: Number(data.priceAmount),
      fiatCurrency: data.fiatCurrency || 'CNY',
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

export async function updateRechargePackage(id, data) {
  const updateData = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description || null;
  if (data.priceAmount !== undefined) updateData.priceAmount = Number(data.priceAmount);
  if (data.fiatCurrency !== undefined) updateData.fiatCurrency = data.fiatCurrency;
  if (data.targetCurrencyCode !== undefined) {
    await assertCurrencyExists(data.targetCurrencyCode, '到账货币');
    updateData.targetCurrencyCode = data.targetCurrencyCode;
  }
  if (data.creditAmount !== undefined) updateData.creditAmount = Number(data.creditAmount);
  if (data.bonusCurrencyCode !== undefined) {
    if (data.bonusCurrencyCode) {
      await assertCurrencyExists(data.bonusCurrencyCode, '赠送货币');
    }
    updateData.bonusCurrencyCode = data.bonusCurrencyCode || null;
  }
  if (data.bonusAmount !== undefined) updateData.bonusAmount = Number(data.bonusAmount);
  if (data.isActive !== undefined) updateData.isActive = Boolean(data.isActive);
  if (data.displayOrder !== undefined) updateData.displayOrder = Number(data.displayOrder);

  if (Object.keys(updateData).length === 0) {
    throw rechargeErr('未提供需要更新的字段', 400, 'EMPTY_UPDATE');
  }

  const [pkg] = await db
    .update(ledgerRechargePackages)
    .set(updateData)
    .where(eq(ledgerRechargePackages.id, id))
    .returning();

  if (!pkg) throw rechargeErr('充值套餐不存在', 404, 'PACKAGE_NOT_FOUND');
  return pkg;
}

export async function deleteRechargePackage(id) {
  const [deleted] = await db
    .delete(ledgerRechargePackages)
    .where(eq(ledgerRechargePackages.id, id))
    .returning();
  if (!deleted) throw rechargeErr('充值套餐不存在', 404, 'PACKAGE_NOT_FOUND');
  return { success: true };
}

/**
 * 创建法币充值支付单（委托给可选的 fastify.payment 通用支付网关）
 */
export async function createRechargeOrder(
  fastify,
  {
    userId,
    packageId,
    provider,
    scene,
    idempotencyKey = null,
    clientIp = null,
    openid = null,
    returnUrl = null,
    request = null,
  }
) {
  if (!fastify.payment?.createOrder) {
    throw rechargeErr('支付扩展未启用，暂不支持在线充值', 400, 'PAYMENT_DISABLED');
  }

  const [pkg] = await db
    .select()
    .from(ledgerRechargePackages)
    .where(eq(ledgerRechargePackages.id, packageId))
    .limit(1);

  if (!pkg || !pkg.isActive) {
    throw rechargeErr('充值套餐不存在或已下架', 404, 'PACKAGE_NOT_FOUND');
  }

  const [targetCurrency] = await db
    .select({ isActive: sysCurrencies.isActive })
    .from(sysCurrencies)
    .where(eq(sysCurrencies.code, pkg.targetCurrencyCode))
    .limit(1);

  if (!targetCurrency || !targetCurrency.isActive) {
    throw rechargeErr('该充值套餐对应的货币已停用', 400, 'CURRENCY_INACTIVE');
  }

  if (
    Number(pkg.bonusAmount || 0) > 0 &&
    pkg.bonusCurrencyCode &&
    pkg.bonusCurrencyCode !== pkg.targetCurrencyCode
  ) {
    const [bonusCurrency] = await db
      .select({ isActive: sysCurrencies.isActive })
      .from(sysCurrencies)
      .where(eq(sysCurrencies.code, pkg.bonusCurrencyCode))
      .limit(1);

    if (!bonusCurrency || !bonusCurrency.isActive) {
      throw rechargeErr('该充值套餐的赠送货币已停用', 400, 'BONUS_CURRENCY_INACTIVE');
    }
  }

  return await fastify.payment.createOrder({
    userId,
    bizType: LEDGER_RECHARGE_BIZ_TYPE,
    bizOrderNo: String(pkg.id),
    subject: `账户充值 - ${pkg.name}`,
    amount: Number(pkg.priceAmount),
    fiatCurrency: pkg.fiatCurrency || 'CNY',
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
 * 向可选的 fastify.payment 注册法币充值履约与退款冲正处理器
 */
export function registerLedgerPaymentHandler(fastify) {
  if (!fastify.payment?.registerBizHandler) return;

  fastify.payment.registerBizHandler(LEDGER_RECHARGE_BIZ_TYPE, {
    allowPartialRefund: false,
    async onPaid({ tx, order }) {
      const ledger = fastify.ledger;
      if (!ledger) {
        throw rechargeErr('账本服务不可用，无法完成充值入账', 503);
      }

      const payload = safeJsonParse(order.bizPayload, {});
      const targetCurrencyCode = payload.targetCurrencyCode;
      const creditAmount = Number(payload.creditAmount || 0);
      const bonusCurrencyCode = payload.bonusCurrencyCode || targetCurrencyCode;
      const bonusAmount = Number(payload.bonusAmount || 0);

      if (!targetCurrencyCode || creditAmount <= 0) {
        throw rechargeErr('充值订单快照缺少有效币种或数量', 500);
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

    async onRefunded({ tx, order, refund, isFullRefund }) {
      if (!isFullRefund) return;
      const ledger = fastify.ledger;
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
