'use client';

import { useState, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import Link from '@/components/common/Link';
import {
  Settings,
  MessageSquare,
  Star,
  MessageCircle,
  Bell,
  Mail,
  ShieldOff,
  Gift,
  Coins,
  CreditCard,
  ShoppingCart,
  Package,
  ChevronDown,
  ChevronRight,
  Store,
  Medal,
  Wallet,
  Crown,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useLedger, useDefaultCurrencyName } from '@/extensions/ledger/contexts/LedgerContext';
import { useProfileCapabilities } from '@/extensions/ProfileCapabilitiesContext';
import { extensionRegistry } from '@/extensions';
import { clientExtensionRegistry } from '@/extensions/client';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const PROFILE_EXT_ICON_MAP = {
  Wallet,
  CreditCard,
  ShoppingCart,
  Package,
  Medal,
  Coins,
  Store,
  Gift,
  Mail,
  ShieldOff,
  Crown,
};

const useFallbackFalse = () => false;

export default function ProfileSidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { isWalletEnabled } = useLedger();
  const profileCapabilities = useProfileCapabilities();
  const currencyName = useDefaultCurrencyName();
  const membershipService = clientExtensionRegistry.getService('membership');
  const useMembershipEntryVisible = membershipService?.useEntryVisible || useFallbackFalse;
  const canShowMembership = useMembershipEntryVisible(user);
  const [openMenus, setOpenMenus] = useState({
    'content': true,
    'messages': true,
    'rewards-shop': true,
    'account': true,
  });

  const toggleMenu = (key) => {
    setOpenMenus((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // 从已启用扩展清单按分组动态收集个人中心菜单项
  const extProfileNavByGroup = useMemo(() => {
    const grouped = {};
    const hasPaymentEnabled = extensionRegistry.has('payment');
    const runtimeCapabilities = {
      ...profileCapabilities,
      membership: canShowMembership,
    };
    const items = extensionRegistry
      .getNavItems('profileNav')
      .filter(
        (item) =>
          (!item.requiresWallet || isWalletEnabled) &&
          (!item.requiresWalletOrPayment || isWalletEnabled || hasPaymentEnabled) &&
          (!item.requiredCapability || Boolean(runtimeCapabilities[item.requiredCapability])),
      );

    for (const item of items) {
      const group = item.group || 'rewards-shop';
      if (!grouped[group]) grouped[group] = [];
      grouped[group].push(item);
    }

    const mapped = {};
    for (const [group, list] of Object.entries(grouped)) {
      list.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
      mapped[group] = list.map((item) => ({
        href: item.href,
        icon: PROFILE_EXT_ICON_MAP[item.icon] || Store,
        label: item.labelTemplate
          ? item.labelTemplate.replace('{currencyName}', currencyName)
          : item.label,
      }));
    }
    return mapped;
  }, [isWalletEnabled, profileCapabilities, canShowMembership, currencyName]);

  const rewardsShopChildren = extProfileNavByGroup['rewards-shop'] || [];
  const messageExtChildren = extProfileNavByGroup.messages || [];
  const accountExtChildren = extProfileNavByGroup.account || [];

  const menuItems = [
    {
      key: 'content',
      label: '内容管理',
      icon: MessageSquare,
      children: [
        {
          href: '/profile/topics',
          icon: MessageSquare,
          label: '我的话题',
        },
        {
          href: '/profile/replies',
          icon: MessageCircle,
          label: '我的回复',
        },
      ],
    },
    {
      key: 'messages',
      label: '消息中心',
      icon: Mail,
      children: [
        ...messageExtChildren,
        {
          href: '/profile/notifications',
          icon: Bell,
          label: '消息通知',
        },
      ],
    },
    ...(rewardsShopChildren.length > 0 ? [{
      key: 'rewards-shop',
      label: '社区互动',
      icon: Store,
      children: rewardsShopChildren,
    }] : []),
    {
      key: 'account',
      label: '账户管理',
      icon: Settings,
      children: [
        {
          href: '/profile/settings',
          icon: Settings,
          label: '个人设置',
        },
        ...accountExtChildren,
      ],
    },
  ];

  const isActive = (href) => {
    return pathname === href || pathname?.startsWith(href + '/');
  };

  const renderMenuItem = (item) => {
    const Icon = item.icon;

    // 处理有子菜单的项
    if (item.children) {
      const isOpen = openMenus[item.key];
      // 检查子菜单是否有激活项
      const hasActiveChild = item.children.some(child => isActive(child.href));

      return (
        <div key={item.key} className="mb-4">
          <button
            onClick={() => toggleMenu(item.key)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] font-medium uppercase tracking-widest text-muted-foreground/50 hover:text-muted-foreground/70 transition-colors"
          >
            <span>{item.label}</span>
            {isOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>

          {isOpen && (
            <div className="mt-1 space-y-0.5">
              {item.children.map(child => renderMenuItem(child))}
            </div>
          )}
        </div>
      );
    }

    // 处理普通菜单项
    const active = isActive(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn(
          "group flex items-center justify-between gap-3 mx-2 px-3 py-2 text-sm rounded-md transition-colors duration-200",
          active
            ? "text-primary font-medium bg-primary/10"
            : "text-foreground/80 hover:text-foreground hover:bg-muted/50"
        )}
      >
        <div className="flex items-center gap-2.5">
          <Icon className={cn(
            "h-4 w-4 transition-colors",
            active ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
          )} />
          <span>{item.label}</span>
        </div>
        {item.badge && (
          <Badge variant="destructive" className="h-5 min-w-5 px-1.5 text-[10px] font-medium">
            {item.badge > 99 ? '99+' : item.badge}
          </Badge>
        )}
      </Link>
    );
  };

  return (
    <nav className="">
      {menuItems.map(item => renderMenuItem(item))}
    </nav>
  );
}
