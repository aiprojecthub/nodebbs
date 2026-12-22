'use client';

import Link from '@/components/common/Link';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Crown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMembershipExpiry } from '@/extensions/membership/utils/formatters';
import { useMembership } from '@/extensions/membership/contexts/MembershipContext';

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
            expiry.expiringSoon ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
          )}
        >
          · {expiry.label}
        </span>
      )}
    </span>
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
