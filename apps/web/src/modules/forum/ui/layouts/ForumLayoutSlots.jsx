'use client';

import { useForumTheme } from '@/contexts/ThemeContext';
import {
  BIDIRECTIONAL_STICKY_CLASS,
  useBidirectionalSticky,
} from '@/hooks/useBidirectionalSticky';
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
  const visible = layout?.showRightSidebar !== false;
  const sidebarRef = useBidirectionalSticky({ enabled: visible });

  if (!visible) {
    return null;
  }

  return (
    <aside
      ref={sidebarRef}
      data-nb="right-sidebar"
      className={cn(
        'hidden xl:flex flex-col w-64 shrink-0 gap-4',
        BIDIRECTIONAL_STICKY_CLASS,
        className,
      )}
    >
      {children}
    </aside>
  );
}
