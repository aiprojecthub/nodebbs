'use client';

import { useMemo } from 'react';
import { Info } from 'lucide-react';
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
import { FormDialog } from '@/components/common/FormDialog';
import { JsonFormatActions } from '@/components/common/JsonFormatActions';
import {
  OVERRIDABLE_SYSTEM_PAGES,
  PAGE_TYPE_META,
  normalizePageSlugInput,
} from '@/app/dashboard/pages/constants';
import { cn } from '@/lib/utils';

/**
 * 创建/编辑自定义页面表单对话框
 */
export function PageFormDialog({
  open,
  onOpenChange,
  mode,
  pageTypes = [],
  formData,
  setFormData,
  onTypeChange,
  onSubmit,
  submitting,
}) {
  const isCreate = mode === 'create';
  const normalizedSlug = normalizePageSlugInput(formData.slug);
  const routePreview = normalizedSlug ? `/${normalizedSlug}` : '/your-page';
  const typeMeta = PAGE_TYPE_META[formData.type] || PAGE_TYPE_META.text;
  const overrideMeta = OVERRIDABLE_SYSTEM_PAGES[normalizedSlug] || null;
  const isOverrideInvalidType = Boolean(
    overrideMeta && !overrideMeta.allowedTypes.includes(formData.type),
  );
  const showStandalone =
    (formData.type === 'html' || formData.type === 'markdown') &&
    !(overrideMeta && !overrideMeta.allowStandalone);

  // 内容统计
  const contentStats = useMemo(() => {
    const content = formData.content || '';
    const chars = content.length;
    const lines = content ? content.split('\n').length : 0;
    return { chars, lines };
  }, [formData.content]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isCreate ? '创建页面' : '编辑页面'}
      description={
        isCreate
          ? '创建自定义页面，支持 text、html、markdown、json 类型'
          : '修改自定义页面的路径、内容与发布设置'
      }
      onSubmit={onSubmit}
      loading={submitting}
      submitText={isCreate ? '创建' : '保存'}
      maxWidth="sm:max-w-4xl"
    >
      <div className="space-y-5 py-2">
        {/* 基本信息：标题 + 路径 + 类型 */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          <div className="md:col-span-5 space-y-2">
            <Label htmlFor="pageTitle">页面标题 *</Label>
            <Input
              id="pageTitle"
              value={formData.title}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="例如：Ads 文本页"
            />
          </div>

          <div className="md:col-span-4 space-y-2">
            <Label htmlFor="pageSlug">页面路径 *</Label>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-3 text-sm font-mono text-muted-foreground select-none">
                /
              </span>
              <Input
                id="pageSlug"
                value={formData.slug}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, slug: e.target.value }))
                }
                placeholder="ads.txt 或 a/b/c"
                className="pl-6 font-mono"
                spellCheck={false}
              />
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              访问地址：
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground break-all">
                {routePreview}
              </code>
              ，支持斜杠嵌套
            </p>
          </div>

          <div className="md:col-span-3 space-y-2">
            <Label htmlFor="pageType">页面类型 *</Label>
            <Select value={formData.type} onValueChange={onTypeChange}>
              <SelectTrigger id="pageType" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageTypes.map((type) => (
                  <SelectItem key={type} value={type}>
                    {PAGE_TYPE_META[type]?.label || type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {typeMeta.description}
            </p>
          </div>
        </div>

        {overrideMeta && (
          <div
            className={cn(
              'flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed',
              isOverrideInvalidType
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-border bg-muted/50 text-muted-foreground',
            )}
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              将覆盖{overrideMeta.targetName}；设为草稿或删除后自动恢复默认（
              {isOverrideInvalidType
                ? `请将页面类型切换为 ${overrideMeta.allowedTypes.join(' 或 ')}`
                : overrideMeta.modeHint}
              ）。
            </span>
          </div>
        )}

        {/* 页面内容 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Label htmlFor="pageContent">页面内容 *</Label>
            <div className="flex items-center gap-3">
              {formData.type === 'json' && (
                <JsonFormatActions
                  value={formData.content}
                  onFormat={(formatted) =>
                    setFormData((prev) => ({ ...prev, content: formatted }))
                  }
                />
              )}
              <span className="text-xs text-muted-foreground tabular-nums">
                {contentStats.lines} 行 · {contentStats.chars} 字符
              </span>
            </div>
          </div>

          <Textarea
            id="pageContent"
            value={formData.content}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, content: e.target.value }))
            }
            placeholder={typeMeta.placeholder}
            spellCheck={false}
            className="min-h-[340px] max-h-[55vh] font-mono text-sm resize-y"
          />
        </div>

        {/* 发布与渲染选项 */}
        <div
          className={cn(
            'grid grid-cols-1 gap-3',
            showStandalone && 'md:grid-cols-2'
          )}
        >
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
            <div className="space-y-0.5">
              <Label
                htmlFor="pageIsPublished"
                className="text-sm font-medium cursor-pointer"
              >
                立即发布
              </Label>
              <p className="text-xs text-muted-foreground">
                开启后公开可访问；关闭则保存为草稿状态
              </p>
            </div>
            <Switch
              id="pageIsPublished"
              checked={Boolean(formData.isPublished)}
              onCheckedChange={(checked) =>
                setFormData((prev) => ({ ...prev, isPublished: checked }))
              }
            />
          </div>

          {showStandalone && (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
              <div className="space-y-0.5">
                <Label
                  htmlFor="pageStandalone"
                  className="text-sm font-medium cursor-pointer"
                >
                  独立页面模式
                </Label>
                <p className="text-xs text-muted-foreground">
                  开启后独立渲染，不继承站点布局和全局样式
                </p>
              </div>
              <Switch
                id="pageStandalone"
                checked={Boolean(formData.standalone)}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({ ...prev, standalone: checked }))
                }
              />
            </div>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
