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
  Star,
  LogOut,
  User,
  Shield,
  Wallet,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Palette,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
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
import ThemeSwitcher, {
  DrawerAppearanceFooter,
  ThemeSwitcherPanel,
  useCanSwitchAppearance,
} from '@/components/common/ThemeSwitcher';
import {
  useMobileSidebarState,
  setMobileSidebarDrawerOpen,
} from '@/components/common/StickySidebar';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { useForumTheme } from '@/contexts/ThemeContext';
import { useLedger } from '@/extensions/ledger/contexts/LedgerContext';
import { ExtensionSlot } from '@/extensions/ExtensionSlot';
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
  const customNavLinks = forumTheme?.navigation?.customLinks || [];
  const { hasDashboardAccess } = usePermission();
  const { hasSidebar, open: sidebarDrawerOpen } = useMobileSidebarState();
  const { enabled: canSwitchAppearance } = useCanSwitchAppearance();

  const [searchQuery, setSearchQuery] = useState('');
  const [fallbackDrawerOpen, setFallbackDrawerOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const desktopSearchInputRef = useRef(null);

  const isSearchPage = pathname === '/search';
  const isMobileBrowseRoute =
    pathname === '/' ||
    pathname === '/categories' ||
    Boolean(pathname?.startsWith('/categories/')) ||
    pathname === '/tags' ||
    Boolean(pathname?.startsWith('/tags/'));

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
    <>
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

              <Link href="/" className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink group">
                <img
                  src={settings?.site_logo?.value || '/logo.svg'}
                  alt="logo"
                  className="h-7.5 sm:h-8 w-auto max-w-32 shrink-0 transition-transform group-hover:scale-105"
                />
                {settings?.show_logo_text?.value !== false && (
                  <span className="text-base sm:text-xl font-bold text-foreground tracking-tight truncate max-w-32 sm:max-w-none">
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
              ) : isAuthenticated ? (
                <>
                  {/* 桌面端发布按钮置于通知左侧，让个人头像稳锚最右端（移动端由右下角悬浮按钮 FAB 承接） */}
                  {isBanned ? (
                    <Button
                      size="sm"
                      disabled
                      aria-label="发布话题"
                      title="账号已被封禁，无法发布内容"
                      className="hidden sm:inline-flex h-9 px-3.5 rounded-md text-sm font-semibold shadow-xs"
                    >
                      <Plus className="h-4 w-4" />
                      <span>发布话题</span>
                    </Button>
                  ) : (
                    <Button
                      asChild
                      size="sm"
                      className="hidden sm:inline-flex h-9 px-3.5 rounded-md text-sm font-semibold shadow-xs"
                    >
                      <Link href="/create" aria-label="发布话题">
                        <Plus className="h-4 w-4" />
                        <span>发布话题</span>
                      </Link>
                    </Button>
                  )}

                  <ExtensionSlot
                    name="header.actions"
                    slotProps={{ isAuthenticated, user }}
                  />

                  <NotificationPopover />

                  <DropdownMenu
                    modal={false}
                    onOpenChange={(open) => {
                      if (!open) setAppearanceOpen(false);
                    }}
                  >
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="用户菜单"
                        className="relative flex items-center justify-center h-9 w-9 rounded-full hover:bg-muted/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <UserAvatar
                          url={user?.avatar}
                          name={user?.name || user?.username}
                          size="sm"
                          frameMetadata={user?.avatarFrame?.itemMetadata}
                        />
                        <ExtensionSlot
                          name="header.userAvatar.indicator"
                          slotProps={{ isAuthenticated, user }}
                        />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      {/* 顶部身份卡：整块可点击直达个人主页 */}
                      <DropdownMenuItem asChild className="p-2.5 cursor-pointer">
                        <Link
                          href={`/users/${user?.username}`}
                          className="flex items-center justify-between gap-2.5 w-full"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              url={user?.avatar}
                              name={user?.name || user?.username}
                              size="sm"
                              frameMetadata={user?.avatarFrame?.itemMetadata}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="font-semibold text-sm text-foreground truncate leading-snug">
                                {user?.name || user?.username}
                              </span>
                              <span className="text-xs text-muted-foreground font-normal truncate">
                                @{user?.username}
                              </span>
                              <ExtensionSlot
                                name="header.userMenu.subtitle"
                                slotProps={{ user }}
                              />
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 text-muted-foreground/60 shrink-0" />
                        </Link>
                      </DropdownMenuItem>

                      <DropdownMenuSeparator />

                      {/* 分组 1：消息（全端置顶）与个人内容 */}
                      <ExtensionSlot
                        name="header.userMenu.top"
                        slotProps={{ user }}
                      />

                      <DropdownMenuItem asChild>
                        <Link href="/profile/topics" className="cursor-pointer">
                          <MessageSquare className="h-4 w-4" />
                          我的话题
                        </Link>
                      </DropdownMenuItem>

                      <DropdownMenuItem asChild>
                        <Link href="/profile/topics?tab=favorites" className="cursor-pointer">
                          <Star className="h-4 w-4" />
                          我的收藏
                        </Link>
                      </DropdownMenuItem>

                      {/* 分组 2：资产与权益（仅在组内存在实际可渲染菜单项时显示分组与顶部分隔线，避免空组双分隔线及硬编码扩展名） */}
                      <DropdownMenuGroup className="hidden has-[[data-slot=dropdown-menu-item]]:block before:content-[''] before:block before:bg-border before:-mx-1 before:my-1 before:h-px">
                        {isWalletEnabled && (
                          <DropdownMenuItem asChild>
                            <Link href="/profile/wallet" className="cursor-pointer">
                              <Wallet className="h-4 w-4" />
                              我的钱包
                            </Link>
                          </DropdownMenuItem>
                        )}
                        <ExtensionSlot
                          name="header.userMenu.items"
                          slotProps={{ user }}
                        />
                      </DropdownMenuGroup>

                      {/* 分组 3：偏好与系统 */}
                      <DropdownMenuSeparator />

                      <DropdownMenuItem asChild>
                        <Link href="/profile/settings" className="cursor-pointer">
                          <Settings className="h-4 w-4" />
                          个人设置
                        </Link>
                      </DropdownMenuItem>

                      {canSwitchAppearance && (
                        <>
                          <DropdownMenuItem
                            aria-expanded={appearanceOpen}
                            onSelect={(e) => {
                              e.preventDefault();
                              setAppearanceOpen((prev) => !prev);
                            }}
                            className="justify-between cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Palette className="h-4 w-4" />
                              外观设置
                            </span>
                            <ChevronDown
                              className={cn(
                                'h-3.5 w-3.5 text-muted-foreground transition-transform duration-200',
                                appearanceOpen && 'rotate-180'
                              )}
                            />
                          </DropdownMenuItem>
                          {appearanceOpen && (
                            <div
                              role="group"
                              aria-label="外观设置面板"
                              className="px-1.5 pt-1 pb-2"
                              onKeyDown={(e) => {
                                if (e.key !== 'Escape') {
                                  e.stopPropagation();
                                }
                              }}
                              onPointerMove={(e) => e.stopPropagation()}
                            >
                              <ThemeSwitcherPanel compact />
                            </div>
                          )}
                        </>
                      )}

                      {hasDashboardAccess() && (
                        <DropdownMenuItem asChild>
                          <Link href="/dashboard" className="cursor-pointer text-primary">
                            <Shield className="h-4 w-4" />
                            管理后台
                          </Link>
                        </DropdownMenuItem>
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
                </>
              ) : (
                <>
                  <ExtensionSlot
                    name="header.actions"
                    slotProps={{ isAuthenticated, user }}
                  />
                  <ThemeSwitcher className="hidden sm:inline-flex" />
                  <Button
                    size="sm"
                    onClick={openLoginDialog}
                    className="h-9 px-3.5 rounded-md text-sm font-semibold shadow-xs"
                  >
                    <User className="h-3.5 w-3.5" />
                    登录
                  </Button>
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

            <div className="flex-1 min-h-0 p-4 space-y-4 overflow-y-auto">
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

            <DrawerAppearanceFooter />
          </DrawerContent>
        </Drawer>
      )}
    </header>

      {/* 移动端浏览页右下角悬浮发帖按钮（置于 header 外部，避免受顶栏层叠/滤镜上下文影响） */}
      {!loading && isAuthenticated && !isBanned && isMobileBrowseRoute && (
        <Button
          asChild
          size="icon"
          className="sm:hidden fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] z-40 h-12 w-12 rounded-full shadow-lg active:scale-[0.96] transition-transform"
        >
          <Link href="/create" aria-label="发布话题">
            <Plus className="h-5 w-5" />
          </Link>
        </Button>
      )}
    </>
  );
}
