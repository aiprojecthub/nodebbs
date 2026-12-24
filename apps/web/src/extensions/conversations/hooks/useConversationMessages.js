'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { confirm } from '@/components/common/ConfirmPopover';
import { useAuth } from '@/contexts/AuthContext';
import usePageVisibility from '@/hooks/usePageVisibility';
import { conversationApi, blockedUsersApi } from '@/lib/api';
import { isExtensionEnabled } from '@/extensions';
import {
  useConversations,
  CONVERSATION_EVENTS,
} from '@/extensions/conversations/contexts/ConversationsContext';

function mergeIncomingMessages(prev, incomingList) {
  if (!Array.isArray(incomingList) || incomingList.length === 0) return prev;
  let next = prev;
  let changed = false;

  for (const incomingMsg of incomingList) {
    if (!incomingMsg) continue;
    if (next.some((m) => m.id === incomingMsg.id)) continue;

    if (incomingMsg.clientMessageId) {
      const optimisticIdx = next.findIndex(
        (m) => m.clientMessageId === incomingMsg.clientMessageId
      );
      if (optimisticIdx !== -1) {
        if (!changed) {
          next = [...next];
          changed = true;
        }
        next[optimisticIdx] = { ...incomingMsg, _status: 'sent' };
        continue;
      }
    }

    if (!changed) {
      next = [...next];
      changed = true;
    }
    next.push(incomingMsg);
  }

  return changed ? next : prev;
}

function generateClientMessageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function buildLatestMessagePreview(msg, currentUserId) {
  if (!msg) return null;
  return {
    id: msg.id,
    senderId: msg.senderId,
    type: msg.type || 'text',
    content: msg.isRecalled ? '撤回了一条消息' : msg.content,
    isRecalled: Boolean(msg.isRecalled),
    isRead: Boolean(msg.isRead),
    isSentByMe: msg.senderId === currentUserId,
    createdAt: msg.createdAt,
  };
}

/**
 * 聊天窗核心状态与副作用 Hook：
 * - 加载详情与消息分页（保持向上翻页滚动锚点）
 * - SSE 实时新消息/撤回/已读回执订阅与断线 afterId 增量补拉
 * - 乐观发送 + 幂等重试、限时撤回、单人删除、清空历史、拉黑联动
 */
export function useConversationMessages({
  conversationId,
  initialDetail = null,
  activeListItem = null,
  onConversationUpdated,
}) {
  const { user } = useAuth();
  const isVisible = usePageVisibility();
  const {
    subscribe,
    notifyConversationRead,
    setActiveConversationId,
  } = useConversations();

  const [detail, setDetail] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [sendingCounts, setSendingCounts] = useState({});
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);
  const sending = Boolean(
    conversationId && (sendingCounts[Number(conversationId)] || 0) > 0
  );

  const [blockState, setBlockState] = useState({
    checked: false,
    blockedByMe: false,
  });
  const [togglingBlock, setTogglingBlock] = useState(false);

  const containerRef = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const initialDetailRef = useRef(initialDetail);
  initialDetailRef.current = initialDetail;
  const activeConvIdRef = useRef(conversationId);
  activeConvIdRef.current = conversationId;
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const onConversationUpdatedRef = useRef(onConversationUpdated);
  onConversationUpdatedRef.current = onConversationUpdated;
  const loadSeqRef = useRef(0);
  const inFlightLoadConvIdRef = useRef(null);
  const handledIncomingIdsRef = useRef(new Set());
  const pendingMarkReadRef = useRef(null);
  const isAtBottomRef = useRef(true);

  const socialEnabled = isExtensionEnabled('social');

  // 注册当前激活会话 ID 给 ConversationsProvider（抑制对当前正在看会话的未读红点递增）
  useEffect(() => {
    setActiveConversationId(conversationId || null);
    return () => setActiveConversationId(null);
  }, [conversationId, setActiveConversationId]);

  const scrollToBottom = useCallback((behavior = 'auto') => {
    const el = containerRef.current;
    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior,
      });
    }
    setHasUnreadBelow(false);
    isAtBottomRef.current = true;
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 80;
    isAtBottomRef.current = atBottom;
    if (atBottom) {
      setHasUnreadBelow(false);
    }
  }, []);

  const markReadNow = useCallback(
    async (convId, unreadBefore = 0, lastMsgId = null, isMuted = false) => {
      if (!convId) return;
      try {
        await conversationApi.markAsRead(convId, {
          ...(lastMsgId ? { lastReadMessageId: lastMsgId } : {}),
        });
        notifyConversationRead(convId, unreadBefore, { isMuted });
        onConversationUpdatedRef.current?.(convId, { unreadCount: 0 });
      } catch {
        // 标已读失败不打扰用户
      }
    },
    [notifyConversationRead]
  );

  const markReadOrQueue = useCallback(
    (convId, unreadBefore = 0, lastMsgId = null, isMuted = false) => {
      if (!convId) return;
      if (isVisibleRef.current) {
        markReadNow(convId, unreadBefore, lastMsgId, isMuted);
      } else {
        pendingMarkReadRef.current = {
          conversationId: Number(convId),
          unreadBefore,
          lastMsgId,
          isMuted,
        };
      }
    },
    [markReadNow]
  );

  // 同步左侧列表的置顶/免打扰变更到当前聊天窗详情
  useEffect(() => {
    if (!activeListItem || !detail) return;
    if (Number(activeListItem.id) !== Number(detail.id)) return;
    const nextPinned = Boolean(activeListItem.isPinned);
    const nextMuted = Boolean(activeListItem.isMuted);
    if (detail.isPinned !== nextPinned || detail.isMuted !== nextMuted) {
      setDetail((prev) =>
        prev && Number(prev.id) === Number(activeListItem.id)
          ? { ...prev, isPinned: nextPinned, isMuted: nextMuted }
          : prev
      );
    }
  }, [activeListItem, detail]);

  // 页面从后台切回可见时补发挂起的已读回执
  useEffect(() => {
    if (!isVisible || !conversationId) return;
    const pending = pendingMarkReadRef.current;
    if (pending && Number(pending.conversationId) === Number(conversationId)) {
      pendingMarkReadRef.current = null;
      markReadNow(
        pending.conversationId,
        pending.unreadBefore,
        pending.lastMsgId,
        pending.isMuted
      );
    }
  }, [isVisible, conversationId, markReadNow]);

  const loadConversation = useCallback(
    async (targetId, prefilledDetail = null) => {
      const seq = ++loadSeqRef.current;
      if (!targetId) {
        inFlightLoadConvIdRef.current = null;
        setDetail(null);
        setMessages([]);
        setNextCursor(null);
        setHasMore(false);
        setLoadingMore(false);
        setBlockState({ checked: false, blockedByMe: false });
        setError(null);
        setLoading(false);
        return;
      }

      inFlightLoadConvIdRef.current = Number(targetId);
      if (prefilledDetail && Number(prefilledDetail.id) === Number(targetId)) {
        setDetail(prefilledDetail);
        setMessages([]);
      } else if (
        detailRef.current &&
        Number(detailRef.current.id) !== Number(targetId)
      ) {
        setDetail(null);
        setMessages([]);
      }
      setNextCursor(null);
      setHasMore(false);
      setLoadingMore(false);
      setBlockState({ checked: false, blockedByMe: false });
      setLoading(true);
      setError(null);
      setHasUnreadBelow(false);

      try {
        const [detailRes, msgsRes] = await Promise.all([
          prefilledDetail && Number(prefilledDetail.id) === Number(targetId)
            ? Promise.resolve(prefilledDetail)
            : conversationApi.getDetail(targetId),
          conversationApi.getMessages(targetId, { limit: 25 }),
        ]);

        if (seq !== loadSeqRef.current) return;

        const ordered = [...(msgsRes?.items || [])].reverse();
        setDetail(detailRes);
        setMessages(ordered);
        setNextCursor(msgsRes?.nextCursor || null);
        setHasMore(Boolean(msgsRes?.nextCursor));

        // 仅当会话确有未读消息时显式标已读（避免打开已读会话重复写库）
        if (detailRes?.unreadCount > 0) {
          const latestId =
            ordered[ordered.length - 1]?.id || detailRes?.lastMessageId;
          markReadOrQueue(
            targetId,
            detailRes.unreadCount,
            latestId,
            Boolean(detailRes?.isMuted)
          );
        }

        // 若 social 启用且是 1v1，同步读取当前拉黑状态
        if (
          socialEnabled &&
          detailRes?.type === 'direct' &&
          detailRes?.otherUser?.id
        ) {
          blockedUsersApi
            .check(detailRes.otherUser.id)
            .then((res) => {
              if (seq !== loadSeqRef.current) return;
              setBlockState({
                checked: true,
                blockedByMe: Boolean(res?.blockedByMe),
              });
            })
            .catch(() => {
              if (seq !== loadSeqRef.current) return;
              setBlockState({ checked: true, blockedByMe: false });
            });
        } else {
          setBlockState({ checked: true, blockedByMe: false });
        }

        requestAnimationFrame(() => scrollToBottom('auto'));
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        console.error('加载会话失败:', err);
        setError(err.message || '加载会话失败');
      } finally {
        if (seq === loadSeqRef.current) {
          inFlightLoadConvIdRef.current = null;
          setLoading(false);
        }
      }
    },
    [markReadOrQueue, scrollToBottom, socialEnabled]
  );

  useEffect(() => {
    pendingMarkReadRef.current = null;
    handledIncomingIdsRef.current.clear();
    const initial = initialDetailRef.current;
    const matchedInitial =
      initial && Number(initial.id) === Number(conversationId)
        ? initial
        : null;
    loadConversation(conversationId, matchedInitial);
  }, [conversationId, loadConversation]);

  // 断线重连后按 afterId 增量补拉遗漏消息（首屏 loadConversation 在途时直接跳过，避免空态全量拉取竞态）
  const catchUpMessages = useCallback(async () => {
    const targetConvId = conversationId;
    if (!targetConvId) return;
    if (inFlightLoadConvIdRef.current === Number(targetConvId)) return;
    const realMessages = messagesRef.current.filter(
      (m) => typeof m.id === 'number' && m.id > 0
    );
    const maxId = realMessages.length
      ? Math.max(...realMessages.map((m) => m.id))
      : null;

    try {
      const res = maxId
        ? await conversationApi.getMessages(targetConvId, {
            afterId: maxId,
            limit: 50,
          })
        : await conversationApi.getMessages(targetConvId, { limit: 25 });

      if (Number(activeConvIdRef.current) !== Number(targetConvId)) return;

      const incoming = maxId
        ? res?.items || []
        : [...(res?.items || [])].reverse();
      if (incoming.length === 0) return;

      setMessages((prev) => mergeIncomingMessages(prev, incoming));

      const lastNew = incoming[incoming.length - 1];
      const hasIncomingFromOther = incoming.some((m) => m.senderId !== user?.id);
      if (lastNew?.id && hasIncomingFromOther) {
        markReadOrQueue(
          targetConvId,
          0,
          lastNew.id,
          Boolean(detailRef.current?.isMuted)
        );
      }
      if (isAtBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom('smooth'));
      } else {
        setHasUnreadBelow(true);
      }
    } catch {
      // 静默容错
    }
  }, [conversationId, user?.id, markReadOrQueue, scrollToBottom]);

  // 订阅实时 SSE 事件（新消息、撤回、已读回执、断线重连）
  useEffect(() => {
    if (!conversationId) return;

    return subscribe((event) => {
      if (event.type === CONVERSATION_EVENTS.STREAM_RECONNECTED) {
        catchUpMessages();
        return;
      }

      if (event.type === CONVERSATION_EVENTS.MESSAGE_CREATED) {
        const payload = event.payload;
        if (Number(payload?.conversationId) !== Number(conversationId)) return;
        const incomingMsg = payload?.message;
        if (!incomingMsg) return;

        // 多标签页下 SSE 与 BroadcastChannel 可能在同一帧内先后投递同一条消息：使用同步 Set + messagesRef 双重去重
        const alreadyExists =
          handledIncomingIdsRef.current.has(incomingMsg.id) ||
          messagesRef.current.some((m) => m.id === incomingMsg.id);
        if (alreadyExists) return;
        handledIncomingIdsRef.current.add(incomingMsg.id);

        setMessages((prev) => mergeIncomingMessages(prev, [incomingMsg]));

        if (incomingMsg.senderId !== user?.id) {
          markReadOrQueue(
            conversationId,
            0,
            incomingMsg.id,
            Boolean(detailRef.current?.isMuted)
          );
        }

        if (incomingMsg.senderId === user?.id || isAtBottomRef.current) {
          requestAnimationFrame(() => scrollToBottom('smooth'));
        } else {
          setHasUnreadBelow(true);
        }
        return;
      }

      if (event.type === CONVERSATION_EVENTS.MESSAGE_RECALLED) {
        const payload = event.payload;
        if (Number(payload?.conversationId) !== Number(conversationId)) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  isRecalled: true,
                  recalledAt: payload.recalledAt,
                  content: '',
                }
              : m
          )
        );
        return;
      }

      if (event.type === CONVERSATION_EVENTS.CONVERSATION_READ) {
        const payload = event.payload;
        if (Number(payload?.conversationId) !== Number(conversationId)) return;
        if (payload?.userId && payload.userId !== user?.id) {
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  otherLastReadMessageId: Math.max(
                    Number(prev.otherLastReadMessageId || 0),
                    Number(payload.lastReadMessageId || 0)
                  ),
                }
              : prev
          );
        }
      }
    });
  }, [
    conversationId,
    subscribe,
    user?.id,
    markReadOrQueue,
    scrollToBottom,
    catchUpMessages,
  ]);

  // 向上加载历史消息（保持滚动位置不跳动）
  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !nextCursor || !conversationId) return;
    const targetConvId = conversationId;
    const seq = loadSeqRef.current;
    const container = containerRef.current;
    const prevHeight = container?.scrollHeight || 0;
    const prevTop = container?.scrollTop || 0;

    setLoadingMore(true);
    try {
      const res = await conversationApi.getMessages(targetConvId, {
        cursor: nextCursor,
        limit: 25,
      });
      if (
        seq !== loadSeqRef.current ||
        Number(activeConvIdRef.current) !== Number(targetConvId)
      ) {
        return;
      }
      const older = [...(res?.items || [])].reverse();
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const filtered = older.filter((m) => !existingIds.has(m.id));
        return [...filtered, ...prev];
      });
      setNextCursor(res?.nextCursor || null);
      setHasMore(Boolean(res?.nextCursor));

      requestAnimationFrame(() => {
        if (
          container &&
          Number(activeConvIdRef.current) === Number(targetConvId)
        ) {
          const diff = container.scrollHeight - prevHeight;
          container.scrollTop = prevTop + diff;
        }
      });
    } catch (err) {
      if (
        seq === loadSeqRef.current &&
        Number(activeConvIdRef.current) === Number(targetConvId)
      ) {
        toast.error(err.message || '加载历史消息失败');
      }
    } finally {
      if (
        seq === loadSeqRef.current &&
        Number(activeConvIdRef.current) === Number(targetConvId)
      ) {
        setLoadingMore(false);
      }
    }
  }, [loadingMore, hasMore, nextCursor, conversationId]);

  // 发送消息（支持乐观更新与 clientMessageId 幂等重试）
  const sendWithOptimism = useCallback(
    async (textContent, retryClientId = null) => {
      const targetConvId = conversationId;
      const currentDetail = detailRef.current;
      if (!targetConvId || !currentDetail?.canSend || !user) return false;
      const trimmed = textContent.trim();
      if (!trimmed) return false;

      const maxLen = currentDetail?.limits?.maxMessageLength || 2000;
      if (trimmed.length > maxLen) {
        toast.error(`消息内容不能超过 ${maxLen} 个字符`);
        return false;
      }

      const clientMessageId = retryClientId || generateClientMessageId();
      const tempId = `temp-${clientMessageId}`;

      if (retryClientId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientMessageId === retryClientId
              ? { ...m, _status: 'sending', _error: null }
              : m
          )
        );
      } else {
        const optimisticMsg = {
          id: tempId,
          conversationId: Number(targetConvId),
          senderId: user.id,
          type: 'text',
          content: trimmed,
          isRecalled: false,
          isRead: false,
          createdAt: new Date().toISOString(),
          senderUsername: user.username,
          senderName: user.name,
          senderAvatar: user.avatar,
          clientMessageId,
          _status: 'sending',
        };
        setMessages((prev) => [...prev, optimisticMsg]);
        requestAnimationFrame(() => scrollToBottom('smooth'));
      }

      const convKey = Number(targetConvId);
      setSendingCounts((prev) => ({
        ...prev,
        [convKey]: (prev[convKey] || 0) + 1,
      }));
      try {
        const saved = await conversationApi.sendMessage(targetConvId, {
          content: trimmed,
          clientMessageId,
        });
        const enrichedSaved = {
          ...saved,
          clientMessageId,
          senderUsername: user.username,
          senderName: user.name,
          senderAvatar: user.avatar,
          _status: 'sent',
        };

        if (Number(activeConvIdRef.current) === Number(targetConvId)) {
          setMessages((prev) => {
            const cleaned = prev.some((m) => m.id === saved.id)
              ? prev.filter((m) => m.id !== tempId)
              : prev;
            return mergeIncomingMessages(cleaned, [enrichedSaved]);
          });
        }

        onConversationUpdatedRef.current?.(targetConvId, {
          lastMessageAt: saved.createdAt || new Date().toISOString(),
          latestMessage: buildLatestMessagePreview(enrichedSaved, user.id),
        });
        return true;
      } catch (err) {
        console.error('发送消息失败:', err);
        toast.error(err.message || '发送失败');
        if (Number(activeConvIdRef.current) === Number(targetConvId)) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientMessageId === clientMessageId
                ? { ...m, _status: 'failed', _error: err.message || '发送失败' }
                : m
            )
          );
        }
        return false;
      } finally {
        setSendingCounts((prev) => {
          const nextCount = Math.max(0, (prev[convKey] || 0) - 1);
          if (nextCount === 0) {
            const { [convKey]: _removed, ...rest } = prev;
            return rest;
          }
          return { ...prev, [convKey]: nextCount };
        });
      }
    },
    [conversationId, user, scrollToBottom]
  );

  const handleRecall = useCallback(
    async (msg) => {
      const targetConvId = conversationId;
      if (!targetConvId || !msg?.id) return;
      try {
        await conversationApi.recallMessage(targetConvId, msg.id);
        const recalledAt = new Date().toISOString();
        const isCurrentConv =
          Number(activeConvIdRef.current) === Number(targetConvId);
        const wasLatest =
          isCurrentConv &&
          messagesRef.current[messagesRef.current.length - 1]?.id === msg.id;

        if (isCurrentConv) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === msg.id
                ? { ...m, isRecalled: true, recalledAt, content: '' }
                : m
            )
          );
        }

        if (wasLatest) {
          onConversationUpdatedRef.current?.(targetConvId, {
            latestMessage: buildLatestMessagePreview(
              { ...msg, isRecalled: true },
              user?.id
            ),
          });
        }
        toast.success('消息已撤回');
      } catch (err) {
        toast.error(err.message || '撤回失败');
      }
    },
    [conversationId, user?.id]
  );

  const handleDeleteMessage = useCallback(
    async (e, msg) => {
      const targetConvId = conversationId;
      if (!targetConvId) return;
      const ok = await confirm(e, {
        title: '删除这条消息',
        description: '仅从你的视角移除，不影响对方查看',
        confirmText: '删除',
        variant: 'destructive',
      });
      if (!ok) return;

      if (String(msg.id).startsWith('temp-')) {
        if (Number(activeConvIdRef.current) === Number(targetConvId)) {
          setMessages((prev) => prev.filter((m) => m.id !== msg.id));
        }
        return;
      }

      try {
        await conversationApi.deleteMessage(targetConvId, msg.id);
        if (Number(activeConvIdRef.current) === Number(targetConvId)) {
          const snapshot = messagesRef.current;
          const wasLatest = snapshot[snapshot.length - 1]?.id === msg.id;
          let nextLatestPatch = null;
          if (wasLatest) {
            const remaining = snapshot.filter((m) => m.id !== msg.id);
            const nextLatestMsg = [...remaining]
              .reverse()
              .find((m) => typeof m.id === 'number' && m.id > 0);
            nextLatestPatch = nextLatestMsg
              ? {
                  lastMessageAt: nextLatestMsg.createdAt,
                  latestMessage: buildLatestMessagePreview(
                    nextLatestMsg,
                    user?.id
                  ),
                }
              : { latestMessage: null };
          }

          setMessages((prev) => prev.filter((m) => m.id !== msg.id));

          if (nextLatestPatch) {
            onConversationUpdatedRef.current?.(targetConvId, nextLatestPatch);
          }
        }

        toast.success('消息已删除');
      } catch (err) {
        toast.error(err.message || '删除失败');
      }
    },
    [conversationId, user?.id]
  );

  const patchDetail = useCallback((targetConvId, patch) => {
    setDetail((prev) =>
      prev && Number(prev.id) === Number(targetConvId)
        ? { ...prev, ...patch }
        : prev
    );
  }, []);

  const handleClearHistory = useCallback(async (e) => {
    const currentDetail = detailRef.current;
    if (!currentDetail) return;
    const targetConvId = currentDetail.id;
    const ok = await confirm(e, {
      title: '清空聊天记录',
      description: '清空后仅对你隐藏当前历史记录，会话仍保留在列表中',
      confirmText: '清空',
      variant: 'destructive',
    });
    if (!ok) return;

    try {
      await conversationApi.clearConversation(targetConvId);
      if (Number(activeConvIdRef.current) === Number(targetConvId)) {
        setMessages([]);
        setHasMore(false);
        setNextCursor(null);
      }
      onConversationUpdatedRef.current?.(targetConvId, {
        latestMessage: null,
        unreadCount: 0,
      });
      toast.success('聊天记录已清空');
    } catch (err) {
      toast.error(err.message || '清空失败');
    }
  }, []);

  const handleToggleBlockUser = useCallback(
    async (e) => {
      const currentDetail = detailRef.current;
      if (!socialEnabled || !currentDetail?.otherUser?.id || togglingBlock) {
        return;
      }
      const targetConvId = currentDetail.id;
      const target = currentDetail.otherUser;

      if (!blockState.blockedByMe) {
        const ok = await confirm(e, {
          title: `拉黑 ${target.name || target.username}`,
          description: '拉黑后双方将无法互发站内信',
          confirmText: '拉黑',
          variant: 'destructive',
        });
        if (!ok) return;
      }

      setTogglingBlock(true);
      try {
        if (blockState.blockedByMe) {
          await blockedUsersApi.unblock(target.id);
          if (Number(activeConvIdRef.current) === Number(targetConvId)) {
            setBlockState({ checked: true, blockedByMe: false });
          }
          toast.success('已取消拉黑');
        } else {
          await blockedUsersApi.block(target.id);
          if (Number(activeConvIdRef.current) === Number(targetConvId)) {
            setBlockState({ checked: true, blockedByMe: true });
          }
          toast.success('已拉黑该用户');
        }
        // 刷新详情以同步最新 canSend 与 disableReason
        const refreshed = await conversationApi.getDetail(targetConvId);
        if (Number(activeConvIdRef.current) === Number(targetConvId)) {
          setDetail(refreshed);
        }
      } catch (err) {
        toast.error(err.message || '操作失败');
      } finally {
        setTogglingBlock(false);
      }
    },
    [socialEnabled, togglingBlock, blockState.blockedByMe]
  );

  return {
    user,
    detail,
    messages,
    loading,
    loadingMore,
    error,
    hasMore,
    sending,
    hasUnreadBelow,
    blockState,
    togglingBlock,
    socialEnabled,
    containerRef,
    scrollToBottom,
    handleScroll,
    loadConversation,
    handleLoadMore,
    sendWithOptimism,
    handleRecall,
    handleDeleteMessage,
    patchDetail,
    handleClearHistory,
    handleToggleBlockUser,
  };
}
