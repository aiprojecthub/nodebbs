import { NextResponse } from 'next/server';

// Next.js 16 uses proxy.js instead of middleware.js
export function proxy(request) {
  const { pathname } = request.nextUrl;
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  // 在 Docker 环境中，这会读取 docker-compose 传入的 SERVER_API_URL (e.g., http://api:7100)
  const apiUrl = process.env.SERVER_API_URL || 'http://localhost:7100';

  // 处理 API 与上传资源代理
  if (
    pathname.startsWith('/api') ||
    pathname.startsWith('/uploads') ||
    pathname.startsWith('/docs/json')
  ) {
    const destinationUrl = new URL(pathname, apiUrl);
    destinationUrl.search = request.nextUrl.search;
    return NextResponse.rewrite(destinationUrl);
  }

  // 安全覆写内部路径 Header（防止外部伪造），供 RootLayout SSR 做路径守卫与 <head> 站长标签判定
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-request-pathname', cleanPath);

  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

export const config = {
  // 拦截页面与 API 代理；跳过 Next.js 静态打包资源与内置图标
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|apple-touch-icon\\.png|logo\\.svg).*)',
  ],
};
