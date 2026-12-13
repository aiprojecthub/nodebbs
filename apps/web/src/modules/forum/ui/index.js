// Views — 页面级 View 组件（统一使用 @/modules/forum/ui/* 绝对别名以支持编译期 Swizzling）
export { default as HomeView } from '@/modules/forum/ui/views/HomeView';
export { default as TopicView } from '@/modules/forum/ui/views/TopicView';
export { TopicSkeleton } from '@/modules/forum/ui/components/topic/TopicSkeleton';
export { default as CreateTopicView } from '@/modules/forum/ui/views/CreateTopicView';
export { default as CategoryView } from '@/modules/forum/ui/views/CategoryView';
export { CategoriesView } from '@/modules/forum/ui/views/CategoriesView';
export { default as TagView } from '@/modules/forum/ui/views/TagView';
export { default as TagNotFoundView } from '@/modules/forum/ui/views/TagNotFoundView';
export { default as TagsView } from '@/modules/forum/ui/views/TagsView';
export { default as UserView } from '@/modules/forum/ui/views/UserView';
export { default as RankView } from '@/modules/forum/ui/views/RankView';
export { default as SearchView } from '@/modules/forum/ui/views/SearchView';

// Layouts — 布局组件
export { default as AppLayout } from '@/modules/forum/ui/layouts/AppLayout';
export { default as PageLayout } from '@/modules/forum/ui/layouts/PageLayout';
export { default as SidebarLayout } from '@/modules/forum/ui/layouts/SidebarLayout';

// Globals — 自定义 Header/Footer
export { default as Header } from '@/modules/forum/ui/globals/Header';
export { default as Footer } from '@/modules/forum/ui/globals/Footer';
