import fp from 'fastify-plugin';
import { ModerationService } from '../services/moderation/moderationService.js';
import {
  createUserNameAdapter,
  createUserBioAdapter,
  createUserAvatarAdapter,
} from '../services/moderation/adapters.js';

/**
 * 通用内容审核插件。
 *
 * 装饰 fastify.moderation（ModerationService 实例），底座仅注册用户资料适配器；
 * 业务模块（如 forum）与扩展（如 rewards）自行通过 fastify.moderation.register() 注入各自适配器。
 */
async function moderationPlugin(fastify, options) {
  const service = new ModerationService(fastify);

  service.register(createUserNameAdapter());
  service.register(createUserBioAdapter());
  service.register(createUserAvatarAdapter());

  fastify.decorate('moderation', service);

  fastify.log.info(`[内容审核] 服务已注册（内置类型: ${service.listTypes().join(', ')}）`);
}

export default fp(moderationPlugin, {
  name: 'moderation',
  dependencies: ['settings', 'event-bus', 'oplog'],
});
