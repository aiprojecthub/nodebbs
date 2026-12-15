/**
 * 阿里云短信提供商驱动
 * 使用阿里云 SMS API 发送短信，按配置指纹缓存 SDK Client，参数以键值对象传递。
 * https://help.aliyun.com/product/44282.html
 */
import { BaseMessageProvider } from '../base.js';

export class AliyunSmsProvider extends BaseMessageProvider {
  static metadata = {
    channel: 'sms',
    provider: 'aliyun',
    defaultDisplayName: '阿里云短信',
    description: '阿里云短信服务（Dysmsapi），需在阿里云控制台申请签名与模板代码',
    supportsTest: true,
    templateIdLabel: 'TemplateCode',
    templateIdPlaceholder: '例如: SMS_987654321',
    summaryFields: [
      { key: 'signName', label: '短信签名' },
      { key: 'region', label: '地域' },
    ],
    configFields: [
      {
        key: 'signName',
        label: '短信签名',
        type: 'text',
        required: true,
        placeholder: '如：我的站点',
        description: '需在阿里云短信控制台申请并审核通过',
      },
      {
        key: 'accessKeyId',
        label: 'AccessKey ID',
        type: 'text',
        required: true,
        placeholder: '阿里云 AccessKey ID',
      },
      {
        key: 'accessKeySecret',
        label: 'AccessKey Secret',
        type: 'password',
        required: true,
        secret: true,
        placeholder: '阿里云 AccessKey Secret',
      },
      {
        key: 'region',
        label: '地域',
        type: 'text',
        required: false,
        defaultValue: 'cn-hangzhou',
        placeholder: 'cn-hangzhou',
      },
      {
        key: 'templates',
        label: '模板映射',
        type: 'templates',
        required: false,
        description: '将系统逻辑模板映射到阿里云控制台申请的真实 TemplateCode',
      },
    ],
  };

  /**
   * 构造阿里云短信模板参数（键值对象格式）
   */
  formatTemplateParams(templateConfig, data) {
    const params = {};
    for (const param of templateConfig.params || []) {
      if (data?.[param] !== undefined && data?.[param] !== null) {
        params[param] = String(data[param]);
      }
    }
    return params;
  }

  async getClient(providerConfig) {
    const { accessKeyId, accessKeySecret } = providerConfig;
    const region = String(providerConfig.region || '').trim() || 'cn-hangzhou';
    const hash = this.getConfigHash({ accessKeyId, accessKeySecret, region });

    if (this.clientCache.has(hash)) {
      return this.clientCache.get(hash);
    }

    this.clientCache.clear();

    const { default: Dysmsapi20170525 } = await import('@alicloud/dysmsapi20170525');
    const { default: OpenApi } = await import('@alicloud/openapi-client');

    const openApiConfig = new OpenApi.Config({
      accessKeyId,
      accessKeySecret,
      endpoint: 'dysmsapi.aliyuncs.com',
      regionId: region,
    });

    const ClientCtor = Dysmsapi20170525.default || Dysmsapi20170525;
    const client = new ClientCtor(openApiConfig);
    const entry = { client, Dysmsapi20170525 };

    this.clientCache.set(hash, entry);
    return entry;
  }

  async send(providerConfig, { to, templateId, templateConfig, data }) {
    const { signName } = providerConfig;
    const { client, Dysmsapi20170525 } = await this.getClient(providerConfig);

    const templateParams = this.formatTemplateParams(templateConfig, data);
    const request = new Dysmsapi20170525.SendSmsRequest({
      phoneNumbers: to,
      signName,
      templateCode: templateId,
      templateParam: JSON.stringify(templateParams),
    });

    const response = await client.sendSms(request);

    if (response.body?.code !== 'OK') {
      throw new Error(`阿里云短信发送失败: ${response.body?.message || response.body?.code || '未知错误'}`);
    }

    return { success: true, messageId: response.body?.bizId };
  }
}
