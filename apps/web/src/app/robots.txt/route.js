import { NextResponse } from 'next/server';
import { getPageBySlug } from '@/lib/server/pages';
import { getPublicBaseUrl } from '@/lib/server/sitemap';

// 运行时动态生成，避免构建期无后端 API 或读取 cookies/headers 时触发静态预渲染异常
export const dynamic = 'force-dynamic';

const DEFAULT_DISALLOW_PATHS = [
  '/dashboard',
  '/profile',
  '/auth',
  '/create',
  '/search',
  '/api',
];

function buildDefaultRobotsTxt(base) {
  const lines = [
    'User-Agent: *',
    'Allow: /',
    ...DEFAULT_DISALLOW_PATHS.map((path) => `Disallow: ${path}`),
  ];

  if (base) {
    lines.push(`Host: ${base}`);
    lines.push(`Sitemap: ${base}/sitemap.xml`);
  }

  return `${lines.join('\n')}\n`;
}

export async function GET() {
  let customPage = null;

  try {
    // 优先查询后台自定义 robots.txt（公开访问仅命中已发布页面，管理员可带 Cookie 预览草稿）
    customPage = await getPageBySlug('robots.txt');
  } catch (error) {
    console.error('[robots.txt] 获取自定义页面失败，回退默认配置:', error);
  }

  const content =
    customPage && customPage.type === 'text'
      ? customPage.content
      : buildDefaultRobotsTxt(await getPublicBaseUrl());

  return new NextResponse(content, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
