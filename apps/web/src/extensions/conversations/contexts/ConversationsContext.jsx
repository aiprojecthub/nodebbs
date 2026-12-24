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
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import usePageVisibility from '@/hooks/usePageVisibility';
import { conversationApi } from '@/lib/api';

const FALLBACK_POLL_INTERVAL_MS = 60000;
const FOCUS_REFRESH_MIN_GAP_MS = 15000;
const SSE_HANDSHAKE_FALLBACK_DELAY_MS = 4000;
const SSE_RECONNECT_BASE_DELAY_MS = 2000;
const SSE_RECONNECT_MAX_DELAY_MS = 30000;
const HIDDEN_DISCONNECT_DELAY_MS = 30000;
const UNREAD_REFRESH_COALESCE_MS = 300;
const BROADCAST_CHANNEL_NAME = 'platform-conversations';

export const CONVERSATION_EVENTS = Object.freeze({
  SYNC_UNREAD: 'sync-unread',
  MESSAGE_CREATED: 'message.created',
  MESSAGE_RECALLED: 'message.recalled',
  CONVERSATION_READ: 'conversation.read',
  STREAM_RECONNECTED: 'stream.reconnected',
});

const ConversationsContext = createContext(null);

export function ConversationsProvider({ children }) {
  const pathname = usePathname();
  const { user, isAuthenticated } = useAuth();
  const isVisible = usePageVisibility();
  const currentUserId = isAuthenticated && user?.id ? user.id : null;
  const isMessagesRoute =
    pathname === '/messages' || Boolean(pathname?.startsWith('/messages/'));

  const [unreadCount, setUnreadCount] = useState(0);
  const [mutedUnread, setMutedUnread] = useState(0);
  const [enabled, setEnabled] = useState(true);
  const [streamConnected, setStreamConnected] = useState(false);

  const prevUserIdRef = useRef(currentUserId);
  const activeUserIdRef = useRef(currentUserId);
  activeUserIdRef.current = currentUserId;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const isMessagesRouteRef = useRef(isMessagesRoute);
  isMessagesRouteRef.current = isMessagesRoute;
  const activeConversationIdRef = useRef(null);
  const listenersRef = useRef(new Set());
  const channelRef = useRef(null);
  const eventSourceRef = useRef(null);
  const hasConnectedOnceRef = useRef(false);
  const handshakeFallbackTimerRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const hiddenDisconnectTimerRef = useRef(null);
  const reconnectAttemptRef = useRef(0);
  const unreadDebounceTimerRef = useRef(null);
  const pendingUnreadRefreshRef = useRef(false);
  const lastUnreadSyncTimeRef = useRef(0);
  const inFlightUnreadRef = useRef(false);
  const reqSeqRef = useRef(0);

  const emitLocal = useCallback((event) => {
    for (const listener of listenersRef.current) {
      try {
        listener(event);
      } catch (err) {
        console.error('Conversations listener error:', err);
      }
    }
  }, []);

  const postToChannel = useCallback((payload) => {
    const userId = activeUserIdRef.current;
    if (!userId) return;
    try {
      channelRef.current?.postMessage({ ...payload, userId });
    } catch {
      // BroadcastChannel 不可用或已关闭时静默忽略
    }
  }, []);

  const applyUnreadSnapshot = useCallback(
    (data, { broadcast = true } = {}) => {
      const nextTotal = Math.max(
        0,
        Number(data?.totalUnread ?? data?.count ?? data?.unreadCount ?? 0)
      );
      const nextMuted = Math.max(0, Number(data?.mutedUnread ?? 0));
      const hasEnabledField = typeof data?.enabled === 'boolean';
      lastUnreadSyncTimeRef.current = Date.now();
      setUnreadCount(nextTotal);
      setMutedUnread(nextMuted);
      if (hasEnabledField) {
        setEnabled(data.enabled);
      }
      if (broadcast) {
        postToChannel({
          type: CONVERSATION_EVENTS.SYNC_UNREAD,
          totalUnread: nextTotal,
          mutedUnread: nextMuted,
          ...(hasEnabledField ? { enabled: data.enabled } : {}),
        });
      }
      return nextTotal;
    },
    [postToChannel]
  );

  const refreshUnreadCount = useCallback(
    async ({ force = false } = {}) => {
      const requestUserId = activeUserIdRef.current;
      if (!requestUserId) {
        setUnreadCount(0);
        setMutedUnread(0);
        setEnabled(true);
        return 0;
      }
      if (inFlightUnreadRef.current) {
        if (force) {
          pendingUnreadRefreshRef.current = true;
        }
        return null;
      }

      inFlightUnreadRef.current = true;
      pendingUnreadRefreshRef.current = false;
      const seq = ++reqSeqRef.current;
      lastUnreadSyncTimeRef.current = Date.now();
      try {
        const data = await conversationApi.getUnreadCount();
        if (
          seq !== reqSeqRef.current ||
          activeUserIdRef.current !== requestUserId
        ) {
          return null;
        }
        return applyUnreadSnapshot(data, { broadcast: true });
      } catch (err) {
        if (
          seq === reqSeqRef.current &&
          activeUserIdRef.current === requestUserId
        ) {
          console.error('获取站内信未读数失败:', err);
        }
        return null;
      } finally {
        if (seq === reqSeqRef.current) {
          inFlightUnreadRef.current = false;
          if (
            pendingUnreadRefreshRef.current &&
            activeUserIdRef.current === requestUserId
          ) {
            pendingUnreadRefreshRef.current = false;
            // 在途期间若收到了新刷新请求，仅补发一次合并拉取，并纳入防抖定时器统一管理清理
            if (unreadDebounceTimerRef.current) {
              clearTimeout(unreadDebounceTimerRef.current);
            }
            unreadDebounceTimerRef.current = setTimeout(() => {
              unreadDebounceTimerRef.current = null;
              if (activeUserIdRef.current === requestUserId) {
                refreshUnreadCount();
              }
            }, UNREAD_REFRESH_COALESCE_MS);
          }
        }
      }
    },
    [applyUnreadSnapshot]
  );

  /**
   * 防抖合并刷新未读数（300ms 窗口内多次 SSE 事件仅触发一次 REST 请求）
   */
  const scheduleUnreadRefresh = useCallback(() => {
    if (!activeUserIdRef.current) return;
    if (inFlightUnreadRef.current) {
      pendingUnreadRefreshRef.current = true;
      return;
    }
    if (unreadDebounceTimerRef.current) {
      return;
    }
    unreadDebounceTimerRef.current = setTimeout(() => {
      unreadDebounceTimerRef.current = null;
      refreshUnreadCount();
    }, UNREAD_REFRESH_COALESCE_MS);
  }, [refreshUnreadCount]);

  const refreshUnreadCountIfStale = useCallback(
    (minGapMs = FALLBACK_POLL_INTERVAL_MS) => {
      const elapsed = Date.now() - lastUnreadSyncTimeRef.current;
      if (lastUnreadSyncTimeRef.current === 0 || elapsed >= minGapMs) {
        refreshUnreadCount();
      }
    },
    [refreshUnreadCount]
  );

  const clearHandshakeFallbackTimer = useCallback(() => {
    if (handshakeFallbackTimerRef.current) {
      clearTimeout(handshakeFallbackTimerRef.current);
      handshakeFallbackTimerRef.current = null;
    }
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const clearHiddenDisconnectTimer = useCallback(() => {
    if (hiddenDisconnectTimerRef.current) {
      clearTimeout(hiddenDisconnectTimerRef.current);
      hiddenDisconnectTimerRef.current = null;
    }
  }, []);

  const closeStream = useCallback(() => {
    clearHiddenDisconnectTimer();
    clearHandshakeFallbackTimer();
    clearReconnectTimer();
    const es = eventSourceRef.current;
    eventSourceRef.current = null;
    if (es) {
      try {
        es.close();
      } catch {
        // 忽略关闭异常
      }
    }
    setStreamConnected(false);
  }, [clearHiddenDisconnectTimer, clearHandshakeFallbackTimer, clearReconnectTimer]);

  const openStreamRef = useRef(null);

  const scheduleReconnect = useCallback(() => {
    clearReconnectTimer();
    if (
      !activeUserIdRef.current ||
      !isMessagesRouteRef.current ||
      !isVisibleRef.current
    ) {
      return;
    }
    const attempt = reconnectAttemptRef.current;
    const delayMs = Math.min(
      SSE_RECONNECT_MAX_DELAY_MS,
      SSE_RECONNECT_BASE_DELAY_MS * Math.pow(2, attempt)
    );
    reconnectAttemptRef.current = Math.min(attempt + 1, 6);
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (
        activeUserIdRef.current &&
        isMessagesRouteRef.current &&
        isVisibleRef.current
      ) {
        openStreamRef.current?.();
      }
    }, delayMs);
  }, [clearReconnectTimer]);

  const openStream = useCallback(() => {
    const uid = activeUserIdRef.current;
    if (
      !uid ||
      !isMessagesRouteRef.current ||
      !isVisibleRef.current ||
      typeof window === 'undefined'
    ) {
      return;
    }
    if (typeof EventSource === 'undefined') {
      refreshUnreadCountIfStale();
      return;
    }
    if (eventSourceRef.current) {
      return;
    }

    clearReconnectTimer();

    const url = conversationApi.getStreamUrl();
    const es = new EventSource(url, { withCredentials: true });
    eventSourceRef.current = es;

    // 正常情况下由 SSE connected 握手帧直接下发 unread 快照；
    // 若握手超时未到达（如代理缓冲或建连卡住），降级为 REST 拉取一次
    clearHandshakeFallbackTimer();
    handshakeFallbackTimerRef.current = setTimeout(() => {
      handshakeFallbackTimerRef.current = null;
      if (
        eventSourceRef.current === es &&
        activeUserIdRef.current === uid &&
        isVisibleRef.current
      ) {
        refreshUnreadCountIfStale();
      }
    }, SSE_HANDSHAKE_FALLBACK_DELAY_MS);

    es.onopen = () => {
      if (eventSourceRef.current !== es) return;
      reconnectAttemptRef.current = 0;
    };

    es.addEventListener('connected', (event) => {
      if (eventSourceRef.current !== es || activeUserIdRef.current !== uid) return;
      clearHandshakeFallbackTimer();
      reconnectAttemptRef.current = 0;
      setStreamConnected(true);
      let hasUnreadSnapshot = false;
      try {
        const payload = JSON.parse(event.data || '{}');
        if (typeof payload?.enabled === 'boolean') {
          setEnabled(payload.enabled);
        }
        if (payload?.unread) {
          applyUnreadSnapshot(
            {
              ...payload.unread,
              ...(typeof payload?.enabled === 'boolean'
                ? { enabled: payload.enabled }
                : {}),
            },
            { broadcast: true }
          );
          hasUnreadSnapshot = true;
        } else if (payload?.unreadCount != null) {
          applyUnreadSnapshot(
            {
              totalUnread: payload.unreadCount,
              ...(typeof payload?.enabled === 'boolean'
                ? { enabled: payload.enabled }
                : {}),
            },
            { broadcast: true }
          );
          hasUnreadSnapshot = true;
        }
      } catch {
        // 忽略格式异常
      }
      if (!hasUnreadSnapshot) {
        refreshUnreadCountIfStale();
      }

      if (hasConnectedOnceRef.current) {
        emitLocal({ type: CONVERSATION_EVENTS.STREAM_RECONNECTED });
      } else {
        hasConnectedOnceRef.current = true;
      }
    });

    es.addEventListener('message.created', (event) => {
      if (eventSourceRef.current !== es || activeUserIdRef.current !== uid) return;
      try {
        const payload = JSON.parse(event.data || '{}');
        const msg = payload?.message;
        const isIncoming = msg && msg.senderId !== uid;
        const isActivelyViewing =
          isVisibleRef.current &&
          Number(activeConversationIdRef.current) === Number(payload?.conversationId);

        if (isIncoming && !isActivelyViewing) {
          scheduleUnreadRefresh();
        }
        emitLocal({ type: CONVERSATION_EVENTS.MESSAGE_CREATED, payload });
        postToChannel({ type: CONVERSATION_EVENTS.MESSAGE_CREATED, payload });
      } catch {
        // 忽略解析异常
      }
    });

    es.addEventListener('message.recalled', (event) => {
      if (eventSourceRef.current !== es || activeUserIdRef.current !== uid) return;
      try {
        const payload = JSON.parse(event.data || '{}');
        emitLocal({ type: CONVERSATION_EVENTS.MESSAGE_RECALLED, payload });
        postToChannel({ type: CONVERSATION_EVENTS.MESSAGE_RECALLED, payload });
        scheduleUnreadRefresh();
      } catch {
        // 忽略解析异常
      }
    });

    es.addEventListener('conversation.read', (event) => {
      if (eventSourceRef.current !== es || activeUserIdRef.current !== uid) return;
      try {
        const payload = JSON.parse(event.data || '{}');
        emitLocal({ type: CONVERSATION_EVENTS.CONVERSATION_READ, payload });
        postToChannel({ type: CONVERSATION_EVENTS.CONVERSATION_READ, payload });
        if (payload?.userId === uid) {
          scheduleUnreadRefresh();
        }
      } catch {
        // 忽略解析异常
      }
    });

    es.addEventListener('replaced', () => {
      if (eventSourceRef.current === es) {
        closeStream();
      }
    });

    es.onerror = () => {
      if (eventSourceRef.current !== es) return;
      clearHandshakeFallbackTimer();
      setStreamConnected(false);
      // 主动关闭异常连接并清空引用，避免浏览器进入 EventSource.CLOSED 后永久死链
      eventSourceRef.current = null;
      try {
        es.close();
      } catch {
        // 忽略关闭异常
      }
      if (isVisibleRef.current) {
        refreshUnreadCountIfStale();
      }
      if (
        activeUserIdRef.current === uid &&
        isMessagesRouteRef.current &&
        isVisibleRef.current
      ) {
        scheduleReconnect();
      }
    };
  }, [
    applyUnreadSnapshot,
    clearHandshakeFallbackTimer,
    clearReconnectTimer,
    closeStream,
    emitLocal,
    postToChannel,
    refreshUnreadCountIfStale,
    scheduleReconnect,
    scheduleUnreadRefresh,
  ]);

  openStreamRef.current = openStream;

  // 仅在账号真正登出或切换时清理连接与状态（避免 StrictMode 模拟重挂载误清去重状态）
  useEffect(() => {
    if (prevUserIdRef.current === currentUserId) {
      return;
    }
    prevUserIdRef.current = currentUserId;
    reqSeqRef.current += 1;
    inFlightUnreadRef.current = false;
    pendingUnreadRefreshRef.current = false;
    lastUnreadSyncTimeRef.current = 0;
    hasConnectedOnceRef.current = false;
    reconnectAttemptRef.current = 0;
    activeConversationIdRef.current = null;
    if (unreadDebounceTimerRef.current) {
      clearTimeout(unreadDebounceTimerRef.current);
      unreadDebounceTimerRef.current = null;
    }
    closeStream();
    setUnreadCount(0);
    setMutedUnread(0);
    setEnabled(true);
  }, [currentUserId, closeStream]);

  // 按需 SSE 生命周期：
  // - 离开 /messages* 路由或未登录：立即释放连接并重置 hasConnectedOnceRef（重进路由时组件挂载已负责首屏拉取，避免误发 STREAM_RECONNECTED 双倍请求）
  // - 仍在 /messages* 路由但短暂切出标签页：保留 30s 后台缓冲，避免高频切屏触发断连重拉并重置左侧会话列表分页
  useEffect(() => {
    if (!currentUserId || !isMessagesRoute) {
      hasConnectedOnceRef.current = false;
      closeStream();
      return;
    }

    if (!isVisible) {
      if (!hiddenDisconnectTimerRef.current) {
        hiddenDisconnectTimerRef.current = setTimeout(() => {
          hiddenDisconnectTimerRef.current = null;
          if (!isVisibleRef.current) {
            closeStream();
          }
        }, HIDDEN_DISCONNECT_DELAY_MS);
      }
      return;
    }

    clearHiddenDisconnectTimer();
    reconnectAttemptRef.current = 0;
    openStream();
  }, [
    currentUserId,
    isMessagesRoute,
    isVisible,
    openStream,
    closeStream,
    clearHiddenDisconnectTimer,
  ]);

  // 卸载时断开 SSE 与防抖定时器
  useEffect(() => {
    return () => {
      if (unreadDebounceTimerRef.current) {
        clearTimeout(unreadDebounceTimerRef.current);
        unreadDebounceTimerRef.current = null;
      }
      closeStream();
    };
  }, [closeStream]);

  // 轻量轮询 + 聚焦刷新：非 /messages 路由始终使用 60s 轮询，/messages 路由仅在 SSE 未连接时兜底
  useEffect(() => {
    if (!currentUserId || !isVisible || (isMessagesRoute && streamConnected)) {
      return;
    }

    let timeoutId = null;
    let intervalId = null;
    const elapsed = Date.now() - lastUnreadSyncTimeRef.current;
    const remaining = FALLBACK_POLL_INTERVAL_MS - elapsed;

    const startInterval = () => {
      intervalId = setInterval(() => {
        refreshUnreadCount();
      }, FALLBACK_POLL_INTERVAL_MS);
    };

    // 若当前在 /messages 且正在进行 SSE 握手，等待 connected 帧下发未读数，避免并行重复拉取
    const isHandshaking =
      isMessagesRoute && handshakeFallbackTimerRef.current !== null;

    if (!isHandshaking && (lastUnreadSyncTimeRef.current === 0 || remaining <= 0)) {
      refreshUnreadCount();
      startInterval();
    } else {
      const waitMs =
        isHandshaking || lastUnreadSyncTimeRef.current === 0
          ? FALLBACK_POLL_INTERVAL_MS
          : remaining;
      timeoutId = setTimeout(() => {
        refreshUnreadCount();
        startInterval();
      }, waitMs);
    }

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [
    currentUserId,
    isVisible,
    isMessagesRoute,
    streamConnected,
    refreshUnreadCount,
  ]);

  // 非 /messages 路由在窗口重新聚焦或切回可见时按最小间隔刷新未读角标
  useEffect(() => {
    if (!currentUserId || isMessagesRoute || typeof window === 'undefined') {
      return;
    }

    if (isVisible && lastUnreadSyncTimeRef.current > 0) {
      refreshUnreadCountIfStale(FOCUS_REFRESH_MIN_GAP_MS);
    }

    const handleFocus = () => {
      if (activeUserIdRef.current && !isMessagesRouteRef.current) {
        refreshUnreadCountIfStale(FOCUS_REFRESH_MIN_GAP_MS);
      }
    };

    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [currentUserId, isMessagesRoute, isVisible, refreshUnreadCountIfStale]);

  // 跨标签页 BroadcastChannel 同步（任一 /messages 标签页收到实时更新时同步所有标签页顶栏角标）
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

      if (event.type === CONVERSATION_EVENTS.SYNC_UNREAD) {
        applyUnreadSnapshot(event, { broadcast: false });
      }
      emitLocal({ ...event, fromBroadcast: true });
    };

    return () => {
      channel.close();
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
    };
  }, [currentUserId, applyUnreadSnapshot, emitLocal]);

  const notifyConversationRead = useCallback(
    (conversationId, clearedCount = 0, { isMuted = false } = {}) => {
      if (clearedCount > 0) {
        setUnreadCount((prev) => Math.max(0, prev - clearedCount));
        if (isMuted) {
          setMutedUnread((prev) => Math.max(0, prev - clearedCount));
        }
      }
      scheduleUnreadRefresh();
      const payload = { conversationId, userId: activeUserIdRef.current };
      emitLocal({
        type: CONVERSATION_EVENTS.CONVERSATION_READ,
        payload,
      });
      postToChannel({
        type: CONVERSATION_EVENTS.CONVERSATION_READ,
        payload,
      });
    },
    [emitLocal, postToChannel, scheduleUnreadRefresh]
  );

  const setActiveConversationId = useCallback((id) => {
    activeConversationIdRef.current = id ? Number(id) : null;
  }, []);

  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo(
    () => ({
      unreadCount,
      mutedUnread,
      enabled,
      streamConnected,
      refreshUnreadCount,
      notifyConversationRead,
      setActiveConversationId,
      subscribe,
    }),
    [
      unreadCount,
      mutedUnread,
      enabled,
      streamConnected,
      refreshUnreadCount,
      notifyConversationRead,
      setActiveConversationId,
      subscribe,
    ]
  );

  return (
    <ConversationsContext.Provider value={value}>
      {children}
    </ConversationsContext.Provider>
  );
}

const FALLBACK_CTX = {
  unreadCount: 0,
  mutedUnread: 0,
  enabled: true,
  streamConnected: false,
  refreshUnreadCount: async () => 0,
  notifyConversationRead: () => {},
  setActiveConversationId: () => {},
  subscribe: () => () => {},
};

export function useConversations() {
  const ctx = useContext(ConversationsContext);
  return ctx || FALLBACK_CTX;
}
