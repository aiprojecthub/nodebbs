'use client';

import Link from '@/components/common/Link';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { ShoppingBag } from 'lucide-react';
import { useLedger, useDefaultCurrencyName } from '@/extensions/ledger/contexts/LedgerContext';
import { extensionRegistry } from '@/extensions';

/**
 * Header 用户下拉菜单入口插槽：积分商城 / 社区商城
 */
export function HeaderShopMenuItem({ user }) {
  const { isWalletEnabled } = useLedger();
  const currencyName = useDefaultCurrencyName();
  const hasPayment = extensionRegistry.has('payment');

  if (!user || (!isWalletEnabled && !hasPayment)) {
    return null;
  }

  return (
    <DropdownMenuItem asChild>
      <Link href="/profile/shop" className="cursor-pointer flex items-center gap-2">
        <ShoppingBag className="h-4 w-4" />
        <span>{isWalletEnabled ? `${currencyName}商城` : '社区商城'}</span>
      </Link>
    </DropdownMenuItem>
  );
}
