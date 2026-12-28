import { readFile } from 'fs/promises';
import { join } from 'path';
import { dirname } from '../utils/index.js';
import db from '../db/index.js';
import { users } from '../db/schema.js';
import { and, eq, count } from 'drizzle-orm';

const __dirname = dirname(import.meta.url);
const pkg = JSON.parse(
  await readFile(join(__dirname, '../../package.json'), 'utf-8')
);

const PUBLIC_STATS_CACHE_KEY = 'stats:public';
const PUBLIC_STATS_CACHE_TTL = 60; // 秒

export default async function rootRoutes(fastify) {
  // 健康检查（豁免全局访问限速，避免 K8s/LB 高频探针误触 429）
  fastify.get(
    '/',
    {
      config: { rateLimit: false, skipOnlineTracking: true },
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

  // 站点公开统计（仅统计未删除且未封禁用户，业务模块按 public 口径汇总）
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
      try {
        const canViewStats = await fastify.permission.can(request, 'system.stats');
        if (!canViewStats) {
          return reply.code(404).send({});
        }

        const fetchPublicStats = async () => {
          const [[{ count: totalUsers }], moduleStats] = await Promise.all([
            db
              .select({ count: count() })
              .from(users)
              .where(and(eq(users.isDeleted, false), eq(users.isBanned, false))),
            fastify.dashboardStats
              ? fastify.dashboardStats.collect({ scope: 'public' })
              : Promise.resolve({}),
          ]);
          return { ...moduleStats, totalUsers };
        };

        const [stats, onlineStats] = await Promise.all([
          fastify.cache
            ? fastify.cache.remember(
                PUBLIC_STATS_CACHE_KEY,
                PUBLIC_STATS_CACHE_TTL,
                fetchPublicStats
              )
            : fetchPublicStats(),
          fastify.getOnlineStats(),
        ]);

        return {
          ...stats,
          online: onlineStats,
        };
      } catch (error) {
        fastify.log.error(error, '获取站点统计失败');
        return reply.code(500).send({ error: '获取站点统计失败' });
      }
    }
  );

  // 前端在线活跃心跳（游客仅通过此接口计入，登录用户同步续期并返回最新在线统计）
  fastify.post(
    '/online/ping',
    {
      preHandler: [fastify.optionalAuth],
      config: {
        skipOnlineTracking: true,
        rateLimitTier: 'read',
      },
      schema: {
        tags: ['system'],
        description: '前端在线活跃心跳上报',
        response: {
          200: {
            type: 'object',
            properties: {
              online: {
                type: 'object',
                properties: {
                  members: { type: 'number' },
                  guests: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
            additionalProperties: true,
          },
        },
      },
    },
    async (request, reply) => {
      try {
        await fastify.trackOnlinePing(request);

        const canViewStats = await fastify.permission.can(request, 'system.stats');
        if (!canViewStats) {
          return {};
        }

        const online = await fastify.getOnlineStats();
        return { online };
      } catch (error) {
        request.log.warn({ err: error }, '处理在线心跳失败');
        return reply.code(500).send({ error: '在线状态上报失败' });
      }
    }
  );
}
