import {
  pgTable,
  varchar,
  text,
  timestamp,
  boolean,
  index,
  unique,
  uniqueIndex,
  integer,
  bigint,
  jsonb,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { $createdAt, $defaults } from './columns.js';

// ============ Users (用户) ============
export const users = pgTable(
  'users',
  {
    ...$defaults,
    username: varchar('username', { length: 50 }).notNull().unique(),
    email: varchar('email', { length: 255 }).unique(),
    passwordHash: varchar('password_hash', { length: 255 }), // 可选，OAuth 用户可能没有密码
    phone: varchar('phone', { length: 20 }).unique(),
    isPhoneVerified: boolean('is_phone_verified').notNull().default(false),
    name: varchar('name', { length: 255 }),
    bio: text('bio'),
    avatar: varchar('avatar', { length: 500 }),
    role: varchar('role', { length: 20 }).notNull().default('user'), // user (用户), admin (管理员)
    isBanned: boolean('is_banned').notNull().default(false),
    bannedUntil: timestamp('banned_until', { withTimezone: true }), // 封禁到期时间（null=永久）
    bannedReason: text('banned_reason'), // 封禁原因
    bannedBy: integer('banned_by'), // 封禁操作者 ID
    isEmailVerified: boolean('is_email_verified').notNull().default(false),
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedAt: timestamp('deleted_at'),
    lastSeenAt: timestamp('last_seen_at'),
    // @deprecated 已迁移至 extensions/conversations 的 user_conversation_preferences（Expand → Backfill → Contract 过渡保留）
    messagePermission: varchar('message_permission', { length: 20 })
      .notNull()
      .default('everyone'), // 'everyone' | 'existing_only' | 'disabled'
    contentVisibility: varchar('content_visibility', { length: 20 })
      .notNull()
      .default('everyone'), // 'everyone' (所有人), 'authenticated' (登录用户), 'private' (仅自己)
    // IP 记录
    registrationIp: varchar('registration_ip', { length: 45 }),
    lastLoginIp: varchar('last_login_ip', { length: 45 }),
    // 用户名修改相关字段
    usernameChangedAt: timestamp('username_changed_at'),
    usernameChangeCount: integer('username_change_count').notNull().default(0),
    // 账号注销相关字段
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }), // 用户自助注销请求时间
    deletionReason: text('deletion_reason'), // 注销原因（可选）
  },
  (table) => [
    index('users_email_idx').on(table.email),
    index('users_username_idx').on(table.username),
    index('users_phone_idx').on(table.phone),
  ]
);

export const usersRelations = relations(users, ({ one, many }) => ({
  // 论坛内容关联（topics/posts/likes/bookmarks）已随论坛 schema 迁出；
  // 反向关系由 modules/forum/db/schema.js 中的 topicsRelations.user 等承载。
  notificationsReceived: many(notifications, { relationName: 'notificationReceiver' }),
  notificationsSent: many(notifications, { relationName: 'notificationSender' }),
  accounts: many(accounts),
  sessions: many(sessions),
  verifications: many(verifications),
  files: many(files),
}));


// ============ Notifications (通知) ============
export const notifications = pgTable(
  'notifications',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 30 })
      .notNull()
      .default('system'), // interaction | social | reward | system
    type: varchar('type', { length: 50 }).notNull(),
    triggeredByUserId: integer('triggered_by_user_id').references(
      () => users.id,
      { onDelete: 'set null' }
    ),
    targetType: varchar('target_type', { length: 30 }),
    targetId: integer('target_id'),
    actionUrl: varchar('action_url', { length: 500 }),
    message: text('message').notNull(),
    metadata: jsonb('metadata'),
    dedupeKey: varchar('dedupe_key', { length: 120 }),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    // @deprecated 历史兼容列，Expand -> Backfill -> Contract 流程下将在下一大版本移除
    topicId: integer('topic_id'),
    postId: integer('post_id'),
  },
  (table) => [
    index('notifications_user_created_id_idx').on(
      table.userId,
      table.createdAt.desc(),
      table.id.desc()
    ),
    index('notifications_user_category_created_idx').on(
      table.userId,
      table.category,
      table.createdAt.desc(),
      table.id.desc()
    ),
    index('notifications_user_unread_idx')
      .on(table.userId)
      .where(sql`${table.isRead} = false`),
    uniqueIndex('notifications_user_dedupe_idx')
      .on(table.userId, table.dedupeKey)
      .where(sql`${table.dedupeKey} IS NOT NULL`),
    index('notifications_cleanup_idx')
      .on(table.createdAt)
      .where(sql`${table.isRead} = true`),
    index('notifications_triggered_by_user_idx')
      .on(table.triggeredByUserId)
      .where(sql`${table.triggeredByUserId} IS NOT NULL`),
  ]
);

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
    relationName: 'notificationReceiver',
  }),
  triggeredByUser: one(users, {
    fields: [notifications.triggeredByUserId],
    references: [users.id],
    relationName: 'notificationSender',
  }),
}));

// ============ Report Cases (举报案件聚合表) ============
export const reportCases = pgTable(
  'report_cases',
  {
    ...$defaults,
    reportType: varchar('report_type', { length: 50 }).notNull(), // 目标类型（如 user / topic / post / message / conversation）
    targetId: integer('target_id').notNull(), // 被举报对象 ID
    targetUserId: integer('target_user_id').references(() => users.id, {
      onDelete: 'set null',
    }), // 被举报主体用户 ID（便于累犯统计与用户处罚）
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | resolved | dismissed
    reportCount: integer('report_count').notNull().default(1), // 聚合举报人次
    priority: integer('priority').notNull().default(0), // 优先级分（按 desc 排序）
    maxSeverity: varchar('max_severity', { length: 20 }).notNull().default('low'), // low | medium | high | critical
    reasonSummary: jsonb('reason_summary').notNull().default({}), // 各 reasonCategory 计数汇总
    targetSnapshot: jsonb('target_snapshot'), // 建案时固化的标准目标取证快照
    latestReportedAt: timestamp('latest_reported_at', { withTimezone: true })
      .notNull()
      .defaultNow(), // 最近一次追加举报时间
    resolvedBy: integer('resolved_by').references(() => users.id, {
      onDelete: 'set null',
    }), // 处理人
    resolvedAt: timestamp('resolved_at', { withTimezone: true }), // 处理时间
    resolutionActions: jsonb('resolution_actions'), // 执行过的处置动作及结果记录
    resolverNote: text('resolver_note'), // 内部审计备注（不直接展示给用户）
    reopenedCount: integer('reopened_count').notNull().default(0), // 重开次数
  },
  (table) => [
    uniqueIndex('report_cases_active_target_uidx')
      .on(table.reportType, table.targetId)
      .where(sql`${table.status} = 'pending'`),
    index('report_cases_status_priority_idx').on(
      table.status,
      table.priority.desc(),
      table.latestReportedAt.desc()
    ),
    index('report_cases_target_idx').on(table.reportType, table.targetId),
    index('report_cases_target_user_idx').on(table.targetUserId),
    index('report_cases_type_status_idx').on(table.reportType, table.status),
  ]
);

export const reportCasesRelations = relations(reportCases, ({ one, many }) => ({
  targetUser: one(users, {
    fields: [reportCases.targetUserId],
    references: [users.id],
    relationName: 'reportedTargetUser',
  }),
  resolver: one(users, {
    fields: [reportCases.resolvedBy],
    references: [users.id],
    relationName: 'reportCaseResolver',
  }),
  reports: many(reports),
}));

// ============ Reports (举报明细表) ============
export const reports = pgTable(
  'reports',
  {
    ...$defaults,
    caseId: integer('case_id')
      .notNull()
      .references(() => reportCases.id, { onDelete: 'cascade' }), // 所属聚合案件
    reportType: varchar('report_type', { length: 50 }).notNull(),
    targetId: integer('target_id').notNull(),
    reporterId: integer('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }), // 举报人
    reasonCategory: varchar('reason_category', { length: 50 })
      .notNull()
      .default('other'), // 结构化原因分类 key
    reason: text('reason').notNull(), // 举报详细说明
    evidenceSnapshot: jsonb('evidence_snapshot'), // 可选：按举报人视角独立固化的证据快照（如站内信前后文）
  },
  (table) => [
    uniqueIndex('reports_case_reporter_uidx').on(table.caseId, table.reporterId),
    index('reports_case_idx').on(table.caseId),
    index('reports_target_reporter_idx').on(
      table.reportType,
      table.targetId,
      table.reporterId
    ),
    index('reports_reporter_idx').on(table.reporterId),
  ]
);

export const reportsRelations = relations(reports, ({ one }) => ({
  reportCase: one(reportCases, {
    fields: [reports.caseId],
    references: [reportCases.id],
  }),
  reporter: one(users, {
    fields: [reports.reporterId],
    references: [users.id],
    relationName: 'reporter',
  }),
}));

// ============ Operation Logs (操作日志) ============
export const oplogs = pgTable(
  'oplogs',
  {
    ...$defaults,
    // action 值: approve, reject, ban, unban, username_change, email_bind, phone_bind,
    //            email_change, phone_change, request_deletion, restore, anonymize,
    //            edit_resubmit, resubmit
    action: varchar('action', { length: 50 }).notNull(),
    targetType: varchar('target_type', { length: 20 }).notNull(), // 'topic' (话题), 'post' (帖子), 'user' (用户)
    targetId: integer('target_id').notNull(), // 目标对象的ID
    moderatorId: integer('moderator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }), // 执行操作的管理员/用户
    reason: text('reason'), // 操作原因/备注
    previousStatus: varchar('previous_status', { length: 20 }), // 操作前的状态
    newStatus: varchar('new_status', { length: 20 }), // 操作后的状态
    metadata: text('metadata'), // 额外的元数据（JSON格式）
    ip: varchar('ip', { length: 45 }), // 操作者 IP
    targetLabel: varchar('target_label', { length: 255 }), // 目标快照（话题标题/用户名等）
  },
  (table) => [
    index('oplogs_action_idx').on(table.action),
    index('oplogs_target_type_idx').on(table.targetType),
    index('oplogs_target_id_idx').on(table.targetId),
    index('oplogs_moderator_idx').on(table.moderatorId),
    index('oplogs_created_at_idx').on(table.createdAt),
  ]
);

export const oplogsRelations = relations(oplogs, ({ one }) => ({
  moderator: one(users, {
    fields: [oplogs.moderatorId],
    references: [users.id],
    relationName: 'moderator',
  }),
}));

// ============ System Settings (系统配置) ============
export const systemSettings = pgTable(
  'system_settings',
  {
    ...$defaults,
    key: varchar('key', { length: 100 }).notNull().unique(),
    value: text('value').notNull(),
    valueType: varchar('value_type', { length: 20 }).notNull(), // 'string', 'boolean', 'number'
    description: text('description'),
    updatedBy: integer('updated_by').references(() => users.id),
  },
  (table) => [index('system_settings_key_idx').on(table.key)]
);

export const systemSettingsRelations = relations(systemSettings, ({ one }) => ({
  updater: one(users, {
    fields: [systemSettings.updatedBy],
    references: [users.id],
  }),
}));

// ============ OAuth Accounts (第三方账号关联) ============
export const accounts = pgTable(
  'accounts',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 50 }).notNull(), // 身份域标识：'github', 'google', 'apple', 'wechat' 或自定义 OIDC slug
    providerAccountId: varchar('provider_account_id', {
      length: 255,
    }).notNull(), // OAuth 提供商的用户 ID
    channel: varchar('channel', { length: 50 }), // 最近一次登录/关联的具体授权通道（如 wechat_open / wechat_mp）
    providerDisplayName: varchar('provider_display_name', { length: 255 }), // 第三方账号展示标识快照（如 @octocat / 邮箱 / 昵称）
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    expiresAt: timestamp('expires_at'),
    tokenType: varchar('token_type', { length: 50 }),
    scope: text('scope'),
    idToken: text('id_token'),
  },
  (table) => [
    index('accounts_user_id_idx').on(table.userId),
    index('accounts_provider_idx').on(table.provider),
    unique('accounts_provider_account_unique').on(
      table.provider,
      table.providerAccountId
    ),
    // 同一用户在同一平台只能绑一个账号。应用层已有检查，但那是先读后写，
    // 并发关联会插进两行，进而让解绑时的「剩余登录方式」算错
    unique('accounts_user_provider_unique').on(table.userId, table.provider),
  ]
);

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
}));

// ============ Sessions (会话管理) ============
export const sessions = pgTable(
  'sessions',
  {
    ...$defaults,
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: varchar('token', { length: 255 }).notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: text('user_agent'),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_token_idx').on(table.token),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ]
);

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

// ============ OAuth Providers (OAuth 提供商) ============
export const oauthProviders = pgTable(
  'oauth_providers',
  {
    ...$defaults,
    provider: varchar('provider', { length: 50 }).notNull().unique(), // 实例唯一标识（slug），如 'github' 或自定义 'company-sso'
    type: varchar('type', { length: 50 }).notNull().default('custom'), // 驱动类型：'github' | 'google' | 'apple' | 'wechat_*' | 'oidc' | 'oauth2'
    isBuiltin: boolean('is_builtin').notNull().default(true), // 内置平台不可删除，自定义 OIDC/OAuth2 可增删
    isEnabled: boolean('is_enabled').notNull().default(false),
    clientId: varchar('client_id', { length: 255 }),
    clientSecret: text('client_secret'), // AES-256-GCM 密文存储（前缀 enc:v1:...）
    callbackUrl: varchar('callback_url', { length: 500 }),
    scope: text('scope'), // 权限范围的 JSON 数组
    additionalConfig: text('additional_config'), // 提供商特定配置的 JSON
    displayName: varchar('display_name', { length: 100 }),
    iconUrl: varchar('icon_url', { length: 500 }), // 自定义平台图标 URL（可选）
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('oauth_providers_provider_idx').on(table.provider),
    index('oauth_providers_is_enabled_idx').on(table.isEnabled),
    index('oauth_providers_display_order_idx').on(table.displayOrder),
  ]
);

export const oauthProvidersRelations = relations(oauthProviders, () => ({}));

// ============ Email Providers (邮件服务提供商) ============
export const emailProviders = pgTable(
  'email_providers',
  {
    ...$defaults,
    provider: varchar('provider', { length: 50 }).notNull().unique(), // 'smtp', 'sendgrid', 'resend', 'aliyun'
    isEnabled: boolean('is_enabled').notNull().default(false),
    // SMTP 通用配置
    smtpHost: varchar('smtp_host', { length: 255 }),
    smtpPort: integer('smtp_port'),
    smtpSecure: boolean('smtp_secure').default(true), // 是否使用 TLS/SSL
    smtpUser: varchar('smtp_user', { length: 255 }),
    smtpPassword: text('smtp_password'), // 加密存储
    // 发件人信息
    fromEmail: varchar('from_email', { length: 255 }),
    fromName: varchar('from_name', { length: 255 }),
    // API 配置（用于 SendGrid、Resend 等）
    apiKey: text('api_key'), // 加密存储
    apiEndpoint: varchar('api_endpoint', { length: 500 }),
    // 其他配置
    additionalConfig: text('additional_config'), // 提供商特定配置的 JSON
    displayName: varchar('display_name', { length: 100 }),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [
    index('email_providers_provider_idx').on(table.provider),
    index('email_providers_is_enabled_idx').on(table.isEnabled),
    index('email_providers_display_order_idx').on(table.displayOrder),
  ]
);

export const emailProvidersRelations = relations(emailProviders, () => ({}));

// ============ CAPTCHA Providers (人机验证提供商) ============
export const captchaProviders = pgTable(
  'captcha_providers',
  {
    ...$defaults,
    // === 核心字段（可索引、可查询）===
    provider: varchar('provider', { length: 50 }).notNull().unique(), // 'recaptcha', 'hcaptcha', 'turnstile'
    isEnabled: boolean('is_enabled').notNull().default(false),
    displayName: varchar('display_name', { length: 100 }),
    displayOrder: integer('display_order').notNull().default(0),
    // === 灵活配置（JSON 存储）===
    config: text('config'), // { siteKey, secretKey, verifyEndpoint, scoreThreshold, mode, ... }
    enabledScenes: text('enabled_scenes'), // { "register": true, "login": false, ... }
  },
  (table) => [
    index('captcha_providers_provider_idx').on(table.provider),
    index('captcha_providers_is_enabled_idx').on(table.isEnabled),
  ]
);

export const captchaProvidersRelations = relations(captchaProviders, () => ({}));

// ============ Verifications (验证码) ============
export const verifications = pgTable(
  'verifications',
  {
    ...$defaults,
    identifier: varchar('identifier', { length: 255 }).notNull(), // 邮箱、手机号等标识符
    value: varchar('value', { length: 255 }).notNull(), // 验证码或 token
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    type: varchar('type', { length: 50 }).notNull(), // 'email_verification' (邮箱验证), 'password_reset' (密码重置), '2fa' (双因素认证) 等
    attempts: integer('attempts').notNull().default(0), // 验证失败尝试次数
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }), // 可选，关联用户
  },
  (table) => [
    index('verifications_identifier_idx').on(table.identifier),
    index('verifications_value_idx').on(table.value),
    index('verifications_type_idx').on(table.type),
    index('verifications_user_id_idx').on(table.userId),
    index('verifications_expires_at_idx').on(table.expiresAt),
    // 组合索引：快速查找特定类型和标识符的验证码
    index('verifications_type_identifier_idx').on(table.type, table.identifier),
  ]
);

export const verificationsRelations = relations(verifications, ({ one }) => ({
  user: one(users, {
    fields: [verifications.userId],
    references: [users.id],
  }),
}));

// ============ Files (文件管理) ============
export const files = pgTable(
  'files',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    // 文件信息
    filename: varchar('filename', { length: 255 }).notNull(), // UUID.ext
    storageKey: varchar('storage_key', { length: 500 }).notNull(), // 存储商内完整对象 Key（如 topics/uuid.jpg 或 prefix/topics/uuid.jpg）
    originalName: varchar('original_name', { length: 255 }), // 原始文件名
    url: varchar('url', { length: 500 }).notNull(), // 访问路径（冗余快照，便于前端直接引用）
    category: varchar('category', { length: 50 }).notNull(), // avatars/topics/assets/attachments 等
    visibility: varchar('visibility', { length: 20 }).notNull().default('public'), // 'public' | 'private'
    mimetype: varchar('mimetype', { length: 100 }).notNull(),
    size: bigint('size', { mode: 'number' }).notNull(), // 字节

    // 图片属性（独立字段，查询频繁）
    width: integer('width'),
    height: integer('height'),

    // 存储服务商标识（记录文件存储在哪个服务商，便于旧文件读取与删除）
    provider: varchar('provider', { length: 50 }).notNull().default('local'),

    // 扩展元数据（JSON）
    metadata: text('metadata'), // blurhash, exif, duration 等

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('files_user_id_idx').on(table.userId),
    index('files_category_idx').on(table.category),
    index('files_provider_idx').on(table.provider),
    index('files_created_at_idx').on(table.createdAt),
    uniqueIndex('files_provider_storage_key_uidx').on(table.provider, table.storageKey),
  ]
);

export const filesRelations = relations(files, ({ one }) => ({
  user: one(users, {
    fields: [files.userId],
    references: [users.id],
  }),
}));

// ============ Pages (页面管理) ============
export const pages = pgTable(
  'pages',
  {
    ...$defaults,
    title: varchar('title', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 500 }).notNull().unique(),
    type: varchar('type', { length: 20 }).notNull(), // text | html | markdown | json
    content: text('content').notNull(),
    isPublished: boolean('is_published').notNull().default(false),
    standalone: boolean('standalone').notNull().default(false),
  },
  (table) => [
    index('pages_slug_idx').on(table.slug),
    index('pages_type_idx').on(table.type),
    index('pages_is_published_idx').on(table.isPublished),
  ]
);

// ============ QR Login Requests (扫码登录请求) ============
export const qrLoginRequests = pgTable(
  'qr_login_requests',
  {
    ...$defaults,
    requestId: varchar('request_id', { length: 64 }).notNull().unique(), // 唯一请求ID
    status: varchar('status', { length: 20 }).notNull().default('pending'), // 'pending', 'scanned', 'confirmed', 'used', 'expired', 'cancelled'
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }), // 扫码/确认登录的用户ID
    token: text('token'), // 生成的JWT token（确认后填充，Web端取走后清空）
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: varchar('ip_address', { length: 45 }), // 发起请求的IP
    userAgent: text('user_agent'), // 发起请求的User-Agent
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }), // 确认时间
    confirmedIp: varchar('confirmed_ip', { length: 45 }), // 确认登录的IP（App端）
  },
  (table) => [
    index('qr_login_requests_request_id_idx').on(table.requestId),
    index('qr_login_requests_status_idx').on(table.status),
    index('qr_login_requests_expires_at_idx').on(table.expiresAt),
    index('qr_login_requests_user_id_idx').on(table.userId),
  ]
);

export const qrLoginRequestsRelations = relations(qrLoginRequests, ({ one }) => ({
  user: one(users, {
    fields: [qrLoginRequests.userId],
    references: [users.id],
  }),
}));


// ============ Credit System (积分系统) ============
export * from '../extensions/rewards/schema.js';
export * from '../extensions/shop/schema.js';
export * from '../extensions/badges/schema.js';

// ============ Ledger System (账本系统) ============
export * from '../extensions/ledger/schema.js';

// ============ Payment System (支付系统：支付宝 / 微信支付) ============
export * from '../extensions/payment/schema.js';

// ============ Ads System (广告系统) ============
export * from '../extensions/ads/schema.js';

// ============ Message System (消息系统) ============
export * from '../plugins/message/schema.js';

// ============ Storage System (存储系统) ============
export * from '../plugins/storage/schema.js';

// ============ RBAC System (权限系统) ============
export * from './rbac-schema.js';

// ============ Moderation System (通用内容审核) ============
export * from './moderation-schema.js';

// ============ Emoji Groups (表情包分组) ============
export * from '../extensions/emojis/schema.js';

// ============ Invitations System (邀请码系统) ============
export * from '../extensions/invitations/schema.js';

// ============ Conversations System (会话系统：站内信/多场景对话) ============
export * from '../extensions/conversations/schema.js';

// ============ Social System (社交系统：拉黑) ============
export * from '../extensions/social/schema.js';

// ============ Membership System (会员计划：多等级/周期定价/高阶优先队列/RBAC联动) ============
export * from '../extensions/membership/schema.js';

// ============ 业务模块 schema（组合入口）============
// 论坛模块表（categories/topics/posts/tags/polls/lotteries/...）由模块自有 schema 定义，
// 在此 re-export，使 drizzle（db/index.js + drizzle.config.js）能看到全部表。
// core 不反向依赖模块（仅此组合入口知晓模块）。
//
// ⚠️ 加载顺序：本 re-export 必须保持在文件末尾（users 等 core 表已定义之后）。
//    模块 schema 会 `import { users } from '#core/db/schema.js'`，形成 core↔module 循环；
//    因 users 在文件靠前已定义、且模块仅在函数/关系内引用，循环可安全解析。勿将本行上移。
export * from '../modules/forum/db/schema.js';
