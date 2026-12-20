'use client';

import { useState, useEffect, useRef } from 'react';
import Link from '@/components/common/Link';
import { useRouter, usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import UserAvatar from '@/components/user/UserAvatar';
import {
  Search,
  Plus,
  Settings,
  Menu,
  X,
  MessageSquare,
  LogOut,
  User,
  Mail,
  Shield,
  Wallet,
  Crown,
  ChevronDown,
  ExternalLink,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { NotificationPopover } from '@/components/common/Notification';
import ThemeSwitcher from '@/components/common/ThemeSwitcher';
import {
  useMobileSidebarState,
  setMobileSidebarDrawerOpen,
} from '@/components/common/StickySidebar';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { useForumTheme } from '@/contexts/ThemeContext';
import { useLedger } from '@/extensions/ledger/contexts/LedgerContext';
import { isExtensionEnabled } from '@/extensions';
import { formatMembershipExpiry } from '@/extensions/membership/utils/formatters';
import { usePermission } from '@/hooks/usePermission';
import { PRIMARY_NAV_ITEMS } from '@/modules/forum/ui/constants/navigation';
import { Loading } from '@/components/common/Loading';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * 顶部导航栏
 * - 移动端统一由左侧汉堡按钮唤起共享侧栏 Drawer（无 Sidebar 时降级为内置导航抽屉）
 * - 统一控件高度（h-9）、半透明磨砂顶栏与 max-w-7xl 容器对齐
 */
export default function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isAuthenticated, loading, logout, openLoginDialog, isBanned } = useAuth();
  const { settings } = useSettings();
  const { layout, forumTheme } = useForumTheme();
  const { isWalletEnabled } = useLedger();
  const isMembershipEnabled = isExtensionEnabled('membership');
  const membershipExpiry = formatMembershipExpiry(user?.membership);
  const customNavLinks = forumTheme?.navigation?.customLinks || [];
  const { hasDashboardAccess } = usePermission();
  const { hasSidebar, open: sidebarDrawerOpen } = useMobileSidebarState();

  const [searchQuery, setSearchQuery] = useState('');
  const [fallbackDrawerOpen, setFallbackDrawerOpen] = useState(false);
  const desktopSearchInputRef = useRef(null);

  const isSearchPage = pathname === '/search';

  // 支持按 `/` 快速聚焦桌面端搜索框（非输入态）
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      if (desktopSearchInputRef.current && desktopSearchInputRef.current.offsetParent !== null) {
        e.preventDefault();
        desktopSearchInputRef.current.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleLogout = () => {
    logout();
  };

  const handleSearch = (e) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/search?s=${encodeURIComponent(searchQuery.trim())}`);
      setFallbackDrawerOpen(false);
    }
  };

  const handleToggleMobileNav = () => {
    if (hasSidebar) {
      setMobileSidebarDrawerOpen(!sidebarDrawerOpen);
    } else {
      setFallbackDrawerOpen((prev) => !prev);
    }
  };

  const isDrawerOpen = hasSidebar ? sidebarDrawerOpen : fallbackDrawerOpen;
  const isTopNav = layout?.navPosition === 'top';
  const headerBarClass = {
    glass: 'h-16 bg-card/95 backdrop-blur-md border-b border-border',
    solid: 'h-16 bg-card shadow-xs border-b border-border/60',
    bordered: 'h-16 bg-background border-b border-border',
  }[layout?.headerStyle || 'glass'] || 'h-16 bg-card/95 backdrop-blur-md border-b border-border';

  return (
    <header data-nb="header" data-nb-header-style={layout?.headerStyle || 'glass'} className="sticky top-0 z-50">
      <div className={headerBarClass}>
        <div className="forum-container h-full px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-full gap-3">
            {/* 左侧：移动端抽屉触发器 + 品牌标识 + 顶部导航模式主菜单 */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleToggleMobileNav}
                aria-label={isDrawerOpen ? '关闭导航菜单' : '打开导航菜单'}
                aria-expanded={isDrawerOpen}
                className="lg:hidden h-9 w-9 -ml-1.5 shrink-0"
              >
                <Menu className="h-4 w-4" />
              </Button>

              <Link href="/" className="flex items-center gap-2.5 shrink-0 group">
                <img
                  src={settings?.site_logo?.value || '/logo.svg'}
                  alt="logo"
                  className="h-8 w-auto max-w-32 transition-transform group-hover:scale-105"
                />
                {settings?.show_logo_text?.value !== false && (
                  <span className="text-xl sm:text-2xl font-bold text-foreground tracking-tight hidden sm:inline">
                    {settings?.site_name?.value || 'NodeBBS'}
                  </span>
                )}
              </Link>

              {isTopNav && (
                <nav
                  aria-label="顶部主导航"
                  data-nb="top-nav"
                  className="hidden lg:flex items-center gap-1 ml-3"
                >
                  {PRIMARY_NAV_ITEMS.map((item) => {
                    const isActive = item.exact
                      ? pathname === item.href
                      : pathname === item.href || pathname.startsWith(`${item.href}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap',
                          isActive
                            ? 'bg-primary/10 text-primary font-semibold'
                            : 'text-foreground/75 hover:text-foreground hover:bg-muted/70'
                        )}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                  {customNavLinks.map((link, idx) =>
                    link.external ? (
                      <a
                        key={`${link.href}-${idx}`}
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-sm font-medium text-foreground/75 hover:text-foreground hover:bg-muted/70 transition-colors whitespace-nowrap"
                      >
                        <span>{link.label}</span>
                        <ExternalLink className="w-3 h-3 opacity-60" />
                      </a>
                    ) : (
                      <Link
                        key={`${link.href}-${idx}`}
                        href={link.href}
                        className="px-3 py-1.5 rounded-md text-sm font-medium text-foreground/75 hover:text-foreground hover:bg-muted/70 transition-colors whitespace-nowrap"
                      >
                        {link.label}
                      </Link>
                    )
                  )}
                </nav>
              )}
            </div>

            {/* 中间：桌面端搜索框（搜索页自身已有主搜索框，避免双框重复） */}
            {!isSearchPage && (
              <div className="hidden md:block flex-1 max-w-md mx-2">
                <form onSubmit={handleSearch} className="relative">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                  <Input
                    ref={desktopSearchInputRef}
                    type="search"
                    aria-label="搜索社区内容"
                    placeholder="搜索话题、回复、用户..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full h-9 pl-10 pr-8"
                  />
                  {!searchQuery && (
                    <kbd className="pointer-events-none hidden lg:inline-flex items-center justify-center absolute right-2.5 top-1/2 -translate-y-1/2 h-5 min-w-5 px-1 rounded border border-border bg-muted/60 text-xs font-mono text-muted-foreground">
                      /
                    </kbd>
                  )}
                </form>
              </div>
            )}

            {/* 右侧：操作区 */}
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {/* 移动端直接搜索入口 */}
              {!isSearchPage && (
                <Link href="/search" className="md:hidden">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="搜索"
                    className="h-9 w-9"
                  >
                    <Search className="h-4 w-4" />
                  </Button>
                </Link>
              )}

              {loading ? (
                <Loading size="sm" />
              ) : (
                <>
                  <ThemeSwitcher />

                  {isAuthenticated && <NotificationPopover />}

                  {isAuthenticated ? (
                    <>
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="用户菜单"
                            className="flex items-center gap-1.5 h-9 rounded-full px-1.5 hover:bg-muted/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <UserAvatar
                              url={user?.avatar}
                              name={user?.name || user?.username}
                              size="xs"
                              frameMetadata={user?.avatarFrame?.itemMetadata}
                            />
                            <span className="text-sm font-medium text-foreground hidden sm:inline max-w-24 truncate">
                              {user?.name || user?.username}
                            </span>
                            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground hidden sm:inline" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel className="pb-2">
                            <div className="flex items-center gap-2">
                              <UserAvatar
                                url={user?.avatar}
                                name={user?.name || user?.username}
                                size="sm"
                                frameMetadata={user?.avatarFrame?.itemMetadata}
                              />
                              <div className="flex flex-col min-w-0">
                                <span className="font-medium truncate">
                                  {user?.name || user?.username}
                                </span>
                                <span className="text-xs text-muted-foreground font-normal truncate">
                                  @{user?.username}
                                </span>
                                {isMembershipEnabled && user?.membership && (
                                  <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium truncate">
                                    <Crown
                                      className="h-3 w-3 shrink-0"
                                      style={{ color: user.membership.color || '#f59e0b' }}
                                    />
                                    <span style={{ color: user.membership.color || undefined }}>
                                      {user.membership.planName}
                                    </span>
                                    {membershipExpiry && (
                                      <span
                                        className={cn(
                                          'font-normal',
                                          membershipExpiry.expiringSoon
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : 'text-muted-foreground'
                                        )}
                                      >
                                        · {membershipExpiry.label}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          </DropdownMenuLabel>
                          <DropdownMenuSeparator />

                          <DropdownMenuItem asChild>
                            <Link href={`/users/${user?.username}`} className="cursor-pointer">
                              <User className="h-4 w-4" />
                              个人主页
                            </Link>
                          </DropdownMenuItem>

                          <DropdownMenuItem asChild>
                            <Link href="/profile/topics" className="cursor-pointer">
                              <MessageSquare className="h-4 w-4" />
                              我的话题
                            </Link>
                          </DropdownMenuItem>

                          <DropdownMenuItem asChild>
                            <Link href="/profile/messages" className="cursor-pointer">
                              <Mail className="h-4 w-4" />
                              站内信
                            </Link>
                          </DropdownMenuItem>

                          {isWalletEnabled && (
                            <DropdownMenuItem asChild>
                              <Link href="/profile/wallet" className="cursor-pointer">
                                <Wallet className="h-4 w-4" />
                                我的钱包
                              </Link>
                            </DropdownMenuItem>
                          )}

                          {isMembershipEnabled && (
                            <DropdownMenuItem asChild>
                              <Link
                                href="/profile/membership"
                                className="cursor-pointer flex items-center justify-between gap-2"
                              >
                                <span className="flex items-center gap-2">
                                  <Crown className="h-4 w-4 text-amber-500" />
                                  会员中心
                                </span>
                                {user?.membership && (
                                  <span
                                    className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                    style={
                                      user.membership.color
                                        ? {
                                            backgroundColor: `${user.membership.color}1a`,
                                            color: user.membership.color,
                                          }
                                        : undefined
                                    }
                                  >
                                    {user.membership.planName}
                                  </span>
                                )}
                              </Link>
                            </DropdownMenuItem>
                          )}

                          <DropdownMenuItem asChild>
                            <Link href="/profile/settings" className="cursor-pointer">
                              <Settings className="h-4 w-4" />
                              个人设置
                            </Link>
                          </DropdownMenuItem>

                          {hasDashboardAccess() && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem asChild>
                                <Link href="/dashboard" className="cursor-pointer text-primary">
                                  <Shield className="h-4 w-4" />
                                  管理后台
                                </Link>
                              </DropdownMenuItem>
                            </>
                          )}

                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={handleLogout}
                            className="cursor-pointer text-destructive focus:text-destructive"
                          >
                            <LogOut className="h-4 w-4" />
                            退出登录
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>

                      {/* 发布按钮：桌面端带文案，移动端收敛为图标避免拥挤 */}
                      {isBanned ? (
                        <Button
                          size="sm"
                          disabled
                          aria-label="发布话题"
                          title="账号已被封禁，无法发布内容"
                          className="h-9 w-9 p-0 sm:w-auto sm:px-3.5 rounded-md text-sm font-semibold shadow-xs"
                        >
                          <Plus className="h-4 w-4" />
                          <span className="hidden sm:inline">发布话题</span>
                        </Button>
                      ) : (
                        <Link href="/create" aria-label="发布话题">
                          <Button
                            size="sm"
                            className="h-9 w-9 p-0 sm:w-auto sm:px-3.5 rounded-md text-sm font-semibold shadow-xs"
                          >
                            <Plus className="h-4 w-4" />
                            <span className="hidden sm:inline">发布话题</span>
                          </Button>
                        </Link>
                      )}
                    </>
                  ) : (
                    <Button
                      size="sm"
                      onClick={openLoginDialog}
                      className="h-9 px-3.5 rounded-md text-sm font-semibold shadow-xs"
                    >
                      <User className="h-3.5 w-3.5" />
                      登录
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 降级导航抽屉：仅在无 StickySidebar 注册的页面（如 /about、/auth/*）生效 */}
      {!hasSidebar && (
        <Drawer
          direction="left"
          open={fallbackDrawerOpen}
          onOpenChange={setFallbackDrawerOpen}
          noBodyStyles
        >
          <DrawerContent className="outline-none w-[280px] max-w-[82vw] p-0">
            <DrawerHeader className="flex-row items-center justify-between pb-2 border-b border-border/60">
              <DrawerTitle className="text-sm font-semibold text-foreground">
                导航
              </DrawerTitle>
              <DrawerClose asChild>
                <button
                  type="button"
                  aria-label="关闭导航抽屉"
                  className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </DrawerClose>
            </DrawerHeader>

            <div className="p-4 space-y-4 overflow-y-auto">
              <form onSubmit={handleSearch} className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  type="search"
                  aria-label="搜索社区内容"
                  placeholder="搜索话题、回复、用户..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-9 pl-9"
                />
              </form>

              <nav aria-label="移动端主导航" className="flex flex-col gap-1">
                {PRIMARY_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.exact
                    ? pathname === item.href
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => setFallbackDrawerOpen(false)}
                      className={cn(
                        'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                        isActive
                          ? 'bg-primary/10 text-primary font-semibold'
                          : 'text-foreground/75 hover:text-foreground hover:bg-muted/70'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </Link>
                  );
                })}
                {customNavLinks.length > 0 && (
                  <div className="pt-2 mt-2 border-t border-border/60 flex flex-col gap-1">
                    {customNavLinks.map((link, idx) =>
                      link.external ? (
                        <a
                          key={`${link.href}-${idx}`}
                          href={link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setFallbackDrawerOpen(false)}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium text-foreground/75 hover:text-foreground hover:bg-muted/70 transition-colors"
                        >
                          <span className="truncate">{link.label}</span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-60 shrink-0" />
                        </a>
                      ) : (
                        <Link
                          key={`${link.href}-${idx}`}
                          href={link.href}
                          onClick={() => setFallbackDrawerOpen(false)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-foreground/75 hover:text-foreground hover:bg-muted/70 transition-colors"
                        >
                          <span className="truncate">{link.label}</span>
                        </Link>
                      )
                    )}
                  </div>
                )}
              </nav>
            </div>
          </DrawerContent>
        </Drawer>
      )}
    </header>
  );
}
