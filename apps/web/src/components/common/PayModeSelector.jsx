'use client';

import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { PAY_MODES } from '@/lib/commerce';

/**
 * 通用结算定价模式分段选择器（供商城商品表单与会员周期套餐表单共享）
 * 自动按 ledger / payment 扩展启停状态屏蔽不可用渠道，防止管理员配出不可支付的选项。
 */
export function PayModeSelector({
  value,
  onChange,
  hasLedger = true,
  hasPayment = true,
  label = '支持的支付方式',
  className = '',
}) {
  const options = PAY_MODES.filter((mode) => {
    if (mode.value === 'ledger') return hasLedger;
    if (mode.value === 'fiat') return hasPayment;
    return hasLedger && hasPayment;
  });

  if (options.length === 0) return null;

  return (
    <div className={cn('space-y-1.5', className)}>
      {label && <Label>{label}</Label>}
      <div
        className={cn(
          'grid gap-2',
          options.length === 1
            ? 'grid-cols-1'
            : options.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-3'
        )}
      >
        {options.map((mode) => (
          <button
            key={mode.value}
            type="button"
            onClick={() => onChange(mode.value)}
            className={cn(
              'rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
              value === mode.value
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border hover:bg-muted/50 text-muted-foreground'
            )}
          >
            {mode.label}
          </button>
        ))}
      </div>
    </div>
  );
}
