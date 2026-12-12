import CategoriesGrid from '@/modules/forum/ui/components/CategoriesGrid';

/**
 * 版块导航页（右侧栏由 app/(main)/(sidebar)/layout.js 常驻承载）
 */
export function CategoriesView({ categories }) {
  return <CategoriesGrid categories={categories} />;
}
