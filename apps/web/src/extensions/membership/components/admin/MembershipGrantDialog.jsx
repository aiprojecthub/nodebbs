'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { UserSearchSelect } from '@/components/common/UserSearchSelect';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { membershipApi } from '@/extensions/membership/api';
import { DURATION_PRESETS } from '@/lib/commerce';
import { cn } from '@/lib/utils';

/**
 * 管理员手动授予会员弹窗（与商城 ShopGrantDialog 对齐快捷天数预设）
 */
export function MembershipGrantDialog({ open, onOpenChange, plans = [], onGranted }) {
  const [selectedUser, setSelectedUser] = useState(null);
  const [planId, setPlanId] = useState('');
  const [isLifetime, setIsLifetime] = useState(false);
  const [durationDays, setDurationDays] = useState('30');
  const [reason, setReason] = useState('');
  const [granting, setGranting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedUser(null);
    const defaultPlan = plans.find((p) => p.isActive !== false) || plans[0];
    setPlanId(defaultPlan?.id ? String(defaultPlan.id) : '');
    setIsLifetime(false);
    setDurationDays('30');
    setReason('');
  }, [open, plans]);

  const handleSubmit = async () => {
    if (!selectedUser?.id || !planId) {
      toast.error('请选择目标用户与会员等级');
      return;
    }
    let parsedDays = null;
    if (!isLifetime) {
      const n = Number(durationDays);
      if (!Number.isInteger(n) || n <= 0) {
        toast.error('授予天数必须为正整数');
        return;
      }
      parsedDays = n;
    }

    setGranting(true);
    try {
      await membershipApi.admin.grant({
        userId: selectedUser.id,
        planId: Number(planId),
        durationDays: parsedDays,
        reason: reason.trim(),
      });
      toast.success('会员已授予');
      onOpenChange(false);
      onGranted?.();
    } catch (error) {
      toast.error(error.message || '授予失败');
    } finally {
      setGranting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="手动授予会员"
      description="免费向指定用户开通或顺延对应等级会员时长并同步 RBAC 角色（不同等级并行独立计时）"
      submitText="确认授予"
      loading={granting}
      disabled={!selectedUser?.id || !planId}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-1">
        <UserSearchSelect
          mode="admin"
          value={selectedUser}
          onChange={setSelectedUser}
          label="目标用户 *"
        />

        <div className="space-y-1.5">
          <Label>会员等级 *</Label>
          <Select value={planId} onValueChange={setPlanId}>
            <SelectTrigger>
              <SelectValue placeholder="选择会员等级" />
            </SelectTrigger>
            <SelectContent>
              {plans.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>
                  {p.name}（权重 {p.tierLevel}{p.isActive === false ? ' · 已停用' : ''}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2.5 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="grantLifetime" className="text-sm font-medium cursor-pointer">
                授予终身有效
              </Label>
              <p className="text-xs text-muted-foreground">关闭后可指定具体生效天数</p>
            </div>
            <Switch
              id="grantLifetime"
              checked={isLifetime}
              onCheckedChange={setIsLifetime}
            />
          </div>

          {!isLifetime && (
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
                <span className="text-xs text-muted-foreground">天</span>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="grantMemberReason">授予原因（选填）</Label>
          <Input
            id="grantMemberReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：社区贡献者年度奖励"
            maxLength={200}
          />
        </div>
      </div>
    </FormDialog>
  );
}
