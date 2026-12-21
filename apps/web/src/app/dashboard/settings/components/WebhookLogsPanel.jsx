'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import CopyButton from '@/components/common/CopyButton';
import ConfirmPopover from '@/components/common/ConfirmPopover';
import { webhookConfigApi } from '@/lib/api';
import { cn } from '@/lib/utils';

function formatDateTime(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function WebhookLogsPanel({ active, channelLabelMap }) {
  const [logs, setLogs] = useState([]);
  const [storage, setStorage] = useState('memory');
  const [maxItems, setMaxItems] = useState(100);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [expandedIds, setExpandedIds] = useState({});

  const loadLogs = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const data = await webhookConfigApi.getLogs(100);
      setLogs(Array.isArray(data?.items) ? data.items : []);
      setStorage(data?.storage || 'memory');
      setMaxItems(data?.maxItems || 100);
    } catch (error) {
      toast.error(error?.message || '获取投递记录失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) {
      loadLogs();
    }
  }, [active, loadLogs]);

  const handleClear = async () => {
    try {
      setClearing(true);
      await webhookConfigApi.clearLogs();
      setLogs([]);
      setExpandedIds({});
      toast.success('已清空近期投递记录');
    } catch (error) {
      toast.error(error?.message || '清空投递记录失败');
    } finally {
      setClearing(false);
    }
  };

  const toggleExpand = (rowKey) => {
    setExpandedIds((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline" className="font-normal">
            {storage === 'redis' ? 'Redis 共享存储' : '单机内存缓冲'}
          </Badge>
          <span>仅保留最近 {maxItems} 条投递摘要用于快速排障</span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadLogs()}
            disabled={loading}
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')} />
            刷新
          </Button>
          <ConfirmPopover
            title="清空投递记录"
            description="将清空当前保存的所有近期 Webhook 投递摘要，此操作不可恢复。"
            confirmText="确认清空"
            variant="destructive"
            onConfirm={handleClear}
            disabled={clearing || logs.length === 0}
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={clearing || logs.length === 0}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              清空记录
            </Button>
          </ConfirmPopover>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="py-12 flex items-center justify-center text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载投递记录...
          </div>
        ) : logs.length === 0 ? (
          <div className="py-12 text-center space-y-1">
            <History className="h-8 w-8 mx-auto text-muted-foreground/40 mb-2" />
            <p className="text-sm font-medium text-muted-foreground">暂无投递记录</p>
            <p className="text-xs text-muted-foreground">
              发送测试请求或触发已订阅事件后，投递摘要将显示在此处
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {logs.map((item, idx) => {
              const rowKey = `${item.id || 'log'}-${item.attempt}-${item.timestamp}-${idx}`;
              const expanded = Boolean(expandedIds[rowKey]);
              const hasDetail = Boolean(item.responseSnippet || item.error || item.url);
              const channelLabel = channelLabelMap[item.channel] || item.channel || '标准通用';

              return (
                <div key={rowKey} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {item.success ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                      ) : (
                        <XCircle className="h-4 w-4 text-destructive shrink-0" />
                      )}
                      <Badge variant="outline" className="text-[11px] h-5 px-1.5 font-normal">
                        {channelLabel}
                      </Badge>
                      <code className="text-xs font-mono font-medium bg-muted px-1.5 py-0.5 rounded">
                        {item.event}
                      </code>
                      {item.isTest && (
                        <Badge variant="secondary" className="text-[11px] h-5 px-1.5">
                          测试
                        </Badge>
                      )}
                      <Badge
                        variant={item.success ? 'outline' : 'destructive'}
                        className="text-[11px] h-5 px-1.5 font-mono tabular-nums"
                      >
                        {item.statusCode ? `HTTP ${item.statusCode}` : '网络/校验失败'}
                      </Badge>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        第 {item.attempt}/{item.maxAttempts} 次 · {item.durationMs}ms
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(item.timestamp)}
                      </span>
                      {hasDetail && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-muted-foreground"
                          onClick={() => toggleExpand(rowKey)}
                        >
                          {expanded ? (
                            <>
                              收起
                              <ChevronDown className="ml-1 h-3.5 w-3.5" />
                            </>
                          ) : (
                            <>
                              详情
                              <ChevronRight className="ml-1 h-3.5 w-3.5" />
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </div>

                  {!expanded && item.error && (
                    <p className="mt-1.5 text-xs text-destructive truncate pl-6">
                      {item.error}
                    </p>
                  )}

                  {expanded && (
                    <div className="mt-2.5 ml-6 rounded-lg bg-muted/40 border border-border/60 p-3 space-y-2 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-muted-foreground shrink-0">Delivery ID:</span>
                          <code className="font-mono truncate">{item.id || '-'}</code>
                          {item.id && (
                            <CopyButton
                              value={item.id}
                              size="icon"
                              className="h-5 w-5"
                              iconSize="h-3 w-3"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-muted-foreground shrink-0">目标地址:</span>
                          <code className="font-mono truncate">{item.url || '-'}</code>
                        </div>
                      </div>
                      {item.error && (
                        <div>
                          <span className="text-muted-foreground">错误信息：</span>
                          <span className="text-destructive">{item.error}</span>
                        </div>
                      )}
                      {item.responseSnippet && (
                        <div className="space-y-1">
                          <span className="text-muted-foreground">响应片段：</span>
                          <pre className="p-2 rounded bg-background border border-border/60 font-mono text-[11px] whitespace-pre-wrap break-all max-h-36 overflow-auto">
                            {item.responseSnippet}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
