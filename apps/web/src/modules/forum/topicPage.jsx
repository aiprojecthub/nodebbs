import { notFound } from 'next/navigation';
import { getTopicData, getPostsData } from '@/modules/forum/server';
import { getRewardEnabledStatus, getRewardStats } from '@/extensions/rewards/server';
import { getSiteInfo } from '@/lib/server/layout';
import { TopicView } from '@/modules/forum/ui';

export const TOPIC_POSTS_LIMIT = 20;

function toPlainDescription(markdown, maxLen = 160) {
  if (!markdown) return '';
  return String(markdown)
    .replace(/:::protected(?:-hidden)?\{[^}]*\}[\s\S]*?:::/g, '')
    .replace(/::[a-zA-Z][\w-]*\{[^}]*\}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, maxLen);
}

function safeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/**
 * 构建话题详情页 Metadata（主路由与楼层直达路由共用，canonical 统一指向 /topic/:id）
 */
export async function buildTopicMetadata(id) {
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

  if (siteUrl) {
    const ogImageUrl = siteLogo.startsWith('http') ? siteLogo : `${siteUrl}${siteLogo}`;
    metadata.openGraph.url = `${siteUrl}/topic/${id}`;
    metadata.openGraph.images = [{ url: ogImageUrl, alt: siteName }];
    metadata.twitter.images = [ogImageUrl];
  }

  return metadata;
}

/**
 * 渲染话题详情页（主路由与 /topic/:id/:postNumber 共用）
 * 复用 React.cache 去重后的 getTopicData / getSiteInfo。
 */
export async function renderTopicPage({
  id,
  currentPage = 1,
  targetPostNumber = null,
}) {
  const LIMIT = TOPIC_POSTS_LIMIT;

  const [topic, { siteUrl }] = await Promise.all([
    getTopicData(id),
    getSiteInfo(),
  ]);

  if (!topic) {
    notFound();
  }

  const [postsData, isRewardEnabled] = await Promise.all([
    getPostsData(id, currentPage, LIMIT),
    getRewardEnabledStatus(),
  ]);

  const posts = postsData.items || [];
  const totalPosts = postsData.total || 0;
  const totalPages = Math.ceil(totalPosts / LIMIT);

  const initialRewardStats = isRewardEnabled
    ? await getRewardStats(topic, posts)
    : {};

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
        targetPostNumber={targetPostNumber}
        initialRewardStats={initialRewardStats}
        initialIsRewardEnabled={isRewardEnabled}
      />
    </>
  );
}
