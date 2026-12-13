'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { FormDialog } from '@/components/common/FormDialog';

/**
 * 创建/编辑广告位表单对话框
 */
export function AdSlotFormDialog({
  open,
  onOpenChange,
  mode,
  formData,
  setFormData,
  onSubmit,
  submitting,
}) {
  const isCreate = mode === 'create';

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isCreate ? '创建广告位' : '编辑广告位'}
      description={isCreate ? '添加一个新的广告投放位置' : '修改广告位信息'}
      submitText={isCreate ? '创建' : '保存'}
      maxWidth="sm:max-w-lg"
      onSubmit={onSubmit}
      loading={submitting}
    >
      <div className="space-y-4 py-2">
        {/* 基本标识：名称 + 代码 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="slotName">广告位名称 *</Label>
            <Input
              id="slotName"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="如：首页顶部横幅"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="slotCode">广告位代码 *</Label>
            <Input
              id="slotCode"
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value })}
              placeholder="如：header_banner"
              disabled={!isCreate}
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">
              用于页面标识，创建后不可修改
            </p>
          </div>
        </div>

        {/* 尺寸与容量：宽度 + 高度 + 最大广告数 */}
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="slotWidth">建议宽度 (px)</Label>
              <Input
                id="slotWidth"
                type="number"
                min="0"
                value={formData.width}
                onChange={(e) => setFormData({ ...formData, width: e.target.value })}
                placeholder="如：728"
                className="tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="slotHeight">建议高度 (px)</Label>
              <Input
                id="slotHeight"
                type="number"
                min="0"
                value={formData.height}
                onChange={(e) => setFormData({ ...formData, height: e.target.value })}
                placeholder="如：90"
                className="tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="maxAds">最大广告数</Label>
              <Input
                id="maxAds"
                type="number"
                min="1"
                value={formData.maxAds}
                onChange={(e) => setFormData({ ...formData, maxAds: e.target.value })}
                className="tabular-nums"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            尺寸用于前台展示比例与素材参考；最大广告数限制该位置同时展示的广告条数
          </p>
        </div>

        {/* 描述 */}
        <div className="space-y-2">
          <Label htmlFor="slotDescription">描述</Label>
          <Textarea
            id="slotDescription"
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            placeholder="广告位的用途与投放位置说明"
            rows={2}
            className="resize-none"
          />
        </div>

        {/* 启用状态 */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
          <div className="space-y-0.5">
            <Label htmlFor="slotIsActive" className="text-sm font-medium cursor-pointer">
              启用广告位
            </Label>
            <p className="text-xs text-muted-foreground">
              禁用后该广告位不会展示任何广告
            </p>
          </div>
          <Switch
            id="slotIsActive"
            checked={formData.isActive}
            onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
          />
        </div>
      </div>
    </FormDialog>
  );
}
