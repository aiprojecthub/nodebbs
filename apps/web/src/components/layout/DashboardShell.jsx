'use client';

import { useState, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  LogOut,
  Menu,
  Settings,
  User,
  X,
} from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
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
import UserAvatar from '@/components/user/UserAvatar';
import DashboardSidebar, {
  resolveDashboardBreadcrumb,
} from '@/components/layout/DashboardSidebar';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';

/**
 * 侧栏顶部品牌区（与右侧 Admin Header 同高 h-14，形成连续水平分割线）
 */
function AdminBrand({ siteLogo, siteName, onClick }) {
  return (
    <Link
      href="/dashboard"
      onClick={onClick}
      className="flex items-center gap-2.5 min-w-0 group focus-visible:outline-none"
    >
      <img
        src={siteLogo || '/logo.svg'}
        alt="logo"
        className="h-6 w-auto max-w-24 shrink-0 transition-transform group-hover:scale-105"
      />
      <span className="text-sm font-bold tracking-tight text-sidebar-foreground truncate">
        {siteName || 'NodeBBS'}
      </span>
      <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-primary/10 text-primary shrink-0">
        控制台
      </span>
    </Link>
  );
}

/**
 * 侧栏底部快捷返回区（替代前台页脚）
 */
function AdminSidebarFooter({ version, onNavigate }) {
  return (
    <div className="p-3 border-t border-sidebar-border shrink-0 space-y-2">
      <Link
        href="/"
        onClick={onNavigate}
        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-sidebar-accent/70 transition-colors"
      >
        <span className="inline-flex items-center gap-2">
          <ArrowLeft className="h-3.5 w-3.5 text-muted-foreground" />
          返回社区前台
        </span>
        <ExternalLink className="h-3 w-3 text-muted-foreground" />
      </Link>
      {version && (
        <div className="px-3 text-xs text-muted-foreground/70 font-mono tabular-nums">
          NodeBBS v{version}
        </div>
      )}
    </div>
  );
}

/**
 * 企业级管理后台独立工作台外壳（Admin Shell）
 * - 左侧固定全高品牌侧栏（w-60，bg-sidebar，内部独立滚动）
 * - 右侧通栏吸顶 Admin Header（h-14，动态面包屑 + 返回前台 + 主题/通知/管理员菜单）
 * - 主工作区全宽至 max-w-[1600px]，消除与前台 1280px 顶栏的宽度割裂
 */
export default function DashboardShell({ children, version }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const { settings } = useSettings();
  const [mobileOpen, setMobileOpen] = useState(false);

  const siteName = settings?.site_name?.value || 'NodeBBS';
  const siteLogo = settings?.site_logo?.value || '/logo.svg';

  const breadcrumb = useMemo(() => resolveDashboardBreadcrumb(pathname), [pathname]);

  return (
    <div
      className="min-h-screen bg-background text-foreground flex font-sans"
      style={{ '--header-offset': '4.5rem' }}
    >
      {/* 桌面端固定全高品牌侧栏 */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col sticky top-0 h-screen bg-sidebar text-sidebar-foreground border-r border-sidebar-border">
        <div className="h-14 px-4 border-b border-sidebar-border flex items-center shrink-0">
          <AdminBrand siteLogo={siteLogo} siteName={siteName} />
        </div>

        <div className="flex-1 overflow-y-auto">
          <DashboardSidebar />
        </div>

        <AdminSidebarFooter version={version} />
      </aside>

      {/* 右侧主工作区 */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 通栏专属 Admin Header */}
        <header className="h-14 sticky top-0 z-40 bg-card/95 backdrop-blur-md border-b border-border px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* 左侧：移动端抽屉入口 + 当前页面面包屑 */}
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setMobileOpen(true)}
              aria-label="打开管理后台导航"
              aria-expanded={mobileOpen}
              className="lg:hidden h-8 w-8 -ml-1 shrink-0"
            >
              <Menu className="h-4 w-4" />
            </Button>

            <nav
              aria-label="管理后台面包屑"
              className="flex items-center gap-1.5 text-sm min-w-0"
            >
              <Link
                href="/dashboard"
                className="text-muted-foreground hover:text-foreground transition-colors shrink-0 hidden sm:inline"
              >
                控制台
              </Link>
              {breadcrumb.groupLabel && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 hidden md:inline" />
                  <span className="text-muted-foreground shrink-0 hidden md:inline">
                    {breadcrumb.groupLabel}
                  </span>
                </>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 hidden sm:inline" />
              <span className="font-semibold text-foreground truncate">
                {breadcrumb.pageLabel}
              </span>
            </nav>
          </div>

          {/* 右侧：返回前台 + 主题 + 通知 + 管理员菜单 */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="hidden sm:inline-flex h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
            >
              <Link href="/">
                <ExternalLink className="h-3.5 w-3.5" />
                返回前台
              </Link>
            </Button>

            <ThemeSwitcher modeOnly />
            <NotificationPopover />

            {user && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="管理员菜单"
                    className="flex items-center gap-1.5 h-8 rounded-full px-1.5 hover:bg-muted/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <UserAvatar
                      url={user.avatar}
                      name={user.name || user.username}
                      size="xs"
                      frameMetadata={user.avatarFrame?.itemMetadata}
                    />
                    <span className="text-sm font-medium text-foreground hidden sm:inline max-w-24 truncate">
                      {user.name || user.username}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground hidden sm:inline" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel className="pb-2">
                    <div className="flex flex-col min-w-0">
                      <span className="font-medium truncate">
                        {user.name || user.username}
                      </span>
                      <span className="text-xs text-muted-foreground font-normal truncate">
                        @{user.username}
                      </span>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href={`/users/${user.username}`} className="cursor-pointer">
                      <User className="h-4 w-4" />
                      个人主页
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/profile/settings" className="cursor-pointer">
                      <Settings className="h-4 w-4" />
                      个人设置
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/" className="cursor-pointer">
                      <ExternalLink className="h-4 w-4" />
                      返回社区前台
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={logout}
                    className="cursor-pointer text-destructive focus:text-destructive"
                  >
                    <LogOut className="h-4 w-4" />
                    退出登录
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>

        {/* 全宽内容工作区（唯一 <main> 地标） */}
        <main className="flex-1 w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
      </div>

      {/* 移动端管理后台抽屉 */}
      <Drawer
        direction="left"
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        noBodyStyles
      >
        <DrawerContent className="outline-none data-[vaul-drawer-direction=left]:w-[280px] data-[vaul-drawer-direction=left]:max-w-[82vw] sm:max-w-[280px] p-0 bg-sidebar text-sidebar-foreground">
          <DrawerHeader className="h-14 px-4 py-0 flex-row items-center justify-between border-b border-sidebar-border shrink-0">
            <DrawerTitle className="sr-only">管理后台导航</DrawerTitle>
            <AdminBrand
              siteLogo={siteLogo}
              siteName={siteName}
              onClick={() => setMobileOpen(false)}
            />
            <DrawerClose asChild>
              <button
                type="button"
                aria-label="关闭导航菜单"
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </DrawerClose>
          </DrawerHeader>

          <div className="flex-1 overflow-y-auto">
            <DashboardSidebar onNavigate={() => setMobileOpen(false)} />
          </div>

          <AdminSidebarFooter
            version={version}
            onNavigate={() => setMobileOpen(false)}
          />
        </DrawerContent>
      </Drawer>
    </div>
  );
}
