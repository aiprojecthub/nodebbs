'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TopicList } from '@/modules/forum/components/topic/TopicList';
import { topicApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { AlertCircle, MessageSquare } from 'lucide-react';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { cn } from '@/lib/utils';

const STATUS_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'pinned', label: '置顶' },
  { value: 'closed', label: '已关闭' },
  { value: 'pending', label: '待审核' },
  { value: 'rejected', label: '已拒绝' },
];

export function CreatedTopics() {
  const { user } = useAuth();

  const [topics, setTopics] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [sortBy, setSortBy] = useState('latest');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const limit = 20;

  useEffect(() => {
    if (user?.id) {
      fetchTopics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, filter, sortBy, page]);

  const fetchTopics = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = {
        userId: user.id,
        sort: sortBy,
        page,
        limit,
      };

      if (filter === 'pinned') {
        params.isPinned = true;
      } else if (filter === 'closed') {
        params.isClosed = true;
      } else if (filter === 'pending') {
        params.approvalStatus = 'pending';
      } else if (filter === 'rejected') {
        params.approvalStatus = 'rejected';
      }

      const data = await topicApi.getList(params);
      setTopics(data.items || []);
      setTotalCount(data.total || 0);
      setTotalPages(Math.ceil((data.total || 0) / limit));
    } catch (err) {
      console.error('Error fetching topics:', err);
      setError(err?.message || '获取话题列表失败，请稍后重试');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFilterChange = (newFilter) => {
    setFilter(newFilter);
    setPage(1);
  };

  const handleSortChange = (newSort) => {
    setSortBy(newSort);
    setPage(1);
  };

  const handlePageChange = (newPage) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setPage(newPage);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const emptyTitleMap = {
    all: '还没有发布话题',
    pinned: '没有置顶的话题',
    closed: '没有已关闭的话题',
    pending: '没有待审核的话题',
    rejected: '没有被拒绝的话题',
  };

  return (
    <div className="space-y-4">
      {/* 筛选和排序 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {STATUS_FILTERS.map((item) => {
            const active = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => handleFilterChange(item.value)}
                className={cn(
                  'px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!isLoading && (
            <span className="text-xs text-muted-foreground tabular-nums">
              共 {totalCount} 篇
            </span>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">排序：</span>
            <Select value={sortBy} onValueChange={handleSortChange}>
              <SelectTrigger className="w-32 h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="latest">最新回复</SelectItem>
                <SelectItem value="newest">最新发布</SelectItem>
                <SelectItem value="trending">热门话题</SelectItem>
                <SelectItem value="popular">精华话题</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {isLoading ? (
        <Loading text="加载中..." className="py-12" />
      ) : error ? (
        <div className="card-base p-10 text-center space-y-3">
          <AlertCircle className="h-10 w-10 text-destructive mx-auto" />
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={fetchTopics}>
            重试
          </Button>
        </div>
      ) : topics.length > 0 ? (
        <>
          <Suspense fallback={<Loading text="加载中..." />}>
            <TopicList data={topics} />
          </Suspense>

          {totalPages > 1 && (
            <Pager
              total={totalCount}
              page={page}
              pageSize={limit}
              onPageChange={handlePageChange}
            />
          )}
        </>
      ) : (
        <div className="card-base p-12 text-center">
          <MessageSquare className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-card-foreground mb-1">
            {emptyTitleMap[filter] || '暂无话题'}
          </h3>
          {filter === 'all' && (
            <>
              <p className="text-sm text-muted-foreground mb-4">
                开始你的第一个话题，与社区分享你的想法
              </p>
              <Link href="/create">
                <Button size="sm">发布新话题</Button>
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}
