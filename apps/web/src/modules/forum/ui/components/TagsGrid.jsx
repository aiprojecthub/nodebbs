'use client';

import { useState } from 'react';
import Link from '@/components/common/Link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Search, Hash, X } from 'lucide-react';
import { Input } from '@/components/ui/input';

export default function TagsGrid({ tags = [] }) {
  const [searchQuery, setSearchQuery] = useState('');

  const trimmedQuery = searchQuery.trim();
  const filteredTags = tags.filter((tag) => {
    if (!trimmedQuery) return true;
    const q = trimmedQuery.toLowerCase();
    return (
      tag.name.toLowerCase().includes(q) ||
      tag.slug.toLowerCase().includes(q) ||
      (tag.description && tag.description.toLowerCase().includes(q))
    );
  });

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">标签广场</h1>
          <p className="text-sm text-muted-foreground mt-1 tabular-nums">
            {trimmedQuery
              ? `找到 ${filteredTags.length} 个匹配标签（共 ${tags.length} 个）`
              : `探索 ${tags.length} 个话题标签`}
          </p>
        </div>
        <div className="w-full sm:w-64 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            aria-label="搜索标签"
            placeholder="搜索标签名称或描述..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 pr-8 h-9"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="清空标签搜索"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {filteredTags.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredTags.map((tag) => (
            <Link
              key={tag.id}
              href={`/tags/${tag.slug}`}
              className="card-base group flex flex-col justify-between gap-2 p-4 hover:bg-muted/40 hover:border-border/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1.5 rounded-md bg-muted/60 text-muted-foreground group-hover:text-primary group-hover:bg-primary/10 transition-colors shrink-0">
                    <Hash className="h-4 w-4" />
                  </div>
                  <h3 className="font-semibold text-base text-foreground group-hover:text-primary transition-colors truncate">
                    {tag.name}
                  </h3>
                </div>
                <Badge
                  variant="secondary"
                  className="font-normal text-xs bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary transition-colors shrink-0 tabular-nums"
                >
                  {tag.topicCount} 话题
                </Badge>
              </div>
              {tag.description && (
                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                  {tag.description}
                </p>
              )}
            </Link>
          ))}
        </div>
      ) : (
        <div className="card-base text-center py-16 px-4">
          <Search className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-foreground mb-1">
            {tags.length === 0 ? '暂无标签' : '没有找到相关标签'}
          </h3>
          <p className="text-sm text-muted-foreground">
            {tags.length === 0
              ? '社区还没有创建任何话题标签'
              : '尝试更换其他关键词或清空筛选'}
          </p>
          {trimmedQuery && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSearchQuery('')}
              className="mt-4"
            >
              清空搜索
            </Button>
          )}
        </div>
      )}
    </>
  );
}
