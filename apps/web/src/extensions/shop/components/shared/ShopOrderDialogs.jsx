'use client';

import { Loader2 } from 'lucide-react';
import { FormDialog } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import CopyButton from '@/components/common/CopyButton';
import Time from '@/components/common/Time';
import { FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';

export const FORM_FIELD_LABELS = {
  recipientName: '收件人',
  phone: '联系电话',
  address: '收货地址',
  contact: '联系方式',
  account: '领奖账号',
  remark: '备注',
};

export function formatBuyerFormForCopy(buyerFormData) {
  if (!buyerFormData || typeof buyerFormData !== 'object') return '';
  return Object.entries(buyerFormData)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .map(([k, v]) => `${FORM_FIELD_LABELS[k] || k}: ${v}`)
    .join('\n');
}

/**
 * 卡密 / 订单交付物查看对话框
 */
export function ShopDeliverablesDialog({ open, onOpenChange, loading, data }) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="订单卡密 / 凭证"
      description={
        data ? `订单号：${data.orderNo} · ${data.itemName}` : '正在获取订单凭证...'
      }
      footer={
        <div className="flex justify-end gap-2 p-6 pt-2">
          {data?.deliverables?.length > 1 && (
            <CopyButton
              value={data.deliverables
                .map((d) => (d.secret ? `${d.code} | ${d.secret}` : d.code))
                .join('\n')}
              variant="outline"
              size="sm"
            >
              {({ copied }) => (copied ? '已复制全部' : '一键复制全部')}
            </CopyButton>
          )}
          <Button size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-8 text-muted-foreground gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在获取凭证...
        </div>
      ) : data?.deliverables?.length > 0 ? (
        <div className="space-y-3 py-1">
          {data.usageGuide && (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground whitespace-pre-wrap">
              <div className="font-medium text-foreground mb-1">使用说明</div>
              {data.usageGuide}
            </div>
          )}

          <div className="space-y-2">
            {data.deliverables.map((d, idx) => (
              <div
                key={d.id || idx}
                className="rounded-lg border border-border bg-card p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold break-all select-all">
                    {d.code}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {d.status === 'revoked' && (
                      <Badge variant="secondary" className="text-[10px]">
                        已作废
                      </Badge>
                    )}
                    <CopyButton value={d.code} variant="outline" size="sm" className="h-7 px-2 text-xs">
                      {({ copied }) => (copied ? '已复制' : '复制')}
                    </CopyButton>
                  </div>
                </div>
                {d.secret && (
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-mono break-all">附加信息：{d.secret}</span>
                    <CopyButton value={d.secret} variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]">
                      {({ copied }) => (copied ? '已复制' : '复制')}
                    </CopyButton>
                  </div>
                )}
                {d.expiresAt && (
                  <div className="text-[11px] text-muted-foreground">
                    有效期至：<Time date={d.expiresAt} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-center py-6 text-sm text-muted-foreground">
          暂无可展示的卡密凭证
        </div>
      )}
    </FormDialog>
  );
}

/**
 * 订单履约/收货详情对话框
 */
export function ShopOrderDetailDialog({ order, onClose }) {
  return (
    <FormDialog
      open={!!order}
      onOpenChange={(open) => !open && onClose()}
      title="订单履约详情"
      description={order ? `订单号：${order.orderNo} · ${order.itemName}` : ''}
      footer={
        <div className="flex justify-end gap-2 p-6 pt-2">
          {order?.buyerFormData && (
            <CopyButton
              value={formatBuyerFormForCopy(order.buyerFormData)}
              variant="outline"
              size="sm"
            >
              {({ copied }) => (copied ? '已复制收货信息' : '复制收货信息')}
            </CopyButton>
          )}
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      {order && (
        <div className="space-y-4 py-1 text-sm">
          {order.fulfillmentReceipt?.needsManualReview && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 space-y-1">
              <div className="font-medium">自动履约异常（需人工复核）</div>
              <div>{order.fulfillmentReceipt.fulfillErrorMessage || '请联系管理员人工补发或原路退款'}</div>
            </div>
          )}

          {order.buyerFormData && (
            <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
              <div className="text-xs font-medium text-muted-foreground">收货 / 领奖信息</div>
              {Object.entries(order.buyerFormData).map(([key, val]) => (
                <div key={key} className="flex justify-between gap-4 text-xs">
                  <span className="text-muted-foreground shrink-0">
                    {FORM_FIELD_LABELS[key] || key}
                  </span>
                  <span className="text-right break-all font-medium">{String(val)}</span>
                </div>
              ))}
            </div>
          )}

          {order.shippingInfo && (
            <div className="rounded-lg border border-border bg-card p-3 space-y-2">
              <div className="text-xs font-medium text-muted-foreground">发货 / 履约回执</div>
              {order.shippingInfo.carrier && (
                <div className="flex justify-between gap-4 text-xs">
                  <span className="text-muted-foreground">快递 / 渠道</span>
                  <span className="font-medium">{order.shippingInfo.carrier}</span>
                </div>
              )}
              {order.shippingInfo.trackingNo && (
                <div className="flex justify-between gap-4 text-xs">
                  <span className="text-muted-foreground">物流单号</span>
                  <span className="font-mono font-medium">{order.shippingInfo.trackingNo}</span>
                </div>
              )}
              {order.shippingInfo.remark && (
                <div className="flex justify-between gap-4 text-xs">
                  <span className="text-muted-foreground">发货备注</span>
                  <span className="text-right break-all">{order.shippingInfo.remark}</span>
                </div>
              )}
            </div>
          )}

          {!order.shippingInfo &&
            !order.fulfillmentReceipt?.needsManualReview &&
            order.fulfillmentMode === FULFILLMENT_MODES.ASYNC_MANUAL &&
            order.status === 'awaiting_fulfillment' && (
              <div className="text-xs text-muted-foreground text-center py-2">
                商家正在安排发货/发奖，请耐心等待。
              </div>
            )}
        </div>
      )}
    </FormDialog>
  );
}

/**
 * 管理员发货 / 修改物流对话框
 */
export function ShopOrderShipDialog({
  target,
  onClose,
  carrier,
  onCarrierChange,
  trackingNo,
  onTrackingNoChange,
  remark,
  onRemarkChange,
  loading,
  onSubmit,
}) {
  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={target?.status === 'shipped' ? '修改物流/履约信息' : '订单发货 / 人工履约'}
      description={
        target ? `订单 ${target.orderNo}（${target.itemName} ×${target.quantity}）` : ''
      }
      submitText={target?.status === 'shipped' ? '保存修改' : '确认发货'}
      loading={loading}
      onSubmit={onSubmit}
    >
      <div className="space-y-4 py-2">
        {target?.buyerFormData && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">买家填写信息</span>
              <CopyButton
                value={formatBuyerFormForCopy(target.buyerFormData)}
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
              >
                {({ copied }) => (copied ? '已复制' : '一键复制')}
              </CopyButton>
            </div>
            {Object.entries(target.buyerFormData).map(([key, val]) => (
              <div key={key} className="text-xs flex gap-2">
                <span className="text-muted-foreground shrink-0">
                  {FORM_FIELD_LABELS[key] || key}:
                </span>
                <span className="break-all">{String(val)}</span>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="shipCarrier">快递公司 / 发放渠道</Label>
            <Input
              id="shipCarrier"
              value={carrier}
              onChange={(e) => onCarrierChange(e.target.value)}
              placeholder="如：顺丰速运 / 站内发放"
              maxLength={60}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shipTrackingNo">物流单号 / 凭证号</Label>
            <Input
              id="shipTrackingNo"
              value={trackingNo}
              onChange={(e) => onTrackingNoChange(e.target.value)}
              placeholder="如：SF1234567890"
              maxLength={100}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="shipRemark">发货/发奖备注</Label>
          <Textarea
            id="shipRemark"
            value={remark}
            onChange={(e) => onRemarkChange(e.target.value)}
            placeholder="选填：如发奖说明、注意事项等"
            rows={2}
            maxLength={300}
            className="resize-none"
          />
        </div>
      </div>
    </FormDialog>
  );
}

/**
 * 管理员余额订单退款对话框
 */
export function ShopOrderRefundDialog({
  target,
  onClose,
  reason,
  onReasonChange,
  force,
  onForceChange,
  loading,
  onSubmit,
}) {
  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title="商城订单退款"
      description={
        target
          ? `确认对订单 ${target.orderNo}（${target.itemName}）执行退款吗？将冲正账本扣款流水并按商品履约状态处理道具回收与库存归还。`
          : ''
      }
      submitText="确认退款"
      loading={loading}
      onSubmit={onSubmit}
    >
      <div className="space-y-4 py-2">
        <div className="space-y-2">
          <Label htmlFor="shopRefundReason">退款原因</Label>
          <Input
            id="shopRefundReason"
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="例如：用户误购申请退回"
          />
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
          <div className="space-y-0.5">
            <Label htmlFor="shopRefundForce" className="text-xs font-medium cursor-pointer">
              强制退款（跳过已使用消耗品/已看卡密校验）
            </Label>
            <p className="text-[11px] text-muted-foreground">
              仅当道具已被消费或卡密已被查看但仍需破例退还余额时勾选
            </p>
          </div>
          <Switch
            id="shopRefundForce"
            checked={force}
            onCheckedChange={onForceChange}
          />
        </div>
      </div>
    </FormDialog>
  );
}
