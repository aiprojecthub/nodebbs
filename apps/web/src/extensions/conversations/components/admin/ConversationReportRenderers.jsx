'use client';

import Time from '@/components/common/Time';
import {
  MessageContent,
  formatMessagePreview,
} from '@/extensions/conversations/components/workbench/MessageContent';

/**
 * 举报案件列表中的站内信目标摘要渲染器（由 conversations 扩展注册到 clientExtensionRegistry）
 */
export function ConversationReportPreview({ reportCase, report }) {
  const item = reportCase || report;
  const snapshot = item?.targetSnapshot;
  const extra = snapshot?.extra || {};
  const reportedUser = extra.reportedUser || snapshot?.author || null;
  const excerpt = formatMessagePreview(snapshot?.excerpt);

  return (
    <div className="text-sm space-y-0.5">
      <p className="line-clamp-2 text-foreground">
        {excerpt || `会话 #${extra.conversationId || item?.targetId}`}
      </p>
      <p className="text-xs text-muted-foreground">
        会话 #{extra.conversationId || item?.targetId}
        {reportedUser?.username && <> · 涉及用户 @{reportedUser.username}</>}
      </p>
    </div>
  );
}

/**
 * 举报案件详情中的站内信取证上下文快照渲染器
 * 既支持渲染案件级 targetSnapshot.extra，也支持渲染单条举报的 evidenceSnapshot
 */
export function ConversationReportDetail({ reportCase, report, evidenceSnapshot }) {
  const item = reportCase || report;
  const info =
    evidenceSnapshot ||
    item?.reports?.find((r) => r.evidenceSnapshot)?.evidenceSnapshot ||
    item?.targetSnapshot?.extra ||
    null;
  if (!info) return null;

  const capturedAt = info.capturedAt || item?.targetSnapshot?.capturedAt;
  const reportedUser = info.reportedUser || item?.targetSnapshot?.author || null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          会话 #{info.conversationId || item?.targetId}
          {reportedUser?.username && (
            <> · 涉及用户 @{reportedUser.username}</>
          )}
        </span>
        {capturedAt && (
          <span>
            取证快照时间: <Time date={capturedAt} />
          </span>
        )}
      </div>

      {Array.isArray(info.messages) && info.messages.length > 0 ? (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {info.messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-md border p-2.5 text-xs ${
                msg.isTarget
                  ? 'border-destructive/60 bg-destructive/10'
                  : 'border-border/60 bg-background/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="font-medium text-foreground">
                  {msg.senderName || msg.senderUsername || '系统消息'}
                  {msg.senderUsername && (
                    <span className="text-muted-foreground font-normal ml-1">
                      @{msg.senderUsername}
                    </span>
                  )}
                  {msg.isTarget && (
                    <span className="ml-1.5 text-destructive font-semibold">
                      [被举报消息]
                    </span>
                  )}
                  {msg.isRecalled && (
                    <span className="ml-1.5 text-muted-foreground font-normal">
                      (已撤回)
                    </span>
                  )}
                </span>
                {msg.createdAt && (
                  <span className="text-muted-foreground shrink-0">
                    <Time date={msg.createdAt} />
                  </span>
                )}
              </div>
              <MessageContent
                content={msg.content}
                className="text-foreground"
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {formatMessagePreview(info.excerpt || item?.targetSnapshot?.excerpt) ||
            '暂无可展示的取证消息上下文'}
        </p>
      )}
    </div>
  );
}
