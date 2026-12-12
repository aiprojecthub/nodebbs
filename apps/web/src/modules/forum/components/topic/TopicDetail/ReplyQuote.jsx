'use client';

import { Reply, ChevronUp, ChevronDown, Loader2, AlertCircle, CornerUpLeft } from 'lucide-react';
import MarkdownRender from '@/components/common/MarkdownRender';

/**
 * 回复引用展开区域
 * 原子组件（支持展开预览、错误重试、一键跳转原楼层）
 */
export default function ReplyQuote({
  reply,
  quoteExpanded,
  quoteContent,
  quoteLoading,
  quoteError,
  onToggle,
  onRetry,
}) {
  if (!reply.replyToPostId || !reply.replyToPost) {
    return null;
  }

  const handleJumpToQuoted = (e) => {
    e.stopPropagation();
    const targetHash = `#post-${reply.replyToPost.id}`;
    if (window.location.hash === targetHash) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      window.location.hash = targetHash;
    }
  };

  return (
    <div className="mb-3">
      <div className="inline-flex items-center gap-1 max-w-full">
        <button
          type="button"
          onClick={onToggle}
          className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/40 px-3 py-1.5 rounded-md border border-border/60 max-w-full hover:bg-muted/70 hover:text-foreground transition-colors cursor-pointer"
        >
          <Reply className="h-3 w-3 shrink-0 opacity-75" />
          <span className="shrink-0">回复</span>
          <span className="font-mono tabular-nums">#{reply.replyToPost.postNumber}</span>
          <span className="truncate max-w-37.5 sm:max-w-xs">
            {reply.replyToPost.userName || reply.replyToPost.userUsername}
          </span>
          {quoteExpanded ? (
            <ChevronUp className="h-3 w-3 shrink-0 opacity-75" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
          )}
        </button>
        <button
          type="button"
          onClick={handleJumpToQuoted}
          title={`跳转到 #${reply.replyToPost.postNumber} 楼`}
          aria-label={`跳转到 #${reply.replyToPost.postNumber} 楼`}
          className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer shrink-0"
        >
          <CornerUpLeft className="h-3.5 w-3.5" />
        </button>
      </div>
      {quoteExpanded && (
        <div className="mt-1.5 border border-border/60 rounded-md bg-muted/20 overflow-hidden">
          <div className="px-3 py-2">
            {quoteLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground/60" />
              </div>
            ) : quoteError || quoteContent === '' ? (
              <div className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>加载失败</span>
                <button
                  type="button"
                  onClick={onRetry || onToggle}
                  className="text-primary hover:underline cursor-pointer"
                >
                  重试
                </button>
              </div>
            ) : (
              <div className="max-h-50 overflow-y-auto prose prose-stone dark:prose-invert prose-sm max-w-none wrap-break-word">
                <MarkdownRender content={quoteContent} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
