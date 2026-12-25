'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import usePageVisibility from '@/hooks/usePageVisibility';
import { conversationApi } from '@/lib/api';
import { confirm } from '@/components/common/ConfirmPopover';
import { cn } from '@/lib/utils';
import {
  useConversations,
  CONVERSATION_EVENTS,
} from '../../contexts/ConversationsContext';
import { ConversationList } from './ConversationList';
import { ChatPane } from './ChatPane';
import { NewConversationDialog } from './NewConversationDialog';

const PAGE_SIZE = 20;

function sortConversations(list) {
  return [...list].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
      return a.isPinned ? -1 : 1;
    }
    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return Number(b.id) - Number(a.id);
  });
}

/**
 * 站内信响应式双栏工作台（/messages 与 /messages/[conversationId] 共用）
 * - 桌面端（md+）：左会话列表 + 右聊天窗并排展示
 * - 移动端（< md）：/messages 仅展示列表，/messages/[id] 仅展示聊天窗
 */
export function MessagesWorkbench({ activeConversationId = null }) {
  const router = useRouter();
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const {
    enabled: conversationsEnabled,
    subscribe,
    notifyConversationRead,
    refreshUnreadCount,
  } = useConversations();
  const hasBypass = hasPermission('conversation.bypass_privacy');
  const canInitiate =
    hasBypass ||
    (conversationsEnabled !== false && hasPermission('conversation.initiate'));

  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [preloadedDetail, setPreloadedDetail] = useState(null);

  const isVisible = usePageVisibility();
  const activeIdRef = useRef(activeConversationId);
  activeIdRef.current = activeConversationId;
  const prevActiveIdRef = useRef(activeConversationId);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;

  // 切离预加载的会话后及时清空缓存，防止后续回到同一会话读到过期详情
  useEffect(() => {
    const prevId = prevActiveIdRef.current;
    prevActiveIdRef.current = activeConversationId;
    if (
      preloadedDetail &&
      Number(prevId) === Number(preloadedDetail.id) &&
      Number(activeConversationId) !== Number(preloadedDetail.id)
    ) {
      setPreloadedDetail(null);
    }
  }, [activeConversationId, preloadedDetail]);

  // 搜索防抖
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchList = useCallback(
    async (targetPage = 1, append = false) => {
      if (!user?.id) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }

      try {
        const res = await conversationApi.getList(targetPage, PAGE_SIZE, {
          filter,
          ...(debouncedQuery ? { q: debouncedQuery } : {}),
        });
        const items = res?.items || [];
        setTotal(Number(res?.total || 0));
        setPage(targetPage);

        if (append) {
          setConversations((prev) => {
            const seen = new Set(prev.map((c) => c.id));
            return [...prev, ...items.filter((c) => !seen.has(c.id))];
          });
        } else {
          setConversations(items);
        }
      } catch (err) {
        console.error('获取会话列表失败:', err);
        toast.error(err.message || '获取会话列表失败');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user?.id, filter, debouncedQuery]
  );

  const fetchListRef = useRef(fetchList);
  fetchListRef.current = fetchList;

  useEffect(() => {
    fetchList(1, false);
  }, [fetchList]);

  // 订阅实时事件，动态同步左侧会话列表顺序、预览与未读角标
  useEffect(() => {
    return subscribe((event) => {
      if (event.type === CONVERSATION_EVENTS.STREAM_RECONNECTED) {
        fetchList(1, false);
        return;
      }

      if (event.type === CONVERSATION_EVENTS.MESSAGE_CREATED) {
        const payload = event.payload;
        const msg = payload?.message;
        const convId = Number(payload?.conversationId);
        if (!convId || !msg) return;

        const isIncoming = msg.senderId !== user?.id;
        const isCurrentlyOpen = Number(activeIdRef.current) === convId;
        const exists = conversationsRef.current.some(
          (c) => Number(c.id) === convId
        );

        if (!exists) {
          // 新陌生人会话到达：在 state updater 外刷新首页列表拉取完整对端资料
          fetchList(1, false);
          return;
        }

        setConversations((prev) => {
          const updated = prev.map((c) => {
            if (Number(c.id) !== convId) return c;
            // 幂等保护：同一条消息可能同时经 SSE 与 BroadcastChannel 到达
            if (Number(c.latestMessage?.id || 0) >= Number(msg.id || 0)) {
              return c;
            }
            const shouldMarkRead = isCurrentlyOpen && isVisibleRef.current;
            return {
              ...c,
              lastMessageAt: msg.createdAt,
              unreadCount:
                isIncoming && !shouldMarkRead
                  ? Number(c.unreadCount || 0) + 1
                  : shouldMarkRead
                    ? 0
                    : c.unreadCount,
              latestMessage: {
                id: msg.id,
                senderId: msg.senderId,
                type: msg.type || 'text',
                content: msg.content,
                isRecalled: false,
                isRead: false,
                isSentByMe: msg.senderId === user?.id,
                createdAt: msg.createdAt,
              },
            };
          });
          return sortConversations(updated);
        });
        return;
      }

      if (event.type === CONVERSATION_EVENTS.MESSAGE_RECALLED) {
        const payload = event.payload;
        const convId = Number(payload?.conversationId);
        if (!convId) return;
        setConversations((prev) =>
          prev.map((c) => {
            if (Number(c.id) !== convId) return c;
            const isRecalledLatest = c.latestMessage?.id === payload.messageId;
            const isIncomingRecall =
              payload?.senderId != null && Number(payload.senderId) !== Number(user?.id);
            const nextUnreadCount =
              isIncomingRecall && Number(c.unreadCount || 0) > 0
                ? Math.max(0, Number(c.unreadCount || 0) - 1)
                : c.unreadCount;

            if (!isRecalledLatest && nextUnreadCount === c.unreadCount) {
              return c;
            }
            return {
              ...c,
              unreadCount: nextUnreadCount,
              ...(isRecalledLatest
                ? {
                    latestMessage: {
                      ...c.latestMessage,
                      isRecalled: true,
                      content: '撤回了一条消息',
                    },
                  }
                : {}),
            };
          })
        );
        return;
      }

      if (event.type === CONVERSATION_EVENTS.CONVERSATION_READ) {
        const payload = event.payload;
        if (payload?.userId !== user?.id) return;
        const convId = Number(payload?.conversationId);
        if (!convId) return;
        setConversations((prev) =>
          prev.map((c) =>
            Number(c.id) === convId ? { ...c, unreadCount: 0 } : c
          )
        );
      }
    });
  }, [subscribe, user?.id, fetchList]);

  const handleSelectConversation = useCallback(
    (convId) => {
      setPreloadedDetail((prev) =>
        prev && Number(prev.id) !== Number(convId) ? null : prev
      );
      router.push(`/messages/${convId}`);
    },
    [router]
  );

  const handleConversationUpdated = useCallback((convId, patch) => {
    const exists = conversationsRef.current.some(
      (c) => Number(c.id) === Number(convId)
    );
    if (!exists) {
      // 断线或重连期间向新建会话发送了首条消息：主动拉取首页以显示在左侧列表
      if (patch?.latestMessage) {
        fetchListRef.current?.(1, false);
      }
      return;
    }
    setConversations((prev) =>
      sortConversations(
        prev.map((c) =>
          Number(c.id) === Number(convId) ? { ...c, ...patch } : c
        )
      )
    );
  }, []);

  const handleTogglePin = async (conv) => {
    const nextPinned = !conv.isPinned;
    try {
      await conversationApi.updateConversationPreferences(conv.id, {
        isPinned: nextPinned,
      });
      handleConversationUpdated(conv.id, { isPinned: nextPinned });
      toast.success(nextPinned ? '已置顶会话' : '已取消置顶');
      return nextPinned;
    } catch (err) {
      toast.error(err.message || '操作失败');
      return null;
    }
  };

  const handleToggleMute = async (conv) => {
    const nextMuted = !conv.isMuted;
    try {
      await conversationApi.updateConversationPreferences(conv.id, {
        isMuted: nextMuted,
      });
      handleConversationUpdated(conv.id, { isMuted: nextMuted });
      refreshUnreadCount({ force: true });
      toast.success(nextMuted ? '已开启免打扰' : '已取消免打扰');
      return nextMuted;
    } catch (err) {
      toast.error(err.message || '操作失败');
      return null;
    }
  };

  const handleMarkRead = async (conv) => {
    try {
      await conversationApi.markAsRead(conv.id);
      notifyConversationRead(conv.id, Number(conv.unreadCount || 0), {
        isMuted: Boolean(conv.isMuted),
      });
      handleConversationUpdated(conv.id, { unreadCount: 0 });
    } catch (err) {
      toast.error(err.message || '标为已读失败');
    }
  };

  const handleDeleteConversation = async (e, conv) => {
    const name =
      conv.title ||
      conv.otherUser?.name ||
      conv.otherUser?.username ||
      conv.user?.name ||
      conv.user?.username ||
      '对方';
    const ok = await confirm(e, {
      title: `删除与 ${name} 的会话`,
      description: '删除后该会话将从你的列表隐藏并清空历史记录',
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!ok) return;

    try {
      await conversationApi.deleteConversation(conv.id);
      setConversations((prev) =>
        prev.filter((c) => Number(c.id) !== Number(conv.id))
      );
      setTotal((prev) => Math.max(0, prev - 1));
      refreshUnreadCount({ force: true });
      toast.success('会话已删除');
      if (Number(activeConversationId) === Number(conv.id)) {
        router.push('/messages');
      }
    } catch (err) {
      toast.error(err.message || '删除失败');
    }
  };

  const hasSelected = Boolean(activeConversationId);
  const hasMore = conversations.length < total;
  const activeListItem = activeConversationId
    ? conversations.find((c) => Number(c.id) === Number(activeConversationId)) || null
    : null;

  return (
    <div className="forum-container w-full flex-1 min-h-0 flex flex-col px-0 sm:px-6 lg:px-8 py-0 sm:pt-6 sm:pb-8 lg:pb-10">
      <div className="bg-card border-y sm:border border-border/80 sm:rounded-2xl overflow-hidden shadow-xs flex flex-1 min-h-0">
        {/* 左栏：会话列表（移动端选中会话时隐藏） */}
        <ConversationList
          conversations={conversations}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={hasMore}
          activeConversationId={activeConversationId}
          filter={filter}
          onFilterChange={setFilter}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelectConversation={handleSelectConversation}
          canInitiate={canInitiate}
          onOpenNewDialog={() => setNewDialogOpen(true)}
          onTogglePin={handleTogglePin}
          onToggleMute={handleToggleMute}
          onMarkRead={handleMarkRead}
          onDeleteConversation={handleDeleteConversation}
          onLoadMore={() => fetchList(page + 1, true)}
          className={cn(
            'w-full md:w-80 lg:w-92 md:border-r shrink-0',
            hasSelected ? 'hidden md:flex' : 'flex'
          )}
        />

        {/* 右栏：聊天窗口（移动端未选中会话时隐藏） */}
        <ChatPane
          conversationId={activeConversationId}
          initialDetail={preloadedDetail}
          activeListItem={activeListItem}
          canInitiate={canInitiate}
          onBack={() => router.push('/messages')}
          onOpenNewDialog={() => setNewDialogOpen(true)}
          onConversationUpdated={handleConversationUpdated}
          onTogglePin={handleTogglePin}
          onToggleMute={handleToggleMute}
          onDeleteConversation={handleDeleteConversation}
          className={cn(
            'flex-1 min-w-0',
            hasSelected ? 'flex' : 'hidden md:flex'
          )}
        />
      </div>

      <NewConversationDialog
        open={newDialogOpen}
        onOpenChange={setNewDialogOpen}
        onSelectConversation={(conv) => {
          if (conv?.id) {
            setPreloadedDetail(conv);
            router.push(`/messages/${conv.id}`);
          }
        }}
      />
    </div>
  );
}
