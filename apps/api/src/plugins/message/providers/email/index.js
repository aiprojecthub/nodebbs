/**
 * Email 提供商驱动注册表
 * 支持内置驱动与运行时动态注册（registerEmailProvider）。
 */
import { SmtpEmailProvider, AliyunEmailProvider } from './smtp.js';
import { SendGridEmailProvider } from './sendgrid.js';
import { ResendEmailProvider } from './resend.js';

const providerClasses = new Map([
  ['smtp', SmtpEmailProvider],
  ['sendgrid', SendGridEmailProvider],
  ['resend', ResendEmailProvider],
  ['aliyun', AliyunEmailProvider],
]);

/**
 * 注册或覆写邮件提供商驱动类
 * @param {string} name
 * @param {typeof import('../base.js').BaseMessageProvider} ProviderClass
 */
export function registerEmailProvider(name, ProviderClass) {
  providerClasses.set(name, ProviderClass);
}

/**
 * 获取邮件提供商驱动类
 * @param {string} name
 */
export function getEmailProviderClass(name) {
  return providerClasses.get(name) || null;
}

/**
 * 列出所有已注册的邮件提供商名称
 */
export function listEmailProviders() {
  return Array.from(providerClasses.keys());
}
