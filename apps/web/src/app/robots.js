import { getPublicBaseUrl } from '@/lib/server/sitemap';

// 运行时动态生成，避免构建期无后端 API 或读取 cookies/headers 时触发静态预渲染异常
export const dynamic = 'force-dynamic';

export default async function robots() {
  const base = await getPublicBaseUrl();
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/dashboard', '/profile', '/auth', '/create', '/search', '/api'],
    },
    sitemap: base ? `${base}/sitemap.xml` : undefined,
    host: base || undefined,
  };
}
