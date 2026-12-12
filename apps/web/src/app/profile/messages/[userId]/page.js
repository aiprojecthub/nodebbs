'use client';

import { useState, useEffect, useRef } from 'react';
import { useParams } from 'next/navigation';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Mail, ArrowLeft, Send, Trash2, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { conversationApi } from '@/lib/api';
import { toast } from 'sonner';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { Loading } from '@/components/common/Loading';
import { confirm } from '@/components/common/ConfirmPopover';

export default function MessageDetailPage() {
  const params = useParams();
  const otherUserId = parseInt(params.userId);
  const { user } = useAuth();

  const [conversation, setConversation] = useState([]);
  const [otherUser, setOtherUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [replyContent, setReplyContent] = useState('');
  const [replying, setReplying] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);

  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const textareaRef = useRef(null);
  const previousScrollHeight = useRef(0);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    isInitialLoadRef.current = true;
    if (user) {
      fetchConversation();
    }
  }, [otherUserId, user]);

  const isInitialLoadRef = useRef(true);

  useEffect(() => {
    if (conversation.length > 0 && isInitialLoadRef.current) {
      isInitialLoadRef.current = false;
      scrollToBottom();
    }
  }, [conversation]);

  const fetchConversation = async (cursor = null, append = false) => {
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const conversationData = await conversationApi.getMessages(
        otherUserId,
        cursor,
        20
      );
      // Reverse the array so newest messages are at the bottom
      const reversedItems = [...(conversationData.items || [])].reverse();

      if (append) {
        // Prepend older messages to the beginning
        setConversation((prev) => [...reversedItems, ...prev]);
      } else {
        setConversation(reversedItems);
      }

      // otherUser 仅首次请求返回，翻页时不覆盖
      if (conversationData.otherUser) {
        setOtherUser(conversationData.otherUser);
      }
      setNextCursor(conversationData.nextCursor || null);
      setHasMore(!!conversationData.nextCursor);
    } catch (err) {
      console.error('获取会话失败:', err);
      setError(err.message);
      toast.error(err.message || '获取会话失败');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || !nextCursor) return;

    // Save current scroll position
    const container = messagesContainerRef.current;
    if (container) {
      previousScrollHeight.current = container.scrollHeight;
    }

    await fetchConversation(nextCursor, true);

    // Restore scroll position after new messages are loaded
    setTimeout(() => {
      if (container) {
        const newScrollHeight = container.scrollHeight;
        const scrollDiff = newScrollHeight - previousScrollHeight.current;
        container.scrollTop = scrollDiff;
      }
    }, 0);
  };

  const handleReply = async () => {
    if (!replyContent.trim()) {
      toast.error('请输入回复内容');
      return;
    }

    if (!otherUser) {
      toast.error('无法确定收件人');
      return;
    }

    setReplying(true);

    try {
      const newMessage = await conversationApi.send(otherUser.id, {
        content: replyContent.trim(),
      });

      // toast.success('消息发送成功');
      setReplyContent('');

      // Add the new message to the conversation locally
      const optimisticMessage = {
        id: newMessage.id,
        senderId: user.id,
        recipientId: otherUser.id,
        content: newMessage.content,
        isRead: false,
        createdAt: newMessage.createdAt || new Date().toISOString(),
        senderUsername: user.username,
        senderName: user.name,
        senderAvatar: user.avatar,
      };

      setConversation((prev) => [...prev, optimisticMessage]);

      // Scroll to bottom after adding message
      setTimeout(() => {
        scrollToBottom();
      }, 100);
    } catch (err) {
      console.error('发送消息失败:', err);
      toast.error(err.message || '发送失败');
    } finally {
      setReplying(false);
    }
  };

  const handleDelete = async (e, messageId) => {
    const confirmed = await confirm(e, {
      title: '删除这条消息',
      description: '删除后将无法恢复',
      confirmText: '删除',
      variant: 'destructive',
    });

    if (!confirmed) return;

    setDeletingId(messageId);

    try {
      await conversationApi.deleteMessage(messageId);
      toast.success('消息已删除');

      // Remove the message from local state
      setConversation((prev) => prev.filter((msg) => msg.id !== messageId));
    } catch (err) {
      console.error('删除消息失败:', err);
      toast.error(err.message || '删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  // 加载状态
  if (loading) {
    return (
      <Loading text='加载中...' className='py-12' />
    );
  }

  // 错误状态
  if (error || !otherUser) {
    return (
      <div className='bg-card border border-border rounded-lg p-12 text-center'>
        <Mail className='h-12 w-12 text-destructive mx-auto mb-4' />
        <h3 className='text-lg font-medium text-card-foreground mb-2'>
          加载失败
        </h3>
        <p className='text-muted-foreground mb-4'>{error || '用户不存在'}</p>
        <div className='space-x-2'>
          <Button onClick={() => fetchConversation()}>重试</Button>
          <Link href='/profile/messages'>
            <Button variant='outline'>返回消息列表</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className='flex flex-col h-[calc(100dvh-12rem)] min-h-96'>
      {/* 聊天容器 */}
      <div className='bg-background/50 backdrop-blur-sm border border-border/50 rounded-2xl overflow-hidden flex flex-col h-full'>
        {/* 会话对象信息头部 */}
        <div className='border-b border-border/50 px-4 py-3 bg-muted/30 shrink-0 backdrop-blur-md sticky top-0 z-10'>
          <div className='flex items-center justify-between'>
            <div className='flex items-center space-x-3'>
              <Link
                href='/profile/messages'
                aria-label='返回站内信列表'
                className='text-muted-foreground hover:text-foreground transition-colors p-2 -ml-2 rounded-full hover:bg-background/80'
              >
                <ArrowLeft className='h-5 w-5' />
              </Link>
              <UserAvatar
                url={otherUser.avatar}
                name={otherUser.name || otherUser.username}
                size='md'
                className="ring-2 ring-background"
              />
              <div>
                <Link
                  href={`/users/${otherUser.username}`}
                  className='text-sm font-bold text-foreground hover:text-primary transition-colors'
                >
                  {otherUser.name || otherUser.username}
                </Link>
                <div className='text-xs text-muted-foreground'>
                  @{otherUser.username}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 会话记录 - 可滚动区域 */}
        <div ref={messagesContainerRef} className='flex-1 overflow-y-auto p-4 space-y-6 scrollbar-thin scrollbar-thumb-muted-foreground/20'>
          {conversation.length === 0 ? (
            <div className='flex items-center justify-center h-full'>
              <div className='text-center space-y-3 opacity-60'>
                <div className="bg-muted p-4 rounded-full inline-block">
                    <Mail className='h-8 w-8 text-muted-foreground' />
                </div>
                <p className='text-sm text-muted-foreground'>暂无记录，打个招呼吧</p>
              </div>
            </div>
          ) : (
            <div className='space-y-6 min-h-full flex flex-col justify-end pb-2'>
              {/* 加载更多按钮 */}
              {hasMore && (
                <div className='flex justify-center py-4'>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className='text-xs text-muted-foreground hover:text-foreground rounded-full bg-muted/30 hover:bg-muted/50'
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className='h-3 w-3 mr-1 animate-spin' />
                        加载历史消息...
                      </>
                    ) : (
                      `查看更多历史消息`
                    )}
                  </Button>
                </div>
              )}
              {conversation.map((msg, index) => {
                const isSentByMe = msg.senderId === user.id;
                // Check if previous message is from same user to group visually
                const isSequence = index > 0 && conversation[index-1].senderId === msg.senderId;

                return (
                  <div
                    key={msg.id}
                    className={`flex ${
                      isSentByMe ? 'justify-end' : 'justify-start'
                    } group animate-in slide-in-from-bottom-2 duration-500`}
                  >
                    <div
                      className={`flex items-end gap-2 max-w-[85%] sm:max-w-[70%]`}
                    >
                      {/* 左侧头像 - 对方消息 */}
                      {!isSentByMe && (
                         <div className={`shrink-0 w-8 ${isSequence ? 'invisible' : ''}`}>
                            <UserAvatar
                              url={msg.senderAvatar}
                              name={msg.senderName || msg.senderUsername}
                              size='sm'
                            />
                         </div>
                      )}

                      {/* 消息气泡 */}
                      <div
                        className={`flex flex-col ${
                          isSentByMe ? 'items-end' : 'items-start'
                        }`}
                      >
                         {!isSequence && !isSentByMe && (
                            <span className="text-xs text-muted-foreground ml-1 mb-1">
                                {msg.senderName || msg.senderUsername}
                            </span>
                         )}

                        <div className={`flex items-center gap-1.5 ${isSentByMe ? 'flex-row-reverse' : 'flex-row'}`}>
                          <div
                            className={`px-4 py-2.5 shadow-xs text-sm wrap-break-word ${
                              isSentByMe
                                ? 'bg-primary text-primary-foreground rounded-2xl rounded-br-sm'
                                : 'bg-card border border-border/60 text-card-foreground rounded-2xl rounded-bl-sm'
                            }`}
                          >
                            <p className="leading-relaxed whitespace-pre-wrap">
                              {msg.content}
                            </p>
                          </div>

                          {/* 删除按钮：触屏与键盘焦点可访问，避免绝对定位在窄屏裁切 */}
                          <Button
                            onClick={(e) => handleDelete(e, msg.id)}
                            disabled={deletingId === msg.id}
                            variant='ghost'
                            size='icon'
                            aria-label='删除消息'
                            className='h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive rounded-full opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity'
                            title='删除'
                          >
                            {deletingId === msg.id ? <Loader2 className='h-3.5 w-3.5 animate-spin' /> : <Trash2 className='h-3.5 w-3.5' />}
                          </Button>
                        </div>

                        {/* 时间 & 状态 */}
                        <div className={`text-xs text-muted-foreground mt-1 flex items-center gap-1 ${isSentByMe ? 'mr-1' : 'ml-1'}`}>
                           <Time date={msg.createdAt} fromNow />
                           {isSentByMe && (
                               <span>
                                   {msg.isRead ? '· 已读' : ''}
                               </span>
                           )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* 回复区域 - 悬浮式 */}
        <div className='p-4 pt-2'>
            <div className="bg-muted/30 backdrop-blur-md rounded-xl p-1.5 border border-border/50 flex items-end gap-2 focus-within:ring-1 focus-within:ring-primary/30">
                <Textarea
                  ref={textareaRef}
                  className='flex-1 min-h-10 max-h-30 resize-none text-sm shadow-none p-3 placeholder:text-muted-foreground/50'
                  placeholder="输入消息..."
                  value={replyContent}
                  onChange={(e) => setReplyContent(e.target.value)}
                  onKeyDown={(e) => {
                    const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
                    if (!isTouch && e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (replyContent.trim() && !replying) {
                        handleReply();
                      }
                    }
                  }}
                  rows={1}
                />
                <Button
                  onClick={handleReply}
                  disabled={replying || !replyContent.trim()}
                  size='icon'
                  aria-label='发送消息'
                  className={`h-10 w-10 shrink-0 rounded-lg transition-colors ${
                      replyContent.trim() ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {replying ? (
                    <Loader2 className='h-4 w-4 animate-spin' />
                  ) : (
                    <Send className='h-4 w-4' />
                  )}
                </Button>
            </div>
            <p className='text-xs text-muted-foreground text-center mt-2 hidden sm:block'>
                Enter 发送，Shift + Enter 换行
            </p>
        </div>
      </div>
    </div>
  );
}
