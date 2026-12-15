/**
 * SMS 提供商驱动注册表
 * 支持内置驱动与运行时动态注册（registerSmsProvider）。
 */
import { AliyunSmsProvider } from './aliyun.js';
import { TencentSmsProvider } from './tencent.js';

const providerClasses = new Map([
  ['aliyun', AliyunSmsProvider],
  ['tencent', TencentSmsProvider],
]);

/**
 * 注册或覆写短信提供商驱动类
 * @param {string} name
 * @param {typeof import('../base.js').BaseMessageProvider} ProviderClass
 */
export function registerSmsProvider(name, ProviderClass) {
  providerClasses.set(name, ProviderClass);
}

/**
 * 获取短信提供商驱动类
 * @param {string} name
 */
export function getSmsProviderClass(name) {
  return providerClasses.get(name) || null;
}

/**
 * 列出所有已注册的短信提供商名称
 */
export function listSmsProviders() {
  return Array.from(providerClasses.keys());
}
