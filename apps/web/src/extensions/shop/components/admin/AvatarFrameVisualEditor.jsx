'use client';

import { useState, useMemo, useEffect } from 'react';
import { Sparkles, Image as ImageIcon, Code2, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import UserAvatar from '@/components/user/UserAvatar';
import { ImageUpload } from '@/components/common/ImageUpload';
import { JsonFormatActions } from '@/components/common/JsonFormatActions';

const CSS_PRESETS = [
  {
    key: 'black_gold',
    label: '黑金流光',
    swatch: 'linear-gradient(135deg, #fde68a, #f59e0b, #b45309)',
    config: {
      type: 'css',
      colors: ['#fde68a', '#f59e0b', '#b45309'],
      thickness: 2.5,
      effect: 'shimmer',
      glow: true,
    },
  },
  {
    key: 'aurora',
    label: '极光幻彩',
    swatch: 'linear-gradient(135deg, #38bdf8, #818cf8, #e879f9)',
    config: {
      type: 'css',
      colors: ['#38bdf8', '#818cf8', '#e879f9'],
      thickness: 2.5,
      effect: 'shimmer',
      glow: true,
    },
  },
  {
    key: 'sunset',
    label: '落日绯红',
    swatch: 'linear-gradient(135deg, #fb923c, #f43f5e, #a855f7)',
    config: {
      type: 'css',
      colors: ['#fb923c', '#f43f5e', '#a855f7'],
      thickness: 2.5,
      effect: 'breathe',
      glow: true,
    },
  },
  {
    key: 'emerald',
    label: '翡翠青岚',
    swatch: 'linear-gradient(135deg, #34d399, #06b6d4, #3b82f6)',
    config: {
      type: 'css',
      colors: ['#34d399', '#06b6d4', '#3b82f6'],
      thickness: 2.5,
      effect: 'breathe',
      glow: true,
    },
  },
  {
    key: 'starlight',
    label: '星夜紫韵',
    swatch: 'linear-gradient(135deg, #c084fc, #6366f1)',
    config: {
      type: 'css',
      colors: ['#c084fc', '#6366f1'],
      thickness: 2.5,
      effect: 'none',
      glow: false,
    },
  },
  {
    key: 'champagne',
    label: '香槟暖金',
    swatch: 'linear-gradient(135deg, #fcd34d, #d97706)',
    config: {
      type: 'css',
      colors: ['#fcd34d', '#d97706'],
      thickness: 2,
      effect: 'none',
      glow: false,
    },
  },
];

const VALID_HEX_REGEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function normalizeColorPickerHex(raw, fallback = '#f59e0b') {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  if (/^#[0-9a-f]{8}$/i.test(trimmed)) return trimmed.slice(0, 7);
  if (/^#[0-9a-f]{4}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return fallback;
}

function parseFrameJson(raw) {
  if (!raw) return {};
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parsePxNumber(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = parseFloat(String(val).replace(/px$/i, ''));
  return Number.isFinite(n) ? n : fallback;
}

function extractCssRingConfig(frame) {
  if (Array.isArray(frame.colors) && frame.colors.length > 0) {
    const primary = normalizeColorPickerHex(frame.colors[0], '#f59e0b');
    const secondary = frame.colors[1] ? normalizeColorPickerHex(frame.colors[1], primary) : primary;
    const rawEffect = frame.effect || frame.animation || 'none';
    const effect = ['shimmer', 'breathe', 'none'].includes(rawEffect) ? rawEffect : 'none';
    const thickness = Number(frame.thickness);
    return {
      primaryColor: primary,
      secondaryColor: secondary,
      extraColors: frame.colors.slice(2),
      thickness: [2, 2.5, 3].includes(thickness) ? thickness : 2.5,
      effect,
      glow: Boolean(frame.glow),
    };
  }

  // 兼容旧版 `{ border, shadow, animation }`
  const match = String(frame.borderColor || frame.border || '').match(/#[0-9a-f]{3,8}/i);
  const primary = match ? normalizeColorPickerHex(match[0]) : '#f59e0b';
  const legacyAnim = String(frame.animation || '').toLowerCase();
  const effect =
    legacyAnim === 'spin' || legacyAnim === 'shimmer'
      ? 'shimmer'
      : legacyAnim === 'glow' || legacyAnim === 'pulse' || legacyAnim === 'breathe'
        ? 'breathe'
        : 'none';
  return {
    primaryColor: primary,
    secondaryColor: '#d97706',
    extraColors: [],
    thickness: 2.5,
    effect,
    glow: Boolean(frame.shadow) || effect !== 'none',
  };
}

/**
 * 头像框可视化样式编辑器
 * - 支持「图片头像框」（透明 PNG/WebP/APNG 框图 + 缩放/偏移/旋转微调）
 * - 支持「CSS 渐变光环」（独立装饰层，头像本体静止：静态渐变 / 柔和光晕呼吸 / 流光环绕）
 * - 实时多尺寸预览，高级 JSON 收纳在折叠区
 */
export function AvatarFrameVisualEditor({
  metadata,
  imageUrl,
  onMetadataChange,
  onImageUrlChange,
  previewUser,
}) {
  const [showRawJson, setShowRawJson] = useState(false);

  const parsed = useMemo(() => parseFrameJson(metadata), [metadata]);
  const inferredMode = parsed.type === 'image' || Boolean(parsed.imageUrl) ? 'image' : 'css';
  const [modeOverride, setModeOverride] = useState(null);
  const frameMode = modeOverride || inferredMode;

  const updateFrameObject = (nextObj) => {
    onMetadataChange(JSON.stringify(nextObj, null, 2));
  };

  // 图片框字段值
  const imgUrl = parsed.imageUrl || imageUrl || '';
  const scale = Number(parsed.scale) > 0 ? Number(parsed.scale) : 1.35;
  const xOffsetNum = parsePxNumber(parsed.xOffset, 0);
  const yOffsetNum = parsePxNumber(parsed.yOffset, 0);
  const rotation = Number(parsed.rotation) || 0;
  const opacity = parsed.opacity !== undefined ? Number(parsed.opacity) : 1;

  // CSS 渐变光环字段值
  const cssCfg = useMemo(() => extractCssRingConfig(parsed), [parsed]);
  const [primaryDraft, setPrimaryDraft] = useState(cssCfg.primaryColor);
  const [secondaryDraft, setSecondaryDraft] = useState(cssCfg.secondaryColor);

  useEffect(() => {
    setPrimaryDraft(cssCfg.primaryColor);
    setSecondaryDraft(cssCfg.secondaryColor);
  }, [cssCfg.primaryColor, cssCfg.secondaryColor]);

  const buildImageFrameConfig = (patch = {}) => ({
    type: 'image',
    imageUrl: imgUrl,
    scale,
    xOffset: `${xOffsetNum}px`,
    yOffset: `${yOffsetNum}px`,
    rotation,
    opacity,
    ...patch,
  });

  const buildCssRingObject = ({
    primaryColor = cssCfg.primaryColor,
    secondaryColor = cssCfg.secondaryColor,
    extraColors = cssCfg.extraColors,
    thickness = cssCfg.thickness,
    effect = cssCfg.effect,
    glow = cssCfg.glow,
  } = {}) => {
    const p = normalizeColorPickerHex(primaryColor);
    const s = normalizeColorPickerHex(secondaryColor, p);
    const colors =
      s.toLowerCase() === p.toLowerCase() && extraColors.length === 0
        ? [p]
        : [p, s, ...extraColors];
    return {
      type: 'css',
      colors,
      thickness,
      effect,
      glow,
    };
  };

  const switchMode = (nextMode) => {
    setModeOverride(nextMode);
    if (nextMode === 'image') {
      updateFrameObject(buildImageFrameConfig());
    } else {
      updateFrameObject(
        Array.isArray(parsed.colors) && parsed.colors.length > 0
          ? buildCssRingObject()
          : CSS_PRESETS[0].config
      );
    }
  };

  const handleImageUpload = (url) => {
    onImageUrlChange?.(url);
    updateFrameObject(buildImageFrameConfig({ imageUrl: url }));
  };

  const updateImageField = (patch) => {
    updateFrameObject(buildImageFrameConfig(patch));
  };

  const updateCssStyle = (patch) => {
    updateFrameObject(buildCssRingObject(patch));
  };

  return (
    <div className="space-y-3.5 rounded-lg border border-border bg-muted/20 p-3.5">
      {/* 顶部：模式切换 + 实时多尺寸预览 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1.5">
          <div className="text-sm font-medium">头像框样式设计</div>
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => switchMode('image')}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer',
                frameMode === 'image'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              图片框 (PNG/APNG)
            </button>
            <button
              type="button"
              onClick={() => switchMode('css')}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer',
                frameMode === 'css'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Sparkles className="h-3.5 w-3.5" />
              CSS 渐变光环
            </button>
          </div>
        </div>

        {/* 多尺寸实时上身预览 */}
        <div className="flex items-center gap-4 rounded-lg border border-border/60 bg-background px-4 py-3 shrink-0 self-start sm:self-auto">
          <UserAvatar
            name={previewUser?.name || previewUser?.username || 'Preview'}
            size="xl"
            url={previewUser?.avatar}
            frameMetadata={metadata || null}
          />
          <UserAvatar
            name={previewUser?.name || previewUser?.username || 'Preview'}
            size="md"
            url={previewUser?.avatar}
            frameMetadata={metadata || null}
          />
          <UserAvatar
            name={previewUser?.name || previewUser?.username || 'Preview'}
            size="sm"
            url={previewUser?.avatar}
            frameMetadata={metadata || null}
          />
        </div>
      </div>

      {/* 模式 A：图片头像框 */}
      {frameMode === 'image' ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">上传透明底头像框图（自动同步为商品展示图）</Label>
            <ImageUpload
              value={imgUrl}
              onChange={handleImageUpload}
              category="frames"
              placeholder="点击或拖拽上传 PNG / WebP / APNG 透明头像框"
            />
            <Input
              value={imgUrl}
              onChange={(e) => handleImageUpload(e.target.value)}
              placeholder="或直接粘贴框图 URL（例如 /uploads/frames/xxx.png）"
              className="text-xs h-8 bg-background"
              spellCheck={false}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">
                缩放比例 ({scale.toFixed(2)}x)
              </Label>
              <Input
                type="number"
                min="0.8"
                max="2.2"
                step="0.05"
                value={scale}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) updateImageField({ scale: val });
                }}
                className="h-8 text-xs tabular-nums bg-background"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">水平偏移 (px)</Label>
              <Input
                type="number"
                min="-40"
                max="40"
                step="1"
                value={xOffsetNum}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  updateImageField({ xOffset: `${Number.isFinite(val) ? val : 0}px` });
                }}
                className="h-8 text-xs tabular-nums bg-background"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">垂直偏移 (px)</Label>
              <Input
                type="number"
                min="-40"
                max="40"
                step="1"
                value={yOffsetNum}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  updateImageField({ yOffset: `${Number.isFinite(val) ? val : 0}px` });
                }}
                className="h-8 text-xs tabular-nums bg-background"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">旋转角度 (°)</Label>
              <Input
                type="number"
                min="-180"
                max="180"
                step="5"
                value={rotation}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  updateImageField({ rotation: Number.isFinite(val) ? val : 0 });
                }}
                className="h-8 text-xs tabular-nums bg-background"
              />
            </div>
          </div>
        </div>
      ) : (
        /* 模式 B：CSS 渐变光环（独立装饰层，头像本体静止） */
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">精选光环预设</Label>
            <div className="flex flex-wrap gap-1.5">
              {CSS_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => updateFrameObject(preset.config)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted/60 transition-colors cursor-pointer"
                >
                  <span
                    className="h-3 w-3 rounded-full shrink-0"
                    style={{ background: preset.swatch }}
                  />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">主色</Label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={cssCfg.primaryColor}
                  onChange={(e) => {
                    setPrimaryDraft(e.target.value);
                    updateCssStyle({ primaryColor: e.target.value, extraColors: [] });
                  }}
                  className="h-8 w-9 rounded border border-border bg-background p-0.5 cursor-pointer shrink-0"
                />
                <Input
                  value={primaryDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPrimaryDraft(val);
                    if (VALID_HEX_REGEX.test(val.trim())) {
                      updateCssStyle({ primaryColor: val.trim(), extraColors: [] });
                    }
                  }}
                  onBlur={() => {
                    if (!VALID_HEX_REGEX.test(primaryDraft.trim())) {
                      setPrimaryDraft(cssCfg.primaryColor);
                    }
                  }}
                  placeholder="#f59e0b"
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">渐变辅色（与主色相同即纯色）</Label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={cssCfg.secondaryColor}
                  onChange={(e) => {
                    setSecondaryDraft(e.target.value);
                    updateCssStyle({ secondaryColor: e.target.value, extraColors: [] });
                  }}
                  className="h-8 w-9 rounded border border-border bg-background p-0.5 cursor-pointer shrink-0"
                />
                <Input
                  value={secondaryDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSecondaryDraft(val);
                    if (VALID_HEX_REGEX.test(val.trim())) {
                      updateCssStyle({ secondaryColor: val.trim(), extraColors: [] });
                    }
                  }}
                  onBlur={() => {
                    if (!VALID_HEX_REGEX.test(secondaryDraft.trim())) {
                      setSecondaryDraft(cssCfg.secondaryColor);
                    }
                  }}
                  placeholder="#d97706"
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">动态效果（仅外环，头像静止）</Label>
              <Select
                value={cssCfg.effect}
                onValueChange={(v) => updateCssStyle({ effect: v })}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">静态渐变环（克制耐看）</SelectItem>
                  <SelectItem value="breathe">柔和光晕呼吸</SelectItem>
                  <SelectItem value="shimmer">流光环绕渐变</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">光环粗细</Label>
              <Select
                value={String(cssCfg.thickness)}
                onValueChange={(v) => updateCssStyle({ thickness: Number(v) })}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">纤细 (2px)</SelectItem>
                  <SelectItem value="2.5">标准 (2.5px)</SelectItem>
                  <SelectItem value="3">饱满 (3px)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 h-8">
              <Label htmlFor="frameGlowSwitch" className="text-xs cursor-pointer">
                外圈柔光
              </Label>
              <Switch
                id="frameGlowSwitch"
                checked={cssCfg.glow}
                onCheckedChange={(checked) => updateCssStyle({ glow: checked })}
              />
            </div>
          </div>
        </div>
      )}

      {/* 折叠的高级 JSON 微调 */}
      <div className="border-t border-border/60 pt-2">
        <button
          type="button"
          onClick={() => setShowRawJson((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <Code2 className="h-3.5 w-3.5" />
          高级：直接编辑样式 JSON
          <ChevronDown
            className={cn('h-3.5 w-3.5 transition-transform', showRawJson && 'rotate-180')}
          />
        </button>

        {showRawJson && (
          <div className="mt-2 space-y-1.5">
            <div className="flex justify-end">
              <JsonFormatActions
                value={metadata}
                onFormat={(formatted) => onMetadataChange(formatted)}
              />
            </div>
            <Textarea
              value={metadata}
              onChange={(e) => onMetadataChange(e.target.value)}
              placeholder="输入头像框样式 JSON..."
              rows={4}
              spellCheck={false}
              className="font-mono text-xs resize-y bg-background"
            />
          </div>
        )}
      </div>
    </div>
  );
}
