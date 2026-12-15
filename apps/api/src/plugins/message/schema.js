/**
 * 消息服务数据库 Schema
 * 1. message_providers：统一管理 Email / SMS 等渠道的提供商配置（敏感字段经 AES-256-GCM 静态加密）
 * 2. message_logs：消息投递日志（收件人脱敏，用于排查投递故障、统计耗时与审计）
 */
import {
  integer,
  pgTable,
  varchar,
  text,
  boolean,
  index,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { $id, $createdAt, $defaults } from '../../db/columns.js';

// ============ Message Providers (消息提供商) ============
export const messageProviders = pgTable(
  'message_providers',
  {
    ...$defaults,
    // 渠道类型：'email' | 'sms'
    channel: varchar('channel', { length: 20 }).notNull(),
    // 提供商标识：'smtp', 'sendgrid', 'resend', 'aliyun', 'tencent'
    provider: varchar('provider', { length: 50 }).notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    // 通用配置 JSON（敏感字段经 secretCrypto 加密，格式 enc:v1:...）
    config: text('config'),
    displayName: varchar('display_name', { length: 100 }),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    unique('message_providers_channel_provider').on(table.channel, table.provider),
    uniqueIndex('message_providers_channel_enabled_uidx')
      .on(table.channel)
      .where(sql`${table.isEnabled} = true`),
    index('message_providers_channel_idx').on(table.channel),
    index('message_providers_is_enabled_idx').on(table.isEnabled),
    index('message_providers_display_order_idx').on(table.displayOrder),
  ]
);

// ============ Message Logs (消息投递日志) ============
export const messageLogs = pgTable(
  'message_logs',
  {
    id: $id,
    createdAt: $createdAt,
    // 渠道类型：'email' | 'sms'
    channel: varchar('channel', { length: 20 }).notNull(),
    // 实际使用的提供商标识
    provider: varchar('provider', { length: 50 }).notNull(),
    // 逻辑模板名（自定义内容可为空）
    template: varchar('template', { length: 100 }),
    // 脱敏后的收件人（如 a***@example.com / 138****8000）
    recipient: varchar('recipient', { length: 255 }).notNull(),
    // 主题摘要（仅邮件等有主题渠道，绝不记录验证码明文）
    subject: varchar('subject', { length: 255 }),
    // 发送状态：'sent' | 'failed'
    status: varchar('status', { length: 20 }).notNull(),
    // 上游返回的消息 ID（MessageId / BizId / SerialNo）
    messageId: varchar('message_id', { length: 255 }),
    // 标准化错误码（MessageErrorCode）
    errorCode: varchar('error_code', { length: 64 }),
    // 失败详情（截断保存）
    errorMessage: text('error_message'),
    // 投递耗时（毫秒）
    durationMs: integer('duration_ms'),
    // 业务场景标识（如 'email_login' / 'admin_test'）
    scene: varchar('scene', { length: 50 }),
    // 关联用户 ID（可选，不加外键避免删除用户阻断）
    userId: integer('user_id'),
  },
  (table) => [
    index('message_logs_channel_idx').on(table.channel),
    index('message_logs_provider_idx').on(table.provider),
    index('message_logs_status_idx').on(table.status),
    index('message_logs_created_at_idx').on(table.createdAt),
    index('message_logs_channel_status_created_idx').on(
      table.channel,
      table.status,
      table.createdAt
    ),
  ]
);
