/**
 * BaseChannel - 消息渠道基类
 *
 * 统一封装：
 * - 数据库提供商配置读取、透明解密与短 TTL 内存缓存（支持 invalidateCache 即时失效）
 * - 驱动实例化与生命周期管理（onClose 释放连接池）
 * - 配置校验、敏感字段元信息查询
 * - 统一投递执行、耗时统计、结构化日志与 message_logs 落库
 */
import { eq, and } from 'drizzle-orm';
import { messageProviders } from '../schema.js';
import { MessageError, MessageErrorCode } from '../errors.js';
import {
  parseRawConfig,
  decryptProviderConfig,
} from '../utils/secretConfig.js';
import { recordMessageLog } from '../utils/messageLogger.js';

const PROVIDER_CACHE_TTL_MS = 30_000;

export class BaseChannel {
  /**
   * @param {import('fastify').FastifyInstance} fastify
   * @param {string} channelType
   * @param {string} [channelLabel]
   */
  constructor(fastify, channelType, channelLabel = channelType) {
    this.fastify = fastify;
    this.channelType = channelType;
    this.channelLabel = channelLabel;
    /** @type {Map<string, import('../providers/base.js').BaseMessageProvider>} */
    this.driverInstances = new Map();
    /** @type {Map<string, { value: object|null, expiresAt: number }>} */
    this.configCache = new Map();
  }

  /**
   * 解析驱动类（子类实现）
   * @param {string} providerName
   * @returns {typeof import('../providers/base.js').BaseMessageProvider | null}
   */
  resolveProviderClass(providerName) {
    return null;
  }

  /**
   * 注册扩展驱动（子类可覆写）
   */
  registerProvider(providerName, ProviderClass) {
    throw new MessageError(
      MessageErrorCode.UNSUPPORTED_CHANNEL,
      `渠道 ${this.channelType} 不支持动态注册提供商`
    );
  }

  /**
   * 注册扩展模板（子类可覆写）
   */
  registerTemplate(templateName, templateDef) {
    throw new MessageError(
      MessageErrorCode.UNSUPPORTED_CHANNEL,
      `渠道 ${this.channelType} 不支持动态注册模板`
    );
  }

  /**
   * 获取或创建提供商驱动实例
   * @param {string} providerName
   */
  getDriver(providerName) {
    if (this.driverInstances.has(providerName)) {
      return this.driverInstances.get(providerName);
    }

    const ProviderClass = this.resolveProviderClass(providerName);
    if (!ProviderClass) {
      return null;
    }

    const instance = new ProviderClass();
    this.driverInstances.set(providerName, instance);
    return instance;
  }

  /**
   * 获取指定提供商的自描述元数据（供管理后台动态渲染）
   * @param {string} providerName
   */
  getProviderMetadata(providerName) {
    const driver = this.getDriver(providerName);
    return driver ? driver.getMetadata() : null;
  }

  /**
   * 获取指定提供商的敏感字段名列表
   * @param {string} providerName
   * @returns {string[]}
   */
  getSecretFields(providerName) {
    const driver = this.getDriver(providerName);
    return driver ? driver.getSecretFields() : [];
  }

  /**
   * 解析提供商数据库记录（含敏感字段透明解密，仅供服务端内部使用）
   * @param {object|null} record
   */
  parseConfig(record) {
    if (!record) return null;
    const raw = parseRawConfig(record.config);
    const secretFields = this.getSecretFields(record.provider);
    return {
      ...record,
      config: decryptProviderConfig(raw, secretFields),
    };
  }

  /**
   * 校验草稿态配置安全性与格式约束（不强制要求必填项）
   * @param {string} providerName
   * @param {object} config
   */
  validateDraftConfig(providerName, config) {
    const driver = this.getDriver(providerName);
    if (!driver) return;
    driver.validateDraftConfig(config);
  }

  /**
   * 校验提供商配置完整性与安全性
   * @param {string} providerName
   * @param {object} config - 已解密配置
   */
  validateConfig(providerName, config) {
    const driver = this.getDriver(providerName);
    if (!driver) {
      throw new MessageError(
        MessageErrorCode.UNSUPPORTED_PROVIDER,
        `不支持的${this.channelLabel}提供商: ${providerName}`,
        { channel: this.channelType, provider: providerName }
      );
    }
    driver.validateConfig(config);
  }

  /**
   * 获取当前默认（已启用）提供商配置（带短 TTL 缓存）
   */
  async getDefaultProvider() {
    const cacheKey = '__default__';
    const cached = this.configCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const result = await this.fastify.db
      .select()
      .from(messageProviders)
      .where(
        and(
          eq(messageProviders.channel, this.channelType),
          eq(messageProviders.isEnabled, true)
        )
      )
      .orderBy(messageProviders.displayOrder)
      .limit(1);

    const parsed = this.parseConfig(result[0]);
    this.configCache.set(cacheKey, {
      value: parsed,
      expiresAt: Date.now() + PROVIDER_CACHE_TTL_MS,
    });
    return parsed;
  }

  /**
   * 获取指定提供商配置（带短 TTL 缓存）
   * @param {string} name
   */
  async getProvider(name) {
    const cacheKey = `provider:${name}`;
    const cached = this.configCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const result = await this.fastify.db
      .select()
      .from(messageProviders)
      .where(
        and(
          eq(messageProviders.channel, this.channelType),
          eq(messageProviders.provider, name)
        )
      )
      .limit(1);

    const parsed = this.parseConfig(result[0]);
    this.configCache.set(cacheKey, {
      value: parsed,
      expiresAt: Date.now() + PROVIDER_CACHE_TTL_MS,
    });
    return parsed;
  }

  /**
   * 检查当前渠道是否已启用可用提供商
   * @returns {Promise<boolean>}
   */
  async isEnabled() {
    const provider = await this.getDefaultProvider();
    return Boolean(provider && provider.isEnabled);
  }

  /**
   * 清除提供商配置缓存与底层客户端缓存（配置更新后调用）
   * @param {string} [providerName]
   */
  async invalidateCache(providerName) {
    this.configCache.delete('__default__');
    if (providerName) {
      this.configCache.delete(`provider:${providerName}`);
      const driver = this.driverInstances.get(providerName);
      if (driver) {
        await driver.destroy();
      }
    } else {
      this.configCache.clear();
      for (const driver of this.driverInstances.values()) {
        await driver.destroy();
      }
    }
  }

  /**
   * 释放本渠道下所有驱动资源（Fastify onClose 调用）
   */
  async destroy() {
    this.configCache.clear();
    for (const driver of this.driverInstances.values()) {
      try {
        await driver.destroy();
      } catch {
        // 忽略关闭异常
      }
    }
    this.driverInstances.clear();
  }

  /**
   * 统一解析、校验并返回本次发送要使用的 provider 与 driver
   * @param {string} [providerName]
   */
  async resolveActiveProvider(providerName) {
    const provider = providerName
      ? await this.getProvider(providerName)
      : await this.getDefaultProvider();

    if (!provider) {
      throw new MessageError(
        MessageErrorCode.PROVIDER_NOT_CONFIGURED,
        `${this.channelLabel}服务未配置`,
        { channel: this.channelType, provider: providerName || null }
      );
    }

    // 未显式指定 provider（例如非后台测试场景）时，要求处于启用状态
    if (!providerName && !provider.isEnabled) {
      throw new MessageError(
        MessageErrorCode.PROVIDER_DISABLED,
        `${this.channelLabel}服务未启用`,
        { channel: this.channelType, provider: provider.provider }
      );
    }

    const driver = this.getDriver(provider.provider);
    if (!driver) {
      throw new MessageError(
        MessageErrorCode.UNSUPPORTED_PROVIDER,
        `不支持的${this.channelLabel}提供商: ${provider.provider}`,
        { channel: this.channelType, provider: provider.provider }
      );
    }

    driver.validateConfig(provider.config);

    return { provider, driver };
  }

  /**
   * 统一执行驱动发送、计时、日志记录与同步/异步模式控制
   */
  async executeSend({
    provider,
    driver,
    payload,
    logContext = {},
    wait = true,
  }) {
    const startTime = Date.now();
    const label = this.channelLabel;

    const sendPromise = driver
      .send(provider.config, payload)
      .then(async (result) => {
        const durationMs = Date.now() - startTime;
        this.fastify.log.info(
          `[${label}发送成功] 提供商: ${provider.provider}, 模板: ${logContext.template || '自定义'}, 耗时: ${durationMs}ms, MessageId: ${result?.messageId || 'N/A'}`
        );
        await recordMessageLog(this.fastify, {
          channel: this.channelType,
          provider: provider.provider,
          template: logContext.template || null,
          recipient: logContext.recipient,
          subject: logContext.subject || null,
          status: 'sent',
          messageId: result?.messageId || null,
          durationMs,
          scene: logContext.scene || null,
          userId: logContext.userId ?? null,
        });
        return {
          success: true,
          messageId: result?.messageId,
          provider: provider.provider,
          durationMs,
        };
      })
      .catch(async (error) => {
        const durationMs = Date.now() - startTime;
        const errorCode =
          error instanceof MessageError ? error.code : MessageErrorCode.SEND_FAILED;
        this.fastify.log.error(
          `[${label}发送失败] 提供商: ${provider.provider}, 模板: ${logContext.template || '自定义'}, 耗时: ${durationMs}ms, 错误: ${error.message}`
        );
        await recordMessageLog(this.fastify, {
          channel: this.channelType,
          provider: provider.provider,
          template: logContext.template || null,
          recipient: logContext.recipient,
          subject: logContext.subject || null,
          status: 'failed',
          errorCode,
          errorMessage: error.message,
          durationMs,
          scene: logContext.scene || null,
          userId: logContext.userId ?? null,
        });
        throw error;
      });

    if (wait !== false) {
      return await sendPromise;
    }

    // 显式指定异步非阻塞模式时，避免未捕获 Promise 拒绝（失败已写入日志和 message_logs）
    sendPromise.catch(() => {});
    return { queued: true, provider: provider.provider };
  }

  /**
   * 发送消息（子类必须实现）
   */
  async send(options) {
    throw new MessageError(
      MessageErrorCode.UNSUPPORTED_CHANNEL,
      'send() 方法必须由子类实现'
    );
  }
}
