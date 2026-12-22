import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import Link from '@/components/common/Link';
import {
  Clock,
  CheckCircle2,
  XCircle,
  Ban,
  ShieldAlert,
  FileEdit,
  Sparkles,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export function ModerationStatusBadge({ status }) {
  switch (status) {
    case 'pending':
      return (
        <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800 text-xs">
          <Clock className="h-3 w-3 mr-1" />
          待审核
        </Badge>
      );
    case 'approved':
      return (
        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 text-xs">
          <CheckCircle2 className="h-3 w-3 mr-1" />
          已通过
        </Badge>
      );
    case 'rejected':
      return (
        <Badge className="bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-800 text-xs">
          <XCircle className="h-3 w-3 mr-1" />
          已驳回
        </Badge>
      );
    case 'cancelled':
      return (
        <Badge className="bg-muted text-muted-foreground border-border text-xs">
          <Ban className="h-3 w-3 mr-1" />
          已取消
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary" className="text-xs">
          {status}
        </Badge>
      );
  }
}

export function ModerationOperationBadge({ operation, mode }) {
  if (operation === 'edit' && mode === 'stage') {
    return (
      <Badge variant="outline" className="text-xs text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800">
        <FileEdit className="h-3 w-3 mr-1" />
        修改暂存
      </Badge>
    );
  }
  if (operation === 'resubmit') {
    return (
      <Badge variant="outline" className="text-xs text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800">
        <RotateCcw className="h-3 w-3 mr-1" />
        驳回重提
      </Badge>
    );
  }
  if (operation === 'edit') {
    return (
      <Badge variant="outline" className="text-xs">
        <FileEdit className="h-3 w-3 mr-1" />
        编辑
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-xs text-muted-foreground">
      <Sparkles className="h-3 w-3 mr-1" />
      新发布
    </Badge>
  );
}

export function ModerationTriggerBadge({ triggerSource }) {
  if (triggerSource === 'auto_screener') {
    return (
      <Badge
        variant="outline"
        className="text-xs bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 border-orange-200 dark:border-orange-800"
      >
        <ShieldAlert className="h-3 w-3 mr-1" />
        风控命中
      </Badge>
    );
  }
  return null;
}

export function ModerationLiveStatusBadge({ liveStatus }) {
  if (!liveStatus?.label || liveStatus.label === '正常') return null;
  const variantClass =
    liveStatus.variant === 'destructive'
      ? 'border-destructive/40 text-destructive bg-destructive/5'
      : liveStatus.variant === 'warning'
        ? 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30'
        : 'text-muted-foreground';

  return (
    <Badge variant="outline" className={cn('text-[11px] px-1.5 py-0', variantClass)}>
      {liveStatus.label}
    </Badge>
  );
}

/**
 * 风险信号高亮条（由自动预审器写入）
 */
export function RiskSignalsBanner({ riskSignals }) {
  if (!Array.isArray(riskSignals) || riskSignals.length === 0) return null;
  return (
    <div className="rounded-md border border-orange-200 dark:border-orange-900/60 bg-orange-50/70 dark:bg-orange-950/30 px-3 py-2 text-xs space-y-1">
      <div className="flex items-center gap-1.5 font-medium text-orange-800 dark:text-orange-300">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        <span>自动预审命中 {riskSignals.length} 项风险信号</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {riskSignals.map((sig, idx) => (
          <span
            key={`${sig.code || 'sig'}-${idx}`}
            className="inline-flex items-center gap-1 rounded bg-background/80 border border-orange-200/70 dark:border-orange-900 px-1.5 py-0.5 text-orange-900 dark:text-orange-200"
          >
            <span>{sig.label || sig.code}</span>
            {sig.detail && <span className="text-muted-foreground">({sig.detail})</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * 统一声明式快照 Diff 渲染（零业务硬编码，支持 text / image / fields 三种通用 Diff）
 */
export function DeclarativeDiffView({ diff, compact = false }) {
  if (!diff || typeof diff !== 'object') return null;

  if (diff.kind === 'image') {
    const imgSize = compact ? 'h-14 w-14' : 'h-24 w-24';
    return (
      <div className="flex items-center gap-4">
        <div className="text-center">
          <p className="text-xs text-muted-foreground mb-1">原图</p>
          {diff.before ? (
            <img
              src={diff.before}
              alt="原图"
              className={cn(imgSize, 'rounded-full object-cover border border-border')}
            />
          ) : (
            <div
              className={cn(
                imgSize,
                'rounded-full border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground'
              )}
            >
              无
            </div>
          )}
        </div>
        <span className="text-muted-foreground text-sm">→</span>
        <div className="text-center">
          <p className="text-xs text-muted-foreground mb-1">待审新图</p>
          {diff.after ? (
            <img
              src={diff.after}
              alt="待审新图"
              className={cn(imgSize, 'rounded-full object-cover border border-primary/50')}
            />
          ) : (
            <div
              className={cn(
                imgSize,
                'rounded-full border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground'
              )}
            >
              清空
            </div>
          )}
        </div>
      </div>
    );
  }

  if (diff.kind === 'fields' && diff.before && diff.after) {
    const keys = [...new Set([...Object.keys(diff.before), ...Object.keys(diff.after)])];
    const changedKeys = keys.filter((k) => diff.before[k] !== diff.after[k]);
    const displayKeys = changedKeys.length > 0 ? changedKeys : keys;

    return (
      <div className="space-y-2.5">
        {displayKeys.map((key) => (
          <div key={key} className="rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-1.5 text-sm">
            <div className="text-xs font-medium text-muted-foreground">{key}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="rounded border border-border/60 bg-background p-2">
                <div className="text-[11px] text-muted-foreground mb-0.5">原内容</div>
                <div
                  className={cn(
                    'text-xs text-muted-foreground whitespace-pre-wrap wrap-break-word',
                    compact ? 'line-clamp-3' : 'max-h-48 overflow-y-auto'
                  )}
                >
                  {diff.before[key] || '（空）'}
                </div>
              </div>
              <div className="rounded border border-primary/30 bg-primary/5 p-2">
                <div className="text-[11px] text-primary mb-0.5">待审新内容</div>
                <div
                  className={cn(
                    'text-xs text-foreground whitespace-pre-wrap wrap-break-word',
                    compact ? 'line-clamp-3' : 'max-h-48 overflow-y-auto'
                  )}
                >
                  {diff.after[key] || '（空）'}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // 默认 text diff
  return (
    <div className="space-y-1.5 text-sm">
      <div className="rounded border border-border/60 bg-muted/30 px-2.5 py-1.5">
        <span className="text-xs text-muted-foreground mr-1.5">原值：</span>
        <span
          className={cn(
            'text-muted-foreground line-through whitespace-pre-wrap wrap-break-word',
            compact && 'line-clamp-2'
          )}
        >
          {diff.before || '（空）'}
        </span>
      </div>
      <div className="rounded border border-primary/30 bg-primary/5 px-2.5 py-1.5">
        <span className="text-xs text-primary mr-1.5">新值：</span>
        <span
          className={cn(
            'font-medium text-foreground whitespace-pre-wrap wrap-break-word',
            compact && 'line-clamp-3'
          )}
        >
          {diff.after || '（空）'}
        </span>
      </div>
    </div>
  );
}

/**
 * 底座通用声明式快照预览组件（彻底零业务硬编码）
 */
export function ModerationSnapshotPreview({ item, full = false }) {
  const detail = item?.detail || {};
  const hasDiff = Boolean(detail.diff);
  const metaList = Array.isArray(detail.meta) ? detail.meta : [];
  const mediaList = Array.isArray(detail.media) ? detail.media : [];
  const canOpenLink = Boolean(detail.href && !item?.liveStatus?.isDeleted);

  return (
    <div className="space-y-2.5">
      {detail.title && (
        <div className="flex items-start justify-between gap-2">
          <h3 className={cn('font-semibold text-foreground wrap-break-word', full ? 'text-base' : 'text-sm')}>
            {detail.title}
          </h3>
        </div>
      )}

      {metaList.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {metaList.map((m, idx) => (
            <span
              key={`${m.label}-${idx}`}
              className="inline-flex items-center gap-1 rounded border border-border/60 bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground"
            >
              <span>{m.label}:</span>
              <span className="text-foreground font-medium">{m.value}</span>
            </span>
          ))}
        </div>
      )}

      {hasDiff ? (
        <DeclarativeDiffView diff={detail.diff} compact={!full} />
      ) : (
        (full ? detail.content || detail.excerpt : detail.excerpt || detail.content) && (
          <div
            className={cn(
              'text-sm text-foreground/90 whitespace-pre-wrap wrap-break-word',
              full
                ? 'rounded-md border border-border/70 bg-muted/20 p-3 max-h-72 overflow-y-auto'
                : 'text-muted-foreground line-clamp-3'
            )}
          >
            {full ? detail.content || detail.excerpt : detail.excerpt || detail.content}
          </div>
        )
      )}

      {!hasDiff && mediaList.length > 0 && (
        <div className="flex flex-wrap gap-3 pt-1">
          {mediaList.map((m, idx) => (
            <div key={`${m.url}-${idx}`} className="space-y-1">
              <img
                src={m.url}
                alt={m.label || '待审媒体'}
                className={cn(
                  'rounded-md border border-border object-cover',
                  full ? 'max-h-48 max-w-xs' : 'h-16 w-16'
                )}
              />
              {m.label && <p className="text-[11px] text-muted-foreground">{m.label}</p>}
            </div>
          ))}
        </div>
      )}

      <RiskSignalsBanner riskSignals={item?.riskSignals} />

      {canOpenLink && (
        <div>
          <Link
            href={detail.href}
            target="_blank"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <span>{detail.hrefLabel || '查看源内容'}</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}

/**
 * 复用的驳回原因预设 + 自定义说明表单块（单条驳回、批量驳回、详情弹窗共用，行为一致）
 */
export function RejectReasonFields({
  presets = [],
  category,
  reason,
  onCategoryChange,
  onReasonChange,
  disabled = false,
  placeholder = '填写具体驳回原因（选填），将记录在审核历史中并通知提交者...',
  showLabels = false,
}) {
  const handleSelectPreset = (preset) => {
    onCategoryChange(preset.key);
    if (preset.defaultReason) {
      onReasonChange(preset.defaultReason);
    } else if (preset.key === 'other') {
      onReasonChange('');
    }
  };

  return (
    <div className="space-y-3">
      {presets.length > 0 && (
        <div className="space-y-1.5">
          {showLabels && <Label className="text-xs">快捷驳回原因（可选）</Label>}
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset.key}
                type="button"
                disabled={disabled}
                onClick={() => handleSelectPreset(preset)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                  category === preset.key
                    ? 'border-destructive bg-destructive text-destructive-foreground'
                    : 'border-border bg-background text-foreground hover:bg-accent'
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        {showLabels && <Label className="text-xs">驳回说明（选填，将通知提交者）</Label>}
        <Textarea
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
          placeholder={placeholder}
          rows={3}
          maxLength={500}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
