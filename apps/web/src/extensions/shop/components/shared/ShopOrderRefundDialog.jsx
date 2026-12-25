'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { ExternalRefundNotice } from '@/components/common/AdminOrderPrimitives';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { isExtensionEnabled } from '@/extensions';
import { buildAdminPaymentOrderHref } from '@/lib/commerce';
import { shopApi } from '@/extensions/shop/api';
import { FULFILLMENT_MODES } from '@/extensions/shop/utils/itemTypes';
import {
  ORDER_STATUSES,
  PAYMENT_CHANNELS,
  formatOrderAmount,
  parseJsonObject,
} from '@/extensions/shop/utils/orderHelpers';

/**
 * 管理员商城订单退款对话框（内部自治管理退款原因/回库开关与提交流程）
 */
export function ShopOrderRefundDialog({ target, onClose, onSuccess }) {
  const router = useRouter();
  const paymentEnabled = isExtensionEnabled('payment');
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isCodeDelivery = target?.fulfillmentMode === FULFILLMENT_MODES.CODE_DELIVERY;
  const isAwaitingFulfillment = target?.status === ORDER_STATUSES.AWAITING_FULFILLMENT;
  const snapshot = parseJsonObject(target?.itemSnapshot);
  const isUnlimitedStock = !isCodeDelivery && snapshot.stock === null;
  const showRestockToggle = isCodeDelivery || !isUnlimitedStock;

  useEffect(() => {
    if (!target) return;
    setReason('');
    setRestock(target.status === ORDER_STATUSES.AWAITING_FULFILLMENT);
  }, [target]);

  const isExternal = target?.paymentChannel === PAYMENT_CHANNELS.EXTERNAL_PAYMENT;
  const totalAmount = target ? (target.settledTotalAmount ?? target.totalAmount ?? 0) : 0;

  const handleSubmit = async () => {
    if (!target) return;
    setSubmitting(true);
    try {
      const res = await shopApi.admin.refundOrder(target.orderNo, {
        reason: reason.trim() || '管理员商城退款',
        restock: isAwaitingFulfillment ? true : restock,
      });
      if (res?.alreadyRefunded) {
        toast.info('该订单已完成退款');
      } else if (res?.asyncPending) {
        toast.success(
          '已向支付渠道提交原路退款申请，渠道完成后将自动回收商品权益',
          paymentEnabled && res?.paymentOrderNo
            ? {
                action: {
                  label: '查看支付单',
                  onClick: () =>
                    router.push(buildAdminPaymentOrderHref({ keyword: res.paymentOrderNo })),
                },
              }
            : undefined
        );
      } else if (isExternal) {
        toast.success('原路退款成功，已自动处理权益回收');
      } else {
        toast.success('退款成功，已冲正资金流水并处理权益回收');
      }
      onClose?.();
      onSuccess?.();
    } catch (error) {
      toast.error(error.message || '退款失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={isExternal ? '商城订单原路退款' : '商城订单退款'}
      description={
        target
          ? isExternal
            ? `确认对订单 ${target.orderNo}（${target.itemName}）向原支付渠道全额退回 ${formatOrderAmount(totalAmount, target)} 吗？退款完成后将自动回收已发放权益。`
            : `确认对订单 ${target.orderNo}（${target.itemName}）执行退款吗？将冲正资金流水并回收已发放权益。`
          : ''
      }
      submitText={isExternal ? '确认原路退款' : '确认退款'}
      loading={submitting}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-2">
        {isExternal && (
          <ExternalRefundNotice
            paymentOrderNo={target?.paymentOrderNo}
            paymentHref={
              paymentEnabled && target?.paymentOrderNo
                ? buildAdminPaymentOrderHref({ keyword: target.paymentOrderNo })
                : null
            }
            description="外部支付退款将调用微信/支付宝原路全额退回（不支持部分退款）。微信渠道可能异步到账，完成后自动更新本单状态并回滚权益。"
          />
        )}
        <div className="space-y-2">
          <Label htmlFor="shopRefundReason">退款原因</Label>
          <Input
            id="shopRefundReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：用户误购申请退回"
          />
        </div>
        {showRestockToggle && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="shopRefundRestock" className="text-xs font-medium cursor-pointer">
                  {isCodeDelivery ? '将已发卡密重新放回可用池（高风险）' : '退回商品库存'}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {isAwaitingFulfillment
                    ? '待发货订单退款将自动回补商品库存。'
                    : isCodeDelivery
                      ? '默认将已发卡密作废禁用并隐藏原订单明文；仅在确认卡密未被使用时才可开启重新上架。'
                      : '开启后将恢复本笔订单扣减的商品库存。'}
                </p>
              </div>
              <Switch
                id="shopRefundRestock"
                checked={isAwaitingFulfillment ? true : restock}
                disabled={isAwaitingFulfillment}
                onCheckedChange={setRestock}
              />
            </div>

            {isCodeDelivery && restock && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  高风险警示：原买家在退款前可能已经复制或截图该卡密。开启重新上架后该卡密将再次售卖给其他用户，请务必先核实原卡密在外部系统未被核销！
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </FormDialog>
  );
}
