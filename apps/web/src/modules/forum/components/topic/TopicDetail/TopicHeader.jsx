'use client';

import Link from '@/components/common/Link';
import { ChevronRight, Lock } from 'lucide-react';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';

/**
 * 话题标题区域（面包屑导航 + 标题）
 * 与版块详情页、标签详情页统一视觉语汇，版块文字采用语义对比色、圆点承载版块主题色
 *
 * @param {Object} props
 * @param {string} [props.className] - 标题自定义样式（覆盖默认字号/字体）
 */
export default function TopicHeader({ className }) {
  const { topic } = useTopicContext();

  return (
    <div className="flex items-start">
      <div className="flex-1 min-w-0">
        {topic.categoryName && (
          <nav
            aria-label="面包屑导航"
            className="flex items-center flex-wrap gap-1.5 text-xs text-muted-foreground mb-2"
          >
            <Link href="/" className="hover:text-foreground transition-colors">
              首页
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
            <Link href="/categories" className="hover:text-foreground transition-colors">
              版块导航
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
            <Link
              href={`/categories/${topic.categorySlug}`}
              className="inline-flex items-center gap-1.5 font-medium text-foreground/85 hover:text-primary transition-colors min-w-0"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0 bg-primary/70"
                style={topic.categoryColor ? { backgroundColor: topic.categoryColor } : undefined}
              />
              {topic.categoryIsPrivate && (
                <Lock className="h-3 w-3 text-muted-foreground shrink-0" title="私有版块" />
              )}
              <span className="truncate">{topic.categoryName}</span>
            </Link>
          </nav>
        )}

        <h1
          className={
            className ||
            'text-2xl sm:text-3xl font-semibold leading-tight tracking-tight text-foreground wrap-break-word'
          }
        >
          {topic.title}
        </h1>
      </div>
    </div>
  );
}
