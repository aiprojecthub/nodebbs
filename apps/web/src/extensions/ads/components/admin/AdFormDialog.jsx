'use client';

import { useMemo } from 'react';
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
import { DatePicker } from '@/components/common/DatePicker';
import { FormDialog } from '@/components/common/FormDialog';
import { ImageUpload } from '@/components/common/ImageUpload';
import { AD_TYPES } from '@/extensions/ads/constants/adTypes';

/**
 * 创建/编辑广告表单对话框
 */
export function AdFormDialog({
  open,
  onOpenChange,
  mode,
  slots = [],
  formData,
  setFormData,
  onSubmit,
  submitting,
}) {
  const isCreate = mode === 'create';
  const isLongTerm = !formData.startAt && !formData.endAt;

  const selectedSlot = useMemo(
    () => slots.find((slot) => slot.id.toString() === formData.slotId),
    [slots, formData.slotId]
  );

  const currentTypeConfig = AD_TYPES[formData.type] || AD_TYPES.image;

  const recommendedSize = selectedSlot?.width && selectedSlot?.height
    ? `${selectedSlot.width} × ${selectedSlot.height} px`
    : null;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isCreate ? '创建广告' : '编辑广告'}
      description={isCreate ? '添加一个新的广告素材与投放规则' : '修改广告素材与投放规则'}
      submitText={isCreate ? '创建' : '保存'}
      maxWidth="sm:max-w-2xl"
      onSubmit={onSubmit}
      loading={submitting}
    >
      <div className="space-y-6 py-2">
        {/* 区块一：基本信息 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            基本信息
          </h4>

          <div className="space-y-2">
            <Label htmlFor="creativeTitle">广告标题 *</Label>
            <Input
              id="creativeTitle"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder="广告标题（仅管理员可见，用于后台识别）"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="creativeSlotId">广告位 *</Label>
              <Select
                value={formData.slotId}
                onValueChange={(value) => setFormData({ ...formData, slotId: value })}
              >
                <SelectTrigger id="creativeSlotId" className="w-full">
                  <SelectValue placeholder="选择广告位" />
                </SelectTrigger>
                <SelectContent>
                  {slots.map((slot) => (
                    <SelectItem key={slot.id} value={slot.id.toString()}>
                      <span className="truncate">
                        {slot.name} ({slot.code})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="creativeType">广告类型 *</Label>
              <Select
                value={formData.type}
                onValueChange={(value) => setFormData({ ...formData, type: value })}
              >
                <SelectTrigger id="creativeType" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(AD_TYPES).map(([key, config]) => {
                    const Icon = config.icon;
                    return (
                      <SelectItem key={key} value={key}>
                        <div className="flex items-center gap-2">
                          <Icon className="h-4 w-4" />
                          <span>{config.label}</span>
                        </div>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {/* 区块二：广告内容 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            广告内容
          </h4>

          {formData.type === 'image' ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="creativeContent">广告图片</Label>
                  {recommendedSize && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      建议尺寸：{recommendedSize}
                    </span>
                  )}
                </div>
                <ImageUpload
                  value={formData.content}
                  onChange={(url) => setFormData({ ...formData, content: url })}
                  category="assets"
                  placeholder="点击或拖拽上传广告图片"
                />
                <Input
                  id="creativeContent"
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder="或手动输入图片 URL，如 https://example.com/ad-banner.jpg"
                  className="text-xs h-8"
                />
              </div>

              <div className="space-y-3 rounded-lg border border-border p-3.5">
                <div className="space-y-2">
                  <Label htmlFor="creativeLinkUrl">跳转链接</Label>
                  <Input
                    id="creativeLinkUrl"
                    value={formData.linkUrl}
                    onChange={(e) => setFormData({ ...formData, linkUrl: e.target.value })}
                    placeholder="https://example.com"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 pt-2 border-t border-border/60">
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="creativeTargetBlank"
                      className="text-sm font-medium cursor-pointer"
                    >
                      新窗口打开
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      点击广告时在新标签页打开跳转链接
                    </p>
                  </div>
                  <Switch
                    id="creativeTargetBlank"
                    checked={formData.targetBlank}
                    onCheckedChange={(checked) =>
                      setFormData({ ...formData, targetBlank: checked })
                    }
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="creativeContent">
                  {currentTypeConfig.contentLabel}
                </Label>
                {recommendedSize && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    广告位参考尺寸：{recommendedSize}
                  </span>
                )}
              </div>
              <Textarea
                id="creativeContent"
                value={formData.content}
                onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                placeholder={currentTypeConfig.contentPlaceholder}
                rows={6}
                spellCheck={false}
                className="font-mono text-xs resize-y"
              />
              {currentTypeConfig.contentDescription && (
                <p className="text-xs text-muted-foreground">
                  {currentTypeConfig.contentDescription}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 区块三：投放与状态 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            投放与状态
          </h4>

          {/* 投放时间 */}
          <div className="rounded-lg border border-border p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="isLongTerm" className="text-sm font-medium cursor-pointer">
                  长期投放
                </Label>
                <p className="text-xs text-muted-foreground">
                  开启后广告立即生效且无结束日期；关闭可指定排期
                </p>
              </div>
              <Switch
                id="isLongTerm"
                checked={isLongTerm}
                onCheckedChange={(checked) => {
                  if (checked) {
                    setFormData({ ...formData, startAt: null, endAt: null });
                  } else {
                    const nextMonth = new Date();
                    nextMonth.setDate(nextMonth.getDate() + 30);
                    setFormData({ ...formData, startAt: new Date(), endAt: nextMonth });
                  }
                }}
              />
            </div>

            {!isLongTerm && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-border/60">
                <div className="space-y-1.5">
                  <Label htmlFor="creativeStartAt" className="text-xs">
                    开始时间
                  </Label>
                  <DatePicker
                    id="creativeStartAt"
                    value={formData.startAt}
                    onChange={(date) => setFormData({ ...formData, startAt: date })}
                    placeholder="选择开始时间"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="creativeEndAt" className="text-xs">
                    结束时间
                  </Label>
                  <DatePicker
                    id="creativeEndAt"
                    value={formData.endAt}
                    onChange={(date) => setFormData({ ...formData, endAt: date })}
                    placeholder="选择结束时间"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 优先级 + 启用状态 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <Label htmlFor="creativePriority">优先级</Label>
              <Input
                id="creativePriority"
                type="number"
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                className="tabular-nums"
              />
              <p className="text-xs text-muted-foreground">
                数值越大，同广告位展示越靠前
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="creativeIsActive">启用状态</Label>
              <div className="flex h-9 items-center justify-between rounded-md border border-input px-3 shadow-xs">
                <span className="text-sm text-muted-foreground">
                  {formData.isActive ? '已启用' : '已禁用'}
                </span>
                <Switch
                  id="creativeIsActive"
                  checked={formData.isActive}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, isActive: checked })
                  }
                />
              </div>
              <p className="text-xs text-muted-foreground">
                禁用后该广告不会在前台展示
              </p>
            </div>
          </div>

          {/* 备注 */}
          <div className="space-y-2">
            <Label htmlFor="creativeRemark">备注</Label>
            <Textarea
              id="creativeRemark"
              value={formData.remark}
              onChange={(e) => setFormData({ ...formData, remark: e.target.value })}
              placeholder="备注信息（仅管理员可见）"
              rows={2}
              className="resize-none"
            />
          </div>
        </div>
      </div>
    </FormDialog>
  );
}
