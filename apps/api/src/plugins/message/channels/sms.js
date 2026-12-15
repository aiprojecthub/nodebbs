/**
 * SMS 渠道实现
 * 负责短信逻辑模板解析、必需参数校验与提供商驱动调度。
 */
import { BaseChannel } from './base.js';
import {
  getSmsProviderClass,
  registerSmsProvider,
} from '../providers/sms/index.js';
import {
  getSmsTemplate,
  listSmsTemplates,
  registerSmsTemplate,
} from '../templates/sms/index.js';
import { isDev } from '../../../config/env.js';
import { MessageError, MessageErrorCode } from '../errors.js';

export class SmsChannel extends BaseChannel {
  constructor(fastify) {
    super(fastify, 'sms', '短信');
  }

  resolveProviderClass(providerName) {
    return getSmsProviderClass(providerName);
  }

  registerProvider(providerName, ProviderClass) {
    registerSmsProvider(providerName, ProviderClass);
    this.driverInstances.delete(providerName);
  }

  registerTemplate(templateName, templateDef) {
    registerSmsTemplate(templateName, templateDef);
  }

  /**
   * 在驱动元数据基础上附带当前全部已注册的短信逻辑模板定义，
   * 供管理后台自动渲染模板映射表单与测试模板下拉框。
   */
  getProviderMetadata(providerName) {
    const meta = super.getProviderMetadata(providerName);
    if (!meta) return null;
    return {
      ...meta,
      availableTemplates: listSmsTemplates(),
    };
  }

  /**
   * 发送短信
   * @param {object} options
   * @param {string} options.to - 收件人手机号
   * @param {string} options.template - 已注册逻辑模板名（如 'SMS_LOGIN'）
   * @param {object} [options.data] - 模板变量数据（如 { code: '123456' }）
   * @param {string} [options.provider] - 指定提供商（可选，测试发送时使用）
   * @param {boolean} [options.wait=true] - 是否同步等待发送结果
   * @param {object} [options.meta] - 投递日志上下文 { scene?, userId? }
   */
  async send(options = {}) {
    const {
      to,
      template,
      data = {},
      provider: providerName,
      wait = true,
      meta = {},
    } = options;

    // 1. 校验基础参数
    if (!to) {
      throw new MessageError(
        MessageErrorCode.MISSING_RECIPIENT,
        '收件人手机号 (to) 是必需的'
      );
    }
    if (!template) {
      throw new MessageError(
        MessageErrorCode.MISSING_TEMPLATE,
        '短信模板 (template) 是必需的'
      );
    }

    // 2. 获取逻辑模板并校验必需参数
    const templateConfig = getSmsTemplate(template);
    if (!templateConfig) {
      throw new MessageError(
        MessageErrorCode.TEMPLATE_NOT_FOUND,
        `短信模板不存在: ${template}`,
        { template }
      );
    }

    const missingParams = (templateConfig.params || []).filter(
      (param) => data[param] === undefined || data[param] === null || data[param] === ''
    );
    if (missingParams.length > 0) {
      throw new MessageError(
        MessageErrorCode.MISSING_PARAMS,
        `短信模板 ${template} 缺少必要参数: ${missingParams.join(', ')}`,
        { template, missingParams }
      );
    }

    // 3. 解析并校验提供商配置
    const { provider, driver } = await this.resolveActiveProvider(providerName);

    // 4. 解析该提供商映射的真实模板 ID
    const templatesMap = provider.config.templates || {};
    const realTemplateId = templatesMap[template] || template;

    if (realTemplateId === template) {
      this.fastify.log.warn(
        `[短信] 提供商 ${provider.provider} 未配置模板 ${template} 的真实模板 ID，将使用逻辑名作为默认值`
      );
    }

    if (isDev) {
      this.fastify.log.debug(
        `[短信发送] 手机号: ${to}, 提供商: ${provider.provider}, 模板: ${template} (${realTemplateId})`
      );
    }

    // 5. 统一投递与日志记录（具体参数格式转换由各 Provider 驱动内部完成）
    return this.executeSend({
      provider,
      driver,
      payload: {
        to,
        templateId: realTemplateId,
        templateConfig,
        data,
      },
      logContext: {
        recipient: to,
        template,
        subject: null,
        scene: meta?.scene || null,
        userId: meta?.userId ?? null,
      },
      wait,
    });
  }
}
