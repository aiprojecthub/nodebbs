'use client';

import { useRouter } from 'next/navigation';
import ReplyList from '@/modules/forum/ui/components/topic/ReplyList';
import ReplyForm from '@/modules/forum/ui/components/topic/ReplyForm';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useReplyList } from '@/modules/forum/hooks/topic/useReplyList';
import { useAuth } from '@/contexts/AuthContext';

export default function ReplySection({
  initialPosts,
  totalPosts: initialTotalPosts,
  totalPages,
  currentPage,
  limit,
  targetPostNumber = null,
}) {
  const router = useRouter();
  const { user } = useAuth();
  const {
    topic,
    isRewardEnabled,
    rewardStats,
    handleRewardSuccess,
    refreshTopic,
    toggleAcceptAnswer,
    jumpToPost,
  } = useTopicContext();

  const canAcceptAnswer = Boolean(
    user && (user.id === topic.userId || topic.canPin)
  );

  const {
    posts,
    totalPosts,
    repliesContainerRef,
    handlePageChange,
    handlePostDeleted,
    handleReplyAdded: appendReply,
  } = useReplyList({
    topicId: topic.id,
    initialPosts,
    totalPosts: initialTotalPosts,
    currentPage,
    limit,
    targetPostNumber,
  });

  // 无论主回复还是楼中楼回复，发布成功后均检查是否需要解锁受保护内容
  const handleReplyAdded = (newPost) => {
    appendReply(newPost);
    if (topic.hasProtectedContent && !topic.hasReplied) {
      refreshTopic();
    }
  };

  return (
    <>
      {/* 回复列表 */}
      <ReplyList
        topicId={topic.id}
        posts={posts}
        totalPosts={totalPosts}
        totalPages={totalPages}
        currentPage={currentPage}
        limit={limit}
        isRewardEnabled={isRewardEnabled}
        rewardStatsMap={rewardStats}
        onRefreshRewards={handleRewardSuccess}
        onPostDeleted={handlePostDeleted}
        onReplyAdded={handleReplyAdded}
        repliesContainerRef={repliesContainerRef}
        onPageChange={handlePageChange}
        acceptedPostId={topic.acceptedPostId}
        canAcceptAnswer={canAcceptAnswer}
        onToggleAcceptAnswer={toggleAcceptAnswer}
        onJumpToPost={jumpToPost}
        onRestored={() => router.refresh()}
      />

      {/* 回复表单 */}
      <ReplyForm
        onReplyAdded={handleReplyAdded}
      />
    </>
  );
}
