'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/common/FormDialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { membershipApi } from '@/extensions/membership/api';
import { PLAN_COLOR_PRESETS } from '@/extensions/membership/constants';
import { cn } from '@/lib/utils';

const EMPTY_FORM = {
  slug: '',
  name: '',
  description: '',
  tierLevel: '10',
  roleId: 'auto',
  color: '#f59e0b',
  badgeText: '',
  featuresText: '',
  isActive: true,
  displayOrder: '0',
};

/**
 * 会员方案创建/编辑弹窗（功能权益由绑定的 RBAC 角色统一承载，无冗余 entitlements 配置）
 */
export function MembershipPlanDialog({ open, onOpenChange, editingPlan, roles = [], onSaved }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const isEdit = Boolean(editingPlan);

  useEffect(() => {
    if (!open) return;
    if (editingPlan) {
      setForm({
        slug: editingPlan.slug || '',
        name: editingPlan.name || '',
        description: editingPlan.description || '',
        tierLevel: String(editingPlan.tierLevel ?? 10),
        roleId: editingPlan.roleId ? String(editingPlan.roleId) : 'none',
        color: editingPlan.color || '#f59e0b',
        badgeText: editingPlan.badgeText || '',
        featuresText: Array.isArray(editingPlan.features) ? editingPlan.features.join('\n') : '',
        isActive: editingPlan.isActive !== false,
        displayOrder: String(editingPlan.displayOrder ?? 0),
      });
    } else {
      setForm(EMPTY_FORM);
    }
  }, [open, editingPlan]);

  const handleSubmit = async () => {
    if (!form.name.trim()) {
      toast.error('请填写方案名称');
      return;
    }
    if (!isEdit && !form.slug.trim()) {
      toast.error('请填写方案标识（slug）');
      return;
    }

    const features = form.featuresText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      tierLevel: Math.max(1, Math.floor(Number(form.tierLevel) || 10)),
      color: form.color.trim() || '#f59e0b',
      badgeText: form.badgeText.trim() || null,
      features,
      isActive: form.isActive,
      displayOrder: Math.floor(Number(form.displayOrder) || 0),
    };

    if (form.roleId === 'auto' && !isEdit) {
      payload.autoCreateRole = true;
      payload.roleId = null;
    } else if (form.roleId === 'none' || !form.roleId) {
      if (form.isActive) {
        toast.error('上架状态的会员方案必须绑定专属 RBAC 角色');
        return;
      }
      payload.roleId = null;
    } else {
      payload.roleId = Number(form.roleId);
    }

    setSaving(true);
    try {
      if (isEdit) {
        await membershipApi.admin.updatePlan(editingPlan.id, payload);
        toast.success('会员方案已更新');
      } else {
        await membershipApi.admin.createPlan({ ...payload, slug: form.slug.trim() });
        toast.success('会员方案已创建');
      }
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      toast.error(error.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? '编辑会员方案' : '新建会员方案'}
      description="每个会员方案绑定一个专属 RBAC 角色承载功能权限（如版块可见性、附件权限、头衔颜色等）。方案权重越高代表档位越高，多方案生效时优先展示权重最高的主身份。"
      submitText={isEdit ? '保存修改' : '创建方案'}
      loading={saving}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4 py-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="planName">方案名称 *</Label>
            <Input
              id="planName"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="例如：高级会员 / 尊享会员"
              maxLength={100}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="planSlug">唯一标识 (slug) *</Label>
            <Input
              id="planSlug"
              value={form.slug}
              disabled={isEdit}
              onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
              placeholder="例如：pro / vip"
              maxLength={50}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="planTier">方案权重（唯一）*</Label>
            <Input
              id="planTier"
              type="number"
              min="1"
              value={form.tierLevel}
              onChange={(e) => setForm((p) => ({ ...p, tierLevel: e.target.value }))}
              className="tabular-nums"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="planBadge">推荐角标（选填）</Label>
            <Input
              id="planBadge"
              value={form.badgeText}
              onChange={(e) => setForm((p) => ({ ...p, badgeText: e.target.value }))}
              placeholder="如：最受欢迎"
              maxLength={30}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="planOrder">显示排序</Label>
            <Input
              id="planOrder"
              type="number"
              value={form.displayOrder}
              onChange={(e) => setForm((p) => ({ ...p, displayOrder: e.target.value }))}
              className="tabular-nums"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>绑定专属 RBAC 角色（上架方案必填，编辑方案将自动同步角色名称与主题色）*</Label>
          <Select
            value={form.roleId}
            onValueChange={(v) => setForm((p) => ({ ...p, roleId: v }))}
          >
            <SelectTrigger>
              <SelectValue placeholder="选择角色" />
            </SelectTrigger>
            <SelectContent>
              {!isEdit && <SelectItem value="auto">自动创建专属角色（推荐）</SelectItem>}
              {!form.isActive && <SelectItem value="none">暂不绑定角色（仅停用态可选）</SelectItem>}
              {roles
                .filter((r) => !r.isSystem && !r.isDefault)
                .map((r) => {
                  const isCurrentRole = editingPlan && Number(editingPlan.roleId) === Number(r.id);
                  const boundToOther = Boolean(r.boundPlanId && !isCurrentRole);
                  const hasManualAssign = Boolean(!isCurrentRole && !r.boundPlanId && Number(r.assignedCount || 0) > 0);
                  const itemDisabled = boundToOther || hasManualAssign;
                  const suffix = boundToOther
                    ? `（已绑定「${r.boundPlanName || '其他方案'}」）`
                    : hasManualAssign
                      ? `（已手动分配给 ${r.assignedCount} 人，不可绑定）`
                      : '';
                  return (
                    <SelectItem key={r.id} value={String(r.id)} disabled={itemDisabled}>
                      {r.name} ({r.slug}){suffix}
                    </SelectItem>
                  );
                })}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label>主题色</Label>
          <div className="flex items-center gap-2 flex-wrap">
            {PLAN_COLOR_PRESETS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setForm((p) => ({ ...p, color: c }))}
                className={cn(
                  'h-6 w-6 rounded-full border-2 transition-transform cursor-pointer',
                  form.color === c ? 'border-foreground scale-110' : 'border-transparent'
                )}
                style={{ backgroundColor: c }}
                aria-label={c}
              />
            ))}
            <Input
              value={form.color}
              onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))}
              className="w-28 h-8 text-xs font-mono"
              maxLength={20}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="planDesc">方案简介</Label>
          <Input
            id="planDesc"
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            placeholder="一句话描述该方案定位"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="planFeatures">展示权益列表（每行一条）</Label>
          <Textarea
            id="planFeatures"
            value={form.featuresText}
            onChange={(e) => setForm((p) => ({ ...p, featuresText: e.target.value }))}
            rows={4}
            placeholder={'专属身份铭牌与昵称高亮\n解锁会员专属版块与资源下载\n更大附件上传额度'}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
          <div>
            <Label htmlFor="planActive" className="text-sm font-medium cursor-pointer">
              启用上架
            </Label>
            <p className="text-xs text-muted-foreground">关闭后不在用户端会员中心展示</p>
          </div>
          <Switch
            id="planActive"
            checked={form.isActive}
            onCheckedChange={(v) => setForm((p) => ({ ...p, isActive: v }))}
          />
        </div>
      </div>
    </FormDialog>
  );
}
