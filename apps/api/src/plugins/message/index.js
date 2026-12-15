/**
 * 消息服务插件（通用底座基础设施）
 *
 * 职责：
 * - 统一多渠道消息发送入口：await fastify.message.send({ channel, to, template, data, ... })
 * - 渠道、提供商驱动与模板注册表（支持业务模块与扩展按需扩展）
 * - 提供商配置透明解密、缓存与生命周期管理（进程关闭自动释放连接池）
 * - 全链路投递日志记录（message_logs）
 */
import fp from 'fastify-plugin';
import { EmailChannel } from './channels/email.js';
import { SmsChannel } from './channels/sms.js';
import { MessageError, MessageErrorCode } from './errors.js';
import { isUsingFallbackEncryptionKey } from '../../utils/secretCrypto.js';
import { isProd } from '../../config/env.js';

async function messagePlugin(fastify) {
  fastify.log.info('[消息] 正在初始化服务插件');

  if (isProd && isUsingFallbackEncryptionKey()) {
    fastify.log.warn(
      '[消息] 未设置 ENCRYPTION_KEY 环境变量，当前使用 JWT_SECRET 派生密钥加密消息服务凭证；建议在生产环境单独配置 ENCRYPTION_KEY'
    );
  }

  const emailChannel = new EmailChannel(fastify);
  const smsChannel = new SmsChannel(fastify);

  /** @type {Map<string, import('./channels/base.js').BaseChannel>} */
  const channelRegistry = new Map([
    ['email', emailChannel],
    ['sms', smsChannel],
  ]);

  const messageService = {
    /**
     * 统一发送消息入口
     * @param {object} options
     * @param {string} options.channel - 渠道名称（如 'email' | 'sms' 或自定义注册渠道）
     * @param {string} options.to - 收件人
     * @param {string} [options.template] - 已注册模板名
     * @param {object} [options.data] - 模板数据
     * @param {string} [options.subject] - 邮件自定义主题
     * @param {string} [options.html] - 邮件自定义 HTML
     * @param {string} [options.text] - 邮件自定义纯文本
     * @param {string} [options.provider] - 指定提供商（测试或指定通道）
     * @param {boolean} [options.wait=true] - 是否同步等待发送结果
     * @param {object} [options.meta] - 上下文元数据 { scene?, userId? }
     */
    async send(options) {
      if (!options || typeof options !== 'object') {
        throw new MessageError(
          MessageErrorCode.INVALID_TYPE,
          'fastify.message.send() 需要传入配置对象 { channel, to, ... }'
        );
      }

      const { channel: channelName, ...sendOptions } = options;
      const channel = channelRegistry.get(channelName);
      if (!channel) {
        throw new MessageError(
          MessageErrorCode.UNSUPPORTED_CHANNEL,
          `不支持的消息渠道: ${channelName}`,
          { channel: channelName }
        );
      }

      return channel.send(sendOptions);
    },

    /**
     * 获取指定渠道实例
     * @param {string} name
     */
    getChannel(name) {
      return channelRegistry.get(name) || null;
    },

    /**
     * 列出已注册渠道名
     * @returns {string[]}
     */
    listChannels() {
      return Array.from(channelRegistry.keys());
    },

    /**
     * 注册自定义消息渠道（供扩展或业务模块调用）
     * @param {string} name
     * @param {import('./channels/base.js').BaseChannel} channelInstance
     */
    registerChannel(name, channelInstance) {
      channelRegistry.set(name, channelInstance);
      fastify.log.debug(`[消息] 已注册渠道: ${name}`);
    },

    /**
     * 向指定渠道注册自定义提供商驱动
     * @param {string} channelName
     * @param {string} providerName
     * @param {typeof import('./providers/base.js').BaseMessageProvider} ProviderClass
     */
    registerProvider(channelName, providerName, ProviderClass) {
      const channel = channelRegistry.get(channelName);
      if (!channel) {
        throw new MessageError(
          MessageErrorCode.UNSUPPORTED_CHANNEL,
          `不支持的消息渠道: ${channelName}`,
          { channel: channelName }
        );
      }
      channel.registerProvider(providerName, ProviderClass);
      fastify.log.debug(`[消息] 已注册提供商: ${channelName}/${providerName}`);
    },

    /**
     * 向指定渠道注册或覆写业务模板（如 modules/forum 注册论坛专属邮件/短信模板）
     * @param {string} channelName
     * @param {string} templateName
     * @param {Function|object} templateDef
     */
    registerTemplate(channelName, templateName, templateDef) {
      const channel = channelRegistry.get(channelName);
      if (!channel) {
        throw new MessageError(
          MessageErrorCode.UNSUPPORTED_CHANNEL,
          `不支持的消息渠道: ${channelName}`,
          { channel: channelName }
        );
      }
      channel.registerTemplate(templateName, templateDef);
      fastify.log.debug(`[消息] 已注册模板: ${channelName}/${templateName}`);
    },

    /**
     * 获取指定渠道与提供商的自描述驱动元数据
     * @param {string} channelName
     * @param {string} providerName
     */
    getProviderMetadata(channelName, providerName) {
      const channel = channelRegistry.get(channelName);
      return channel ? channel.getProviderMetadata(providerName) : null;
    },

    /**
     * 获取各渠道对外可用状态（不暴露底层具体服务商）
     */
    async getChannelStatus() {
      const status = {};
      for (const [name, channel] of channelRegistry.entries()) {
        status[name] = { enabled: await channel.isEnabled() };
      }
      return status;
    },

    /**
     * 清除指定渠道（或全部渠道）的配置与客户端缓存
     */
    async invalidateCache(channelName, providerName) {
      if (channelName) {
        const channel = channelRegistry.get(channelName);
        if (channel) {
          await channel.invalidateCache(providerName);
        }
        return;
      }
      for (const channel of channelRegistry.values()) {
        await channel.invalidateCache();
      }
    },

    // 快捷渠道属性
    email: emailChannel,
    sms: smsChannel,
  };

  fastify.decorate('message', messageService);

  // 优雅关闭时释放 SMTP 连接池等资源
  fastify.addHook('onClose', async () => {
    for (const channel of channelRegistry.values()) {
      await channel.destroy();
    }
  });

  fastify.log.info('[消息] 服务插件初始化完成');
}

export default fp(messagePlugin, {
  name: 'message',
  dependencies: ['db', 'settings'],
});

export { messageProviders, messageLogs } from './schema.js';
export { MessageError, MessageErrorCode } from './errors.js';
