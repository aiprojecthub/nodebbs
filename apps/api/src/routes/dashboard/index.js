import db from '../../db/index.js';
import { users } from '../../db/schema.js';
import { eq, count } from 'drizzle-orm';

export default async function dashboardRoutes(fastify) {
  // 获取统计数据（仅管理员可访问）
  // 底座仅统计核心用户数，各业务模块统计项通过 fastify.dashboardStats.register() 注入。
  fastify.get('/stats', {
    preHandler: [fastify.requirePermission('dashboard.access')],
    schema: {
      tags: ['dashboard', 'admin'],
      description: '获取管理后台统计数据（仅管理员）',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'object',
          additionalProperties: true,
          properties: {
            totalUsers: { type: 'number' },
          },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const [[usersCount], moduleStats] = await Promise.all([
        db
          .select({ count: count() })
          .from(users)
          .where(eq(users.isDeleted, false)),
        fastify.dashboardStats ? fastify.dashboardStats.collect() : Promise.resolve({}),
      ]);

      return {
        totalUsers: usersCount.count,
        ...moduleStats,
      };
    } catch (error) {
      fastify.log.error(error, '获取统计数据失败');
      return reply.code(500).send({ error: '获取统计数据失败' });
    }
  });
}
