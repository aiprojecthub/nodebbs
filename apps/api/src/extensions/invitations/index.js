import fp from 'fastify-plugin';
import invitationsRoutes from './routes/index.js';
import {
  validateInvitationCode,
  markInvitationCodeAsUsed,
} from './services/invitationService.js';

/**
 * 邀请码扩展（仅管理员生成与管理，无角色配额规则，无货币系统绑定）
 *
 * - 注册 /api/invitations 路由（公开校验 + 管理员生成/列表/启停/统计）
 * - 暴露 fastify.invitations.validateCode / consumeCode 供核心注册流程按需调用
 */
async function invitationsPlugin(fastify) {
  fastify.decorate('invitations', {
    validateCode: validateInvitationCode,

    /**
     * 标记邀请码已使用
     * @param {string} code
     * @param {{ id: number }} newUser
     */
    async consumeCode(code, newUser) {
      return markInvitationCodeAsUsed(code, newUser.id);
    },
  });

  fastify.register(invitationsRoutes, { prefix: '/api/invitations' });

  fastify.log.info('[邀请码] 扩展已注册（仅管理员生成模式）');
}

export default fp(invitationsPlugin, {
  name: 'invitations',
  dependencies: ['db'],
});
