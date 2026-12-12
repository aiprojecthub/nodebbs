import { notFound } from 'next/navigation';
import { getTopicData, getPostsData } from '@/modules/forum/server';
import { getRewardEnabledStatus, getRewardStats } from '@/extensions/rewards/server';
import { getSiteInfo } from '@/lib/server/layout';
import { TopicView } from '@/modules/forum/ui';

function toPlainDescription(markdown, maxLen = 160) {
  if (!markdown) return '';
  return String(markdown)
    .replace(/:::protected(?:-hidden)?\{[^}]*\}[\s\S]*?:::/g, '')
    .replace(/::[a-zA-Z][\w-]*\{[^}]*\}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, maxLen);
}

function safeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// 生成页面元数据（SEO优化）
export async function generateMetadata({ params }) {
  const { id } = await params;
  const [topic, { siteName, siteUrl, siteLogo }] = await Promise.all([
    getTopicData(id),
    getSiteInfo(),
  ]);

  if (!topic) {
    return {
      title: '话题不存在',
    };
  }

  const description = toPlainDescription(topic.content, 160);

  const metadata = {
    title: topic.title,
    description,
    alternates: {
      canonical: `/topic/${id}`,
    },
    openGraph: {
      title: topic.title,
      description,
      type: 'article',
      siteName,
      publishedTime: topic.createdAt,
      modifiedTime: topic.updatedAt,
      authors: [topic.userName || topic.username],
    },
    twitter: {
      card: 'summary',
      title: topic.title,
      description,
    },
  };

  // 有 siteUrl 时添加 URL 和图片
  if (siteUrl) {
    const ogImageUrl = siteLogo.startsWith('http') ? siteLogo : `${siteUrl}${siteLogo}`;
    metadata.openGraph.url = `${siteUrl}/topic/${id}`;
    metadata.openGraph.images = [{ url: ogImageUrl, alt: siteName }];
    metadata.twitter.images = [ogImageUrl];
  }

  return metadata;
}

// 主页面组件（服务端组件）
export default async function TopicDetailPage({ params, searchParams }) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const currentPage = Math.max(1, parseInt(resolvedSearchParams.p, 10) || 1);
  const LIMIT = 20;

  // 优化：先获取话题数据（利用 React.cache 与 generateMetadata 去重）
  const [topic, { siteUrl }] = await Promise.all([
    getTopicData(id),
    getSiteInfo(),
  ]);

  // 话题不存在，立即返回 404，避免浪费 posts 请求
  if (!topic) {
    notFound();
  }

  // 优化：并行获取回复数据和积分系统状态
  const [postsData, isRewardEnabled] = await Promise.all([
    getPostsData(id, currentPage, LIMIT),
    getRewardEnabledStatus(),
  ]);

  const posts = postsData.items || [];
  const totalPosts = postsData.total || 0;
  const totalPages = Math.ceil(totalPosts / LIMIT);

  // 获取打赏统计（需要 posts 数据，无法并行）
  const initialRewardStats = isRewardEnabled
    ? await getRewardStats(topic, posts)
    : {};

  // JSON-LD 结构化数据（DiscussionForumPosting + BreadcrumbList）
  const topicUrl = siteUrl ? `${siteUrl}/topic/${topic.id}` : `/topic/${topic.id}`;
  const authorUrl = siteUrl
    ? `${siteUrl}/users/${topic.username}`
    : `/users/${topic.username}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'DiscussionForumPosting',
        headline: topic.title,
        url: topicUrl,
        text: toPlainDescription(topic.content, 500),
        datePublished: topic.createdAt,
        dateModified: topic.updatedAt || topic.createdAt,
        author: {
          '@type': 'Person',
          name: topic.userName || topic.username,
          url: authorUrl,
        },
        interactionStatistic: [
          {
            '@type': 'InteractionCounter',
            interactionType: 'https://schema.org/CommentAction',
            userInteractionCount: Math.max(0, (topic.postCount || 1) - 1),
          },
          {
            '@type': 'InteractionCounter',
            interactionType: 'https://schema.org/ViewAction',
            userInteractionCount: topic.viewCount || 0,
          },
        ],
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: '首页',
            item: siteUrl || '/',
          },
          ...(topic.categoryName && topic.categorySlug
            ? [
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: topic.categoryName,
                  item: siteUrl
                    ? `${siteUrl}/categories/${topic.categorySlug}`
                    : `/categories/${topic.categorySlug}`,
                },
                {
                  '@type': 'ListItem',
                  position: 3,
                  name: topic.title,
                  item: topicUrl,
                },
              ]
            : [
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: topic.title,
                  item: topicUrl,
                },
              ]),
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <TopicView
        topic={topic}
        initialPosts={posts}
        totalPosts={totalPosts}
        totalPages={totalPages}
        currentPage={currentPage}
        limit={LIMIT}
        initialRewardStats={initialRewardStats}
        initialIsRewardEnabled={isRewardEnabled}
      />
    </>
  );
}

