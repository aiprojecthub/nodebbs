import { notFound } from 'next/navigation';
import { getTopicData, getPostPositionData } from '@/modules/forum/server';
import {
  TOPIC_POSTS_LIMIT,
  buildTopicMetadata,
  renderTopicPage,
} from '@/modules/forum/topicPage';

const PG_INT4_MAX = 2147483647;

// 楼层直达页元数据（canonical 统一指向 /topic/:id，避免重复收录）
export async function generateMetadata({ params }) {
  const { id } = await params;
  return buildTopicMetadata(id);
}

// 楼层直达页面组件（/topic/:id/:postNumber，SSR 一步定位所在页码）
export default async function TopicPostFloorPage({ params }) {
  const { id, postNumber: rawPostNumber } = await params;

  // 严格校验正整数（拒绝前导零及超 PostgreSQL INT4 上限的值）
  if (!/^[1-9]\d*$/.test(String(rawPostNumber))) {
    notFound();
  }

  const parsedPostNumber = parseInt(rawPostNumber, 10);
  if (!Number.isSafeInteger(parsedPostNumber) || parsedPostNumber > PG_INT4_MAX) {
    notFound();
  }

  const topic = await getTopicData(id);
  if (!topic) {
    notFound();
  }

  let currentPage = 1;
  let targetPostNumber = parsedPostNumber;

  if (parsedPostNumber > 1) {
    const positionData = await getPostPositionData(id, parsedPostNumber, TOPIC_POSTS_LIMIT);
    if (positionData?.page) {
      currentPage = positionData.page;
    } else {
      // 目标楼层不存在、已删除或无权查看时，优雅降级为展示话题第 1 页
      targetPostNumber = null;
    }
  }

  return renderTopicPage({
    id,
    currentPage,
    targetPostNumber,
  });
}
