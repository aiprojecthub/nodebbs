'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { MessageSquare, Eye, Pin, Lock, CheckCircle2 } from 'lucide-react';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { getImageUrl, IMAGE_PRESETS, filterValidThumbnails } from '@/utils/image';
import { useForumTheme } from '@/contexts/ThemeContext';

function formatCompact(num) {
  const n = Number(num) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

/**
 * 将列表接口返回的首帖摘要清理为适合网格卡片展示的纯文本（去除常见 Markdown 标记）
 */
function formatPlainSnippet(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(^|\s)[#>*_~-]+(?=\s|$)/g, ' ')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function TopicCard({ topic, sort = 'latest' }) {
  const { layout } = useForumTheme();
  const listStyle = layout?.topicListStyle || 'card';
  const isCompact = listStyle === 'compact';
  const isComfortable = listStyle === 'comfortable';
  const isGrid = listStyle === 'grid';
  const showThumbnails = layout?.showTopicThumbnails !== false && !isCompact;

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
  // 网格卡片使用高清 720x450 封面预设，避免小缩略图拉伸模糊；普通列表使用 144x96 紧凑预设
  const thumbPreset = isGrid ? IMAGE_PRESETS.thumbnail.cover : IMAGE_PRESETS.thumbnail.card;
  const thumbSrc = activeThumb
    ? activeThumb.startsWith('/uploads/')
      ? getImageUrl(activeThumb, thumbPreset)
      : activeThumb
    : null;
  const extraImageCount = Math.max(0, validThumbnails.length - 1 - thumbIdx);
  const plainSnippet = useMemo(
    () => (isGrid ? formatPlainSnippet(topic.snippet) : ''),
    [isGrid, topic.snippet]
  );

  // 兜底捕获 SSR 首屏在 React 水合完成前即加载失败的图片，避免残留裂图图标
  useEffect(() => {
    const img = thumbImgRef.current;
    if (img && img.complete && img.naturalWidth === 0) {
      setThumbIdx((prev) => prev + 1);
    }
  }, [thumbSrc]);

  // 图文网格卡片形态（杂志感 / Bento 视觉画廊，兼顾有图与纯文话题的视觉平衡）
  if (isGrid) {
    const categoryAccent = topic.categoryColor || 'var(--primary)';
    const hasCover = Boolean(showThumbnails && thumbSrc);

    return (
      <article
        data-nb="topic-card"
        data-nb-pinned={isPinned ? 'true' : undefined}
        data-nb-density="grid"
        className={cn(
          'relative card-base overflow-hidden flex flex-col group transition-[border-color,box-shadow] duration-200 hover:border-foreground/20 hover:shadow-sm',
          isPinned && 'bg-primary/[0.025] dark:bg-primary/[0.06] border-primary/25'
        )}
      >
        {/* 有图话题：内嵌圆角 16:10 高清封面，保留呼吸留白与克制的图数角标 */}
        {hasCover && (
          <div className="p-2.5 pb-0">
            <div className="relative aspect-[16/10] w-full rounded-[max(4px,calc(var(--radius)-4px))] bg-muted/60 overflow-hidden ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08]">
              <img
                ref={thumbImgRef}
                src={thumbSrc}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setThumbIdx((prev) => prev + 1)}
                className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
              />
              {extraImageCount > 0 && (
                <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-white text-[11px] font-medium tabular-nums">
                  +{extraImageCount}
                </span>
              )}
            </div>
          </div>
        )}

        {/* 主体内容区 */}
        <div className={cn('p-4 flex-1 flex flex-col', hasCover && 'pt-3.5')}>
          <div className="flex-1 flex flex-col">
            {/* 顶部元信息行：版块胶囊 + 相对时间 */}
            <div className="flex items-center justify-between gap-2 text-xs mb-2.5">
              <div className="flex items-center gap-1.5 min-w-0">
                {topic.categoryName && (
                  <Link
                    href={`/categories/${topic.categorySlug}`}
                    className="relative z-10 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium text-foreground/80 hover:text-primary transition-colors max-w-full"
                    style={{
                      backgroundColor: topic.categoryColor
                        ? `color-mix(in oklch, ${topic.categoryColor} 11%, transparent)`
                        : 'var(--muted)',
                    }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: categoryAccent }}
                    />
                    <span className="truncate">{topic.categoryName}</span>
                  </Link>
                )}
                {isPinned && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] font-medium bg-primary/10 text-primary shrink-0">
                    <Pin className="w-2.5 h-2.5" />
                    置顶
                  </span>
                )}
                {topic.acceptedPostId && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 shrink-0">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    已解决
                  </span>
                )}
              </div>

              <Time
                date={displayTime}
                fromNow
                className="text-[11px] text-muted-foreground/85 tabular-nums shrink-0"
              />
            </div>

            {/* 标题 */}
            <h3
              className={cn(
                'leading-snug tracking-[-0.01em] wrap-break-word line-clamp-2',
                hasCover ? 'text-[15px]' : 'text-base'
              )}
            >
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

            {/* 正文摘要：无图卡片展示 4 行饱满摘要填补视觉权重，有图卡片展示 2 行精炼导语 */}
            {plainSnippet && (
              <p
                className={cn(
                  'mt-2 text-muted-foreground leading-relaxed wrap-break-word',
                  hasCover ? 'text-xs line-clamp-2' : 'text-[13px] line-clamp-4'
                )}
              >
                {plainSnippet}
              </p>
            )}

            {/* 标签行 */}
            {visibleTags.length > 0 && (
              <div className="flex items-center flex-wrap gap-1.5 mt-3">
                {visibleTags.map((tag) => {
                  const tagSlug = typeof tag === 'string' ? tag : tag.slug;
                  const tagName = typeof tag === 'string' ? tag : tag.name;
                  return (
                    <Link
                      key={tagSlug || tagName}
                      href={`/tags/${tagSlug}`}
                      className="relative z-10 px-1.5 py-0.5 rounded text-[11px] bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      #{tagName}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部通透作者与统计栏（内置于卡片统一边距，恒定贴底对齐） */}
          <div className="mt-4 pt-3 border-t border-border/45 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <Link
              href={`/users/${topic.username}`}
              className="relative z-10 flex items-center gap-2 min-w-0 hover:text-primary transition-colors"
              aria-label={`查看 ${topic.userName || topic.username} 的主页`}
            >
              <UserAvatar
                url={topic.userAvatar}
                name={topic.userName || topic.username}
                size="xs"
                frameMetadata={topic.userAvatarFrame?.itemMetadata}
              />
              <span className="font-medium text-foreground/80 truncate max-w-28">
                {topic.userName || topic.username}
              </span>
            </Link>

            <div className="flex items-center gap-3 tabular-nums shrink-0 text-muted-foreground/85">
              <span className="inline-flex items-center gap-1" title={`${replyCount} 条回复`}>
                <MessageSquare className="w-3.5 h-3.5 opacity-75" />
                {formatCompact(replyCount)}
              </span>
              <span className="inline-flex items-center gap-1" title={`${viewCount} 次浏览`}>
                <Eye className="w-3.5 h-3.5 opacity-75" />
                {formatCompact(viewCount)}
              </span>
            </div>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article
      data-nb="topic-card"
      data-nb-pinned={isPinned ? 'true' : undefined}
      data-nb-density={listStyle}
      className={cn(
        'relative flex items-start transition-colors group',
        isCompact
          ? 'gap-2.5 px-3.5 py-2.5 hover:bg-muted/40'
          : isComfortable
            ? 'gap-4 px-5 py-4 card-base hover:border-primary/35 hover:shadow-xs'
            : 'gap-3.5 px-4 py-3.5 hover:bg-muted/40',
        isPinned && 'bg-primary/[0.03] dark:bg-primary/[0.07]'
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
          size={isCompact ? 'xs' : isComfortable ? 'md' : 'sm'}
          frameMetadata={topic.userAvatarFrame?.itemMetadata}
        />
      </Link>

      {/* 主信息区 */}
      <div className="flex-1 min-w-0">
        {/* 标题行：徽章内联在标题流中，避免长标题换行后第二行缩进错位；标题链接拉伸覆盖整张卡片 */}
        <h3
          className={cn(
            'leading-snug wrap-break-word',
            isCompact
              ? 'text-sm line-clamp-1'
              : isComfortable
                ? 'text-base line-clamp-2'
                : 'text-[15px] line-clamp-2'
          )}
        >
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

      {/* 右侧紧凑配图缩略图（紧凑模式或站长关闭缩略图时隐藏） */}
      {showThumbnails && thumbSrc && (
        <div
          aria-hidden="true"
          className={cn(
            'hidden sm:block relative rounded-md overflow-hidden bg-muted/60 shrink-0 self-center pointer-events-none ring-1 ring-inset ring-black/10 dark:ring-white/10',
            isComfortable ? 'w-24 h-16' : 'w-[72px] h-12'
          )}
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
