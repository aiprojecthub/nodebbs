'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, AlertCircle, SlidersHorizontal, X, ChevronDown, ChevronUp } from 'lucide-react';
import CategorySelector from '@/modules/forum/components/topic/CategorySelector';
import { SearchTopicsTab } from '@/modules/forum/ui/components/search/SearchTopicsTab';
import { SearchPostsTab } from '@/modules/forum/ui/components/search/SearchPostsTab';
import { SearchUsersTab } from '@/modules/forum/ui/components/search/SearchUsersTab';

/**
 * 搜索页面内容组件
 * 提供主搜索框、可折叠话题分面筛选（分类/标签/作者/排序）、URL 分页与错误重试态
 */
export function SearchContent({
  searchQuery,
  searchType,
  onSearchTypeChange,
  filters = { categoryId: '', tag: '', author: '', sort: 'relevance' },
  onUpdateFilters,
  onResetFilters,
  loading,
  error,
  onRetry,
  searchResults,
  onLoadPage,
}) {
  const router = useRouter();
  const [inputValue, setInputValue] = useState(searchQuery || '');
  const [tagDraft, setTagDraft] = useState(filters.tag || '');
  const [authorDraft, setAuthorDraft] = useState(filters.author || '');

  const activeFilterCount =
    (filters.categoryId ? 1 : 0) +
    (filters.tag ? 1 : 0) +
    (filters.author ? 1 : 0) +
    (filters.sort && filters.sort !== 'relevance' ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0;
  const [filtersExpanded, setFiltersExpanded] = useState(hasActiveFilters);

  useEffect(() => {
    setInputValue(searchQuery || '');
  }, [searchQuery]);

  useEffect(() => {
    setTagDraft(filters.tag || '');
    setAuthorDraft(filters.author || '');
    if (filters.categoryId || filters.tag || filters.author) {
      setFiltersExpanded(true);
    }
  }, [filters.categoryId, filters.tag, filters.author]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const q = inputValue.trim();
    if (!q) return;
    const params = new URLSearchParams({ s: q, type: searchType });
    if (searchType === 'topics') {
      if (filters.categoryId) params.set('categoryId', String(filters.categoryId));
      if (tagDraft.trim()) params.set('tag', tagDraft.trim());
      if (authorDraft.trim()) params.set('author', authorDraft.trim());
      if (filters.sort && filters.sort !== 'relevance') params.set('sort', filters.sort);
    }
    router.push(`/search?${params.toString()}`);
  };

  const commitTextFilters = () => {
    if (!onUpdateFilters) return;
    if (tagDraft.trim() !== (filters.tag || '') || authorDraft.trim() !== (filters.author || '')) {
      onUpdateFilters({ tag: tagDraft.trim(), author: authorDraft.trim() });
    }
  };

  const handleFilterKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitTextFilters();
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">搜索</h1>
        <p className="text-sm text-muted-foreground mt-1">
          查找社区话题、楼层回复与成员
        </p>
      </div>

      {/* 页内可编辑搜索栏 */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            aria-label="搜索关键词"
            placeholder="输入关键词搜索话题、回复或用户..."
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            className="pl-10 h-10"
          />
        </div>
        <Button type="submit" className="h-10 px-5 shrink-0">
          搜索
        </Button>
      </form>

      {!searchQuery ? (
        <div className="text-center py-16 card-base px-4">
          <Search className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
          <div className="text-base font-semibold text-foreground mb-1">
            开始搜索社区内容
          </div>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            支持多关键词搜索，话题结果支持按版块、标签、作者与排序方式精准筛选
          </p>
        </div>
      ) : (
        <Tabs value={searchType} onValueChange={onSearchTypeChange} className="gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <TabsList>
              <TabsTrigger value="topics">话题</TabsTrigger>
              <TabsTrigger value="posts">回复</TabsTrigger>
              <TabsTrigger value="users">用户</TabsTrigger>
            </TabsList>

            {searchType === 'topics' && onUpdateFilters && (
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  type="button"
                  variant={hasActiveFilters ? 'secondary' : 'outline'}
                  size="sm"
                  aria-expanded={filtersExpanded}
                  onClick={() => setFiltersExpanded((prev) => !prev)}
                  className="h-8 px-2.5 text-xs gap-1.5"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>筛选</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-xs tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                  {filtersExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5 opacity-70" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  )}
                </Button>

                <div className="inline-flex rounded-md border border-border bg-card p-0.5">
                  <button
                    type="button"
                    aria-pressed={filters.sort !== 'latest'}
                    onClick={() => onUpdateFilters({ sort: 'relevance' })}
                    className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                      filters.sort !== 'latest'
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    相关度
                  </button>
                  <button
                    type="button"
                    aria-pressed={filters.sort === 'latest'}
                    onClick={() => onUpdateFilters({ sort: 'latest' })}
                    className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                      filters.sort === 'latest'
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    最新
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 可折叠话题分面筛选栏 */}
          {searchType === 'topics' && onUpdateFilters && filtersExpanded && (
            <div className="card-base p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>话题筛选条件</span>
                </div>
                {hasActiveFilters && onResetFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onResetFilters}
                    className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3 mr-1" />
                    重置筛选
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="flex items-center gap-1">
                  <CategorySelector
                    value={filters.categoryId ? Number(filters.categoryId) : null}
                    onChange={(val) => onUpdateFilters({ categoryId: val ? String(val) : '' })}
                    placeholder="全部版块"
                    className="w-full h-9 text-xs"
                  />
                  {filters.categoryId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="清除版块筛选"
                      className="h-9 w-8 shrink-0 text-muted-foreground"
                      onClick={() => onUpdateFilters({ categoryId: '' })}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                <Input
                  type="text"
                  aria-label="按标签筛选"
                  placeholder="标签名（回车应用）"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onBlur={commitTextFilters}
                  onKeyDown={handleFilterKeyDown}
                  className="h-9 text-xs"
                />

                <div className="flex items-center gap-1.5">
                  <Input
                    type="text"
                    aria-label="按作者筛选"
                    placeholder="作者用户名（回车应用）"
                    value={authorDraft}
                    onChange={(e) => setAuthorDraft(e.target.value)}
                    onBlur={commitTextFilters}
                    onKeyDown={handleFilterKeyDown}
                    className="h-9 text-xs flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={commitTextFilters}
                    className="h-9 px-2.5 text-xs shrink-0 sm:hidden"
                  >
                    应用
                  </Button>
                </div>
              </div>
            </div>
          )}

          {error ? (
            <div className="card-base py-12 px-4 text-center space-y-3">
              <AlertCircle className="h-8 w-8 text-destructive mx-auto" />
              <p className="text-sm text-muted-foreground">{error}</p>
              {onRetry && (
                <Button variant="outline" size="sm" onClick={onRetry}>
                  重新搜索
                </Button>
              )}
            </div>
          ) : (
            <>
              <TabsContent value="topics">
                <SearchTopicsTab
                  loading={loading}
                  results={searchResults}
                  onLoadPage={onLoadPage}
                  searchQuery={searchQuery}
                  hasActiveFilters={hasActiveFilters}
                  onResetFilters={onResetFilters}
                />
              </TabsContent>

              <TabsContent value="posts">
                <SearchPostsTab
                  loading={loading}
                  results={searchResults}
                  onLoadPage={onLoadPage}
                  searchQuery={searchQuery}
                />
              </TabsContent>

              <TabsContent value="users">
                <SearchUsersTab
                  loading={loading}
                  results={searchResults}
                  onLoadPage={onLoadPage}
                  searchQuery={searchQuery}
                />
              </TabsContent>
            </>
          )}
        </Tabs>
      )}
    </div>
  );
}
