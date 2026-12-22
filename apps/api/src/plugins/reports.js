import fp from 'fastify-plugin';
import { ReportService } from '../services/reports/reportService.js';
import { createUserReportTarget } from '../services/reports/userAdapter.js';

/**
 * 通用举报治理插件
 *
 * - 装饰 fastify.reports（ReportService 实例）
 * - 注册底座内置 'user' 举报目标
 * - 业务模块（如 forum）与扩展（如 conversations）通过 fastify.reports.registerTarget() 注入各自适配器
 * - 向 fastify.dashboardStats 注入待处理举报案件数（供管理后台概览展示）
 */
async function reportsPlugin(fastify) {
  const service = new ReportService(fastify);
  const userTarget = createUserReportTarget();
  service.registerTarget(userTarget.type, userTarget);

  fastify.decorate('reports', service);

  if (fastify.dashboardStats) {
    fastify.dashboardStats.register('reports', async ({ scope = 'dashboard' } = {}) => {
      if (scope !== 'dashboard') return {};
      const pendingReportCases = await service.getPendingCount();
      return { pendingReportCases };
    });
  }

  fastify.log.info(`[举报管理] 服务已注册（内置目标: ${service.listTargetTypes().join(', ')}）`);
}

export default fp(reportsPlugin, {
  name: 'reports',
  dependencies: ['db', 'event-bus', 'oplog', 'notification', 'registries'],
});
