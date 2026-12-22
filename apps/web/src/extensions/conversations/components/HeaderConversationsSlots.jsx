'use client';

import { usePathname } from 'next/navigation';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Mail } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useConversations } from '../contexts/ConversationsContext';

/**
 * Header 顶栏独立站内信图标与未读角标插槽（与通知铃铛并列、职责分离）
 */
export function HeaderConversationsBadgeButton({ isAuthenticated }) {
  const pathname = usePathname();
  const { unreadCount, mutedUnread } = useConversations();

  if (!isAuthenticated) return null;

  const badgeCount = Math.max(0, unreadCount - mutedUnread);
  const label = badgeCount > 0 ? `站内信（${badgeCount} 条未读）` : '站内信';
  const isActive = pathname === '/messages' || pathname?.startsWith('/messages/');

  return (
    <Link href="/messages" aria-label={label} title={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn(
          'relative h-9 w-9',
          isActive && 'bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
        )}
      >
        <Mail className="h-4 w-4" />
        {badgeCount > 0 && (
          <Badge
            variant="destructive"
            className="absolute -top-1 -right-1 h-5 min-w-5 flex items-center justify-center px-1 text-xs tabular-nums"
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </Badge>
        )}
      </Button>
    </Link>
  );
}
