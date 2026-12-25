'use client';

import { Archive, AlertCircle, Clock } from 'lucide-react';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import { useAuth } from '@/contexts/AuthContext';

/**
 * 话题提示信息（已删除 / 审核未通过 / 已过审修订待审）
 * 原子组件，无外层布局样式
 */
export default function TopicAlerts() {
  const { topic } = useTopicContext();
  const { user } = useAuth();

  const isAuthor = Boolean(user?.id && user.id === topic.userId);
  const showDeleted = Boolean(topic.isDeleted);
  const showPending = topic.approvalStatus === 'pending' && !showDeleted;
  const showRejected = topic.approvalStatus === 'rejected' && !showDeleted;
  const showPendingRevision =
    Boolean(topic.pendingRevision) &&
    topic.approvalStatus === 'approved' &&
    isAuthor;

  if (!showDeleted && !showPending && !showRejected && !showPendingRevision) {
    return null;
  }

  return (
    <div className="mb-4 space-y-2">
      {showDeleted && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4 flex items-start gap-3">
          <Archive className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-medium text-destructive mb-1">
              此话题已被删除
            </p>
            <p className="text-xs text-muted-foreground">
              您有权限查看已删除的话题内容。普通用户无法访问此话题。
            </p>
          </div>
        </div>
      )}

      {showPending && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 flex items-start gap-3">
          <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300 mb-1">
              此话题正在等待审核
            </p>
            <p className="text-xs text-muted-foreground">
              {isAuthor
                ? '您的话题尚未公开展示，审核通过后其他用户即可浏览与回复。'
                : '当前为版主/管理员预览视图，普通用户无法访问此待审话题；请前往管理后台内容审核队列进行审批。'}
            </p>
          </div>
        </div>
      )}

      {showRejected && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-medium text-destructive mb-1">
              此话题审核未通过
            </p>
            <p className="text-xs text-muted-foreground">
              {isAuthor
                ? '您可以编辑话题内容后重新提交审核。编辑后，话题将自动重新进入待审核状态。'
                : '当前为版主/管理员预览视图，普通用户无法访问此被驳回话题。'}
            </p>
          </div>
        </div>
      )}

      {showPendingRevision && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 flex items-start gap-3">
          <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300 mb-1">
              您提交的话题修改正在等待审核
            </p>
            <p className="text-xs text-muted-foreground">
              审核通过前前台将继续展示当前已公开的原版本内容；期间再次编辑将覆盖待审修改。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
