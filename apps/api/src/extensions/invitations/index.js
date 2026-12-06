import fp from 'fastify-plugin';
import { eq } from 'drizzle-orm';
import db from '../../db/index.js';
import { invitationRules } from './schema.js';
import invitationsRoutes from './routes/index.js';
import {
  validateInvitationCode,
  markInvitationCodeAsUsed,
} from './services/invitationService.js';
import { DEFAULT_CURRENCY_CODE } from '../ledger/constants.js';

/**
 * 邀请码扩展
 *
 * - 注册 /api/invitations 路由
 * - 暴露 fastify.invitations.validateCode / consumeCode 供核心注册流程按需调用
 * - 注册角色删除前清理钩子（自动清理对应角色的 invitation_rules）
 */
async function invitationsPlugin(fastify) {
  fastify.decorate('invitations', {
    validateCode: validateInvitationCode,

    /**
     * 标记邀请码已使用；若账本扩展启用且配置了邀请奖励，则发放给邀请人（不阻断注册流程）
     * @param {string} code
     * @param {{ id: number, username: string }} newUser
     */
    async consumeCode(code, newUser) {
      const usedInvitation = await markInvitationCodeAsUsed(code, newUser.id);

      if (usedInvitation && usedInvitation.createdBy && fastify.ledger) {
        const isRewardsActive = await fastify.ledger.isCurrencyActive(DEFAULT_CURRENCY_CODE);
        if (isRewardsActive) {
          const inviteAmount = await fastify.ledger.getCurrencyConfig(
            DEFAULT_CURRENCY_CODE,
            'invite_reward_amount',
            50
          );

          if (inviteAmount > 0) {
            await fastify.ledger.grant({
              userId: usedInvitation.createdBy,
              amount: inviteAmount,
              currencyCode: DEFAULT_CURRENCY_CODE,
              type: 'invite_user',
              referenceType: 'invite_user',
              referenceId: `${usedInvitation.createdBy}_invite_${newUser.id}`,
              description: `邀请新用户注册：${newUser.username}`,
              metadata: {
                invitedUserId: newUser.id,
                invitedUsername: newUser.username,
                source: 'invitations-extension',
              },
            });
            fastify.log.info(`[邀请码] 已给邀请人 ${usedInvitation.createdBy} 发放邀请奖励`);
          }
        }
      }

      return usedInvitation;
    },
  });

  // 角色删除前同步清理对应角色的邀请规则
  if (fastify.roleLifecycle) {
    fastify.roleLifecycle.registerBeforeDelete('invitations', async (role) => {
      if (!role?.slug) return;
      await db.delete(invitationRules).where(eq(invitationRules.role, role.slug));
    });
  }

  fastify.register(invitationsRoutes, { prefix: '/api/invitations' });

  fastify.log.info('[邀请码] 扩展已注册');
}

export default fp(invitationsPlugin, {
  name: 'invitations',
  dependencies: ['db', 'registries'],
});
