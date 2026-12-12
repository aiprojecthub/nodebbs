import { Suspense } from 'react';
import { getStatsData, getTagsData } from '@/modules/forum/server';
import { AdSlot } from '@/extensions/ads/components';
import RightSidebar from '@/modules/forum/ui/components/RightSidebar';

async function RightSidebarContent() {
  const [stats, hotTags] = await Promise.all([
    getStatsData(),
    getTagsData({ limit: 10 }),
  ]);
  return <RightSidebar stats={stats} hotTags={hotTags} />;
}

function RightSidebarSkeleton() {
  return (
    <div className="flex flex-col gap-4 w-full animate-pulse" aria-hidden="true">
      <div className="card-base p-4 space-y-2.5">
        <div className="h-4 w-20 rounded bg-muted" />
        <div className="h-3 w-full rounded bg-muted" />
        <div className="h-3 w-4/5 rounded bg-muted" />
      </div>
      <div className="card-base p-4 space-y-3">
        <div className="h-4 w-20 rounded bg-muted" />
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-6 w-14 rounded-md bg-muted" />
          ))}
        </div>
      </div>
      <div className="card-base p-4 space-y-3">
        <div className="h-4 w-20 rounded bg-muted" />
        <div className="grid grid-cols-3 gap-2">
          <div className="h-10 rounded bg-muted" />
          <div className="h-10 rounded bg-muted" />
          <div className="h-10 rounded bg-muted" />
        </div>
        <div className="pt-3 border-t border-border/50">
          <div className="h-3.5 w-28 rounded bg-muted" />
        </div>
      </div>
    </div>
  );
}

/**
 * SidebarLayout（服务端组件）
 * 负责右栏(未登录引导 / 关于社区 / 热门标签 / 社区数据) + 主体横幅广告。
 * 列表型 View(Home/Category/Categories/Tags/Tag/Rank) 通过它接入默认右栏。
 * 详情/特殊 View(Topic/User/Search) 自行布局，不走本 layout。
 * 右栏在 xl(1280px+) 显示，保证 lg(1024px) 笔电端主列表拥有充裕阅读宽度。
 * 右栏数据通过 Suspense 并行流式加载，避免阻塞路由组 layout 切换时的即时渲染。
 */
export default function SidebarLayout({ children }) {
  return (
    <div className="flex flex-col gap-6">
      <AdSlot slotCode="home_header_banner" className="rounded-lg" />
      <div className="flex gap-6 items-start">
        <div className="flex-1 min-w-0 flex flex-col gap-6">
          {children}
        </div>

        <aside className="hidden xl:flex flex-col w-[calc(16rem+0.5rem)] -mx-1 px-1 -mt-1 pt-1 pb-1 shrink-0 sticky top-(--header-offset) max-h-[calc(100vh-var(--header-offset)-1.5rem)] overflow-y-auto gap-4">
          <AdSlot slotCode="home_sidebar_top" />
          <Suspense fallback={<RightSidebarSkeleton />}>
            <RightSidebarContent />
          </Suspense>
          <AdSlot slotCode="home_sidebar_bottom" />
        </aside>
      </div>
      <AdSlot slotCode="home_footer_banner" className="rounded-lg" />
    </div>
  );
}
