'use client';

import Time from '@/components/common/Time';

/**
 * 举报管理表格中的站内信目标摘要渲染器（由 conversations 扩展注册到 clientExtensionRegistry）
 */
export function ConversationReportPreview({ report }) {
  const info = report?.targetInfo;
  if (!info) return null;

  return (
    <div className="text-sm space-y-0.5">
      <p className="line-clamp-2 text-foreground">
        {info.excerpt || `会话 #${info.conversationId || report.targetId}`}
      </p>
      {info.reportedUser?.username && (
        <p className="text-xs text-muted-foreground">
          涉及用户: @{info.reportedUser.username}
        </p>
      )}
    </div>
  );
}

/**
 * 举报详情弹窗中的站内信取证上下文快照渲染器
 */
export function ConversationReportDetail({ report }) {
  const info = report?.targetInfo;
  if (!info) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          会话 #{info.conversationId || report.targetId}
          {info.reportedUser?.username && (
            <> · 涉及用户: @{info.reportedUser.username}</>
          )}
        </span>
        {info.capturedAt && (
          <span>
            取证快照时间: <Time date={info.capturedAt} />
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
              <p className="whitespace-pre-wrap break-words text-foreground">
                {msg.content}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">
          {info.excerpt || '暂无可展示的取证消息上下文'}
        </p>
      )}
    </div>
  );
}
