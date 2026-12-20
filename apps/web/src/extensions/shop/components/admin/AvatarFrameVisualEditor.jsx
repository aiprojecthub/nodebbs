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
    key: 'gold',
    label: '流光金',
    color: '#f59e0b',
    config: {
      border: '3px solid #f59e0b',
      shadow: '0 0 12px rgba(245, 158, 11, 0.65)',
      animation: 'glow',
    },
  },
  {
    key: 'purple',
    label: '霓虹紫',
    color: '#a855f7',
    config: {
      border: '3px solid #a855f7',
      shadow: '0 0 14px rgba(168, 85, 247, 0.7)',
      animation: 'glow',
    },
  },
  {
    key: 'emerald',
    label: '翡翠青',
    color: '#10b981',
    config: {
      border: '3px solid #10b981',
      shadow: '0 0 12px rgba(16, 185, 129, 0.6)',
      animation: 'pulse',
    },
  },
  {
    key: 'crimson',
    label: '烈焰红',
    color: '#ef4444',
    config: {
      border: '3px solid #ef4444',
      shadow: '0 0 14px rgba(239, 68, 68, 0.65)',
      animation: 'glow',
    },
  },
  {
    key: 'sky',
    label: '冰晶蓝',
    color: '#0ea5e9',
    config: {
      border: '3px solid #0ea5e9',
      shadow: '0 0 12px rgba(14, 165, 233, 0.65)',
      animation: 'glow',
    },
  },
  {
    key: 'rose',
    label: '樱花粉',
    color: '#ec4899',
    config: {
      border: '3px solid #ec4899',
      shadow: '0 0 12px rgba(236, 72, 153, 0.6)',
      animation: 'pulse',
    },
  },
];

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

function extractCssColor(frame) {
  if (frame.borderColor && VALID_HEX_REGEX.test(frame.borderColor)) {
    return frame.borderColor;
  }
  const match = String(frame.border || '').match(/#[0-9a-f]{3,8}/i);
  return match && VALID_HEX_REGEX.test(match[0]) ? match[0] : '#f59e0b';
}

function extractCssWidth(frame) {
  if (frame.borderWidth) {
    const n = parsePxNumber(frame.borderWidth, 3);
    return Math.min(6, Math.max(1, Math.round(n)));
  }
  const match = String(frame.border || '').match(/(\d+(?:\.\d+)?)px/i);
  return match ? Math.min(6, Math.max(1, Math.round(Number(match[1])))) : 3;
}

/**
 * 头像框可视化样式编辑器
 * - 支持「图片头像框」（透明 PNG/WebP 框图 + 缩放/偏移/旋转微调）与「CSS 光环框」（预设 + 颜色/粗细/发光/动效）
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

  // CSS 光环字段值
  const cssColor = extractCssColor(parsed);
  const cssWidth = extractCssWidth(parsed);
  const cssHasShadow = Boolean(parsed.shadow);
  const cssAnimation = parsed.animation || 'none';
  const [cssColorDraft, setCssColorDraft] = useState(cssColor);

  useEffect(() => {
    setCssColorDraft(cssColor);
  }, [cssColor]);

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

  const switchMode = (nextMode) => {
    setModeOverride(nextMode);
    if (nextMode === 'image') {
      updateFrameObject(buildImageFrameConfig());
    } else {
      const color = normalizeColorPickerHex(extractCssColor(parsed));
      const width = extractCssWidth(parsed);
      setCssColorDraft(color);
      updateFrameObject({
        border: `${width}px solid ${color}`,
        shadow: parsed.shadow || `0 0 12px ${color}99`,
        animation: parsed.animation || 'glow',
      });
    }
  };

  const handleImageUpload = (url) => {
    onImageUrlChange?.(url);
    updateFrameObject(buildImageFrameConfig({ imageUrl: url }));
  };

  const updateImageField = (patch) => {
    updateFrameObject(buildImageFrameConfig(patch));
  };

  const updateCssStyle = ({ color = cssColor, width = cssWidth, shadow = cssHasShadow, animation = cssAnimation }) => {
    const safeColor = normalizeColorPickerHex(color);
    const next = {
      border: `${width}px solid ${color}`,
      ...(shadow ? { shadow: `0 0 12px ${safeColor}aa` } : {}),
      ...(animation && animation !== 'none' ? { animation } : {}),
    };
    updateFrameObject(next);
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
              图片框 (PNG/WebP)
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
              CSS 光环框
            </button>
          </div>
        </div>

        {/* 多尺寸实时上身预览 */}
        <div className="flex items-center gap-3.5 rounded-lg border border-border/60 bg-background px-3.5 py-2.5 shrink-0 self-start sm:self-auto">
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
        /* 模式 B：CSS 光环框 */
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">一键配色预设</Label>
            <div className="flex flex-wrap gap-1.5">
              {CSS_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => updateFrameObject(preset.config)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted/60 transition-colors cursor-pointer"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: preset.color }}
                  />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">光环颜色</Label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={normalizeColorPickerHex(cssColor)}
                  onChange={(e) => {
                    setCssColorDraft(e.target.value);
                    updateCssStyle({ color: e.target.value });
                  }}
                  className="h-8 w-9 rounded border border-border bg-background p-0.5 cursor-pointer"
                />
                <Input
                  value={cssColorDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCssColorDraft(val);
                    if (VALID_HEX_REGEX.test(val.trim())) {
                      updateCssStyle({ color: val.trim() });
                    }
                  }}
                  onBlur={() => {
                    if (!VALID_HEX_REGEX.test(cssColorDraft.trim())) {
                      setCssColorDraft(cssColor);
                    }
                  }}
                  placeholder="#f59e0b"
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">边框粗细</Label>
              <Select
                value={String(cssWidth)}
                onValueChange={(v) => updateCssStyle({ width: Number(v) })}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2px（纤细）</SelectItem>
                  <SelectItem value="3">3px（标准）</SelectItem>
                  <SelectItem value="4">4px（加粗）</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">动态效果</Label>
              <Select
                value={cssAnimation}
                onValueChange={(v) => updateCssStyle({ animation: v })}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">静态无动效</SelectItem>
                  <SelectItem value="glow">呼吸光晕</SelectItem>
                  <SelectItem value="pulse">轻柔脉冲</SelectItem>
                  <SelectItem value="spin">缓慢旋转</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 h-8">
              <Label htmlFor="frameGlowSwitch" className="text-xs cursor-pointer">
                外发光
              </Label>
              <Switch
                id="frameGlowSwitch"
                checked={cssHasShadow}
                onCheckedChange={(checked) => updateCssStyle({ shadow: checked })}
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
