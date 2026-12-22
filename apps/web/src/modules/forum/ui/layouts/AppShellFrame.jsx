'use client';

import { usePathname } from 'next/navigation';
import Link from '@/components/common/Link';
import RouteScrollReset from '@/components/common/RouteScrollReset';
import { useForumTheme } from '@/contexts/ThemeContext';
import { isDashboardPath } from '@/lib/theme';
import { isSameTopicPath, isTopicFloorPath } from '@/utils/topicHref';
import { clientExtensionRegistry } from '@/extensions/client';
import ForumAnnouncementBar from '@/modules/forum/ui/components/ForumAnnouncementBar';

// 话题非首楼直达路由（/topic/:id/:postNumber，postNumber > 1）及同话题楼层间原地切换由 useTopicDetail 接管定位
function shouldSkipForumScrollReset(pathname, prevPathname) {
  return isTopicFloorPath(pathname) || isSameTopicPath(pathname, prevPathname);
}

/**
 * 区分前台业务外壳与管理后台独立工作台外壳：
 * - /dashboard 路由下直接交由 dashboard/layout.js 承载专属 Admin Shell，不挂载前台 Header/Footer；
 * - 其余路由正常渲染前台外壳（Header / Banners / main / Footer），并标记稳定语义属性 data-nb="app-shell"。
 */
export default function AppShellFrame({ header, banners, footer, children }) {
  const pathname = usePathname();
  const { isSafeThemeMode } = useForumTheme();
  const isDashboard = isDashboardPath(pathname);
  const isViewportLocked = clientExtensionRegistry.isViewportLockedPath(pathname);

  if (isDashboard) {
    return <>{children}</>;
  }

  return (
    <div
      data-nb="app-shell"
      data-nb-viewport={isViewportLocked ? 'locked' : undefined}
      className={
        isViewportLocked
          ? 'h-dvh overflow-hidden bg-background text-foreground flex flex-col font-sans'
          : 'min-h-screen bg-background text-foreground flex flex-col font-sans'
      }
      style={{ '--header-offset': '5.5rem' }}
    >
      {isSafeThemeMode && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 text-foreground text-xs px-4 py-2 text-center shrink-0">
          当前处于主题安全模式（<code>?safe_theme=1</code>），已临时禁用自定义 CSS。
          <Link href="/dashboard/appearance" className="underline ml-2 font-medium text-primary">
            前往外观主题修复
          </Link>
        </div>
      )}
      <ForumAnnouncementBar />
      {header}
      {banners}
      <main
        data-nb="main"
        className={
          isViewportLocked
            ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
            : 'flex-1 flex flex-col'
        }
      >
        {children}
      </main>
      {!isViewportLocked && footer}
      <RouteScrollReset shouldSkip={shouldSkipForumScrollReset} />
    </div>
  );
}
