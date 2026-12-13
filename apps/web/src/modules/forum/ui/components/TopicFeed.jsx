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
  const isComfortable = listStyle === 'comfortable';
  const isGrid = listStyle === 'grid';
  const isWideGrid = isGrid && layout?.showRightSidebar === false;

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
        {topics.map((topic, index) => (
          <Fragment key={topic.id}>
            <TopicCard topic={topic} sort={sort} />
            {itemInserts?.[index] && (
              isGrid ? <div className="col-span-full">{itemInserts[index]}</div> : itemInserts[index]
            )}
          </Fragment>
        ))}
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
