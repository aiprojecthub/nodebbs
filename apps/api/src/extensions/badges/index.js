import fp from 'fastify-plugin';
import badgeRoutes from './routes/index.js';
import { registerBadgeListeners, triggerBadgeCheck } from './listeners.js';
import registerBadgeEnricher from './enricher.js';
import {
  registerBadgeMetric,
  listBadgeMetrics,
  checkBadgeConditions,
  getPassiveEffects,
} from './services/badgeService.js';

/**
 * 勋章扩展
 * 处理成就勋章和用户荣誉系统。
 * 暴露 fastify.badges.registerMetric / triggerCheck 供业务模块注入自有指标与触发检查。
 */
async function badgesPlugin(fastify) {
  fastify.decorate('badges', {
    registerMetric: registerBadgeMetric,
    listMetrics: listBadgeMetrics,
    checkConditions: checkBadgeConditions,
    triggerCheck: (userId) => triggerBadgeCheck(fastify, userId),
    getPassiveEffects,
  });

  // 注册路由
  fastify.register(badgeRoutes, { prefix: '/api/badges' });

  // 注册内置事件监听器
  registerBadgeListeners(fastify);

  // 注册用户数据增强器
  registerBadgeEnricher(fastify);

  fastify.log.info('[勋章] 扩展已注册');
}

export default fp(badgesPlugin, {
  name: 'badges',
  dependencies: ['event-bus', 'ledger'],
});
