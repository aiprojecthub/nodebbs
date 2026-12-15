/**
 * SMS 逻辑模板注册表（与具体云厂商解耦）
 *
 * 1. 本文件定义系统逻辑模板名（如 SMS_LOGIN）及其必需参数列表（params）与中文描述；
 * 2. 各云服务商（阿里云 TemplateCode / 腾讯云 TemplateId 等）的真实模板 ID 统一配置在
 *    数据库 message_providers.config.templates 中；
 * 3. 业务模块与扩展可通过 registerSmsTemplate() 动态注册自有短信模板，
 *    管理后台会自动从接口元数据读取所有已注册模板并渲染映射输入框与测试下拉项。
 */
import { MessageError, MessageErrorCode } from '../../errors.js';

const smsTemplates = new Map([
  [
    'SMS_LOGIN',
    {
      name: 'SMS_LOGIN',
      params: ['code'],
      description: '登录验证码',
      sampleData: { code: '123456' },
    },
  ],
  [
    'SMS_PASSWORD_RESET',
    {
      name: 'SMS_PASSWORD_RESET',
      params: ['code'],
      description: '密码重置验证码',
      sampleData: { code: '123456' },
    },
  ],
  [
    'SMS_BIND',
    {
      name: 'SMS_BIND',
      params: ['code'],
      description: '绑定手机号验证码',
      sampleData: { code: '123456' },
    },
  ],
  [
    'SMS_CHANGE',
    {
      name: 'SMS_CHANGE',
      params: ['code'],
      description: '更换手机号验证码',
      sampleData: { code: '123456' },
    },
  ],
]);

/**
 * 注册或覆写短信逻辑模板
 * @param {string} templateName
 * @param {{ params: string[], description?: string, sampleData?: object }} definition
 */
export function registerSmsTemplate(templateName, definition) {
  if (!templateName || !definition || !Array.isArray(definition.params)) {
    throw new MessageError(
      MessageErrorCode.INVALID_CONFIG,
      '注册短信模板需要有效的模板名称与 params 参数列表'
    );
  }
  smsTemplates.set(templateName, {
    name: templateName,
    params: definition.params,
    description: definition.description || templateName,
    sampleData: definition.sampleData || {},
  });
}

/**
 * 获取 SMS 模板定义
 * @param {string} templateName
 * @returns {{ name: string, params: string[], description: string, sampleData: object }|null}
 */
export function getSmsTemplate(templateName) {
  return smsTemplates.get(templateName) || null;
}

/**
 * 获取所有已注册的 SMS 模板定义列表（供管理后台渲染映射表单与测试选择器）
 */
export function listSmsTemplates() {
  return Array.from(smsTemplates.values());
}

/**
 * 获取所有可用的模板名称
 * @returns {string[]}
 */
export function getAvailableTemplates() {
  return Array.from(smsTemplates.keys());
}

export default {
  registerSmsTemplate,
  getSmsTemplate,
  listSmsTemplates,
  getAvailableTemplates,
};
