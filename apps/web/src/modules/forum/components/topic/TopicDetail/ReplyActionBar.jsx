'use client';

import {
  Reply,
  Loader2,
  Coins,
  MoreHorizontal,
  Pencil,
  Trash2,
  Flag,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import PostReactions from '@/modules/forum/components/topic/TopicDetail/PostReactions';

/**
 * 回复操作栏：回复/点赞/打赏/更多菜单
 * 原子组件
 *
 * @param {Object} props
 * @param {Object} props.reply - 回复数据
 * @param {boolean} props.isAuthenticated - 是否已登录
 * @param {Function} props.openLoginDialog - 打开登录弹窗
 * @param {boolean} props.isBanned - 当前用户是否被封禁（封禁期间禁用全部写操作）
 * @param {boolean} props.isRewardEnabled - 是否开启打赏
 * @param {boolean} props.isOwnReply - 是否自己的回复
 * @param {boolean} props.canEdit - 是否可编辑
 * @param {boolean} props.canDelete - 是否可删除
 * @param {boolean} props.canInteract - 是否可交互
 * @param {boolean} props.isEditing - 是否正在编辑
 * @param {Object} props.rewardStats - 打赏统计
 * @param {Set} props.likingPostIds - 正在点赞的帖子ID集合
 * @param {number|null} props.deletingPostId - 正在删除的帖子ID
 * @param {Function} props.onReply - 回复按钮点击
 * @param {Function} props.onToggleLike - 点赞切换
 * @param {Function} props.onDelete - 删除按钮点击
 * @param {Function} props.onStartEdit - 开始编辑
 * @param {Function} props.onOpenReward - 打开打赏弹窗
 * @param {Function} props.onOpenRewardList - 打开打赏记录
 * @param {Function} props.onReport - 举报按钮点击
 */
export default function ReplyActionBar({
  reply,
  isAuthenticated,
  openLoginDialog,
  isBanned,
  isRewardEnabled,
  isOwnReply,
  canEdit,
  canDelete,
  canInteract,
  isEditing,
  rewardStats,
  likingPostIds,
  deletingPostId,
  onReply,
  onToggleLike,
  onDelete,
  onStartEdit,
  onOpenReward,
  onOpenRewardList,
  onReport,
  isAccepted = false,
  canAcceptAnswer = false,
  onToggleAcceptAnswer,
}) {
  // 被封禁时所有写操作一律禁用（后端同样拦截），提示语与「回复不可交互」区分开
  const banTitle = '账号已被封禁，无法进行此操作';

  return (
    <div className="flex items-center justify-between flex-wrap gap-2">
      <PostReactions
        postId={reply.id}
        initialReactions={reply.reactions || []}
        disabled={!canInteract}
        like={{
          count: reply.likeCount || 0,
          isLiked: Boolean(reply.isLiked),
          loading: likingPostIds.has(reply.id),
          onToggle: () => {
            if (!canInteract) {
              toast.error('此回复暂时无法点赞');
              return;
            }
            onToggleLike(reply.id, reply.isLiked);
          },
        }}
      />

      <div className="flex items-center gap-1 ml-auto">
        {canAcceptAnswer && canInteract && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onToggleAcceptAnswer}
            disabled={isBanned}
            className={cn(
              'h-8 px-2.5 gap-1.5',
              isAccepted
                ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20'
                : 'text-muted-foreground hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-500/10'
            )}
            title={isAccepted ? '取消最佳答案' : '采纳为最佳答案'}
          >
            <CheckCircle2 className="h-4 w-4" />
            <span className="text-xs hidden sm:inline">{isAccepted ? '已采纳' : '采纳'}</span>
          </Button>
        )}

        {/* 回复 */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            if (!isAuthenticated) { openLoginDialog(); return; }
            if (!canInteract) { toast.error('此回复暂时无法回复'); return; }
            onReply();
          }}
          disabled={!canInteract || isBanned}
          className="h-8 px-2.5 text-muted-foreground hover:text-foreground hover:bg-muted/60 gap-1.5"
          title={isBanned ? banTitle : canInteract ? '回复' : '此回复暂时无法回复'}
        >
          <Reply className="h-4 w-4" /><span className="text-xs">回复</span>
        </Button>

        {/* 打赏（封禁时禁用而非隐藏：这个按钮同时承载打赏总额的公开展示） */}
        {(isRewardEnabled && !isOwnReply && canInteract) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!isAuthenticated) { openLoginDialog(); return; }
              onOpenReward();
            }}
            disabled={isBanned}
            className={cn(
              'h-8 px-2.5 gap-1.5 transition-colors',
              rewardStats.totalAmount > 0
                ? 'text-amber-600 bg-amber-50 hover:bg-amber-100 dark:text-amber-400 dark:bg-amber-900/20 dark:hover:bg-amber-900/40'
                : 'text-muted-foreground hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-500/10'
            )}
            title={isBanned ? banTitle : '打赏'}
          >
            <Coins className="h-4 w-4" />
            <span className="text-xs tabular-nums">
              {rewardStats.totalAmount > 0 ? rewardStats.totalAmount : '打赏'}
            </span>
          </Button>
        )}

        {/* 查看打赏记录（自己的回复） */}
        {(isRewardEnabled && isOwnReply && rewardStats.totalCount > 0) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpenRewardList}
            className="h-8 px-2.5 text-muted-foreground hover:text-foreground hover:bg-muted/60 gap-1.5"
            title="查看打赏记录"
          >
            <Coins className="h-4 w-4" />
            <span className="text-xs tabular-nums">{rewardStats.totalAmount}</span>
          </Button>
        )}

        {/* 更多操作 */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded-md">
              <MoreHorizontal className="h-4 w-4" /><span className="sr-only">更多操作</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {canEdit && (
              <DropdownMenuItem onClick={onStartEdit} disabled={isEditing || isBanned} className="cursor-pointer">
                <Pencil className="h-4 w-4" /> 编辑回复
              </DropdownMenuItem>
            )}
            {canDelete && (
              <DropdownMenuItem
                onClick={onDelete}
                disabled={deletingPostId === reply.id || isBanned}
                className="text-destructive focus:text-destructive cursor-pointer"
              >
                {deletingPostId === reply.id ? (
                  <><Loader2 className="h-4 w-4 animate-spin" /> 删除中...</>
                ) : (
                  <><Trash2 className="h-4 w-4" /> 删除回复</>
                )}
              </DropdownMenuItem>
            )}
            {(canEdit || canDelete) && <DropdownMenuSeparator />}
            <DropdownMenuItem onClick={onReport} disabled={!isAuthenticated || isBanned} className="cursor-pointer">
              <Flag className="h-4 w-4" /> 举报回复
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
