import reportRoutes from './reports.js';
import userModerationRoutes from './users.js';
import queueModerationRoutes from './queue.js';

/**
 * 治理与审核路由聚合入口（挂载于 /api/moderation）
 * - reports.js：举报治理平台（/reports/*、/report-cases/*）
 * - users.js：用户封禁与角色处置（/users/:id/*）
 * - queue.js：通用内容审核队列与策略配置（/queue/*、/config）
 */
export default async function moderationRoutes(fastify) {
  fastify.register(reportRoutes);
  fastify.register(userModerationRoutes);
  fastify.register(queueModerationRoutes);
}
