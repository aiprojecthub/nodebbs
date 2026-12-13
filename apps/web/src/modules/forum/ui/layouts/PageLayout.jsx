import NavSidebar from '@/modules/forum/ui/components/NavSidebar';
import { ForumPageFrame } from '@/modules/forum/ui/layouts/ForumLayoutSlots';
import { getFeaturedCategoriesData } from '@/modules/forum/server';

/**
 * PageLayout（服务端组件）
 * 所有页面共享的框架：左侧导航 + 内容容器（支持后台切换左侧导航 / 顶部导航与容器宽度）
 * 右侧栏由各 View 通过 SidebarLayout 自行决定
 */
export default async function PageLayout({ children }) {
  const categories = await getFeaturedCategoriesData();

  return (
    <ForumPageFrame sidebar={<NavSidebar categories={categories} />}>
      {children}
    </ForumPageFrame>
  );
}
