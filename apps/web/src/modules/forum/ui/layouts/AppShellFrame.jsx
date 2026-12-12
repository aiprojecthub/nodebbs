'use client';

import { usePathname } from 'next/navigation';

/**
 * 区分前台业务外壳与管理后台独立工作台外壳：
 * - /dashboard 路由下直接交由 dashboard/layout.js 承载专属 Admin Shell，不挂载前台 Header/Footer；
 * - 其余路由正常渲染前台外壳（Header / Banners / main / Footer）。
 */
export default function AppShellFrame({ header, banners, footer, children }) {
  const pathname = usePathname();
  const isDashboard = pathname === '/dashboard' || pathname.startsWith('/dashboard/');

  if (isDashboard) {
    return <>{children}</>;
  }

  return (
    <div
      className="min-h-screen bg-background text-foreground flex flex-col font-sans"
      style={{ '--header-offset': '5.5rem' }}
    >
      {header}
      {banners}
      <main className="flex-1 flex flex-col">{children}</main>
      {footer}
    </div>
  );
}
