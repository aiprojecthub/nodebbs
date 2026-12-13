import { buildTopicMetadata, renderTopicPage } from '@/modules/forum/topicPage';

// 生成页面元数据（SEO优化）
export async function generateMetadata({ params }) {
  const { id } = await params;
  return buildTopicMetadata(id);
}

// 主页面组件（服务端组件）
export default async function TopicDetailPage({ params, searchParams }) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const currentPage = Math.max(1, parseInt(resolvedSearchParams.p, 10) || 1);

  return renderTopicPage({ id, currentPage });
}
