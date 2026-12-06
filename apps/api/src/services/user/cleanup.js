import db from '../../db/index.js';
import {
  users, accounts, sessions, follows,
  notifications, blockedUsers, verifications, conversations,
  messages,
} from '../../db/schema.js';
import { eq, or } from 'drizzle-orm';
import crypto from 'crypto';

/**
 * 用户匿名化事务内清理钩子注册表
 * 允许业务模块（如 forum）在匿名化同一事务内清理自有用户关联表（bookmarks / subscriptions / likes 等）。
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
 * 匿名化用户 — 清除 PII 与底座关联数据，并执行各模块注册的匿名化清理钩子
 */
export async function anonymizeUser(userId) {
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

    // 2. 清除底座关联数据
    await Promise.all([
      tx.delete(sessions).where(eq(sessions.userId, userId)),
      tx.delete(accounts).where(eq(accounts.userId, userId)),
      tx.delete(verifications).where(eq(verifications.userId, userId)),
      tx.delete(follows).where(
        or(eq(follows.followerId, userId), eq(follows.followingId, userId))
      ),
      tx.delete(notifications).where(
        or(eq(notifications.userId, userId), eq(notifications.triggeredByUserId, userId))
      ),
      tx.delete(blockedUsers).where(
        or(eq(blockedUsers.userId, userId), eq(blockedUsers.blockedUserId, userId))
      ),
    ]);

    // 3. 标记私信中涉及该用户的会话为已删除
    const userConversations = await tx.select({ id: conversations.id, user1Id: conversations.user1Id })
      .from(conversations)
      .where(or(eq(conversations.user1Id, userId), eq(conversations.user2Id, userId)));

    for (const conv of userConversations) {
      const isUser1 = conv.user1Id === userId;
      await tx.update(conversations).set(
        isUser1 ? { isDeletedByUser1: true } : { isDeletedByUser2: true }
      ).where(eq(conversations.id, conv.id));
    }

    await tx.update(messages).set({ isDeletedBySender: true })
      .where(eq(messages.senderId, userId));

    // 4. 在同一事务内执行业务模块注册的清理钩子（如 forum 的 bookmarks / subscriptions / likes）
    for (const hook of anonymizeHooks.values()) {
      await hook(tx, userId);
    }
  });
}
