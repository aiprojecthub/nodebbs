'use client';

import {
  Search,
  SquarePen,
  Pin,
  PinOff,
  BellOff,
  Bell,
  CheckCheck,
  Trash2,
  MoreVertical,
  Loader2,
  MessageSquare,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { cn } from '@/lib/utils';
import { formatMessagePreview } from './MessageContent';

/**
 * 双栏工作台左侧：会话列表、搜索、未读筛选与快捷操作
 */
export function ConversationList({
  conversations,
  loading,
  loadingMore,
  hasMore,
  activeConversationId,
  filter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  onSelectConversation,
  canInitiate = true,
  onOpenNewDialog,
  onTogglePin,
  onToggleMute,
  onMarkRead,
  onDeleteConversation,
  onLoadMore,
  className,
}) {
  return (
    <aside
      className={cn(
        'flex flex-col bg-card/50 border-border/70 min-h-0',
        className
      )}
    >
      {/* 顶栏：标题 + 新建会话 */}
      <div className="px-4 py-3.5 border-b border-border/60 shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            站内信
          </h1>
          {canInitiate && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenNewDialog}
              className="h-8 gap-1.5 text-xs"
            >
              <SquarePen className="h-3.5 w-3.5" />
              <span>新私信</span>
            </Button>
          )}
        </div>

        {/* 搜索框 */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索联系人或会话..."
            aria-label="搜索联系人或会话"
            className="h-8.5 pl-8.5 pr-7 text-xs bg-background/80"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="清空搜索"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 筛选胶囊 */}
        <div className="flex items-center gap-1.5">
          {[
            { key: 'all', label: '全部' },
            { key: 'unread', label: '未读' },
          ].map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => onFilterChange(tab.key)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 会话列表体 */}
      <div className="flex-1 overflow-y-auto divide-y divide-border/40 pb-[env(safe-area-inset-bottom,0px)] sm:pb-0">
        {loading && conversations.length === 0 ? (
          <Loading text="加载会话..." className="py-16" />
        ) : conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center px-6 py-16 text-muted-foreground">
            <MessageSquare className="h-10 w-10 opacity-40 mb-3" />
            <p className="text-sm font-medium text-foreground/80 mb-1">
              {filter === 'unread'
                ? '没有未读会话'
                : searchQuery.trim()
                  ? '没有匹配的会话'
                  : '暂无会话'}
            </p>
            <p className="text-xs text-muted-foreground mb-4">
              {filter === 'unread' || searchQuery.trim()
                ? '可以切换筛选条件查看全部历史会话'
                : canInitiate
                  ? '点击上方「新私信」开始与站内用户沟通'
                  : '当有其他用户或系统给你发消息时，会显示在这里'}
            </p>
            {canInitiate && filter === 'all' && !searchQuery.trim() && (
              <Button size="sm" variant="outline" onClick={onOpenNewDialog}>
                <SquarePen className="h-3.5 w-3.5" />
                发起第一条私信
              </Button>
            )}
          </div>
        ) : (
          <>
            {conversations.map((conv) => {
              const isActive = Number(activeConversationId) === Number(conv.id);
              const hasUnread = Number(conv.unreadCount) > 0;
              const displayName =
                conv.title ||
                conv.user?.name ||
                conv.user?.username ||
                '会话';
              const displayAvatar = conv.avatar || conv.user?.avatar || null;
              const previewText = conv.latestMessage
                ? conv.latestMessage.isRecalled
                  ? conv.latestMessage.isSentByMe
                    ? '你撤回了一条消息'
                    : '对方撤回了一条消息'
                  : formatMessagePreview(conv.latestMessage.content)
                : '暂无可见消息';

              return (
                <div
                  key={conv.id}
                  onClick={() => onSelectConversation(conv.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectConversation(conv.id);
                    }
                  }}
                  className={cn(
                    'group relative flex items-center gap-3 px-3.5 py-3 transition-colors cursor-pointer select-none',
                    isActive
                      ? 'bg-primary/10'
                      : conv.isPinned
                        ? 'bg-muted/35 hover:bg-muted/60'
                        : 'hover:bg-muted/50'
                  )}
                >
                  {isActive && (
                    <div className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-primary" />
                  )}

                  <div className="relative shrink-0">
                    <UserAvatar
                      url={displayAvatar}
                      name={displayName}
                      size="md"
                    />
                    {conv.isPinned && (
                      <span
                        title="已置顶"
                        className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center"
                      >
                        <Pin className="h-2.5 w-2.5 text-primary" />
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={cn(
                            'text-sm truncate',
                            hasUnread || isActive
                              ? 'font-semibold text-foreground'
                              : 'font-medium text-foreground/90'
                          )}
                        >
                          {displayName}
                        </span>
                        {conv.isMuted && (
                          <BellOff
                            aria-label="已免打扰"
                            className="h-3 w-3 text-muted-foreground/70 shrink-0"
                          />
                        )}
                      </div>
                      <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">
                        {conv.lastMessageAt && (
                          <Time date={conv.lastMessageAt} fromNow />
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={cn(
                          'text-xs line-clamp-1 flex-1',
                          hasUnread
                            ? 'text-foreground/90 font-medium'
                            : 'text-muted-foreground'
                        )}
                      >
                        {conv.latestMessage?.isSentByMe &&
                          !conv.latestMessage?.isRecalled && (
                            <span className="text-muted-foreground mr-1">你:</span>
                          )}
                        {previewText}
                      </p>

                      {hasUnread && (
                        <Badge
                          variant={conv.isMuted ? 'secondary' : 'destructive'}
                          className="h-4.5 min-w-4.5 px-1 text-[10px] rounded-full flex items-center justify-center tabular-nums shrink-0"
                        >
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* 悬停/聚焦快捷操作 */}
                  <div
                    className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`会话操作（${displayName}）`}
                          className="h-7 w-7 text-muted-foreground hover:text-foreground"
                        >
                          <MoreVertical className="h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-40">
                        <DropdownMenuItem
                          className="cursor-pointer"
                          onClick={() => onTogglePin(conv)}
                        >
                          {conv.isPinned ? (
                            <>
                              <PinOff className="h-3.5 w-3.5" />
                              取消置顶
                            </>
                          ) : (
                            <>
                              <Pin className="h-3.5 w-3.5" />
                              置顶会话
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="cursor-pointer"
                          onClick={() => onToggleMute(conv)}
                        >
                          {conv.isMuted ? (
                            <>
                              <Bell className="h-3.5 w-3.5" />
                              取消免打扰
                            </>
                          ) : (
                            <>
                              <BellOff className="h-3.5 w-3.5" />
                              免打扰
                            </>
                          )}
                        </DropdownMenuItem>
                        {hasUnread && (
                          <DropdownMenuItem
                            className="cursor-pointer"
                            onClick={() => onMarkRead(conv)}
                          >
                            <CheckCheck className="h-3.5 w-3.5" />
                            标为已读
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive cursor-pointer"
                          onClick={(e) => onDeleteConversation(e, conv)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          删除会话
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}

            {hasMore && (
              <div className="p-3 flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="text-xs text-muted-foreground"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                      加载中...
                    </>
                  ) : (
                    '加载更多会话'
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
