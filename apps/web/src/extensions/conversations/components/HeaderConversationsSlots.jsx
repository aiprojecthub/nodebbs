'use client';

import Link from '@/components/common/Link';
import { Badge } from '@/components/ui/badge';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Mail } from 'lucide-react';
import { useConversations } from '../contexts/ConversationsContext';

/**
 * 用户下拉菜单顶部的站内信入口（全端统一，带实时未读数徽标）
 */
export function HeaderConversationsMenuItem({ user }) {
  const { unreadCount, mutedUnread } = useConversations();

  if (!user) return null;

  const badgeCount = Math.max(0, unreadCount - mutedUnread);

  return (
    <DropdownMenuItem asChild className="cursor-pointer">
      <Link href="/messages" className="flex items-center justify-between gap-2 w-full">
        <span className="inline-flex items-center gap-2">
          <Mail className="h-4 w-4" />
          站内信
        </span>
        {badgeCount > 0 && (
          <Badge
            variant="destructive"
            className="h-5 min-w-5 px-1.5 text-[11px] tabular-nums"
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </Badge>
        )}
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * 顶栏用户头像右上角未读私信轻提示圆点（全端统一，提醒下拉菜单内有未读站内信）
 */
export function HeaderConversationsAvatarDot({ isAuthenticated }) {
  const { unreadCount, mutedUnread } = useConversations();

  if (!isAuthenticated) return null;

  const badgeCount = Math.max(0, unreadCount - mutedUnread);
  if (badgeCount <= 0) return null;

  return (
    <span
      aria-label={`${badgeCount} 条未读站内信`}
      className="absolute top-0.5 right-0.5 z-10 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-card pointer-events-none"
    />
  );
}
