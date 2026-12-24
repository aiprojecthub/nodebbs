'use client';

import { useState, useEffect, memo } from 'react';
import { Trash2, Flag, Undo2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import UserAvatar from '@/components/user/UserAvatar';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';
import { MessageContent } from '@/extensions/conversations/components/workbench/MessageContent';

const TIME_DIVIDER_GAP_MS = 5 * 60 * 1000;

/**
 * 独立消息气泡组件：
 * - 仅对仍处于撤回时间窗内的本人消息设置局部单次定时失效器，避免全列表周期性重渲染
 * - 支持时间分割线、撤回态、系统消息、重试失败消息、悬停快捷操作与已读回执
 */
export const MessageBubble = memo(function MessageBubble({
  msg,
  prevMsg = null,
  currentUserId,
  otherUser,
  displayName,
  recallWindowSeconds = 120,
  otherLastReadMessageId = null,
  onRetry,
  onRecall,
  onReport,
  onDelete,
}) {
  const isSentByMe = msg.senderId === currentUserId;
  const isSystemMsg = msg.type === 'system' || msg.senderId == null;
  const isRealId = typeof msg.id === 'number' && msg.id > 0;

  const [canRecall, setCanRecall] = useState(() => {
    if (!isSentByMe || !isRealId || msg.isRecalled || recallWindowSeconds <= 0) {
      return false;
    }
    const expiresAt =
      new Date(msg.createdAt).getTime() + recallWindowSeconds * 1000;
    return Date.now() <= expiresAt;
  });

  useEffect(() => {
    if (!isSentByMe || !isRealId || msg.isRecalled || recallWindowSeconds <= 0) {
      setCanRecall(false);
      return;
    }
    const expiresAt =
      new Date(msg.createdAt).getTime() + recallWindowSeconds * 1000;
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) {
      setCanRecall(false);
      return;
    }
    setCanRecall(true);
    const timer = setTimeout(() => {
      setCanRecall(false);
    }, remainingMs + 50);
    return () => clearTimeout(timer);
  }, [isSentByMe, isRealId, msg.isRecalled, msg.createdAt, recallWindowSeconds]);

  const showTimeDivider =
    !prevMsg ||
    Math.abs(
      new Date(msg.createdAt).getTime() - new Date(prevMsg.createdAt).getTime()
    ) > TIME_DIVIDER_GAP_MS;

  const isSequence =
    !showTimeDivider &&
    prevMsg &&
    !prevMsg.isRecalled &&
    prevMsg.senderId === msg.senderId;

  const isReadByOther =
    isSentByMe &&
    isRealId &&
    (msg.isRead ||
      (otherLastReadMessageId != null && msg.id <= otherLastReadMessageId));

  return (
    <div className="space-y-2">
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
              <div className={cn('shrink-0 w-7', isSequence && 'invisible')}>
                <UserAvatar
                  url={msg.senderAvatar || otherUser?.avatar}
                  name={msg.senderName || msg.senderUsername || displayName}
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
                    onClick={() => onRetry?.(msg.content, msg.clientMessageId)}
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
                        onClick={() => onRecall?.(msg)}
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
                        onClick={() => onReport?.(msg)}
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
                      onClick={(e) => onDelete?.(e, msg)}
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
});
