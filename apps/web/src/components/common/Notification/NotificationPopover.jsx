'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Bell, Check, Loader2, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Badge } from '@/components/ui/badge';
import { notificationApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  useNotificationCenter,
  NOTIFICATION_EVENTS,
} from '@/contexts/NotificationContext';
import Link from '@/components/common/Link';
import { Loading } from '@/components/common/Loading';
import NotificationItem from '@/components/common/Notification/NotificationItem';

export default function NotificationPopover() {
  const { user, isAuthenticated } = useAuth();
  const currentUserId = isAuthenticated && user?.id ? user.id : null;

  const {
    unreadCount,
    syncUnreadCount,
    notifyMarkedAsRead,
    notifyMarkedAllAsRead,
    notifyDeleted,
    subscribe,
  } = useNotificationCenter();

  const [notifications, setNotifications] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const [pendingActions, setPendingActions] = useState(() => new Set());

  const reqSeqRef = useRef(0);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const pendingActionsRef = useRef(pendingActions);

  const isItemLocked = useCallback((id) => {
    const set = pendingActionsRef.current;
    return set.has(`read-${id}`) || set.has(`delete-${id}`);
  }, []);

  const startAction = useCallback((actionId) => {
    const next = new Set(pendingActionsRef.current);
    next.add(actionId);
    pendingActionsRef.current = next;
    setPendingActions(next);
  }, []);

  const endAction = useCallback((actionId) => {
    if (!pendingActionsRef.current.has(actionId)) return;
    const next = new Set(pendingActionsRef.current);
    next.delete(actionId);
    pendingActionsRef.current = next;
    setPendingActions(next);
  }, []);

  // 账号登出或切换时清理弹层数据与在途请求
  useEffect(() => {
    reqSeqRef.current += 1;
    pendingActionsRef.current = new Set();
    setPendingActions(new Set());
    setNotifications([]);
    setError(null);
    setIsLoading(false);
  }, [currentUserId]);

  const fetchNotifications = useCallback(async () => {
    if (!currentUserId) return;
    const seq = ++reqSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const data = await notificationApi.getList(1, 10, false);
      if (seq !== reqSeqRef.current) return;
      setNotifications(data.items || []);
      if (typeof data.unreadCount === 'number') {
        syncUnreadCount(data.unreadCount);
      }
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      console.error('Error fetching notifications:', err);
      setError(err?.message || '获取通知失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [currentUserId, syncUnreadCount]);

  // 每次打开弹层拉取最新 10 条通知
  useEffect(() => {
    if (isOpen) {
      fetchNotifications();
    }
  }, [isOpen, fetchNotifications]);

  // 订阅来自通知中心页或其他标签页的状态变更，保持弹层数据即时同步
  useEffect(() => {
    return subscribe((event) => {
      switch (event.type) {
        case NOTIFICATION_EVENTS.MARK_READ:
          if (event.id != null) {
            setNotifications((prev) =>
              prev.map((n) => (n.id === event.id ? { ...n, isRead: true } : n))
            );
          }
          break;
        case NOTIFICATION_EVENTS.MARK_ALL_READ:
          setNotifications((prev) =>
            prev.map((n) =>
              !event.category || event.category === 'all' || n.category === event.category
                ? { ...n, isRead: true }
                : n
            )
          );
          break;
        case NOTIFICATION_EVENTS.DELETE:
          if (event.id != null) {
            setNotifications((prev) => prev.filter((n) => n.id !== event.id));
          }
          break;
        case NOTIFICATION_EVENTS.DELETE_ALL_READ:
          setNotifications((prev) =>
            prev.filter(
              (n) =>
                !n.isRead ||
                (event.category && event.category !== 'all' && n.category !== event.category)
            )
          );
          break;
        default:
          break;
      }
    });
  }, [subscribe]);

  const handleMarkAsRead = useCallback(
    async (id) => {
      if (isItemLocked(id)) return;
      const target = notificationsRef.current.find((n) => n.id === id);
      if (!target || target.isRead) return;

      const actionId = `read-${id}`;
      startAction(actionId);
      try {
        await notificationApi.markAsRead(id);
        notifyMarkedAsRead(id);
      } catch (err) {
        console.error('Error marking notification as read:', err);
        toast.error(err?.message || '标记已读失败');
      } finally {
        endAction(actionId);
      }
    },
    [isItemLocked, startAction, endAction, notifyMarkedAsRead]
  );

  const handleMarkAllAsRead = useCallback(async () => {
    const actionId = 'read-all';
    if (pendingActionsRef.current.has(actionId)) return;

    startAction(actionId);
    try {
      const result = await notificationApi.markAllAsRead();
      notifyMarkedAllAsRead('all', result?.count);
    } catch (err) {
      console.error('Error marking all as read:', err);
      toast.error(err?.message || '全部标记已读失败');
    } finally {
      endAction(actionId);
    }
  }, [startAction, endAction, notifyMarkedAllAsRead]);

  const handleDelete = useCallback(
    async (id) => {
      if (isItemLocked(id)) return;
      const target = notificationsRef.current.find((n) => n.id === id);
      if (!target) return;

      const actionId = `delete-${id}`;
      startAction(actionId);
      try {
        await notificationApi.delete(id);
        notifyDeleted(id, !target.isRead);
      } catch (err) {
        console.error('Error deleting notification:', err);
        toast.error(err?.message || '删除通知失败');
      } finally {
        endAction(actionId);
      }
    },
    [isItemLocked, startAction, endAction, notifyDeleted]
  );

  const isMarkAllLoading = pendingActions.has('read-all');

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="通知" className="relative h-9 w-9">
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <Badge
              variant="destructive"
              className="absolute -top-1 -right-1 h-5 min-w-5 flex items-center justify-center px-1 text-xs tabular-nums"
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-1rem)] p-0" align="end">
        {/* 标题栏 */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="font-semibold text-base">通知</h3>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleMarkAllAsRead}
                disabled={isMarkAllLoading}
                className="text-xs h-7 px-2"
              >
                {isMarkAllLoading ? (
                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                ) : (
                  <Check className="h-3 w-3 mr-1" />
                )}
                全部已读
              </Button>
            )}
          </div>
        </div>

        {/* 通知列表 */}
        <div className="max-h-100 overflow-y-auto">
          {isLoading ? (
            <Loading className="py-8" />
          ) : error ? (
            <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
              <AlertCircle className="h-8 w-8 text-destructive/70 mb-2" />
              <p className="text-sm font-medium text-foreground">加载失败</p>
              <p className="mt-1 text-xs text-muted-foreground mb-3">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchNotifications()}
              >
                重试
              </Button>
            </div>
          ) : notifications.length > 0 ? (
            <div className="divide-y divide-border">
              {notifications.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  variant="compact"
                  onMarkAsRead={handleMarkAsRead}
                  onDelete={handleDelete}
                  onNavigate={() => setIsOpen(false)}
                  isReadLoading={pendingActions.has(`read-${notification.id}`)}
                  isDeleteLoading={pendingActions.has(`delete-${notification.id}`)}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12">
              <Bell className="h-12 w-12 text-muted-foreground opacity-50 mb-3" />
              <p className="text-sm text-muted-foreground">暂无通知</p>
            </div>
          )}
        </div>

        {/* 底部操作 */}
        <div className="border-t border-border px-4 py-2">
          <Link href="/profile/notifications" onClick={() => setIsOpen(false)}>
            <Button variant="ghost" className="w-full text-sm hover:bg-accent">
              查看全部通知
            </Button>
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
