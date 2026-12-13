'use client';

import { ArrowRight, FolderKanban } from 'lucide-react';
import Link from '@/components/common/Link';
import { useForumTheme } from '@/contexts/ThemeContext';

/**
 * 首页精选版块宫格速览（经典门户 / BBS 风格）
 * 由后台布局开关 layout.showHomeCategories 控制，复用 HomePage 已拉取的 featuredCategories 数据。
 */
export default function HomeCategoriesShowcase({ categories = [] }) {
  const { layout } = useForumTheme();

  if (!layout?.showHomeCategories || !Array.isArray(categories) || categories.length === 0) {
    return null;
  }

  const visibleCategories = categories.slice(0, 6);

  return (
    <section data-nb="home-categories" className="mb-5">
      <div className="flex items-center justify-between mb-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <FolderKanban className="w-3.5 h-3.5 text-primary" />
          精选版块
        </h2>
        <Link
          href="/categories"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
        >
          全部版块
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {visibleCategories.map((cat) => {
          const accent = cat.color || 'var(--primary)';
          const topicCount = cat.totalTopics ?? cat.topicCount ?? 0;

          return (
            <Link
              key={cat.id || cat.slug}
              href={`/categories/${cat.slug}`}
              data-nb="home-category-card"
              className="card-base group p-3.5 flex items-start gap-3 hover:border-primary/40 hover:bg-muted/30 transition-all"
            >
              <span
                aria-hidden="true"
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border border-border/50"
                style={{
                  backgroundColor: cat.color
                    ? `color-mix(in oklch, ${cat.color} 14%, transparent)`
                    : 'color-mix(in oklch, var(--primary) 12%, transparent)',
                }}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: accent }}
                />
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                    {cat.name}
                  </span>
                  {topicCount > 0 && (
                    <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                      {topicCount}
                    </span>
                  )}
                </div>
                {cat.description && (
                  <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                    {cat.description}
                  </p>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
