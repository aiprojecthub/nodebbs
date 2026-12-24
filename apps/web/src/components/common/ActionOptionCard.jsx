'use client';

import { cn } from '@/lib/utils';

/**
 * 复用的治理处置动作选项卡片（供内容审核与举报处置弹窗共用）
 */
export function ActionOptionCard({
  label,
  description,
  selected,
  destructive,
  disabled,
  onClick,
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'text-left rounded-md border p-2.5 transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
        selected
          ? destructive
            ? 'border-destructive bg-destructive/10'
            : 'border-primary bg-primary/5'
          : 'border-border bg-background hover:bg-accent/50'
      )}
    >
      <div className={cn('text-xs font-medium', destructive && 'text-destructive')}>
        {label}
      </div>
      {description && (
        <div className="text-[11px] text-muted-foreground mt-0.5">{description}</div>
      )}
    </button>
  );
}
