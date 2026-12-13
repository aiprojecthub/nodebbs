'use client';

import { cn } from '@/lib/utils';
import ReplyHeader from '@/modules/forum/components/topic/TopicDetail/ReplyHeader';
import ReplyQuote from '@/modules/forum/components/topic/TopicDetail/ReplyQuote';
import ReplyBody from '@/modules/forum/components/topic/TopicDetail/ReplyBody';
import ReplyActionBar from '@/modules/forum/components/topic/TopicDetail/ReplyActionBar';
import ReplyInlineForm from '@/modules/forum/components/topic/TopicDetail/ReplyInlineForm';
import ReportDialog from '@/components/common/ReportDialog';
import { RewardDialog } from '@/extensions/rewards/components/RewardDialog';
import { RewardListDialog } from '@/extensions/rewards/components/RewardListDialog';
import { useReplyItem } from '@/modules/forum/hooks/topic/useReplyItem';

/**
 * 单条回复项 — 组合原子组件的默认实现
 * 模板可直接使用此组件，也可单独引用原子组件自由组合
 */
export default function ReplyItem({
  reply,
  topicId,
  onDeleted,
  onReplyAdded,
  isRewardEnabled,
  rewardStats,
  onRewardSuccess,
  acceptedPostId = null,
  canAcceptAnswer = false,
  onToggleAcceptAnswer,
  onJumpToPost,
  onRestored,
}) {
  const isAccepted = acceptedPostId != null && acceptedPostId === reply.id;
  const {
    isAuthenticated, openLoginDialog, isBanned,
    localReply, localRewardStats,
    likingPostIds, deletingPostId,
    replyingToPostId, setReplyingToPostId,
    replyToContent, setReplyToContent,
    submitting,
    reportDialogOpen, setReportDialogOpen, reportTarget, setReportTarget,
    rewardDialogOpen, setRewardDialogOpen,
    rewardListOpen, setRewardListOpen,
    isEditing, editContent, setEditContent, isSubmittingEdit,
    origin,
    quoteExpanded, quoteContent, quoteLoading, quoteError,
    isPending, isRejected, isOwnReply, canEdit, canDelete, canInteract,
    handleTogglePostLike, handleDeletePost, handleSubmitReplyToPost,
    handleStartEdit, handleCancelEdit, handleSubmitEdit,
    handleRewardSuccess, handleQuoteToggle, handleQuoteRetry,
  } = useReplyItem({ reply, topicId, onDeleted, onReplyAdded, rewardStats, onRewardSuccess });

  return (
    <article
      className={cn(
        'px-4 sm:px-6 py-4 sm:py-5 scroll-mt-32 transition-colors duration-200 last:rounded-b-[calc(var(--radius)-1px)]',
        isAccepted
          ? 'bg-emerald-500/4 dark:bg-emerald-500/6'
          : isPending
            ? 'bg-chart-5/5'
            : isRejected
              ? 'bg-destructive/5'
              : ''
      )}
      data-post-number={localReply.postNumber}
    >
      {/* 头部 */}
      <div className="mb-2.5 sm:mb-3">
        <ReplyHeader
          reply={localReply}
          topicId={topicId}
          origin={origin}
          isPending={isPending}
          isRejected={isRejected}
          isAccepted={isAccepted}
          onRestored={onRestored}
        />
      </div>

      <div className="pl-0 sm:pl-13">
        {/* 引用 */}
        <ReplyQuote
          reply={localReply}
          quoteExpanded={quoteExpanded}
          quoteContent={quoteContent}
          quoteLoading={quoteLoading}
          quoteError={quoteError}
          onToggle={handleQuoteToggle}
          onRetry={handleQuoteRetry}
          onJump={onJumpToPost}
        />

        {/* 正文 */}
        <ReplyBody
          content={localReply.content}
          isEditing={isEditing}
          editContent={editContent}
          onEditChange={setEditContent}
          onSubmitEdit={handleSubmitEdit}
          onCancelEdit={handleCancelEdit}
          isSubmittingEdit={isSubmittingEdit}
        />

        {/* 操作栏 */}
        <div className="mt-3">
          <ReplyActionBar
            reply={localReply}
            isAuthenticated={isAuthenticated}
            openLoginDialog={openLoginDialog}
            isBanned={isBanned}
            isRewardEnabled={isRewardEnabled}
            isOwnReply={isOwnReply}
            canEdit={canEdit}
            canDelete={canDelete}
            canInteract={canInteract}
            isEditing={isEditing}
            rewardStats={localRewardStats}
            likingPostIds={likingPostIds}
            deletingPostId={deletingPostId}
            onReply={() => {
              setReplyingToPostId(localReply.id);
              setReplyToContent('');
            }}
            onToggleLike={handleTogglePostLike}
            onDelete={(e) => handleDeletePost(e, localReply.id, localReply.postNumber)}
            onStartEdit={handleStartEdit}
            onOpenReward={() => setRewardDialogOpen(true)}
            onOpenRewardList={() => setRewardListOpen(true)}
            onReport={() => {
              const authorName = localReply.userName || localReply.userUsername;
              setReportTarget({
                type: 'post',
                id: localReply.id,
                title: authorName
                  ? `#${localReply.postNumber} · ${authorName}`
                  : `#${localReply.postNumber}`,
              });
              setReportDialogOpen(true);
            }}
            isAccepted={isAccepted}
            canAcceptAnswer={canAcceptAnswer}
            onToggleAcceptAnswer={() => onToggleAcceptAnswer?.(localReply)}
          />
        </div>

        {/* 楼中楼回复表单 */}
        {replyingToPostId === localReply.id && (
          <div className="mt-3">
            <ReplyInlineForm
              reply={localReply}
              replyContent={replyToContent}
              onReplyChange={setReplyToContent}
              onSubmit={() => handleSubmitReplyToPost(localReply.id)}
              onCancel={() => {
                setReplyingToPostId(null);
                setReplyToContent('');
              }}
              submitting={submitting}
            />
          </div>
        )}
      </div>

      {/* 弹窗 */}
      <ReportDialog open={reportDialogOpen} onOpenChange={setReportDialogOpen} reportType={reportTarget.type} targetId={reportTarget.id} targetTitle={reportTarget.title} />
      <RewardDialog open={rewardDialogOpen} onOpenChange={setRewardDialogOpen} postId={localReply.id} postAuthor={localReply.userName || localReply.userUsername} onSuccess={handleRewardSuccess} onViewHistory={() => { setRewardDialogOpen(false); setRewardListOpen(true); }} />
      <RewardListDialog open={rewardListOpen} onOpenChange={setRewardListOpen} postId={localReply.id} />
    </article>
  );
}
