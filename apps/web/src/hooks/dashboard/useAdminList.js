'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useDebounce } from '@uidotdev/usehooks';
import { toast } from 'sonner';

/**
 * 管理后台通用分页列表 Hook
 * 处理搜索、筛选、分页的公共逻辑
 *
 * @param {Object} options
 * @param {Function} options.fetchFn - async (params) => { items, total }
 * @param {number} [options.pageSize=20] - 每页条数
 * @param {Object} [options.defaultFilters={}] - 默认筛选值
 * @param {number} [options.debounceMs=500] - 搜索防抖延迟
 * @param {boolean} [options.fetchOnMount=true] - 是否挂载时自动请求
 */
export function useAdminList({
  fetchFn,
  pageSize = 20,
  defaultFilters = {},
  debounceMs = 500,
  fetchOnMount = true,
}) {
  // ===== 列表数据 =====
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(fetchOnMount);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  // ===== 搜索 =====
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, debounceMs);

  // ===== 筛选 =====
  const [filters, setFilters] = useState(defaultFilters);

  // 记录上次请求的搜索词，避免 page > 1 时改搜索词触发「旧页码 + 第 1 页」双重请求
  const prevSearchRef = useRef(debouncedSearch);
  // 控制首次挂载是否自动请求
  const hasFetched = useRef(false);
  // 请求序号防竞态乱序覆盖
  const reqSeqRef = useRef(0);
  // 用 ref 持有最新的 fetchFn，避免闭包捕获过时引用
  const fetchFnRef = useRef(fetchFn);
  fetchFnRef.current = fetchFn;

  // 数据请求
  const fetchData = useCallback(async (overridePage) => {
    const targetPage = overridePage ?? page;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const activeFilters = {};
      for (const [key, value] of Object.entries(filters)) {
        if (value !== 'all') {
          activeFilters[key] = value;
        }
      }

      const params = {
        page: targetPage,
        limit: pageSize,
        ...(debouncedSearch?.trim() ? { search: debouncedSearch.trim() } : {}),
        ...activeFilters,
      };

      const data = await fetchFnRef.current(params);
      if (seq !== reqSeqRef.current) return;
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      console.error('获取列表数据失败:', err);
      toast.error(err.message || '获取数据失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, pageSize, debouncedSearch, filters]);

  useEffect(() => {
    if (debouncedSearch !== prevSearchRef.current) {
      prevSearchRef.current = debouncedSearch;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }

    if (!fetchOnMount && !hasFetched.current) {
      hasFetched.current = true;
      return;
    }
    hasFetched.current = true;
    fetchData();
  }, [fetchData, debouncedSearch, page, fetchOnMount]);

  // ===== 筛选操作 =====
  const setFilter = useCallback((key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }, []);

  // ===== 乐观更新辅助 =====
  const updateItem = useCallback((id, updates) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...updates } : item))
    );
  }, []);

  const removeItem = useCallback((id) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setTotal((prev) => Math.max(0, prev - 1));
  }, []);

  const prependItem = useCallback((item) => {
    setItems((prev) => [item, ...prev]);
    setTotal((prev) => prev + 1);
  }, []);

  return {
    // 数据
    items,
    loading,
    page,
    total,
    search,
    debouncedSearch,
    filters,
    limit: pageSize,

    // 设置器
    setSearch,
    setPage,
    setFilter,
    setFilters,
    setItems,
    setTotal,

    // 乐观更新
    updateItem,
    removeItem,
    prependItem,

    // 动作
    refreshList: fetchData,
  };
}
