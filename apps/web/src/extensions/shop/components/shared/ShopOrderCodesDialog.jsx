'use client';

import { FormDialog } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import CopyButton from '@/components/common/CopyButton';
import { cn } from '@/lib/utils';
import {
  parseJsonObject,
  getUsageGuideFromSnapshot,
  formatCodesForCopy,
} from '@/extensions/shop/utils/orderHelpers';

/**
 * 共享卡密与使用说明渲染区块（独立卡密弹窗与统一订单详情弹窗共用）
 */
export function OrderCodesSection({ codes, usageGuide, compact = false }) {
  if (!codes.length) {
    return (
      <div className="text-center py-6 text-sm text-muted-foreground">
        暂无可展示的卡密凭证
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {usageGuide && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground whitespace-pre-wrap">
          <div className="font-medium text-foreground mb-1">使用说明</div>
          {usageGuide}
        </div>
      )}

      <div className="space-y-2">
        {codes.map((d, idx) => (
          <div
            key={`${d.code}-${idx}`}
            className="rounded-lg border border-border bg-card p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  'font-mono font-semibold break-all select-all',
                  compact ? 'text-xs' : 'text-sm',
                )}
              >
                {d.code}
              </span>
              <CopyButton value={d.code} variant="outline" size="sm" className="h-7 px-2 text-xs shrink-0">
                {({ copied }) => (copied ? '已复制' : '复制')}
              </CopyButton>
            </div>
            {d.secret && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono break-all">附加信息：{d.secret}</span>
                <CopyButton value={d.secret} variant="ghost" size="sm" className="h-6 px-1.5 text-[11px] shrink-0">
                  {({ copied }) => (copied ? '已复制' : '复制')}
                </CopyButton>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 订单卡密直接展示对话框（零额外请求，直接读取订单内已发放的卡密列表）
 */
export function ShopOrderCodesDialog({ order, onClose }) {
  const codes = Array.isArray(order?.codes) ? order.codes : [];
  const snapshot = parseJsonObject(order?.itemSnapshot);
  const usageGuide = getUsageGuideFromSnapshot(snapshot);

  return (
    <FormDialog
      open={!!order}
      onOpenChange={(open) => !open && onClose()}
      title="订单卡密 / 凭证"
      description={order ? `订单号：${order.orderNo} · ${order.itemName}` : ''}
      footer={
        <div className="flex justify-end gap-2 p-6 pt-2">
          {codes.length > 1 && (
            <CopyButton
              value={formatCodesForCopy(codes)}
              variant="outline"
              size="sm"
            >
              {({ copied }) => (copied ? '已复制全部' : '一键复制全部')}
            </CopyButton>
          )}
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="py-1">
        <OrderCodesSection codes={codes} usageGuide={usageGuide} />
      </div>
    </FormDialog>
  );
}
