import fp from 'fastify-plugin';
import { and, count, eq, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { userEnricher, registerUserAnonymizeHook } from '../../services/user/index.js';
import { follows, blockedUsers, conversations, messages } from './schema.js';
import conversationsRoutes from './routes/conversations.js';
import blockedUsersRoutes from './routes/blockedUsers.js';
import socialFollowRoutes from './routes/follows.js';

/**
 * 社交扩展（私信会话 + 拉黑 + 用户关注）
 *
 * - 注册 /api/conversations、/api/blocked-users、/api/users/:username/{follow,followers,following}
 * - 通过 userEnricher.registerProfile 注入用户主页的 followerCount / followingCount / isFollowing
 * - 通过 registerUserAnonymizeHook 在用户匿名化同一事务内清理社交关系与标记私信删除
 */
async function socialPlugin(fastify) {
  // 1. 用户主页社交统计增强
  userEnricher.registerProfile('social-stats', async (user, context) => {
    if (!user?.id) return;

    const [[{ count: followerCount }], [{ count: followingCount }]] = await Promise.all([
      db.select({ count: count() }).from(follows).where(eq(follows.followingId, user.id)),
      db.select({ count: count() }).from(follows).where(eq(follows.followerId, user.id)),
    ]);

    let isFollowing = false;
    const viewerId = context?.request?.user?.id;
    if (viewerId) {
      const [follow] = await db
        .select({ id: follows.id })
        .from(follows)
        .where(and(eq(follows.followerId, viewerId), eq(follows.followingId, user.id)))
        .limit(1);
      isFollowing = !!follow;
    }

    user.followerCount = followerCount;
    user.followingCount = followingCount;
    user.isFollowing = isFollowing;
  });

  // 2. 用户匿名化事务内清理社交数据
  registerUserAnonymizeHook('social-user-data', async (tx, userId) => {
    await Promise.all([
      tx
        .delete(follows)
        .where(or(eq(follows.followerId, userId), eq(follows.followingId, userId))),
      tx
        .delete(blockedUsers)
        .where(or(eq(blockedUsers.userId, userId), eq(blockedUsers.blockedUserId, userId))),
    ]);

    const userConversations = await tx
      .select({ id: conversations.id, user1Id: conversations.user1Id })
      .from(conversations)
      .where(or(eq(conversations.user1Id, userId), eq(conversations.user2Id, userId)));

    for (const conv of userConversations) {
      const isUser1 = conv.user1Id === userId;
      await tx
        .update(conversations)
        .set(isUser1 ? { isDeletedByUser1: true } : { isDeletedByUser2: true })
        .where(eq(conversations.id, conv.id));
    }

    await tx
      .update(messages)
      .set({ isDeletedBySender: true })
      .where(eq(messages.senderId, userId));
  });

  // 3. 注册路由（保持原有 API 路径完全一致）
  fastify.register(conversationsRoutes, { prefix: '/api/conversations' });
  fastify.register(blockedUsersRoutes, { prefix: '/api/blocked-users' });
  fastify.register(socialFollowRoutes, { prefix: '/api/users' });

  fastify.log.info('[社交] 扩展已注册（conversations / blocked-users / follows）');
}

export default fp(socialPlugin, {
  name: 'social',
  dependencies: ['db'],
});
