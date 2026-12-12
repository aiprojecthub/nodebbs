import { getApiBaseUrl } from '@/lib/api-url';

// 运行时动态获取 RSS 2.0 XML，避免构建期无后端 API 导致预渲染失败
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category')?.trim();
  const limit = searchParams.get('limit')?.trim();

  const upstreamParams = new URLSearchParams();
  if (category) upstreamParams.set('category', category);
  if (limit) upstreamParams.set('limit', limit);

  const queryString = upstreamParams.toString();
  const upstreamUrl = `${getApiBaseUrl()}/rss/feed${queryString ? `?${queryString}` : ''}`;

  try {
    const res = await fetch(upstreamUrl, {
      headers: { Accept: 'application/rss+xml, application/xml' },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    });

    if (res.status === 404) {
      return new Response('Not Found', { status: 404 });
    }

    if (!res.ok) {
      return new Response('Failed to generate RSS feed', { status: 502 });
    }

    const xml = await res.text();
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
      },
    });
  } catch (error) {
    console.error('[rss.xml] failed to proxy RSS feed:', error);
    return new Response('RSS feed temporarily unavailable', { status: 503 });
  }
}
