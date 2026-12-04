// 容器与负载均衡探活端点：不触发首页 SSR，也不请求后端 API，避免探活产生多余负载
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { status: 'ok' },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
