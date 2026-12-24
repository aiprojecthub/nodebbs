'use client';

import { CheckCircle2, X, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import CopyButton from '@/components/common/CopyButton';
import { cn } from '@/lib/utils';

export function WebhookTestResultCard({ testResult, channelLabel, onClose }) {
  if (!testResult) return null;

  return (
    <div
      className={cn(
        'rounded-xl border p-4 space-y-2.5 text-sm',
        testResult.success
          ? 'border-emerald-500/30 bg-emerald-500/5'
          : 'border-destructive/40 bg-destructive/5'
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {testResult.success ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 text-destructive shrink-0" />
          )}
          <span className="font-medium">
            {testResult.success ? '测试投递成功' : '测试投递失败'}
          </span>
          <Badge variant="outline" className="text-xs font-normal">
            {channelLabel}
          </Badge>
          <Badge
            variant={testResult.success ? 'outline' : 'destructive'}
            className="font-mono text-xs tabular-nums"
          >
            {testResult.statusCode ? `HTTP ${testResult.statusCode}` : '未收到 HTTP 响应'}
          </Badge>
          {testResult.durationMs !== null && (
            <span className="text-xs text-muted-foreground tabular-nums">
              耗时 {testResult.durationMs}ms
            </span>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          onClick={onClose}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {testResult.error && (
        <p className="text-xs text-destructive">{testResult.error}</p>
      )}

      {testResult.deliveryId && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>Delivery ID:</span>
          <code className="font-mono text-foreground">{testResult.deliveryId}</code>
          <CopyButton
            value={testResult.deliveryId}
            size="icon"
            className="h-5 w-5"
            iconSize="h-3 w-3"
          />
        </div>
      )}

      {testResult.responseSnippet && (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">目标响应片段：</div>
          <pre className="p-2.5 rounded-md bg-background border border-border/60 font-mono text-xs whitespace-pre-wrap break-all max-h-36 overflow-auto">
            {testResult.responseSnippet}
          </pre>
        </div>
      )}
    </div>
  );
}
