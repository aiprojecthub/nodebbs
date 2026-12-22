'use client';

import { useState, useMemo, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  FolderTree,
  Users,
  Tag,
  Smile,
  Flag,
  Settings,
  Shield,
  MessageSquare,
  MessagesSquare,
  ShoppingCart,
  Coins,
  CreditCard,
  Store,
  ChevronDown,
  ChevronRight,
  FileText,
  UserCog,
  ShieldAlert,
  Gift,
  Medal,
  Megaphone,
  Files,
  FileCode,
  History,
  Palette,
  Crown,
  Wallet,
} from 'lucide-react';
import Link from '@/components/common/Link';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { extensionRegistry } from '@/extensions';
import {
  REPORTS_UPDATED_EVENT,
  fetchReportCaseStat,
} from '@/hooks/dashboard/useReportManagement';

const EXTENSION_ICON_MAP = {
  Coins,
  CreditCard,
  ShoppingCart,
  Medal,
  Megaphone,
  Smile,
  Store,
  Gift,
  Crown,
};

function isRouteMatch(pathname, href, exact = false) {
  if (!href) return false;
  if (exact) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function mapExtensionNavItem(item) {
  return {
    href: item.href,
    icon: EXTENSION_ICON_MAP[item.icon] || Store,
    label: item.label,
    permission: item.permission,
    exact: item.exact,
  };
}

/**
 * 构建管理后台完整导航树（含已启用扩展注入的菜单项）
 */
function buildDashboardNavItems() {
  const grouped = {};
  const allExtItems = extensionRegistry.getNavItems('dashboardNav');
  for (const item of allExtItems) {
    const group = item.group || 'extensions';
    if (!grouped[group]) grouped[group] = [];
    grouped[group].push(item);
  }
  for (const list of Object.values(grouped)) {
    list.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  return [
    {
      href: '/dashboard',
      icon: LayoutDashboard,
      label: '概览',
      exact: true,
      permission: 'dashboard.access',
    },
    {
      key: 'content',
      label: '内容管理',
      icon: FileText,
      children: [
        { href: '/dashboard/topics', icon: MessageSquare, label: '话题管理', permission: 'dashboard.topics' },
        { href: '/dashboard/posts', icon: MessagesSquare, label: '回复管理', permission: 'dashboard.posts' },
        { href: '/dashboard/categories', icon: FolderTree, label: '分类管理', permission: 'dashboard.categories' },
        { href: '/dashboard/tags', icon: Tag, label: '标签管理', permission: 'dashboard.tags' },
      ],
    },
    {
      key: 'assets',
      label: '页面与素材',
      icon: Files,
      children: [
        { href: '/dashboard/files', icon: Files, label: '文件管理', permission: 'dashboard.files' },
        { href: '/dashboard/pages', icon: FileCode, label: '页面管理', permission: 'dashboard.pages' },
        ...(grouped.assets || []).map(mapExtensionNavItem),
      ],
    },
    {
      key: 'users',
      label: '用户管理',
      icon: UserCog,
      children: [
        { href: '/dashboard/users', icon: Users, label: '用户管理', permission: 'dashboard.users' },
        { href: '/dashboard/roles', icon: Shield, label: '角色与权限', permission: 'dashboard.roles' },
        ...(grouped.users || []).map(mapExtensionNavItem),
      ],
    },
    {
      key: 'security',
      label: '安全审核',
      icon: ShieldAlert,
      children: [
        { href: '/dashboard/reports', icon: Flag, label: '举报管理', permission: 'dashboard.reports' },
        { href: '/dashboard/moderation', icon: Shield, label: '内容审核', permission: 'dashboard.moderation' },
        { href: '/dashboard/oplogs', icon: History, label: '操作日志', permission: 'dashboard.moderation' },
      ],
    },
    {
      key: 'finance',
      label: '资金与支付',
      icon: Wallet,
      children: (grouped.finance || []).map(mapExtensionNavItem),
    },
    {
      key: 'commerce',
      label: '商业运营',
      icon: Store,
      children: (grouped.commerce || []).map(mapExtensionNavItem),
    },
    {
      key: 'extensions',
      label: '扩展功能',
      icon: Store,
      children: (grouped.extensions || []).map(mapExtensionNavItem),
    },
    ...(grouped['top-before-settings'] || []).map(mapExtensionNavItem),
    { href: '/dashboard/appearance', icon: Palette, label: '外观主题', permission: 'dashboard.settings' },
    { href: '/dashboard/settings', icon: Settings, label: '系统配置', permission: 'dashboard.settings' },
  ];
}

/**
 * 根据当前 pathname 解析后台顶部面包屑（供 DashboardShell 顶栏展示）
 * @param {string} pathname
 * @returns {{ groupLabel: string|null, pageLabel: string }}
 */
export function resolveDashboardBreadcrumb(pathname) {
  const items = buildDashboardNavItems();
  let bestMatch = null;

  const tryUpdateMatch = (entry, groupLabel) => {
    if (
      isRouteMatch(pathname, entry.href, entry.exact) &&
      (!bestMatch || entry.href.length > bestMatch.href.length)
    ) {
      bestMatch = { href: entry.href, groupLabel, pageLabel: entry.label };
    }
  };

  for (const item of items) {
    if (item.children) {
      for (const child of item.children) {
        tryUpdateMatch(child, item.label);
      }
    } else {
      tryUpdateMatch(item, null);
    }
  }

  return bestMatch
    ? { groupLabel: bestMatch.groupLabel, pageLabel: bestMatch.pageLabel }
    : { groupLabel: null, pageLabel: '概览' };
}

export default function DashboardSidebar({ onNavigate }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const currentUserId = user?.id ?? null;
  const canViewReports = hasPermission('dashboard.reports');
  const [pendingReportsCount, setPendingReportsCount] = useState(0);

  useEffect(() => {
    if (!canViewReports) {
      setPendingReportsCount(0);
      return;
    }

    let cancelled = false;
    const fetchPendingReports = async ({ force = false } = {}) => {
      try {
        const data = await fetchReportCaseStat({
          userId: currentUserId,
          force,
        });
        if (!cancelled) {
          setPendingReportsCount(Number(data?.pendingTotal) || 0);
        }
      } catch {
        // 静默忽略侧边栏待办角标拉取失败
      }
    };

    const handleReportsUpdated = (event) => {
      if (
        event?.detail &&
        typeof event.detail.pendingTotal === 'number'
      ) {
        if (!cancelled) {
          setPendingReportsCount(event.detail.pendingTotal);
        }
        return;
      }
      fetchPendingReports({ force: true });
    };

    fetchPendingReports();
    window.addEventListener(REPORTS_UPDATED_EVENT, handleReportsUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(REPORTS_UPDATED_EVENT, handleReportsUpdated);
    };
  }, [canViewReports, currentUserId]);

  const [openMenus, setOpenMenus] = useState({
    content: true,
    assets: true,
    users: true,
    security: true,
    finance: true,
    commerce: true,
    extensions: true,
  });

  const toggleMenu = (key) => {
    setOpenMenus((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const navItems = useMemo(() => buildDashboardNavItems(), []);

  // 根据权限过滤菜单项
  const filteredNavItems = useMemo(() => {
    return navItems
      .map((item) => {
        if (item.children) {
          const filteredChildren = item.children.filter(
            (child) => !child.permission || hasPermission(child.permission),
          );
          return filteredChildren.length > 0
            ? { ...item, children: filteredChildren }
            : null;
        }
        return !item.permission || hasPermission(item.permission) ? item : null;
      })
      .filter(Boolean);
  }, [navItems, hasPermission]);

  const renderMenuItem = (item, isTopLevel = false) => {
    const Icon = item.icon;

    if (item.children) {
      const isOpen = openMenus[item.key];

      return (
        <div key={item.key} className="mb-3">
          <button
            type="button"
            onClick={() => toggleMenu(item.key)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-semibold text-muted-foreground/75 hover:text-foreground transition-colors cursor-pointer"
          >
            <span>{item.label}</span>
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 opacity-70" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 opacity-70" />
            )}
          </button>

          {isOpen && (
            <div className="mt-0.5 space-y-0.5">
              {item.children.map((child) => renderMenuItem(child))}
            </div>
          )}
        </div>
      );
    }

    const active = isRouteMatch(pathname, item.href, item.exact);

    return (
      <div key={item.href} className={isTopLevel ? 'mb-2' : undefined}>
        <Link
          href={item.href}
          onClick={onNavigate}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'group flex items-center gap-2.5 mx-2 px-3 py-2 text-sm rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            active
              ? 'text-primary font-semibold bg-primary/10'
              : 'text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-sidebar-accent/70',
          )}
        >
          <Icon
            className={cn(
              'h-4 w-4 shrink-0 transition-colors',
              active ? 'text-primary' : 'text-muted-foreground group-hover:text-sidebar-foreground',
            )}
          />
          <span className="truncate flex-1">{item.label}</span>
          {item.href === '/dashboard/reports' && pendingReportsCount > 0 && (
            <span className="ml-auto shrink-0 rounded-full bg-destructive px-1.5 py-0.5 text-[11px] leading-none font-medium text-white tabular-nums">
              {pendingReportsCount > 99 ? '99+' : pendingReportsCount}
            </span>
          )}
        </Link>
      </div>
    );
  };

  return (
    <nav aria-label="管理后台导航" className="py-3">
      {filteredNavItems.map((item) => renderMenuItem(item, !item.children))}
    </nav>
  );
}
