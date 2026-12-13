import { BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Pager } from '@/components/common/Pagination';
import { SearchTopicItem } from '@/modules/forum/ui/components/search/SearchTopicItem';

/**
 * 话题搜索结果 Tab 组件
 * 与页面搜索栏左/右完全对齐，统一使用 .card-base 与骨架屏
 */
export function SearchTopicsTab({
  loading,
  results,
  onLoadPage,
  searchQuery,
  hasActiveFilters = false,
  onResetFilters,
}) {
  const { items, total, page, limit } = results;

  if (loading) {
    return (
      <div className="card-base divide-y divide-border/60 animate-pulse" aria-busy="true">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="p-4 flex items-start gap-3">
            <div className="h-9 w-9 rounded-full bg-muted shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-3/4 rounded bg-muted" />
              <div className="h-3.5 w-full rounded bg-muted" />
              <div className="h-3 w-40 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="card-base text-center py-16 px-4">
        <BookOpen className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
        <div className="text-base font-semibold mb-1 text-foreground">
          未找到相关话题
        </div>
        <p className="text-sm text-muted-foreground">
          {hasActiveFilters
            ? '当前筛选条件下没有匹配结果，可尝试放宽筛选或更换关键词'
            : '尝试使用不同的关键词搜索'}
        </p>
        {hasActiveFilters && onResetFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetFilters}
            className="mt-4"
          >
            清除筛选条件
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground tabular-nums">
        搜索 <span className="font-medium text-foreground">{searchQuery}</span> 共 {total} 条结果
      </div>

      <div className="card-base overflow-hidden">
        <div className="divide-y divide-border/60">
          {items.map((topic) => (
            <SearchTopicItem
              key={topic.id}
              topic={topic}
              keyword={searchQuery}
            />
          ))}
        </div>
      </div>

      {total > limit && (
        <Pager
          total={total}
          page={page}
          pageSize={limit}
          onPageChange={(p) => onLoadPage('topics', p)}
        />
      )}
    </div>
  );
}
