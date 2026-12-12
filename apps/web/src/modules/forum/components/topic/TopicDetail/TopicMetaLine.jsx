'use client';

import { useState } from 'react';
import { Lock, CheckCircle2, Gauge, History, Pin } from 'lucide-react';
import Link from '@/components/common/Link';
import { Badge } from '@/components/ui/badge';
import Time from '@/components/common/Time';
import { useTopicContext } from '@/modules/forum/contexts/TopicContext';
import PostRevisionsDialog from '@/modules/forum/components/topic/TopicDetail/PostRevisionsDialog';

/**
 * 话题元信息行（作者、时间、浏览数、状态、慢速模式、编辑历史入口）
 */
export default function TopicMetaLine({ className }) {
  const { topic, refreshTopic } = useTopicContext();
  const [revisionsOpen, setRevisionsOpen] = useState(false);

  return (
    <>
      <div className={className || 'flex items-center gap-2 text-sm text-muted-foreground flex-wrap tabular-nums'}>
        <Link
          href={`/users/${topic.username}`}
          className="font-medium text-foreground/85 hover:text-primary transition-colors"
        >
          {topic.userName || topic.username}
        </Link>
        <span>
          发布于 <Time date={topic.createdAt} fromNow />
        </span>
        {topic.viewCount > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span>{topic.viewCount} 次浏览</span>
          </>
        )}
        {topic.editCount > 0 && topic.firstPostId && (
          <>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setRevisionsOpen(true)}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors cursor-pointer"
              title="查看编辑历史与 Diff"
            >
              <History className="h-3.5 w-3.5" />
              已编辑 {topic.editCount} 次
            </button>
          </>
        )}
        {topic.isPinned && (
          <Badge variant="secondary" className="bg-primary/10 text-primary border-0 text-xs gap-1">
            <Pin className="h-3 w-3" />
            {topic.pinScope === 'category' ? '版块置顶' : '全站置顶'}
          </Badge>
        )}
        {topic.acceptedPostId && (
          <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-0 text-xs gap-1">
            <CheckCircle2 className="h-3 w-3" />
            已解决
          </Badge>
        )}
        {topic.slowModeSeconds > 0 && (
          <Badge variant="outline" className="text-xs gap-1 text-muted-foreground">
            <Gauge className="h-3 w-3" />
            慢速模式 · {topic.slowModeSeconds}秒
          </Badge>
        )}
        {topic.isClosed && (
          <Lock className="inline-block h-4 w-4 text-muted-foreground -mt-0.5 mr-1" />
        )}
        {topic.approvalStatus === 'pending' && (
          <>
            <span className="opacity-50">·</span>
            <Badge
              variant="outline"
              className="text-chart-5 border-chart-5 text-xs"
            >
              待审核
            </Badge>
          </>
        )}
        {topic.approvalStatus === 'rejected' && (
          <>
            <span className="opacity-50">·</span>
            <Badge
              variant="outline"
              className="text-destructive border-destructive text-xs"
            >
              已拒绝
            </Badge>
          </>
        )}
      </div>

      {topic.firstPostId && (
        <PostRevisionsDialog
          open={revisionsOpen}
          onOpenChange={setRevisionsOpen}
          postId={topic.firstPostId}
          onRestored={refreshTopic}
        />
      )}
    </>
  );
}
