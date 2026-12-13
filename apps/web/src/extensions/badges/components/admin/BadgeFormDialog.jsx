'use client';

import { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { FormDialog } from '@/components/common/FormDialog';
import { ImageUpload } from '@/components/common/ImageUpload';
import { useDefaultCurrencyName } from '@/extensions/ledger/contexts/LedgerContext';
import { badgesApi } from '@/extensions/badges/api';

const DEFAULT_METRICS = [
  { type: 'manual', label: '人工发放 (Manual)' },
  { type: 'checkin_streak', label: '连续签到 (Check-in Streak)' },
  { type: 'registration_days', label: '注册天数 (Days Registered)' },
];

export function BadgeFormDialog({ open, onOpenChange, mode, initialData, onSubmit }) {
  const currencyName = useDefaultCurrencyName();
  const [metrics, setMetrics] = useState(DEFAULT_METRICS);

  useEffect(() => {
    if (!open) return;
    let active = true;
    badgesApi
      .getMetrics()
      .then((res) => {
        if (active && Array.isArray(res?.items) && res.items.length > 0) {
          setMetrics(res.items);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm({
    defaultValues: {
      name: '',
      slug: '',
      description: '',
      iconUrl: '',
      category: 'general',
      unlockCondition: '{}',
      displayOrder: 0,
      isActive: true,
    },
  });

  // 解析条件的辅助函数
  const parseCondition = (jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr || '{}');
      return {
        type: parsed.type || 'manual',
        threshold: parsed.threshold || 0,
      };
    } catch {
      return { type: 'manual', threshold: 0 };
    }
  };

  // 解析元数据的辅助函数
  const parseMetadata = (jsonStr) => {
    try {
      return typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr || {};
    } catch {
      return {};
    }
  };

  useEffect(() => {
    if (open && mode === 'edit' && initialData) {
      const parsedCondition = parseCondition(initialData.unlockCondition);
      const parsedMetadata = parseMetadata(initialData.metadata);
      const effects = parsedMetadata.effects || {};

      reset({
        name: initialData.name,
        slug: initialData.slug,
        description: initialData.description || '',
        iconUrl: initialData.iconUrl,
        category: initialData.category || 'general',
        unlockCondition: initialData.unlockCondition || '{}',
        // UI 辅助字段 - 条件
        _conditionType: parsedCondition.type,
        _threshold: parsedCondition.threshold,
        // UI 辅助字段 - 特效
        _effectCheckInBonus: effects.checkInBonus || 0,
        _effectCheckInBonusPercent: effects.checkInBonusPercent || 0,
        _effectReplyCostReduction: effects.replyCostReductionPercent || 0,

        displayOrder: initialData.displayOrder || 0,
        isActive: initialData.isActive !== false,
      });
    } else if (open && mode === 'create') {
      reset({
        name: '',
        slug: '',
        description: '',
        iconUrl: '',
        category: 'general',
        unlockCondition: '{"type": "manual"}',
        _conditionType: 'manual',
        _threshold: 0,
        // UI 辅助字段 - 特效
        _effectCheckInBonus: 0,
        _effectCheckInBonusPercent: 0,
        _effectReplyCostReduction: 0,

        displayOrder: 0,
        isActive: true,
      });
    }
  }, [open, mode, initialData, reset]);

  const onFormSubmit = async (data) => {
    if (isSubmitting) return;
    try {
      // 从 UI 字段构建 JSON (Condition)
      const conditionObj = {
        type: data._conditionType,
      };

      if (data._conditionType !== 'manual') {
        const threshold = Number(data._threshold);
        conditionObj.threshold = Number.isFinite(threshold) ? Math.max(0, threshold) : 0;
      }

      // 构建 Metadata (Effects)
      let currentMetadata = {};
      if (mode === 'edit' && initialData && initialData.metadata) {
        currentMetadata = parseMetadata(initialData.metadata);
      }

      const effects = {};
      if (Number.isFinite(data._effectCheckInBonus) && data._effectCheckInBonus > 0) {
        effects.checkInBonus = data._effectCheckInBonus;
      }
      if (Number.isFinite(data._effectCheckInBonusPercent) && data._effectCheckInBonusPercent > 0) {
        effects.checkInBonusPercent = data._effectCheckInBonusPercent;
      }
      if (Number.isFinite(data._effectReplyCostReduction) && data._effectReplyCostReduction > 0) {
        effects.replyCostReductionPercent = data._effectReplyCostReduction;
      }

      const metadataObj = {
        ...currentMetadata,
        effects: Object.keys(effects).length > 0 ? effects : undefined,
      };

      const displayOrder = Number(data.displayOrder);
      const finalData = {
        ...data,
        displayOrder: Number.isFinite(displayOrder) ? displayOrder : 0,
        unlockCondition: JSON.stringify(conditionObj),
        metadata: JSON.stringify(metadataObj),
      };

      // 移除辅助字段
      delete finalData._conditionType;
      delete finalData._threshold;
      delete finalData._effectCheckInBonus;
      delete finalData._effectCheckInBonusPercent;
      delete finalData._effectReplyCostReduction;

      await onSubmit(finalData);
    } catch (error) {
      // handled by parent
      console.error('Form submit error', error);
    }
  };

  const conditionType = watch('_conditionType') || 'manual';
  const thresholdValue = watch('_threshold') || 0;
  const isActiveValue = watch('isActive');

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'create' ? '新建勋章' : '编辑勋章'}
      description={
        mode === 'create'
          ? '创建新的荣誉勋章，配置解锁条件与佩戴被动效果'
          : '修改勋章信息、解锁条件与佩戴被动效果'
      }
      maxWidth="sm:max-w-3xl"
      submitText={mode === 'create' ? '创建' : '保存'}
      loading={isSubmitting}
      onSubmit={handleSubmit(onFormSubmit)}
    >
      <form className="space-y-6 py-2" onSubmit={handleSubmit(onFormSubmit)}>
        {/* 区块一：基本信息 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            基本信息
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <div className="space-y-2">
              <Label htmlFor="badgeName">名称 *</Label>
              <Input
                id="badgeName"
                placeholder="勋章名称"
                {...register('name', { required: '请输入勋章名称' })}
              />
              {errors.name && (
                <p className="text-xs text-destructive">{errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="badgeSlug">Slug (唯一标识) *</Label>
              <Input
                id="badgeSlug"
                placeholder="例如：checkin-master"
                className="font-mono"
                spellCheck={false}
                {...register('slug', { required: '请输入唯一标识 (Slug)' })}
              />
              {errors.slug && (
                <p className="text-xs text-destructive">{errors.slug.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="badgeCategory">分类</Label>
              <Controller
                name="category"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger id="badgeCategory" className="w-full">
                      <SelectValue placeholder="选择分类" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="general">通用 (General)</SelectItem>
                      <SelectItem value="achievement">成就 (Achievement)</SelectItem>
                      <SelectItem value="event">活动 (Event)</SelectItem>
                      <SelectItem value="manual">人工 (Manual)</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="badgeIconUrl">图标 *</Label>
            <Controller
              name="iconUrl"
              control={control}
              rules={{ required: '请上传或输入勋章图标' }}
              render={({ field }) => (
                <div className="space-y-2">
                  <ImageUpload
                    value={field.value}
                    onChange={field.onChange}
                    category="badges"
                    placeholder="点击或拖拽上传勋章图标"
                  />
                  <Input
                    id="badgeIconUrl"
                    placeholder="或手动输入图片 URL"
                    value={field.value}
                    onChange={field.onChange}
                    className="text-xs h-8"
                    spellCheck={false}
                  />
                </div>
              )}
            />
            {errors.iconUrl && (
              <p className="text-xs text-destructive">{errors.iconUrl.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="badgeDescription">描述</Label>
            <Textarea
              id="badgeDescription"
              placeholder="简短描述该勋章的获取方式与含义"
              rows={2}
              className="resize-none"
              {...register('description')}
            />
          </div>
        </div>

        {/* 区块二：解锁条件配置 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            解锁条件配置
          </h4>
          <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <div className="space-y-2">
                <Label htmlFor="badgeConditionType">条件类型</Label>
                <Controller
                  name="_conditionType"
                  control={control}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger
                        id="badgeConditionType"
                        className="w-full bg-background"
                      >
                        <SelectValue placeholder="选择类型" />
                      </SelectTrigger>
                      <SelectContent>
                        {metrics.map((m) => (
                          <SelectItem key={m.type} value={m.type}>
                            {m.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              {conditionType !== 'manual' && (
                <div className="space-y-2">
                  <Label htmlFor="badgeThreshold">达成阈值 *</Label>
                  <Input
                    id="badgeThreshold"
                    type="number"
                    min="0"
                    className="bg-background tabular-nums"
                    placeholder="例如：10"
                    {...register('_threshold', {
                      required: conditionType !== 'manual' ? '请输入阈值' : false,
                      valueAsNumber: true,
                      min: { value: 0, message: '阈值不能小于 0' },
                    })}
                  />
                  {errors._threshold && (
                    <p className="text-xs text-destructive">
                      {errors._threshold.message}
                    </p>
                  )}
                </div>
              )}
            </div>

            {conditionType !== 'manual' && (
              <div className="text-xs text-muted-foreground font-mono bg-background px-3 py-2 rounded-md border border-border truncate">
                条件预览：
                {JSON.stringify({
                  type: conditionType,
                  threshold: Number(thresholdValue || 0),
                })}
              </div>
            )}
          </div>
        </div>

        {/* 区块三：被动效果 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            被动效果（可选）
          </h4>
          <div className="rounded-lg border border-border bg-muted/10 p-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="effectCheckInBonus">签到额外{currencyName}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="effectCheckInBonus"
                    type="number"
                    min="0"
                    placeholder="0"
                    className="tabular-nums"
                    {...register('_effectCheckInBonus', {
                      valueAsNumber: true,
                      min: { value: 0, message: '不能小于 0' },
                    })}
                  />
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    分
                  </span>
                </div>
                {errors._effectCheckInBonus ? (
                  <p className="text-xs text-destructive">
                    {errors._effectCheckInBonus.message}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">固定数值，例：+5 分</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="effectCheckInBonusPercent">
                  签到{currencyName}加成
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="effectCheckInBonusPercent"
                    type="number"
                    min="0"
                    placeholder="0"
                    className="tabular-nums"
                    {...register('_effectCheckInBonusPercent', {
                      valueAsNumber: true,
                      min: { value: 0, message: '不能小于 0' },
                    })}
                  />
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    %
                  </span>
                </div>
                {errors._effectCheckInBonusPercent ? (
                  <p className="text-xs text-destructive">
                    {errors._effectCheckInBonusPercent.message}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">百分比，例：+10%</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="effectReplyCostReduction">回复扣费减免</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="effectReplyCostReduction"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="0"
                    className="tabular-nums"
                    {...register('_effectReplyCostReduction', {
                      valueAsNumber: true,
                      min: { value: 0, message: '不能小于 0' },
                      max: { value: 100, message: '不能超过 100%' },
                    })}
                  />
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    %
                  </span>
                </div>
                {errors._effectReplyCostReduction ? (
                  <p className="text-xs text-destructive">
                    {errors._effectReplyCostReduction.message}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">百分比，例：-50% 费用</p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 区块四：其他设置 */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-muted-foreground border-b border-border/60 pb-1.5">
            其他设置
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <Label htmlFor="badgeDisplayOrder">排序权重</Label>
              <Input
                id="badgeDisplayOrder"
                type="number"
                className="tabular-nums"
                {...register('displayOrder', { valueAsNumber: true })}
              />
              <p className="text-xs text-muted-foreground">数字越小排序越靠前</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="badgeIsActive">启用状态</Label>
              <div className="flex h-9 items-center justify-between rounded-md border border-input px-3 shadow-xs">
                <span className="text-sm text-muted-foreground">
                  {isActiveValue ? '已启用' : '已禁用'}
                </span>
                <Controller
                  name="isActive"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      id="badgeIsActive"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                禁用后将停止自动发放与前台展示
              </p>
            </div>
          </div>
        </div>
      </form>
    </FormDialog>
  );
}
