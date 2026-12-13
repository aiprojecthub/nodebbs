'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ExternalLink, Compass } from 'lucide-react';
import { cn } from '@/lib/utils';
import StickySidebar from '@/components/common/StickySidebar';
import { useForumTheme } from '@/contexts/ThemeContext';
import { PRIMARY_NAV_ITEMS } from '@/modules/forum/ui/constants/navigation';

/**
 * 左侧导航
 * 分组展示：社区主入口 + 精选版块，采用现代圆角胶囊激活态
 */
export default function NavSidebar({ categories = [] }) {
  const pathname = usePathname();
  const { forumTheme } = useForumTheme();
  const customNavLinks = forumTheme?.navigation?.customLinks || [];

  const isPathActive = (href, exact = false) => {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div data-nb="nav-sidebar" className="hidden lg:block w-44 shrink-0 self-stretch">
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

          {customNavLinks.length > 0 && (
            <div className="flex flex-col gap-1 pt-4 border-t border-border/60">
              <div className="px-3 pb-1 text-xs font-semibold text-muted-foreground tracking-wide">
                站外 / 自定义
              </div>
              {customNavLinks.map((link, idx) =>
                link.external ? (
                  <a
                    key={`${link.href}-${idx}`}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-muted/70 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Compass className="w-4 h-4 shrink-0 opacity-75" />
                      <span className="truncate">{link.label}</span>
                    </span>
                    <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                  </a>
                ) : (
                  <Link
                    key={`${link.href}-${idx}`}
                    href={link.href}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-muted/70 transition-colors"
                  >
                    <Compass className="w-4 h-4 shrink-0 opacity-75" />
                    <span className="truncate">{link.label}</span>
                  </Link>
                )
              )}
            </div>
          )}
        </nav>
      </StickySidebar>
    </div>
  );
}
