'use client';

import { useMemo, useState } from 'react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  FolderKanban,
  Lock,
  MessageSquare,
  Search,
  Sparkles,
  X,
} from 'lucide-react';

function formatCompact(num) {
  const n = Number(num) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

/**
 * 递归收集某主版块下的全部子孙版块（避免 3 级及以上子版块丢失）
 */
function flattenDescendants(subcategories = []) {
  const list = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      list.push(node);
      if (node.subcategories?.length) {
        walk(node.subcategories);
      }
    }
  };
  walk(subcategories);
  return list;
}

/**
 * 现代 2 列版块网格卡片（带实时搜索、子版块色点胶囊与整卡可点热区）
 */
export default function CategoriesGrid({ categories = [] }) {
  const [searchQuery, setSearchQuery] = useState('');
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const totalSubCount = useMemo(
    () =>
      categories.reduce(
        (sum, cat) => sum + flattenDescendants(cat.subcategories).length,
        0
      ),
    [categories]
  );

  const filteredCategories = useMemo(() => {
    if (!trimmedQuery) return categories;
    return categories.filter((cat) => {
      const selfMatch =
        cat.name?.toLowerCase().includes(trimmedQuery) ||
        cat.slug?.toLowerCase().includes(trimmedQuery) ||
        cat.description?.toLowerCase().includes(trimmedQuery);
      if (selfMatch) return true;

      return flattenDescendants(cat.subcategories).some(
        (sub) =>
          sub.name?.toLowerCase().includes(trimmedQuery) ||
          sub.slug?.toLowerCase().includes(trimmedQuery) ||
          sub.description?.toLowerCase().includes(trimmedQuery)
      );
    });
  }, [categories, trimmedQuery]);

  return (
    <div>
      {/* 页头：与标签广场、首页统一视觉节奏 */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">版块导航</h1>
          <p className="text-sm text-muted-foreground mt-1 tabular-nums">
            {trimmedQuery
              ? `找到 ${filteredCategories.length} 个匹配版块（共 ${categories.length} 个主版块）`
              : totalSubCount > 0
                ? `共 ${categories.length} 个主版块、${totalSubCount} 个子版块`
                : `探索社区全部 ${categories.length} 个版块`}
          </p>
        </div>

        {categories.length > 0 && (
          <div className="w-full sm:w-64 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              type="search"
              aria-label="搜索版块"
              placeholder="搜索版块或子版块..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-8 h-9"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空版块搜索"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {filteredCategories.length === 0 ? (
        <div className="card-base text-center py-16 px-4">
          {categories.length === 0 ? (
            <>
              <FolderKanban className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-foreground mb-1">暂无版块</h3>
              <p className="text-sm text-muted-foreground">社区还没有创建任何版块</p>
            </>
          ) : (
            <>
              <Search className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-foreground mb-1">没有找到匹配的版块</h3>
              <p className="text-sm text-muted-foreground">尝试更换关键词或清空搜索条件</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSearchQuery('')}
                className="mt-4"
              >
                清空搜索
              </Button>
            </>
          )}
        </div>
      ) : (
        <div data-nb="categories-grid" className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredCategories.map((category) => (
            <CategoryCard key={category.id} category={category} />
          ))}
        </div>
      )}
    </div>
  );
}

function CategoryCard({ category }) {
  const descendants = flattenDescendants(category.subcategories);
  const accentColor = category.color || 'var(--primary)';
  const totalTopics = category.totalTopics ?? category.topicCount ?? 0;
  const totalPosts = category.totalPosts ?? category.postCount ?? 0;

  return (
    <article data-nb="category-card" className="card-base relative flex flex-col justify-between p-4 sm:p-5 hover:bg-muted/35 hover:border-border/80 transition-colors group">
      <div>
        {/* 卡片头部：柔色圆点图标 + 名称/精选 + 统计 */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div
              aria-hidden="true"
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border border-border/50"
              style={{
                backgroundColor: category.color
                  ? `color-mix(in oklch, ${category.color} 14%, transparent)`
                  : 'color-mix(in oklch, var(--primary) 12%, transparent)',
              }}
            >
              <span
                className="w-3 h-3 rounded-full"
                style={{ backgroundColor: accentColor }}
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-base font-semibold text-foreground truncate">
                  <Link
                    href={`/categories/${category.slug}`}
                    className="group-hover:text-primary transition-colors before:absolute before:inset-0 before:z-0 focus-visible:outline-none focus-visible:underline"
                  >
                    {category.name}
                  </Link>
                </h2>
                {category.isFeatured && (
                  <Badge
                    variant="secondary"
                    className="h-5 px-1.5 text-xs font-normal gap-0.5 bg-primary/10 text-primary shrink-0"
                  >
                    <Sparkles className="w-3 h-3" />
                    精选
                  </Badge>
                )}
                {(category.isPrivate || category.effectiveIsPrivate) && (
                  <Badge
                    variant="outline"
                    className="h-5 px-1.5 text-xs font-normal gap-0.5 text-muted-foreground shrink-0"
                    title="受限访问的私有版块"
                  >
                    <Lock className="w-3 h-3" />
                    私有
                  </Badge>
                )}
              </div>

              <div className="flex items-center gap-2.5 mt-0.5 text-xs text-muted-foreground tabular-nums">
                <span title={`${totalTopics} 个话题`}>{formatCompact(totalTopics)} 话题</span>
                <span aria-hidden="true" className="text-border">·</span>
                <span title={`${totalPosts} 条回复`}>{formatCompact(totalPosts)} 回复</span>
              </div>
            </div>
          </div>
        </div>

        {/* 版块简介 */}
        {category.description && (
          <p className="text-sm text-muted-foreground mt-3 line-clamp-2 leading-relaxed">
            {category.description}
          </p>
        )}

        {/* 子版块胶囊入口 */}
        {descendants.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {descendants.map((sub) => {
              const subTopics = sub.totalTopics ?? sub.topicCount ?? 0;
              return (
                <Link
                  key={sub.id}
                  href={`/categories/${sub.slug}`}
                  className="relative z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-muted/60 text-foreground/80 border border-transparent hover:bg-primary/10 hover:text-primary hover:border-primary/25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: sub.color || accentColor }}
                  />
                  {(sub.isPrivate || sub.effectiveIsPrivate) && (
                    <Lock className="w-3 h-3 text-muted-foreground shrink-0" aria-label="私有版块" />
                  )}
                  <span className="truncate max-w-32">{sub.name}</span>
                  {subTopics > 0 && (
                    <span className="text-muted-foreground tabular-nums">
                      {formatCompact(subTopics)}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {/* 最新活跃话题（仅存在动态时展示，避免空行占高） */}
      {category.latestTopic && (
        <div className="mt-3.5 pt-3 border-t border-border/50">
          <Link
            href={`/topic/${category.latestTopic.id}`}
            className="relative z-10 group/last flex items-center gap-2 text-xs rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MessageSquare className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <span className="truncate text-foreground/75 group-hover/last:text-primary transition-colors">
              {category.latestTopic.title}
            </span>
            <Time
              date={category.latestTopic.updatedAt}
              fromNow
              className="ml-auto shrink-0 text-muted-foreground tabular-nums"
            />
          </Link>
        </div>
      )}
    </article>
  );
}
