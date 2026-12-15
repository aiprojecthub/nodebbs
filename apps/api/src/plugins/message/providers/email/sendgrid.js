/**
 * SendGrid 邮件提供商驱动
 * 使用 SendGrid REST API v3 发送邮件
 * https://www.twilio.com/docs/sendgrid/for-developers/sending-email/quickstart-nodejs
 */
import {
  BaseHttpEmailProvider,
  HTTP_EMAIL_REQUEST_TIMEOUT_MS,
  buildApiEmailConfigFields,
} from './httpBase.js';

const DEFAULT_ENDPOINT = 'https://api.sendgrid.com/v3/mail/send';

export class SendGridEmailProvider extends BaseHttpEmailProvider {
  static defaultEndpoint = DEFAULT_ENDPOINT;

  static metadata = {
    channel: 'email',
    provider: 'sendgrid',
    defaultDisplayName: 'SendGrid',
    description: 'Twilio SendGrid 云端事务邮件服务（REST API v3）',
    supportsTest: true,
    summaryFields: [
      { key: 'fromEmail', label: '发件人' },
      { key: 'apiEndpoint', label: 'API 端点' },
    ],
    configFields: buildApiEmailConfigFields({
      apiKeyPlaceholder: '输入 SendGrid API Key',
      defaultEndpoint: DEFAULT_ENDPOINT,
      endpointDescription: '默认官方端点，通常无需修改（使用区域节点或合规代理时可调整）',
    }),
  };

  async send(providerConfig, { to, subject, html, text }) {
    const { apiKey, fromEmail, fromName } = providerConfig;
    const endpoint = this.resolveEndpoint(providerConfig);

    // SendGrid v3 要求 content 中每项 value 必须为非空字符串，且 text/plain 须在 text/html 之前
    const content = [];
    if (text) content.push({ type: 'text/plain', value: String(text) });
    if (html) content.push({ type: 'text/html', value: String(html) });

    const from = { email: String(fromEmail).trim() };
    if (fromName && String(fromName).trim()) {
      from.name = String(fromName).trim();
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from,
        subject,
        content,
      }),
      signal: AbortSignal.timeout(HTTP_EMAIL_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`SendGrid 发送失败 (HTTP ${response.status}): ${errorText}`);
    }

    return { success: true, messageId: response.headers.get('x-message-id') || undefined };
  }
}
