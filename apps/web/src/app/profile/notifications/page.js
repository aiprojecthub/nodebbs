'use client';

import { Bell, CheckCheck, Trash2, Loader2, BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { NotificationItem } from '@/components/common/Notification';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { ConfirmPopover } from '@/components/common/ConfirmPopover';
import { useNotifications } from '@/hooks/profile/useNotifications';
import { cn } from '@/lib/utils';

/**
 * 通知中心页面（通用底座页面，零业务硬编码）
 * - 支持服务端驱动的动态分类筛选 + 已读状态筛选
 * - 复用 NotificationItem 统一消费服务端 display 契约，与顶栏 Popover 跳转能力一致
 * - 状态与顶栏红点通过 NotificationContext 实时同步
 */
export default function NotificationsPage() {
  const {
    notifications,
    categories,
    loading,
    error,
    page,
    pageSize,
    total,
    categoryUnreadCount,
    readCount,
    filter,
    category,
    setPage,
    fetchNotifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    deleteAllRead,
    handleFilterChange,
    handleCategoryChange,
    isActionLoading,
  } = useNotifications();

  const handlePageChange = (newPage) => {
    setPage(newPage);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const isInitialLoading = loading && notifications.length === 0;
  const isAllCategory = category === 'all';
  const categoryOptions = [
    { key: 'all', label: '全部分类' },
    ...categories,
  ];

  const filterOptions = [
    { value: 'all', label: '全部' },
    {
      value: 'unread',
      label: categoryUnreadCount > 0 ? `未读 (${categoryUnreadCount})` : '未读',
    },
    { value: 'read', label: '已读' },
  ];

  return (
    <div>
      <PageHeader
        title="消息通知"
        description="查看你的所有通知消息"
      />

      <div className="space-y-4">
        {/* 动态分类筛选（服务端按已注册类型返回活跃分类） */}
        {categories.length > 1 && (
          <div
            role="group"
            aria-label="通知分类"
            className="flex items-center gap-1.5 flex-wrap border-b border-border pb-3"
          >
            {categoryOptions.map((opt) => {
              const active = category === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleCategoryChange(opt.key)}
                  className={cn(
                    'px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-accent text-foreground font-semibold'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        {/* 状态筛选与批量操作按钮 */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {filterOptions.map((opt) => {
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleFilterChange(opt.value)}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 min-h-8">
            {categoryUnreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={markAllAsRead}
                disabled={isActionLoading('read-all')}
                className="h-8 gap-1.5"
              >
                {isActionLoading('read-all') ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                {isAllCategory ? '全部已读' : '本类全部已读'}
              </Button>
            )}
            {readCount > 0 && (
              <ConfirmPopover
                title={isAllCategory ? '清除已读通知' : '清除本类已读通知'}
                description={
                  isAllCategory
                    ? '确定要清空所有已读通知吗？此操作无法撤销。'
                    : '确定要清空当前分类下的所有已读通知吗？此操作无法撤销。'
                }
                confirmText="清除"
                variant="destructive"
                onConfirm={deleteAllRead}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isActionLoading('delete-all-read')}
                  className="h-8 gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10"
                >
                  {isActionLoading('delete-all-read') ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  {isAllCategory ? '清除已读' : '清除本类已读'}
                </Button>
              </ConfirmPopover>
            )}
          </div>
        </div>

        {isInitialLoading ? (
          <Loading text="加载中..." className="min-h-50" />
        ) : error ? (
          <div className="card-base border-destructive/20 py-12 px-4 text-center">
            <div className="h-14 w-14 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-3">
              <Bell className="h-7 w-7 text-destructive" />
            </div>
            <h3 className="text-base font-semibold mb-1">加载失败</h3>
            <p className="text-sm text-muted-foreground mb-4">{error}</p>
            <Button onClick={() => fetchNotifications()} variant="outline" size="sm">
              重试
            </Button>
          </div>
        ) : notifications.length > 0 ? (
          <div
            aria-busy={loading}
            className={cn(
              'space-y-2.5 transition-opacity',
              loading && 'opacity-60 pointer-events-none'
            )}
          >
            {notifications.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
                variant="card"
                onMarkAsRead={markAsRead}
                onDelete={deleteNotification}
                isReadLoading={isActionLoading(`read-${notification.id}`)}
                isDeleteLoading={isActionLoading(`delete-${notification.id}`)}
              />
            ))}

            {total > pageSize && (
              <div className="pt-2">
                <Pager
                  total={total}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={handlePageChange}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="card-base border-dashed py-12 px-4 text-center">
            <div className="h-14 w-14 rounded-full bg-muted/50 flex items-center justify-center mx-auto mb-3">
              <BellOff className="h-7 w-7 text-muted-foreground/50" />
            </div>
            <h3 className="text-base font-semibold mb-1">
              {filter === 'unread'
                ? '没有未读通知'
                : filter === 'read'
                  ? '没有已读通知'
                  : '暂无通知'}
            </h3>
            <p className="text-sm text-muted-foreground">
              {filter === 'all' && isAllCategory
                ? '你的通知消息会显示在这里'
                : '切换筛选条件查看其他通知'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
