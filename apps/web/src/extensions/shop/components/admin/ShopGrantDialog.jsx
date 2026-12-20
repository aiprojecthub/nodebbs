'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { FormDialog } from '@/components/common/FormDialog';
import { UserSearchSelect } from '@/components/common/UserSearchSelect';
import { shopApi } from '@/extensions/shop/api';

const DURATION_PRESETS = [
  { label: '7 天', days: 7 },
  { label: '30 天', days: 30 },
  { label: '90 天', days: 90 },
  { label: '365 天', days: 365 },
];

/**
 * 管理员手动发放商城物品弹窗（支持下架/非卖品头像框、勋章及背包道具）
 */
export function ShopGrantDialog({ open, onOpenChange, item, onGranted }) {
  const [selectedUser, setSelectedUser] = useState(null);
  const [isPermanent, setIsPermanent] = useState(true);
  const [durationDays, setDurationDays] = useState('30');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isConsumable = (item?.consumeType || 'non_consumable') === 'consumable';

  useEffect(() => {
    if (!open || !item) return;
    setSelectedUser(null);
    const hasDefaultDuration = item.durationDays && Number(item.durationDays) > 0;
    setIsPermanent(!hasDefaultDuration);
    setDurationDays(hasDefaultDuration ? String(item.durationDays) : '30');
    setQuantity('1');
    setReason('');
  }, [open, item]);

  const handleSubmit = async () => {
    if (!item || !selectedUser?.id) {
      toast.error('请先选择目标用户');
      return;
    }

    let parsedDays = null;
    if (!isPermanent) {
      const numDays = Number(durationDays);
      if (!durationDays.trim() || !Number.isInteger(numDays) || numDays <= 0) {
        toast.error('请填写有效的正整数天数');
        return;
      }
      parsedDays = numDays;
    }

    let parsedQuantity = 1;
    if (isConsumable) {
      const numQty = Number(quantity);
      if (!quantity.trim() || !Number.isInteger(numQty) || numQty < 1 || numQty > 99) {
        toast.error('发放数量必须为 1 到 99 的整数');
        return;
      }
      parsedQuantity = numQty;
    }

    setSubmitting(true);
    try {
      const res = await shopApi.admin.grantItem(item.id, {
        userId: selectedUser.id,
        durationDays: parsedDays,
        quantity: parsedQuantity,
        reason: reason.trim(),
      });
      toast.success(res.message || '发放成功');
      onOpenChange(false);
      onGranted?.();
    } catch (error) {
      toast.error(error.message || '发放失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="手动发放物品"
      description={
        item
          ? `向指定用户免费发放「${item.name}」（下架/非卖品亦可直接发放）`
          : ''
      }
      submitText="确认发放"
      loading={submitting}
      disabled={!selectedUser?.id}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-1">
        <UserSearchSelect
          mode="admin"
          value={selectedUser}
          onChange={setSelectedUser}
          label="目标用户 *"
        />

        {isConsumable && (
          <div className="space-y-1.5">
            <Label htmlFor="grantQuantity">发放数量（1-99）</Label>
            <Input
              id="grantQuantity"
              type="number"
              min="1"
              max="99"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-32 h-8 text-sm tabular-nums"
            />
          </div>
        )}

        <div className="space-y-2.5 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="grantPermanent" className="text-sm font-medium cursor-pointer">
                永久有效
              </Label>
              <p className="text-xs text-muted-foreground">
                关闭后可指定有限生效天数（如活动体验框 30 天）
              </p>
            </div>
            <Switch
              id="grantPermanent"
              checked={isPermanent}
              onCheckedChange={setIsPermanent}
            />
          </div>

          {!isPermanent && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap gap-1.5">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.days}
                    type="button"
                    onClick={() => setDurationDays(String(p.days))}
                    className={cn(
                      'px-2.5 py-1 rounded border text-xs cursor-pointer transition-colors',
                      String(p.days) === String(durationDays)
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="1"
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value)}
                  className="w-32 h-8 text-sm tabular-nums"
                />
                <span className="text-xs text-muted-foreground">天（若用户已有未过期记录则自动顺延）</span>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="grantReason">发放原因（选填，将记录于订单与通知）</Label>
          <Input
            id="grantReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：周年活动获奖奖励"
            maxLength={200}
          />
        </div>
      </div>
    </FormDialog>
  );
}
