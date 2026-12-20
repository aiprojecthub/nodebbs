import { useMemo } from 'react';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getImageUrl } from '@/utils/image';
import { generateAvatarColor } from '@/utils/color';

// 尺寸映射（提升到模块级别，避免每次渲染重新创建）
const SIZE_CLASSES = {
  xs: 'h-6 w-6 text-xs',
  sm: 'h-8 w-8 text-sm',
  md: 'h-10 w-10 text-base',
  lg: 'h-12 w-12 text-lg',
  xl: 'h-16 w-16 text-xl',
};

// 小尺寸头像自动收敛光环粗细与内缝，确保 24px/32px 下依然精致不臃肿
const RING_METRICS = {
  xs: { maxThickness: 1.5, innerGap: '1px', glowBlur: '3px' },
  sm: { maxThickness: 2, innerGap: '1.5px', glowBlur: '4px' },
  md: { maxThickness: 2.5, innerGap: '2px', glowBlur: '5px' },
  lg: { maxThickness: 3, innerGap: '2px', glowBlur: '6px' },
  xl: { maxThickness: 3.5, innerGap: '2.5px', glowBlur: '8px' },
};

const HEX_COLOR_RE = /#[0-9a-f]{3,8}/gi;

/**
 * 将新版 CSS 环配置或历史 `{ border, shadow, animation }` 配置归一化为分层光环参数
 */
function normalizeCssRing(frame) {
  if (!frame || typeof frame !== 'object') return null;

  // 新版配置：{ type: 'css', colors: ['#...', '#...'], thickness, effect, glow }
  if (Array.isArray(frame.colors) && frame.colors.length > 0) {
    const colors = frame.colors
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter(Boolean)
      .slice(0, 4);
    if (colors.length === 0) return null;

    const rawEffect = frame.effect || frame.animation || 'none';
    const effect = ['shimmer', 'breathe', 'none'].includes(rawEffect) ? rawEffect : 'none';
    const thickness = Number(frame.thickness);

    return {
      colors,
      thickness: Number.isFinite(thickness) && thickness > 0 ? Math.min(4, Math.max(1.5, thickness)) : 2.5,
      effect,
      glow: Boolean(frame.glow),
      rounded: frame.rounded !== false,
    };
  }

  // 兼容旧版配置：{ border, borderColor, borderWidth, shadow, animation }
  const hasLegacyCss = Boolean(frame.border || frame.borderColor || frame.borderWidth || frame.shadow);
  if (!hasLegacyCss) return null;

  const extractedColors = [];
  for (const field of [frame.borderColor, frame.border, frame.shadow]) {
    if (typeof field !== 'string') continue;
    const matches = field.match(HEX_COLOR_RE);
    if (matches) {
      for (const hex of matches) {
        if (!extractedColors.includes(hex)) extractedColors.push(hex);
      }
    }
  }
  const fallbackColor = extractedColors.length > 0 ? extractedColors.slice(0, 3) : ['#f59e0b'];

  let thickness = 2.5;
  if (frame.borderWidth) {
    const n = parseFloat(String(frame.borderWidth));
    if (Number.isFinite(n) && n > 0) thickness = Math.min(4, Math.max(1.5, n));
  } else if (typeof frame.border === 'string') {
    const m = frame.border.match(/(\d+(?:\.\d+)?)px/i);
    if (m) thickness = Math.min(4, Math.max(1.5, parseFloat(m[1])));
  }

  const legacyAnim = String(frame.animation || '').toLowerCase();
  const effect =
    legacyAnim === 'spin' || legacyAnim === 'shimmer'
      ? 'shimmer'
      : legacyAnim === 'glow' || legacyAnim === 'pulse' || legacyAnim === 'breathe'
        ? 'breathe'
        : 'none';

  return {
    colors: fallbackColor,
    thickness,
    effect,
    glow: Boolean(frame.shadow) || effect === 'breathe',
    rounded: frame.rounded !== false,
  };
}

/**
 * 构建光环渐变背景（单色自动配出流光渐变；多色无缝首尾闭合）
 */
function buildRingGradient(colors, isConic) {
  if (isConic) {
    const stops =
      colors.length === 1
        ? [colors[0], `${colors[0]}33`, `${colors[0]}cc`, `${colors[0]}33`, colors[0]]
        : [...colors, colors[0]];
    return `conic-gradient(from 0deg, ${stops.join(', ')})`;
  }
  if (colors.length === 1) {
    return colors[0];
  }
  return `linear-gradient(135deg, ${colors.join(', ')})`;
}

/**
 * 用户头像组件（支持图片头像框与分层 CSS 光环框）
 * @param {string} url - 头像 URL（可以是完整 URL 或相对路径）
 * @param {string} name - 用户名（用于生成 fallback 和 alt）
 * @param {string} size - 尺寸大小，可选值：'xs', 'sm', 'md', 'lg', 'xl'
 * @param {string} className - 额外的 CSS 类名
 * @param {object|string} frameMetadata - 头像框元数据（来自装备的头像框商品）
 * @param {string} modifiers - 图片处理参数
 */
export default function UserAvatar({
  url,
  name,
  size = 'md',
  className = '',
  frameMetadata = null,
  modifiers = 'embed,f_webp,s_200x200',
}) {
  // 处理头像 URL（使用 getImageUrl 工具函数）
  const avatarUrl = useMemo(() => {
    return getImageUrl(url, modifiers);
  }, [url, modifiers]);

  // 缓存解析后的头像框元数据
  const frame = useMemo(() => {
    if (!frameMetadata) return null;
    try {
      let parsed = typeof frameMetadata === 'string' ? JSON.parse(frameMetadata) : frameMetadata;
      if (typeof parsed === 'string') parsed = JSON.parse(parsed);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (error) {
      console.error('解析头像框元数据失败:', error);
      return null;
    }
  }, [frameMetadata]);

  // 判断头像框类型
  const isImageFrame = frame?.type === 'image' || !!frame?.imageUrl;

  // 归一化 CSS 光环配置
  const cssRing = useMemo(() => {
    if (!frame || isImageFrame) return null;
    return normalizeCssRing(frame);
  }, [frame, isImageFrame]);

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const ringMetric = RING_METRICS[size] || RING_METRICS.md;

  // 生成 fallback 内容
  const fallbackContent = name
    ? name.charAt(0).toUpperCase()
    : <User className="h-1/2 w-1/2" />;

  const altText = name || '用户头像';

  // 抽取的头像渲染函数，消除重复代码
  const renderAvatar = (avatarClassName = '') => {
    const bgColor = !avatarUrl ? generateAvatarColor(name) : null;

    return (
      <Avatar className={cn('w-full h-full', avatarClassName)}>
        {avatarUrl && (
          <AvatarImage
            src={avatarUrl}
            alt={altText}
            className="object-cover"
          />
        )}
        <AvatarFallback
          className={bgColor ? 'text-white' : 'bg-muted text-muted-foreground'}
          style={bgColor ? { background: bgColor } : undefined}
        >
          {fallbackContent}
        </AvatarFallback>
      </Avatar>
    );
  };

  // 图片头像框
  if (isImageFrame) {
    const scale = frame.scale || 1.35;
    const xOffset = frame.xOffset || '0px';
    const yOffset = frame.yOffset || '0px';
    const rotation = frame.rotation || 0;
    const opacity = frame.opacity ?? 1;

    return (
      <div className={cn('relative inline-flex items-center justify-center', sizeClass, className)}>
        {renderAvatar()}
        <img
          src={frame.imageUrl}
          alt="头像框"
          className="absolute pointer-events-none select-none z-[1] max-w-none"
          style={{
            width: `${scale * 100}%`,
            height: `${scale * 100}%`,
            top: '50%',
            left: '50%',
            transform: `translate(calc(-50% + ${xOffset}), calc(-50% + ${yOffset})) rotate(${rotation}deg)`,
            mixBlendMode: frame.blendMode || 'normal',
            opacity,
          }}
        />
      </div>
    );
  }

  // 分层 CSS 光环头像框（光环与光晕位于独立装饰层，头像本体完全静止）
  if (cssRing) {
    const effectiveThickness = Math.min(cssRing.thickness, ringMetric.maxThickness);
    const isShimmer = cssRing.effect === 'shimmer';
    const isBreathe = cssRing.effect === 'breathe';
    const radiusClass = cssRing.rounded ? 'rounded-full' : 'rounded-xl';
    const ringBackground = buildRingGradient(cssRing.colors, isShimmer);
    const haloBackground = buildRingGradient(cssRing.colors, false);

    return (
      <div
        className={cn(
          'relative isolate inline-flex items-center justify-center shrink-0',
          sizeClass,
          className
        )}
      >
        {/* 外圈柔和光晕层（仅开启 glow 或 breathe 时渲染，完全独立于头像） */}
        {(cssRing.glow || isBreathe) && (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none select-none absolute -inset-[2px]',
              radiusClass,
              isBreathe ? 'avatar-frame-breathe' : 'opacity-50'
            )}
            style={{
              background: haloBackground,
              filter: `blur(${ringMetric.glowBlur})`,
            }}
          />
        )}

        {/* 光环裁切层（负责承载静态渐变或旋转流光环） */}
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none select-none absolute inset-0 overflow-hidden',
            radiusClass
          )}
          style={{
            inset: `-${effectiveThickness}px`,
          }}
        >
          {isShimmer ? (
            <span
              className="avatar-frame-shimmer absolute -inset-[25%] block"
              style={{ background: ringBackground }}
            />
          ) : (
            <span
              className="absolute inset-0 block"
              style={{ background: ringBackground }}
            />
          )}
        </span>

        {/* 头像本体层（带背景呼吸缝隙，确保亮暗主题下边缘锐利且纹丝不动） */}
        <div
          className={cn('relative z-[1] w-full h-full bg-background', radiusClass)}
          style={{ padding: ringMetric.innerGap }}
        >
          {renderAvatar()}
        </div>
      </div>
    );
  }

  // 无头像框的默认渲染
  return renderAvatar(cn(sizeClass, className));
}
