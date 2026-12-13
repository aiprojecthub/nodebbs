'use client';

import { MessageSquare } from 'lucide-react';
import { Pager } from '@/components/common/Pagination';
import ReplyItem from '@/modules/forum/ui/components/topic/ReplyItem';

/**
 * 回复列表 — 纯展示组件
 * 数据和状态由父组件（ReplySection）通过 props 传入
 * 支持 renderItem 自定义回复项渲染
 */
export default function ReplyList({
  topicId,
  posts,
  totalPosts,
  totalPages,
  currentPage,
  limit,
  isRewardEnabled,
  rewardStatsMap = {},
  onRefreshRewards,
  onPostDeleted,
  onReplyAdded,
  repliesContainerRef,
  onPageChange,
  renderItem,
  acceptedPostId = null,
  canAcceptAnswer = false,
  onToggleAcceptAnswer,
  onJumpToPost,
  onRestored,
}) {
  const effectiveTotalPages = Math.max(
    1,
    totalPosts > 0 ? Math.ceil(totalPosts / Math.max(limit, 1)) : totalPages
  );
  const showPager = effectiveTotalPages > 1 || (totalPosts > 0 && currentPage > 1);

  return (
    <div ref={repliesContainerRef} className="space-y-4 scroll-mt-32">
      {totalPosts > 0 ? (
        <div className="card-base">
          {/* 回复列表头部 */}
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-3 border-b border-border/60 bg-muted/25 rounded-t-[calc(var(--radius)-1px)]">
            <div className="flex items-center gap-2 text-sm text-foreground tabular-nums">
              <MessageSquare className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">{totalPosts} 条回复</span>
            </div>
            {effectiveTotalPages > 1 && (
              <span className="text-xs text-muted-foreground tabular-nums">
                第 {currentPage} / {effectiveTotalPages} 页
              </span>
            )}
          </div>

          {/* 回复楼层流（兜底处理末页删空或越界页码） */}
          {posts.length > 0 ? (
            <div className="divide-y divide-border/60">
              {posts.map((reply) =>
                renderItem
                  ? renderItem(reply, {
                      topicId,
                      onDeleted: onPostDeleted,
                      onReplyAdded,
                      isRewardEnabled,
                      rewardStats: rewardStatsMap[reply.id] || { totalAmount: 0, totalCount: 0 },
                      onRefreshRewards,
                      onJumpToPost,
                    })
                  : (
                    <ReplyItem
                      key={reply.id}
                      reply={reply}
                      topicId={topicId}
                      onDeleted={onPostDeleted}
                      onReplyAdded={onReplyAdded}
                      isRewardEnabled={isRewardEnabled}
                      rewardStats={rewardStatsMap[reply.id] || { totalAmount: 0, totalCount: 0 }}
                      onRewardSuccess={onRefreshRewards}
                      acceptedPostId={acceptedPostId}
                      canAcceptAnswer={canAcceptAnswer}
                      onToggleAcceptAnswer={onToggleAcceptAnswer}
                      onJumpToPost={onJumpToPost}
                      onRestored={onRestored}
                    />
                  )
              )}
            </div>
          ) : (
            <div className="px-4 sm:px-6 py-8 text-center text-sm text-muted-foreground">
              当前页暂无回复
            </div>
          )}
        </div>
      ) : (
        <div className="card-base px-4 sm:px-6 py-8 text-center">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-muted/60 text-muted-foreground mb-2.5">
            <MessageSquare className="h-4 w-4" />
          </div>
          <p className="text-sm text-muted-foreground">
            还没有回复，来发表第一条观点吧
          </p>
        </div>
      )}

      {/* 分页 */}
      {showPager && (
        <div className="pt-1">
          <Pager
            total={totalPosts}
            page={currentPage}
            pageSize={limit}
            onPageChange={onPageChange}
            getPageHref={(p) => `/topic/${topicId}?p=${p}`}
          />
        </div>
      )}
    </div>
  );
}
