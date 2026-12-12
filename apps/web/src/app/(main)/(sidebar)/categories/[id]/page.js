import { notFound } from 'next/navigation';
import { getCategoryBySlug, getCategoriesData, getTopicsData } from '@/modules/forum/server';
import { getSiteInfo } from '@/lib/server/layout';
import { CategoryView } from '@/modules/forum/ui';

function safeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// 生成页面元数据
export async function generateMetadata({ params }) {
  const { id: slug } = await params;
  const [category, { siteName, siteUrl, siteLogo }] = await Promise.all([
    getCategoryBySlug(slug),
    getSiteInfo(),
  ]);

  if (!category) {
    return {
      title: '分类不存在',
    };
  }

  const description = category.description || `浏览${category.name}分类下的所有话题`;
  const ogImageUrl = siteUrl && !siteLogo.startsWith('http') ? `${siteUrl}${siteLogo}` : siteLogo;

  return {
    title: category.name,
    description,
    alternates: {
      canonical: `/categories/${slug}`,
    },
    openGraph: {
      title: category.name,
      description,
      siteName,
      type: 'website',
      ...(siteUrl && {
        url: `${siteUrl}/categories/${slug}`,
        images: [{ url: ogImageUrl, alt: siteName }],
      }),
    },
  };
}

export default async function CategoryPage({ params, searchParams }) {
  const { id: slug } = await params;
  const resolvedParams = await searchParams;
  const page = Math.max(1, parseInt(resolvedParams.p, 10) || 1);
  const sort = resolvedParams.sort || 'latest';
  const LIMIT = 50;

  const [category, allCategories, { siteUrl }] = await Promise.all([
    getCategoryBySlug(slug),
    getCategoriesData(),
    getSiteInfo(),
  ]);

  if (!category) {
    notFound();
  }

  const parentCategory = category.parentId
    ? allCategories.find((c) => c.id === category.parentId) || null
    : null;
  const subcategories = allCategories
    .filter((c) => c.parentId === category.id)
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  const data = await getTopicsData({
    page,
    sort,
    categoryId: category.id,
    limit: LIMIT,
  });

  const totalPages = Math.ceil(data.total / LIMIT);

  const breadcrumbItems = [
    { '@type': 'ListItem', position: 1, name: '首页', item: siteUrl || '/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: '版块导航',
      item: siteUrl ? `${siteUrl}/categories` : '/categories',
    },
  ];
  if (parentCategory) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: parentCategory.name,
      item: siteUrl
        ? `${siteUrl}/categories/${parentCategory.slug}`
        : `/categories/${parentCategory.slug}`,
    });
  }
  breadcrumbItems.push({
    '@type': 'ListItem',
    position: breadcrumbItems.length + 1,
    name: category.name,
    item: siteUrl ? `${siteUrl}/categories/${slug}` : `/categories/${slug}`,
  });

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbJsonLd) }}
      />
      <CategoryView
        category={category}
        parentCategory={parentCategory}
        subcategories={subcategories}
        sort={sort}
        data={data}
        page={page}
        totalPages={totalPages}
        limit={LIMIT}
      />
    </>
  );
}
