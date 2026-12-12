'use client';

import dynamic from 'next/dynamic';
import { Ban, Lock, Loader2, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import UserAvatar from '@/components/user/UserAvatar';
import { Loading } from '@/components/common/Loading';
import { useReplyForm } from '@/modules/forum/hooks/topic/useReplyForm';

const MarkdownEditor = dynamic(
  () => import('@/components/common/MarkdownEditor'),
  { ssr: false }
);

function ReplyStatusCard({ className, children }) {
  return (
    <div
      id="topic-reply-form"
      className={cn('mt-5 card-base px-4 sm:px-6 scroll-mt-32', className)}
    >
      {children}
    </div>
  );
}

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
    return <Loading className="py-12" />;
  }

  // 话题级终止状态优先于用户态（未登录访问已关闭/已删除话题时不误导登录）
  if (isDeleted) {
    return (
      <ReplyStatusCard className="py-5">
        <div className="flex items-center gap-3">
          <Lock className="h-5 w-5 text-muted-foreground shrink-0" />
          <p className="text-sm font-medium text-card-foreground">
            此话题已删除，无法发表回复
          </p>
        </div>
      </ReplyStatusCard>
    );
  }

  if (isClosed) {
    const canReopen = isAuthenticated && canClose && !isBanned;
    return (
      <ReplyStatusCard className="py-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Lock className="h-5 w-5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-card-foreground">
                此话题已关闭
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {canReopen
                  ? '您有权限重新开启此话题。'
                  : '此话题不再接受新回复。'}
              </p>
            </div>
          </div>
          {canReopen && (
            <Button
              variant="outline"
              size="sm"
              className="h-9 sm:h-8 shrink-0"
              onClick={handleToggleTopicStatus}
            >
              重新开启
            </Button>
          )}
        </div>
      </ReplyStatusCard>
    );
  }

  if (!isAuthenticated) {
    return (
      <ReplyStatusCard className="py-7 text-center">
        <p className="text-sm text-muted-foreground mb-3.5">请先登录后再发表评论</p>
        <Button size="sm" onClick={openLoginDialog}>登录</Button>
      </ReplyStatusCard>
    );
  }

  // 被封禁：直接以提示替代编辑器（后端也会拦，这里只是别让用户白写一遍）
  // 解封时间与原因由顶部常驻的 BannedBanner 统一承载，此处不重复
  if (isBanned) {
    return (
      <ReplyStatusCard className="py-5">
        <div className="flex items-center gap-3">
          <Ban className="h-5 w-5 text-destructive shrink-0" />
          <p className="text-sm font-medium text-card-foreground">
            账号已被封禁，无法发表回复
          </p>
        </div>
      </ReplyStatusCard>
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
    <div id="topic-reply-form" className="mt-5 scroll-mt-32">
      <div className="card-base px-4 sm:px-6 py-4 sm:py-5">
        {/* 回复框头部 */}
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div className="flex items-center gap-2.5">
            <UserAvatar
              url={user?.avatar}
              name={user?.name || user?.username}
              size="sm"
              frameMetadata={user?.avatarFrame?.itemMetadata}
            />
            <span className="text-sm font-medium text-card-foreground">
              写下你的评论
            </span>
          </div>
          {slowModeSeconds > 0 && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-500/10 text-amber-700 dark:text-amber-400 tabular-nums"
              title={`该话题已开启慢速模式，普通用户每 ${slowModeLabel} 限回复 1 次`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>慢速模式：每 {slowModeLabel} 限回 1 次</span>
            </span>
          )}
        </div>

        {/* 回复输入区域 */}
        <MarkdownEditor
          editorClassName="min-h-35 max-h-[45dvh] lg:max-h-100 text-base sm:text-sm"
          placeholder="发表你的评论..."
          value={replyContent}
          onChange={setReplyContent}
          disabled={submitting}
          minimal={true}
          onKeyDown={handleKeyDown}
          uploadType="topics"
        />

        {/* 回复框底部操作行 */}
        <div className="mt-3 flex items-center justify-between flex-wrap gap-x-3 gap-y-2">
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
          <div className="flex items-center gap-2 ml-auto">
            {canClose && (
              <Button
                variant="outline"
                size="sm"
                className="h-9 sm:h-8"
                onClick={handleToggleTopicStatus}
              >
                关闭话题
              </Button>
            )}
            <Button
              size="sm"
              className="h-9 sm:h-8 px-4 sm:px-3"
              onClick={handleSubmitReply}
              disabled={submitting || !replyContent.trim()}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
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
  );
}
