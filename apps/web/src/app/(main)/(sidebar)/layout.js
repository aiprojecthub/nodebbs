import { SidebarLayout } from '@/modules/forum/ui';

/**
 * 列表浏览页共享右侧栏布局（首页 / 版块 / 标签 / 排行榜）
 * 将 SidebarLayout 提升至路由组 layout，切换左侧导航时右侧栏常驻不卸载、不闪烁、不重复请求 /stats。
 */
export default function MainSidebarGroupLayout({ children }) {
  return <SidebarLayout>{children}</SidebarLayout>;
}
