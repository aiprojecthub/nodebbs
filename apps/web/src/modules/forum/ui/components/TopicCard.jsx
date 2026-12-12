'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { MessageSquare, Eye, Pin, Lock, CheckCircle2 } from 'lucide-react';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { getImageUrl, IMAGE_PRESETS, filterValidThumbnails } from '@/utils/image';

function formatCompact(num) {
  const n = Number(num) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

export default function TopicCard({ topic, sort = 'latest' }) {
  const replyCount = Math.max((topic.postCount || 1) - 1, 0);
  const viewCount = Number(topic.viewCount) || 0;
  const isPinned = topic.isPinned;

  const isNewestSort = sort === 'newest';
  const displayTime = isNewestSort
    ? topic.createdAt
    : topic.lastPostAt || topic.createdAt;
  const timePrefix = isNewestSort
    ? '发布于'
    : (topic.lastPostAt && replyCount > 0 ? '最后回复' : '发布于');

  const allTags = Array.isArray(topic.tags) ? topic.tags : [];
  const visibleTags = allTags.slice(0, 3);
  const hiddenTagCount = Math.max(0, allTags.length - 3);

  const validThumbnails = useMemo(() => filterValidThumbnails(topic.images), [topic.images]);
  const thumbListKey = validThumbnails.join('\n');
  const [thumbIdx, setThumbIdx] = useState(0);
  const thumbImgRef = useRef(null);

  useEffect(() => {
    setThumbIdx(0);
  }, [thumbListKey]);

  const activeThumb = validThumbnails[thumbIdx] || null;
  // 仅对站内相对 /uploads/ 路径套用 IPX 3:2 缩略预设，确保 SSR 与客户端 src 严格一致（无 hydration mismatch）
  const thumbSrc = activeThumb
    ? activeThumb.startsWith('/uploads/')
      ? getImageUrl(activeThumb, IMAGE_PRESETS.thumbnail.card)
      : activeThumb
    : null;
  const extraImageCount = Math.max(0, validThumbnails.length - 1 - thumbIdx);

  // 兜底捕获 SSR 首屏在 React 水合完成前即加载失败的图片，避免残留裂图图标
  useEffect(() => {
    const img = thumbImgRef.current;
    if (img && img.complete && img.naturalWidth === 0) {
      setThumbIdx((prev) => prev + 1);
    }
  }, [thumbSrc]);

  return (
    <article
      className={cn(
        'relative flex items-start gap-3.5 px-4 py-3.5 hover:bg-muted/40 transition-colors group',
        isPinned && 'bg-primary/[0.03] dark:bg-primary/[0.07]',
      )}
    >
      {/* 用户头像（z-10 保持独立可点） */}
      <Link
        href={`/users/${topic.username}`}
        className="relative z-10 shrink-0 mt-0.5 hover:opacity-85 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full"
        aria-label={`查看 ${topic.userName || topic.username} 的主页`}
      >
        <UserAvatar
          url={topic.userAvatar}
          name={topic.userName || topic.username}
          size="sm"
          frameMetadata={topic.userAvatarFrame?.itemMetadata}
        />
      </Link>

      {/* 主信息区 */}
      <div className="flex-1 min-w-0">
        {/* 标题行：徽章内联在标题流中，避免长标题换行后第二行缩进错位；标题链接拉伸覆盖整张卡片 */}
        <h3 className="text-[15px] leading-snug wrap-break-word line-clamp-2">
          {isPinned && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mr-1.5 rounded text-xs font-medium bg-primary/10 text-primary align-middle">
              <Pin className="w-3 h-3" />
              {topic.pinScope === 'category' ? '版块置顶' : '全站置顶'}
            </span>
          )}
          {topic.isClosed && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mr-1.5 rounded text-xs font-medium bg-muted text-muted-foreground align-middle">
              <Lock className="w-3 h-3" />
              已关闭
            </span>
          )}
          {topic.acceptedPostId && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mr-1.5 rounded text-xs font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 align-middle">
              <CheckCircle2 className="w-3 h-3" />
              已解决
            </span>
          )}
          {topic.unreadCount > 0 && (
            <span className="inline-flex items-center px-1.5 py-0.5 mr-1.5 rounded-full text-xs font-medium bg-primary/15 text-primary align-middle tabular-nums">
              {topic.unreadCount} 条未读
            </span>
          )}
          {topic.approvalStatus === 'pending' && (
            <Badge variant="outline" className="text-chart-5 border-chart-5 text-xs mr-1.5 align-middle">
              待审核
            </Badge>
          )}
          {topic.approvalStatus === 'rejected' && (
            <Badge variant="outline" className="text-destructive border-destructive text-xs mr-1.5 align-middle">
              已拒绝
            </Badge>
          )}
          <Link
            href={`/topic/${topic.id}`}
            className={cn(
              'font-semibold text-foreground visited:text-muted-foreground group-hover:text-primary transition-colors before:absolute before:inset-0 before:z-0 focus-visible:outline-none focus-visible:underline',
              isPinned && 'font-bold'
            )}
          >
            {topic.title}
          </Link>
        </h3>

        {/* 元信息行：作者 · 版块（带色点） · 时间语义 · 标签 */}
        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 mt-1.5 text-xs text-muted-foreground">
          <Link
            href={`/users/${topic.username}`}
            className="relative z-10 text-foreground/80 font-medium hover:text-primary transition-colors truncate max-w-32"
          >
            {topic.userName || topic.username}
          </Link>

          {topic.categoryName && (
            <>
              <span aria-hidden className="text-border">·</span>
              <Link
                href={`/categories/${topic.categorySlug}`}
                className="relative z-10 inline-flex items-center gap-1.5 hover:text-primary transition-colors"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0 bg-primary/60"
                  style={topic.categoryColor ? { backgroundColor: topic.categoryColor } : undefined}
                />
                {topic.categoryIsPrivate && (
                  <Lock className="w-3 h-3 text-muted-foreground shrink-0" title="私有版块" />
                )}
                <span className="truncate max-w-28">{topic.categoryName}</span>
              </Link>
            </>
          )}

          <span aria-hidden className="text-border">·</span>
          <span className="inline-flex items-center gap-1">
            <span>{timePrefix}</span>
            <Time date={displayTime} fromNow />
          </span>

          {visibleTags.length > 0 && (
            <div className="hidden sm:inline-flex items-center gap-1.5 ml-0.5">
              {visibleTags.map((tag) => {
                const tagSlug = typeof tag === 'string' ? tag : tag.slug;
                const tagName = typeof tag === 'string' ? tag : tag.name;
                return (
                  <Link
                    key={tagSlug || tagName}
                    href={`/tags/${tagSlug}`}
                    className="relative z-10 px-1.5 py-0.5 rounded bg-muted/70 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  >
                    #{tagName}
                  </Link>
                );
              })}
              {hiddenTagCount > 0 && (
                <span className="text-muted-foreground tabular-nums">+{hiddenTagCount}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 右侧紧凑配图缩略图（形态 A：固定 72×48px 不破坏行高，多图叠加 +N，加载失败自动回退隐藏） */}
      {thumbSrc && (
        <div
          aria-hidden="true"
          className="hidden sm:block relative w-[72px] h-12 rounded-md overflow-hidden bg-muted/60 shrink-0 self-center pointer-events-none ring-1 ring-inset ring-black/10 dark:ring-white/10"
        >
          <img
            ref={thumbImgRef}
            src={thumbSrc}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setThumbIdx((prev) => prev + 1)}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
          />
          {extraImageCount > 0 && (
            <span className="absolute bottom-0.5 right-0.5 px-1 py-px rounded bg-black/65 text-white text-xs leading-tight font-medium tabular-nums">
              +{extraImageCount}
            </span>
          )}
        </div>
      )}

      {/* 右侧统计：固定宽度列纵向对齐 + 紧凑大数格式化 */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums shrink-0 pt-0.5">
        <span className="inline-flex items-center gap-1 min-w-9 justify-end" title={`${replyCount} 条回复`}>
          <MessageSquare className="w-3.5 h-3.5 opacity-75" />
          {formatCompact(replyCount)}
        </span>
        <span className="hidden sm:inline-flex items-center gap-1 min-w-12 justify-end" title={`${viewCount} 次浏览`}>
          <Eye className="w-3.5 h-3.5 opacity-75" />
          {formatCompact(viewCount)}
        </span>
      </div>
    </article>
  );
}
