import { listPublishedPages } from '../../services/pageService.js';

/**
 * 底座 Sitemap 路由
 *
 * 底座仅输出静态页面（pages）并汇总业务模块通过 fastify.sitemap 注册的分片统计与目录数据；
 * 具体业务分片端点（如 /api/sitemap/topics）由各业务模块自行注册。
 */
export default async function sitemapRoutes(fastify) {
  // 分片统计（由业务模块注册统计字段，如 forum 提供 topicCount / maxTopicId）
  fastify.get(
    '/stats',
    {
      config: { skipOnlineTracking: true },
      preHandler: [fastify.optionalAuth],
      schema: { tags: ['sitemap'], description: 'sitemap 分片统计' },
    },
    async (request) => {
      const moduleStats = fastify.sitemap
        ? await fastify.sitemap.collectStats(request)
        : {};
      return moduleStats;
    }
  );

  // 已发布静态页面 + 各业务模块目录（如分类/标签）
  fastify.get(
    '/taxonomy',
    {
      config: { skipOnlineTracking: true },
      preHandler: [fastify.optionalAuth],
      schema: { tags: ['sitemap'], description: 'sitemap 页面与目录' },
    },
    async (request) => {
      const [pageRows, moduleTaxonomy] = await Promise.all([
        listPublishedPages(),
        fastify.sitemap ? fastify.sitemap.collectTaxonomy(request) : Promise.resolve({}),
      ]);

      return {
        ...moduleTaxonomy,
        pages: pageRows.map((p) => ({ slug: p.slug, lastmod: p.updatedAt || null })),
      };
    }
  );
}
