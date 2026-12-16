/**
 * BaseStorageProvider - 所有存储提供商驱动的基类
 *
 * 对齐 plugins/message/providers/base.js 的自描述驱动规范：
 * 每个具体驱动通过 static metadata 声明能力、配置字段（含 secret 标记）、摘要字段与快捷预设，
 * 供后端统一校验/加解密/脱敏以及前端动态渲染表单。
 */
import { StorageError, StorageErrorCode } from '../errors.js';

export const DEFAULT_STORAGE_PROVIDER_METADATA = {
  type: '',
  defaultDisplayName: '',
  description: '',
  canCreateMultiple: false,
  canDelete: false,
  supportsTest: false,
  supportsPresign: false,
  supportsSignedDownload: false,
  /**
   * 卡片折叠态摘要展示哪些非敏感字段
   * @type {Array<{ key: string, label: string }>}
   */
  summaryFields: [],
  /**
   * 表单字段自描述规范：
   * {
   *   key: string,
   *   label: string,
   *   type: 'text' | 'password' | 'boolean' | 'number' | 'select',
   *   required?: boolean,
   *   secret?: boolean,
   *   placeholder?: string,
   *   description?: string,
   *   defaultValue?: any,
   *   halfWidth?: boolean,
   *   options?: Array<{ value: string, label: string }>,
   * }
   */
  configFields: [],
  /**
   * 创建或配置时的快捷厂商预设
   * @type {Array<{ id: string, label: string, suggestedSlug: string, displayName: string, defaults?: object }>}
   */
  presets: [],
};

export class BaseStorageProvider {
  static metadata = DEFAULT_STORAGE_PROVIDER_METADATA;

  constructor(config = {}) {
    this.config = config;
  }

  /**
   * 获取合并默认值的完整驱动元数据（类静态方法与实例方法共用）
   */
  static getMetadata() {
    const ctorMeta = this.metadata || {};
    return {
      ...DEFAULT_STORAGE_PROVIDER_METADATA,
      ...ctorMeta,
      summaryFields: Array.isArray(ctorMeta.summaryFields) ? ctorMeta.summaryFields : [],
      configFields: Array.isArray(ctorMeta.configFields) ? ctorMeta.configFields : [],
      presets: Array.isArray(ctorMeta.presets) ? ctorMeta.presets : [],
    };
  }

  static getSecretFields() {
    return this.getMetadata()
      .configFields
      .filter((field) => field.secret === true)
      .map((field) => field.key);
  }

  getMetadata() {
    return this.constructor.getMetadata();
  }

  getSecretFields() {
    return this.constructor.getSecretFields();
  }

  /**
   * 根据逻辑相对路径生成实际存入该存储商的完整对象 Key（如叠加 keyPrefix）
   * @param {string} relativeKey - 如 'topics/uuid.jpg'
   * @returns {string}
   */
  buildObjectKey(relativeKey) {
    return String(relativeKey || '').replace(/^\/+/, '');
  }

  /**
   * 上传文件
   * @param {Buffer|import('stream').Readable} fileData - 文件数据（Buffer 或可读流）
   * @param {string} key - 存储路径/key（如 'topics/uuid.jpg'）
   * @param {object} options - 可选参数 { mimetype, size }
   * @returns {Promise<{ url: string, key: string }>}
   */
  async upload(fileData, key, options = {}) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      'upload() 方法必须由子类实现'
    );
  }

  /**
   * 删除文件
   * @param {string} key - 存储路径/key
   * @returns {Promise<void>}
   */
  async delete(key) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      'delete() 方法必须由子类实现'
    );
  }

  /**
   * 读取对象元信息（不下载文件内容）
   * @param {string} key - 存储路径/key
   * @returns {Promise<{ exists: boolean, size?: number | null, mimetype?: string | null, etag?: string | null }>}
   */
  async headObject(key) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      'headObject() 方法必须由子类实现'
    );
  }

  /**
   * 检查文件是否存在
   * @param {string} key - 存储路径/key
   * @returns {Promise<boolean>}
   */
  async exists(key) {
    const head = await this.headObject(key);
    return head.exists === true;
  }

  /**
   * 获取文件访问 URL
   * @param {string} key - 存储路径/key
   * @returns {string}
   */
  getUrl(key) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      'getUrl() 方法必须由子类实现'
    );
  }

  /**
   * 从本地临时文件上传（默认流式或读取后上传，子类应覆写以优化性能）
   * @param {string} tmpPath - 临时文件路径
   * @param {string} key - 存储路径/key
   * @param {object} options - { mimetype, size }
   * @returns {Promise<{ url: string, key: string }>}
   */
  async uploadFromFile(tmpPath, key, options = {}) {
    const fs = await import('fs');
    await fs.promises.access(tmpPath, fs.constants.R_OK);
    const stream = fs.createReadStream(tmpPath);
    try {
      return await this.upload(stream, key, options);
    } finally {
      stream.destroy();
    }
  }

  /**
   * 获取预签名上传 URL（客户端直传）
   * @param {string} key - 存储路径/key
   * @param {object} options - { mimetype, size, expires }
   * @returns {Promise<{ supported: boolean, url?: string, headers?: object }>}
   */
  async getPresignedUrl(key, options = {}) {
    return { supported: false };
  }

  /**
   * 获取文件可读流（用于服务端鉴权后转发，如受保护的私有文件）
   * @param {string} key - 存储路径/key
   * @returns {Promise<{ stream: import('stream').Readable, size?: number, mimetype?: string }>}
   */
  async getDownloadStream(key) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      'getDownloadStream() 方法必须由子类实现'
    );
  }

  /**
   * 获取预签名下载 URL（短时效私有读，支持的 provider 可让流量绕过 API）
   * 不支持时返回 { supported: false }，调用方应回退到 getDownloadStream。
   * @param {string} key - 存储路径/key
   * @param {object} options - { expiresIn, filename, mimetype }
   * @returns {Promise<{ supported: boolean, url?: string }>}
   */
  async getSignedDownloadUrl(key, options = {}) {
    return { supported: false };
  }

  /**
   * 草稿态安全与格式校验（停用态保存也会执行，防止写入非法 URL / SSRF 端点）
   * @param {object} config
   * @throws {StorageError}
   */
  validateDraftConfig(config) {
    // 子类按需覆写
  }

  /**
   * 启用态完整配置校验（基于 metadata.configFields 校验必填项，并执行草稿安全校验）
   * @param {object} config - 已解密的配置对象
   * @throws {StorageError}
   */
  validateConfig(config) {
    const meta = this.getMetadata();
    if (!config || typeof config !== 'object') {
      throw new StorageError(StorageErrorCode.INVALID_CONFIG, '存储配置不能为空');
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
      throw new StorageError(
        StorageErrorCode.INVALID_CONFIG,
        `${meta.defaultDisplayName || meta.type} 配置缺少必填项: ${missingFields.join('、')}`,
        { missingFields }
      );
    }

    this.validateDraftConfig(config);
  }

  /**
   * 测试连接（上传一个小测试文件并验证后删除）
   * @returns {Promise<{ success: boolean, message: string }>}
   */
  async testConnection() {
    const testKey = this.buildObjectKey(`_test_${Date.now()}.txt`);
    const testData = Buffer.from('storage-provider-test');
    try {
      await this.upload(testData, testKey, { mimetype: 'text/plain', size: testData.length });
      await this.delete(testKey);
      return { success: true, message: '连接测试成功' };
    } catch (error) {
      return { success: false, message: `连接测试失败: ${error.message}` };
    }
  }

  /**
   * 释放底层连接池与资源（配置失效或进程退出时调用）
   */
  async destroy() {
    // 子类按需覆写
  }
}
