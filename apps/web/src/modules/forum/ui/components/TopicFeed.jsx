'use client';

import { Fragment } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { MessageSquarePlus } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Pager } from '@/components/common/Pagination';
import TopicCard from '@/modules/forum/ui/components/TopicCard';
import { useForumTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

export default function TopicFeed({
  topics,
  totalTopics,
  currentPage,
  totalPages,
  limit,
  showPagination,
  onPageChange,
  itemInserts,
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sort = searchParams.get('sort') || 'latest';
  const { layout } = useForumTheme();
  const listStyle = layout?.topicListStyle || 'card';
  const isCompact = listStyle === 'compact';
  const isComfortable = listStyle === 'comfortable';
  const isGrid = listStyle === 'grid';
  const isWideGrid = isGrid && layout?.showRightSidebar === false;

  const indexedTopics = topics.map((topic, index) => ({ topic, index }));
  const pinnedEntries = indexedTopics.filter(({ topic }) => topic.isPinned);
  const regularEntries = indexedTopics.filter(({ topic }) => !topic.isPinned);
  const pinnedListStyle = isCompact ? 'compact' : 'card';
  // 落入置顶区下标的插槽（如首页第 5 条后的广告位）移出置顶卡片组外渲染，避免侵入置顶区
  const pinnedGroupInserts = pinnedEntries
    .map(({ index }) => itemInserts?.[index])
    .filter(Boolean);

  const getPageHref = (targetPage) => {
    const params = new URLSearchParams(searchParams.toString());
    if (targetPage <= 1) {
      params.delete('p');
    } else {
      params.set('p', String(targetPage));
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  if (topics.length === 0) {
    return (
      <div className="py-14 px-6 text-center card-base flex flex-col items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
          <MessageSquarePlus className="w-6 h-6" />
        </div>
        <div>
          <p className="text-base font-medium text-foreground">暂无话题</p>
          <p className="text-sm text-muted-foreground mt-1">
            还没有相关讨论，来发布第一个话题开启交流吧
          </p>
        </div>
        <Button asChild size="sm" className="mt-1">
          <Link href="/create">发布新话题</Link>
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className={cn(isGrid || isComfortable ? 'space-y-4' : 'space-y-3')}>
        {/* 置顶话题独立卡片组（全模式统一为纯净实底条状卡片组，避免主色边框或打乱图文网格对齐） */}
        {pinnedEntries.length > 0 && (
          <div
            data-nb="topic-feed"
            data-nb-group="pinned"
            data-nb-density={pinnedListStyle}
            className="card-base overflow-hidden divide-y divide-border/60"
          >
            {pinnedEntries.map(({ topic }) => (
              <TopicCard
                key={topic.id}
                topic={topic}
                sort={sort}
                listStyle={pinnedListStyle}
              />
            ))}
          </div>
        )}

        {pinnedGroupInserts.map((insert, idx) => (
          <Fragment key={`pinned-insert-${idx}`}>{insert}</Fragment>
        ))}

        {/* 常规话题流 */}
        {regularEntries.length > 0 && (
          <div
            data-nb="topic-feed"
            data-nb-density={listStyle}
            className={cn(
              isGrid
                ? isWideGrid
                  ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'
                  : 'grid grid-cols-1 sm:grid-cols-2 gap-4'
                : isComfortable
                  ? 'flex flex-col gap-3'
                  : 'card-base overflow-hidden divide-y divide-border/60'
            )}
          >
            {regularEntries.map(({ topic, index }) => (
              <Fragment key={topic.id}>
                <TopicCard topic={topic} sort={sort} />
                {itemInserts?.[index] && (
                  isGrid ? <div className="col-span-full">{itemInserts[index]}</div> : itemInserts[index]
                )}
              </Fragment>
            ))}
          </div>
        )}
      </div>

      {showPagination && totalPages > 1 && (
        <div className="py-6 flex justify-center">
          <Pager
            total={totalTopics}
            page={currentPage}
            pageSize={limit}
            onPageChange={onPageChange}
            getPageHref={getPageHref}
          />
        </div>
      )}
    </>
  );
}
