'use client';

import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { Bell, CheckCheck, Trash2, Loader2, BellOff } from 'lucide-react';
import { getNotificationIcon, getNotificationMessage } from '@/components/common/Notification';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { Pager } from '@/components/common/Pagination';
import { ConfirmPopover } from '@/components/common/ConfirmPopover';
import { useNotifications } from '@/hooks/profile/useNotifications';
import { cn } from '@/lib/utils';

/**
 * 通知页面
 * - 无障碍筛选按钮 + 未读计数
 * - 点击目标链接自动标为已读
 * - 移动端与键盘焦点常显操作按钮
 */
export default function NotificationsPage() {
  const {
    notifications,
    loading,
    error,
    page,
    pageSize,
    total,
    unreadCount,
    readCount,
    filter,
    setPage,
    fetchNotifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    deleteAllRead,
    handleFilterChange,
    isActionLoading,
  } = useNotifications();

  const handleOpenNotification = (notification) => {
    if (!notification.isRead) {
      markAsRead(notification.id);
    }
  };

  const handlePageChange = (newPage) => {
    setPage(newPage);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const filterOptions = [
    { value: 'all', label: '全部' },
    { value: 'unread', label: unreadCount > 0 ? `未读 (${unreadCount})` : '未读' },
    { value: 'read', label: '已读' },
  ];

  return (
    <div>
      <PageHeader
        title="消息通知"
        description="查看你的所有通知消息"
      />

      <div className="space-y-4">
      {/* 筛选和操作按钮 */}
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
          {unreadCount > 0 && (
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
              全部已读
            </Button>
          )}
          {readCount > 0 && (
            <ConfirmPopover
              title="清除已读通知"
              description="确定要清空所有已读通知吗？此操作无法撤销。"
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
                清除已读
              </Button>
            </ConfirmPopover>
          )}
        </div>
      </div>

      {loading ? (
        <Loading text="加载中..." className="min-h-50" />
      ) : error ? (
        <div className="card-base border-destructive/20 py-12 px-4 text-center">
          <div className="h-14 w-14 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-3">
            <Bell className="h-7 w-7 text-destructive" />
          </div>
          <h3 className="text-base font-semibold mb-1">加载失败</h3>
          <p className="text-sm text-muted-foreground mb-4">{error}</p>
          <Button onClick={fetchNotifications} variant="outline" size="sm">
            重试
          </Button>
        </div>
      ) : notifications.length > 0 ? (
        <div className="space-y-2.5">
          {notifications.map((notification) => {
            const actorName = notification.triggeredByName || notification.triggeredByUsername;
            const actorHref = notification.triggeredByUsername
              ? `/users/${notification.triggeredByUsername}`
              : null;

            return (
              <div
                key={notification.id}
                className={cn(
                  'card-base group p-4 transition-colors',
                  !notification.isRead
                    ? 'border-primary/30 bg-primary/[0.04]'
                    : 'hover:border-border/80'
                )}
              >
                <div className="flex items-start gap-3">
                  {/* 未读指示器 + 头像 */}
                  <div className="relative shrink-0">
                    {actorHref ? (
                      <Link href={actorHref} className="block rounded-full">
                        <UserAvatar
                          name={actorName}
                          url={notification.triggeredByAvatar}
                          size="md"
                        />
                      </Link>
                    ) : (
                      <UserAvatar
                        name={actorName}
                        url={notification.triggeredByAvatar}
                        size="md"
                      />
                    )}
                    {!notification.isRead && (
                      <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-primary rounded-full ring-2 ring-background" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5 flex-wrap text-sm">
                        <span className="inline-flex items-center">
                          {getNotificationIcon(notification.type)}
                        </span>
                        {actorHref && (
                          <Link
                            href={actorHref}
                            className="font-medium text-foreground hover:text-primary transition-colors"
                          >
                            {actorName}
                          </Link>
                        )}
                        <span className="text-muted-foreground">
                          {getNotificationMessage(notification)}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                        <Time date={notification.createdAt} fromNow />
                      </span>
                    </div>

                    {/* 话题链接 */}
                    {notification.topicTitle && (
                      <Link
                        href={`/topic/${notification.topicId}${
                          notification.postId ? `#post-${notification.postId}` : ''
                        }`}
                        onClick={() => handleOpenNotification(notification)}
                        className="text-sm text-primary hover:underline block mb-2 truncate"
                      >
                        {notification.topicTitle}
                      </Link>
                    )}

                    {/* 举报处理结果链接 */}
                    {(notification.type === 'report_resolved' || notification.type === 'report_dismissed') && (() => {
                      try {
                        const meta = typeof notification.metadata === 'string'
                          ? JSON.parse(notification.metadata)
                          : notification.metadata;
                        let href = null;
                        let label = '查看详情';
                        if (meta) {
                          if (meta.reportType === 'topic' && meta.targetId) {
                            href = `/topic/${meta.targetId}`;
                            label = '查看话题';
                          } else if (meta.reportType === 'post' && meta.topicId && meta.targetId) {
                            href = `/topic/${meta.topicId}#post-${meta.targetId}`;
                            label = '查看回复';
                          } else if (meta.reportType === 'user' && meta.targetUsername) {
                            href = `/users/${meta.targetUsername}`;
                            label = '查看用户';
                          }
                        }
                        return href ? (
                          <Link
                            href={href}
                            onClick={() => handleOpenNotification(notification)}
                            className="text-sm text-primary hover:underline block mb-2 truncate"
                          >
                            {label}
                          </Link>
                        ) : null;
                      } catch {
                        return null;
                      }
                    })()}

                    {/* 审核结果内容链接 */}
                    {(notification.type === 'moderation_approved' || notification.type === 'moderation_rejected') && (() => {
                      try {
                        const meta = typeof notification.metadata === 'string'
                          ? JSON.parse(notification.metadata)
                          : notification.metadata;
                        return meta?.link ? (
                          <Link
                            href={meta.link}
                            onClick={() => handleOpenNotification(notification)}
                            className="text-sm text-primary hover:underline block mb-2 truncate"
                          >
                            查看内容
                          </Link>
                        ) : null;
                      } catch {
                        return null;
                      }
                    })()}

                    {/* 操作按钮：移动端与键盘焦点常显，桌面悬停淡入 */}
                    <div className="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                      {!notification.isRead && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => markAsRead(notification.id)}
                          disabled={isActionLoading(`read-${notification.id}`)}
                          className="h-7 px-2 text-xs gap-1"
                        >
                          {isActionLoading(`read-${notification.id}`) ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <CheckCheck className="h-3 w-3" />
                          )}
                          标记已读
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => deleteNotification(notification.id)}
                        disabled={isActionLoading(`delete-${notification.id}`)}
                        className="h-7 px-2 text-xs gap-1 text-destructive hover:text-destructive hover:bg-destructive/10"
                      >
                        {isActionLoading(`delete-${notification.id}`) ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        删除
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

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
            {filter === 'all'
              ? '你的通知消息会显示在这里'
              : '切换筛选查看其他通知'}
          </p>
        </div>
      )}
      </div>
    </div>
  );
}
