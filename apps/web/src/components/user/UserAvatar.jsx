import { useMemo } from 'react';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getImageUrl } from '@/utils/image';
import { generateAvatarColor } from '@/utils/color';
import {
  parseAvatarFrameMetadata,
  isImageAvatarFrame,
  normalizeImageFrameConfig,
  normalizeCssRing,
  buildRingGradient,
} from '@/utils/avatarFrame';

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

/**
 * 用户头像组件（支持图片头像框与分层 CSS 光环框）
 */
export default function UserAvatar({
  url,
  name,
  size = 'md',
  className = '',
  frameMetadata = null,
  modifiers = 'embed,f_webp,s_200x200',
}) {
  const avatarUrl = useMemo(() => getImageUrl(url, modifiers), [url, modifiers]);
  const frame = useMemo(() => parseAvatarFrameMetadata(frameMetadata), [frameMetadata]);
  const isImageFrame = isImageAvatarFrame(frame);
  const cssRing = useMemo(
    () => (!frame || isImageFrame ? null : normalizeCssRing(frame)),
    [frame, isImageFrame]
  );

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const ringMetric = RING_METRICS[size] || RING_METRICS.md;

  const fallbackContent = name ? name.charAt(0).toUpperCase() : <User className="h-1/2 w-1/2" />;
  const altText = name || '用户头像';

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

  if (isImageFrame && frame?.imageUrl) {
    const imgCfg = normalizeImageFrameConfig(frame);

    return (
      <div className={cn('relative inline-flex items-center justify-center', sizeClass, className)}>
        {renderAvatar()}
        <img
          src={imgCfg.imageUrl}
          alt="头像框"
          className="absolute pointer-events-none select-none z-[1] max-w-none"
          style={{
            width: `${imgCfg.scale * 100}%`,
            height: `${imgCfg.scale * 100}%`,
            left: '50%',
            top: '50%',
            transform: `translate(calc(-50% + ${imgCfg.xOffset}), calc(-50% + ${imgCfg.yOffset})) rotate(${imgCfg.rotation}deg)`,
            opacity: imgCfg.opacity,
          }}
        />
      </div>
    );
  }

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

        <div
          className={cn('relative z-[1] w-full h-full bg-background', radiusClass)}
          style={{ padding: ringMetric.innerGap }}
        >
          {renderAvatar()}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('inline-block shrink-0', sizeClass, className)}>
      {renderAvatar()}
    </div>
  );
}
