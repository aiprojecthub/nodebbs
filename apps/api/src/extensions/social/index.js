import fp from 'fastify-plugin';
import { eq, or } from 'drizzle-orm';
import { registerUserAnonymizeHook } from '../../services/user/index.js';
import { blockedUsers, conversations, messages } from './schema.js';
import conversationsRoutes from './routes/conversations.js';
import blockedUsersRoutes from './routes/blockedUsers.js';

/**
 * 社交扩展（私信会话 + 拉黑）
 *
 * - 注册 /api/conversations、/api/blocked-users
 * - 通过 registerUserAnonymizeHook 在用户匿名化同一事务内清理拉黑记录并标记私信删除
 */
async function socialPlugin(fastify) {
  // 用户匿名化事务内清理社交数据
  registerUserAnonymizeHook('social-user-data', async (tx, userId) => {
    await tx
      .delete(blockedUsers)
      .where(or(eq(blockedUsers.userId, userId), eq(blockedUsers.blockedUserId, userId)));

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

  // 注册私信站内通知类型
  if (fastify.notification) {
    fastify.notification.registerType('message', {
      category: 'social',
      icon: 'message-circle',
      tone: 'info',
      actorMode: 'user',
      format(item) {
        const actionUrl = item.triggeredByUserId
          ? `/profile/messages/${item.triggeredByUserId}`
          : item.actionUrl || null;
        return {
          text: '给你发送了一条新消息',
          actionUrl,
          actionLabel: actionUrl ? '查看对话' : null,
        };
      },
    });
  }

  // 注册路由（保持原有 API 路径一致）
  fastify.register(conversationsRoutes, { prefix: '/api/conversations' });
  fastify.register(blockedUsersRoutes, { prefix: '/api/blocked-users' });

  fastify.log.info('[社交] 扩展已注册（conversations / blocked-users）');
}

export default fp(socialPlugin, {
  name: 'social',
  dependencies: ['db', 'notification'],
});
