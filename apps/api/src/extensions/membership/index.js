import fp from 'fastify-plugin';
import { and, count, eq, gt, isNull, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { userMemberships, membershipOrders } from './schema.js';
import membershipRoutes from './routes/index.js';
import {
  grantDuration,
  getUserMembershipSummary,
  getManagedMembershipRoles,
  assertRoleNotBoundToPlan,
  processMembershipLifecycle,
  fulfillMembershipOrder,
  cancelMembershipOrder,
  closeOrphanPendingMembershipOrders,
  refundMembershipOrder,
} from './services/membershipService.js';
import { registerMembershipPaymentHandler } from './services/membershipPaymentService.js';
import { registerMembershipEnricher } from './enricher.js';

/**
 * 独立会员计划扩展（零强依赖其他扩展，按需对接 payment / ledger，原生联动 RBAC 临时角色）
 */
async function membershipPlugin(fastify) {
  const membershipFacade = {
    grantDuration: (params) => grantDuration(fastify, params),
    getUserMembership: (userId) => getUserMembershipSummary(fastify, userId),
    fulfillOrder: (orderNo, opts = {}) => fulfillMembershipOrder(fastify, orderNo, opts),
    cancelOrder: (orderNo, opts = {}) => cancelMembershipOrder(orderNo, opts),
    refundOrder: (orderNo, opts = {}) => refundMembershipOrder(fastify, orderNo, opts),
  };

  fastify.decorate('membership', membershipFacade);

  // 注册个人会话会员摘要富化器（仅在 /api/auth/me 生效，支持按需懒结算消除 2 小时空窗）
  registerMembershipEnricher(fastify);

  // 注册 RBAC 角色生命周期防护：阻止误删绑定角色 & 防止人工角色编辑覆写会员托管角色
  if (fastify.roleLifecycle) {
    fastify.roleLifecycle.registerBeforeDelete('membership', assertRoleNotBoundToPlan);
    fastify.roleLifecycle.registerManagedRoleProvider('membership', getManagedMembershipRoles);
  }

  // 注册管理后台活跃会员数统计
  if (fastify.dashboardStats?.register) {
    fastify.dashboardStats.register('membership', async ({ scope }) => {
      if (scope !== 'dashboard') return {};
      const now = new Date();
      const [{ total }] = await db
        .select({ total: count() })
        .from(userMemberships)
        .where(
          and(
            eq(userMemberships.status, 'active'),
            or(isNull(userMemberships.expiresAt), gt(userMemberships.expiresAt, now))
          )
        );
      return { activeMemberships: Number(total || 0) };
    });
  }

  // 注册用户硬删除前同步清理钩子（将订单 userId 置空并清理会员记录，避免外键冲突）
  if (fastify.userLifecycle?.registerBeforeDelete) {
    fastify.userLifecycle.registerBeforeDelete('membership', async (userId) => {
      await db
        .update(membershipOrders)
        .set({ userId: null })
        .where(eq(membershipOrders.userId, userId));
      await db.delete(userMemberships).where(eq(userMemberships.userId, userId));
    });
  }

  // 若 payment 扩展已启用，自动对接 'membership_order' 支付/关单/退款闭环
  fastify.addHook('onReady', async () => {
    registerMembershipPaymentHandler(fastify);
  });

  // 注册站内通知类型（开通、即将到期提醒、已到期/撤销）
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

  // 注册定时到期结算与孤儿 pending 订单清理任务（严格返回数字计数，匹配 cleanup.js 契约）
  if (fastify.cleanup?.registerTask) {
    fastify.cleanup.registerTask('membership-lifecycle-sweep', async () => {
      const { totalProcessed } = await processMembershipLifecycle(fastify);
      return totalProcessed;
    });
    fastify.cleanup.registerTask('membership-orphan-pending-orders', async () => {
      return await closeOrphanPendingMembershipOrders(45);
    });
  }

  fastify.register(membershipRoutes, { prefix: '/api/membership' });
  fastify.log.info('[会员] 独立会员计划扩展已注册');
}

export default fp(membershipPlugin, {
  name: 'membership',
  dependencies: ['db'],
});
