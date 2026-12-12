import { Skeleton } from '@/components/ui/skeleton';

export function TopicSkeleton() {
  return (
    <div className="flex gap-6 w-full items-start" aria-busy="true" aria-label="话题加载中">
      {/* 主内容区（与 TopicView / TopicContent 宽度和间距保持一致） */}
      <div className="flex-1 min-w-0">
        {/* 话题标题 + 面包屑 + 元信息骨架 */}
        <div className="mb-5 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-3.5 w-8" />
              <Skeleton className="h-3.5 w-14" />
              <Skeleton className="h-3.5 w-16" />
            </div>
            <Skeleton className="h-8 sm:h-9 w-3/4" />
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Skeleton className="xl:hidden h-6 w-6 rounded-full shrink-0" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-16" />
          </div>
        </div>

        {/* 话题内容骨架 */}
        <div className="card-base mb-5">
          <div className="px-4 sm:px-6 py-4 sm:py-5 space-y-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <div className="pt-4 space-y-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
            {/* 底部按钮 */}
            <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-border/50">
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-8 w-16" />
            </div>
          </div>
        </div>

        {/* 回复列表骨架（统一卡片容器 + 分割线） */}
        <div className="card-base">
          <div className="flex items-center px-4 sm:px-6 py-3 border-b border-border/60 bg-muted/25 rounded-t-[calc(var(--radius)-1px)]">
            <Skeleton className="h-5 w-24" />
          </div>

          <div className="divide-y divide-border/60">
            {[1, 2, 3].map((i) => (
              <div key={i} className="px-4 sm:px-6 py-4 sm:py-5">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-start gap-3">
                    <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                    <div className="space-y-1.5 pt-0.5">
                      <Skeleton className="h-4 w-24 sm:w-32" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  </div>
                  <Skeleton className="h-4 w-8" />
                </div>
                <div className="pl-0 sm:pl-13 space-y-2.5">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <div className="flex items-center justify-between pt-1">
                    <Skeleton className="h-7 w-16 rounded-full" />
                    <Skeleton className="h-7 w-20" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 右侧边栏骨架（与 TopicView 右栏宽度及内外边距完全对齐） */}
      <aside className="hidden xl:block w-[calc(16rem+0.5rem)] -mx-1 px-1 -mt-1 pt-1 pb-1 shrink-0 space-y-4">
        {/* 操作按钮：关注 + 收藏 + 更多 */}
        <div className="flex gap-2">
          <Skeleton className="h-8 flex-1" />
          <Skeleton className="h-8 flex-1" />
          <Skeleton className="h-8 w-9 shrink-0" />
        </div>

        {/* 作者卡片（banner 变体） */}
        <div className="card-base overflow-hidden">
          <div className="h-16 bg-muted/50" />
          <div className="px-4 pb-4 flex flex-col items-center gap-3 -mt-8">
            <Skeleton className="h-16 w-16 rounded-full border-2 border-card" />
            <div className="flex flex-col items-center gap-1.5">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-14" />
            </div>
          </div>
        </div>

        {/* 阅读进度卡片 */}
        <div className="card-base p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-4 w-8" />
          </div>
          <Skeleton className="h-1.5 w-full rounded-full" />
          <div className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-14" />
          </div>
        </div>

        {/* 标签卡片 */}
        <div className="card-base">
          <div className="px-3 py-2 border-b border-border">
            <Skeleton className="h-4 w-10" />
          </div>
          <div className="p-3 flex flex-wrap gap-2">
            <Skeleton className="h-5 w-14 rounded-md" />
            <Skeleton className="h-5 w-16 rounded-md" />
            <Skeleton className="h-5 w-12 rounded-md" />
          </div>
        </div>
      </aside>
    </div>
  );
}
