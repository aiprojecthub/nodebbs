'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { useAuth } from '@/contexts/AuthContext';
import usePageVisibility from '@/hooks/usePageVisibility';
import { notificationApi } from '@/lib/api';

const POLL_INTERVAL = 60000; // 60 秒轻量未读计数轮询
const BROADCAST_CHANNEL_NAME = 'platform-notifications';

export const NOTIFICATION_EVENTS = Object.freeze({
  SYNC_UNREAD: 'sync-unread',
  MARK_READ: 'mark-read',
  MARK_ALL_READ: 'mark-all-read',
  DELETE: 'delete',
  DELETE_ALL_READ: 'delete-all-read',
});

const NotificationContext = createContext(null);

export function NotificationProvider({ children }) {
  const { user, isAuthenticated } = useAuth();
  const isVisible = usePageVisibility();
  const currentUserId = isAuthenticated && user?.id ? user.id : null;

  const [unreadCount, setUnreadCount] = useState(0);
  const lastFetchTimeRef = useRef(0);
  const inFlightRef = useRef(false);
  const prevUserIdRef = useRef(currentUserId);
  const activeUserIdRef = useRef(currentUserId);
  const reqSeqRef = useRef(0);
  const listenersRef = useRef(new Set());
  const channelRef = useRef(null);

  activeUserIdRef.current = currentUserId;

  const emitLocal = useCallback((event) => {
    for (const listener of listenersRef.current) {
      try {
        listener(event);
      } catch (err) {
        console.error('Notification listener error:', err);
      }
    }
  }, []);

  const broadcastEvent = useCallback(
    (event) => {
      const userId = activeUserIdRef.current;
      emitLocal(event);
      if (!userId) return;
      try {
        // source 为本地 Symbol，不可结构化克隆，仅发给当前标签页的 emitLocal
        const { source: _source, ...serializable } = event;
        channelRef.current?.postMessage({ ...serializable, userId });
      } catch {
        // BroadcastChannel 不可用或已关闭时静默忽略
      }
    },
    [emitLocal]
  );

  const refreshUnreadCount = useCallback(async ({ force = false } = {}) => {
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId) {
      setUnreadCount(0);
      return 0;
    }
    if (inFlightRef.current && !force) return null;

    inFlightRef.current = true;
    const seq = ++reqSeqRef.current;
    lastFetchTimeRef.current = Date.now();
    try {
      const data = await notificationApi.getUnreadCount();
      if (seq !== reqSeqRef.current || activeUserIdRef.current !== requestUserId) {
        return null;
      }
      const next = Math.max(0, Number(data?.unreadCount || 0));
      setUnreadCount(next);
      try {
        channelRef.current?.postMessage({
          type: NOTIFICATION_EVENTS.SYNC_UNREAD,
          unreadCount: next,
          userId: requestUserId,
        });
      } catch {
        // 静默忽略
      }
      return next;
    } catch (error) {
      if (seq === reqSeqRef.current && activeUserIdRef.current === requestUserId) {
        console.error('Error fetching unread count:', error);
      }
      return null;
    } finally {
      if (seq === reqSeqRef.current) {
        inFlightRef.current = false;
      }
    }
  }, []);

  const applyMarkAllReadCount = useCallback(
    (category, count) => {
      if (!category || category === 'all') {
        setUnreadCount(0);
      } else if (typeof count === 'number') {
        setUnreadCount((prev) => Math.max(0, prev - count));
      } else {
        refreshUnreadCount({ force: true });
      }
    },
    [refreshUnreadCount]
  );

  // 仅在账号真正登出或切换时失效在途请求并复位未读状态（避免 StrictMode 模拟重挂载误清去重状态）
  useEffect(() => {
    if (prevUserIdRef.current === currentUserId) {
      return;
    }
    prevUserIdRef.current = currentUserId;
    reqSeqRef.current += 1;
    inFlightRef.current = false;
    lastFetchTimeRef.current = 0;
    setUnreadCount(0);
  }, [currentUserId]);

  // 合并登录态与页面可见性轮询（失焦切回时先补足剩余间隔，避免周期拉长近 2 倍）
  useEffect(() => {
    if (!currentUserId || !isVisible) {
      return;
    }

    let timeoutId = null;
    let intervalId = null;
    const elapsed = Date.now() - lastFetchTimeRef.current;
    const remaining = POLL_INTERVAL - elapsed;

    const startInterval = () => {
      intervalId = setInterval(() => {
        refreshUnreadCount();
      }, POLL_INTERVAL);
    };

    if (lastFetchTimeRef.current === 0 || remaining <= 0) {
      refreshUnreadCount({ force: lastFetchTimeRef.current === 0 });
      startInterval();
    } else {
      timeoutId = setTimeout(() => {
        refreshUnreadCount();
        startInterval();
      }, remaining);
    }

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [currentUserId, isVisible, refreshUnreadCount]);

  // 仅在登录态建立跨标签页通道，按 userId 严格隔离账号事件
  useEffect(() => {
    if (
      !currentUserId ||
      typeof window === 'undefined' ||
      typeof BroadcastChannel === 'undefined'
    ) {
      return;
    }

    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channelRef.current = channel;

    channel.onmessage = (msg) => {
      const event = msg?.data;
      if (!event || typeof event !== 'object') return;
      if (event.userId !== activeUserIdRef.current) return;

      switch (event.type) {
        case NOTIFICATION_EVENTS.SYNC_UNREAD:
          if (typeof event.unreadCount === 'number') {
            setUnreadCount(Math.max(0, event.unreadCount));
            lastFetchTimeRef.current = Date.now();
          }
          break;
        case NOTIFICATION_EVENTS.MARK_READ:
          setUnreadCount((prev) => Math.max(0, prev - 1));
          break;
        case NOTIFICATION_EVENTS.MARK_ALL_READ:
          applyMarkAllReadCount(event.category, event.count);
          break;
        case NOTIFICATION_EVENTS.DELETE:
          if (event.wasUnread) {
            setUnreadCount((prev) => Math.max(0, prev - 1));
          }
          break;
        default:
          break;
      }

      emitLocal({ ...event, fromBroadcast: true });
    };

    return () => {
      channel.close();
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
    };
  }, [currentUserId, emitLocal, applyMarkAllReadCount]);

  // 供外部组件（如列表接口返回后）直接校准全局未读数并广播至其他标签页
  const syncUnreadCount = useCallback((count) => {
    if (typeof count !== 'number' || Number.isNaN(count)) return;
    const next = Math.max(0, count);
    setUnreadCount(next);
    lastFetchTimeRef.current = Date.now();
    const userId = activeUserIdRef.current;
    if (!userId) return;
    try {
      channelRef.current?.postMessage({
        type: NOTIFICATION_EVENTS.SYNC_UNREAD,
        unreadCount: next,
        userId,
      });
    } catch {
      // 静默忽略
    }
  }, []);

  const notifyMarkedAsRead = useCallback(
    (id, { source } = {}) => {
      setUnreadCount((prev) => Math.max(0, prev - 1));
      broadcastEvent({ type: NOTIFICATION_EVENTS.MARK_READ, id, source });
    },
    [broadcastEvent]
  );

  const notifyMarkedAllAsRead = useCallback(
    (category = 'all', count, { source } = {}) => {
      applyMarkAllReadCount(category, count);
      broadcastEvent({
        type: NOTIFICATION_EVENTS.MARK_ALL_READ,
        category,
        count,
        source,
      });
    },
    [applyMarkAllReadCount, broadcastEvent]
  );

  const notifyDeleted = useCallback(
    (id, wasUnread = false, { source } = {}) => {
      if (wasUnread) {
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
      broadcastEvent({ type: NOTIFICATION_EVENTS.DELETE, id, wasUnread, source });
    },
    [broadcastEvent]
  );

  const notifyDeletedAllRead = useCallback(
    (category = 'all', { source } = {}) => {
      broadcastEvent({
        type: NOTIFICATION_EVENTS.DELETE_ALL_READ,
        category,
        source,
      });
    },
    [broadcastEvent]
  );

  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo(
    () => ({
      unreadCount,
      refreshUnreadCount,
      syncUnreadCount,
      notifyMarkedAsRead,
      notifyMarkedAllAsRead,
      notifyDeleted,
      notifyDeletedAllRead,
      subscribe,
    }),
    [
      unreadCount,
      refreshUnreadCount,
      syncUnreadCount,
      notifyMarkedAsRead,
      notifyMarkedAllAsRead,
      notifyDeleted,
      notifyDeletedAllRead,
      subscribe,
    ]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotificationCenter() {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotificationCenter must be used within NotificationProvider');
  }
  return ctx;
}
