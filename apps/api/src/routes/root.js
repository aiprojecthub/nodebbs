import { readFile } from 'fs/promises';
import { join } from 'path';
import { dirname } from '../utils/index.js';
import db from '../db/index.js';
import { users } from '../db/schema.js';
import { eq, count } from 'drizzle-orm';

const __dirname = dirname(import.meta.url);
const pkg = JSON.parse(
  await readFile(join(__dirname, '../../package.json'), 'utf-8')
);

export default async function rootRoutes(fastify) {
  // 健康检查
  fastify.get(
    '/',
    {
      schema: {
        tags: ['system'],
        description: '健康检查端点',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              version: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
        },
      },
    },
    async () => {
      return {
        status: 'ok',
        service: 'Nodebbs API',
        version: pkg.version,
        timestamp: new Date().toISOString(),
      };
    }
  );

  // 站点统计（底座仅统计用户数与在线人数，业务模块统计经 dashboardStats 注册表汇总）
  fastify.get(
    '/stats',
    {
      preHandler: [fastify.optionalAuth],
      schema: {
        tags: ['system'],
        description: '获取站点统计',
        response: {
          200: {
            type: 'object',
            properties: {
              totalUsers: { type: 'number' },
            },
            additionalProperties: true,
          },
        },
      },
    },
    async (request, reply) => {
      const canViewStats = await fastify.permission.can(request, 'system.stats');
      if (!canViewStats) {
        return reply.code(404).send({});
      }

      const [[{ count: totalUsers }], moduleStats, onlineStats] = await Promise.all([
        db
          .select({ count: count() })
          .from(users)
          .where(eq(users.isDeleted, false)),
        fastify.dashboardStats ? fastify.dashboardStats.collect() : Promise.resolve({}),
        fastify.getOnlineStats(),
      ]);

      return {
        ...moduleStats,
        totalUsers,
        online: onlineStats,
      };
    }
  );
}
