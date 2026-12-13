'use client';

import { TopicProvider } from '@/modules/forum/contexts/TopicContext';
import { AdSlot } from '@/extensions/ads/components';
import TopicContent from '@/modules/forum/ui/components/topic/TopicContent';
import ReplySection from '@/modules/forum/ui/components/topic/ReplySection';
import TopicSidebar from '@/modules/forum/ui/components/topic/TopicSidebar';
import TopicStickyBar from '@/modules/forum/components/topic/TopicDetail/TopicStickyBar';
import TopicLiveBanner from '@/modules/forum/components/topic/TopicDetail/TopicLiveBanner';

/**
 * 话题详情页（客户端组件）
 * - xl(1280px+) 展示右侧话题专属粘性栏；
 * - <xl 屏（含 1024px 笔电与移动端）由 TopicContent 内联承载作者/标签/操作栏，
 *   保证正文与代码块拥有充裕阅读宽度，同时避免移动端重复渲染。
 */
export default function TopicView({
  topic: initialTopic,
  initialPosts,
  totalPosts,
  totalPages,
  currentPage,
  limit,
  targetPostNumber = null,
  initialRewardStats = {},
  initialIsRewardEnabled = false,
}) {
  return (
    <TopicProvider
      initialTopic={initialTopic}
      initialRewardStats={initialRewardStats}
      initialIsRewardEnabled={initialIsRewardEnabled}
      currentPage={currentPage}
      targetPostNumber={targetPostNumber}
    >
      <TopicStickyBar />
      <div data-nb="topic-detail" className="flex gap-6 w-full items-start">
        {/* 主内容区 */}
        <div className="flex-1 min-w-0">
          <AdSlot slotCode="topic_detail_top" className="mb-4 rounded-lg" />
          <TopicContent />
          <TopicLiveBanner
            currentPage={currentPage}
            totalPosts={totalPosts}
            totalPages={totalPages}
            limit={limit}
          />
          <ReplySection
            initialPosts={initialPosts}
            totalPosts={totalPosts}
            totalPages={totalPages}
            currentPage={currentPage}
            limit={limit}
            targetPostNumber={targetPostNumber}
          />
          <AdSlot slotCode="topic_detail_bottom" className="mt-4 rounded-lg" />
        </div>

        {/* 话题专属右侧栏（仅 xl+ 展示，与 TopicStickyBar 联动避让；预留 4px 负边距+内边距避免 overflow-y-auto 裁切 focus ring） */}
        <aside data-nb="topic-sidebar" className="hidden xl:block w-[calc(16rem+0.5rem)] -mx-1 px-1 -mt-1 pt-1 pb-1 shrink-0 sticky top-[calc(var(--header-offset)+var(--sticky-bar-offset,0px)-0.25rem)] max-h-[calc(100vh-var(--header-offset)-var(--sticky-bar-offset,0px)-1.25rem)] overflow-y-auto transition-[top] duration-200 space-y-4">
          <AdSlot slotCode="topic_sidebar_top" />
          <TopicSidebar
            totalPosts={totalPosts}
            currentPage={currentPage}
            totalPages={totalPages}
            limit={limit}
          />
          <AdSlot slotCode="topic_sidebar_bottom" />
        </aside>
      </div>
    </TopicProvider>
  );
}
