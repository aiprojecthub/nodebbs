'use client';

import { useState, useMemo } from 'react';
import { Check, Sparkles, ShieldCheck, AlertTriangle, Wand2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { THEMES } from '@/config/theme.config';
import {
  NEUTRAL_OPTIONS,
  deriveCustomThemeTokens,
  parseShadcnCssVariables,
} from '@/lib/theme';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const QUICK_BRAND_COLORS = [
  { hex: '#2563eb', name: '科技蓝' },
  { hex: '#0d9488', name: '青碧绿' },
  { hex: '#16a34a', name: '翡翠绿' },
  { hex: '#7c3aed', name: '暮光紫' },
  { hex: '#e11d48', name: '玫瑰红' },
  { hex: '#ea580c', name: '琥珀橙' },
  { hex: '#b45309', name: '暖陶棕' },
  { hex: '#18181b', name: '极简黑' },
];

export default function ColorsPanel({ draft, onChange }) {
  const [shadcnInput, setShadcnInput] = useState('');
  const [showShadcnImporter, setShowShadcnImporter] = useState(false);

  const derived = useMemo(
    () =>
      deriveCustomThemeTokens(
        draft.customColors.primary,
        draft.customColors.neutral
      ),
    [draft.customColors.primary, draft.customColors.neutral]
  );

  const overrideCount =
    Object.keys(draft.customColors.overrides?.light || {}).length +
    Object.keys(draft.customColors.overrides?.dark || {}).length;

  const updateCustomColors = (patch) => {
    onChange({
      ...draft,
      customColors: {
        ...draft.customColors,
        ...patch,
      },
    });
  };

  const handleImportShadcn = () => {
    const parsed = parseShadcnCssVariables(shadcnInput);
    if (parsed.count === 0) {
      toast.error('未识别到有效的 CSS 变量，请粘贴包含 --primary 等变量的 :root / .dark 块');
      return;
    }
    updateCustomColors({
      overrides: {
        light: { ...draft.customColors.overrides.light, ...parsed.light },
        dark: { ...draft.customColors.overrides.dark, ...parsed.dark },
      },
    });
    setShadcnInput('');
    setShowShadcnImporter(false);
    toast.success(`已导入 ${parsed.count} 个主题变量，可在右侧实时预览`);
  };

  const handleClearOverrides = () => {
    updateCustomColors({
      overrides: { light: {}, dark: {} },
    });
    toast.success('已清空高级变量覆盖');
  };

  return (
    <div className="space-y-6">
      {/* 1. 预设主题 + 自定义品牌色 */}
      <div className="space-y-2.5">
        <div>
          <Label className="text-sm font-semibold">站点默认配色</Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            选择内置调色板或使用自定义品牌色（仅影响用户端，管理后台始终保持中立风格）
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {THEMES.map((t) => {
            const active = draft.preset === t.value;
            return (
              <button
                key={t.value}
                type="button"
                onClick={() => onChange({ ...draft, preset: t.value })}
                className={cn(
                  'flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-all cursor-pointer',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border bg-card hover:border-foreground/30'
                )}
              >
                <span
                  className="w-7 h-7 rounded-md border border-border/80 flex items-center justify-center shrink-0"
                  style={{ backgroundColor: t.surface }}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: t.color }}
                  >
                    {active && <Check className="w-2.5 h-2.5 text-white stroke-[3]" />}
                  </span>
                </span>
                <span className="text-xs font-medium truncate">{t.label}</span>
              </button>
            );
          })}

          {/* 自定义品牌色选项 */}
          <button
            type="button"
            onClick={() => onChange({ ...draft, preset: 'custom' })}
            className={cn(
              'flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-all cursor-pointer',
              draft.preset === 'custom'
                ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                : 'border-border bg-card hover:border-foreground/30'
            )}
          >
            <span
              className="w-7 h-7 rounded-md border border-border/80 flex items-center justify-center shrink-0"
              style={{ backgroundColor: draft.customColors.primary }}
            >
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </span>
            <span className="text-xs font-medium truncate">自定义品牌</span>
          </button>
        </div>
      </div>

      {/* 2. 自定义品牌色编辑器 */}
      {draft.preset === 'custom' && (
        <div className="p-3.5 rounded-lg border border-border bg-muted/25 space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">品牌主色（自动派生浅色 + 深色 OKLCH 色板）</Label>
            <div className="flex items-center gap-2.5">
              <input
                type="color"
                aria-label="选择品牌主色"
                value={draft.customColors.primary}
                onChange={(e) => updateCustomColors({ primary: e.target.value })}
                className="w-10 h-9 rounded-md border border-border bg-card p-0.5 cursor-pointer shrink-0"
              />
              <Input
                value={draft.customColors.primary}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                    updateCustomColors({ primary: val });
                  }
                }}
                onBlur={(e) => {
                  if (!/^#[0-9a-fA-F]{6}$/.test(e.target.value)) {
                    updateCustomColors({ primary: '#2563eb' });
                  }
                }}
                className="font-mono text-xs h-9 max-w-32"
                placeholder="#2563eb"
              />
              <div className="flex items-center gap-1 flex-wrap">
                {QUICK_BRAND_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.name}
                    onClick={() => updateCustomColors({ primary: c.hex })}
                    className={cn(
                      'w-5 h-5 rounded-full border transition-transform hover:scale-110 cursor-pointer',
                      draft.customColors.primary.toLowerCase() === c.hex
                        ? 'ring-2 ring-offset-1 ring-primary border-white'
                        : 'border-black/15'
                    )}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-semibold">中性灰阶底调</Label>
            <div className="grid grid-cols-4 gap-2">
              {NEUTRAL_OPTIONS.map((opt) => {
                const active = draft.customColors.neutral === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => updateCustomColors({ neutral: opt.value })}
                    className={cn(
                      'flex flex-col items-center gap-1.5 p-2 rounded-md border text-xs transition-all cursor-pointer',
                      active
                        ? 'border-primary bg-primary/5 font-medium'
                        : 'border-border bg-card hover:border-foreground/30'
                    )}
                  >
                    <span className="flex w-full h-4 rounded overflow-hidden border border-border/60">
                      <span className="flex-1" style={{ backgroundColor: opt.swatch }} />
                      <span className="flex-1" style={{ backgroundColor: opt.darkSwatch }} />
                    </span>
                    <span className="text-[11px]">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 派生色板与 WCAG AA 对比度检查 */}
          <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <span
                className="w-4 h-4 rounded border border-border"
                title={`浅色主色: ${derived.meta.lightPrimaryStr}`}
                style={{ backgroundColor: derived.meta.lightPrimaryStr }}
              />
              <span
                className="w-4 h-4 rounded border border-border"
                title={`浅色强调底: ${derived.meta.lightAccentStr}`}
                style={{ backgroundColor: derived.meta.lightAccentStr }}
              />
              <span
                className="w-4 h-4 rounded border border-border"
                title={`深色主色: ${derived.meta.darkPrimaryStr}`}
                style={{ backgroundColor: derived.meta.darkPrimaryStr }}
              />
              <span className="text-muted-foreground ml-1">自动生成 sRGB 安全色板</span>
            </div>

            <span
              className={cn(
                'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums shrink-0',
                derived.meta.lightPassesAA && derived.meta.darkPassesAA
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
              )}
            >
              {derived.meta.lightPassesAA && derived.meta.darkPassesAA ? (
                <ShieldCheck className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              AA {derived.meta.lightContrast}:1 / {derived.meta.darkContrast}:1
            </span>
          </div>
        </div>
      )}

      {/* 3. 默认浅/深模式 */}
      <div className="space-y-2">
        <Label className="text-sm font-semibold">默认颜色模式</Label>
        <Tabs
          value={draft.defaultColorMode}
          onValueChange={(val) => onChange({ ...draft, defaultColorMode: val })}
        >
          <TabsList className="w-full">
            <TabsTrigger value="system" className="flex-1 text-xs">跟随系统</TabsTrigger>
            <TabsTrigger value="light" className="flex-1 text-xs">默认浅色</TabsTrigger>
            <TabsTrigger value="dark" className="flex-1 text-xs">默认深色</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* 4. 访客切换权限 */}
      <div className="space-y-3 pt-2 border-t border-border/60">
        <Label className="text-sm font-semibold">访客切换控制</Label>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium">允许访客切换配色方案</div>
              <div className="text-[11px] text-muted-foreground">
                关闭后全站锁定为上方站点默认主题，强化品牌统一感
              </div>
            </div>
            <Switch
              checked={draft.allowUserThemeSwitch}
              onCheckedChange={(checked) =>
                onChange({ ...draft, allowUserThemeSwitch: checked })
              }
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium">允许访客切换浅色 / 深色模式</div>
              <div className="text-[11px] text-muted-foreground">
                建议保持开启以兼顾夜间阅读体验
              </div>
            </div>
            <Switch
              checked={draft.allowUserColorModeSwitch}
              onCheckedChange={(checked) =>
                onChange({ ...draft, allowUserColorModeSwitch: checked })
              }
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium">允许访客调整阅读字号</div>
              <div className="text-[11px] text-muted-foreground">
                控制顶栏主题弹窗中是否显示「紧凑 / 正常 / 宽松」字号选项
              </div>
            </div>
            <Switch
              checked={draft.allowUserFontSizeSwitch}
              onCheckedChange={(checked) =>
                onChange({ ...draft, allowUserFontSizeSwitch: checked })
              }
            />
          </div>
        </div>
      </div>

      {/* 5. 高级变量覆盖（兼容 shadcn/ui & tweakcn 主题粘贴） */}
      <div className="space-y-2.5 pt-2 border-t border-border/60">
        <div className="flex items-center justify-between gap-2">
          <div>
            <Label className="text-sm font-semibold">粘贴 shadcn / tweakcn 主题变量</Label>
            <p className="text-[11px] text-muted-foreground">
              {overrideCount > 0
                ? `当前已覆盖 ${overrideCount} 个 CSS 变量`
                : '可直接粘贴 shadcn/ui 或 tweakcn 生成的 :root / .dark 变量块'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {overrideCount > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClearOverrides}
                className="h-7 px-2 text-xs text-destructive hover:text-destructive"
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" />
                清空
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowShadcnImporter((v) => !v)}
              className="h-7 px-2.5 text-xs"
            >
              <Wand2 className="w-3.5 h-3.5 mr-1" />
              {showShadcnImporter ? '收起' : '导入变量'}
            </Button>
          </div>
        </div>

        {showShadcnImporter && (
          <div className="space-y-2 p-3 rounded-lg border border-border bg-muted/20">
            <Textarea
              value={shadcnInput}
              onChange={(e) => setShadcnInput(e.target.value)}
              placeholder={`:root {\n  --background: oklch(0.98 0.01 90);\n  --primary: oklch(0.55 0.16 250);\n}\n.dark {\n  --background: oklch(0.18 0.01 250);\n}`}
              className="min-h-28 font-mono text-xs"
            />
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={handleImportShadcn} className="h-7 text-xs">
                解析并应用到预览
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
