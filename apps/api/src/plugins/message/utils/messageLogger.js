/**
 * 消息投递日志记录与收件人脱敏工具
 * 写入失败仅记录警告，绝不阻断主发信流程。
 */
import { messageLogs } from '../schema.js';

/**
 * 脱敏收件人（邮箱 / 手机号 / 其他标识符）
 * - 邮箱: abcde@example.com -> ab***@example.com
 * - 手机号: 13812345678 / +8613812345678 -> 138****5678 / +86138****5678
 * @param {string} recipient
 * @returns {string}
 */
export function maskRecipient(recipient) {
  const value = String(recipient || '').trim();
  if (!value) return '-';

  // 邮箱脱敏
  const atIndex = value.indexOf('@');
  if (atIndex > 0) {
    const local = value.slice(0, atIndex);
    const domain = value.slice(atIndex);
    if (local.length <= 2) {
      return `${local[0]}***${domain}`;
    }
    return `${local.slice(0, 2)}***${domain}`;
  }

  // 手机号脱敏（保留前 3 位与后 4 位，兼容带国际区号）
  const digits = value.replace(/\s+/g, '');
  if (digits.length >= 7) {
    const prefixLen = digits.startsWith('+') ? Math.min(6, digits.length - 4) : 3;
    return `${digits.slice(0, prefixLen)}****${digits.slice(-4)}`;
  }

  return '***';
}

/**
 * 截断错误信息，防止超长堆栈或上游 HTML 撑爆日志表
 * @param {string|null|undefined} msg
 * @param {number} [maxLen=1000]
 * @returns {string|null}
 */
function truncateErrorMessage(msg, maxLen = 1000) {
  if (!msg) return null;
  const text = String(msg).trim();
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}...`;
}

/**
 * 写入一条消息投递日志
 * @param {import('fastify').FastifyInstance} fastify
 * @param {object} entry
 */
export async function recordMessageLog(fastify, entry) {
  if (!fastify?.db) return;
  try {
    await fastify.db.insert(messageLogs).values({
      channel: entry.channel,
      provider: entry.provider || 'unknown',
      template: entry.template || null,
      recipient: maskRecipient(entry.recipient),
      subject: entry.subject ? String(entry.subject).slice(0, 255) : null,
      status: entry.status,
      messageId: entry.messageId ? String(entry.messageId).slice(0, 255) : null,
      errorCode: entry.errorCode ? String(entry.errorCode).slice(0, 64) : null,
      errorMessage: truncateErrorMessage(entry.errorMessage),
      durationMs:
        typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs)
          ? Math.max(0, Math.round(entry.durationMs))
          : null,
      scene: entry.scene ? String(entry.scene).slice(0, 50) : null,
      userId: entry.userId ?? null,
    });
  } catch (error) {
    fastify.log.warn(error, '[消息] 写入消息投递日志失败');
  }
}
