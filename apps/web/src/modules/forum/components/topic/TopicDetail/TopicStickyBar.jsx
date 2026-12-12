'use client';

import { useEffect, useState } from 'react';
import { ArrowUp, MessageSquare, Reply } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { cn } from '@/lib/utils';

/**
 * 话题详情吸顶上下文栏
 * 当用户向下滚动离开主标题区后平滑出现，始终保留话题标题、回复数与快捷操作
 */
export default function TopicStickyBar() {
  const { topic } = useTopicContext();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 240);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 与桌面左右粘性侧栏联动：吸顶栏显示时自动下移侧栏，避免顶部 23px 遮挡
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--sticky-bar-offset',
      visible ? '2.75rem' : '0px'
    );
    return () => {
      document.documentElement.style.setProperty('--sticky-bar-offset', '0px');
    };
  }, [visible]);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToReply = () => {
    document
      .getElementById('topic-reply-form')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const replyCount = Math.max((topic.postCount || 1) - 1, 0);

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        'fixed left-0 right-0 top-16 z-40 border-b border-border bg-card/95 backdrop-blur-md transition-[transform,opacity] duration-200',
        visible
          ? 'translate-y-0 opacity-100 pointer-events-auto shadow-xs'
          : '-translate-y-2 opacity-0 pointer-events-none'
      )}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-12 flex items-center justify-between gap-4">
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
          onClick={scrollToTop}
          className="flex items-center gap-2 min-w-0 text-left group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
          title="回到顶部"
        >
          {topic.categoryColor && (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: topic.categoryColor }}
            />
          )}
          <span className="text-sm font-semibold text-foreground truncate group-hover:text-primary transition-colors">
            {topic.title}
          </span>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums mr-1">
            <MessageSquare className="w-3.5 h-3.5" />
            {replyCount} 条回复
          </span>
          {!topic.isClosed && !topic.isDeleted && (
            <Button
              size="sm"
              variant="default"
              className="h-7 px-2.5 text-xs"
              onClick={scrollToReply}
              tabIndex={visible ? 0 : -1}
            >
              <Reply className="w-3.5 h-3.5" />
              回复
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={scrollToTop}
            aria-label="回到顶部"
            title="回到顶部"
            tabIndex={visible ? 0 : -1}
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
