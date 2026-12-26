'use client';

import React from 'react';
import { Award, Calendar, Zap } from 'lucide-react';
import { Badge as ShadcnBadge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';
import { useOptionalDefaultCurrencyName } from '@/extensions/client';
import {
  getBadgeDescription,
  getBadgeEffectItems,
  parseBadgeMetadata,
} from '../utils/badgeHelpers';

const SIZE_MAP = {
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
  xl: 'w-8 h-8',
  '2xl': 'w-10 h-10',
};

/**
 * 通用小勋章组件（用于帖子作者栏、个人主页等位置）
 * @param {Object} props
 * @param {Object} props.badge - 勋章数据 (可能是 userBadge.badge 或直接是 badge 对象)
 * @param {Object} props.userBadge - 用户勋章关联数据 (包含 earnedAt 等), 可选
 * @param {string} props.size - 尺寸: 'sm' (16px), 'md' (20px), 'lg' (24px), 'xl' (32px), '2xl' (40px)
 * @param {boolean} props.showTooltip - 是否显示详情提示框
 * @param {string} props.className - 额外样式
 */
export default function Badge({
  badge,
  userBadge,
  size = 'md',
  showTooltip = true,
  className = '',
}) {
  const currencyName = useOptionalDefaultCurrencyName();

  // 兼容直接传 badge 或包裹了 userBadge.badge 的数据结构
  const badgeData = userBadge?.badge || badge || userBadge;
  const earnedAt = userBadge?.earnedAt || badge?.earnedAt;

  if (!badgeData) return null;

  const metadata = parseBadgeMetadata(badgeData);
  const badgeName = badgeData.name || badgeData.itemName || '勋章';
  const iconUrl = badgeData.iconUrl || metadata.iconUrl;
  const description = getBadgeDescription(badgeData);
  const effectItems = getBadgeEffectItems(badgeData, currencyName);
  const hasEffects = effectItems.length > 0;
  const sizeClass = SIZE_MAP[size] || SIZE_MAP.md;

  const renderBadgeContent = () => {
    if (iconUrl) {
      return (
        <div className={cn('relative inline-flex items-center justify-center', sizeClass, className)}>
          <img
            src={iconUrl}
            alt={badgeName}
            className="w-full h-full object-contain"
          />
        </div>
      );
    }

    if (metadata.color) {
      return (
        <ShadcnBadge
          variant="outline"
          className={cn(
            size === 'sm' ? 'text-[10px] px-1 py-0' : 'text-xs px-2 py-0.5',
            className
          )}
          style={{
            backgroundColor: metadata.backgroundColor || 'transparent',
            borderColor: metadata.color,
            color: metadata.color,
          }}
        >
          {metadata.icon && <span className="mr-1">{metadata.icon}</span>}
          {badgeName}
        </ShadcnBadge>
      );
    }

    return (
      <div className={cn('inline-flex items-center justify-center text-amber-500', sizeClass, className)}>
        <Award className="w-full h-full" />
      </div>
    );
  };

  const content = renderBadgeContent();

  if (!showTooltip) return content;

  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <div className="cursor-default inline-flex items-center">
          {content}
        </div>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        sideOffset={6}
        arrowClassName="bg-popover fill-popover"
        className="w-64 p-3.5 rounded-xl bg-popover text-popover-foreground border border-border shadow-lg text-left"
      >
        <div className="space-y-2.5">
          {/* 顶部图标 + 标题/时间 */}
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 shrink-0 rounded-lg bg-muted/40 border border-border/50 flex items-center justify-center p-1.5">
              {iconUrl ? (
                <img
                  src={iconUrl}
                  alt={badgeName}
                  className="h-full w-full object-contain drop-shadow-xs"
                />
              ) : (
                <Award className="h-6 w-6 text-amber-500" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-semibold text-sm leading-snug text-popover-foreground break-words">
                {badgeName}
              </div>
              {earnedAt && (
                <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                  <Calendar className="h-3 w-3 shrink-0 opacity-75" />
                  <span>
                    获得于 <Time date={earnedAt} format="YYYY.MM.DD" />
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 简介 */}
          {description && (
            <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap break-words">
              {description}
            </p>
          )}

          {/* 佩戴增益 */}
          {hasEffects && (
            <div className="pt-2 border-t border-border/60 space-y-1">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                <Zap className="h-3 w-3 fill-current" />
                <span>佩戴增益</span>
              </div>
              <ul className="space-y-1 text-xs text-muted-foreground list-none">
                {effectItems.map((effect) => (
                  <li key={effect.key} className="flex items-center gap-1.5 tabular-nums">
                    <span className="h-1 w-1 rounded-full bg-amber-500 shrink-0" />
                    <span>{effect.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
