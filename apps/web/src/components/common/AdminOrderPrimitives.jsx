'use client';

import { RefreshCw, Search } from 'lucide-react';
import Link from '@/components/common/Link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * 通用订单列表筛选工具栏（管理后台与用户端共用，消除各业务订单表重复筛选/搜索表单）
 */
export function OrderListToolbar({
  statusValue,
  onStatusChange,
  statusOptions = [],
  showAdminFilters = false,
  channelValue = 'all',
  onChannelChange,
  channelOptions = [],
  keywordInput = '',
  onKeywordInputChange,
  activeKeyword = '',
  onSearchSubmit,
  onSearchClear,
  searchPlaceholder = '搜索单号',
  onRefresh,
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={statusValue} onValueChange={onStatusChange}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="订单状态" />
          </SelectTrigger>
          <SelectContent>
            {statusOptions.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {showAdminFilters && (
          <>
            {channelOptions.length > 0 && (
              <Select value={channelValue} onValueChange={onChannelChange}>
                <SelectTrigger className="w-36">
                  <SelectValue placeholder="支付方式" />
                </SelectTrigger>
                <SelectContent>
                  {channelOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                onSearchSubmit?.();
              }}
            >
              <Input
                value={keywordInput}
                onChange={(e) => onKeywordInputChange?.(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-56"
              />
              <Button type="submit" variant="outline" size="sm" className="gap-1">
                <Search className="h-3.5 w-3.5" />
                搜索
              </Button>
              {activeKeyword && (
                <Button type="button" variant="ghost" size="sm" onClick={onSearchClear}>
                  清空
                </Button>
              )}
            </form>
          </>
        )}
      </div>

      <Button variant="outline" size="sm" onClick={onRefresh}>
        <RefreshCw className="h-3.5 w-3.5 mr-1" />
        刷新
      </Button>
    </div>
  );
}

/**
 * 业务订单号 + 关联支付单/资金流水单号展示单元（仅在目标扩展已启用且处于管理后台时渲染深链）
 */
export function OrderLinkedNumbers({
  orderNo,
  paymentOrderNo = null,
  paymentHref = null,
  ledgerTransactionId = null,
  ledgerHref = null,
  ledgerFallbackLabel = null,
  ledgerFallbackHref = null,
}) {
  return (
    <div className="space-y-0.5">
      <div className="font-mono text-xs">{orderNo}</div>
      {paymentOrderNo && (
        <div className="font-mono text-[11px] text-muted-foreground">
          支付单:{' '}
          {paymentHref ? (
            <Link href={paymentHref} className="text-primary hover:underline">
              {paymentOrderNo}
            </Link>
          ) : (
            paymentOrderNo
          )}
        </div>
      )}
      {ledgerTransactionId ? (
        <div className="font-mono text-[11px] text-muted-foreground">
          流水:{' '}
          {ledgerHref ? (
            <Link href={ledgerHref} className="text-primary hover:underline">
              #{ledgerTransactionId}
            </Link>
          ) : (
            `#${ledgerTransactionId}`
          )}
        </div>
      ) : (
        ledgerFallbackHref &&
        ledgerFallbackLabel && (
          <div className="text-[11px]">
            <Link href={ledgerFallbackHref} className="text-primary hover:underline">
              {ledgerFallbackLabel}
            </Link>
          </div>
        )
      )}
    </div>
  );
}

/**
 * 外部法币订单原路退款提示卡片（供商城/会员退款弹窗共用）
 */
export function ExternalRefundNotice({
  paymentOrderNo = null,
  paymentHref = null,
  description,
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground space-y-1">
      <div>{description}</div>
      {paymentOrderNo && (
        <div>
          关联支付单：
          {paymentHref ? (
            <Link href={paymentHref} className="font-mono text-primary hover:underline">
              {paymentOrderNo}
            </Link>
          ) : (
            <span className="font-mono">{paymentOrderNo}</span>
          )}
        </div>
      )}
    </div>
  );
}
