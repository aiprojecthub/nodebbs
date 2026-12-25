'use client';

import { useState, useCallback } from 'react';
import {
  Loader2,
  AlertCircle,
  ChevronDown,
  Mail,
  SquarePen,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Loading } from '@/components/common/Loading';
import ReportDialog from '@/components/common/ReportDialog';
import { cn } from '@/lib/utils';
import { useConversationMessages } from '@/extensions/conversations/hooks/useConversationMessages';
import { ChatHeader } from '@/extensions/conversations/components/workbench/ChatHeader';
import { MessageBubble } from '@/extensions/conversations/components/workbench/MessageBubble';
import { ChatComposer } from '@/extensions/conversations/components/workbench/ChatComposer';
import { formatMessagePreview } from '@/extensions/conversations/components/workbench/MessageContent';

/**
 * 双栏工作台右侧：实时聊天窗口协调容器
 * 组合 useConversationMessages、ChatHeader、MessageBubble 与 ChatComposer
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
  const {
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
  } = useConversationMessages({
    conversationId,
    initialDetail,
    activeListItem,
    onConversationUpdated,
  });

  const [reportState, setReportState] = useState({
    open: false,
    reportType: 'message',
    targetId: null,
    targetTitle: '',
  });

  const handleReportMessage = useCallback((msg) => {
    setReportState({
      open: true,
      reportType: 'message',
      targetId: msg.id,
      targetTitle: formatMessagePreview(msg.content).slice(0, 40),
    });
  }, []);

  const handleReportConversation = useCallback(() => {
    if (!detail) return;
    const other = detail.otherUser;
    const name = detail.title || other?.name || other?.username || '会话';
    setReportState({
      open: true,
      reportType: 'conversation',
      targetId: detail.id,
      targetTitle: `与 ${name} 的会话`,
    });
  }, [detail]);

  const handleToggleCurrentPin = useCallback(async () => {
    if (!detail || !onTogglePin) return;
    const nextPinned = await onTogglePin(detail);
    if (typeof nextPinned === 'boolean') {
      patchDetail(detail.id, { isPinned: nextPinned });
    }
  }, [detail, onTogglePin, patchDetail]);

  const handleToggleCurrentMute = useCallback(async () => {
    if (!detail || !onToggleMute) return;
    const nextMuted = await onToggleMute(detail);
    if (typeof nextMuted === 'boolean') {
      patchDetail(detail.id, { isMuted: nextMuted });
    }
  }, [detail, onToggleMute, patchDetail]);

  const handleDeleteCurrentConversation = useCallback(
    async (e) => {
      if (!detail || !onDeleteConversation) return;
      await onDeleteConversation(e, detail);
    },
    [detail, onDeleteConversation]
  );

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
  const displayName =
    detail.title || otherUser?.name || otherUser?.username || '会话';

  return (
    <section className={cn('flex flex-col min-h-0 bg-background/30', className)}>
      <ChatHeader
        detail={detail}
        displayName={displayName}
        otherUser={otherUser}
        socialEnabled={socialEnabled}
        blockState={blockState}
        togglingBlock={togglingBlock}
        onBack={onBack}
        onTogglePin={handleToggleCurrentPin}
        onToggleMute={handleToggleCurrentMute}
        onClearHistory={handleClearHistory}
        onReportConversation={handleReportConversation}
        onToggleBlockUser={handleToggleBlockUser}
        onDeleteConversation={handleDeleteCurrentConversation}
      />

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
              {messages.map((msg, index) => (
                <MessageBubble
                  key={msg.clientMessageId || msg.id}
                  msg={msg}
                  prevMsg={index > 0 ? messages[index - 1] : null}
                  currentUserId={user?.id}
                  otherUser={otherUser}
                  displayName={displayName}
                  recallWindowSeconds={recallWindowSeconds}
                  otherLastReadMessageId={detail.otherLastReadMessageId}
                  onRetry={sendWithOptimism}
                  onRecall={handleRecall}
                  onReport={handleReportMessage}
                  onDelete={handleDeleteMessage}
                />
              ))}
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

      <ChatComposer
        conversationId={conversationId}
        displayName={displayName}
        canSend={Boolean(detail.canSend && user)}
        disableReason={detail.disableReason}
        maxMessageLength={maxMessageLength}
        sending={sending}
        onSend={sendWithOptimism}
      />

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
