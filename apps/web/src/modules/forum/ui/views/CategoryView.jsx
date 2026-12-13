import { ChevronRight, Lock, Plus } from 'lucide-react';
import Link from '@/components/common/Link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TopicList } from '@/modules/forum/components/topic/TopicList';
import { TopicSortTabs } from '@/modules/forum/components/topic/TopicSortTabs';
import TopicFeed from '@/modules/forum/ui/components/TopicFeed';

/**
 * 版块详情页
 * 包含可见面包屑、话题计数、子版块快捷导览与预选当前版块的发布入口
 */
export default function CategoryView({
  category,
  parentCategory = null,
  subcategories = [],
  sort,
  data,
  page,
  totalPages,
  limit,
}) {
  return (
    <div>
        {/* 可见面包屑导航 */}
        <nav aria-label="面包屑导航" className="flex items-center flex-wrap gap-1.5 text-xs text-muted-foreground mb-3">
          <Link href="/" className="hover:text-foreground transition-colors">
            首页
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
          <Link href="/categories" className="hover:text-foreground transition-colors">
            版块导航
          </Link>
          {parentCategory && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
              <Link
                href={`/categories/${parentCategory.slug}`}
                className="hover:text-foreground transition-colors"
              >
                {parentCategory.name}
              </Link>
            </>
          )}
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
          <span className="text-foreground font-medium truncate">{category.name}</span>
        </nav>

        {/* 版块头部 */}
        <div data-nb="category-header" className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className="w-3 h-3 rounded-full shrink-0 bg-primary/70"
                style={category.color ? { backgroundColor: category.color } : undefined}
              />
              <h1 className="text-2xl font-bold text-foreground tracking-tight">
                {category.name}
              </h1>
              {(category.isPrivate || category.effectiveIsPrivate) && (
                <Badge variant="outline" className="text-xs font-normal gap-1 text-muted-foreground">
                  <Lock className="h-3 w-3" />
                  私有版块
                </Badge>
              )}
              <Badge variant="secondary" className="text-xs font-normal tabular-nums">
                {data.total} 个话题
              </Badge>
            </div>
            {category.description && (
              <p className="text-sm text-muted-foreground mt-1">{category.description}</p>
            )}
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
            <TopicSortTabs defaultValue={sort} className="w-auto" />
            <Link href={`/create?category=${category.id}`}>
              <Button size="sm" variant="outline" className="h-9 gap-1 text-xs">
                <Plus className="h-3.5 w-3.5" />
                发话题
              </Button>
            </Link>
          </div>
        </div>

        {/* 子版块快捷条 */}
        {subcategories.length > 0 && (
          <div className="mb-4 flex items-center flex-wrap gap-2">
            <span className="text-xs text-muted-foreground mr-0.5">子版块：</span>
            {subcategories.map((sub) => (
              <Link
                key={sub.id}
                href={`/categories/${sub.slug}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-border bg-card hover:bg-muted/60 hover:border-primary/40 transition-colors"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0 bg-primary/60"
                  style={sub.color ? { backgroundColor: sub.color } : undefined}
                />
                {(sub.isPrivate || sub.effectiveIsPrivate) && (
                  <Lock className="h-3 w-3 text-muted-foreground shrink-0" aria-label="私有版块" />
                )}
                <span className="font-medium text-foreground">{sub.name}</span>
                {typeof sub.topicCount === 'number' && (
                  <span className="text-muted-foreground tabular-nums">{sub.topicCount}</span>
                )}
              </Link>
            ))}
          </div>
        )}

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
