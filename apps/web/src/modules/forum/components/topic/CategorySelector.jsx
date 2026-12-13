'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Check, ChevronsUpDown, Loader2, AlertCircle, RotateCw, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { categoryApi } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * 版块/分类可搜索树形选择器（Combobox）
 * - 支持按版块名、父版块名、slug 与描述实时搜索
 * - 选中子版块时展示完整「父版块 / 子版块」路径，避免同名子版块歧义
 * - 选项内展示圆点色标与版块一句话简介，限制深层级缩进防止窄栏裁切
 * - 支持 allowClear 控制是否显示清空项（发帖必填传 false，搜索/父分类选填传 true）
 */
export default function CategorySelector({
  id,
  value,
  onChange,
  placeholder = '选择版块',
  disabled = false,
  excludeId = null,
  onlyTopLevel = false,
  featuredFirst = false,
  allowClear = true,
  categories: externalCategories = null,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [fetchedCategories, setFetchedCategories] = useState([]);
  const [loading, setLoading] = useState(externalCategories === null);
  const [error, setError] = useState(false);
  const categories = externalCategories ?? fetchedCategories;

  const fetchCategories = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await categoryApi.getAll();
      setFetchedCategories(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('获取版块列表失败:', err);
      setError(true);
      setFetchedCategories([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (externalCategories !== null) {
      setLoading(false);
      setError(false);
      return;
    }
    fetchCategories();
  }, [externalCategories, fetchCategories]);

  // 构树并展平为带层级与完整祖先路径的列表
  const flattenedCategories = useMemo(() => {
    if (!categories.length) return [];

    const categoryMap = new Map();
    const childrenMap = new Map();

    categories.forEach((cat) => {
      categoryMap.set(cat.id, cat);
      const pId = cat.parentId || null;
      if (!childrenMap.has(pId)) {
        childrenMap.set(pId, []);
      }
      childrenMap.get(pId).push(cat.id);
    });

    const sortIds = (ids) =>
      [...ids].sort((aId, bId) => {
        const a = categoryMap.get(aId);
        const b = categoryMap.get(bId);
        if (featuredFirst) {
          const aFeatured = a.isFeatured ? 0 : 1;
          const bFeatured = b.isFeatured ? 0 : 1;
          if (aFeatured !== bFeatured) return aFeatured - bFeatured;
        }
        if ((a.position || 0) !== (b.position || 0)) {
          return (a.position || 0) - (b.position || 0);
        }
        return (a.name || '').localeCompare(b.name || '');
      });

    const result = [];
    const visited = new Set();

    const traverse = (parentId, level, ancestors) => {
      const ids = childrenMap.get(parentId);
      if (!ids) return;

      for (const id of sortIds(ids)) {
        if (visited.has(id)) continue;
        // 排除指定节点及其整棵子树（避免把子分类选为自己的父分类）
        if (excludeId != null && Number(id) === Number(excludeId)) continue;

        visited.add(id);
        const cat = categoryMap.get(id);
        const pathNames = [...ancestors, cat.name];
        const pathLabel = pathNames.join(' / ');

        result.push({
          ...cat,
          level,
          ancestors,
          pathLabel,
          searchValue: `${cat.name} ${cat.slug || ''} ${pathLabel} ${cat.description || ''}`.toLowerCase(),
        });

        if (!onlyTopLevel) {
          traverse(id, level + 1, pathNames);
        }
      }
    };

    traverse(null, 0, []);
    return result;
  }, [categories, excludeId, onlyTopLevel, featuredFirst]);

  const selectedCategory = useMemo(() => {
    if (value === null || value === undefined || value === '') return null;
    return flattenedCategories.find((cat) => String(cat.id) === String(value)) || null;
  }, [flattenedCategories, value]);

  if (loading) {
    return (
      <div
        className={cn(
          'flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-3 text-xs text-muted-foreground',
          className
        )}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
        <span>加载版块...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 text-xs text-destructive',
          className
        )}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          版块加载失败
        </span>
        <button
          type="button"
          onClick={fetchCategories}
          className="inline-flex items-center gap-1 font-medium hover:underline shrink-0 cursor-pointer"
        >
          <RotateCw className="h-3 w-3" />
          重试
        </button>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen} modal={true}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'w-full justify-between h-9 px-3 font-normal text-left',
            !selectedCategory && 'text-muted-foreground',
            className
          )}
        >
          {selectedCategory ? (
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 bg-primary/70"
                style={
                  selectedCategory.color
                    ? { backgroundColor: selectedCategory.color }
                    : undefined
                }
              />
              <span className="truncate text-sm">
                {selectedCategory.ancestors.length > 0 && (
                  <span className="text-muted-foreground font-normal">
                    {selectedCategory.ancestors.join(' / ')} /{' '}
                  </span>
                )}
                <span className="font-medium text-foreground">{selectedCategory.name}</span>
              </span>
              {(selectedCategory.isPrivate || selectedCategory.effectiveIsPrivate) && (
                <Lock className="h-3.5 w-3.5 text-muted-foreground shrink-0" title="私有版块" />
              )}
            </div>
          ) : (
            <span className="truncate text-sm">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-[260px] p-0"
      >
        <Command
          filter={(itemValue, search) => {
            const q = search.trim().toLowerCase();
            if (!q) return 1;
            return itemValue.toLowerCase().includes(q) ? 1 : 0;
          }}
        >
          <CommandInput placeholder="搜索版块名称或描述..." />
          <CommandList className="max-h-72">
            <CommandEmpty>未找到匹配的版块</CommandEmpty>
            <CommandGroup>
              {allowClear && (
                <CommandItem
                  value={`__clear__ ${placeholder}`}
                  onSelect={() => {
                    onChange?.(null);
                    setOpen(false);
                  }}
                  className="cursor-pointer py-2"
                >
                  <span className="text-sm text-muted-foreground flex-1 truncate">
                    {placeholder}
                  </span>
                  {!selectedCategory && (
                    <Check className="h-4 w-4 text-primary shrink-0 ml-2" />
                  )}
                </CommandItem>
              )}

              {flattenedCategories.map((cat) => {
                const isSelected = selectedCategory && String(selectedCategory.id) === String(cat.id);
                const indentPx = Math.min(cat.level, 2) * 14;

                return (
                  <CommandItem
                    key={cat.id}
                    value={`${cat.id} ${cat.searchValue}`}
                    onSelect={() => {
                      onChange?.(cat.id);
                      setOpen(false);
                    }}
                    className="cursor-pointer py-2 items-start"
                  >
                    <div
                      className={cn(
                        'flex items-start gap-2 min-w-0 flex-1',
                        cat.level > 0 && 'border-l-2 border-border/70 pl-2.5'
                      )}
                      style={indentPx > 0 ? { marginLeft: `${indentPx - 10}px` } : undefined}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 bg-primary/70"
                        style={cat.color ? { backgroundColor: cat.color } : undefined}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={cn(
                              'text-sm truncate',
                              cat.level === 0 ? 'font-medium text-foreground' : 'text-foreground/90'
                            )}
                          >
                            {cat.name}
                          </span>
                          {(cat.isPrivate || cat.effectiveIsPrivate) && (
                            <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground shrink-0">
                              <Lock className="h-3 w-3" />
                              私有
                            </span>
                          )}
                          {cat.level >= 2 && cat.ancestors.length > 0 && (
                            <span className="text-xs text-muted-foreground truncate shrink">
                              · {cat.ancestors.join(' / ')}
                            </span>
                          )}
                        </div>
                        {cat.description && (
                          <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5 leading-snug">
                            {cat.description}
                          </p>
                        )}
                      </div>
                    </div>

                    {isSelected && (
                      <Check className="h-4 w-4 text-primary shrink-0 mt-0.5 ml-2" />
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
