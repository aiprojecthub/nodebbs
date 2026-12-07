import { customAlphabet } from 'nanoid';
import db from '../../../db/index.js';
import { invitationCodes } from '../schema.js';
import { eq, sql, count } from 'drizzle-orm';

const DEFAULT_MAX_USES = 1;
const DEFAULT_EXPIRE_DAYS = 30;

/**
 * 生成唯一的邀请码
 * @param {number} length - 邀请码长度（默认12）
 * @returns {Promise<string>} 唯一的邀请码
 */
export async function generateUniqueCode(length = 12) {
  const maxAttempts = 10;
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const nanoid = customAlphabet(alphabet, length);

  for (let i = 0; i < maxAttempts; i++) {
    const code = nanoid();
    const [existing] = await db
      .select({ id: invitationCodes.id })
      .from(invitationCodes)
      .where(eq(invitationCodes.code, code))
      .limit(1);

    if (!existing) {
      return code;
    }
  }

  throw new Error('无法生成唯一邀请码，请稍后重试');
}

/**
 * 生成单个邀请码（仅管理员调用，无配额规则与货币绑定）
 * @param {number} adminUserId - 创建者（管理员）用户ID
 * @param {Object} [options]
 * @param {string} [options.note] - 备注
 * @param {number} [options.maxUses=1] - 最大使用次数
 * @param {number|null} [options.expireDays=30] - 有效期天数（null 表示永不过期）
 * @returns {Promise<Object>} 生成的邀请码
 */
export async function generateInvitationCode(adminUserId, options = {}) {
  const code = await generateUniqueCode();
  const maxUses = options.maxUses ?? DEFAULT_MAX_USES;
  const expireDays = options.expireDays === undefined ? DEFAULT_EXPIRE_DAYS : options.expireDays;

  let expiresAt = null;
  if (expireDays && expireDays > 0) {
    expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + expireDays);
  }

  const [invitation] = await db
    .insert(invitationCodes)
    .values({
      code,
      createdBy: adminUserId,
      maxUses,
      expiresAt,
      note: options.note || null,
      status: 'active',
      usedCount: 0,
    })
    .returning();

  return invitation;
}

/**
 * 批量生成邀请码（管理员专用）
 * @param {number} adminUserId
 * @param {Object} [options]
 * @param {number} [options.count=1]
 * @param {string} [options.note]
 * @param {number} [options.maxUses=1]
 * @param {number|null} [options.expireDays=30]
 * @returns {Promise<Object[]>}
 */
export async function generateInvitationCodesBatch(adminUserId, options = {}) {
  const batchCount = Math.min(Math.max(Number(options.count) || 1, 1), 100);
  const results = [];
  for (let i = 0; i < batchCount; i++) {
    const item = await generateInvitationCode(adminUserId, options);
    results.push(item);
  }
  return results;
}

/**
 * 验证邀请码是否有效
 * @param {string} code
 * @returns {Promise<{ valid: boolean, message: string, invitation?: Object }>}
 */
export async function validateInvitationCode(code) {
  const [invitation] = await db
    .select()
    .from(invitationCodes)
    .where(eq(invitationCodes.code, code))
    .limit(1);

  if (!invitation) {
    return { valid: false, message: '邀请码不存在' };
  }

  if (invitation.status === 'disabled') {
    return { valid: false, message: '邀请码已被禁用' };
  }

  if (invitation.status === 'expired') {
    return { valid: false, message: '邀请码已过期' };
  }

  if (invitation.usedCount >= invitation.maxUses) {
    return { valid: false, message: '邀请码已达到使用上限' };
  }

  if (invitation.expiresAt && new Date(invitation.expiresAt) < new Date()) {
    await db
      .update(invitationCodes)
      .set({ status: 'expired' })
      .where(eq(invitationCodes.id, invitation.id));

    return { valid: false, message: '邀请码已过期' };
  }

  return { valid: true, message: '邀请码有效', invitation };
}

/**
 * 标记邀请码已使用
 * @param {string} code
 * @param {number} userId
 * @returns {Promise<Object>}
 */
export async function markInvitationCodeAsUsed(code, userId) {
  const [invitation] = await db
    .select()
    .from(invitationCodes)
    .where(eq(invitationCodes.code, code))
    .limit(1);

  if (!invitation) {
    throw new Error('邀请码不存在');
  }

  const newUsedCount = invitation.usedCount + 1;
  const isFullyUsed = newUsedCount >= invitation.maxUses;

  const [updated] = await db
    .update(invitationCodes)
    .set({
      usedCount: newUsedCount,
      status: isFullyUsed ? 'used' : 'active',
      usedBy: invitation.usedBy || userId,
      usedAt: invitation.usedAt || new Date(),
    })
    .where(eq(invitationCodes.id, invitation.id))
    .returning();

  return updated;
}

/**
 * 禁用邀请码
 * @param {number} invitationId
 * @returns {Promise<Object>}
 */
export async function disableInvitationCode(invitationId) {
  const [updated] = await db
    .update(invitationCodes)
    .set({ status: 'disabled' })
    .where(eq(invitationCodes.id, invitationId))
    .returning();

  if (!updated) {
    throw new Error('邀请码不存在');
  }

  return updated;
}

/**
 * 恢复已禁用的邀请码
 * @param {number} invitationId
 * @returns {Promise<Object>}
 */
export async function enableInvitationCode(invitationId) {
  const [invitation] = await db
    .select()
    .from(invitationCodes)
    .where(eq(invitationCodes.id, invitationId))
    .limit(1);

  if (!invitation) {
    throw new Error('邀请码不存在');
  }

  if (invitation.status !== 'disabled') {
    throw new Error('只能恢复已禁用的邀请码');
  }

  if (invitation.usedCount >= invitation.maxUses) {
    throw new Error('邀请码已达到使用上限，无法恢复');
  }

  if (invitation.expiresAt && new Date(invitation.expiresAt) < new Date()) {
    throw new Error('邀请码已过期，无法恢复');
  }

  const [updated] = await db
    .update(invitationCodes)
    .set({ status: 'active' })
    .where(eq(invitationCodes.id, invitationId))
    .returning();

  return updated;
}

/**
 * 获取邀请统计
 * @returns {Promise<Object>}
 */
export async function getInvitationStats() {
  const stats = await db
    .select({
      totalCodes: count(),
      activeCodes: sql`count(case when status = 'active' then 1 end)::int`,
      usedCodes: sql`count(case when status = 'used' then 1 end)::int`,
      expiredCodes: sql`count(case when status = 'expired' then 1 end)::int`,
      totalInvitedUsers: sql`count(distinct used_by)::int`,
    })
    .from(invitationCodes);

  return stats[0];
}
