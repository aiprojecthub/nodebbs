import fp from 'fastify-plugin';
import { eq } from 'drizzle-orm';
import db from '../../db/index.js';
import { EVENTS } from '../../constants/events.js';
import { userCheckIns } from './schema.js';
import rewardsRoutes from './routes/index.js';
import checkInRoutes from './routes/checkin.js';
import { createRewardMessageAdapter } from './moderation.js';

/**
 * 奖励扩展
 * 专注于通用签到激励与通用内容打赏（targetType + targetId），不感知具体业务事件。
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

  // 在所有扩展就绪后，若勋章扩展已启用，注入连续签到指标（消除 badges -> rewards 隐式依赖）
  fastify.addHook('onReady', async () => {
    if (fastify.badges?.registerMetric) {
      fastify.badges.registerMetric(
        'checkin_streak',
        async (userId) => {
          const [creditInfo] = await db
            .select({ streak: userCheckIns.checkInStreak })
            .from(userCheckIns)
            .where(eq(userCheckIns.userId, userId))
            .limit(1);
          return creditInfo ? creditInfo.streak : 0;
        },
        { label: '连续签到 (Check-in Streak)' }
      );
    }
  });

  // 注册通用打赏站内通知类型
  if (fastify.notification) {
    fastify.notification.registerType('reward', {
      category: 'reward',
      icon: 'coins',
      tone: 'warning',
      actorMode: 'user',
      format(item) {
        const actionUrl = item.actionUrl || item.metadata?.href || null;
        return {
          text: item.message || '打赏了你的内容',
          actionUrl,
          actionLabel: actionUrl ? '查看内容' : null,
        };
      },
    });
  }

  // 注册签到 Webhook 事件元数据
  if (fastify.webhookEvents) {
    fastify.webhookEvents.register({
      event: EVENTS.USER_CHECKIN,
      label: '用户签到',
      description: '用户完成每日签到并获得积分奖励时触发',
      group: 'user',
      source: 'rewards',
      formatMessage(data, { buildSiteLink }) {
        const streak = Number.isFinite(Number(data.streak)) ? Number(data.streak) : 1;
        return {
          title: `用户完成每日签到（连签 ${streak} 天）`,
          summary: `用户 #${data.userId ?? '-'} 已完成今日签到，当前连续签到 ${streak} 天。`,
          fields: [
            { label: '用户 ID', value: String(data.userId ?? '-') },
            { label: '连续签到天数', value: `${streak} 天` },
          ],
          url: buildSiteLink('/dashboard/users'),
          level: 'info',
        };
      },
    });
  }

  // 注册路由
  fastify.register(rewardsRoutes, { prefix: '/api/rewards' });
  fastify.register(checkInRoutes, { prefix: '/api' });

  // 注册打赏留言审核适配器（字段暂存类）
  if (fastify.moderation) {
    fastify.moderation.register(createRewardMessageAdapter());
  }

  fastify.log.info('[奖励] 扩展已注册');
}

export default fp(rewardsPlugin, {
  name: 'rewards',
  dependencies: ['event-bus', 'ledger', 'moderation', 'notification', 'registries'],
});
