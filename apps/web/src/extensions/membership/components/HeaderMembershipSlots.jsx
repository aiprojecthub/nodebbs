'use client';

import Link from '@/components/common/Link';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Crown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMembershipExpiry } from '@/extensions/membership/utils/formatters';

/**
 * Header 用户下拉菜单副标题插槽（展示当前会员等级与到期提示）
 */
export function HeaderMembershipSubtitle({ user }) {
  if (!user?.membership) return null;
  const expiry = formatMembershipExpiry(user.membership);

  return (
    <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium truncate">
      <Crown
        className="h-3 w-3 shrink-0"
        style={{ color: user.membership.color || '#f59e0b' }}
      />
      <span style={{ color: user.membership.color || undefined }}>
        {user.membership.planName}
      </span>
      {expiry && (
        <span
          className={cn(
            'font-normal',
            expiry.expiringSoon ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
          )}
        >
          · {expiry.label}
        </span>
      )}
    </span>
  );
}

/**
 * Header 用户下拉菜单入口插槽（去除重复的等级徽章，仅提供清爽的会员中心直达项）
 */
export function HeaderMembershipMenuItem() {
  return (
    <DropdownMenuItem asChild>
      <Link href="/profile/membership" className="cursor-pointer flex items-center gap-2">
        <Crown className="h-4 w-4 text-amber-500" />
        <span>会员中心</span>
      </Link>
    </DropdownMenuItem>
  );
}
