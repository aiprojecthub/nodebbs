import fp from 'fastify-plugin';
import membershipRoutes from './routes/index.js';
import {
  grantDuration,
  getUserMembershipSummary,
  processMembershipLifecycle,
  fulfillMembershipOrder,
  cancelMembershipOrder,
  refundMembershipOrder,
} from './services/membershipService.js';
import { registerMembershipPaymentHandler } from './services/membershipPaymentService.js';
import { registerMembershipEnricher } from './enricher.js';

/**
 * 独立会员计划扩展（零强依赖其他扩展，按需对接 payment / ledger，原生联动 RBAC 临时角色）
 *
 * 对外暴露 fastify.membership：
 * - grantDuration({ tx, userId, planId, planSlug, durationDays, source, orderNo })
 * - getUserMembership(userId) -> { active, queued, entitlements }
 * - getEntitlements(userId) -> object
 */
async function membershipPlugin(fastify) {
  const membershipFacade = {
    grantDuration: (params) => grantDuration(fastify, params),
    getUserMembership: (userId) => getUserMembershipSummary(fastify, userId),
    async getEntitlements(userId) {
      const summary = await getUserMembershipSummary(fastify, userId);
      return summary.entitlements || {};
    },
    fulfillOrder: (orderNo, opts = {}) => fulfillMembershipOrder(fastify, orderNo, opts),
    cancelOrder: (orderNo, opts = {}) => cancelMembershipOrder(orderNo, opts),
    refundOrder: (orderNo, opts = {}) => refundMembershipOrder(fastify, orderNo, opts),
  };

  fastify.decorate('membership', membershipFacade);

  // 注册个人会话会员摘要富化器（仅在 /api/auth/me 生效）
  registerMembershipEnricher();

  // 若 payment 扩展已启用，自动对接 'membership_order' 支付/关单/退款闭环
  fastify.addHook('onReady', async () => {
    registerMembershipPaymentHandler(fastify);
  });

  // 注册站内通知类型（开通、即将到期提醒、已到期）
  if (fastify.notification) {
    fastify.notification.registerType('membership_activated', {
      category: 'system',
      icon: 'crown',
      tone: 'warning',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '您的会员已开通生效',
          actionUrl: item.actionUrl || '/profile/membership',
          actionLabel: '查看会员中心',
        };
      },
    });

    fastify.notification.registerType('membership_expiring', {
      category: 'system',
      icon: 'crown',
      tone: 'warning',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '您的会员即将到期，续费可无缝延续权益',
          actionUrl: item.actionUrl || '/profile/membership',
          actionLabel: '立即续费',
        };
      },
    });

    fastify.notification.registerType('membership_expired', {
      category: 'system',
      icon: 'crown',
      tone: 'muted',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '您的会员已到期',
          actionUrl: item.actionUrl || '/profile/membership',
          actionLabel: '重新开通',
        };
      },
    });
  }

  // 注册定时到期结算与即将到期提醒任务
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('membership-lifecycle-sweep', async () => {
      return await processMembershipLifecycle(fastify);
    });
  }

  fastify.register(membershipRoutes, { prefix: '/api/membership' });
  fastify.log.info('[会员] 独立会员计划扩展已注册');
}

export default fp(membershipPlugin, {
  name: 'membership',
  dependencies: ['db'],
});
