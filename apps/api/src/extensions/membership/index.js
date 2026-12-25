import fp from 'fastify-plugin';
import { and, count, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { userRoles } from '../../db/rbac-schema.js';
import { registerUserAnonymizeHook } from '../../services/user/index.js';
import { membershipPlans, userMemberships, membershipOrders } from './schema.js';
import membershipRoutes from './routes/index.js';
import {
  getManagedMembershipRoles,
  assertRoleNotBoundToPlan,
  processMembershipLifecycle,
  closeOrphanPendingMembershipOrders,
} from './services/membershipService.js';
import { registerMembershipPaymentHandler } from './services/membershipPaymentService.js';
import { registerMembershipEnricher } from './enricher.js';

/**
 * 独立会员计划扩展（零强依赖其他扩展，按需对接 payment / ledger，原生联动 RBAC 临时角色）
 */
async function membershipPlugin(fastify) {
  // 注册个人会话会员摘要富化器（仅在 /api/auth/me 生效，纯读查询）
  registerMembershipEnricher();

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

  // 注册用户注销匿名化钩子：终止未到期会员并回收关联 RBAC 角色，避免注销用户继续计入活跃会员或触发到期通知
  registerUserAnonymizeHook('membership-user-data', async (tx, userId) => {
    const activeRows = await tx
      .select({
        id: userMemberships.id,
        planId: userMemberships.planId,
      })
      .from(userMemberships)
      .where(and(eq(userMemberships.userId, userId), eq(userMemberships.status, 'active')));

    if (activeRows.length > 0) {
      await tx
        .update(userMemberships)
        .set({ status: 'revoked', expiresAt: new Date() })
        .where(and(eq(userMemberships.userId, userId), eq(userMemberships.status, 'active')));

      const planIds = [...new Set(activeRows.map((r) => r.planId))];
      const planRows = await tx
        .select({ roleId: membershipPlans.roleId })
        .from(membershipPlans)
        .where(inArray(membershipPlans.id, planIds));
      const roleIds = planRows.map((p) => p.roleId).filter(Boolean);
      if (roleIds.length > 0) {
        await tx
          .delete(userRoles)
          .where(and(eq(userRoles.userId, userId), inArray(userRoles.roleId, roleIds)));
      }
    }
  });

  // 注册用户硬删除前同步清理钩子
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

  // 注册站内通知类型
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

    fastify.notification.registerType('membership_revoked', {
      category: 'system',
      icon: 'crown',
      tone: 'danger',
      actorMode: 'system',
      format(item) {
        return {
          text: item.message || '您的会员权益已被管理员撤销',
          actionUrl: item.actionUrl || '/profile/membership?tab=orders',
          actionLabel: '查看记录',
        };
      },
    });
  }

  // 注册定时到期结算与孤儿 pending 订单清理任务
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
