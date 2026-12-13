import fp from 'fastify-plugin';
import { and, eq, gt } from 'drizzle-orm';
import db from '../../db/index.js';
import { LedgerService } from './services/ledgerService.js';
import { registerLedgerPaymentHandler } from './services/rechargeService.js';
import ledgerRoutes from './routes.js';
import { sysAccounts } from './schema.js';
import { registerUserAnonymizeHook } from '../../services/user/index.js';

/**
 * 账本扩展
 * 处理虚拟货币和交易系统。
 */
async function ledgerPlugin(fastify, options) {
  const service = new LedgerService(fastify);
  fastify.decorate('ledger', service);

  // 用户匿名化注销时自动冻结其名下所有账本账户，保留完整财务流水
  registerUserAnonymizeHook('ledger-user-freeze', async (tx, userId) => {
    await tx
      .update(sysAccounts)
      .set({ isFrozen: true })
      .where(eq(sysAccounts.userId, userId));
  });

  // 硬删除用户前校验是否存在未结算的冻结余额（如担保/提现审核中资金）
  if (fastify.userLifecycle?.registerBeforeDelete) {
    fastify.userLifecycle.registerBeforeDelete('ledger-frozen-balance-guard', async (userId) => {
      const [frozenAcc] = await db
        .select({ id: sysAccounts.id, currencyCode: sysAccounts.currencyCode, frozenBalance: sysAccounts.frozenBalance })
        .from(sysAccounts)
        .where(and(eq(sysAccounts.userId, userId), gt(sysAccounts.frozenBalance, 0)))
        .limit(1);

      if (frozenAcc) {
        throw Object.assign(
          new Error(`该用户存在未结算的冻结资金（${frozenAcc.currencyCode}），无法永久删除`),
          { statusCode: 409, code: 'HAS_FROZEN_BALANCE' }
        );
      }
    });
  }

  // 若支付扩展已启用，自动对接 'ledger_recharge' 法币充值入账与退款冲正闭环
  fastify.addHook('onReady', async () => {
    registerLedgerPaymentHandler(fastify);
  });

  fastify.register(ledgerRoutes, { prefix: '/api/ledger' });

  fastify.log.info('[账本] 扩展已注册');
}

export default fp(ledgerPlugin, {
  name: 'ledger',
  dependencies: ['db'],
});
