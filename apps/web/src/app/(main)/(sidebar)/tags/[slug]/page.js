import { notFound } from 'next/navigation';
import { getTopicsData, getTagData } from '@/modules/forum/server';
import { getSiteInfo } from '@/lib/server/layout';
import { TagView } from '@/modules/forum/ui';

// 生成页面元数据
export async function generateMetadata({ params }) {
  const resolvedParams = await params;
  const [tag, { siteName, siteUrl, siteLogo }] = await Promise.all([
    getTagData(resolvedParams.slug),
    getSiteInfo(),
  ]);

  if (!tag) {
    return {
      title: '标签不存在',
    };
  }

  const description = tag.description || `查看所有关于 ${tag.name} 的话题讨论`;
  const ogImageUrl = siteUrl && !siteLogo.startsWith('http') ? `${siteUrl}${siteLogo}` : siteLogo;

  return {
    title: `${tag.name} - 话题标签`,
    description,
    alternates: {
      canonical: `/tags/${resolvedParams.slug}`,
    },
    openGraph: {
      title: `#${tag.name}`,
      description,
      siteName,
      type: 'website',
      ...(siteUrl && {
        url: `${siteUrl}/tags/${resolvedParams.slug}`,
        images: [{ url: ogImageUrl, alt: siteName }],
      }),
    },
  };
}

export default async function TagTopicListPage({ params, searchParams }) {
  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;
  const page = Math.max(1, parseInt(resolvedSearchParams.p, 10) || 1);
  const sort = resolvedSearchParams.sort || 'latest';
  const LIMIT = 50;
  const slug = resolvedParams.slug;

  const tag = await getTagData(slug);

  if (!tag) {
    notFound();
  }

  const data = await getTopicsData({
    page,
    sort,
    limit: LIMIT,
    tag: slug,
  });

  const totalPages = Math.ceil(data.total / LIMIT);

  return (
    <TagView
      tag={tag}
      sort={sort}
      data={data}
      page={page}
      totalPages={totalPages}
      limit={LIMIT}
    />
  );
}
