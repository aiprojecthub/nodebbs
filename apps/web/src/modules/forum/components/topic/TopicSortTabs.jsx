'use client';

import { useSearchParams, usePathname } from 'next/navigation';
import Link from '@/components/common/Link';
import { cn } from '@/lib/utils';

const SORT_OPTIONS = [
  { value: 'latest', label: '最新回复' },
  { value: 'newest', label: '最新发布' },
  { value: 'trending', label: '热门' },
];

/**
 * 话题排序切换器（轻量 Ghost 风格语义化导航链接）
 * - 去掉外层灰底容器，未选中透明底浅灰字，选中项柔和中性圆角底 + 深色加粗
 * - 使用真实 <Link> 支持 Next.js 预取、悬停预览与右键新窗口打开，切换时重置分页参数 p
 */
export function TopicSortTabs({ defaultValue = 'latest', className }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const resolvedDefault = defaultValue || 'latest';
  const currentSort = searchParams.get('sort') || resolvedDefault;

  const buildHref = (value) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === resolvedDefault) {
      params.delete('sort');
    } else {
      params.set('sort', value);
    }
    params.delete('p');
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  return (
    <nav
      aria-label="话题排序"
      className={cn('inline-flex items-center gap-0.5 flex-wrap', className)}
    >
      {SORT_OPTIONS.map((option) => {
        const active = currentSort === option.value;
        return (
          <Link
            key={option.value}
            href={buildHref(option.value)}
            scroll={false}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex items-center justify-center h-7.5 px-2.5 rounded-md text-sm transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-muted text-foreground font-semibold'
                : 'text-muted-foreground font-medium hover:text-foreground hover:bg-muted/60'
            )}
          >
            {option.label}
          </Link>
        );
      })}
    </nav>
  );
}
