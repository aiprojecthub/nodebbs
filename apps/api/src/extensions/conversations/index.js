import fp from 'fastify-plugin';
import { EVENTS } from '../../constants/events.js';
import { registerUserAnonymizeHook } from '../../services/user/index.js';
import { createConversationService } from './services/conversationService.js';
import { createGovernanceService } from './services/governanceService.js';
import { createMessageService } from './services/messageService.js';
import { createRealtimeService } from './services/realtimeService.js';
import { registerConversationReportTargets } from './services/reportTargets.js';
import conversationsRoutes from './routes/conversations.js';

/**
 * 会话系统扩展（通用多场景站内信底座）
 *
 * - 装饰 fastify.conversations：提供通用会话、消息、偏好、治理风控、SSE 实时推送与 beforeSend 钩子能力
 * - 注册 /api/conversations 规范 REST 与 SSE 流路由（GET /api/conversations/stream）
 * - 向 fastify.reports 注册 'message' 与 'conversation' 举报目标（自动固化前后文取证快照）
 * - 通过 registerUserAnonymizeHook 在用户匿名化同一事务内清理参与者状态与偏好记录
 * - 与底座 plugins/notification 职责分离，与 extensions/social 通过 beforeSend 钩子松耦合联动
 */
async function conversationsPlugin(fastify) {
  const governanceService = createGovernanceService(fastify);
  const conversationService = createConversationService(fastify);
  const messageService = createMessageService(
    fastify,
    conversationService,
    governanceService
  );
  const realtimeService = createRealtimeService(
    fastify,
    conversationService,
    governanceService
  );

  const conversationsFacade = {
    ...conversationService,
    ...messageService,
    getConfig: governanceService.getConfig,
    updateConfig: governanceService.updateConfig,
    hasPrivacyBypass: governanceService.hasPrivacyBypass,
    checkPreSendPolicy: governanceService.checkPreSendPolicy,
    attachStream: realtimeService.attachStream,
    publishToUsers: realtimeService.publishToUsers,
    getRealtimeStats: realtimeService.getRealtimeStats,
  };

  fastify.decorate('conversations', conversationsFacade);

  // 订阅底座用户偏好变更事件，同步站内信私信权限偏好（保持底座 → 扩展零反向依赖）
  fastify.eventBus.on(
    EVENTS.USER_PREFERENCE_UPDATED,
    async ({ userId, messagePermission } = {}) => {
      if (userId && messagePermission !== undefined) {
        await conversationService.syncPreferenceFromUser(userId, messagePermission);
      }
    },
    'conversations-preference-sync'
  );

  // 注册站内信举报目标（附带上下文取证快照）
  registerConversationReportTargets(fastify);

  // 用户匿名化事务内清理会话数据
  registerUserAnonymizeHook('conversations-user-data', async (tx, userId) => {
    await conversationService.anonymizeUserData(tx, userId);
  });

  // 优雅关闭时释放所有 SSE 长连接与 Redis Pub/Sub 订阅客户端
  fastify.addHook('onClose', async () => {
    await realtimeService.destroy();
  });

  // 注册会话路由
  fastify.register(conversationsRoutes, { prefix: '/api/conversations' });

  fastify.log.info('[会话] 扩展已注册（fastify.conversations / REST + SSE）');
}

export default fp(conversationsPlugin, {
  name: 'conversations',
  dependencies: ['db', 'settings', 'event-bus', 'registries', 'reports'],
});
