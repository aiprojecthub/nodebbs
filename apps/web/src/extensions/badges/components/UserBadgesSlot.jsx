'use client';

import UserBadge from './Badge';
import { cn } from '@/lib/utils';

/**
 * 通用用户勋章列表插槽组件
 * 供排行榜、用户卡片等跨扩展/模块位置通过 <ExtensionSlot name="user.badges" /> 消费，
 * 避免直接硬引用 badges 扩展组件导致按需裁剪失败。
 */
export function UserBadgesSlot({
  badges = [],
  max,
  size = 'md',
  className,
  itemClassName = 'transition-transform hover:scale-110',
}) {
  if (!Array.isArray(badges) || badges.length === 0) return null;

  const visibleBadges =
    typeof max === 'number' && max > 0 ? badges.slice(0, max) : badges;
  const extraCount = Math.max(0, badges.length - visibleBadges.length);

  return (
    <div className={cn('flex items-center gap-1.5 flex-wrap', className)}>
      {visibleBadges.map((item) => {
        const badgeObj = item.badge || item;
        return (
          <UserBadge
            key={badgeObj.id || badgeObj.slug}
            badge={badgeObj}
            userBadge={item.badge ? item : null}
            size={size}
            className={itemClassName}
          />
        );
      })}
      {extraCount > 0 && (
        <span className="text-[11px] text-muted-foreground tabular-nums">
          +{extraCount}
        </span>
      )}
    </div>
  );
}
