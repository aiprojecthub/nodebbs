'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import {
  useNotificationCenter,
  NOTIFICATION_EVENTS,
} from '@/contexts/NotificationContext';
import { notificationApi } from '@/lib/api';

/**
 * 通知中心页面 Hook
 * 具备请求竞态保护（reqSeqRef）、视图变更校验（viewRef）、同条通知读写互斥（pendingActionsRef）、
 * 翻页空页兜底，并与全局 NotificationContext 双向同步。
 */
export function useNotifications() {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const {
    unreadCount,
    syncUnreadCount,
    notifyMarkedAsRead,
    notifyMarkedAllAsRead,
    notifyDeleted,
    notifyDeletedAllRead,
    subscribe,
  } = useNotificationCenter();

  const [notifications, setNotifications] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(Boolean(userId));
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [categoryUnreadCount, setCategoryUnreadCount] = useState(0);
  const [readCount, setReadCount] = useState(0);
  const [filter, setFilter] = useState('all');
  const [category, setCategory] = useState('all');
  const [pendingActions, setPendingActions] = useState(() => new Set());

  const reqSeqRef = useRef(0);
  const sourceIdRef = useRef(Symbol('useNotifications'));
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const pendingActionsRef = useRef(pendingActions);
  const viewRef = useRef({ userId, category, filter, page });
  viewRef.current = { userId, category, filter, page };

  const isSameView = useCallback((snapshot) => {
    const cur = viewRef.current;
    return (
      cur.userId === snapshot.userId &&
      cur.category === snapshot.category &&
      cur.filter === snapshot.filter &&
      cur.page === snapshot.page
    );
  }, []);

  const isItemLocked = useCallback((id) => {
    const set = pendingActionsRef.current;
    return set.has(`read-${id}`) || set.has(`delete-${id}`);
  }, []);

  // 同步更新 ref，避免同一 tick 内的重复点击绕过防重入检查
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

  // 登出或切换账号时立即清空本地列表并作废在途请求
  useEffect(() => {
    reqSeqRef.current += 1;
    pendingActionsRef.current = new Set();
    setPendingActions(new Set());
    setNotifications([]);
    setCategories([]);
    setTotal(0);
    setCategoryUnreadCount(0);
    setReadCount(0);
    setError(null);
    setPage(1);
    setFilter('all');
    setCategory('all');
    setLoading(Boolean(userId));
  }, [userId]);

  const fetchNotifications = useCallback(
    async ({ silent = false } = {}) => {
      if (!userId) return;

      const seq = ++reqSeqRef.current;
      if (!silent) {
        setLoading(true);
        setError(null);
      }

      try {
        const response = await notificationApi.getList(page, pageSize, false, filter, {
          category,
        });
        if (seq !== reqSeqRef.current) return;

        const items = response.items || [];
        const nextTotal = response.total || 0;
        const globalUnread = Number(response.unreadCount || 0);
        const scopedUnread =
          typeof response.categoryUnreadCount === 'number'
            ? response.categoryUnreadCount
            : globalUnread;
        const scopedRead =
          typeof response.readCount === 'number'
            ? response.readCount
            : Math.max(0, nextTotal - scopedUnread);

        // 页码越界兜底
        if (items.length === 0 && nextTotal > 0 && page > 1) {
          setPage(Math.max(1, Math.ceil(nextTotal / pageSize)));
          return;
        }

        setNotifications(items);
        if (Array.isArray(response.categories)) {
          setCategories(response.categories);
        }
        setTotal(nextTotal);
        setCategoryUnreadCount(scopedUnread);
        setReadCount(scopedRead);
        syncUnreadCount(globalUnread);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        console.error('获取通知失败:', err);
        if (!silent) {
          setError(err.message);
          toast.error(err.message || '获取通知失败');
        }
      } finally {
        if (!silent && seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [userId, page, pageSize, filter, category, syncUnreadCount]
  );

  // 仅依赖 userId 与查询条件，避免 AuthContext.user 对象引用变动触发无意义重拉
  useEffect(() => {
    if (userId) {
      fetchNotifications();
    }
  }, [userId, fetchNotifications]);

  useEffect(() => {
    return () => {
      reqSeqRef.current += 1;
    };
  }, []);

  // 订阅来自顶栏弹层或其他标签页的变动（通过 source 标识过滤自身本地事件）
  useEffect(() => {
    return subscribe((event) => {
      if (!event.fromBroadcast && event.source === sourceIdRef.current) {
        return;
      }

      switch (event.type) {
        case NOTIFICATION_EVENTS.MARK_READ: {
          if (event.id == null) return;
          if (filter === 'read') {
            fetchNotifications({ silent: true });
            return;
          }
          const current = notificationsRef.current;
          const hit = current.find((n) => n.id === event.id);
          if (hit) {
            if (!hit.isRead) {
              if (category === 'all' || hit.category === category) {
                setCategoryUnreadCount((c) => Math.max(0, c - 1));
                setReadCount((c) => c + 1);
              }
              if (filter === 'unread') {
                setTotal((c) => Math.max(0, c - 1));
              }
            }
            if (filter === 'unread') {
              const remaining = current.filter((n) => n.id !== event.id);
              if (remaining.length === 0 && viewRef.current.page > 1) {
                setPage((p) => Math.max(1, p - 1));
              } else {
                setNotifications(remaining);
              }
            } else {
              setNotifications((prev) =>
                prev.map((n) => (n.id === event.id ? { ...n, isRead: true } : n))
              );
            }
          } else if (category === 'all') {
            setCategoryUnreadCount((c) => Math.max(0, c - 1));
            setReadCount((c) => c + 1);
            if (filter === 'unread') {
              setTotal((c) => Math.max(0, c - 1));
            }
          } else {
            fetchNotifications({ silent: true });
          }
          break;
        }
        case NOTIFICATION_EVENTS.MARK_ALL_READ:
        case NOTIFICATION_EVENTS.DELETE_ALL_READ:
          fetchNotifications({ silent: true });
          break;
        case NOTIFICATION_EVENTS.DELETE: {
          if (event.id == null) return;
          const current = notificationsRef.current;
          const hit = current.find((n) => n.id === event.id);
          if (hit) {
            setTotal((c) => Math.max(0, c - 1));
            if (!hit.isRead) {
              if (category === 'all' || hit.category === category) {
                setCategoryUnreadCount((c) => Math.max(0, c - 1));
              }
            } else if (category === 'all' || hit.category === category) {
              setReadCount((c) => Math.max(0, c - 1));
            }
            const remaining = current.filter((n) => n.id !== event.id);
            if (remaining.length === 0 && viewRef.current.page > 1) {
              setPage((p) => Math.max(1, p - 1));
            } else {
              setNotifications(remaining);
            }
          } else if (category === 'all') {
            if (event.wasUnread) {
              setCategoryUnreadCount((c) => Math.max(0, c - 1));
              if (filter !== 'read') {
                setTotal((c) => Math.max(0, c - 1));
              }
            } else {
              setReadCount((c) => Math.max(0, c - 1));
              if (filter !== 'unread') {
                setTotal((c) => Math.max(0, c - 1));
              }
            }
          } else {
            fetchNotifications({ silent: true });
          }
          break;
        }
        default:
          break;
      }
    });
  }, [subscribe, filter, category, fetchNotifications]);

  const markAsRead = useCallback(
    async (id, { silentToast = false } = {}) => {
      if (isItemLocked(id)) return;

      const target = notificationsRef.current.find((n) => n.id === id);
      if (!target || target.isRead) return;

      const actionId = `read-${id}`;
      const originView = { ...viewRef.current };
      startAction(actionId);
      try {
        await notificationApi.markAsRead(id);
        notifyMarkedAsRead(id, { source: sourceIdRef.current });

        // 仅当视图未切换时局部 patch，避免陈旧闭包污染新视图
        if (isSameView(originView)) {
          setCategoryUnreadCount((prev) => Math.max(0, prev - 1));
          setReadCount((prev) => prev + 1);

          if (originView.filter === 'unread') {
            setTotal((prev) => Math.max(0, prev - 1));
            const remaining = notificationsRef.current.filter((n) => n.id !== id);
            if (remaining.length === 0 && originView.page > 1) {
              setPage((p) => Math.max(1, p - 1));
            } else {
              setNotifications(remaining);
            }
          } else {
            setNotifications((prev) =>
              prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
            );
          }
        }

        if (!silentToast) {
          toast.success('已标记为已读');
        }
      } catch (err) {
        console.error('标记已读失败:', err);
        toast.error(err.message || '操作失败');
      } finally {
        endAction(actionId);
      }
    },
    [isItemLocked, isSameView, startAction, endAction, notifyMarkedAsRead]
  );

  const markAllAsRead = useCallback(async () => {
    const actionId = 'read-all';
    if (pendingActionsRef.current.has(actionId)) return;

    const originView = { ...viewRef.current };
    startAction(actionId);
    try {
      const result = await notificationApi.markAllAsRead(originView.category);
      const count = Number(result?.count || 0);
      toast.success(
        originView.category === 'all'
          ? `已标记 ${count} 条通知为已读`
          : `已标记该分类下 ${count} 条通知为已读`
      );
      notifyMarkedAllAsRead(originView.category, count, {
        source: sourceIdRef.current,
      });
      if (isSameView(originView)) {
        if (originView.page !== 1) {
          setPage(1);
        } else {
          await fetchNotifications();
        }
      }
    } catch (err) {
      console.error('批量标记已读失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      endAction(actionId);
    }
  }, [fetchNotifications, isSameView, startAction, endAction, notifyMarkedAllAsRead]);

  const deleteNotification = useCallback(
    async (id) => {
      if (isItemLocked(id)) return;

      const target = notificationsRef.current.find((n) => n.id === id);
      if (!target) return;

      const actionId = `delete-${id}`;
      const originView = { ...viewRef.current };
      startAction(actionId);
      try {
        await notificationApi.delete(id);
        notifyDeleted(id, !target.isRead, { source: sourceIdRef.current });

        if (isSameView(originView)) {
          setTotal((prev) => Math.max(0, prev - 1));
          if (target.isRead) {
            setReadCount((prev) => Math.max(0, prev - 1));
          } else {
            setCategoryUnreadCount((prev) => Math.max(0, prev - 1));
          }
          const remaining = notificationsRef.current.filter((n) => n.id !== id);
          if (remaining.length === 0 && originView.page > 1) {
            setPage((p) => Math.max(1, p - 1));
          } else {
            setNotifications(remaining);
          }
        }

        toast.success('通知已删除');
      } catch (err) {
        console.error('删除通知失败:', err);
        toast.error(err.message || '删除失败');
      } finally {
        endAction(actionId);
      }
    },
    [isItemLocked, isSameView, startAction, endAction, notifyDeleted]
  );

  const deleteAllRead = useCallback(async () => {
    const actionId = 'delete-all-read';
    if (pendingActionsRef.current.has(actionId)) return;

    const originView = { ...viewRef.current };
    startAction(actionId);
    try {
      const result = await notificationApi.deleteAllRead(originView.category);
      const count = Number(result?.count || 0);
      toast.success(
        originView.category === 'all'
          ? `已删除 ${count} 条已读通知`
          : `已清除该分类下 ${count} 条已读通知`
      );
      notifyDeletedAllRead(originView.category, { source: sourceIdRef.current });
      if (isSameView(originView)) {
        if (originView.page !== 1) {
          setPage(1);
        } else {
          await fetchNotifications();
        }
      }
    } catch (err) {
      console.error('批量删除失败:', err);
      toast.error(err.message || '操作失败');
    } finally {
      endAction(actionId);
    }
  }, [fetchNotifications, isSameView, startAction, endAction, notifyDeletedAllRead]);

  const handleFilterChange = useCallback((newFilter) => {
    setFilter(newFilter);
    setPage(1);
  }, []);

  const handleCategoryChange = useCallback((newCategory) => {
    setCategory(newCategory);
    setPage(1);
  }, []);

  const isActionLoading = useCallback(
    (actionId) => pendingActions.has(actionId),
    [pendingActions]
  );

  return {
    notifications,
    categories,
    loading,
    error,
    page,
    pageSize,
    total,
    unreadCount,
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
  };
}
