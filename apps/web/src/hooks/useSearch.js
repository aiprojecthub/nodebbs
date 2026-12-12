import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { searchApi } from '@/lib/api';

const ALLOWED_TYPES = new Set(['topics', 'posts', 'users']);

/**
 * 搜索逻辑 Hook
 * - URL 持久化：关键词 (?s)、Tab (?type)、分页 (?p) 与话题分面筛选 (?categoryId/tag/author/sort)
 * - 独立缓存 key，切换筛选不影响回复/用户缓存，防竞态请求丢弃
 */
export function useSearch() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get('s') || '';
  const rawType = searchParams.get('type') || 'topics';
  const typeParam = ALLOWED_TYPES.has(rawType) ? rawType : 'topics';
  const pageParam = Math.max(1, parseInt(searchParams.get('p'), 10) || 1);

  const categoryId = searchParams.get('categoryId') || '';
  const tag = searchParams.get('tag') || '';
  const author = searchParams.get('author') || '';
  const sort = searchParams.get('sort') === 'latest' ? 'latest' : 'relevance';

  const filters = useMemo(
    () => ({ categoryId, tag, author, sort }),
    [categoryId, tag, author, sort]
  );

  const filterKey = `${categoryId}|${tag}|${author}|${sort}`;

  const [loading, setLoading] = useState(!!searchQuery);
  const [error, setError] = useState(null);
  const [searchType, setSearchType] = useState(typeParam);
  const [cache, setCache] = useState({});
  const cacheRef = useRef({});
  const requestSeqRef = useRef(0);

  const activeCacheKey =
    searchType === 'topics'
      ? `topics:${pageParam}:${filterKey}`
      : `${searchType}:${pageParam}`;

  const currentResults =
    cache[activeCacheKey] || { items: [], total: 0, page: pageParam, limit: 20 };

  const loadData = useCallback(async (type, page = 1, forceReload = false) => {
    const q = searchQuery.trim();
    if (!q) return;

    const cacheKey = type === 'topics' ? `topics:${page}:${filterKey}` : `${type}:${page}`;
    if (!forceReload && cacheRef.current[cacheKey]) {
      setError(null);
      setLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const topicFilters = type === 'topics'
        ? {
            ...(categoryId ? { categoryId: Number(categoryId) } : {}),
            ...(tag.trim() ? { tag: tag.trim() } : {}),
            ...(author.trim() ? { author: author.trim() } : {}),
            sort,
          }
        : {};
      const data = await searchApi.search(q, type, page, 20, topicFilters);
      if (seq !== requestSeqRef.current) return;

      cacheRef.current = { ...cacheRef.current, [cacheKey]: data };
      setCache(cacheRef.current);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      console.error('搜索失败:', err);
      setError(err?.message || '搜索请求失败，请稍后重试');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [searchQuery, categoryId, tag, author, sort, filterKey]);

  useEffect(() => {
    setSearchType(typeParam);
  }, [typeParam]);

  // 搜索关键词改变时清空全部缓存
  useEffect(() => {
    cacheRef.current = {};
    setCache({});
    setError(null);
  }, [searchQuery]);

  // 关键词 / Tab / 页码 / 筛选变化时按需加载
  useEffect(() => {
    if (searchQuery.trim()) {
      loadData(typeParam, pageParam, false);
    } else {
      setLoading(false);
    }
    return () => {
      requestSeqRef.current++;
    };
  }, [searchQuery, typeParam, pageParam, filterKey, loadData]);

  // 切换 Tab：同步 URL 并重置分页
  const handleTypeChange = useCallback((type) => {
    if (!ALLOWED_TYPES.has(type)) return;
    setSearchType(type);
    const params = new URLSearchParams(searchParams.toString());
    params.set('type', type);
    params.delete('p');
    if (type !== 'topics') {
      params.delete('categoryId');
      params.delete('tag');
      params.delete('author');
      params.delete('sort');
    }
    router.replace(`/search?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  // 更新分面筛选并重置分页到第 1 页
  const updateFilters = useCallback((patch) => {
    const params = new URLSearchParams(searchParams.toString());
    const next = { ...filters, ...patch };
    params.delete('p');

    if (next.categoryId) params.set('categoryId', String(next.categoryId));
    else params.delete('categoryId');

    if (next.tag?.trim()) params.set('tag', next.tag.trim());
    else params.delete('tag');

    if (next.author?.trim()) params.set('author', next.author.trim());
    else params.delete('author');

    if (next.sort && next.sort !== 'relevance') params.set('sort', next.sort);
    else params.delete('sort');

    router.replace(`/search?${params.toString()}`, { scroll: false });
  }, [filters, router, searchParams]);

  const resetFilters = useCallback(() => {
    updateFilters({ categoryId: '', tag: '', author: '', sort: 'relevance' });
  }, [updateFilters]);

  // 翻页写入 URL 并平滑回到顶部
  const loadTypePage = useCallback((type, page) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('type', type);
    if (page <= 1) params.delete('p');
    else params.set('p', String(page));
    router.push(`/search?${params.toString()}`, { scroll: false });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [router, searchParams]);

  const retry = useCallback(() => {
    loadData(searchType, pageParam, true);
  }, [loadData, searchType, pageParam]);

  return {
    searchQuery,
    searchType,
    setSearchType: handleTypeChange,
    filters,
    updateFilters,
    resetFilters,
    loading,
    error,
    retry,
    searchResults: currentResults,
    loadTypePage,
  };
}
