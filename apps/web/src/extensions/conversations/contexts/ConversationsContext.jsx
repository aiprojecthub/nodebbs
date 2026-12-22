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
import { conversationApi } from '@/lib/api';

const FALLBACK_POLL_INTERVAL_MS = 60000;
const HIDDEN_DISCONNECT_DELAY_MS = 30000;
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
  const { user, isAuthenticated } = useAuth();
  const isVisible = usePageVisibility();
  const currentUserId = isAuthenticated && user?.id ? user.id : null;

  const [unreadCount, setUnreadCount] = useState(0);
  const [mutedUnread, setMutedUnread] = useState(0);
  const [streamConnected, setStreamConnected] = useState(false);

  const activeUserIdRef = useRef(currentUserId);
  activeUserIdRef.current = currentUserId;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const activeConversationIdRef = useRef(null);
  const listenersRef = useRef(new Set());
  const channelRef = useRef(null);
  const eventSourceRef = useRef(null);
  const hasConnectedOnceRef = useRef(false);
  const hiddenTimerRef = useRef(null);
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
        Number(data?.totalUnread ?? data?.count ?? 0)
      );
      const nextMuted = Math.max(0, Number(data?.mutedUnread ?? 0));
      setUnreadCount(nextTotal);
      setMutedUnread(nextMuted);
      if (broadcast) {
        postToChannel({
          type: CONVERSATION_EVENTS.SYNC_UNREAD,
          totalUnread: nextTotal,
          mutedUnread: nextMuted,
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
        return 0;
      }
      if (inFlightUnreadRef.current && !force) return null;

      inFlightUnreadRef.current = true;
      const seq = ++reqSeqRef.current;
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
        }
      }
    },
    [applyUnreadSnapshot]
  );

  const closeStream = useCallback(() => {
    if (eventSourceRef.current) {
      try {
        eventSourceRef.current.close();
      } catch {
        // 忽略关闭异常
      }
      eventSourceRef.current = null;
    }
    setStreamConnected(false);
  }, []);

  const openStream = useCallback(() => {
    const uid = activeUserIdRef.current;
    if (!uid || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    if (eventSourceRef.current) {
      return;
    }

    const url = conversationApi.getStreamUrl();
    const es = new EventSource(url, { withCredentials: true });
    eventSourceRef.current = es;

    es.addEventListener('connected', (event) => {
      if (eventSourceRef.current !== es || activeUserIdRef.current !== uid) return;
      setStreamConnected(true);
      try {
        const payload = JSON.parse(event.data || '{}');
        if (payload?.unread) {
          applyUnreadSnapshot(payload.unread, { broadcast: true });
        }
      } catch {
        // 忽略格式异常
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
          refreshUnreadCount({ force: true });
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
        refreshUnreadCount({ force: true });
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
          refreshUnreadCount({ force: true });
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
      if (eventSourceRef.current === es) {
        setStreamConnected(false);
      }
    };
  }, [applyUnreadSnapshot, closeStream, emitLocal, postToChannel, refreshUnreadCount]);

  // 账号登出或切换时清理连接与状态
  useEffect(() => {
    reqSeqRef.current += 1;
    inFlightUnreadRef.current = false;
    hasConnectedOnceRef.current = false;
    activeConversationIdRef.current = null;
    closeStream();
    setUnreadCount(0);
    setMutedUnread(0);

    if (currentUserId) {
      refreshUnreadCount({ force: true });
    }
  }, [currentUserId, closeStream, refreshUnreadCount]);

  // 页面可见性联动 SSE 生命周期（切后台 30 秒后主动释放长连接，回归即重连并补拉）
  useEffect(() => {
    if (!currentUserId) return;

    if (hiddenTimerRef.current) {
      clearTimeout(hiddenTimerRef.current);
      hiddenTimerRef.current = null;
    }

    if (isVisible) {
      openStream();
      if (hasConnectedOnceRef.current) {
        refreshUnreadCount();
      }
    } else {
      hiddenTimerRef.current = setTimeout(() => {
        closeStream();
      }, HIDDEN_DISCONNECT_DELAY_MS);
    }

    return () => {
      if (hiddenTimerRef.current) {
        clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
  }, [currentUserId, isVisible, openStream, closeStream, refreshUnreadCount]);

  // 卸载时断开 SSE
  useEffect(() => {
    return () => {
      closeStream();
    };
  }, [closeStream]);

  // 降级轮询：SSE 未连接且页面可见时，每 60 秒轮询一次未读数兜底
  useEffect(() => {
    if (!currentUserId || !isVisible || streamConnected) return;
    const timer = setInterval(() => {
      refreshUnreadCount();
    }, FALLBACK_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [currentUserId, isVisible, streamConnected, refreshUnreadCount]);

  // 跨标签页 BroadcastChannel 同步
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
      refreshUnreadCount({ force: true });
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
    [emitLocal, postToChannel, refreshUnreadCount]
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
      streamConnected,
      refreshUnreadCount,
      notifyConversationRead,
      setActiveConversationId,
      subscribe,
    }),
    [
      unreadCount,
      mutedUnread,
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
