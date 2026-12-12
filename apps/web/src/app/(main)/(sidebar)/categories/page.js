import { getCategoriesTree } from '@/modules/forum/server';
import { CategoriesView } from '@/modules/forum/ui';

export const metadata = {
  title: '版块导航',
  description: '浏览社区全部版块与子版块，发现感兴趣的话题讨论。',
  alternates: {
    canonical: '/categories',
  },
};

export default async function CategoriesPage() {
  const categories = await getCategoriesTree();

  return (
    <CategoriesView categories={categories} />
  );
}
