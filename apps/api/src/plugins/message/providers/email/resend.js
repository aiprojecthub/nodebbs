/**
 * Resend 邮件提供商驱动
 * 使用 Resend REST API 发送邮件
 * https://resend.com/docs/send-with-nodejs
 */
import {
  BaseHttpEmailProvider,
  HTTP_EMAIL_REQUEST_TIMEOUT_MS,
  buildApiEmailConfigFields,
} from './httpBase.js';
import { formatFromHeader } from './smtp.js';

const DEFAULT_ENDPOINT = 'https://api.resend.com/emails';

export class ResendEmailProvider extends BaseHttpEmailProvider {
  static defaultEndpoint = DEFAULT_ENDPOINT;

  static metadata = {
    channel: 'email',
    provider: 'resend',
    defaultDisplayName: 'Resend',
    description: '现代化开发者邮件平台 Resend（REST API）',
    supportsTest: true,
    summaryFields: [
      { key: 'fromEmail', label: '发件人' },
      { key: 'apiEndpoint', label: 'API 端点' },
    ],
    configFields: buildApiEmailConfigFields({
      apiKeyPlaceholder: '输入 Resend API Key (re_...)',
      defaultEndpoint: DEFAULT_ENDPOINT,
    }),
  };

  async send(providerConfig, { to, subject, html, text }) {
    const { apiKey, fromEmail, fromName } = providerConfig;
    const endpoint = this.resolveEndpoint(providerConfig);

    const payload = {
      from: formatFromHeader(fromEmail, fromName),
      to: [to],
      subject,
    };
    if (html) payload.html = html;
    if (text) payload.text = text;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(HTTP_EMAIL_REQUEST_TIMEOUT_MS),
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const msg = parsed?.message || rawText || `HTTP ${response.status}`;
      throw new Error(`Resend 发送失败 (HTTP ${response.status}): ${msg}`);
    }

    return { success: true, messageId: parsed?.id || undefined };
  }
}
