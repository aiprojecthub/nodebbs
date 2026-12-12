'use client';

import Link from 'next/link';
import { Home, ChartBarBig, MessageCircle, Hash } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePathname } from 'next/navigation';
import StickySidebar from '@/components/common/StickySidebar';
import { isExtensionEnabled } from '@/extensions';

const PRIMARY_NAV_ITEMS = [
  { href: '/', label: '首页', icon: Home, exact: true },
  { href: '/categories', label: '全部版块', icon: MessageCircle, exact: true },
  { href: '/tags', label: '标签广场', icon: Hash },
  ...(isExtensionEnabled('rewards')
    ? [{ href: '/rank', label: '排行榜', icon: ChartBarBig }]
    : []),
];

/**
 * 左侧导航
 * 分组展示：社区主入口 + 精选版块，采用现代圆角胶囊激活态
 */
export default function NavSidebar({ categories = [] }) {
  const pathname = usePathname();

  const isPathActive = (href, exact = false) => {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className="hidden lg:block w-44 shrink-0 self-stretch">
      <StickySidebar title="导航" priority={0}>
        <nav aria-label="主导航" className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = isPathActive(item.href, item.exact);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive
                      ? 'bg-primary/10 text-primary font-semibold'
                      : 'text-foreground/70 hover:text-foreground hover:bg-muted/70'
                  )}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>

          {categories.length > 0 && (
            <div className="flex flex-col gap-1 pt-4 border-t border-border/60">
              <div className="px-3 pb-1 text-xs font-semibold text-muted-foreground tracking-wide">
                精选版块
              </div>
              {categories.map((cat) => {
                const href = `/categories/${cat.slug}`;
                const isActive = isPathActive(href);

                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'bg-primary/10 text-primary font-semibold'
                        : 'text-foreground/70 hover:text-foreground hover:bg-muted/70'
                    )}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 bg-primary/60"
                      style={cat.color ? { backgroundColor: cat.color } : undefined}
                    />
                    <span className="truncate">{cat.name}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </nav>
      </StickySidebar>
    </div>
  );
}
