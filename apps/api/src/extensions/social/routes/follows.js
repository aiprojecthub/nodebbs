import db from '../../../db/index.js';
import { users } from '../../../db/schema.js';
import { follows } from '../schema.js';
import { eq, desc, and, count } from 'drizzle-orm';

/**
 * 用户关注关系路由（挂载在 /api/users 下）
 * 从 core 的 routes/users 拆出，归入 social 扩展。
 */
export default async function socialFollowRoutes(fastify) {
  // 关注用户
  fastify.post('/:username/follow', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '关注用户',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
          },
        },
      },
    },
  }, async (request, reply) => {
    const { username } = request.params;

    const [targetUser] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (!targetUser) {
      return reply.code(404).send({ error: '用户不存在' });
    }
    if (targetUser.id === request.user.id) {
      return reply.code(400).send({ error: '不能关注自己' });
    }

    const [existing] = await db
      .select()
      .from(follows)
      .where(and(eq(follows.followerId, request.user.id), eq(follows.followingId, targetUser.id)))
      .limit(1);

    if (existing) {
      return reply.code(400).send({ error: '已关注该用户' });
    }

    await db.insert(follows).values({
      followerId: request.user.id,
      followingId: targetUser.id,
    });

    return { message: 'Successfully followed user' };
  });

  // 取消关注用户
  fastify.delete('/:username/follow', {
    preHandler: [fastify.authenticate],
    schema: {
      tags: ['users'],
      description: '取消关注用户',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            message: { type: 'string' },
          },
        },
      },
    },
  }, async (request, reply) => {
    const { username } = request.params;

    const [targetUser] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (!targetUser) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    await db
      .delete(follows)
      .where(and(eq(follows.followerId, request.user.id), eq(follows.followingId, targetUser.id)));

    return { message: 'Successfully unfollowed user' };
  });

  // 获取用户粉丝
  fastify.get('/:username/followers', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['users'],
      description: '获取用户粉丝',
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
        },
      },
    },
  }, async (request, reply) => {
    const { username } = request.params;
    const { page = 1, limit = 20 } = request.query;
    const offset = (page - 1) * limit;

    const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const followers = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        avatar: users.avatar,
        isBanned: users.isBanned,
        followedAt: follows.createdAt,
      })
      .from(follows)
      .innerJoin(users, eq(follows.followerId, users.id))
      .where(eq(follows.followingId, user.id))
      .orderBy(desc(follows.createdAt))
      .limit(limit)
      .offset(offset);

    const canManageUsers = await fastify.permission.can(request, 'dashboard.users');
    followers.forEach((follower) => {
      if (follower.isBanned && !canManageUsers) {
        follower.avatar = null;
      }
      delete follower.isBanned;
    });

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(follows)
      .where(eq(follows.followingId, user.id));

    return { items: followers, page, limit, total };
  });

  // 获取用户关注列表
  fastify.get('/:username/following', {
    preHandler: [fastify.optionalAuth],
    schema: {
      tags: ['users'],
      description: '获取用户关注列表',
      params: {
        type: 'object',
        required: ['username'],
        properties: {
          username: { type: 'string' },
        },
      },
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 20, maximum: 100 },
        },
      },
    },
  }, async (request, reply) => {
    const { username } = request.params;
    const { page = 1, limit = 20 } = request.query;
    const offset = (page - 1) * limit;

    const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }

    const following = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        avatar: users.avatar,
        isBanned: users.isBanned,
        followedAt: follows.createdAt,
      })
      .from(follows)
      .innerJoin(users, eq(follows.followingId, users.id))
      .where(eq(follows.followerId, user.id))
      .orderBy(desc(follows.createdAt))
      .limit(limit)
      .offset(offset);

    const canManageUsers = await fastify.permission.can(request, 'dashboard.users');
    following.forEach((followedUser) => {
      if (followedUser.isBanned && !canManageUsers) {
        followedUser.avatar = null;
      }
      delete followedUser.isBanned;
    });

    const [{ count: total }] = await db
      .select({ count: count() })
      .from(follows)
      .where(eq(follows.followerId, user.id));

    return { items: following, page, limit, total };
  });
}
