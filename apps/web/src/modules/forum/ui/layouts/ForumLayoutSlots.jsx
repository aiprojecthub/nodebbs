'use client';

import { useForumTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

/**
 * 响应 navPosition（左侧常驻导航 / 顶部水平导航）与容器宽度配置的前台主体框架
 */
export function ForumPageFrame({ sidebar, children }) {
  const { layout } = useForumTheme();
  const showLeftSidebar = layout?.navPosition !== 'top';

  return (
    <div
      data-nb="page-layout"
      data-nb-nav={layout?.navPosition || 'sidebar'}
      className="forum-container px-4 sm:px-6 lg:px-8 flex gap-6 items-start pt-6 pb-12"
    >
      {showLeftSidebar && sidebar}
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

/**
 * 响应 showRightSidebar 配置的右侧栏插槽（内部仍可透传服务端 Suspense 内容）
 */
export function ForumRightSidebarSlot({ children, className }) {
  const { layout } = useForumTheme();
  if (layout?.showRightSidebar === false) {
    return null;
  }

  return (
    <aside
      data-nb="right-sidebar"
      className={cn(
        'hidden xl:flex flex-col w-[calc(16rem+0.5rem)] -mx-1 px-1 -mt-1 pt-1 pb-1 shrink-0 sticky top-[calc(var(--header-offset)-0.25rem)] max-h-[calc(100vh-var(--header-offset)-1.25rem)] overflow-y-auto gap-4',
        className
      )}
    >
      {children}
    </aside>
  );
}
