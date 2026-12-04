import {
  getPublicBaseUrl,
  fetchSitemapStats,
  getShardChunk,
  buildSitemapIndex,
  xmlResponse,
} from '@/lib/server/sitemap';

// 运行时动态生成，避免构建期无后端 API 或读取 cookies/headers 时触发静态预渲染异常
export const dynamic = 'force-dynamic';

export async function GET() {
  const base = await getPublicBaseUrl();
  const { maxTopicId } = await fetchSitemapStats();
  const chunk = getShardChunk();
  const shardCount = maxTopicId ? Math.ceil(maxTopicId / chunk) : 0;

  const ids = ['core'];
  for (let i = 0; i < shardCount; i += 1) {
    ids.push(`topics-${i}`);
  }

  const locs = ids.map((id) => `${base}/sitemaps/${id}.xml`);
  return xmlResponse(buildSitemapIndex(locs));
}
