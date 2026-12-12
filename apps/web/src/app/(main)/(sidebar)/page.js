import { getTopicsData, getFeaturedCategoriesData } from '@/modules/forum/server';
import { getSiteInfo } from '@/lib/server/layout';
import { HomeView } from '@/modules/forum/ui';

// 页面标题映射
const PAGE_OPTS = {
  latest: {
    title: '全部话题',
    description: '发现社区中的精彩讨论',
  },
  newest: {
    title: '最新话题',
    description: '浏览最新的社区讨论',
  },
  popular: {
    title: '精华话题',
    description: '高质量的讨论和置顶话题',
  },
  trending: {
    title: '热门话题',
    description: '最受关注的讨论话题',
  },
};

// 生成页面元数据（SEO优化）
export async function generateMetadata({ searchParams }) {
  const resolvedParams = await searchParams;
  const sort = resolvedParams.sort || 'latest';
  const { title, description } = PAGE_OPTS[sort] || PAGE_OPTS.latest;
  const { siteName, siteUrl, siteLogo } = await getSiteInfo();

  const ogImageUrl = siteUrl && !siteLogo.startsWith('http') ? `${siteUrl}${siteLogo}` : siteLogo;

  return {
    alternates: {
      canonical: '/',
    },
    openGraph: {
      title,
      description,
      siteName,
      type: 'website',
      ...(siteUrl && { url: siteUrl, images: [{ url: ogImageUrl, alt: siteName }] }),
    },
  };
}

// 主页面组件（服务端组件）
export default async function HomePage({ searchParams }) {
  const resolvedParams = await searchParams;
  const page = Math.max(1, parseInt(resolvedParams.p, 10) || 1);
  const sort = resolvedParams.sort || 'latest';
  const LIMIT = 25;

  const { title } = PAGE_OPTS[sort] || PAGE_OPTS.latest;

  const [data, featuredCategories] = await Promise.all([
    getTopicsData({
      page,
      sort,
      limit: LIMIT,
    }),
    getFeaturedCategoriesData(),
  ]);

  const totalPages = Math.ceil(data.total / LIMIT);

  return (
    <HomeView
      title={title}
      sort={sort}
      data={data}
      featuredCategories={featuredCategories}
      page={page}
      totalPages={totalPages}
      limit={LIMIT}
    />
  );
}
