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
import { DURATION_PRESETS } from '@/lib/commerce';

/**
 * 管理员手动发放商城物品弹窗（仅头像框与勋章）
 */
export function ShopGrantDialog({ open, onOpenChange, item, onGranted }) {
  const [selectedUser, setSelectedUser] = useState(null);
  const [isPermanent, setIsPermanent] = useState(true);
  const [durationDays, setDurationDays] = useState('30');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !item) return;
    setSelectedUser(null);
    const hasDefaultDuration = item.durationDays && Number(item.durationDays) > 0;
    setIsPermanent(!hasDefaultDuration);
    setDurationDays(hasDefaultDuration ? String(item.durationDays) : '30');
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

    setSubmitting(true);
    try {
      const res = await shopApi.admin.grantItem(item.id, {
        userId: selectedUser.id,
        durationDays: parsedDays,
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
      description={item ? `向指定用户免费发放「${item.name}」（下架/非卖品亦可直接发放）` : ''}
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
