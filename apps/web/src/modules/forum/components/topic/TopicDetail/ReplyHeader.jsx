'use client';

import { useState } from 'react';
import { Check, Clock, AlertCircle, CheckCircle2, History } from 'lucide-react';
import { toast } from 'sonner';
import Link from '@/components/common/Link';
import { Badge } from '@/components/ui/badge';
import UserAvatar from '@/components/user/UserAvatar';
import { UserRoleBadge } from '@/components/user/UserIdentityBadges';
import Time from '@/components/common/Time';
import CopyButton from '@/components/common/CopyButton';
import PostRevisionsDialog from '@/modules/forum/components/topic/TopicDetail/PostRevisionsDialog';
import { getPostHref } from '@/utils/topicHref';

/**
 * 回复头部：头像 + 用户名 + 徽章 + 时间 + 楼层号
 * 原子组件
 *
 * @param {Object} props
 * @param {Object} props.reply - 回复数据
 * @param {string} props.topicId - 话题ID
 * @param {string} props.origin - 页面 origin（用于复制链接）
 * @param {boolean} props.isPending - 是否待审核
 * @param {boolean} props.isRejected - 是否已拒绝
 */
export default function ReplyHeader({
  reply,
  topicId,
  origin,
  isPending,
  isRejected,
  isAccepted = false,
  onRestored,
}) {
  const [revisionsOpen, setRevisionsOpen] = useState(false);

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <Link href={`/users/${reply.username}`} className="shrink-0 mt-0.5">
            <UserAvatar url={reply.userAvatar} name={reply.userName} size="md" frameMetadata={reply.userAvatarFrame?.itemMetadata} />
          </Link>
          <div className="flex flex-col gap-1 min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-x-1.5 gap-y-1 text-sm">
              <Link href={`/users/${reply.username}`} className="font-medium text-foreground hover:underline decoration-primary/50 underline-offset-4 truncate max-w-full">
                {reply.userName || reply.userUsername}
              </Link>
              {(reply.userDisplayRoles?.length || reply.userDisplayRole) && (
                <UserRoleBadge
                  user={{ displayRoles: reply.userDisplayRoles, displayRole: reply.userDisplayRole }}
                  max={2}
                  badgeClassName="px-1.5 h-5 text-xs font-normal rounded shrink-0"
                />
              )}
              {reply.topicUserId === reply.userId && (
                <Badge variant="secondary" className="px-1.5 h-5 text-xs font-normal bg-primary/10 text-primary border-0 rounded shrink-0">楼主</Badge>
              )}
              {isAccepted && (
                <Badge variant="secondary" className="px-1.5 h-5 text-xs font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-0 rounded gap-1 shrink-0">
                  <CheckCircle2 className="h-3 w-3" />
                  最佳答案
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap leading-none">
              <Time date={reply.createdAt} fromNow />
              {reply.editedAt && (
                <button
                  type="button"
                  onClick={() => setRevisionsOpen(true)}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                  title={`已编辑 ${reply.editCount || 1} 次，点击查看历史`}
                >
                  <History className="h-3 w-3" />
                  已编辑
                </button>
              )}
              {isPending && <Badge variant="outline" className="px-1.5 h-5 text-xs font-normal text-chart-5 border-chart-5/40 gap-1 rounded"><Clock className="h-3 w-3" /> 审核中</Badge>}
              {isRejected && <Badge variant="outline" className="px-1.5 h-5 text-xs font-normal text-destructive border-destructive/40 gap-1 rounded"><AlertCircle className="h-3 w-3" /> 已拒绝</Badge>}
              {!isPending && !isRejected && reply?.pendingRevision && (
                <Badge variant="outline" className="px-1.5 h-5 text-xs font-normal text-amber-700 dark:text-amber-400 border-amber-500/40 gap-1 rounded" title="修改内容正在等待审核，通过前展示原内容">
                  <Clock className="h-3 w-3" /> 修改审核中
                </Badge>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center shrink-0">
          <CopyButton
            value={`${origin}${getPostHref(topicId, reply.postNumber)}`}
            className="h-8 px-2 text-xs sm:text-sm font-semibold text-muted-foreground/75 hover:text-primary hover:cursor-pointer font-mono tabular-nums hover:bg-muted/50 transition-colors"
            variant="ghost"
            onCopy={() => toast.success('链接已复制')}
          >
            {({ copied }) => (<><span className="sr-only">复制链接</span>{copied ? <Check className="h-4 w-4 text-primary" /> : <>#{reply.postNumber}</>}</>)}
          </CopyButton>
        </div>
      </div>
      <PostRevisionsDialog
        open={revisionsOpen}
        onOpenChange={setRevisionsOpen}
        postId={reply.id}
        onRestored={onRestored}
      />
    </>
  );
}
