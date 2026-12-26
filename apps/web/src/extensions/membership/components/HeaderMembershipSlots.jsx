'use client';

import Link from '@/components/common/Link';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Crown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMembershipExpiry } from '@/extensions/membership/utils/formatters';
import { useMembership } from '@/extensions/membership/contexts/MembershipContext';

/**
 * Header 用户下拉菜单顶部会员状态条（独立可点，直达会员中心）
 */
export function HeaderMembershipSubtitle({ user }) {
  if (!user?.membership) return null;
  const expiry = formatMembershipExpiry(user.membership);

  return (
    <DropdownMenuItem
      asChild
      className="mt-1 px-2.5 py-1.5 justify-between gap-2 text-[11px] leading-none cursor-pointer rounded-md bg-muted/45 focus:bg-accent"
    >
      <Link href="/profile/membership" className="w-full">
        <span className="inline-flex items-center gap-1.5 font-medium min-w-0">
          <Crown
            className="size-3 shrink-0"
            style={{ color: user.membership.color || '#f59e0b' }}
          />
          <span
            className="truncate"
            style={{ color: user.membership.color || undefined }}
          >
            {user.membership.planName}
          </span>
        </span>
        {expiry && (
          <span
            className={cn(
              'shrink-0 font-normal tabular-nums',
              expiry.expiringSoon ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
            )}
          >
            {expiry.label}
          </span>
        )}
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * Header 用户下拉菜单入口插槽（存在可购会员方案或当前持有有效会员时展示）
 */
export function HeaderMembershipMenuItem({ user }) {
  const { hasPurchasablePlans } = useMembership();
  if (!hasPurchasablePlans && !user?.membership) return null;

  return (
    <DropdownMenuItem asChild>
      <Link href="/profile/membership" className="cursor-pointer flex items-center gap-2">
        <Crown className="h-4 w-4 text-amber-500" />
        <span>会员中心</span>
      </Link>
    </DropdownMenuItem>
  );
}
