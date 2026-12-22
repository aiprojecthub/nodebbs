'use client';

import { useState, useEffect, useRef } from 'react';
import { Search, Loader2, UserPlus, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { Input } from '@/components/ui/input';
import UserAvatar from '@/components/user/UserAvatar';
import { conversationApi } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * 发起新站内信会话弹窗（搜索站内正常用户，支持 ↑↓ 方向键与 Enter 快捷选取）
 */
export function NewConversationDialog({ open, onOpenChange, onSelectConversation }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [openingUserId, setOpeningUserId] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const listRef = useRef(null);
  const itemRefs = useRef([]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      setSearching(false);
      setOpeningUserId(null);
      setActiveIndex(-1);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setActiveIndex(-1);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await conversationApi.searchRecipients(trimmed, 12);
        if (!cancelled) {
          const items = res?.items || [];
          setResults(items);
          setActiveIndex(items.length > 0 ? 0 : -1);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('搜索用户失败:', err);
          toast.error(err.message || '搜索用户失败');
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  // 键盘移动高亮项时，仅滚动结果列表容器本身确保高亮项可见
  useEffect(() => {
    if (activeIndex < 0) return;
    const container = listRef.current;
    const item = itemRefs.current[activeIndex];
    if (!container || !item) return;

    const itemTop = item.offsetTop;
    const itemBottom = itemTop + item.offsetHeight;
    if (itemTop < container.scrollTop) {
      container.scrollTop = itemTop;
    } else if (itemBottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = itemBottom - container.clientHeight;
    }
  }, [activeIndex]);

  const handleSelectUser = async (targetUser) => {
    if (!targetUser || openingUserId) return;
    setOpeningUserId(targetUser.id);
    try {
      const res = await conversationApi.openDirect(targetUser.id);
      const conv = res?.conversation;
      if (!conv?.id) {
        throw new Error('无法打开会话');
      }
      onOpenChange(false);
      onSelectConversation?.(conv);
    } catch (err) {
      console.error('创建会话失败:', err);
      toast.error(err.message || '创建会话失败');
    } finally {
      setOpeningUserId(null);
    }
  };

  const handleInputKeyDown = (e) => {
    if (e.nativeEvent?.isComposing || e.isComposing) return;
    if (results.length === 0 || openingUserId) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      const target = results[activeIndex >= 0 ? activeIndex : 0];
      if (target) {
        e.preventDefault();
        handleSelectUser(target);
      }
    }
  };

  const activeUser = activeIndex >= 0 ? results[activeIndex] : null;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className="inline-flex items-center gap-2">
          <UserPlus className="h-4.5 w-4.5 text-muted-foreground" />
          <span>发起新站内信</span>
        </span>
      }
      description="输入用户名或昵称搜索联系人，选择后立即进入对话"
      cancelText="关闭"
      maxWidth="sm:max-w-115"
    >
      <div className="space-y-3 pt-1">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="搜索用户名或昵称..."
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="new-conversation-user-list"
            aria-activedescendant={
              activeUser ? `recipient-option-${activeUser.id}` : undefined
            }
            className="pl-9"
            autoFocus
          />
        </div>

        <div
          ref={listRef}
          id="new-conversation-user-list"
          role="listbox"
          className="relative min-h-56 max-h-72 overflow-y-auto rounded-lg border border-border/70 divide-y divide-border/60"
        >
          {searching ? (
            <div className="flex items-center justify-center h-56 text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>搜索中...</span>
            </div>
          ) : !query.trim() ? (
            <div className="flex flex-col items-center justify-center h-56 text-center px-6 text-muted-foreground">
              <MessageSquare className="h-8 w-8 mb-2 opacity-40" />
              <p className="text-sm">输入关键词查找站内用户</p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex items-center justify-center h-56 text-sm text-muted-foreground">
              未找到匹配的用户
            </div>
          ) : (
            results.map((u, idx) => {
              const isOpening = openingUserId === u.id;
              const isActive = idx === activeIndex;
              return (
                <button
                  key={u.id}
                  id={`recipient-option-${u.id}`}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  disabled={Boolean(openingUserId)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelectUser(u)}
                  className={cn(
                    'w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-60',
                    isActive ? 'bg-primary/10' : 'hover:bg-muted/60'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar
                      url={u.avatar}
                      name={u.name || u.username}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">
                        {u.name || u.username}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        @{u.username}
                      </div>
                    </div>
                  </div>
                  {isOpening && (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {results.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            使用 ↑ / ↓ 切换联系人，按 Enter 发起对话
          </p>
        )}
      </div>
    </FormDialog>
  );
}
