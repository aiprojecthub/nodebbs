'use client';

import { useState } from 'react';
import { Megaphone, ArrowRight, X } from 'lucide-react';
import Link from '@/components/common/Link';
import { useForumTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

/**
 * 全局顶部公告条（挂载于顶栏之上，仅用户端显示）
 */
export default function ForumAnnouncementBar() {
  const { forumTheme, isPreviewMode } = useForumTheme();
  const [dismissedText, setDismissedText] = useState('');

  const announcement = forumTheme?.announcement;
  if (!announcement?.enabled || !announcement.text) {
    return null;
  }

  if (!isPreviewMode && dismissedText === announcement.text) {
    return null;
  }

  const styleClass = {
    primary: 'bg-primary text-primary-foreground',
    muted: 'bg-muted/90 text-foreground border-b border-border',
    warning:
      'bg-amber-500/15 text-amber-950 dark:text-amber-200 border-b border-amber-500/30',
  }[announcement.style || 'primary'] || 'bg-primary text-primary-foreground';

  const isExternal =
    typeof announcement.href === 'string' && /^https?:\/\//i.test(announcement.href);

  const content = (
    <span className="inline-flex items-center justify-center gap-1.5 min-w-0">
      <Megaphone className="w-3.5 h-3.5 shrink-0 opacity-90" />
      <span className="truncate">{announcement.text}</span>
      {announcement.href && <ArrowRight className="w-3.5 h-3.5 shrink-0 opacity-85" />}
    </span>
  );

  return (
    <div
      data-nb="announcement"
      data-nb-announcement-style={announcement.style || 'primary'}
      className={cn('w-full text-xs font-medium transition-colors', styleClass)}
    >
      <div className="forum-container px-4 sm:px-6 lg:px-8 py-2 flex items-center justify-center relative">
        {announcement.href ? (
          isExternal ? (
            <a
              href={announcement.href}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline underline-offset-2 max-w-[calc(100%-2rem)] truncate"
            >
              {content}
            </a>
          ) : (
            <Link
              href={announcement.href}
              className="hover:underline underline-offset-2 max-w-[calc(100%-2rem)] truncate"
            >
              {content}
            </Link>
          )
        ) : (
          <div className="max-w-[calc(100%-2rem)] truncate">{content}</div>
        )}

        <button
          type="button"
          onClick={() => setDismissedText(announcement.text)}
          aria-label="关闭公告"
          className="absolute right-3 sm:right-6 lg:right-8 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
