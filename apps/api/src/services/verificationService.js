/**
 * 验证码业务服务
 * 负责验证码的请求校验、防账号枚举、密码学安全生成、存储、核销、频控与过期清理。
 * 属于认证/安全验证业务域，与底层消息发送插件（plugins/message）解耦。
 */

import crypto from 'crypto';
import db from '../db/index.js';
import { verifications, users } from '../db/schema.js';
import { eq, and, gt, lt, desc } from 'drizzle-orm';
import { isPhoneNumber, isEmailAddress } from '../utils/normalization.js';
import {
  VerificationCodeType,
  VerificationChannel,
  UserValidation,
  getVerificationCodeConfig,
  isValidVerificationCodeType,
} from '../constants/verificationCode.js';
import { checkAutoRegistrationAllowed } from './user/registration.js';

/**
 * 校验发送验证码的请求参数和状态
 * 统一处理配置校验、权限校验、格式校验和用户状态校验
 *
 * @param {string} identifier - 标识符（邮箱或手机号）
 * @param {string} type - 验证码类型
 * @param {object|null} currentUser - 当前登录用户对象 (request.user)
 * @returns {Promise<{
 *   isValid: boolean,
 *   config?: object,
 *   user?: object|null,
 *   error?: string,
 *   statusCode?: number,
 *   shouldFakeSuccess?: boolean,
 * }>}
 */
export async function validateVerificationRequest(identifier, type, currentUser = null) {
  // 1. 获取并验证配置
  const config = getVerificationCodeConfig(type);
  if (!config) {
    return { isValid: false, error: '无效的验证码类型', statusCode: 400 };
  }

  // 2. 权限校验
  if (config.requireAuth && !currentUser) {
    return { isValid: false, error: '需要登录后才能执行此操作', statusCode: 401 };
  }

  // 3. 格式校验
  const isEmailChannel = config.channel === VerificationChannel.EMAIL;
  const isSmsChannel = config.channel === VerificationChannel.SMS;

  if (isEmailChannel) {
    if (!isEmailAddress(identifier)) {
      return { isValid: false, error: '请输入有效的邮箱地址', statusCode: 400 };
    }
  } else if (isSmsChannel) {
    if (!isPhoneNumber(identifier)) {
      return { isValid: false, error: '请输入有效的手机号（仅支持中国大陆手机号）', statusCode: 400 };
    }
  }

  // 4. 用户状态校验
  let user = null;
  let userValidation = config.userValidation;

  // 非开放注册模式下，手机号登录不允许自动建号，要求手机号已存在（复用 shouldFakeSuccess 避免枚举且不浪费短信）
  if (type === VerificationCodeType.PHONE_LOGIN) {
    const autoReg = await checkAutoRegistrationAllowed('phone');
    if (!autoReg.allowed) {
      userValidation = UserValidation.MUST_EXIST;
    }
  }

  if (userValidation === UserValidation.MUST_EXIST) {
    const [existingUser] = await db
      .select()
      .from(users)
      .where(
        isEmailChannel
          ? eq(users.email, identifier)
          : eq(users.phone, identifier)
      )
      .limit(1);

    // 防账号枚举：用户必须存在但实际不存在时，指示调用方返回伪造成功响应
    if (!existingUser) {
      return {
        isValid: false,
        config,
        shouldFakeSuccess: true,
        error: '用户不存在',
      };
    }

    user = existingUser;

    // 权属校验（如果需要认证）
    if (config.requireAuth && user.id !== currentUser.id) {
      return {
        isValid: false,
        error: `该${isEmailChannel ? '邮箱' : '手机号'}不属于您`,
        statusCode: 403,
      };
    }
  } else if (userValidation === UserValidation.MUST_NOT_EXIST) {
    const [existingUser] = await db
      .select()
      .from(users)
      .where(
        isEmailChannel
          ? eq(users.email, identifier)
          : eq(users.phone, identifier)
      )
      .limit(1);

    if (existingUser) {
      return {
        isValid: false,
        error: `该${isEmailChannel ? '邮箱' : '手机号'}已被注册`,
        statusCode: 400,
      };
    }
  } else if (config.requireAuth) {
    const [existingUser] = await db
      .select()
      .from(users)
      .where(
        isEmailChannel
          ? eq(users.email, identifier)
          : eq(users.phone, identifier)
      )
      .limit(1);

    if (existingUser && existingUser.id !== currentUser.id) {
      return {
        isValid: false,
        error: `该${isEmailChannel ? '邮箱' : '手机号'}已被其他用户使用`,
        statusCode: 400,
      };
    }
  }

  return { isValid: true, config, user };
}

/**
 * 生成指定位数的密码学安全数字验证码
 * @param {number} [digits=6] - 验证码位数
 * @returns {string}
 */
export function generateCode(digits = 6) {
  const safeDigits = Math.max(4, Math.min(10, Number(digits) || 6));
  const min = Math.pow(10, safeDigits - 1);
  const max = Math.pow(10, safeDigits);
  return crypto.randomInt(min, max).toString();
}

/**
 * 检查发送频率限制
 * @param {string} identifier
 * @param {string} type
 * @param {number} rateLimitSeconds
 * @returns {Promise<{canSend: boolean, remainingSeconds?: number}>}
 */
export async function checkRateLimit(identifier, type, rateLimitSeconds) {
  const limitTime = new Date(Date.now() - rateLimitSeconds * 1000);

  const recentCodes = await db
    .select()
    .from(verifications)
    .where(
      and(
        eq(verifications.identifier, identifier),
        eq(verifications.type, type),
        gt(verifications.createdAt, limitTime)
      )
    )
    .orderBy(desc(verifications.createdAt))
    .limit(1);

  if (recentCodes.length > 0) {
    const lastSentTime = new Date(recentCodes[0].createdAt).getTime();
    const elapsed = Math.floor((Date.now() - lastSentTime) / 1000);
    const remaining = rateLimitSeconds - elapsed;

    if (remaining > 0) {
      return { canSend: false, remainingSeconds: remaining };
    }
  }

  return { canSend: true };
}

/**
 * 创建验证码记录
 * @param {string} identifier
 * @param {string} type
 * @param {number|null} [userId=null]
 * @returns {Promise<{code: string, expiresAt: Date}>}
 */
export async function createVerificationCode(identifier, type, userId = null) {
  if (!isValidVerificationCodeType(type)) {
    throw new Error(`无效的验证码类型: ${type}`);
  }

  const config = getVerificationCodeConfig(type);
  if (!config) {
    throw new Error(`未找到验证码配置: ${type}`);
  }

  const rateLimitCheck = await checkRateLimit(
    identifier,
    type,
    config.rateLimitSeconds
  );

  if (!rateLimitCheck.canSend) {
    throw new Error(
      `发送过于频繁，请在 ${rateLimitCheck.remainingSeconds} 秒后重试`
    );
  }

  const code = generateCode(config.digits);
  const expiresAt = new Date(Date.now() + config.expiryMinutes * 60 * 1000);

  await db.transaction(async (tx) => {
    await tx
      .delete(verifications)
      .where(
        and(eq(verifications.identifier, identifier), eq(verifications.type, type))
      );

    await tx.insert(verifications).values({
      identifier,
      value: code,
      type,
      expiresAt,
      userId,
      attempts: 0,
    });
  });

  return { code, expiresAt };
}

/**
 * 校验验证码（遵循各场景配置的 maxRetries 上限）
 * @param {string} identifier
 * @param {string} code
 * @param {string} type
 * @returns {Promise<{valid: boolean, userId?: number|null, error?: string}>}
 */
export async function verifyCode(identifier, code, type) {
  if (!isValidVerificationCodeType(type)) {
    return { valid: false, error: '无效的验证码类型' };
  }

  const config = getVerificationCodeConfig(type);
  if (!config) {
    return { valid: false, error: '未找到验证码配置' };
  }

  const now = new Date();
  const records = await db
    .select()
    .from(verifications)
    .where(
      and(
        eq(verifications.identifier, identifier),
        eq(verifications.type, type),
        gt(verifications.expiresAt, now)
      )
    )
    .limit(1);

  if (records.length === 0) {
    return { valid: false, error: '验证码不存在或已过期' };
  }

  const record = records[0];
  const maxAttempts = config.maxRetries ?? 5;

  if (record.attempts >= maxAttempts) {
    await db
      .delete(verifications)
      .where(eq(verifications.id, record.id));
    return { valid: false, error: '验证次数过多，验证码已失效' };
  }

  if (record.value !== code) {
    const nextAttempts = record.attempts + 1;
    const remainingAttempts = maxAttempts - nextAttempts;

    if (remainingAttempts <= 0) {
      await db
        .delete(verifications)
        .where(eq(verifications.id, record.id));
      return { valid: false, error: '验证次数过多，验证码已失效' };
    }

    await db
      .update(verifications)
      .set({ attempts: nextAttempts })
      .where(eq(verifications.id, record.id));

    return { valid: false, error: `验证码错误，剩余 ${remainingAttempts} 次机会` };
  }

  return { valid: true, userId: record.userId };
}

/**
 * 删除验证码（验证成功或发送失败回滚时调用）
 * @param {string} identifier
 * @param {string} type
 * @returns {Promise<void>}
 */
export async function deleteVerificationCode(identifier, type) {
  await db
    .delete(verifications)
    .where(
      and(eq(verifications.identifier, identifier), eq(verifications.type, type))
    );
}

/**
 * 清理过期的验证码（由 cleanup 插件定时调用）
 * @returns {Promise<number>} 删除的记录数
 */
export async function cleanupExpiredCodes() {
  const now = new Date();
  const result = await db
    .delete(verifications)
    .where(lt(verifications.expiresAt, now));

  return result.rowCount || 0;
}
