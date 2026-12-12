import Link from '@/components/common/Link';
import { ChevronRight, Hash, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TopicList } from '@/modules/forum/components/topic/TopicList';
import { TopicSortTabs } from '@/modules/forum/components/topic/TopicSortTabs';
import TopicFeed from '@/modules/forum/ui/components/TopicFeed';

/**
 * 标签详情页
 * 与版块详情页统一面包屑、图标语汇（Hash）与快捷发帖入口
 */
export default function TagView({ tag, sort, data, page, totalPages, limit }) {
  return (
    <div>
        {/* 可见面包屑导航 */}
        <nav aria-label="面包屑导航" className="flex items-center flex-wrap gap-1.5 text-xs text-muted-foreground mb-3">
          <Link href="/" className="hover:text-foreground transition-colors">
            首页
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
          <Link href="/tags" className="hover:text-foreground transition-colors">
            标签广场
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
          <span className="text-foreground font-medium truncate">#{tag.name}</span>
        </nav>

        {/* 标签信息头部 */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 bg-primary/10 rounded-lg shrink-0 mt-0.5">
              <Hash className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5 flex-wrap">
                <span className="truncate">{tag.name}</span>
                <Badge variant="secondary" className="text-xs font-normal tabular-nums">
                  {data.total} 个话题
                </Badge>
              </h1>
              {tag.description && (
                <p className="mt-1 text-sm text-muted-foreground">{tag.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
            <TopicSortTabs defaultValue={sort} className="w-auto" />
            <Link href={`/create?tag=${encodeURIComponent(tag.name)}`}>
              <Button size="sm" variant="outline" className="h-9 gap-1 text-xs">
                <Plus className="h-3.5 w-3.5" />
                发话题
              </Button>
            </Link>
          </div>
        </div>

        <TopicList
          initialData={data.items}
          total={data.total}
          currentPage={page}
          totalPages={totalPages}
          limit={limit}
          showPagination={true}
          useUrlPagination={true}
          component={TopicFeed}
        />
      </div>
  );
}
