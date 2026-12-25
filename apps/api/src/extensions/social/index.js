import fp from 'fastify-plugin';
import { and, eq, inArray, or } from 'drizzle-orm';
import db from '../../db/index.js';
import { registerUserAnonymizeHook } from '../../services/user/index.js';
import { registerUserBlockProvider } from '../../services/userBlockRegistry.js';
import { blockedUsers } from './schema.js';
import blockedUsersRoutes from './routes/blockedUsers.js';

/**
 * 社交扩展（用户拉黑与社交关系）
 *
 * - 注册 /api/blocked-users
 * - 通过 registerUserAnonymizeHook 在用户匿名化同一事务内清理拉黑记录
 * - 若同时启用了 conversations 扩展，则在 onReady 阶段通过 beforeSend 钩子注入双向拉黑拦截
 *   （零强依赖，支持与 conversations 各自独立启停与裁剪）
 */
async function socialPlugin(fastify) {
  // 注册跨模块拉黑关系查询提供者（供 forum 等业务模块解耦调用）
  registerUserBlockProvider({
    async isMutuallyBlocked(userId1, userId2) {
      const [blockRelation] = await db
        .select({ id: blockedUsers.id })
        .from(blockedUsers)
        .where(
          or(
            and(eq(blockedUsers.userId, userId1), eq(blockedUsers.blockedUserId, userId2)),
            and(eq(blockedUsers.userId, userId2), eq(blockedUsers.blockedUserId, userId1))
          )
        )
        .limit(1);
      return Boolean(blockRelation);
    },
    async getMutuallyBlockedUserIds(userId) {
      const rows = await db
        .select({
          userId: blockedUsers.userId,
          blockedUserId: blockedUsers.blockedUserId,
        })
        .from(blockedUsers)
        .where(
          or(
            eq(blockedUsers.userId, userId),
            eq(blockedUsers.blockedUserId, userId)
          )
        );
      const set = new Set();
      for (const row of rows) {
        set.add(row.userId === userId ? row.blockedUserId : row.userId);
      }
      return set;
    },
    async getMutuallyBlockedAmong(userId, candidateIds) {
      const rows = await db
        .select({
          userId: blockedUsers.userId,
          blockedUserId: blockedUsers.blockedUserId,
        })
        .from(blockedUsers)
        .where(
          or(
            and(eq(blockedUsers.userId, userId), inArray(blockedUsers.blockedUserId, candidateIds)),
            and(inArray(blockedUsers.userId, candidateIds), eq(blockedUsers.blockedUserId, userId))
          )
        );
      const set = new Set();
      for (const row of rows) {
        set.add(row.userId === userId ? row.blockedUserId : row.userId);
      }
      return set;
    },
  });

  // 用户匿名化事务内清理拉黑记录
  registerUserAnonymizeHook('social-user-data', async (tx, userId) => {
    await tx
      .delete(blockedUsers)
      .where(
        or(
          eq(blockedUsers.userId, userId),
          eq(blockedUsers.blockedUserId, userId)
        )
      );
  });

  // 与 conversations 扩展松耦合联动：无论加载顺序如何，均在全部插件就绪后挂载拉黑校验钩子
  fastify.addHook('onReady', async () => {
    if (!fastify.hasDecorator('conversations')) return;

    fastify.conversations.registerBeforeSendHook(
      'social-block-check',
      async ({ senderId, recipientIds }) => {
        if (!senderId || !Array.isArray(recipientIds) || recipientIds.length === 0) {
          return { allowed: true };
        }

        const [blockRelation] = await db
          .select({
            userId: blockedUsers.userId,
            blockedUserId: blockedUsers.blockedUserId,
          })
          .from(blockedUsers)
          .where(
            or(
              and(
                eq(blockedUsers.userId, senderId),
                inArray(blockedUsers.blockedUserId, recipientIds)
              ),
              and(
                inArray(blockedUsers.userId, recipientIds),
                eq(blockedUsers.blockedUserId, senderId)
              )
            )
          )
          .limit(1);

        if (!blockRelation) {
          return { allowed: true };
        }

        if (blockRelation.userId === senderId) {
          return {
            allowed: false,
            statusCode: 403,
            reason: '你已拉黑该用户',
          };
        }

        return {
          allowed: false,
          statusCode: 403,
          reason: '你不能给该用户发消息',
        };
      }
    );
  });

  // 注册拉黑用户路由
  fastify.register(blockedUsersRoutes, { prefix: '/api/blocked-users' });

  fastify.log.info('[社交] 扩展已注册（blocked-users）');
}

export default fp(socialPlugin, {
  name: 'social',
  dependencies: ['db'],
});
