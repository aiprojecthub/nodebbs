/**
 * 系统设置统一配置文件
 * 包含所有系统设置的定义、默认值、类型、描述、权限级别等
 */

import { DEFAULT_RESERVED_USERNAMES_TEXT } from '../utils/validateUsername.js';
import {
  DEFAULT_QR_LOGIN_URL_PREFIX,
  validateQrLoginUrlPrefix,
} from '../utils/qrLoginUrl.js';
import {
  DEFAULT_SITE_THEME_CONFIG_JSON,
  validateSiteThemeConfig,
} from '../utils/siteThemeConfig.js';
import {
  DEFAULT_SITE_ANALYTICS_CONFIG,
  validateSiteAnalyticsConfig,
  validateSiteAnalyticsScripts,
} from '../utils/siteAnalytics.js';
import {
  DEFAULT_RATE_LIMIT_CONFIG_JSON,
  validateRateLimitConfig,
  validateLegacyWindowMs,
  validateLegacyMaxRequests,
  validateLegacyAuthMultiplier,
} from '../utils/rateLimitConfig.js';
import {
  DEFAULT_WEBHOOK_CONFIG_JSON,
  validateWebhookConfig,
} from '../utils/webhookConfig.js';

/**
 * 设置访问级别
 */
export const ACCESS_LEVEL = {
  PUBLIC: 'public', // 所有人可见
  ADMIN: 'admin', // 仅管理员可见
};

/**
 * 设置分类名称映射
 */
export const CATEGORY_NAMES = {
  general: '通用设置',
  analytics: '站点统计',
  appearance: '外观主题',
  features: '功能开关',
  user_settings: '用户设置',
  spam_protection: '垃圾注册拦截',
  rate_limit: '访问限速',
  storage: '存储与上传',
  webhook: 'Webhook 集成',
  other: '其他设置',
};

/**
 * 系统设置定义
 */
export const SETTING_KEYS = {
  // ============ 通用设置 ============
  SITE_NAME: {
    key: 'site_name',
    defaultValue: 'NodeBBS',
    valueType: 'string',
    description: '站点名称',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SHOW_LOGO_TEXT: {
    key: 'show_logo_text',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '在 Logo 旁显示站点名称',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_DESCRIPTION: {
    key: 'site_description',
    defaultValue: '一个基于 Node.js 和 React 的现代化论坛系统',
    valueType: 'string',
    description: '站点描述',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_FOOTER_HTML: {
    key: 'site_footer_html',
    defaultValue: '',
    valueType: 'string',
    description: '页脚自定义 HTML 内容（支持 ICP 备案号、公安备案等显示）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_ANALYTICS_CONFIG: {
    key: 'site_analytics_config',
    defaultValue: JSON.stringify(DEFAULT_SITE_ANALYTICS_CONFIG),
    valueType: 'json',
    description: '站点统计结构化配置（GA4、Umami、Plausible、Cloudflare、Clarity、百度统计及启用开关）',
    category: 'analytics',
    accessLevel: ACCESS_LEVEL.PUBLIC,
    validate: validateSiteAnalyticsConfig,
  },
  SITE_ANALYTICS_SCRIPTS: {
    key: 'site_analytics_scripts',
    defaultValue: '',
    valueType: 'string',
    description: '受控高级统计代码（仅允许 <script>、<meta>、<link>、<noscript> 标签；仅在启用高级代码注入时加载）',
    category: 'analytics',
    accessLevel: ACCESS_LEVEL.PUBLIC,
    validate: validateSiteAnalyticsScripts,
  },
  SITE_LOGO: {
    key: 'site_logo',
    defaultValue: '',
    valueType: 'string',
    description: '站点 Logo（SVG/PNG 格式，建议尺寸 128x128 或更高）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_FAVICON: {
    key: 'site_favicon',
    defaultValue: '',
    valueType: 'string',
    description: '站点 Favicon（ICO/PNG 格式，建议尺寸 48x48 或更高）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_APPLE_TOUCH_ICON: {
    key: 'site_apple_touch_icon',
    defaultValue: '',
    valueType: 'string',
    description: 'Apple Touch Icon（PNG 格式，建议尺寸 180x180）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_URL: {
    key: 'site_url',
    defaultValue: '',
    valueType: 'string',
    description: '站点 URL（用于 SEO 和社交分享，如 https://example.com）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  SITE_KEYWORDS: {
    key: 'site_keywords',
    defaultValue: '',
    valueType: 'string',
    description: 'SEO 关键词（多个关键词用英文逗号分隔）',
    category: 'general',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },

  // ============ 功能开关 ============
  REGISTRATION_MODE: {
    key: 'registration_mode',
    defaultValue: 'open',
    valueType: 'string',
    description: '注册模式：open（开放注册）、invitation（邀请码注册）、closed（关闭注册）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
    validValues: ['open', 'invitation', 'closed'],
  },
  REGISTRATION_REQUIRE_USERNAME: {
    key: 'registration_require_username',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '注册时是否要求用户填写用户名（关闭后自动生成临时用户名，用户可在个人设置中补设）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  EMAIL_VERIFICATION_REQUIRED: {
    key: 'email_verification_required',
    defaultValue: 'false',
    valueType: 'boolean',
    description: '是否要求用户验证邮箱后才能进行创建话题、回复、发站内信等操作',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  MODERATION_CONFIG: {
    key: 'moderation_config',
    defaultValue: JSON.stringify({ enabled: false, types: { topic: true, post: true } }),
    valueType: 'json',
    description: '内容审核配置：主开关 enabled + 分类型开关 types（topic/post/user_name/user_bio/user_avatar/reward_message...）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  MODERATION_LOG_RETENTION_DAYS: {
    key: 'moderation_log_retention_days',
    defaultValue: '180',
    valueType: 'number',
    description: '操作日志保留天数（超过此天数的日志将被自动清理，0 表示永不清理）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  NOTIFICATION_RETENTION_DAYS: {
    key: 'notification_retention_days',
    defaultValue: '90',
    valueType: 'number',
    description: '已读站内通知保留天数（超过此天数的已读通知将被自动清理，0 表示永不清理）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  QR_LOGIN_ENABLED: {
    key: 'qr_login_enabled',
    defaultValue: 'false',
    valueType: 'boolean',
    description: '是否启用扫码登录功能',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  QR_LOGIN_TIMEOUT: {
    key: 'qr_login_timeout',
    defaultValue: '300',
    valueType: 'number',
    description: '二维码登录请求的有效期（秒），默认5分钟',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  QR_LOGIN_URL_PREFIX: {
    key: 'qr_login_url_prefix',
    defaultValue: DEFAULT_QR_LOGIN_URL_PREFIX,
    valueType: 'string',
    description: '扫码登录二维码链接前缀（支持自定义 Scheme 如 nodebbs://qr-login 或 Universal Link 如 https://example.com/qr-login）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
    validate: validateQrLoginUrlPrefix,
  },
  PHONE_LOGIN_ENABLED: {
    key: 'phone_login_enabled',
    defaultValue: 'false',
    valueType: 'boolean',
    description: '是否启用手机号登录功能（需先配置短信服务）',
    category: 'features',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },

  // ============ 用户设置 ============
  ALLOW_USERNAME_CHANGE: {
    key: 'allow_username_change',
    defaultValue: 'false',
    valueType: 'boolean',
    description: '是否允许用户修改用户名',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  USERNAME_CHANGE_COOLDOWN_DAYS: {
    key: 'username_change_cooldown_days',
    defaultValue: '30',
    valueType: 'number',
    description: '用户名修改冷却期（天），0表示无冷却期',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  USERNAME_CHANGE_LIMIT: {
    key: 'username_change_limit',
    defaultValue: '3',
    valueType: 'number',
    description: '用户名修改次数限制，0表示无限制',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  USERNAME_CHANGE_REQUIRES_PASSWORD: {
    key: 'username_change_requires_password',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '修改用户名是否需要密码验证',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  RESERVED_USERNAMES: {
    key: 'reserved_usernames',
    defaultValue: DEFAULT_RESERVED_USERNAMES_TEXT,
    valueType: 'string',
    description: '保留用户名列表（每行一个，不区分大小写）。注册及改名时禁止使用；支持前缀通配符，如 admin* 匹配 admin、admin123',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  ALLOW_EMAIL_CHANGE: {
    key: 'allow_email_change',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否允许用户修改邮箱',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  EMAIL_CHANGE_REQUIRES_PASSWORD: {
    key: 'email_change_requires_password',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '修改邮箱是否需要密码验证',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  ALLOW_PHONE_CHANGE: {
    key: 'allow_phone_change',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否允许用户修改手机号',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  PHONE_CHANGE_REQUIRES_PASSWORD: {
    key: 'phone_change_requires_password',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '修改手机号是否需要密码验证',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  OAUTH_UNLINK_REQUIRES_PASSWORD: {
    key: 'oauth_unlink_requires_password',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '解除三方账号关联是否需要密码验证（无密码用户自动跳过）',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  OAUTH_AUTO_LINK_BY_EMAIL: {
    key: 'oauth_auto_link_by_email',
    defaultValue: 'verified_only',
    valueType: 'string',
    description: '三方登录邮箱命中已有账号时的处理策略：verified_only（仅三方与本地邮箱均已验证时自动关联）、disabled（禁止自动合并，提示登录后手动关联）',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validValues: ['verified_only', 'disabled'],
  },
  ACCOUNT_DELETION_ENABLED: {
    key: 'account_deletion_enabled',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否允许用户自助注销账号',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },
  ACCOUNT_DELETION_COOLDOWN_DAYS: {
    key: 'account_deletion_cooldown_days',
    defaultValue: '30',
    valueType: 'number',
    description: '注销冷静期（天），期间管理员可恢复账号，0 表示立即匿名化（最长延迟 2 小时）',
    category: 'user_settings',
    accessLevel: ACCESS_LEVEL.PUBLIC,
  },

  // ============ StopForumSpam 垃圾注册拦截 ============
  SPAM_PROTECTION_ENABLED: {
    key: 'spam_protection_enabled',
    defaultValue: 'false',
    valueType: 'boolean',
    description: '是否启用垃圾注册拦截（使用 StopForumSpam API）',
    category: 'spam_protection',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  SPAM_PROTECTION_API_KEY: {
    key: 'spam_protection_api_key',
    defaultValue: '',
    valueType: 'string',
    description: 'StopForumSpam API Key（可选，用于提高请求限制）',
    category: 'spam_protection',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  SPAM_PROTECTION_CHECK_IP: {
    key: 'spam_protection_check_ip',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否检查 IP 地址',
    category: 'spam_protection',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  SPAM_PROTECTION_CHECK_EMAIL: {
    key: 'spam_protection_check_email',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否检查邮箱地址',
    category: 'spam_protection',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  SPAM_PROTECTION_CHECK_USERNAME: {
    key: 'spam_protection_check_username',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否检查用户名',
    category: 'spam_protection',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },

  // ============ 访问限速 ============
  RATE_LIMIT_CONFIG: {
    key: 'rate_limit_config',
    defaultValue: DEFAULT_RATE_LIMIT_CONFIG_JSON,
    valueType: 'json',
    description: '分级访问限速综合配置（总开关、认证防爆破独立守护、四级分桶阈值、已登录倍率与 IP/CIDR 白名单）',
    category: 'rate_limit',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validate: validateRateLimitConfig,
  },
  // 兼容存量站点保留的旧版单维限速键（新后台已统一读写 rate_limit_config）
  RATE_LIMIT_ENABLED: {
    key: 'rate_limit_enabled',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '是否启用访问限速（旧版兼容键）',
    category: 'rate_limit',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },
  RATE_LIMIT_WINDOW_MS: {
    key: 'rate_limit_window_ms',
    defaultValue: '60000',
    valueType: 'number',
    description: '限速时间窗口（毫秒），默认60秒（旧版兼容键）',
    category: 'rate_limit',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validate: validateLegacyWindowMs,
  },
  RATE_LIMIT_MAX_REQUESTS: {
    key: 'rate_limit_max_requests',
    defaultValue: '100',
    valueType: 'number',
    description: '时间窗口内最大请求数（旧版兼容键）',
    category: 'rate_limit',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validate: validateLegacyMaxRequests,
  },
  RATE_LIMIT_AUTH_MULTIPLIER: {
    key: 'rate_limit_auth_multiplier',
    defaultValue: '2',
    valueType: 'number',
    description: '已登录用户的限速倍数（旧版兼容键）',
    category: 'rate_limit',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validate: validateLegacyAuthMultiplier,
  },

  // ============ 外观主题 ============
  SITE_THEME_CONFIG: {
    key: 'site_theme_config',
    defaultValue: DEFAULT_SITE_THEME_CONFIG_JSON,
    valueType: 'json',
    description: '站点前台外观与主题定制配置（仅作用于用户端，不影响管理后台）',
    category: 'appearance',
    accessLevel: ACCESS_LEVEL.PUBLIC,
    validate: validateSiteThemeConfig,
  },

  // ============ 存储与上传策略 ============
  UPLOAD_STRIP_EXIF: {
    key: 'upload_strip_exif',
    defaultValue: 'true',
    valueType: 'boolean',
    description: '服务端中转上传图片时自动按 EXIF 旋转并剥离元数据（保护用户隐私；客户端直传不经过服务端时不生效）',
    category: 'storage',
    accessLevel: ACCESS_LEVEL.ADMIN,
  },

  // ============ Webhook 设置 ============
  WEBHOOK_CONFIG: {
    key: 'webhook_config',
    defaultValue: DEFAULT_WEBHOOK_CONFIG_JSON,
    valueType: 'json',
    description: 'Webhook 综合配置（启用状态、目标 URL、加密签名密钥、订阅事件、重试与超时策略）',
    category: 'webhook',
    accessLevel: ACCESS_LEVEL.ADMIN,
    validate: validateWebhookConfig,
  },
};

/**
 * 获取所有设置的 Map 用于快速查找 (key -> config)
 */
export const SETTINGS_MAP = Object.values(SETTING_KEYS).reduce((acc, setting) => {
  acc[setting.key] = setting;
  return acc;
}, {});

/**
 * 将配置按分类分组
 */
export const SETTINGS_BY_CATEGORY = Object.values(SETTING_KEYS).reduce((acc, setting) => {
  const category = setting.category || 'other';
  if (!acc[category]) {
    acc[category] = [];
  }
  acc[category].push(setting);
  return acc;
}, {});
