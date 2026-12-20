import db from '../../../db/index.js';
import { sysCurrencies, sysAccounts, sysTransactions } from '../schema.js';
import { eq, and, inArray } from 'drizzle-orm';
import { DEFAULT_CURRENCY_CODE, TRANSACTION_DIRECTIONS } from '../constants.js';

/**
 * 将最小货币单位整数按精度格式化为展示字符串
 * 例如：formatCurrencyAmount(1050, 2) => '10.50'；formatCurrencyAmount(100, 0) => '100'
 * @param {number} amount
 * @param {number} [precision=0]
 * @returns {string}
 */
export function formatCurrencyAmount(amount, precision = 0) {
  const num = Number(amount || 0);
  const p = Number.isInteger(precision) && precision > 0 ? precision : 0;
  if (p === 0) return String(num);
  return (num / 10 ** p).toFixed(p);
}

/**
 * 账本业务错误（带结构化错误码与 HTTP 状态码）
 */
export class LedgerError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * 账本服务
 * 处理所有货币交易，具备行锁并发安全、外部事务透传与基础不变量校验。
 */
export class LedgerService {
  constructor(fastify) {
    this.fastify = fastify;
  }

  /**
   * 统一事务执行器：外部传入 tx 时直接复用，否则开启新事务。
   * @param {object|undefined} tx
   * @param {(trx: object) => Promise<any>} fn
   */
  async withTx(tx, fn) {
    if (tx) {
      return await fn(tx);
    }
    return await db.transaction(fn);
  }

  /**
   * 校验记账金额必须为正安全整数（最小货币单位）
   * @param {number} amount
   */
  assertValidAmount(amount) {
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new LedgerError('INVALID_AMOUNT', 'Amount must be a positive safe integer', 400);
    }
  }

  /**
   * 校验货币存在且处于启用状态
   * @param {string} currencyCode
   * @param {object} tx
   * @param {{ allowInactiveCurrency?: boolean }} [options]
   */
  async assertCurrencyValid(currencyCode, tx, { allowInactiveCurrency = false } = {}) {
    const [currency] = await tx
      .select()
      .from(sysCurrencies)
      .where(eq(sysCurrencies.code, currencyCode))
      .limit(1);

    if (!currency) {
      throw new LedgerError('CURRENCY_NOT_FOUND', `Currency '${currencyCode}' does not exist`, 404);
    }
    if (!allowInactiveCurrency && !currency.isActive) {
      throw new LedgerError('CURRENCY_INACTIVE', `Currency '${currencyCode}' is not active`, 403);
    }
    return currency;
  }

  /**
   * 校验账户未被冻结
   * @param {object} account
   * @param {{ ignoreFrozen?: boolean }} [options]
   */
  assertAccountNotFrozen(account, { ignoreFrozen = false } = {}) {
    if (!ignoreFrozen && account.isFrozen) {
      throw new LedgerError('ACCOUNT_FROZEN', 'Account is frozen', 403);
    }
  }

  /**
   * 获取或创建用户的特定货币账户（安全处理并发创建，不污染外层事务）。
   * @param {number} userId
   * @param {string} currencyCode
   * @param {object} [tx] - 可选的事务上下文
   */
  async getAccount(userId, currencyCode, tx = db) {
    let [account] = await tx
      .select()
      .from(sysAccounts)
      .where(and(
        eq(sysAccounts.userId, userId),
        eq(sysAccounts.currencyCode, currencyCode)
      ))
      .limit(1);

    if (!account) {
      await tx
        .insert(sysAccounts)
        .values({
          userId,
          currencyCode,
          balance: 0,
          totalEarned: 0,
          totalSpent: 0,
        })
        .onConflictDoNothing();

      [account] = await tx
        .select()
        .from(sysAccounts)
        .where(and(
          eq(sysAccounts.userId, userId),
          eq(sysAccounts.currencyCode, currencyCode)
        ))
        .limit(1);
    }
    return account;
  }

  /**
   * 确保账户存在并加行级排他锁（SELECT ... FOR UPDATE），防止并发丢失更新。
   * 必须在事务上下文中调用。
   * @param {number} userId
   * @param {string} currencyCode
   * @param {object} tx
   */
  async lockAccount(userId, currencyCode, tx) {
    await tx
      .insert(sysAccounts)
      .values({
        userId,
        currencyCode,
        balance: 0,
        totalEarned: 0,
        totalSpent: 0,
      })
      .onConflictDoNothing();

    const [account] = await tx
      .select()
      .from(sysAccounts)
      .where(and(
        eq(sysAccounts.userId, userId),
        eq(sysAccounts.currencyCode, currencyCode)
      ))
      .for('update')
      .limit(1);

    return account;
  }

  /**
   * 格式化最小货币单位金额
   * @param {number} amount
   * @param {number} [precision=0]
   * @returns {string}
   */
  formatAmount(amount, precision = 0) {
    return formatCurrencyAmount(amount, precision);
  }

  /**
   * 按唯一幂等键查询既有流水
   * @param {string} idempotencyKey
   * @param {object} [tx=db]
   */
  async findByIdempotencyKey(idempotencyKey, tx = db) {
    if (!idempotencyKey) return null;
    const [row] = await tx
      .select()
      .from(sysTransactions)
      .where(eq(sysTransactions.idempotencyKey, String(idempotencyKey)))
      .limit(1);
    return row || null;
  }

  /**
   * 授予用户货币（系统 -> 用户）。
   * @param {object} params
   * @param {number} params.userId
   * @param {number} params.amount
   * @param {string} params.currencyCode
   * @param {string} params.type
   * @param {string} [params.referenceType]
   * @param {string|number} [params.referenceId]
   * @param {number} [params.relatedUserId]
   * @param {string} [params.idempotencyKey] - 可选账本级唯一幂等键
   * @param {number} [params.parentTransactionId] - 可选父流水 ID
   * @param {string} [params.description]
   * @param {object} [params.metadata]
   * @param {object} [params.tx] - 可选外部事务
   * @param {boolean} [params.allowInactiveCurrency=false]
   * @param {boolean} [params.ignoreFrozen=false]
   */
  async grant({
    userId,
    amount,
    currencyCode,
    type,
    referenceType,
    referenceId,
    relatedUserId,
    idempotencyKey,
    parentTransactionId,
    description,
    metadata,
    tx,
    allowInactiveCurrency = false,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });
      const account = await this.lockAccount(userId, currencyCode, trx);

      // 持有账户行锁后检查幂等键：并发重入在此串行化并安全命中既有流水
      if (idempotencyKey) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existing) {
          return { ...existing, deduplicated: true };
        }
      }

      this.assertAccountNotFrozen(account, { ignoreFrozen });

      const newBalance = Number(account.balance) + amount;
      const newTotalEarned = Number(account.totalEarned) + amount;
      const currentFrozen = Number(account.frozenBalance || 0);

      await trx
        .update(sysAccounts)
        .set({
          balance: newBalance,
          totalEarned: newTotalEarned,
        })
        .where(eq(sysAccounts.id, account.id));

      const [transaction] = await trx
        .insert(sysTransactions)
        .values({
          userId,
          accountId: account.id,
          currencyCode,
          amount,
          balanceAfter: newBalance,
          frozenBalanceAfter: currentFrozen,
          direction: TRANSACTION_DIRECTIONS.CREDIT,
          type,
          referenceType: referenceType || null,
          referenceId: referenceId != null ? String(referenceId) : null,
          idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
          parentTransactionId: parentTransactionId ?? null,
          relatedUserId: relatedUserId ?? null,
          description: description || null,
          metadata: metadata ? JSON.stringify(metadata) : null,
        })
        .returning();

      return transaction;
    });
  }

  /**
   * 从用户扣除货币（用户 -> 系统）。
   * @param {object} params
   * @param {number} params.userId
   * @param {number} params.amount
   * @param {string} params.currencyCode
   * @param {string} params.type
   * @param {string} [params.referenceType]
   * @param {string|number} [params.referenceId]
   * @param {number} [params.relatedUserId]
   * @param {string} [params.idempotencyKey] - 可选账本级唯一幂等键
   * @param {number} [params.parentTransactionId] - 可选父流水 ID
   * @param {string} [params.description]
   * @param {object} [params.metadata]
   * @param {boolean} [params.allowNegative=false]
   * @param {object} [params.tx] - 可选外部事务
   * @param {boolean} [params.allowInactiveCurrency=false]
   * @param {boolean} [params.ignoreFrozen=false]
   */
  async deduct({
    userId,
    amount,
    currencyCode,
    type,
    referenceType,
    referenceId,
    relatedUserId,
    idempotencyKey,
    parentTransactionId,
    description,
    metadata,
    allowNegative = false,
    tx,
    allowInactiveCurrency = false,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });
      const account = await this.lockAccount(userId, currencyCode, trx);

      if (idempotencyKey) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existing) {
          return { ...existing, deduplicated: true };
        }
      }

      this.assertAccountNotFrozen(account, { ignoreFrozen });

      if (!allowNegative && Number(account.balance) < amount) {
        throw new LedgerError(
          'INSUFFICIENT_FUNDS',
          `Insufficient funds. Balance: ${account.balance}, Required: ${amount}`,
          400
        );
      }

      const newBalance = Number(account.balance) - amount;
      const newTotalSpent = Number(account.totalSpent) + amount;
      const currentFrozen = Number(account.frozenBalance || 0);

      await trx
        .update(sysAccounts)
        .set({
          balance: newBalance,
          totalSpent: newTotalSpent,
        })
        .where(eq(sysAccounts.id, account.id));

      const [transaction] = await trx
        .insert(sysTransactions)
        .values({
          userId,
          accountId: account.id,
          currencyCode,
          amount: -amount, // 扣除为负数
          balanceAfter: newBalance,
          frozenBalanceAfter: currentFrozen,
          direction: TRANSACTION_DIRECTIONS.DEBIT,
          type,
          referenceType: referenceType || null,
          referenceId: referenceId != null ? String(referenceId) : null,
          idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
          parentTransactionId: parentTransactionId ?? null,
          relatedUserId: relatedUserId ?? null,
          description: description || null,
          metadata: metadata ? JSON.stringify(metadata) : null,
        })
        .returning();

      return transaction;
    });
  }

  /**
   * 在用户之间转账货币（用户 A -> 用户 B）。
   * 按 userId 升序固定顺序加行锁，彻底避免并发双花与 A↔B 互转死锁。
   * @param {object} params
   * @param {number} params.fromUserId
   * @param {number} params.toUserId
   * @param {number} params.amount
   * @param {string} params.currencyCode
   * @param {string} params.type
   * @param {string} [params.referenceType]
   * @param {string|number} [params.referenceId]
   * @param {string} [params.idempotencyKey] - 可选账本级唯一幂等键（内部派生 :from 与 :to）
   * @param {string} [params.description]
   * @param {object} [params.metadata]
   * @param {object} [params.tx] - 可选外部事务
   * @param {boolean} [params.allowInactiveCurrency=false]
   * @param {boolean} [params.ignoreFrozen=false]
   */
  async transfer({
    fromUserId,
    toUserId,
    amount,
    currencyCode,
    type,
    referenceType,
    referenceId,
    idempotencyKey,
    description,
    metadata,
    tx,
    allowInactiveCurrency = false,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);
    if (fromUserId === toUserId) {
      throw new LedgerError('SELF_TRANSFER', 'Cannot transfer to self', 400);
    }

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });

      // 按 userId 升序依次加行锁，防止并发互转死锁
      const [firstUserId, secondUserId] =
        fromUserId < toUserId ? [fromUserId, toUserId] : [toUserId, fromUserId];
      const firstAccount = await this.lockAccount(firstUserId, currencyCode, trx);
      const secondAccount = await this.lockAccount(secondUserId, currencyCode, trx);

      const fromKey = idempotencyKey ? `${idempotencyKey}:from` : null;
      const toKey = idempotencyKey ? `${idempotencyKey}:to` : null;
      if (fromKey && toKey) {
        const existingFrom = await this.findByIdempotencyKey(fromKey, trx);
        const existingTo = await this.findByIdempotencyKey(toKey, trx);
        if (existingFrom && existingTo) {
          return { fromTx: existingFrom, toTx: existingTo, deduplicated: true };
        }
      }

      const fromAccount = fromUserId < toUserId ? firstAccount : secondAccount;
      const toAccount = fromUserId < toUserId ? secondAccount : firstAccount;

      this.assertAccountNotFrozen(fromAccount, { ignoreFrozen });
      this.assertAccountNotFrozen(toAccount, { ignoreFrozen });

      if (Number(fromAccount.balance) < amount) {
        throw new LedgerError(
          'INSUFFICIENT_FUNDS',
          `Insufficient funds. Balance: ${fromAccount.balance}, Required: ${amount}`,
          400
        );
      }

      // 更新来源账户
      const fromNewBalance = Number(fromAccount.balance) - amount;
      await trx
        .update(sysAccounts)
        .set({
          balance: fromNewBalance,
          totalSpent: Number(fromAccount.totalSpent) + amount,
        })
        .where(eq(sysAccounts.id, fromAccount.id));

      // 更新目标账户
      const toNewBalance = Number(toAccount.balance) + amount;
      await trx
        .update(sysAccounts)
        .set({
          balance: toNewBalance,
          totalEarned: Number(toAccount.totalEarned) + amount,
        })
        .where(eq(sysAccounts.id, toAccount.id));

      const normalizedRefId = referenceId != null ? String(referenceId) : null;
      const serializedMeta = metadata ? JSON.stringify(metadata) : null;

      // 创建来源交易
      const [fromTx] = await trx
        .insert(sysTransactions)
        .values({
          userId: fromUserId,
          accountId: fromAccount.id,
          currencyCode,
          amount: -amount,
          balanceAfter: fromNewBalance,
          frozenBalanceAfter: Number(fromAccount.frozenBalance || 0),
          direction: TRANSACTION_DIRECTIONS.DEBIT,
          type,
          referenceType: referenceType || null,
          referenceId: normalizedRefId,
          idempotencyKey: fromKey,
          relatedUserId: toUserId,
          description: description || `Transfer to user ${toUserId}`,
          metadata: serializedMeta,
        })
        .returning();

      // 创建目标交易
      const [toTx] = await trx
        .insert(sysTransactions)
        .values({
          userId: toUserId,
          accountId: toAccount.id,
          currencyCode,
          amount,
          balanceAfter: toNewBalance,
          frozenBalanceAfter: Number(toAccount.frozenBalance || 0),
          direction: TRANSACTION_DIRECTIONS.CREDIT,
          type,
          referenceType: referenceType || null,
          referenceId: normalizedRefId,
          idempotencyKey: toKey,
          relatedUserId: fromUserId,
          description: description || `Transfer from user ${fromUserId}`,
          metadata: serializedMeta,
        })
        .returning();

      return { fromTx, toTx };
    });
  }

  /**
   * 冻结用户可用余额（可用余额 -> 冻结余额，不计入 totalSpent）。
   * 适用于担保交易、提现审核、预授权等场景。
   */
  async hold({
    userId,
    amount,
    currencyCode,
    type = 'hold',
    referenceType,
    referenceId,
    idempotencyKey,
    description,
    metadata,
    tx,
    allowInactiveCurrency = false,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });
      const account = await this.lockAccount(userId, currencyCode, trx);

      if (idempotencyKey) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existing) {
          return { ...existing, deduplicated: true };
        }
      }

      this.assertAccountNotFrozen(account, { ignoreFrozen });

      if (Number(account.balance) < amount) {
        throw new LedgerError(
          'INSUFFICIENT_FUNDS',
          `Insufficient funds. Balance: ${account.balance}, Required: ${amount}`,
          400
        );
      }

      const newBalance = Number(account.balance) - amount;
      const newFrozenBalance = Number(account.frozenBalance || 0) + amount;

      await trx
        .update(sysAccounts)
        .set({
          balance: newBalance,
          frozenBalance: newFrozenBalance,
        })
        .where(eq(sysAccounts.id, account.id));

      const [transaction] = await trx
        .insert(sysTransactions)
        .values({
          userId,
          accountId: account.id,
          currencyCode,
          amount: -amount,
          balanceAfter: newBalance,
          frozenBalanceAfter: newFrozenBalance,
          direction: TRANSACTION_DIRECTIONS.HOLD,
          type,
          referenceType: referenceType || null,
          referenceId: referenceId != null ? String(referenceId) : null,
          idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
          description: description || '资金冻结',
          metadata: metadata ? JSON.stringify(metadata) : null,
        })
        .returning();

      return transaction;
    });
  }

  /**
   * 释放冻结余额回到可用余额（冻结余额 -> 可用余额）。
   */
  async release({
    userId,
    amount,
    currencyCode,
    type = 'release',
    referenceType,
    referenceId,
    parentTransactionId,
    idempotencyKey,
    description,
    metadata,
    tx,
    allowInactiveCurrency = true,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });
      const account = await this.lockAccount(userId, currencyCode, trx);

      if (idempotencyKey) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existing) {
          return { ...existing, deduplicated: true };
        }
      }

      this.assertAccountNotFrozen(account, { ignoreFrozen });

      const currentFrozen = Number(account.frozenBalance || 0);
      if (currentFrozen < amount) {
        throw new LedgerError(
          'INSUFFICIENT_FROZEN_FUNDS',
          `Insufficient frozen funds. Frozen: ${currentFrozen}, Required: ${amount}`,
          400
        );
      }

      const newBalance = Number(account.balance) + amount;
      const newFrozenBalance = currentFrozen - amount;

      await trx
        .update(sysAccounts)
        .set({
          balance: newBalance,
          frozenBalance: newFrozenBalance,
        })
        .where(eq(sysAccounts.id, account.id));

      const [transaction] = await trx
        .insert(sysTransactions)
        .values({
          userId,
          accountId: account.id,
          currencyCode,
          amount,
          balanceAfter: newBalance,
          frozenBalanceAfter: newFrozenBalance,
          direction: TRANSACTION_DIRECTIONS.RELEASE,
          type,
          referenceType: referenceType || null,
          referenceId: referenceId != null ? String(referenceId) : null,
          idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
          parentTransactionId: parentTransactionId ?? null,
          description: description || '资金解冻',
          metadata: metadata ? JSON.stringify(metadata) : null,
        })
        .returning();

      return transaction;
    });
  }

  /**
   * 实扣冻结余额（冻结余额 -> 系统消耗，正式计入 totalSpent）。
   * 适用于提现打款确认、预授权结算、抽奖实际消耗等场景。
   */
  async capture({
    userId,
    amount,
    currencyCode,
    type = 'capture',
    referenceType,
    referenceId,
    parentTransactionId,
    idempotencyKey,
    description,
    metadata,
    tx,
    allowInactiveCurrency = true,
    ignoreFrozen = false,
  }) {
    this.assertValidAmount(amount);

    return await this.withTx(tx, async (trx) => {
      await this.assertCurrencyValid(currencyCode, trx, { allowInactiveCurrency });
      const account = await this.lockAccount(userId, currencyCode, trx);

      if (idempotencyKey) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existing) {
          return { ...existing, deduplicated: true };
        }
      }

      this.assertAccountNotFrozen(account, { ignoreFrozen });

      const currentFrozen = Number(account.frozenBalance || 0);
      if (currentFrozen < amount) {
        throw new LedgerError(
          'INSUFFICIENT_FROZEN_FUNDS',
          `Insufficient frozen funds. Frozen: ${currentFrozen}, Required: ${amount}`,
          400
        );
      }

      const currentBalance = Number(account.balance);
      const newFrozenBalance = currentFrozen - amount;
      const newTotalSpent = Number(account.totalSpent) + amount;

      await trx
        .update(sysAccounts)
        .set({
          frozenBalance: newFrozenBalance,
          totalSpent: newTotalSpent,
        })
        .where(eq(sysAccounts.id, account.id));

      const [transaction] = await trx
        .insert(sysTransactions)
        .values({
          userId,
          accountId: account.id,
          currencyCode,
          amount: -amount,
          balanceAfter: currentBalance,
          frozenBalanceAfter: newFrozenBalance,
          direction: TRANSACTION_DIRECTIONS.CAPTURE,
          type,
          referenceType: referenceType || null,
          referenceId: referenceId != null ? String(referenceId) : null,
          idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
          parentTransactionId: parentTransactionId ?? null,
          description: description || '冻结资金结算扣款',
          metadata: metadata ? JSON.stringify(metadata) : null,
        })
        .returning();

      return transaction;
    });
  }

  /**
   * 冲正既有流水（原流水永不修改，追加反向冲正流水并关联 parentTransactionId）。
   * 支持冲正 credit / debit / hold 流水。
   */
  async reverse({
    originalTransactionId,
    type,
    reason,
    idempotencyKey,
    metadata,
    tx,
    allowNegative = false,
    ignoreFrozen = true,
  }) {
    return await this.withTx(tx, async (trx) => {
      // 1. 锁定原流水行，避免并发重复冲正
      const [original] = await trx
        .select()
        .from(sysTransactions)
        .where(eq(sysTransactions.id, originalTransactionId))
        .for('update')
        .limit(1);

      if (!original) {
        throw new LedgerError('TRANSACTION_NOT_FOUND', `Transaction ${originalTransactionId} not found`, 404);
      }
      if (!original.userId) {
        throw new LedgerError('ORPHANED_TRANSACTION', 'Cannot reverse a transaction without a user account', 400);
      }

      if (idempotencyKey) {
        const existingByKey = await this.findByIdempotencyKey(idempotencyKey, trx);
        if (existingByKey) {
          return { ...existingByKey, deduplicated: true };
        }
      }

      // 检查是否已被冲正
      const [existingReversal] = await trx
        .select({ id: sysTransactions.id })
        .from(sysTransactions)
        .where(
          and(
            eq(sysTransactions.parentTransactionId, original.id),
            eq(sysTransactions.referenceType, 'reversal')
          )
        )
        .limit(1);

      if (existingReversal) {
        throw new LedgerError('ALREADY_REVERSED', `Transaction ${original.id} has already been reversed`, 409);
      }

      const absAmount = Math.abs(Number(original.amount));
      const direction =
        original.direction ||
        (Number(original.amount) > 0 ? TRANSACTION_DIRECTIONS.CREDIT : TRANSACTION_DIRECTIONS.DEBIT);

      const reversalMeta = {
        reversedTransactionId: original.id,
        originalType: original.type,
        ...(reason ? { reason } : {}),
        ...(metadata || {}),
      };
      const reversalType = type || `${original.type}_reversal`;
      const reversalDesc = reason || `冲正流水 #${original.id}`;

      if (direction === TRANSACTION_DIRECTIONS.HOLD) {
        return await this.release({
          userId: original.userId,
          amount: absAmount,
          currencyCode: original.currencyCode,
          type: reversalType,
          referenceType: 'reversal',
          referenceId: String(original.id),
          parentTransactionId: original.id,
          idempotencyKey,
          description: reversalDesc,
          metadata: reversalMeta,
          tx: trx,
          allowInactiveCurrency: true,
          ignoreFrozen,
        });
      }

      if (direction === TRANSACTION_DIRECTIONS.CREDIT) {
        return await this.deduct({
          userId: original.userId,
          amount: absAmount,
          currencyCode: original.currencyCode,
          type: reversalType,
          referenceType: 'reversal',
          referenceId: String(original.id),
          parentTransactionId: original.id,
          idempotencyKey,
          description: reversalDesc,
          metadata: reversalMeta,
          allowNegative,
          tx: trx,
          allowInactiveCurrency: true,
          ignoreFrozen,
        });
      }

      if (direction === TRANSACTION_DIRECTIONS.DEBIT || direction === TRANSACTION_DIRECTIONS.CAPTURE) {
        return await this.grant({
          userId: original.userId,
          amount: absAmount,
          currencyCode: original.currencyCode,
          type: reversalType,
          referenceType: 'reversal',
          referenceId: String(original.id),
          parentTransactionId: original.id,
          idempotencyKey,
          description: reversalDesc,
          metadata: reversalMeta,
          tx: trx,
          allowInactiveCurrency: true,
          ignoreFrozen,
        });
      }

      throw new LedgerError('UNSUPPORTED_REVERSAL', `Cannot reverse transaction with direction '${direction}'`, 400);
    });
  }

  /**
   * 检查货币是否启用
   */
  async isCurrencyActive(currencyCode) {
    const [currency] = await db
      .select({ isActive: sysCurrencies.isActive })
      .from(sysCurrencies)
      .where(eq(sysCurrencies.code, currencyCode))
      .limit(1);
    return currency?.isActive ?? false;
  }

  /**
   * 获取货币配置
   * @param {string} currencyCode
   * @param {string} key 配置键名
   * @param {any} defaultValue 默认值
   */
  async getCurrencyConfig(currencyCode, key, defaultValue = null) {
    try {
      const [currency] = await db
        .select({ config: sysCurrencies.config })
        .from(sysCurrencies)
        .where(eq(sysCurrencies.code, currencyCode))
        .limit(1);

      if (!currency || !currency.config) return defaultValue;

      const config = JSON.parse(currency.config);
      const item = config[key];
      if (item === undefined) return defaultValue;

      // Handle both old format (direct value) and new format ({ value, description })
      if (item !== null && typeof item === 'object' && 'value' in item) {
          return item.value;
      }
      return item;
    } catch (error) {
      console.error(`[Ledger] Error parsing config for ${currencyCode}:`, error);
      return defaultValue;
    }
  }

  /**
   * 检查指定类型与关联 ID 的账本流水是否已存在（用于业务监听器的幂等保护）
   * @param {{ type: string, referenceId: string|number }} params
   * @returns {Promise<boolean>}
   */
  async hasTransaction({ type, referenceId }) {
    const rows = await db
      .select({ id: sysTransactions.id })
      .from(sysTransactions)
      .where(
        and(
          eq(sysTransactions.type, type),
          eq(sysTransactions.referenceId, String(referenceId))
        )
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * 获取货币名称（带缓存）
   * @param {string} currencyCode - 货币代码，默认 DEFAULT_CURRENCY_CODE
   * @returns {Promise<string>} 货币名称
   */
  async getCurrencyName(currencyCode = DEFAULT_CURRENCY_CODE) {
    const cacheKey = `currency:name:${currencyCode}`;
    const ttl = 3600; // 缓存 1 小时

    try {
      return await this.fastify.cache.remember(cacheKey, ttl, async () => {
        const [currency] = await db
          .select({ name: sysCurrencies.name })
          .from(sysCurrencies)
          .where(eq(sysCurrencies.code, currencyCode))
          .limit(1);
        return currency?.name || currencyCode;
      });
    } catch (error) {
      console.error(`[Ledger] Error getting currency name for ${currencyCode}:`, error);
      return currencyCode;
    }
  }

  /**
   * 批量获取货币展示元数据（供零依赖扩展如 membership 通过 fastify.ledger 按需读取）
   * @param {string[]} codes
   * @returns {Promise<Map<string, { code: string, name: string, symbol: string, precision: number, isActive: boolean }>>}
   */
  async getCurrenciesMap(codes = []) {
    const uniqueCodes = [...new Set((codes || []).filter(Boolean))];
    const map = new Map();
    if (uniqueCodes.length === 0) return map;
    const rows = await db
      .select({
        code: sysCurrencies.code,
        name: sysCurrencies.name,
        symbol: sysCurrencies.symbol,
        precision: sysCurrencies.precision,
        isActive: sysCurrencies.isActive,
      })
      .from(sysCurrencies)
      .where(inArray(sysCurrencies.code, uniqueCodes));
    for (const row of rows) {
      map.set(row.code, row);
    }
    return map;
  }
}
