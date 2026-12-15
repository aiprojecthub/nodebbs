/**
 * 邮件模板注册表
 *
 * 内置基础通用模板（verification-code / welcome），
 * 同时支持业务模块与扩展在启动期通过 registerEmailTemplate() 动态注册或覆写模板。
 */
import welcomeTemplate from './welcome.js';
import verificationCodeTemplate from './verification-code.js';
import { MessageError, MessageErrorCode } from '../../errors.js';

export {
  MONO_FONT_STACK,
  buildSiteLink,
  escapeHtml,
  normalizeBrandName,
  renderEmailButton,
  renderEmailLayout,
  sanitizeHttpUrl,
} from './layout.js';

const templates = new Map([
  ['welcome', welcomeTemplate],
  ['verification-code', verificationCodeTemplate],
]);

/**
 * 注册或覆写邮件模板
 * @param {string} templateName
 * @param {(data: object) => { subject: string, html?: string, text?: string }} renderFn
 */
export function registerEmailTemplate(templateName, renderFn) {
  if (!templateName || typeof renderFn !== 'function') {
    throw new MessageError(
      MessageErrorCode.INVALID_CONFIG,
      '注册邮件模板需要有效的模板名称与渲染函数'
    );
  }
  templates.set(templateName, renderFn);
}

/**
 * 渲染指定邮件模板
 * @param {string} templateName - 模板名称
 * @param {object} data - 模板数据
 * @returns {{ subject: string, html?: string, text?: string }}
 */
export function getEmailTemplate(templateName, data) {
  const template = templates.get(templateName);

  if (!template) {
    throw new MessageError(
      MessageErrorCode.TEMPLATE_NOT_FOUND,
      `邮件模板不存在: ${templateName}`,
      { template: templateName }
    );
  }

  return template(data);
}

/**
 * 获取所有可用的模板名称
 * @returns {string[]}
 */
export function getAvailableTemplates() {
  return Array.from(templates.keys());
}

export default {
  registerEmailTemplate,
  getEmailTemplate,
  getAvailableTemplates,
};
