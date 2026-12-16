/**
 * 存储服务商驱动注册表与工厂
 * 支持动态注册新驱动类型，并提供元数据与敏感字段反射能力
 */
import { StorageError, StorageErrorCode } from '../errors.js';
import { LocalStorageProvider } from './local.js';
import { S3Provider } from './s3.js';

/** @type {Map<string, typeof import('./base.js').BaseStorageProvider>} */
const providerRegistry = new Map([
  ['local', LocalStorageProvider],
  ['s3', S3Provider],
]);

/**
 * 注册自定义存储驱动（供扩展或业务模块调用）
 * @param {string} type - 存储类型标识（如 'webdav' / 'gcs'）
 * @param {typeof import('./base.js').BaseStorageProvider} ProviderClass
 */
export function registerStorageProvider(type, ProviderClass) {
  if (!type || typeof ProviderClass !== 'function') {
    throw new StorageError(
      StorageErrorCode.INVALID_CONFIG,
      '注册存储驱动需要提供有效的 type 和 ProviderClass'
    );
  }
  providerRegistry.set(type, ProviderClass);
}

/**
 * 获取存储驱动类
 * @param {string} type
 * @returns {typeof import('./base.js').BaseStorageProvider | null}
 */
export function getStorageProviderClass(type) {
  return providerRegistry.get(type) || null;
}

/**
 * 根据存储类型创建对应的存储提供商实例
 * @param {string} type - 存储类型（'local' | 's3' | 自定义类型）
 * @param {object} config - 已解密配置
 * @returns {Promise<import('./base.js').BaseStorageProvider>}
 */
export async function createStorageProvider(type, config = {}) {
  const ProviderClass = providerRegistry.get(type);
  if (!ProviderClass) {
    throw new StorageError(
      StorageErrorCode.UNSUPPORTED_PROVIDER,
      `不支持的存储类型: ${type}`
    );
  }
  return new ProviderClass(config);
}

/**
 * 获取驱动元数据
 * @param {string} type
 * @returns {object|null}
 */
export function getStorageProviderMetadata(type) {
  const ProviderClass = providerRegistry.get(type);
  return ProviderClass ? ProviderClass.getMetadata() : null;
}

/**
 * 获取驱动敏感字段列表
 * @param {string} type
 * @returns {string[]}
 */
export function getStorageProviderSecretFields(type) {
  const ProviderClass = providerRegistry.get(type);
  return ProviderClass ? ProviderClass.getSecretFields() : [];
}

/**
 * 获取所有支持的存储类型标识列表
 * @returns {string[]}
 */
export function getSupportedProviders() {
  return Array.from(providerRegistry.keys());
}

/**
 * 获取所有已注册存储驱动的元数据列表
 * @returns {object[]}
 */
export function listStorageProviderTypes() {
  return Array.from(providerRegistry.values()).map((ProviderClass) =>
    ProviderClass.getMetadata()
  );
}
