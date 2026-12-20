'use client';

import { useCallback } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SearchSelect } from '@/components/common/SearchSelect';
import UserAvatar from '@/components/user/UserAvatar';
import { userApi, searchApi } from '@/lib/api';

/**
 * 通用用户搜索选择组件（基于 SearchSelect）
 *
 * - `mode="admin"`（默认）：调用管理后台用户接口 `userApi.getList({ search, limit })`，支持用户名、昵称与邮箱搜索
 * - `mode="public"`：调用前台公开搜索接口 `searchApi.search(query, 'users', 1, limit)`，不暴露管理端接口或邮箱字段
 *
 * 统一交互：默认 350ms 输入防抖自动搜索 + 回车立即搜索，统一展示头像、昵称与 `@username`。
 *
 * @param {Object} props
 * @param {Object|null} props.value - 当前选中的用户对象
 * @param {Function} props.onChange - 选中/清除回调
 * @param {'admin'|'public'} [props.mode='admin'] - 搜索接口模式
 * @param {number} [props.limit] - 返回条数上限（admin 默认 10，public 默认 5）
 * @param {string} [props.label] - 字段标签
 * @param {string} [props.placeholder] - 输入框占位文本
 * @param {string} [props.emptyText='未找到相关用户'] - 无结果提示
 * @param {boolean} [props.autoSearch=true] - 是否开启防抖自动搜索
 * @param {number} [props.debounceMs=350] - 防抖延迟（毫秒）
 * @param {string} [props.className] - 容器额外样式
 */
export function UserSearchSelect({
  value,
  onChange,
  mode = 'admin',
  limit,
  label,
  placeholder,
  emptyText = '未找到相关用户',
  autoSearch = true,
  debounceMs = 350,
  className = '',
}) {
  const isAdminMode = mode === 'admin';
  const effectiveLimit = limit ?? (isAdminMode ? 10 : 5);
  const effectivePlaceholder =
    placeholder || (isAdminMode ? '输入用户名、昵称或邮箱搜索...' : '输入用户名搜索...');

  const searchFn = useCallback(
    async (query) => {
      if (isAdminMode) {
        const data = await userApi.getList({ search: query, limit: effectiveLimit });
        return data?.items || [];
      }
      const res = await searchApi.search(query, 'users', 1, effectiveLimit);
      return res?.items || [];
    },
    [isAdminMode, effectiveLimit]
  );

  const transformData = useCallback(
    (user) => ({
      id: user.id,
      label: user.name || user.username,
      description: user.username,
      avatar: user.avatar,
    }),
    []
  );

  const renderItem = useCallback(
    (user, transformed, onSelect, isHighlighted) => (
      <button
        type="button"
        key={transformed.id}
        className={cn(
          'w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors cursor-pointer',
          isHighlighted ? 'bg-accent' : 'hover:bg-muted'
        )}
        onClick={onSelect}
      >
        <UserAvatar url={transformed.avatar} name={transformed.label} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium truncate">{transformed.label}</div>
          {transformed.description && (
            <div className="text-xs text-muted-foreground truncate">@{transformed.description}</div>
          )}
        </div>
      </button>
    ),
    []
  );

  const renderSelected = useCallback(
    (user, transformed, onClear) => (
      <div className="flex items-center justify-between gap-2 px-3 py-2 border rounded-md bg-card">
        <div className="flex items-center gap-2.5 min-w-0">
          <UserAvatar url={transformed.avatar} name={transformed.label} size="sm" />
          <div className="min-w-0">
            <div className="text-sm font-medium truncate leading-tight">{transformed.label}</div>
            {transformed.description && (
              <div className="text-xs text-muted-foreground truncate leading-tight mt-0.5">
                @{transformed.description}
              </div>
            )}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={onClear}
          title="重新选择"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    ),
    []
  );

  return (
    <SearchSelect
      value={value}
      onChange={onChange}
      searchFn={searchFn}
      transformData={transformData}
      renderItem={renderItem}
      renderSelected={renderSelected}
      label={label}
      placeholder={effectivePlaceholder}
      emptyText={emptyText}
      autoSearch={autoSearch}
      debounceMs={debounceMs}
      className={className}
    />
  );
}
