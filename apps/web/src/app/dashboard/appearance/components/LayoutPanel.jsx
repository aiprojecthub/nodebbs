'use client';

import {
  RADIUS_OPTIONS,
  CONTAINER_WIDTH_OPTIONS,
  FONT_FAMILY_OPTIONS,
  SURFACE_STYLE_OPTIONS,
  BACKGROUND_PATTERN_OPTIONS,
  NAV_POSITION_OPTIONS,
  TOPIC_LIST_STYLE_OPTIONS,
  HEADER_STYLE_OPTIONS,
} from '@/lib/theme';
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
import { cn } from '@/lib/utils';

export default function LayoutPanel({ draft, onChange }) {
  const updateLayout = (patch) => {
    onChange({
      ...draft,
      layout: {
        ...draft.layout,
        ...patch,
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. 导航形态 */}
      <div className="space-y-2.5">
        <Label className="text-sm font-semibold">主导航结构</Label>
        <div className="grid grid-cols-2 gap-2.5">
          {NAV_POSITION_OPTIONS.map((opt) => {
            const active = draft.layout.navPosition === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateLayout({ navPosition: opt.value })}
                className={cn(
                  'p-3 rounded-lg border text-left transition-all cursor-pointer space-y-2',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border bg-card hover:border-foreground/30'
                )}
              >
                <div className="h-12 rounded border border-border/70 bg-background p-1.5 flex flex-col gap-1">
                  <div className="h-2 rounded-xs bg-muted-foreground/25 flex items-center gap-1 px-1">
                    {opt.value === 'top' && (
                      <>
                        <span className="w-3 h-1 rounded-full bg-primary/70" />
                        <span className="w-3 h-1 rounded-full bg-muted-foreground/40" />
                        <span className="w-3 h-1 rounded-full bg-muted-foreground/40" />
                      </>
                    )}
                  </div>
                  <div className="flex-1 flex gap-1">
                    {opt.value === 'sidebar' && (
                      <div className="w-4 rounded-xs bg-primary/25" />
                    )}
                    <div className="flex-1 rounded-xs bg-muted/80" />
                    <div className="w-3.5 rounded-xs bg-muted/50" />
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                    {opt.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. 话题列表形态（4 种形态） */}
      <div className="space-y-2.5">
        <Label className="text-sm font-semibold">话题列表形态</Label>
        <div className="grid grid-cols-2 gap-2">
          {TOPIC_LIST_STYLE_OPTIONS.map((opt) => {
            const active = draft.layout.topicListStyle === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateLayout({ topicListStyle: opt.value })}
                className={cn(
                  'p-2.5 rounded-lg border text-left transition-all cursor-pointer space-y-1',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'border-border bg-card hover:border-foreground/30'
                )}
              >
                <div className="text-xs font-semibold">{opt.label}</div>
                <div className="text-[11px] text-muted-foreground leading-snug">
                  {opt.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 卡片材质与背景纹理 */}
      <div className="space-y-4 pt-2 border-t border-border/60">
        <div className="space-y-2">
          <Label className="text-sm font-semibold">卡片表面材质</Label>
          <div className="grid grid-cols-2 gap-2">
            {SURFACE_STYLE_OPTIONS.map((opt) => {
              const active = draft.surfaceStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ ...draft, surfaceStyle: opt.value })}
                  className={cn(
                    'p-2.5 rounded-lg border text-left transition-all cursor-pointer space-y-0.5',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[11px] text-muted-foreground leading-snug">
                    {opt.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-semibold">页面背景纹理</Label>
          <div className="grid grid-cols-4 gap-1.5">
            {BACKGROUND_PATTERN_OPTIONS.map((opt) => {
              const active = draft.backgroundPattern === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ ...draft, backgroundPattern: opt.value })}
                  className={cn(
                    'px-2 py-2 rounded-lg border text-xs font-medium text-center transition-all cursor-pointer',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-semibold">顶部导航栏样式</Label>
          <div className="grid grid-cols-3 gap-2">
            {HEADER_STYLE_OPTIONS.map((opt) => {
              const active = draft.layout.headerStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateLayout({ headerStyle: opt.value })}
                  className={cn(
                    'px-2.5 py-2 rounded-lg border text-left transition-all cursor-pointer',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  <div className="text-xs font-medium">{opt.label}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. 结构模块开关 */}
      <div className="space-y-3 pt-2 border-t border-border/60">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">首页展示精选版块宫格</div>
            <div className="text-[11px] text-muted-foreground">
              在首页话题流上方展示精选版块导航卡片（经典门户 / BBS 风格）
            </div>
          </div>
          <Switch
            checked={draft.layout.showHomeCategories}
            onCheckedChange={(checked) => updateLayout({ showHomeCategories: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">显示列表页右侧边栏</div>
            <div className="text-[11px] text-muted-foreground">
              关闭后首页、版块页、标签页将转为更宽敞的主内容视图
            </div>
          </div>
          <Switch
            checked={draft.layout.showRightSidebar}
            onCheckedChange={(checked) => updateLayout({ showRightSidebar: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">话题列表展示图片缩略图 / 封面</div>
            <div className="text-[11px] text-muted-foreground">
              紧凑列表模式下默认隐藏缩略图以保持单行密度
            </div>
          </div>
          <Switch
            checked={draft.layout.showTopicThumbnails}
            onCheckedChange={(checked) => updateLayout({ showTopicThumbnails: checked })}
          />
        </div>
      </div>

      {/* 5. 几何圆角 & 容器宽度 & 字体 */}
      <div className="space-y-4 pt-2 border-t border-border/60">
        <div className="space-y-2">
          <Label className="text-sm font-semibold">组件圆角风格</Label>
          <div className="grid grid-cols-5 gap-1.5">
            {RADIUS_OPTIONS.map((opt) => {
              const active = draft.radius === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ ...draft, radius: opt.value })}
                  className={cn(
                    'flex flex-col items-center gap-1.5 p-2 rounded-lg border transition-all cursor-pointer',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  <span
                    className="w-6 h-6 border-2 border-primary/70 bg-primary/10"
                    style={{ borderRadius: opt.cssValue }}
                  />
                  <span className="text-[11px] font-medium truncate max-w-full">
                    {opt.label.replace(/圆角|直角/, '') || opt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-semibold">页面内容最大宽度</Label>
          <Select
            value={draft.containerWidth}
            onValueChange={(val) => onChange({ ...draft, containerWidth: val })}
          >
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CONTAINER_WIDTH_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2.5">
          <Label className="text-sm font-semibold">前台字体族</Label>
          <Select
            value={draft.fontFamily}
            onValueChange={(val) => onChange({ ...draft, fontFamily: val })}
          >
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FONT_FAMILY_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {draft.fontFamily === 'custom' && (
            <div className="p-3 rounded-lg border border-border bg-muted/25 space-y-2.5">
              <div className="space-y-1">
                <Label className="text-xs">字体名称（font-family）</Label>
                <Input
                  value={draft.customFontFamily}
                  onChange={(e) => onChange({ ...draft, customFontFamily: e.target.value })}
                  placeholder='"LXGW WenKai", "Noto Sans SC"'
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">WebFont 样式表 URL（可选，仅限 https:// 或 /uploads/）</Label>
                <Input
                  value={draft.customFontUrl}
                  onChange={(e) => onChange({ ...draft, customFontUrl: e.target.value })}
                  placeholder="https://fonts.googleapis.com/css2?family=..."
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
