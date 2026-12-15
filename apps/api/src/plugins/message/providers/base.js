/**
 * BaseMessageProvider - 消息提供商驱动基类
 *
 * 对齐 plugins/oauth/providers/base.js 的自描述驱动规范：
 * 每个具体提供商通过 static metadata 声明自身能力、配置字段（含 secret 标记）与默认值，
 * 供后端统一校验/加解密/脱敏以及前端动态渲染表单。
 */
import crypto from 'crypto';
import { MessageError, MessageErrorCode } from '../errors.js';

export const DEFAULT_MESSAGE_PROVIDER_METADATA = {
  channel: '',
  provider: '',
  defaultDisplayName: '',
  description: '',
  supportsTest: true,
  /**
   * 卡片折叠态摘要展示哪些非敏感字段（按顺序取存在的字段展示）
   * @type {Array<{ key: string, label: string }>}
   */
  summaryFields: [],
  /**
   * 表单字段自描述规范：
   * {
   *   key: string,
   *   label: string,
   *   type: 'text' | 'email' | 'number' | 'password' | 'boolean' | 'select' | 'templates',
   *   required?: boolean,
   *   secret?: boolean,
   *   placeholder?: string,
   *   description?: string,
   *   defaultValue?: any,
   *   disabled?: boolean,
   *   options?: Array<{ value: string, label: string }>,
   * }
   */
  configFields: [],
};

export class BaseMessageProvider {
  static metadata = DEFAULT_MESSAGE_PROVIDER_METADATA;

  constructor() {
    /** @type {Map<string, any>} 按配置指纹缓存底层连接/客户端 */
    this.clientCache = new Map();
  }

  /**
   * 获取合并默认值的完整驱动元数据
   */
  getMetadata() {
    const ctorMeta = this.constructor.metadata || {};
    return {
      ...DEFAULT_MESSAGE_PROVIDER_METADATA,
      ...ctorMeta,
      summaryFields: Array.isArray(ctorMeta.summaryFields) ? ctorMeta.summaryFields : [],
      configFields: Array.isArray(ctorMeta.configFields) ? ctorMeta.configFields : [],
    };
  }

  /**
   * 获取该提供商的敏感字段名列表
   * @returns {string[]}
   */
  getSecretFields() {
    return this.getMetadata()
      .configFields
      .filter((field) => field.secret === true)
      .map((field) => field.key);
  }

  /**
   * 计算配置对象的短哈希，用作客户端/连接池缓存键
   * @param {object} config
   * @returns {string}
   */
  getConfigHash(config) {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(config || {}))
      .digest('hex')
      .slice(0, 16);
  }

  /**
   * 草稿态安全与格式校验（停用态保存时也会执行，防止写入非法端口或 SSRF 危险端点）
   * 子类可按需覆写
   * @param {object} config
   * @throws {MessageError}
   */
  validateDraftConfig(config) {
    // 默认无额外约束，由子类覆写
  }

  /**
   * 基于 metadata.configFields 的基础必填字段校验，子类可覆写追加协议校验
   * @param {object} config - 已解密的配置对象
   * @throws {MessageError}
   */
  validateConfig(config) {
    const meta = this.getMetadata();
    if (!config || typeof config !== 'object') {
      throw new MessageError(
        MessageErrorCode.INVALID_CONFIG,
        '配置不能为空',
        { provider: meta.provider }
      );
    }

    const missingFields = [];
    for (const field of meta.configFields) {
      if (!field.required) continue;
      const val = config[field.key];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === 'string' && val.trim() === '') ||
        (typeof val === 'number' && Number.isNaN(val));
      if (isEmpty) {
        missingFields.push(field.label || field.key);
      }
    }

    if (missingFields.length > 0) {
      throw new MessageError(
        MessageErrorCode.INVALID_CONFIG,
        `${meta.defaultDisplayName || meta.provider} 配置缺少必要字段: ${missingFields.join('、')}`,
        { provider: meta.provider, missingFields }
      );
    }

    this.validateDraftConfig(config);
  }

  /**
   * 发送消息（子类必须实现）
   * @param {object} config - 已解密的配置对象
   * @param {object} payload - 渠道标准化后的发送载荷
   * @returns {Promise<{ success: boolean, messageId?: string }>}
   */
  async send(config, payload) {
    throw new MessageError(
      MessageErrorCode.UNSUPPORTED_PROVIDER,
      'send() 方法必须由具体提供商驱动实现'
    );
  }

  /**
   * 销毁缓存的底层客户端/连接池（配置更新或进程关闭时调用）
   */
  async destroy() {
    this.clientCache.clear();
  }
}
