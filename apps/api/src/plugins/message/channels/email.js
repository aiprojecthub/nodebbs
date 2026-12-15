/**
 * Email 渠道实现
 * 负责邮件模板渲染、站点上下文注入与提供商驱动调度。
 */
import { BaseChannel } from './base.js';
import {
  getEmailProviderClass,
  registerEmailProvider,
} from '../providers/email/index.js';
import {
  getEmailTemplate,
  registerEmailTemplate,
} from '../templates/email/index.js';
import { isDev } from '../../../config/env.js';
import { MessageError, MessageErrorCode } from '../errors.js';

export class EmailChannel extends BaseChannel {
  constructor(fastify) {
    super(fastify, 'email', '邮件');
  }

  resolveProviderClass(providerName) {
    return getEmailProviderClass(providerName);
  }

  registerProvider(providerName, ProviderClass) {
    registerEmailProvider(providerName, ProviderClass);
    this.driverInstances.delete(providerName);
  }

  registerTemplate(templateName, renderFn) {
    registerEmailTemplate(templateName, renderFn);
  }

  /**
   * 读取邮件模板所需的站点上下文（名称与访问地址），读取失败时静默回退默认值
   * @returns {Promise<{ siteName: string, siteUrl: string }>}
   */
  async getSiteContext() {
    let siteName = 'NodeBBS';
    let siteUrl = '';
    if (this.fastify.settings) {
      try {
        const [nameVal, urlVal] = await Promise.all([
          this.fastify.settings.get('site_name', 'NodeBBS'),
          this.fastify.settings.get('site_url', ''),
        ]);
        if (nameVal) siteName = String(nameVal);
        if (urlVal) siteUrl = String(urlVal);
      } catch {
        // 读取站点设置失败时静默回退默认值，不阻塞邮件发送
      }
    }
    return { siteName, siteUrl };
  }

  /**
   * 发送邮件
   * @param {object} options
   * @param {string} options.to - 收件人邮箱
   * @param {string} [options.subject] - 邮件主题
   * @param {string} [options.html] - HTML 内容
   * @param {string} [options.text] - 纯文本内容
   * @param {string} [options.template] - 已注册模板名
   * @param {object} [options.data] - 模板数据
   * @param {string} [options.provider] - 指定提供商（可选，测试发送时使用）
   * @param {boolean} [options.wait=true] - 是否同步等待发送结果
   * @param {object} [options.meta] - 投递日志上下文 { scene?, userId? }
   */
  async send(options = {}) {
    const {
      to,
      subject,
      html,
      text,
      template,
      data,
      provider: providerName,
      wait = true,
      meta = {},
    } = options;

    // 1. 校验收件人
    if (!to) {
      throw new MessageError(
        MessageErrorCode.MISSING_RECIPIENT,
        '收件人地址 (to) 是必需的'
      );
    }

    // 2. 渲染模板内容
    let finalSubject = subject;
    let finalHtml = html;
    let finalText = text;

    if (template) {
      const siteContext = await this.getSiteContext();
      const templateData = {
        identifier: to,
        ...siteContext,
        ...(data || {}),
      };
      const rendered = getEmailTemplate(template, templateData);
      finalSubject = finalSubject || rendered.subject;
      finalHtml = finalHtml || rendered.html;
      finalText = finalText || rendered.text;
    }

    if (!finalSubject) {
      throw new MessageError(
        MessageErrorCode.MISSING_SUBJECT,
        '邮件主题 (subject) 是必需的'
      );
    }
    if (!finalHtml && !finalText) {
      throw new MessageError(
        MessageErrorCode.MISSING_CONTENT,
        '邮件内容 (html 或 text) 是必需的'
      );
    }

    // 3. 解析并校验提供商配置
    const { provider, driver } = await this.resolveActiveProvider(providerName);

    if (isDev) {
      this.fastify.log.debug(
        `[邮件发送] 收件人: ${to}, 提供商: ${provider.provider}, 模板: ${template || '自定义'}`
      );
    }

    // 4. 统一投递与日志记录
    return this.executeSend({
      provider,
      driver,
      payload: {
        to,
        subject: finalSubject,
        html: finalHtml,
        text: finalText,
      },
      logContext: {
        recipient: to,
        template: template || null,
        subject: finalSubject,
        scene: meta?.scene || null,
        userId: meta?.userId ?? null,
      },
      wait,
    });
  }
}
