'use client';

import { useMemo } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SettingItem, SettingSection } from '@/components/common/SettingLayout';
import { cn } from '@/lib/utils';

export function WebhookEventPicker({
  loadingMeta,
  eventGroups,
  registeredEventSet,
  events,
  onToggleEvent,
  onToggleGroupEvents,
  onRemoveStaleEvents,
}) {
  const staleEvents = useMemo(() => {
    if (!registeredEventSet) return [];
    return events.filter((ev) => !registeredEventSet.has(ev));
  }, [events, registeredEventSet]);

  const totalRegisteredCount = useMemo(
    () => eventGroups.reduce((sum, g) => sum + (g.events?.length || 0), 0),
    [eventGroups]
  );

  const selectedRegisteredCount = useMemo(() => {
    if (!registeredEventSet) return events.length;
    return events.filter((ev) => registeredEventSet.has(ev)).length;
  }, [events, registeredEventSet]);
  return (
    <SettingSection
      title="订阅事件"
      description={
        loadingMeta
          ? '正在加载当前已启用模块与扩展的事件目录...'
          : `已选择 ${selectedRegisteredCount} / ${totalRegisteredCount} 个事件（按当前已启用模块与扩展动态聚合）`
      }
    >
      <SettingItem layout="vertical">
        {loadingMeta ? (
          <div className="py-6 flex items-center justify-center text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            加载事件目录中...
          </div>
        ) : eventGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">暂无可订阅的 Webhook 事件</p>
        ) : (
          <div className="space-y-4">
            {staleEvents.length > 0 && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs">
                    检测到 {staleEvents.length} 个已订阅事件当前未注册（对应扩展可能已停用或事件已移除）：
                    <code className="ml-1 font-mono">{staleEvents.join(', ')}</code>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={onRemoveStaleEvents}
                  >
                    移除失效事件
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {eventGroups.map((group) => {
              const groupEvents = group.events || [];
              const selectedInGroup = groupEvents.filter((item) =>
                events.includes(item.event)
              ).length;
              const allSelected =
                groupEvents.length > 0 && selectedInGroup === groupEvents.length;

              return (
                <div
                  key={group.key}
                  className="rounded-lg border border-border/70 bg-muted/20 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{group.label}</span>
                      <Badge variant="secondary" className="text-[11px] h-5 px-1.5 tabular-nums">
                        {selectedInGroup}/{groupEvents.length}
                      </Badge>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground"
                      onClick={() => onToggleGroupEvents(groupEvents)}
                    >
                      {allSelected ? '取消全选' : '全选本组'}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {groupEvents.map((item) => {
                      const checked = events.includes(item.event);
                      return (
                        <label
                          key={item.event}
                          htmlFor={`webhook-event-${item.event}`}
                          className={cn(
                            'flex items-start gap-2.5 rounded-md border p-2.5 cursor-pointer transition-colors',
                            checked
                              ? 'border-primary/40 bg-primary/5'
                              : 'border-border/60 bg-background hover:bg-muted/40'
                          )}
                        >
                          <Checkbox
                            id={`webhook-event-${item.event}`}
                            checked={checked}
                            onCheckedChange={() => onToggleEvent(item.event)}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium leading-none">
                                {item.label}
                              </span>
                              <code className="text-[11px] font-mono text-muted-foreground bg-muted px-1 py-0.5 rounded">
                                {item.event}
                              </code>
                            </div>
                            {item.description && (
                              <p className="text-xs text-muted-foreground leading-snug">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingItem>
    </SettingSection>
  );
}
