import fp from 'fastify-plugin';
import badgeRoutes from './routes/index.js';
import { registerBadgeListeners } from './listeners.js';
import registerBadgeEnricher from './enricher.js';
import {
  registerBadgeMetric,
  checkBadgeConditions,
  getPassiveEffects,
} from './services/badgeService.js';

/**
 * 勋章扩展
 * 处理成就勋章和用户荣誉系统。
 * 暴露 fastify.badges.registerMetric(type, fn) 供业务模块注入自有解锁指标。
 */
async function badgesPlugin(fastify) {
  fastify.decorate('badges', {
    registerMetric: registerBadgeMetric,
    checkConditions: checkBadgeConditions,
    getPassiveEffects,
  });

  // 注册路由
  fastify.register(badgeRoutes, { prefix: '/api/badges' });

  // 注册事件监听器
  registerBadgeListeners(fastify);

  // 注册用户数据增强器
  registerBadgeEnricher(fastify);

  fastify.log.info('[勋章] 扩展已注册');
}

export default fp(badgesPlugin, {
  name: 'badges',
  dependencies: ['event-bus', 'ledger'],
});
