'use client';

import { useState, useEffect } from 'react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { MessageCircle, ExternalLink, ThumbsUp, ChevronDown, ChevronUp } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { postApi } from '@/lib/api';
import { toast } from 'sonner';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import Time from '@/components/common/Time';
import { getPostHref } from '@/utils/topicHref';

function stripMarkdownPreview(text) {
  if (!text) return '';
  return String(text)
    .replace(/:::protected\{[^}]*\}[\s\S]*?:::/g, '[受保护内容]')
    .replace(/::[a-zA-Z][\w-]*\{[^}]*\}/g, '')
    .replace(/```[\s\S]*?```/g, '[代码块]')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function ReplyCard({ reply }) {
  const [expanded, setExpanded] = useState(false);
  const plainText = stripMarkdownPreview(reply.content);
  const shouldTruncate = plainText.length > 200;

  const displayContent = shouldTruncate && !expanded
    ? `${plainText.slice(0, 200)}...`
    : plainText;

  return (
    <div className="card-base overflow-hidden transition-colors hover:border-border/80">
      {/* 话题信息头部（允许 2 行显示避免长标题被截断） */}
      <Link
        href={getPostHref(reply.topicId, reply.postNumber)}
        className="block px-4 py-2.5 bg-muted/35 border-b border-border/60 hover:bg-muted/60 transition-colors group"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-baseline gap-1.5 min-w-0 flex-1">
            <span className="text-xs text-muted-foreground shrink-0">回复于</span>
            <span className="text-sm font-medium text-card-foreground leading-snug line-clamp-2 break-words group-hover:text-primary transition-colors">
              {reply.topicTitle}
            </span>
          </div>
          <ExternalLink className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity" />
        </div>
      </Link>

      {/* 回复正文通栏展示 + 紧凑底部元信息 */}
      <div className="px-4 py-3.5 space-y-2.5">
        <div className="text-sm text-card-foreground leading-relaxed break-words">
          {displayContent || '（无文本内容）'}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Time date={reply.createdAt} fromNow />
            {reply.likeCount > 0 && (
              <>
                <span className="text-border">·</span>
                <span className="inline-flex items-center gap-1 text-foreground/80">
                  <ThumbsUp className="h-3 w-3 shrink-0" />
                  {reply.likeCount}
                </span>
              </>
            )}
            {reply.editCount > 0 && (
              <>
                <span className="text-border">·</span>
                <span>编辑 {reply.editCount} 次</span>
              </>
            )}
          </div>

          {shouldTruncate && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs text-muted-foreground hover:text-primary"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5 mr-0.5" />
                  收起
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5 mr-0.5" />
                  展开全部
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function RepliesPage() {
  const { user } = useAuth();
  const [replies, setReplies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const limit = 20;

  useEffect(() => {
    if (user) {
      fetchReplies();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, page]);

  const fetchReplies = async () => {
    if (!user?.id) return;

    setLoading(true);
    setError(null);

    try {
      const response = await postApi.getByUser(user.id, page, limit);
      setReplies(response.items || []);
      setTotal(response.total || 0);
    } catch (err) {
      console.error('获取回复列表失败:', err);
      setError(err.message);
      toast.error(err.message || '获取回复列表失败');
    } finally {
      setLoading(false);
    }
  };

  const handlePageChange = (newPage) => {
    setPage(newPage);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div>
      <PageHeader
        title="我的回复"
        description="你参与讨论的所有回复"
        actions={
          !loading && total > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              共 {total} 条回复
            </span>
          ) : null
        }
      />

      {loading ? (
        <Loading text="加载中..." className="py-12" />
      ) : error ? (
        <div className="card-base border-destructive/20 py-12 px-4 text-center">
          <div className="h-14 w-14 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-3">
            <MessageCircle className="h-7 w-7 text-destructive" />
          </div>
          <h3 className="text-base font-semibold text-card-foreground mb-1">
            加载失败
          </h3>
          <p className="text-sm text-muted-foreground mb-4">{error}</p>
          <Button variant="outline" size="sm" onClick={fetchReplies}>重试</Button>
        </div>
      ) : replies.length > 0 ? (
        <div className="space-y-2.5">
          {replies.map((reply) => (
            <ReplyCard key={reply.id} reply={reply} />
          ))}

          {total > limit && (
            <div className="pt-2">
              <Pager
                total={total}
                page={page}
                pageSize={limit}
                onPageChange={handlePageChange}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="card-base border-dashed py-12 px-4 text-center">
          <div className="h-14 w-14 rounded-full bg-muted/50 flex items-center justify-center mx-auto mb-3">
            <MessageCircle className="h-7 w-7 text-muted-foreground/50" />
          </div>
          <h3 className="text-base font-semibold text-card-foreground mb-1">
            还没有回复
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            参与讨论，分享你的观点和见解
          </p>
          <Link href="/">
            <Button variant="outline" size="sm">去参与讨论</Button>
          </Link>
        </div>
      )}
    </div>
  );
}
