import crypto from 'node:crypto';
import fp from 'fastify-plugin';
import * as settingsService from '../services/settingsService.js';

const SETTINGS_INVALIDATE_CHANNEL = 'settings:invalidate';

/**
 * 系统配置插件
 *
 * 将 settingsService 注册为 fastify.settings，并接入 Redis Pub/Sub
 * 实现多实例部署下的配置缓存实时同步失效。
 *
 * 使用方式：
 * const siteName = await fastify.settings.get('site_name');
 * const all = await fastify.settings.getAll();
 */
async function settingsPlugin(fastify, options) {
  const instanceId = crypto.randomUUID();

  // 多实例缓存同步：通过 Redis Pub/Sub 广播配置变更失效事件
  let subscriber = null;
  if (fastify.redis && typeof fastify.redis.duplicate === 'function') {
    settingsService.setSettingsCacheBroadcaster(() => {
      fastify.redis
        .publish(SETTINGS_INVALIDATE_CHANNEL, instanceId)
        .catch((err) => {
          fastify.log.warn(
            { err },
            '[Settings] 广播配置缓存失效事件失败（其他实例将在 TTL 到期后自动刷新）'
          );
        });
    });

    try {
      // 订阅连接必须禁用 maxRetriesPerRequest 上限，避免 Redis 瞬断后永久丢失跨实例同步能力
      subscriber = fastify.redis.duplicate({ maxRetriesPerRequest: null });
      let hasSubscribedOnce = false;

      const subscribeChannel = () => {
        if (!subscriber) return;
        subscriber
          .subscribe(SETTINGS_INVALIDATE_CHANNEL)
          .then(() => {
            if (hasSubscribedOnce) {
              // 重连恢复订阅后主动清一次本地缓存，补齐断连期间可能漏收的配置失效广播
              settingsService.clearLocalSettingsCache();
              fastify.log.info('[Settings] Redis 订阅已重连恢复，已刷新本地配置缓存');
            }
            hasSubscribedOnce = true;
          })
          .catch((err) => {
            fastify.log.warn({ err }, '[Settings] 订阅配置缓存失效频道失败');
          });
      };

      subscriber.on('error', (err) => {
        fastify.log.warn({ err }, '[Settings] Redis 订阅连接异常');
      });
      subscriber.on('ready', subscribeChannel);
      subscriber.on('message', (channel, senderId) => {
        if (channel === SETTINGS_INVALIDATE_CHANNEL && senderId !== instanceId) {
          settingsService.clearLocalSettingsCache();
          fastify.log.debug('[Settings] 收到跨实例配置变更通知，已刷新本地缓存');
        }
      });

      // 不阻塞启动流程：若连接已就绪立即订阅，否则等待 ready 事件触发
      if (subscriber.status === 'ready') {
        subscribeChannel();
      }

      fastify.addHook('onClose', async () => {
        settingsService.setSettingsCacheBroadcaster(null);
        if (subscriber) {
          try {
            await subscriber.quit();
          } catch {
            subscriber.disconnect();
          }
          subscriber = null;
        }
      });
    } catch (err) {
      fastify.log.warn({ err }, '[Settings] 初始化 Redis 订阅客户端失败，回退单机缓存失效');
    }
  }

  const settingsDecorator = {
    get: settingsService.getSetting,
    getAll: settingsService.getAllSettings,
    clearCache: settingsService.clearSettingsCache,
    // 保留原始引用以便访问其他可能导出的方法
    ...settingsService,
  };

  fastify.decorate('settings', settingsDecorator);

  fastify.log.info('[Settings] 配置服务已注册');
}

export default fp(settingsPlugin, {
  name: 'settings',
  dependencies: ['redis'],
});
