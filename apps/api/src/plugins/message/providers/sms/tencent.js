/**
 * 腾讯云短信提供商驱动
 * 使用腾讯云 SMS API 发送短信，按配置指纹缓存 SDK Client，参数以有序数组传递。
 * https://cloud.tencent.com/product/sms
 */
import { BaseMessageProvider } from '../base.js';

export class TencentSmsProvider extends BaseMessageProvider {
  static metadata = {
    channel: 'sms',
    provider: 'tencent',
    defaultDisplayName: '腾讯云短信',
    description: '腾讯云短信服务（SMS v20210111），需在腾讯云控制台申请签名、应用 ID 与正文模板 ID',
    supportsTest: true,
    templateIdLabel: 'TemplateId',
    templateIdPlaceholder: '例如: 1234567',
    summaryFields: [
      { key: 'signName', label: '短信签名' },
      { key: 'appId', label: '应用 ID' },
      { key: 'region', label: '地域' },
    ],
    configFields: [
      {
        key: 'signName',
        label: '短信签名',
        type: 'text',
        required: true,
        placeholder: '如：我的站点',
        description: '需在腾讯云短信控制台申请并审核通过',
      },
      {
        key: 'secretId',
        label: 'SecretId',
        type: 'text',
        required: true,
        placeholder: '腾讯云 SecretId',
      },
      {
        key: 'secretKey',
        label: 'SecretKey',
        type: 'password',
        required: true,
        secret: true,
        placeholder: '腾讯云 SecretKey',
      },
      {
        key: 'appId',
        label: '应用 ID (SmsSdkAppId)',
        type: 'text',
        required: true,
        placeholder: '短信应用 SDK AppID',
      },
      {
        key: 'region',
        label: '地域',
        type: 'text',
        required: false,
        defaultValue: 'ap-guangzhou',
        placeholder: 'ap-guangzhou',
      },
      {
        key: 'templates',
        label: '模板映射',
        type: 'templates',
        required: false,
        description: '将系统逻辑模板映射到腾讯云控制台申请的真实 TemplateId',
      },
    ],
  };

  /**
   * 构造腾讯云短信模板参数（有序字符串数组）
   */
  formatTemplateParams(templateConfig, data) {
    return (templateConfig.params || []).map((param) => String(data?.[param] ?? ''));
  }

  async getClient(providerConfig) {
    const { secretId, secretKey } = providerConfig;
    const region = String(providerConfig.region || '').trim() || 'ap-guangzhou';
    const hash = this.getConfigHash({ secretId, secretKey, region });

    if (this.clientCache.has(hash)) {
      return this.clientCache.get(hash);
    }

    this.clientCache.clear();

    const tencentcloud = await import('tencentcloud-sdk-nodejs');
    const SmsClient = tencentcloud.sms.v20210111.Client;

    const client = new SmsClient({
      credential: {
        secretId,
        secretKey,
      },
      region,
      profile: {
        httpProfile: {
          endpoint: 'sms.tencentcloudapi.com',
          reqTimeout: 15,
        },
      },
    });

    this.clientCache.set(hash, client);
    return client;
  }

  async send(providerConfig, { to, templateId, templateConfig, data }) {
    const { appId, signName } = providerConfig;
    const client = await this.getClient(providerConfig);

    // 腾讯云要求带国际区号（E.164），未带 '+' 时默认补 +86
    const formattedPhone = String(to).startsWith('+') ? String(to) : `+86${to}`;

    const response = await client.SendSms({
      PhoneNumberSet: [formattedPhone],
      SmsSdkAppId: String(appId),
      SignName: signName,
      TemplateId: String(templateId),
      TemplateParamSet: this.formatTemplateParams(templateConfig, data),
    });

    const status = response.SendStatusSet?.[0];
    if (status?.Code !== 'Ok') {
      const errorMsg = status?.Message || status?.Code || '未知错误';
      throw new Error(`腾讯云短信发送失败: ${errorMsg}`);
    }

    return {
      success: true,
      messageId: status?.SerialNo || response.RequestId,
    };
  }
}
