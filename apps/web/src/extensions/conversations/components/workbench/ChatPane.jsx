'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from '@/components/common/Link';
import {
  ArrowLeft,
  Send,
  Trash2,
  Loader2,
  MoreVertical,
  Pin,
  PinOff,
  BellOff,
  Bell,
  Eraser,
  Flag,
  ShieldBan,
  ShieldCheck,
  Undo2,
  Smile,
  RefreshCw,
  AlertCircle,
  ChevronDown,
  Mail,
  SquarePen,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { confirm } from '@/components/common/ConfirmPopover';
import ReportDialog from '@/components/common/ReportDialog';
import { EmojiPicker } from '@/components/common/Emoji/EmojiPicker';
import { useAuth } from '@/contexts/AuthContext';
import usePageVisibility from '@/hooks/usePageVisibility';
import { conversationApi, blockedUsersApi } from '@/lib/api';
import { isExtensionEnabled } from '@/extensions';
import { cn } from '@/lib/utils';
import {
  useConversations,
  CONVERSATION_EVENTS,
} from '../../contexts/ConversationsContext';
import { MessageContent } from './MessageContent';

const TIME_DIVIDER_GAP_MS = 5 * 60 * 1000;

function generateClientMessageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 双栏工作台右侧：实时聊天窗口
 * - 完整集成 SSE 新消息/撤回/已读回执、断线 afterId 增量补拉
 * - 支持乐观发送 + 失败重试（clientMessageId 幂等）、限时撤回、单人删除、举报消息/会话、拉黑联动
 * - 支持安全链接渲染、可选表情包插入、不可发信态前置禁用提示、中文输入法 isComposing 保护
 */
export function ChatPane({
  conversationId,
  initialDetail = null,
  activeListItem = null,
  canInitiate = true,
  onBack,
  onOpenNewDialog,
  onConversationUpdated,
  onTogglePin,
  onToggleMute,
  onDeleteConversation,
  className,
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

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  // 拉黑状态（仅 social 扩展启用时生效）
  const [blockState, setBlockState] = useState({
    checked: false,
    blockedByMe: false,
  });
  const [togglingBlock, setTogglingBlock] = useState(false);

  // 举报弹窗状态
  const [reportState, setReportState] = useState({
    open: false,
    reportType: 'message',
    targetId: null,
    targetTitle: '',
  });

  // 用于刷新「可撤回」按钮时效（每 15 秒触发一次轻渲染）
  const [nowTick, setNowTick] = useState(() => Date.now());

  const containerRef = useRef(null);
  const textareaRef = useRef(null);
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
  const loadSeqRef = useRef(0);
  const pendingMarkReadRef = useRef(null);
  const isAtBottomRef = useRef(true);

  const emojisEnabled = isExtensionEnabled('emojis');
  const socialEnabled = isExtensionEnabled('social');

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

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
        onConversationUpdated?.(convId, { unreadCount: 0 });
      } catch {
        // 标已读失败不打扰用户
      }
    },
    [notifyConversationRead, onConversationUpdated]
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
        setDetail(null);
        setMessages([]);
        setError(null);
        setLoading(false);
        return;
      }

      if (prefilledDetail && Number(prefilledDetail.id) === Number(targetId)) {
        setDetail(prefilledDetail);
        setMessages([]);
      } else if (detailRef.current && Number(detailRef.current.id) !== Number(targetId)) {
        setDetail(null);
        setMessages([]);
      }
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

        // 仅在页面可见时显式标已读，后台标签页切回后再提交回执
        if (detailRes?.unreadCount > 0 || ordered.length > 0) {
          const latestId = ordered[ordered.length - 1]?.id || detailRes?.lastMessageId;
          if (isVisibleRef.current) {
            markReadNow(
              targetId,
              detailRes?.unreadCount || 0,
              latestId,
              Boolean(detailRes?.isMuted)
            );
          } else {
            pendingMarkReadRef.current = {
              conversationId: Number(targetId),
              unreadBefore: detailRes?.unreadCount || 0,
              lastMsgId: latestId,
              isMuted: Boolean(detailRes?.isMuted),
            };
          }
        }

        // 若 social 启用且是 1v1，同步读取当前拉黑状态
        if (socialEnabled && detailRes?.type === 'direct' && detailRes?.otherUser?.id) {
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
          setLoading(false);
        }
      }
    },
    [markReadNow, scrollToBottom, socialEnabled]
  );

  useEffect(() => {
    setDraft('');
    setEmojiOpen(false);
    pendingMarkReadRef.current = null;
    const initial = initialDetailRef.current;
    const matchedInitial =
      initial && Number(initial.id) === Number(conversationId)
        ? initial
        : null;
    loadConversation(conversationId, matchedInitial);
  }, [conversationId, loadConversation]);

  // 断线重连后按 afterId 增量补拉遗漏消息
  const catchUpMessages = useCallback(async () => {
    const targetConvId = conversationId;
    if (!targetConvId) return;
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

      const incoming = maxId ? res?.items || [] : [...(res?.items || [])].reverse();
      if (incoming.length === 0) return;

      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const deduped = incoming.filter((m) => !existingIds.has(m.id));
        if (deduped.length === 0) return prev;
        return [...prev, ...deduped];
      });

      const lastNew = incoming[incoming.length - 1];
      if (lastNew?.id) {
        if (isVisibleRef.current) {
          markReadNow(targetConvId, 0, lastNew.id, Boolean(detailRef.current?.isMuted));
        } else {
          pendingMarkReadRef.current = {
            conversationId: Number(targetConvId),
            unreadBefore: 0,
            lastMsgId: lastNew.id,
            isMuted: Boolean(detailRef.current?.isMuted),
          };
        }
      }
      if (isAtBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom('smooth'));
      } else {
        setHasUnreadBelow(true);
      }
    } catch {
      // 静默容错
    }
  }, [conversationId, markReadNow, scrollToBottom]);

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

        setMessages((prev) => {
          // 替换本地乐观消息或按 ID 去重
          const byIdIdx = prev.findIndex((m) => m.id === incomingMsg.id);
          if (byIdIdx !== -1) return prev;

          if (incomingMsg.clientMessageId) {
            const optimisticIdx = prev.findIndex(
              (m) => m.clientMessageId === incomingMsg.clientMessageId
            );
            if (optimisticIdx !== -1) {
              const next = [...prev];
              next[optimisticIdx] = { ...incomingMsg, _status: 'sent' };
              return next;
            }
          }
          return [...prev, incomingMsg];
        });

        // 仅在页面前台可见时自动标已读，后台标签页切回后再提交回执
        if (incomingMsg.senderId !== user?.id) {
          if (isVisibleRef.current) {
            markReadNow(
              conversationId,
              0,
              incomingMsg.id,
              Boolean(detailRef.current?.isMuted)
            );
          } else {
            pendingMarkReadRef.current = {
              conversationId: Number(conversationId),
              unreadBefore: 0,
              lastMsgId: incomingMsg.id,
              isMuted: Boolean(detailRef.current?.isMuted),
            };
          }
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
    markReadNow,
    scrollToBottom,
    catchUpMessages,
  ]);

  // 向上加载历史消息（保持滚动位置不跳动）
  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || !nextCursor || !conversationId) return;
    const container = containerRef.current;
    const prevHeight = container?.scrollHeight || 0;
    const prevTop = container?.scrollTop || 0;

    setLoadingMore(true);
    try {
      const res = await conversationApi.getMessages(conversationId, {
        cursor: nextCursor,
        limit: 25,
      });
      const older = [...(res?.items || [])].reverse();
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const filtered = older.filter((m) => !existingIds.has(m.id));
        return [...filtered, ...prev];
      });
      setNextCursor(res?.nextCursor || null);
      setHasMore(Boolean(res?.nextCursor));

      requestAnimationFrame(() => {
        if (container) {
          const diff = container.scrollHeight - prevHeight;
          container.scrollTop = prevTop + diff;
        }
      });
    } catch (err) {
      toast.error(err.message || '加载历史消息失败');
    } finally {
      setLoadingMore(false);
    }
  };

  // 发送消息（支持乐观更新与 clientMessageId 幂等重试）
  const sendWithOptimism = async (textContent, retryClientId = null) => {
    if (!conversationId || !detail?.canSend) return;
    const trimmed = textContent.trim();
    if (!trimmed) return;

    const maxLen = detail?.limits?.maxMessageLength || 2000;
    if (trimmed.length > maxLen) {
      toast.error(`消息内容不能超过 ${maxLen} 个字符`);
      return;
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
        conversationId: Number(conversationId),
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
      setDraft('');
      requestAnimationFrame(() => scrollToBottom('smooth'));
    }

    setSending(true);
    try {
      const saved = await conversationApi.sendMessage(conversationId, {
        content: trimmed,
        clientMessageId,
      });

      setMessages((prev) => {
        const alreadySaved = prev.some((m) => m.id === saved.id);
        if (alreadySaved) {
          return prev.filter((m) => m.id !== tempId);
        }
        return prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? {
                ...saved,
                senderUsername: user.username,
                senderName: user.name,
                senderAvatar: user.avatar,
                _status: 'sent',
              }
            : m
        );
      });

      onConversationUpdated?.(conversationId, {
        lastMessageAt: saved.createdAt || new Date().toISOString(),
        latestMessage: {
          id: saved.id,
          senderId: user.id,
          type: saved.type || 'text',
          content: saved.content,
          isRecalled: false,
          isRead: false,
          isSentByMe: true,
          createdAt: saved.createdAt,
        },
      });
    } catch (err) {
      console.error('发送消息失败:', err);
      toast.error(err.message || '发送失败');
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? { ...m, _status: 'failed', _error: err.message || '发送失败' }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleRecall = async (msg) => {
    if (!conversationId || !msg?.id) return;
    try {
      await conversationApi.recallMessage(conversationId, msg.id);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, isRecalled: true, recalledAt: new Date().toISOString(), content: '' }
            : m
        )
      );
      toast.success('消息已撤回');
    } catch (err) {
      toast.error(err.message || '撤回失败');
    }
  };

  const handleDeleteMessage = async (e, msg) => {
    const ok = await confirm(e, {
      title: '删除这条消息',
      description: '仅从你的视角移除，不影响对方查看',
      confirmText: '删除',
      variant: 'destructive',
    });
    if (!ok) return;

    if (String(msg.id).startsWith('temp-')) {
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      return;
    }

    try {
      await conversationApi.deleteMessage(conversationId, msg.id);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      toast.success('消息已删除');
    } catch (err) {
      toast.error(err.message || '删除失败');
    }
  };

  const handleTogglePin = async () => {
    if (!detail || !onTogglePin) return;
    const nextPinned = await onTogglePin(detail);
    if (typeof nextPinned === 'boolean') {
      setDetail((prev) => (prev ? { ...prev, isPinned: nextPinned } : prev));
    }
  };

  const handleToggleMute = async () => {
    if (!detail || !onToggleMute) return;
    const nextMuted = await onToggleMute(detail);
    if (typeof nextMuted === 'boolean') {
      setDetail((prev) => (prev ? { ...prev, isMuted: nextMuted } : prev));
    }
  };

  const handleClearHistory = async (e) => {
    if (!detail) return;
    const ok = await confirm(e, {
      title: '清空聊天记录',
      description: '清空后仅对你隐藏当前历史记录，会话仍保留在列表中',
      confirmText: '清空',
      variant: 'destructive',
    });
    if (!ok) return;

    try {
      await conversationApi.clearConversation(detail.id);
      setMessages([]);
      setHasMore(false);
      setNextCursor(null);
      onConversationUpdated?.(detail.id, { latestMessage: null, unreadCount: 0 });
      toast.success('聊天记录已清空');
    } catch (err) {
      toast.error(err.message || '清空失败');
    }
  };

  const handleDeleteCurrentConversation = async (e) => {
    if (!detail || !onDeleteConversation) return;
    await onDeleteConversation(e, detail);
  };

  const handleToggleBlockUser = async (e) => {
    if (!socialEnabled || !detail?.otherUser?.id || togglingBlock) return;
    const target = detail.otherUser;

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
        setBlockState({ checked: true, blockedByMe: false });
        toast.success('已取消拉黑');
      } else {
        await blockedUsersApi.block(target.id);
        setBlockState({ checked: true, blockedByMe: true });
        toast.success('已拉黑该用户');
      }
      // 刷新详情以同步最新 canSend 与 disableReason
      const refreshed = await conversationApi.getDetail(detail.id);
      setDetail(refreshed);
    } catch (err) {
      toast.error(err.message || '操作失败');
    } finally {
      setTogglingBlock(false);
    }
  };

  const handleInsertEmoji = (code) => {
    const token = `:emoji[${code}]`;
    const textarea = textareaRef.current;
    if (textarea && typeof textarea.selectionStart === 'number') {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const next = draft.slice(0, start) + token + draft.slice(end);
      setDraft(next);
      requestAnimationFrame(() => {
        textarea.focus();
        const cursor = start + token.length;
        textarea.setSelectionRange(cursor, cursor);
      });
    } else {
      setDraft((prev) => prev + token);
    }
    setEmojiOpen(false);
  };

  // 空态（桌面端未选中会话）
  if (!conversationId) {
    return (
      <section
        className={cn(
          'flex flex-col items-center justify-center p-8 text-center bg-background/40',
          className
        )}
      >
        <div className="h-14 w-14 rounded-2xl bg-muted/70 flex items-center justify-center mb-4">
          <Mail className="h-7 w-7 text-muted-foreground/70" />
        </div>
        <h2 className="text-base font-semibold text-foreground mb-1">
          选择一个会话开始对话
        </h2>
        <p className="text-sm text-muted-foreground max-w-xs mb-5">
          {canInitiate
            ? '实时收发站内信、管理置顶与免打扰，或发起新的私信会话'
            : '从左侧选择已有会话查看历史记录或回复消息'}
        </p>
        {canInitiate && (
          <Button variant="outline" size="sm" onClick={onOpenNewDialog}>
            <SquarePen className="h-4 w-4" />
            发起新私信
          </Button>
        )}
      </section>
    );
  }

  if (loading && !detail) {
    return (
      <section className={cn('flex items-center justify-center', className)}>
        <Loading text="加载对话中..." />
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section
        className={cn(
          'flex flex-col items-center justify-center p-8 text-center',
          className
        )}
      >
        <AlertCircle className="h-10 w-10 text-destructive/80 mb-3" />
        <p className="text-sm font-medium text-foreground mb-1">加载会话失败</p>
        <p className="text-xs text-muted-foreground mb-4">
          {error || '会话不存在或无权访问'}
        </p>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => loadConversation(conversationId)}>
            重试
          </Button>
          <Button size="sm" variant="outline" onClick={onBack}>
            返回列表
          </Button>
        </div>
      </section>
    );
  }

  const maxMessageLength = detail?.limits?.maxMessageLength || 2000;
  const recallWindowSeconds = detail?.limits?.recallWindowSeconds ?? 120;
  const otherUser = detail.otherUser;
  const displayName = detail.title || otherUser?.name || otherUser?.username || '会话';

  return (
    <section className={cn('flex flex-col min-h-0 bg-background/30', className)}>
      {/* 聊天窗顶栏 */}
      <header className="px-4 py-3 border-b border-border/60 bg-card/60 backdrop-blur-sm flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label="返回会话列表"
            className="md:hidden h-8 w-8 -ml-1.5 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>

          <UserAvatar
            url={detail.avatar || otherUser?.avatar}
            name={displayName}
            size="sm"
          />

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {otherUser?.username ? (
                <Link
                  href={`/users/${otherUser.username}`}
                  className="text-sm font-semibold text-foreground hover:text-primary transition-colors truncate"
                >
                  {displayName}
                </Link>
              ) : (
                <span className="text-sm font-semibold text-foreground truncate">
                  {displayName}
                </span>
              )}
              {detail.type === 'system' && (
                <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                  系统
                </Badge>
              )}
              {detail.isMuted && (
                <BellOff className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              )}
            </div>
            {otherUser?.username && (
              <p className="text-xs text-muted-foreground truncate">
                @{otherUser.username}
              </p>
            )}
          </div>
        </div>

        {/* 右上角快捷操作菜单 */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="会话更多操作"
              className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem className="cursor-pointer" onClick={handleTogglePin}>
              {detail.isPinned ? (
                <>
                  <PinOff className="h-4 w-4" />
                  取消置顶
                </>
              ) : (
                <>
                  <Pin className="h-4 w-4" />
                  置顶会话
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onClick={handleToggleMute}>
              {detail.isMuted ? (
                <>
                  <Bell className="h-4 w-4" />
                  取消免打扰
                </>
              ) : (
                <>
                  <BellOff className="h-4 w-4" />
                  开启免打扰
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onClick={handleClearHistory}>
              <Eraser className="h-4 w-4" />
              清空记录
            </DropdownMenuItem>

            {detail.type !== 'system' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="cursor-pointer"
                  onClick={() =>
                    setReportState({
                      open: true,
                      reportType: 'conversation',
                      targetId: detail.id,
                      targetTitle: `与 ${displayName} 的会话`,
                    })
                  }
                >
                  <Flag className="h-4 w-4" />
                  举报会话
                </DropdownMenuItem>

                {socialEnabled && otherUser?.id && (
                  <DropdownMenuItem
                    className="cursor-pointer"
                    disabled={togglingBlock}
                    onClick={handleToggleBlockUser}
                  >
                    {blockState.blockedByMe ? (
                      <>
                        <ShieldCheck className="h-4 w-4" />
                        取消拉黑
                      </>
                    ) : (
                      <>
                        <ShieldBan className="h-4 w-4" />
                        拉黑该用户
                      </>
                    )}
                  </DropdownMenuItem>
                )}
              </>
            )}

            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive cursor-pointer"
              onClick={handleDeleteCurrentConversation}
            >
              <Trash2 className="h-4 w-4" />
              删除会话
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* 消息流区域 */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={containerRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto px-4 py-4 flex flex-col"
        >
          {hasMore && (
            <div className="flex justify-center pb-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="text-xs text-muted-foreground rounded-full bg-muted/40 hover:bg-muted/70 h-7 px-3"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                    加载历史消息...
                  </>
                ) : (
                  '查看更多历史消息'
                )}
              </Button>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-muted-foreground">
              <Mail className="h-8 w-8 opacity-40 mb-2" />
              <p className="text-sm">暂无消息记录，打个招呼吧</p>
            </div>
          ) : (
            <div className="space-y-3">
            {messages.map((msg, index) => {
              const prev = index > 0 ? messages[index - 1] : null;
              const isSentByMe = msg.senderId === user?.id;
              const isSystemMsg = msg.type === 'system' || msg.senderId == null;
              const showTimeDivider =
                !prev ||
                Math.abs(
                  new Date(msg.createdAt).getTime() -
                    new Date(prev.createdAt).getTime()
                ) > TIME_DIVIDER_GAP_MS;

              const isSequence =
                !showTimeDivider &&
                prev &&
                !prev.isRecalled &&
                prev.senderId === msg.senderId;

              const isRealId = typeof msg.id === 'number' && msg.id > 0;
              const canRecall =
                isSentByMe &&
                isRealId &&
                !msg.isRecalled &&
                recallWindowSeconds > 0 &&
                (nowTick - new Date(msg.createdAt).getTime()) / 1000 <=
                  recallWindowSeconds;

              const isReadByOther =
                isSentByMe &&
                isRealId &&
                (msg.isRead ||
                  (detail.otherLastReadMessageId != null &&
                    msg.id <= detail.otherLastReadMessageId));

              return (
                <div key={msg.id} className="space-y-2">
                  {showTimeDivider && (
                    <div className="flex justify-center py-1">
                      <span className="text-[11px] text-muted-foreground bg-muted/50 px-2.5 py-0.5 rounded-full">
                        <Time date={msg.createdAt} format="MM-DD HH:mm" />
                      </span>
                    </div>
                  )}

                  {msg.isRecalled ? (
                    <div className="flex justify-center py-0.5">
                      <span className="text-xs text-muted-foreground bg-muted/40 px-3 py-1 rounded-full">
                        {isSentByMe ? '你撤回了一条消息' : '对方撤回了一条消息'}
                      </span>
                    </div>
                  ) : isSystemMsg ? (
                    <div className="flex justify-center py-1">
                      <div className="max-w-md rounded-xl border border-border/60 bg-muted/40 px-4 py-2.5 text-xs text-foreground/90">
                        <MessageContent content={msg.content} />
                      </div>
                    </div>
                  ) : (
                    <div
                      className={cn(
                        'flex group',
                        isSentByMe ? 'justify-end' : 'justify-start'
                      )}
                    >
                      <div className="flex items-end gap-2 max-w-[85%] sm:max-w-[74%]">
                        {!isSentByMe && (
                          <div
                            className={cn(
                              'shrink-0 w-7',
                              isSequence && 'invisible'
                            )}
                          >
                            <UserAvatar
                              url={msg.senderAvatar || otherUser?.avatar}
                              name={
                                msg.senderName ||
                                msg.senderUsername ||
                                displayName
                              }
                              size="xs"
                            />
                          </div>
                        )}

                        <div
                          className={cn(
                            'flex flex-col',
                            isSentByMe ? 'items-end' : 'items-start'
                          )}
                        >
                          <div
                            className={cn(
                              'flex items-center gap-1.5',
                              isSentByMe ? 'flex-row-reverse' : 'flex-row'
                            )}
                          >
                            <div
                              className={cn(
                                'px-3.5 py-2 text-sm shadow-xs',
                                isSentByMe
                                  ? 'bg-primary text-primary-foreground rounded-2xl rounded-br-sm'
                                  : 'bg-card border border-border/70 text-card-foreground rounded-2xl rounded-bl-sm',
                                msg._status === 'sending' && 'opacity-75',
                                msg._status === 'failed' && 'ring-1 ring-destructive'
                              )}
                            >
                              <MessageContent
                                content={msg.content}
                                isSentByMe={isSentByMe}
                              />
                            </div>

                            {/* 失败重试 */}
                            {msg._status === 'failed' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title={msg._error || '发送失败，点击重试'}
                                aria-label="重新发送"
                                onClick={() =>
                                  sendWithOptimism(msg.content, msg.clientMessageId)
                                }
                                className="h-7 w-7 text-destructive hover:text-destructive shrink-0"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </Button>
                            )}

                            {/* 消息悬停/触屏操作 */}
                            {msg._status !== 'sending' && (
                              <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
                                {canRecall && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    title="撤回"
                                    aria-label="撤回消息"
                                    onClick={() => handleRecall(msg)}
                                    className="h-6.5 w-6.5 text-muted-foreground hover:text-foreground rounded-full"
                                  >
                                    <Undo2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                {!isSentByMe && isRealId && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    title="举报"
                                    aria-label="举报消息"
                                    onClick={() =>
                                      setReportState({
                                        open: true,
                                        reportType: 'message',
                                        targetId: msg.id,
                                        targetTitle: msg.content.slice(0, 40),
                                      })
                                    }
                                    className="h-6.5 w-6.5 text-muted-foreground hover:text-destructive rounded-full"
                                  >
                                    <Flag className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  title="删除"
                                  aria-label="删除消息"
                                  onClick={(e) => handleDeleteMessage(e, msg)}
                                  className="h-6.5 w-6.5 text-muted-foreground hover:text-destructive rounded-full"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            )}
                          </div>

                          {/* 已读回执 / 发送状态 */}
                          {isSentByMe && (
                            <div className="text-[11px] text-muted-foreground mt-0.5 mr-1 flex items-center gap-1">
                              {msg._status === 'sending' ? (
                                <span>发送中...</span>
                              ) : msg._status === 'failed' ? (
                                <span className="text-destructive">发送失败</span>
                              ) : isReadByOther ? (
                                <span>已读</span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          )}
        </div>

        {/* 向上翻看历史时的新消息浮条 */}
        {hasUnreadBelow && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10">
            <Button
              type="button"
              size="sm"
              onClick={() => scrollToBottom('smooth')}
              className="h-7 rounded-full shadow-md text-xs gap-1 px-3"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              有新消息
            </Button>
          </div>
        )}
      </div>

      {/* 底部输入区 */}
      <footer className="p-3 border-t border-border/60 bg-card/50 shrink-0">
        {!detail.canSend ? (
          <div className="rounded-xl border border-border/70 bg-muted/50 px-4 py-3 text-center text-xs text-muted-foreground">
            {detail.disableReason || '当前会话暂不支持发送消息'}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="rounded-xl border border-border/70 bg-background/90 p-1.5 flex items-end gap-1.5 focus-within:ring-1 focus-within:ring-primary/40">
              {emojisEnabled && (
                <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="选择表情"
                      className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground rounded-lg"
                    >
                      <Smile className="h-4.5 w-4.5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="top"
                    align="start"
                    className="w-80 max-w-[calc(100vw-2rem)] p-0"
                  >
                    <EmojiPicker onSelect={handleInsertEmoji} />
                  </PopoverContent>
                </Popover>
              )}

              <Textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // 中文/日文输入法组字期间按回车绝不误发
                  if (e.nativeEvent?.isComposing || e.isComposing) return;
                  const isTouch =
                    typeof window !== 'undefined' &&
                    window.matchMedia?.('(pointer: coarse)').matches;
                  if (!isTouch && e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (draft.trim() && !sending) {
                      sendWithOptimism(draft);
                    }
                  }
                }}
                placeholder={`发消息给 ${displayName}...`}
                maxLength={maxMessageLength}
                rows={1}
                className="flex-1 min-h-9 max-h-32 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 py-2 px-2 text-sm"
              />

              <Button
                type="button"
                size="icon"
                aria-label="发送消息"
                disabled={sending || !draft.trim()}
                onClick={() => sendWithOptimism(draft)}
                className="h-9 w-9 shrink-0 rounded-lg"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>

            <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
              <span className="hidden sm:inline">Enter 发送，Shift + Enter 换行</span>
              <span className="tabular-nums ml-auto">
                {draft.length}/{maxMessageLength}
              </span>
            </div>
          </div>
        )}
      </footer>

      {/* 举报消息 / 会话弹窗（复用底座通用 ReportDialog，后端自动固化前后文证据快照） */}
      <ReportDialog
        open={reportState.open}
        onOpenChange={(open) =>
          setReportState((prev) => ({ ...prev, open }))
        }
        reportType={reportState.reportType}
        targetId={reportState.targetId}
        targetTitle={reportState.targetTitle}
      />
    </section>
  );
}
