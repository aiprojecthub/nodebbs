import { notFound } from 'next/navigation';
import { getUserData, getUserTopics, getUserPosts } from '@/lib/server/users';
import { getSiteInfo } from '@/lib/server/layout';
import { UserView } from '@/modules/forum/ui';

// 生成页面元数据（SEO优化）
export async function generateMetadata({ params }) {
  const { id } = await params;
  const [user, { siteName, siteUrl, siteLogo }] = await Promise.all([
    getUserData(id),
    getSiteInfo(),
  ]);

  if (!user) {
    return {
      title: '用户不存在',
    };
  }

  const displayName = user.name || user.username;
  const description = `查看 ${displayName} 的个人主页，包括发布的话题和参与的回复。`;
  const ogImageUrl = siteUrl && !siteLogo.startsWith('http') ? `${siteUrl}${siteLogo}` : siteLogo;

  return {
    title: `${displayName} - 用户主页`,
    description,
    alternates: {
      canonical: `/users/${id}`,
    },
    openGraph: {
      title: `${displayName} - 用户主页`,
      description,
      siteName,
      type: 'profile',
      ...(siteUrl && {
        url: `${siteUrl}/users/${id}`,
        images: [{ url: ogImageUrl, alt: siteName }],
      }),
    },
  };
}

// 主页面组件（服务端组件）
export default async function UserProfilePage({ params, searchParams }) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const rawTab = resolvedSearchParams.tab;
  const tab = rawTab === 'posts' ? 'posts' : 'topics';
  const currentPage = Math.max(1, parseInt(resolvedSearchParams.page, 10) || 1);
  const LIMIT = 20;

  // 获取用户数据
  const user = await getUserData(id);

  if (!user) {
    notFound();
  }

  // 根据当前标签获取对应数据
  const [topicsData, postsData] = await Promise.all([
    tab === 'topics' ? getUserTopics(user.id, currentPage, LIMIT) : { items: [], total: 0 },
    tab === 'posts' ? getUserPosts(user.id, currentPage, LIMIT) : { items: [], total: 0 },
  ]);


  return (
    <UserView
      user={user}
      initialTab={tab}
      initialTopics={topicsData.items}
      initialPosts={postsData.items}
      topicsTotal={topicsData.total}
      postsTotal={postsData.total}
      currentPage={currentPage}
      limit={LIMIT}
    />
  );
}
