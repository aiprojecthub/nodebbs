/**
 * HTTP API 邮件提供商公共基类（SendGrid / Resend 等 REST API 驱动复用）
 * 统一封装基础配置字段生成与外部端点 SSRF 校验，避免各 API 驱动重复样板代码。
 */
import { BaseMessageProvider } from '../base.js';
import { MessageError, MessageErrorCode } from '../../errors.js';
import { isValidExternalHttpUrl } from '../../../../utils/urlValidation.js';

export const HTTP_EMAIL_REQUEST_TIMEOUT_MS = 15_000;

/**
 * 构造标准 API 邮件提供商的配置字段列表
 */
export function buildApiEmailConfigFields({
  apiKeyPlaceholder,
  defaultEndpoint,
  endpointDescription = '默认官方端点，通常无需修改',
}) {
  return [
    {
      key: 'fromEmail',
      label: '发件人邮箱',
      type: 'email',
      required: true,
      placeholder: 'noreply@example.com',
    },
    {
      key: 'fromName',
      label: '发件人名称',
      type: 'text',
      required: false,
      placeholder: '如：我的站点',
    },
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'password',
      required: true,
      secret: true,
      placeholder: apiKeyPlaceholder,
    },
    {
      key: 'apiEndpoint',
      label: 'API 端点',
      type: 'text',
      required: false,
      defaultValue: defaultEndpoint,
      placeholder: defaultEndpoint,
      description: endpointDescription,
    },
  ];
}

export class BaseHttpEmailProvider extends BaseMessageProvider {
  static defaultEndpoint = '';

  resolveEndpoint(config) {
    return String(config?.apiEndpoint || this.constructor.defaultEndpoint || '').trim();
  }

  validateDraftConfig(config) {
    if (!config || typeof config !== 'object') return;
    const rawEndpoint = config.apiEndpoint;
    if (rawEndpoint !== undefined && rawEndpoint !== null && String(rawEndpoint).trim() !== '') {
      const endpoint = String(rawEndpoint).trim();
      if (!isValidExternalHttpUrl(endpoint)) {
        const meta = this.getMetadata();
        throw new MessageError(
          MessageErrorCode.INVALID_CONFIG,
          `${meta.defaultDisplayName || meta.provider} API 端点不是合法的外部 HTTP(S) 地址`,
          { provider: meta.provider }
        );
      }
    }
  }
}
