import db from '../../db/index.js';
import {
  users, accounts, sessions, notifications, verifications,
} from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';

/**
 * 用户匿名化事务内清理钩子注册表
 * 允许扩展（如 social）与业务模块（如 forum）在匿名化同一事务内清理自有用户关联表。
 */
const anonymizeHooks = new Map();

/**
 * 注册用户匿名化事务钩子
 * @param {string} name
 * @param {(tx: object, userId: number) => Promise<void>} hook
 */
export function registerUserAnonymizeHook(name, hook) {
  anonymizeHooks.set(name, hook);
}

/**
 * 匿名化用户 — 清除 PII 与底座关联数据，并执行各扩展/模块注册的匿名化清理钩子
 */
export async function anonymizeUser(userId) {
  const afterCommitCallbacks = [];
  const onAfterCommit = (fn) => {
    if (typeof fn === 'function') afterCommitCallbacks.push(fn);
  };

  await db.transaction(async (tx) => {
    // 1. 匿名化用户个人信息（使用 userId + 随机后缀避免 unique 冲突）
    const suffix = crypto.randomBytes(4).toString('hex');
    await tx.update(users).set({
      username: `~deleted_${userId}_${suffix}`,
      email: null,
      phone: null,
      name: '已注销用户',
      bio: null,
      avatar: null,
      passwordHash: null,
      registrationIp: null,
      lastLoginIp: null,
      isPhoneVerified: false,
      isEmailVerified: false,
      deletionRequestedAt: null,
      deletionReason: null,
    }).where(eq(users.id, userId));

    // 2. 清除底座关联数据（在单事务连接内按明确顺序逐条执行，避免 Promise.all 并发写触发 25P02 级联失败）
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx.delete(accounts).where(eq(accounts.userId, userId));
    await tx.delete(verifications).where(eq(verifications.userId, userId));
    await tx.delete(notifications).where(eq(notifications.userId, userId));
    await tx
      .update(notifications)
      .set({ triggeredByUserId: null })
      .where(eq(notifications.triggeredByUserId, userId));

    // 3. 在同一事务内执行扩展/模块注册的清理钩子（如 social 的私信/关注/拉黑、forum 的收藏/订阅/点赞、moderation 取消待审项）
    for (const hook of anonymizeHooks.values()) {
      await hook(tx, userId, { onAfterCommit });
    }
  });

  // 4. 事务提交后执行异步善后回调（如退还预扣积分、清理对象存储孤儿暂存文件）
  for (const fn of afterCommitCallbacks) {
    try {
      await fn();
    } catch {
      // 后置清理异常不阻断匿名化主流程
    }
  }
}
