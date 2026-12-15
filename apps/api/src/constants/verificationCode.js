/**
 * 验证码类型和策略配置（认证/安全验证域）
 * 统一管理不同场景的验证码位数、过期时间、重试上限、限流与对应消息模板。
 */

// 发送渠道枚举
export const VerificationChannel = {
  EMAIL: 'email',
  SMS: 'sms',
};

// 用户验证规则枚举
export const UserValidation = {
  MUST_EXIST: 'must_exist', // 用户必须存在（如：登录、密码重置）
  MUST_NOT_EXIST: 'must_not_exist', // 用户必须不存在（如：注册）
  // 注：其他场景通过组合 requireAuth 和以上规则实现
  // - 绑定账号：不设置 userValidation，在业务逻辑中检查是否被占用
  // - 更换账号：MUST_EXIST + requireAuth，在业务逻辑中检查所有权
  // - 敏感操作：不设置 userValidation
};

// 验证码类型枚举
export const VerificationCodeType = {
  // ========== 邮箱渠道 ==========
  EMAIL_REGISTER: 'email_register',
  EMAIL_VERIFY: 'email_verify',
  EMAIL_LOGIN: 'email_login',
  EMAIL_PASSWORD_RESET: 'email_password_reset',
  EMAIL_BIND: 'email_bind',
  EMAIL_CHANGE_OLD: 'email_change_old',
  EMAIL_CHANGE_NEW: 'email_change_new',

  // ========== 短信渠道 ==========
  PHONE_LOGIN: 'phone_login',
  PHONE_PASSWORD_RESET: 'phone_password_reset',
  PHONE_BIND: 'phone_bind',
  PHONE_CHANGE_OLD: 'phone_change_old',
  PHONE_CHANGE_NEW: 'phone_change_new',

  // ========== 通用 ==========
  SENSITIVE_OPERATION: 'sensitive_operation',
};

/**
 * 验证码场景配置
 */
export const VerificationCodeConfig = {
  // ========== 邮箱渠道配置 ==========
  [VerificationCodeType.EMAIL_REGISTER]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: false,
    userValidation: UserValidation.MUST_NOT_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '注册验证',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_VERIFY]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '邮箱验证',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_LOGIN]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 5,
    requireAuth: false,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 3,
    rateLimitSeconds: 60,
    description: '登录验证',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_PASSWORD_RESET]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: false,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 120,
    description: '密码重置',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_BIND]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '绑定邮箱',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_CHANGE_OLD]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '更换邮箱（验证旧邮箱）',
    template: 'verification-code',
  },

  [VerificationCodeType.EMAIL_CHANGE_NEW]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '更换邮箱（验证新邮箱）',
    template: 'verification-code',
  },

  // ========== 短信渠道配置 ==========
  [VerificationCodeType.PHONE_LOGIN]: {
    channel: VerificationChannel.SMS,
    digits: 6,
    expiryMinutes: 5,
    requireAuth: false,
    maxRetries: 3,
    rateLimitSeconds: 60,
    description: '登录验证',
    template: 'SMS_LOGIN',
  },

  [VerificationCodeType.PHONE_PASSWORD_RESET]: {
    channel: VerificationChannel.SMS,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: false,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 120,
    description: '密码重置',
    template: 'SMS_PASSWORD_RESET',
  },

  [VerificationCodeType.PHONE_BIND]: {
    channel: VerificationChannel.SMS,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '绑定手机号',
    template: 'SMS_BIND',
  },

  [VerificationCodeType.PHONE_CHANGE_OLD]: {
    channel: VerificationChannel.SMS,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    userValidation: UserValidation.MUST_EXIST,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '更换手机号（验证旧手机号）',
    template: 'SMS_CHANGE',
  },

  [VerificationCodeType.PHONE_CHANGE_NEW]: {
    channel: VerificationChannel.SMS,
    digits: 6,
    expiryMinutes: 10,
    requireAuth: true,
    maxRetries: 5,
    rateLimitSeconds: 60,
    description: '更换手机号（验证新手机号）',
    template: 'SMS_CHANGE',
  },

  // ========== 通用配置 ==========
  [VerificationCodeType.SENSITIVE_OPERATION]: {
    channel: VerificationChannel.EMAIL,
    digits: 6,
    expiryMinutes: 5,
    requireAuth: true,
    maxRetries: 3,
    rateLimitSeconds: 30,
    description: '敏感操作验证',
    template: 'verification-code',
  },
};

/**
 * 获取验证码配置
 * @param {string} type
 * @returns {object|null}
 */
export function getVerificationCodeConfig(type) {
  return VerificationCodeConfig[type] || null;
}

/**
 * 验证类型是否有效
 * @param {string} type
 * @returns {boolean}
 */
export function isValidVerificationCodeType(type) {
  return Object.values(VerificationCodeType).includes(type);
}
