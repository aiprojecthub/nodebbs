import db from '#core/db/index.js';
import { topics, posts, categories } from '#modules/forum/db/schema.js';
import { users } from '#core/db/schema.js';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { getPublicCategoryIds } from '../sitemap/index.js';
import { stripProtectedBlocks } from '../../services/visibilityService.js';

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toSummary(markdown) {
  return stripProtectedBlocks(markdown)
    .replace(/::[a-zA-Z][\w-]*\{[^}]*\}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * RSS 2.0 订阅源路由（挂载于 /api/rss）
 * 仅输出匿名可见的公开且已审核通过的话题，严禁泄露私有/待审/隐藏内容。
 */
export default async function rssRoutes(fastify) {
  fastify.get('/feed', {
    config: { skipOnlineTracking: true },
    schema: {
      tags: ['rss'],
      description: '获取最新公开话题 RSS 2.0 XML 订阅源',
      querystring: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          limit: { type: 'number', minimum: 1, maximum: 50, default: 30 },
        },
      },
    },
  }, async (request, reply) => {
    const { category: categorySlug, limit = 30 } = request.query;

    const [siteNameSetting, siteDescSetting, siteUrlSetting] = await Promise.all([
      fastify.settings?.get?.('site_name').catch(() => null),
      fastify.settings?.get?.('site_description').catch(() => null),
      fastify.settings?.get?.('site_url').catch(() => null),
    ]);

    const siteName = siteNameSetting || 'NodeBBS';
    const siteDesc = siteDescSetting || '现代化企业级开源社区';
    const baseUrl = String(siteUrlSetting || `${request.protocol}://${request.hostname}`).replace(/\/+$/, '');

    // 强制以匿名上下文计算公开分类
    const guestReq = { ...request, user: null };
    let categoryIds = await getPublicCategoryIds(fastify, guestReq);
    let channelTitle = siteName;
    let channelLink = baseUrl;

    if (categorySlug) {
      const [cat] = await db
        .select({ id: categories.id, name: categories.name, slug: categories.slug })
        .from(categories)
        .where(eq(categories.slug, categorySlug))
        .limit(1);
      if (!cat || !categoryIds.includes(cat.id)) {
        return reply.code(404).send({ error: '分类不存在' });
      }
      categoryIds = [cat.id];
      channelTitle = `${cat.name} - ${siteName}`;
      channelLink = `${baseUrl}/categories/${cat.slug}`;
    }

    let items = [];
    if (categoryIds.length > 0) {
      items = await db
        .select({
          id: topics.id,
          title: topics.title,
          createdAt: topics.createdAt,
          categoryName: categories.name,
          authorName: users.name,
          username: users.username,
          rawContent: posts.rawContent,
        })
        .from(topics)
        .innerJoin(categories, eq(topics.categoryId, categories.id))
        .innerJoin(users, eq(topics.userId, users.id))
        .leftJoin(posts, and(eq(posts.topicId, topics.id), eq(posts.postNumber, 1)))
        .where(
          and(
            eq(topics.isDeleted, false),
            eq(topics.approvalStatus, 'approved'),
            eq(users.isBanned, false),
            inArray(topics.categoryId, categoryIds)
          )
        )
        .orderBy(desc(topics.createdAt))
        .limit(limit);
    }

    const itemsXml = items
      .map((item) => {
        const link = `${baseUrl}/topic/${item.id}`;
        const summary = toSummary(item.rawContent);
        const pubDate = new Date(item.createdAt).toUTCString();
        const author = item.authorName || item.username;
        return [
          '    <item>',
          `      <title>${escapeXml(item.title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
          `      <category>${escapeXml(item.categoryName)}</category>`,
          `      <author>${escapeXml(author)}</author>`,
          `      <description>${escapeXml(summary)}</description>`,
          '    </item>',
        ].join('\n');
      })
      .join('\n');

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
      '  <channel>',
      `    <title>${escapeXml(channelTitle)}</title>`,
      `    <link>${escapeXml(channelLink)}</link>`,
      `    <description>${escapeXml(siteDesc)}</description>`,
      '    <language>zh-CN</language>',
      `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
      `    <atom:link href="${escapeXml(`${baseUrl}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
      itemsXml,
      '  </channel>',
      '</rss>',
    ].join('\n');

    return reply
      .header('Content-Type', 'application/rss+xml; charset=utf-8')
      .header('Cache-Control', 'public, max-age=600')
      .send(xml);
  });
}
