'use client';

import { useSearch } from '@/hooks/useSearch';
import { SearchContent } from '@/modules/forum/ui/components/search/SearchContent';

/**
 * 搜索结果页（客户端组件）
 * 左侧栏由 PageLayout 提供
 */
export default function SearchView() {
  const {
    searchQuery,
    searchType,
    setSearchType,
    filters,
    updateFilters,
    resetFilters,
    loading,
    error,
    retry,
    searchResults,
    loadTypePage,
  } = useSearch();

  return (
    <div>
      <SearchContent
        searchQuery={searchQuery}
        searchType={searchType}
        onSearchTypeChange={setSearchType}
        filters={filters}
        onUpdateFilters={updateFilters}
        onResetFilters={resetFilters}
        loading={loading}
        error={error}
        onRetry={retry}
        searchResults={searchResults}
        onLoadPage={loadTypePage}
      />
    </div>
  );
}
