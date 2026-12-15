/**
 * SMTP 邮件提供商驱动
 * 使用 nodemailer 连接池发送邮件，支持连接复用与超时控制。
 */
import nodemailer from 'nodemailer';
import { BaseMessageProvider } from '../base.js';
import { MessageError, MessageErrorCode } from '../../errors.js';

const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 20_000;

export const SMTP_CONFIG_FIELDS = [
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
    key: 'smtpHost',
    label: 'SMTP 主机',
    type: 'text',
    required: true,
    placeholder: 'smtp.example.com',
  },
  {
    key: 'smtpPort',
    label: 'SMTP 端口',
    type: 'number',
    required: true,
    defaultValue: 465,
    placeholder: '465（SSL）或 587（STARTTLS）',
  },
  {
    key: 'smtpSecure',
    label: '使用 SSL/TLS',
    type: 'boolean',
    required: false,
    defaultValue: true,
    description: '465 端口（隐式 TLS）开启，587 端口（STARTTLS）关闭',
  },
  {
    key: 'smtpUser',
    label: 'SMTP 用户名',
    type: 'text',
    required: true,
    placeholder: '用户名或邮箱地址',
  },
  {
    key: 'smtpPassword',
    label: 'SMTP 密码 / 授权码',
    type: 'password',
    required: true,
    secret: true,
    placeholder: '输入 SMTP 密码或授权码',
  },
];

/**
 * 格式化发件人地址（安全处理空名称与引号转义）
 */
export function formatFromHeader(fromEmail, fromName) {
  const email = String(fromEmail || '').trim();
  const name = String(fromName || '').trim();
  if (!name) return email;
  const escapedName = name.replace(/["\\\r\n]/g, '');
  return `"${escapedName}" <${email}>`;
}

export class SmtpEmailProvider extends BaseMessageProvider {
  static metadata = {
    channel: 'email',
    provider: 'smtp',
    defaultDisplayName: 'SMTP',
    description: '标准 SMTP 协议发信，兼容常见企业邮箱、Gmail、QQ/163 邮箱与自建邮局',
    supportsTest: true,
    summaryFields: [
      { key: 'fromEmail', label: '发件人' },
      { key: 'smtpHost', label: 'SMTP 主机' },
      { key: 'smtpPort', label: '端口' },
    ],
    configFields: SMTP_CONFIG_FIELDS,
  };

  validateDraftConfig(config) {
    if (
      config &&
      config.smtpPort !== undefined &&
      config.smtpPort !== null &&
      config.smtpPort !== ''
    ) {
      const port = Number(config.smtpPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new MessageError(
          MessageErrorCode.INVALID_CONFIG,
          'SMTP 端口必须为 1 - 65535 之间的整数',
          { provider: this.getMetadata().provider }
        );
      }
    }
  }

  getTransporter(config) {
    const hash = this.getConfigHash({
      smtpHost: config.smtpHost,
      smtpPort: Number(config.smtpPort),
      smtpSecure: Boolean(config.smtpSecure),
      smtpUser: config.smtpUser,
      smtpPassword: config.smtpPassword,
    });

    if (this.clientCache.has(hash)) {
      return this.clientCache.get(hash);
    }

    // 同一驱动只保留当前最新配置的连接池，防止配置切换泄漏旧连接
    for (const oldTransporter of this.clientCache.values()) {
      try {
        oldTransporter.close?.();
      } catch {
        // 忽略关闭异常
      }
    }
    this.clientCache.clear();

    const transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: String(config.smtpHost).trim(),
      port: Number(config.smtpPort),
      secure: Boolean(config.smtpSecure),
      auth: {
        user: config.smtpUser,
        pass: config.smtpPassword,
      },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    });

    this.clientCache.set(hash, transporter);
    return transporter;
  }

  async send(providerConfig, { to, subject, html, text }) {
    const transporter = this.getTransporter(providerConfig);

    const info = await transporter.sendMail({
      from: formatFromHeader(providerConfig.fromEmail, providerConfig.fromName),
      to,
      subject,
      text: text || undefined,
      html: html || undefined,
    });

    return { success: true, messageId: info.messageId };
  }

  async destroy() {
    for (const transporter of this.clientCache.values()) {
      try {
        transporter.close?.();
      } catch {
        // 忽略关闭异常
      }
    }
    this.clientCache.clear();
  }
}

/**
 * 阿里云邮件推送（DirectMail SMTP 模式）
 */
export class AliyunEmailProvider extends SmtpEmailProvider {
  static metadata = {
    ...SmtpEmailProvider.metadata,
    provider: 'aliyun',
    defaultDisplayName: '阿里云邮件推送',
    description: '阿里云 DirectMail 邮件推送服务（SMTP 协议接入）',
    configFields: SMTP_CONFIG_FIELDS.map((field) => {
      if (field.key === 'smtpHost') {
        return { ...field, defaultValue: 'smtpdm.aliyun.com', placeholder: 'smtpdm.aliyun.com' };
      }
      return field;
    }),
  };
}
