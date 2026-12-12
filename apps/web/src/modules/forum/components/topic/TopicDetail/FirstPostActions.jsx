'use client';

import { useState } from 'react';
import { Coins, Reply } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RewardDialog } from '@/extensions/rewards/components/RewardDialog';
import { RewardListDialog } from '@/extensions/rewards/components/RewardListDialog';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useAuth } from '@/contexts/AuthContext';
import PostReactions from '@/modules/forum/components/topic/TopicDetail/PostReactions';

/**
 * 首帖操作栏（统一表态/点赞胶囊 + 打赏）
 * 原子组件，从 TopicContext 获取数据和操作
 */
export default function FirstPostActions({ className }) {
  const {
    topic,
    rewardStats,
    isRewardEnabled,
    handleRewardSuccess,
    toggleFirstPostLike,
    actionLoading,
  } = useTopicContext();

  const { user, isAuthenticated, openLoginDialog } = useAuth();

  const [rewardDialogOpen, setRewardDialogOpen] = useState(false);
  const [rewardListOpen, setRewardListOpen] = useState(false);

  if (!topic.firstPostId) return null;

  return (
    <>
      <div className={className || 'flex items-center justify-between flex-wrap gap-3'}>
        <PostReactions
          postId={topic.firstPostId}
          initialReactions={topic.firstPostReactions || []}
          like={{
            count: topic.firstPostLikeCount || 0,
            isLiked: Boolean(topic.isFirstPostLiked),
            loading: actionLoading.like,
            onToggle: toggleFirstPostLike,
          }}
        />

        <div className="flex items-center gap-1.5">
          {/* 快捷回复按钮：首屏未滚动出 TopicStickyBar 时亦可一键直达回复框 */}
          {!topic.isClosed && !topic.isDeleted && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                document
                  .getElementById('topic-reply-form')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="h-8 px-2.5 gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted/50"
              title="回复话题"
            >
              <Reply className="h-4 w-4" />
              <span className="text-xs">回复</span>
            </Button>
          )}

          {/* 打赏按钮 */}
          {isRewardEnabled && user?.id !== topic.userId && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (!isAuthenticated) {
                  openLoginDialog();
                  return;
                }
                setRewardDialogOpen(true);
              }}
              className={`h-8 gap-1.5 transition-colors ${
                (rewardStats[topic.firstPostId]?.totalAmount || 0) > 0
                  ? 'text-amber-600 bg-amber-50 hover:bg-amber-100 dark:text-amber-400 dark:bg-amber-900/20 dark:hover:bg-amber-900/40 border-amber-200/50 dark:border-amber-900/50'
                  : 'text-muted-foreground hover:text-amber-600 hover:bg-amber-500/10'
              }`}
              title="打赏"
            >
              <Coins className="h-4 w-4" />
              {(rewardStats[topic.firstPostId]?.totalAmount || 0) > 0 ? (
                <span className="text-xs font-medium tabular-nums">
                  {rewardStats[topic.firstPostId].totalAmount}
                </span>
              ) : (
                <span className="text-xs">打赏</span>
              )}
            </Button>
          )}

          {/* 查看打赏记录 */}
          {isRewardEnabled &&
            user?.id === topic.userId &&
            (rewardStats[topic.firstPostId]?.totalCount || 0) > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRewardListOpen(true)}
                className="h-8 text-muted-foreground hover:text-foreground"
                title="查看打赏记录"
              >
                <span className="text-xs tabular-nums">
                  {rewardStats[topic.firstPostId].totalCount} 次打赏
                </span>
              </Button>
            )}
        </div>
      </div>

      {/* 打赏对话框 */}
      <RewardDialog
        open={rewardDialogOpen}
        onOpenChange={setRewardDialogOpen}
        postId={topic.firstPostId}
        postAuthor={topic.userName || topic.username}
        onSuccess={(amount) => {
          handleRewardSuccess(topic.firstPostId, amount);
        }}
        onViewHistory={() => {
          setRewardDialogOpen(false);
          setRewardListOpen(true);
        }}
      />

      {/* 打赏记录对话框 */}
      <RewardListDialog
        open={rewardListOpen}
        onOpenChange={setRewardListOpen}
        postId={topic.firstPostId}
      />
    </>
  );
}
