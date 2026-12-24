'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { shopApi } from '@/extensions/shop/api';
import { OrderBuyerFormSection } from '@/extensions/shop/components/shared/ShopOrderDetailDialog';

/**
 * 管理员发货 / 修改物流对话框（内部自治管理表单草稿与提交流程，发货即完成订单）
 */
export function ShopOrderShipDialog({ target, onClose, onSuccess }) {
  const [carrier, setCarrier] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!target) return;
    setCarrier(target.shippingInfo?.carrier || '');
    setTrackingNo(target.shippingInfo?.trackingNo || '');
    setRemark(target.shippingInfo?.remark || '');
  }, [target]);

  const isEditing = Boolean(target?.shippedAt);

  const handleSubmit = async () => {
    if (!target) return;
    if (!carrier.trim() && !trackingNo.trim() && !remark.trim()) {
      toast.error('请至少填写快递公司、物流单号或发奖备注之一');
      return;
    }
    setSubmitting(true);
    try {
      const res = await shopApi.admin.shipOrder(target.orderNo, {
        carrier: carrier.trim(),
        trackingNo: trackingNo.trim(),
        remark: remark.trim(),
      });
      toast.success(res.message || '发货成功');
      onClose?.();
      onSuccess?.();
    } catch (error) {
      toast.error(error.message || '发货失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={isEditing ? '修改物流/履约信息' : '订单发货 / 人工履约'}
      description={
        target ? `订单 ${target.orderNo}（${target.itemName} ×${target.quantity}）` : ''
      }
      submitText={isEditing ? '保存修改' : '确认发货并完成'}
      loading={submitting}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-2">
        <OrderBuyerFormSection
          buyerFormData={target?.buyerFormData}
          title="买家填写信息"
          compact
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="shipCarrier">快递公司 / 发放渠道</Label>
            <Input
              id="shipCarrier"
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              placeholder="如：顺丰速运 / 站内发放"
              maxLength={60}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shipTrackingNo">物流单号 / 凭证号</Label>
            <Input
              id="shipTrackingNo"
              value={trackingNo}
              onChange={(e) => setTrackingNo(e.target.value)}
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
            onChange={(e) => setRemark(e.target.value)}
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
