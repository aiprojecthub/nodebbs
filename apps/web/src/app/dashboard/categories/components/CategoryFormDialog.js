import { useMemo } from 'react';
import { Check, Info, Lock, ShieldCheck } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/common/FormDialog';
import CategorySelector from '@/modules/forum/components/topic/CategorySelector';
import { cn } from '@/lib/utils';

const PRESET_COLORS = [
  '#3B82F6',
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
  '#EF4444',
  '#F59E0B',
  '#10B981',
  '#64748B',
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function CategoryFormDialog({
  open,
  onOpenChange,
  mode,
  selectedCategory,
  categories = [],
  assignableRoles = [],
  formData,
  setFormData,
  onSubmit,
  submitting,
}) {
  // 检测当前选中的父分类链路是否存在私有分类
  const parentIsPrivate = useMemo(() => {
    if (!formData.parentId) return false;
    const map = new Map(categories.map((c) => [c.id, c]));
    let cur = map.get(Number(formData.parentId));
    const visited = new Set();
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (cur.isPrivate || cur.effectiveIsPrivate) return true;
      cur = cur.parentId ? map.get(cur.parentId) : null;
    }
    return false;
  }, [categories, formData.parentId]);

  const effectivePrivate = Boolean(formData.isPrivate || parentIsPrivate);
  const selectedRoleIds = useMemo(
    () => new Set((formData.allowedRoleIds || []).map(Number)),
    [formData.allowedRoleIds]
  );

  const toggleRole = (roleId) => {
    const id = Number(roleId);
    const next = new Set(selectedRoleIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setFormData({ ...formData, allowedRoleIds: [...next] });
  };

  const isColorValid = HEX_COLOR_RE.test(String(formData.color || '').trim());
  const pickerColor = isColorValid ? formData.color.trim() : '#3B82F6';

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'create' ? '创建分类' : '编辑分类'}
      description={mode === 'create' ? '添加一个新的论坛分类' : '修改分类信息与访问权限'}
      submitText={mode === 'create' ? '创建' : '保存'}
      maxWidth="sm:max-w-xl"
      onSubmit={onSubmit}
      loading={submitting}
    >
      <div className="space-y-4 py-2">
        {/* 名称 + Slug */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="name">名称 *</Label>
            <Input
              id="name"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="分类名称"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="slug">
              Slug{mode === 'create' ? '（可选）' : ''}
            </Label>
            <Input
              id="slug"
              value={formData.slug}
              onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
              placeholder={mode === 'create' ? '留空自动生成' : ''}
              className="font-mono"
              spellCheck={false}
            />
          </div>
        </div>

        {/* 父分类 + 颜色 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          <div className="space-y-2">
            <Label htmlFor="parentId">父分类（可选）</Label>
            <CategorySelector
              id="parentId"
              categories={categories}
              value={formData.parentId}
              onChange={(value) => {
                const nextParentId = value || null;
                // 若选了私有父分类，自动关闭公开精选开关
                const nextParent = nextParentId
                  ? categories.find((c) => c.id === Number(nextParentId))
                  : null;
                const nextParentPrivate = Boolean(nextParent?.isPrivate || nextParent?.effectiveIsPrivate);
                setFormData({
                  ...formData,
                  parentId: nextParentId,
                  isFeatured: nextParentPrivate ? false : formData.isFeatured,
                });
              }}
              placeholder="无（顶级分类）"
              excludeId={selectedCategory?.id}
            />
            <p className="text-xs text-muted-foreground">
              选择父分类后，此分类将成为其子分类
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="color">颜色</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="选择颜色"
                value={pickerColor}
                onChange={(e) =>
                  setFormData({ ...formData, color: e.target.value.toUpperCase() })
                }
                className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1 shadow-xs"
              />
              <Input
                id="color"
                value={formData.color}
                onChange={(e) =>
                  setFormData({ ...formData, color: e.target.value })
                }
                placeholder="#3B82F6"
                maxLength={7}
                spellCheck={false}
                aria-invalid={!isColorValid}
                className="font-mono uppercase"
              />
            </div>
            {!isColorValid && (
              <p className="text-xs text-destructive">
                请输入 6 位十六进制色值，如 #3B82F6
              </p>
            )}
            <div className="flex items-center gap-1.5 pt-0.5">
              {PRESET_COLORS.map((preset) => {
                const isActive = formData.color?.toUpperCase() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-label={`预设颜色 ${preset}`}
                    onClick={() => setFormData({ ...formData, color: preset })}
                    className={cn(
                      'h-4 w-4 rounded-full cursor-pointer transition-transform hover:scale-110',
                      isActive && 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-background'
                    )}
                    style={{ backgroundColor: preset }}
                  />
                );
              })}
            </div>
          </div>
        </div>

        {/* 描述 */}
        <div className="space-y-2">
          <Label htmlFor="description">描述</Label>
          <Textarea
            id="description"
            value={formData.description}
            onChange={(e) =>
              setFormData({ ...formData, description: e.target.value })
            }
            placeholder="分类描述"
            rows={2}
            className="resize-none"
          />
        </div>

        {/* 精选分类 */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
          <div className="space-y-0.5">
            <Label htmlFor="isFeatured" className="text-sm font-medium cursor-pointer">
              精选分类
            </Label>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {effectivePrivate
                ? '私有版块及其子版块不支持设为公开精选导航'
                : '固定显示在左侧导航栏「精选版块」，并在版块目录与发帖选择器中置顶'}
            </p>
          </div>
          <Switch
            id="isFeatured"
            disabled={effectivePrivate}
            checked={effectivePrivate ? false : Boolean(formData.isFeatured)}
            onCheckedChange={(checked) =>
              setFormData({ ...formData, isFeatured: checked })
            }
          />
        </div>

        {/* 私有分类与角色级访问控制 */}
        <div className="rounded-lg border border-border p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label
                htmlFor="isPrivate"
                className="text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                私有分类（受限访问）
              </Label>
              <p className="text-xs text-muted-foreground leading-relaxed">
                开启后仅管理者与下方授权角色可见，不会出现在访客列表、搜索、RSS 与 Sitemap 中
              </p>
            </div>
            <Switch
              id="isPrivate"
              checked={Boolean(formData.isPrivate)}
              onCheckedChange={(checked) =>
                setFormData({
                  ...formData,
                  isPrivate: checked,
                  isFeatured: checked ? false : formData.isFeatured,
                  allowedRoleIds: checked ? formData.allowedRoleIds || [] : [],
                })
              }
            />
          </div>

          {parentIsPrivate && (
            <div className="flex items-start gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-primary" />
              <span>
                所选父分类为私有，当前子分类已自动继承父分类的访问限制；开启本级私有开关可叠加更严格的角色白名单。
              </span>
            </div>
          )}

          {formData.isPrivate && (
            <div className="pt-2 border-t border-border/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  允许访问的角色（可选）
                </span>
                {selectedRoleIds.size > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    onClick={() => setFormData({ ...formData, allowedRoleIds: [] })}
                  >
                    清空（仅管理者）
                  </Button>
                )}
              </div>

              {assignableRoles.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {assignableRoles.map((role) => {
                    const isSelected = selectedRoleIds.has(Number(role.id));
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => toggleRole(role.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer',
                          isSelected
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-foreground/80 hover:bg-muted/60'
                        )}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0 bg-primary/60"
                          style={role.color ? { backgroundColor: role.color } : undefined}
                        />
                        <span>{role.name}</span>
                        {isSelected && <Check className="h-3 w-3 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">暂无可分配的成员角色</p>
              )}

              <p className="text-xs text-muted-foreground leading-relaxed">
                拥有分类/话题管理权限的管理员与版主始终可访问。不勾选任何角色时仅限管理者；勾选角色后，对应角色成员可浏览该版块并在具备发帖权限时参与讨论。
              </p>
            </div>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
