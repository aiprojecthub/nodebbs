'use client';

import TopicActions from '@/modules/forum/ui/components/topic/TopicActions';
import TopicAuthorCard from '@/modules/forum/ui/components/topic/TopicAuthorCard';
import TopicMeta from '@/modules/forum/ui/components/topic/TopicMeta';
import TopicReadingProgress from '@/modules/forum/components/topic/TopicDetail/TopicReadingProgress';

/**
 * 话题侧边栏组件 — 组合操作按钮、作者卡片、元信息、阅读进度
 */
export default function TopicSidebar({ totalPosts = 0, currentPage = 1, totalPages = 1, limit = 20 }) {
  return (
    <div className="space-y-4">
      <TopicActions />
      <TopicAuthorCard />
      <TopicReadingProgress
        totalPosts={totalPosts}
        currentPage={currentPage}
        totalPages={totalPages}
        limit={limit}
      />
      <TopicMeta />
    </div>
  );
}
