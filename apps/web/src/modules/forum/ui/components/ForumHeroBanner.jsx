'use client';

import { ArrowRight } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { useForumTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

/**
 * 首页欢迎横幅（由后台外观主题配置驱动，默认关闭）
 */
export default function ForumHeroBanner() {
  const { hero } = useForumTheme();

  if (!hero?.enabled || (!hero.title && !hero.subtitle)) {
    return null;
  }

  const isCenter = hero.align === 'center';
  const style = hero.style || 'tinted';
  const isExternalCta =
    typeof hero.ctaHref === 'string' && /^https?:\/\//i.test(hero.ctaHref);

  const containerStyleClass = {
    tinted:
      'bg-linear-to-br from-primary/[0.08] via-card to-accent/40 border border-primary/15 text-foreground',
    solid:
      'bg-primary text-primary-foreground border border-primary/20 shadow-xs',
    minimal:
      'bg-card border border-border text-foreground',
  }[style] || 'bg-card border border-border text-foreground';

  return (
    <section
      data-nb="hero"
      className={cn(
        'mb-5 rounded-(--radius) px-5 py-6 sm:px-7 sm:py-7 transition-colors',
        containerStyleClass,
        isCenter ? 'text-center' : 'text-left'
      )}
    >
      <div
        className={cn(
          'flex flex-col gap-3',
          isCenter ? 'items-center max-w-2xl mx-auto' : 'sm:flex-row sm:items-center sm:justify-between gap-4'
        )}
      >
        <div className={cn('space-y-1.5 min-w-0', !isCenter && 'flex-1')}>
          {hero.title && (
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight leading-snug">
              {hero.title}
            </h2>
          )}
          {hero.subtitle && (
            <p
              className={cn(
                'text-sm leading-relaxed',
                style === 'solid' ? 'text-primary-foreground/85' : 'text-muted-foreground'
              )}
            >
              {hero.subtitle}
            </p>
          )}
        </div>

        {hero.ctaText && hero.ctaHref && (
          <div className="shrink-0 pt-0.5">
            {isExternalCta ? (
              <Button
                asChild
                size="sm"
                variant={style === 'solid' ? 'secondary' : 'default'}
                className="gap-1.5"
              >
                <a href={hero.ctaHref} target="_blank" rel="noopener noreferrer">
                  <span>{hero.ctaText}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </Button>
            ) : (
              <Button
                asChild
                size="sm"
                variant={style === 'solid' ? 'secondary' : 'default'}
                className="gap-1.5"
              >
                <Link href={hero.ctaHref}>
                  <span>{hero.ctaText}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
