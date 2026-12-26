'use client';

import { useState, useEffect } from 'react';
import Link from '@/components/common/Link';
import { useDebounce } from '@uidotdev/usehooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { userApi, topicApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  AlertCircle,
  BookmarkX,
  Eye,
  Loader2,
  MessageSquare,
  Search,
  Star,
  X,
} from 'lucide-react';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import Time from '@/components/common/Time';
import { toast } from 'sonner';

const UI_DEFAULT_SORT = 'latest';

export function FavoriteTopics() {
  const { user } = useAuth();

  const [topics, setTopics] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400);
  const [sort, setSort] = useState(UI_DEFAULT_SORT);

  const limit = 20;

  useEffect(() => {
    if (user?.id) {
      fetchFavorites();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, page, debouncedSearch, sort]);

  const fetchFavorites = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = { page, limit };
      if (sort && sort !== UI_DEFAULT_SORT) params.sort = sort;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();

      const data = await userApi.getBookmarks(user.username, params);
      setTopics(data.items || []);
      setTotalCount(data.total || 0);
      setTotalPages(Math.ceil((data.total || 0) / limit));
    } catch (err) {
      console.error('Error fetching favorites:', err);
      setError(err?.message || '获取收藏列表失败，请稍后重试');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRemoveBookmark = async (topicId) => {
    if (removingId) return;
    setRemovingId(topicId);
    try {
      await topicApi.unbookmark(topicId);
      setTopics((prev) => prev.filter((t) => t.id !== topicId));
      setTotalCount((prev) => Math.max(0, prev - 1));
      toast.success('已取消收藏');
    } catch (err) {
      toast.error(err?.message || '取消收藏失败');
    } finally {
      setRemovingId(null);
    }
  };

  const handlePageChange = (newPage) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setPage(newPage);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const handleSortChange = (value) => {
    setSort(value);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {/* 筛选工具栏 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            aria-label="搜索收藏话题"
            placeholder="搜索收藏..."
            value={search}
            onChange={handleSearchChange}
            className="pl-9 pr-8 h-9"
          />
          {search && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!isLoading && (
            <span className="text-xs text-muted-foreground tabular-nums">
              共 {totalCount} 篇
            </span>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">排序：</span>
            <Select value={sort} onValueChange={handleSortChange}>
              <SelectTrigger className="w-32 h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UI_DEFAULT_SORT}>最近收藏</SelectItem>
                <SelectItem value="latest_topic">最新发布</SelectItem>
                <SelectItem value="popular">最热话题</SelectItem>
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
          <Button variant="outline" size="sm" onClick={fetchFavorites}>
            重试
          </Button>
        </div>
      ) : topics.length > 0 ? (
        <div className="space-y-3">
          <div className="space-y-2.5">
            {topics.map((topic) => (
              <div
                key={topic.id}
                className="card-base px-4 py-3.5 flex items-start justify-between gap-3 hover:bg-muted/30 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/topic/${topic.id}`}
                    className="text-[15px] font-semibold text-foreground hover:text-primary transition-colors line-clamp-2 wrap-break-word"
                  >
                    {topic.title}
                  </Link>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-xs text-muted-foreground tabular-nums">
                    {(topic.userName || topic.username) && (
                      <span>{topic.userName || topic.username}</span>
                    )}
                    {topic.categoryName && (
                      <>
                        <span className="text-border">·</span>
                        <span className="inline-flex items-center gap-1">
                          <span
                            className="w-2 h-2 rounded-full bg-primary/60"
                            style={topic.categoryColor ? { backgroundColor: topic.categoryColor } : undefined}
                          />
                          {topic.categoryName}
                        </span>
                      </>
                    )}
                    <span className="text-border">·</span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="w-3 h-3" />
                      {Math.max((topic.postCount || 1) - 1, 0)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Eye className="w-3 h-3" />
                      {topic.viewCount || 0}
                    </span>
                    <span className="text-border">·</span>
                    <Time date={topic.bookmarkedAt || topic.createdAt} fromNow />
                  </div>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={removingId === topic.id}
                  onClick={() => handleRemoveBookmark(topic.id)}
                  className="h-8 px-2.5 text-xs text-muted-foreground hover:text-destructive shrink-0 gap-1"
                  title="取消收藏"
                >
                  {removingId === topic.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkX className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">取消收藏</span>
                </Button>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <Pager
              total={totalCount}
              page={page}
              pageSize={limit}
              onPageChange={handlePageChange}
            />
          )}
        </div>
      ) : (
        <div className="card-base p-12 text-center">
          <Star className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-card-foreground mb-1">
            {search ? '没有找到相关收藏' : '还没有收藏'}
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            {search ? '换个关键词试试或清空搜索' : '收藏你感兴趣的话题，方便以后查看'}
          </p>
          {search ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
            >
              清空搜索
            </Button>
          ) : (
            <Link href="/">
              <Button variant="outline" size="sm">去发现话题</Button>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
