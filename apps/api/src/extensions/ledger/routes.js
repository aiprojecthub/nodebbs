import { sysAccounts, sysTransactions, sysCurrencies } from './schema.js';
import { DEFAULT_CURRENCY_CODE, CURRENCY_KINDS, VALID_CURRENCY_KINDS } from './constants.js';
import { OPLOG_ACTIONS, OPLOG_TARGET_TYPES } from '../../constants/oplog.js';
import {
  listRechargePackages,
  createRechargePackage,
  updateRechargePackage,
  deleteRechargePackage,
  createRechargeOrder,
} from './services/rechargeService.js';
import db from '../../db/index.js';
import { eq, and, or, ilike, isNull, notInArray, desc, sql, gte, lt, count } from 'drizzle-orm';
import { users } from '../../db/schema.js';

const RECHARGE_PACKAGES_CACHE_KEY = 'ledger:recharge_packages:public';
const RECHARGE_PACKAGES_CACHE_TTL = 300;

export default async function ledgerRoutes(fastify, options) {
  
  // ============ 统一接口 ============
  
  // 1. 获取统计数据 (仪表盘) - 仅限管理员
  fastify.get('/stats', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
      tags: ['ledger', 'admin'],
      description: '获取账本统计数据（仅管理员）',
    }
  }, async (req, reply) => {
    // 获取所有货币，按 isActive 降序（启用在前）、创建时间升序排列
    const currencies = await db.select().from(sysCurrencies)
      .orderBy(desc(sysCurrencies.isActive), sysCurrencies.createdAt);

    const results = [];
    for (const curr of currencies) {
      results.push(await getSystemStats(curr));
    }
    
    return results;
  });

  // 辅助函数：获取系统统计（带 60 秒短缓存，利用复合索引）
  async function getSystemStats(currency) {
    const currencyCode = currency.code;
    const compute = async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // 1. 总流通量 + 总冻结量 + 账户数（合并单次聚合扫描）
      const [accountAgg] = await db
        .select({
          totalCirculation: sql`COALESCE(sum(${sysAccounts.balance}), 0)`,
          totalFrozen: sql`COALESCE(sum(${sysAccounts.frozenBalance}), 0)`,
          userCount: count(),
        })
        .from(sysAccounts)
        .where(eq(sysAccounts.currencyCode, currencyCode));

      // 仅统计实际余额入账/扣减流水，排除 hold/release 预占流转（避免与 capture 重复计数）
      const settledDirectionFilter = or(
        isNull(sysTransactions.direction),
        notInArray(sysTransactions.direction, ['hold', 'release'])
      );

      // 2. 今日获取
      const [earned] = await db
        .select({ total: sql`sum(${sysTransactions.amount})` })
        .from(sysTransactions)
        .where(
          and(
            eq(sysTransactions.currencyCode, currencyCode),
            gte(sysTransactions.amount, 0),
            settledDirectionFilter,
            gte(sysTransactions.createdAt, today),
            lt(sysTransactions.createdAt, tomorrow)
          )
        );

      // 3. 今日消耗
      const [spent] = await db
        .select({ total: sql`sum(${sysTransactions.amount})` })
        .from(sysTransactions)
        .where(
          and(
            eq(sysTransactions.currencyCode, currencyCode),
            lt(sysTransactions.amount, 0),
            settledDirectionFilter,
            gte(sysTransactions.createdAt, today),
            lt(sysTransactions.createdAt, tomorrow)
          )
        );

      return {
        scope: 'system',
        currency: currencyCode,
        info: currency,
        totalCirculation: Number(accountAgg?.totalCirculation || 0),
        totalFrozen: Number(accountAgg?.totalFrozen || 0),
        todayEarned: Number(earned?.total || 0),
        todaySpent: Math.abs(Number(spent?.total || 0)),
        userCount: Number(accountAgg?.userCount || 0),
      };
    };

    if (fastify.cache?.remember) {
      return await fastify.cache.remember(`ledger:stats:${currencyCode}`, 60, compute);
    }
    return await compute();
  }

  // 2. 获取资金流水记录 (统一接口)
  fastify.get('/transactions', {
    preHandler: [fastify.authenticate],
    schema: {
        tags: ['ledger'],
        description: '获取资金流水记录（管理员可查看所有用户）',
        querystring: {
            type: 'object',
            properties: {
                page: { type: 'integer', default: 1, minimum: 1 },
                limit: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
                currency: { type: 'string' },
                userId: { type: 'integer' },
                type: { type: 'string', maxLength: 50 },
                keyword: { type: 'string', maxLength: 128 },
            }
        }
    }
  }, async (req, reply) => {
       const { page, limit, currency, userId, type, keyword } = req.query;
       const offset = (page - 1) * limit;
       
       let filterUserId = req.user.id;
       const canManage = await fastify.permission.can(req, 'dashboard.extensions');

       if (canManage) {
           if (userId) {
               filterUserId = userId; // 管理员查看特定用户
           } else {
               filterUserId = undefined; // 管理员查看全局流
           }
       } else {
           // 普通用户查看自己的交易
           filterUserId = req.user.id;
       }

       const conditions = [];
       if (filterUserId) conditions.push(eq(sysTransactions.userId, filterUserId));
       if (currency) conditions.push(eq(sysTransactions.currencyCode, currency));
       if (type) conditions.push(eq(sysTransactions.type, type));
       if (keyword && String(keyword).trim()) {
           const trimmed = String(keyword).trim();
           const pattern = `%${trimmed}%`;
           const strippedNumeric = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
           const numericId = /^\d+$/.test(strippedNumeric) ? Number(strippedNumeric) : null;
           const keywordOr = [
               ilike(sysTransactions.referenceId, pattern),
               ilike(sysTransactions.description, pattern),
               ilike(sysTransactions.metadata, pattern),
           ];
           if (numericId && Number.isSafeInteger(numericId) && numericId <= 2147483647) {
               keywordOr.push(eq(sysTransactions.id, numericId));
               keywordOr.push(eq(sysTransactions.parentTransactionId, numericId));
           }
           conditions.push(or(...keywordOr));
       }

       const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
       
       const items = await db.select({
           id: sysTransactions.id,
           userId: sysTransactions.userId,
           username: users.username,
           currencyCode: sysTransactions.currencyCode,
           currencyName: sysCurrencies.name,
           currencyPrecision: sysCurrencies.precision,
           amount: sysTransactions.amount,
           balance: sysTransactions.balanceAfter, // 前端使用的别名
           frozenBalance: sysTransactions.frozenBalanceAfter,
           direction: sysTransactions.direction,
           type: sysTransactions.type,
           referenceType: sysTransactions.referenceType,
           referenceId: sysTransactions.referenceId,
           idempotencyKey: sysTransactions.idempotencyKey,
           parentTransactionId: sysTransactions.parentTransactionId,
           description: sysTransactions.description,
           createdAt: sysTransactions.createdAt,
           metadata: sysTransactions.metadata
       })
         .from(sysTransactions)
         .leftJoin(users, eq(sysTransactions.userId, users.id))
         .leftJoin(sysCurrencies, eq(sysTransactions.currencyCode, sysCurrencies.code))
         .where(whereClause)
         .orderBy(desc(sysTransactions.createdAt))
         .limit(limit)
         .offset(offset);
         
       const [{count: total}] = await db.select({ count: count() })
         .from(sysTransactions)
         .where(whereClause);
         
       return {
           items,
           total,
           page,
           limit
       };
  });

  // 3. 获取余额 (指定货币) - 替代 /rewards/balance
  fastify.get('/balance', {
      preHandler: [fastify.authenticate],
      schema: {
          tags: ['ledger'],
          description: '获取用户账户余额',
          querystring: {
              type: 'object',
              properties: {
                  currency: { type: 'string', default: DEFAULT_CURRENCY_CODE },
                  userId: { type: 'integer' }
              }
          }
      }
  }, async (req, reply) => {
      const { currency = DEFAULT_CURRENCY_CODE, userId } = req.query;
      
      let targetUserId = req.user.id;
      const canManage = await fastify.permission.can(req, 'dashboard.extensions');
      if (canManage && userId) {
          targetUserId = userId;
      }

      const [[account], [currencyRow]] = await Promise.all([
        db
          .select()
          .from(sysAccounts)
          .where(and(eq(sysAccounts.userId, targetUserId), eq(sysAccounts.currencyCode, currency)))
          .limit(1),
        db
          .select({ precision: sysCurrencies.precision, kind: sysCurrencies.kind })
          .from(sysCurrencies)
          .where(eq(sysCurrencies.code, currency))
          .limit(1),
      ]);

      return {
          userId: targetUserId,
          currency,
          precision: currencyRow?.precision ?? 0,
          kind: currencyRow?.kind ?? CURRENCY_KINDS.VIRTUAL_POINTS,
          balance: account ? Number(account.balance) : 0,
          frozenBalance: account ? Number(account.frozenBalance || 0) : 0,
      };
  });

  // 3.5 获取活跃货币 (公开)
  fastify.get('/active-currencies', {
      schema: {
          tags: ['ledger'],
          description: '获取所有活跃货币列表'
      }
  }, async (req, reply) => {
      return db.select({
          code: sysCurrencies.code,
          name: sysCurrencies.name,
          symbol: sysCurrencies.symbol,
          precision: sysCurrencies.precision,
          kind: sysCurrencies.kind,
          isActive: sysCurrencies.isActive
      }).from(sysCurrencies).where(eq(sysCurrencies.isActive, true));
  });

  // 4. 获取所有账户 (用户钱包) - 保持现有
  fastify.get('/accounts', {
    preHandler: [fastify.authenticate],
    schema: {
        tags: ['ledger'],
        description: '获取所有钱包账户'
    }
  }, async (req, reply) => {
      // 1. 获取所有活跃货币
      const currencies = await db.select().from(sysCurrencies).where(eq(sysCurrencies.isActive, true));
      
      // 2. 获取用户账户
      const accounts = await db.select().from(sysAccounts).where(eq(sysAccounts.userId, req.user.id));
      
      const accountMap = new Map();
      accounts.forEach(a => accountMap.set(a.currencyCode, a));
      
      const result = currencies.map(c => {
          const acc = accountMap.get(c.code);
          return {
              currency: c,
              balance: acc ? Number(acc.balance) : 0,
              frozenBalance: acc ? Number(acc.frozenBalance || 0) : 0,
              totalEarned: acc ? Number(acc.totalEarned) : 0,
              totalSpent: acc ? Number(acc.totalSpent) : 0,
              isFrozen: acc ? acc.isFrozen : false
          };
      });
      
      return result;
  });

  // ============ 管理员配置 (重命名) ============
  
  // 获取所有货币 (RESTful: GET /currencies - 公开，但仅管理员可看到全部)
  fastify.get('/currencies', {
      preHandler: [fastify.authenticate],
      schema: {
          tags: ['ledger'],
          description: '获取所有货币配置'
      }
  }, async (req, reply) => {
      const canManage = await fastify.permission.can(req, 'dashboard.extensions');

      if (!canManage) {
        // 非管理员只能看到活跃货币，且字段有限 (与 active-currencies 类似，但保持结构一致)
        return db.select({
            code: sysCurrencies.code,
            name: sysCurrencies.name,
            symbol: sysCurrencies.symbol,
            precision: sysCurrencies.precision,
            kind: sysCurrencies.kind,
            isActive: sysCurrencies.isActive,
            // 隐藏 config
        }).from(sysCurrencies).where(eq(sysCurrencies.isActive, true));
      }

      return db.select().from(sysCurrencies).orderBy(sysCurrencies.id);
  });

  // 创建/更新货币 (Admin Only: POST /currencies)
  fastify.post('/currencies', {
      preHandler: [fastify.requirePermission('dashboard.extensions')],
      schema: {
          tags: ['ledger', 'admin'],
          description: '创建或更新货币配置（仅管理员）',
          body: {
              type: 'object',
              required: ['code', 'name'],
              properties: {
                  code: { type: 'string', minLength: 1, maxLength: 20 },
                  name: { type: 'string', minLength: 1, maxLength: 50 },
                  symbol: { type: 'string', maxLength: 10 },
                  precision: { type: 'integer', minimum: 0, maximum: 8 },
                  kind: { type: 'string', enum: VALID_CURRENCY_KINDS },
                  isActive: { type: 'boolean' },
                  config: { type: ['string', 'null'] },
                  metadata: { type: ['string', 'null'] },
              },
          },
      }
  }, async (req, reply) => {
      const { code, name, symbol, precision, kind, isActive, config, metadata } = req.body;

      const [existing] = await db
        .select()
        .from(sysCurrencies)
        .where(eq(sysCurrencies.code, code))
        .limit(1);

      // 已产生交易流水的货币禁止修改小数精度，避免历史金额语义失真
      if (existing && precision !== undefined && Number(precision) !== Number(existing.precision)) {
        const [{ count: txCount }] = await db
          .select({ count: count() })
          .from(sysTransactions)
          .where(eq(sysTransactions.currencyCode, code));
        if (Number(txCount) > 0) {
          return reply.code(400).send({ error: '该货币已有交易流水，禁止修改小数精度' });
        }
      }

      const nextPrecision = precision !== undefined ? Number(precision) : (existing?.precision ?? 0);
      const nextKind = kind || existing?.kind || CURRENCY_KINDS.VIRTUAL_POINTS;
      const nextIsActive = isActive !== undefined ? isActive : (existing?.isActive ?? true);

      await db.insert(sysCurrencies).values({
          code,
          name,
          symbol,
          precision: nextPrecision,
          kind: nextKind,
          isActive: nextIsActive,
          config: config !== undefined ? config : null,
          metadata: metadata !== undefined ? metadata : null,
      }).onConflictDoUpdate({
          target: sysCurrencies.code,
          set: {
            name,
            symbol,
            precision: nextPrecision,
            kind: nextKind,
            isActive: nextIsActive,
            ...(config !== undefined ? { config } : {}),
            ...(metadata !== undefined ? { metadata } : {}),
          },
      });

      // 清除货币名称、统计与公开充值套餐缓存
      if (fastify.cache) {
        await Promise.all([
          fastify.cache.invalidate(`currency:name:${code}`),
          fastify.cache.invalidate(`ledger:stats:${code}`),
          fastify.cache.invalidate(RECHARGE_PACKAGES_CACHE_KEY),
        ]);
      }

      return { success: true };
  });

  // 管理员操作：发放/扣除货币 (保留 /admin 前缀 - 纯管理操作)
  fastify.post('/admin/operation', {
    preHandler: [fastify.requirePermission('dashboard.extensions')],
    schema: {
        tags: ['ledger', 'admin'],
        description: '发放或扣除用户货币（仅管理员）',
        body: {
            type: 'object',
            required: ['userId', 'currency', 'amount', 'type'],
            properties: {
                userId: { type: 'integer' },
                currency: { type: 'string' },
                amount: { type: 'integer', minimum: 1 },
                type: { type: 'string', enum: ['grant', 'deduct'] },
                description: { type: 'string' }
            }
        }
    }
  }, async (req, reply) => {
      const { userId, currency, amount, type, description } = req.body;
      const service = fastify.ledger;

      try {
        if (type === 'grant') {
          await service.grant({
            userId,
            amount,
            currencyCode: currency,
            type: 'admin_grant',
            referenceType: 'admin_operation',
            referenceId: req.user.id, // 管理员ID作为参考
            description: description || '管理员后台发放',
            allowInactiveCurrency: true,
            ignoreFrozen: true,
          });
        } else {
          await service.deduct({
            userId,
            amount,
            currencyCode: currency,
            type: 'admin_deduct',
            referenceType: 'admin_operation',
            referenceId: req.user.id,
            description: description || '管理员后台扣除',
            allowNegative: true, // 允许管理员强制扣除
            allowInactiveCurrency: true,
            ignoreFrozen: true,
          });
        }

        fastify.oplog
          ?.add({
            action: OPLOG_ACTIONS.LEDGER_OPERATION,
            targetType: OPLOG_TARGET_TYPES.USER,
            targetId: userId,
            moderatorId: req.user.id,
            reason: description || (type === 'grant' ? '管理员后台发放货币' : '管理员后台扣除货币'),
            metadata: { currency, amount, type },
            ip: req.ip,
          })
          .catch(() => {});

        return { success: true };
      } catch (error) {
        if (error.statusCode) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        fastify.log.error(error, '[账本] 管理员操作失败');
        return reply.code(500).send({ error: '操作失败' });
      }
  });

  // ============ 法币充值套餐与充值建单（配合可选 payment 扩展） ============

  // 获取上架中的充值套餐（公开，带短缓存并在套餐/货币变更时主动失效）
  fastify.get('/recharge-packages', {
    schema: {
      tags: ['ledger'],
      description: '获取上架中的法币充值套餐列表',
    },
  }, async (req, reply) => {
    try {
      const compute = () => listRechargePackages({ includeInactive: false });
      if (fastify.cache?.remember) {
        return await fastify.cache.remember(
          RECHARGE_PACKAGES_CACHE_KEY,
          RECHARGE_PACKAGES_CACHE_TTL,
          compute,
        );
      }
      return await compute();
    } catch (error) {
      fastify.log.error(error, '[账本] 获取充值套餐失败');
      return reply.code(500).send({ error: '获取充值套餐失败' });
    }
  });

  // 创建法币充值支付单（需启用 payment 扩展）
  fastify.post('/recharge-orders', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['ledger'],
      description: '创建法币充值支付单',
      body: {
        type: 'object',
        required: ['packageId', 'provider'],
        properties: {
          packageId: { type: 'integer' },
          provider: { type: 'string', minLength: 1, maxLength: 30 },
          scene: { type: 'string' },
          returnUrl: { type: 'string', maxLength: 500 },
          openid: { type: 'string', maxLength: 128 },
          idempotencyKey: { type: 'string', maxLength: 128 },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const { packageId, provider, scene, returnUrl, openid, idempotencyKey } = req.body;
      return await createRechargeOrder(fastify, {
        userId: req.user.id,
        packageId,
        provider,
        scene,
        returnUrl,
        openid,
        idempotencyKey: idempotencyKey || req.headers['idempotency-key'] || undefined,
        clientIp: req.ip,
        request: req,
      });
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[账本] 创建充值支付单失败');
      return reply.code(500).send({ error: '创建支付单失败' });
    }
  });

  // 管理员：充值套餐 CRUD
  const adminPreHandler = [fastify.requirePermission('dashboard.extensions')];

  fastify.get('/admin/recharge-packages', {
    preHandler: adminPreHandler,
    schema: {
      tags: ['ledger', 'admin'],
      description: '获取所有充值套餐（含下架）',
    },
  }, async (req, reply) => {
    try {
      return await listRechargePackages({ includeInactive: true });
    } catch (error) {
      fastify.log.error(error, '[账本管理] 获取充值套餐失败');
      return reply.code(500).send({ error: '获取充值套餐失败' });
    }
  });

  fastify.post('/admin/recharge-packages', {
    preHandler: adminPreHandler,
    schema: {
      tags: ['ledger', 'admin'],
      description: '创建充值套餐',
      body: {
        type: 'object',
        required: ['name', 'priceAmount', 'targetCurrencyCode', 'creditAmount'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: ['string', 'null'] },
          priceAmount: { type: 'integer', minimum: 1 },
          fiatCurrency: { type: 'string', maxLength: 10 },
          targetCurrencyCode: { type: 'string', minLength: 1, maxLength: 20 },
          creditAmount: { type: 'integer', minimum: 1 },
          bonusCurrencyCode: { type: ['string', 'null'], maxLength: 20 },
          bonusAmount: { type: 'integer', minimum: 0 },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const created = await createRechargePackage(req.body);
      if (fastify.cache?.invalidate) {
        await fastify.cache.invalidate(RECHARGE_PACKAGES_CACHE_KEY);
      }
      return created;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message, code: error.code });
      }
      fastify.log.error(error, '[账本管理] 创建充值套餐失败');
      return reply.code(500).send({ error: '创建失败' });
    }
  });

  fastify.patch('/admin/recharge-packages/:id', {
    preHandler: adminPreHandler,
    schema: {
      tags: ['ledger', 'admin'],
      description: '更新充值套餐',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer' } },
      },
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: ['string', 'null'] },
          priceAmount: { type: 'integer', minimum: 1 },
          fiatCurrency: { type: 'string', maxLength: 10 },
          targetCurrencyCode: { type: 'string', minLength: 1, maxLength: 20 },
          creditAmount: { type: 'integer', minimum: 1 },
          bonusCurrencyCode: { type: ['string', 'null'], maxLength: 20 },
          bonusAmount: { type: 'integer', minimum: 0 },
          isActive: { type: 'boolean' },
          displayOrder: { type: 'integer' },
        },
      },
    },
  }, async (req, reply) => {
    try {
      const updated = await updateRechargePackage(req.params.id, req.body);
      if (fastify.cache?.invalidate) {
        await fastify.cache.invalidate(RECHARGE_PACKAGES_CACHE_KEY);
      }
      return updated;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      fastify.log.error(error, '[账本管理] 更新充值套餐失败');
      return reply.code(500).send({ error: '更新失败' });
    }
  });

  fastify.delete('/admin/recharge-packages/:id', {
    preHandler: adminPreHandler,
    schema: {
      tags: ['ledger', 'admin'],
      description: '删除充值套餐',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer' } },
      },
    },
  }, async (req, reply) => {
    try {
      const deleted = await deleteRechargePackage(req.params.id);
      if (fastify.cache?.invalidate) {
        await fastify.cache.invalidate(RECHARGE_PACKAGES_CACHE_KEY);
      }
      return deleted;
    } catch (error) {
      if (error.statusCode) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      fastify.log.error(error, '[账本管理] 删除充值套餐失败');
      return reply.code(500).send({ error: '删除失败' });
    }
  });

}
