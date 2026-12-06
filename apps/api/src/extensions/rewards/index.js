import fp from 'fastify-plugin';
import rewardsRoutes from './routes/index.js';
import checkInRoutes from './routes/checkin.js';
import { registerRewardListeners } from './listeners.js';
import { createRewardMessageAdapter } from './moderation.js';

/**
 * 奖励扩展
 * 处理签到激励、通用内容打赏（targetType + targetId）和事件监听器。
 * 暴露 fastify.rewards.registerTarget(type, handler) 供业务模块注入可打赏目标解析器。
 */
async function rewardsPlugin(fastify) {
  const targetHandlers = new Map();

  fastify.decorate('rewards', {
    /**
     * 注册可打赏目标解析器
     * @param {string} type - 目标类型（如 'post' / 'article'）
     * @param {object} handler
     * @param {(targetId: number) => Promise<object|null>} handler.resolve
     */
    registerTarget(type, handler) {
      targetHandlers.set(type, handler);
      fastify.log.debug(`[奖励] 已注册打赏目标类型: ${type}`);
    },
    getTarget(type) {
      return targetHandlers.get(type) || null;
    },
    hasTarget(type) {
      return targetHandlers.has(type);
    },
    listTargetTypes() {
      return Array.from(targetHandlers.keys());
    },
  });

  // 注册路由
  fastify.register(rewardsRoutes, { prefix: '/api/rewards' });
  fastify.register(checkInRoutes, { prefix: '/api' });

  // 注册事件监听器
  await registerRewardListeners(fastify);

  // 注册打赏留言审核适配器（字段暂存类）
  if (fastify.moderation) {
    fastify.moderation.register(createRewardMessageAdapter());
  }

  fastify.log.info('[奖励] 扩展已注册');
}

export default fp(rewardsPlugin, {
  name: 'rewards',
  dependencies: ['event-bus', 'ledger', 'moderation'],
});
