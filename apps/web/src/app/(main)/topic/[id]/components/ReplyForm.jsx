'use client';

import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import { Ban, Lock, Loader2, Clock } from 'lucide-react';
import UserAvatar from '@/components/user/UserAvatar';
import { useReplyForm } from '@/modules/forum/hooks/topic/useReplyForm';
import { Loading } from '@/components/common/Loading';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

/**
 * 回复表单组件
 * 所有数据统一从 useReplyForm Hook 获取，确保单一数据入口
 */
export default function ReplyForm({
  onReplyAdded,
}) {
  const {
    user,
    isAuthenticated,
    openLoginDialog,
    isBanned,
    loading,
    replyContent,
    setReplyContent,
    draftStatus,
    restoredFromDraft,
    clearDraft,
    submitting,
    handleSubmitReply,
    handleToggleTopicStatus,
    isClosed,
    isDeleted,
    slowModeSeconds,
    canClose,
  } = useReplyForm({
    onReplyAdded,
  });

  if (loading) {
    return <Loading className='py-12' />;
  }

  if (!isAuthenticated) {
    return (
      <div id='topic-reply-form' className='mt-4 sm:mt-6 content-card p-6 text-center scroll-mt-32'>
        <p className='text-muted-foreground mb-4'>请先登录后再发表评论</p>
        <Button onClick={openLoginDialog}>登录</Button>
      </div>
    );
  }

  // 被封禁：直接以提示替代编辑器（后端也会拦，这里只是别让用户白写一遍）
  // 解封时间与原因由顶部常驻的 BannedBanner 统一承载，此处不重复
  if (isBanned) {
    return (
      <div id='topic-reply-form' className='mt-4 sm:mt-6 content-card p-6 scroll-mt-32'>
        <div className='flex items-center gap-3'>
          <Ban className='h-5 w-5 text-destructive shrink-0' />
          <p className='text-sm font-medium text-card-foreground'>
            账号已被封禁，无法发表回复
          </p>
        </div>
      </div>
    );
  }

  const handleKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmitReply();
    }
  };

  const slowModeLabel =
    slowModeSeconds >= 60
      ? `${Math.round(slowModeSeconds / 60)} 分钟`
      : `${slowModeSeconds} 秒`;

  return (
    <div id='topic-reply-form' className='mt-4 sm:mt-6 scroll-mt-32'>
      {/* 话题已关闭提示 */}
      {!isDeleted && isClosed && (
        <div className='mb-4 bg-muted border border-border rounded-lg p-4 flex items-center space-x-3'>
          <Lock className='h-5 w-5 text-muted-foreground shrink-0' />
          <div>
            <p className='text-sm font-medium text-card-foreground'>
              此话题已关闭
            </p>
            <p className='text-xs text-muted-foreground mt-1'>
              {canClose
                ? '您有权限重新开启此话题。'
                : '此话题不再接受新回复。'}
            </p>
          </div>
        </div>
      )}

      <div className='content-card'>
        {/* 回复框头部 */}
        <div className='flex items-center justify-between gap-3 px-3 py-2 sm:px-4 sm:py-3 bg-muted border-b border-border sm:rounded-t-lg'>
          <div className='flex items-center space-x-3'>
            <UserAvatar url={user?.avatar} name={user?.name || user?.username} size='sm' />
            <span className='text-sm font-medium text-card-foreground'>
              写下你的评论
            </span>
          </div>
          {slowModeSeconds > 0 && !isClosed && !isDeleted && (
            <span
              className='inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400'
              title={`该话题已开启慢速模式，普通用户每 ${slowModeLabel} 限回复 1 次`}
            >
              <Clock className='h-3.5 w-3.5 shrink-0' />
              <span>慢速模式：每 {slowModeLabel} 限回 1 次</span>
            </span>
          )}
        </div>

        {/* 回复输入区域 */}
        <div className='p-3 sm:p-4'>
          <MarkdownEditor
            editorClassName="min-h-35 max-h-[45dvh] lg:max-h-100 text-base sm:text-sm"
            placeholder={isDeleted ? '已删除的话题不能回复' : '发表你的评论...'}
            value={replyContent}
            onChange={setReplyContent}
            disabled={submitting || isClosed || isDeleted}
            minimal={true}
            onKeyDown={handleKeyDown}
            uploadType="topics"
          />
        </div>

        {/* 回复框底部 */}
        <div className="px-3 py-2 sm:px-4 sm:py-3 bg-muted border-t border-border sm:rounded-b-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground flex items-center gap-2">
              {(restoredFromDraft || draftStatus !== 'idle') ? (
                <>
                  <span>
                    {draftStatus === 'saving'
                      ? '正在保存草稿...'
                      : restoredFromDraft
                        ? '已恢复草稿'
                        : '草稿已保存'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await clearDraft();
                      setReplyContent('');
                    }}
                    className="text-destructive hover:underline cursor-pointer"
                  >
                    丢弃
                  </button>
                </>
              ) : (
                <span className="hidden sm:inline">Ctrl/Cmd + Enter 快捷发送 · 输入 @ 提及成员</span>
              )}
            </div>
            <div className='flex items-center space-x-2'>
              {!isDeleted && canClose && (
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-9 sm:h-8'
                    onClick={handleToggleTopicStatus}
                  >
                    {isClosed ? '重新开启' : '关闭话题'}
                  </Button>
                )}
              <Button
                size="sm"
                className="h-9 sm:h-8 px-4 sm:px-3"
                onClick={handleSubmitReply}
                disabled={
                  submitting ||
                  !replyContent.trim() ||
                  isClosed ||
                  isDeleted
                }
              >
                {submitting ? (
                  <>
                    <Loader2 className='h-4 w-4 animate-spin' />
                    提交中...
                  </>
                ) : (
                  '发表评论'
                )}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
