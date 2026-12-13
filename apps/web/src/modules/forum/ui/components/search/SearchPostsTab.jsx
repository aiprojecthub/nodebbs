import Link from '@/components/common/Link';
import { Hash } from 'lucide-react';
import { Pager } from '@/components/common/Pagination';
import Time from '@/components/common/Time';
import { getPostHref } from '@/utils/topicHref';
import { HighlightText } from '@/modules/forum/ui/components/search/HighlightText';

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

/**
 * 回复搜索结果 Tab 组件
 * 剥离原始 Markdown / 隐藏块语法并统一卡片与对齐
 */
export function SearchPostsTab({ loading, results, onLoadPage, searchQuery }) {
  const { items, total, page, limit } = results;

  if (loading) {
    return (
      <div className="space-y-3 animate-pulse" aria-busy="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card-base p-4 space-y-2.5">
            <div className="h-3.5 w-1/2 rounded bg-muted" />
            <div className="h-4 w-full rounded bg-muted" />
            <div className="h-3 w-36 rounded bg-muted" />
          </div>
        ))}
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="card-base text-center py-16 px-4">
        <Hash className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
        <div className="text-base font-semibold text-foreground mb-1">
          未找到相关回复
        </div>
        <p className="text-sm text-muted-foreground">
          尝试使用不同的关键词搜索
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground tabular-nums">
        搜索 <span className="font-medium text-foreground">{searchQuery}</span> 共 {total} 条结果
      </div>

      <div className="space-y-2.5">
        {items.map((post) => (
          <Link
            key={post.id}
            href={getPostHref(post.topicId, post.postNumber)}
            className="block card-base p-4 hover:bg-muted/40 transition-colors"
          >
            <div className="text-sm font-medium text-muted-foreground mb-1.5 truncate">
              <HighlightText text={post.topicTitle} keyword={searchQuery} />
            </div>
            <div className="text-sm text-card-foreground line-clamp-3 mb-2.5 leading-relaxed wrap-break-word">
              <HighlightText
                text={stripMarkdownPreview(post.content)}
                keyword={searchQuery}
              />
            </div>
            <div className="flex items-center text-xs text-muted-foreground tabular-nums">
              <span className="font-medium text-foreground/80">
                {post.userName || post.username}
              </span>
              <span className="mx-2">·</span>
              <span>#{post.postNumber}</span>
              <span className="mx-2">·</span>
              <span>
                <Time date={post.createdAt} fromNow />
              </span>
            </div>
          </Link>
        ))}
      </div>

      {total > limit && (
        <Pager
          total={total}
          page={page}
          pageSize={limit}
          onPageChange={(p) => onLoadPage('posts', p)}
        />
      )}
    </div>
  );
}
