import fp from 'fastify-plugin';
import { ModerationService } from '../services/moderation/moderationService.js';
import {
  createUserNameAdapter,
  createUserBioAdapter,
  createUserAvatarAdapter,
} from '../services/moderation/adapters.js';
import { registerUserAnonymizeHook } from '../services/user/index.js';

/**
 * 平台级通用内容审核插件。
 *
 * - 装饰 fastify.moderation（ModerationService 实例）
 * - 底座注册用户资料适配器（user_name / user_bio / user_avatar）
 * - 业务模块（如 forum）与扩展（如 rewards）通过 fastify.moderation.register() 注入各自适配器
 * - 接入 dashboardStats（待审核总数）、cleanup（过期已终结审核记录清理）与用户匿名化待审项取消钩子
 */
async function moderationPlugin(fastify) {
  const service = new ModerationService(fastify);

  service.register(createUserNameAdapter(fastify));
  service.register(createUserBioAdapter(fastify));
  service.register(createUserAvatarAdapter(fastify));

  fastify.decorate('moderation', service);

  if (fastify.dashboardStats) {
    fastify.dashboardStats.register('moderation', async ({ scope = 'dashboard' } = {}) => {
      if (scope !== 'dashboard') return {};
      const pendingModerationItems = await service.getPendingCount();
      return { pendingModerationItems };
    });
  }

  if (fastify.cleanup) {
    fastify.cleanup.registerTask('expired-moderation-items', () =>
      service.cleanupExpiredItems()
    );
  }

  registerUserAnonymizeHook('moderation-pending', async (tx, userId, { onAfterCommit } = {}) => {
    const cancelReason = '用户已注销匿名化';
    const cancelled = await service.cancelPendingBySubmitter({
      submittedBy: userId,
      reason: cancelReason,
      tx,
    });
    if (cancelled.length > 0 && typeof onAfterCommit === 'function') {
      onAfterCommit(() => service.runCancelHooks(cancelled, cancelReason));
    }
  });

  fastify.log.info(`[内容审核] 服务已注册（内置类型: ${service.listTypes().join(', ')}）`);
}

export default fp(moderationPlugin, {
  name: 'moderation',
  dependencies: ['db', 'settings', 'event-bus', 'oplog', 'notification', 'registries', 'cleanup'],
});
