'use client';

import React from 'react';
import { Lock, Zap, Award, Eye, EyeOff, Clock, Calendar } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge as UiBadge } from '@/components/ui/badge';
import Time from '@/components/common/Time';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useOptionalDefaultCurrencyName } from '@/extensions/client';
import {
  getBadgeConditionText,
  getBadgeDescription,
  getBadgeEffectItems,
  isDistinctConditionText,
} from '../utils/badgeHelpers';

/**
 * 勋章卡片组件（上图下文实底卡片 + 轻量 Hover Tooltip + 点击打开详情弹窗）
 * @param {Object} props
 * @param {Object} props.badge - 勋章数据
 * @param {boolean} [props.isUnlocked=false] - 是否已解锁
 * @param {boolean} [props.isDisplayed=true] - 是否设置为展示（已解锁时有效）
 * @param {number} [props.userBadgeId] - 用户勋章记录ID（用于更新展示设置）
 * @param {function} [props.onToggleDisplay] - 切换展示状态的回调
 * @param {function} [props.onSelect] - 点击卡片查看详情的回调
 * @param {boolean} [props.isUpdating=false] - 是否正在更新中
 */
export default function BadgeCard({
  badge,
  isUnlocked = false,
  isDisplayed = true,
  userBadgeId,
  onToggleDisplay,
  onSelect,
  isUpdating = false,
}) {
  const currencyName = useOptionalDefaultCurrencyName();

  const description = getBadgeDescription(badge);
  const conditionText = getBadgeConditionText(badge);
  const showSeparateCondition = isDistinctConditionText(description, conditionText);
  const effectItems = getBadgeEffectItems(badge, currencyName);
  const hasEffects = effectItems.length > 0;

  const handleToggle = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (onToggleDisplay && userBadgeId && !isUpdating) {
      onToggleDisplay(userBadgeId, !isDisplayed);
    }
  };

  const handleToggleKeyDown = (e) => {
    e.stopPropagation();
  };

  const handleCardClick = () => {
    onSelect?.(badge);
  };

  const handleCardKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect?.(badge);
    }
  };

  const cardSubtitle = description || conditionText || '探索社区以解锁此勋章';

  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>
        <Card
          role={onSelect ? 'button' : undefined}
          tabIndex={onSelect ? 0 : undefined}
          onClick={onSelect ? handleCardClick : undefined}
          onKeyDown={onSelect ? handleCardKeyDown : undefined}
          aria-label={onSelect ? `查看勋章详情：${badge.name}` : undefined}
          className={cn(
            'group relative flex flex-col h-full overflow-hidden p-0 gap-0 shadow-sm transition-colors',
            onSelect && 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            isUnlocked
              ? 'border-border/60 hover:border-primary/40'
              : 'border-border/50 hover:border-border'
          )}
        >
          {/* 顶部视觉预览区 + 状态角标 */}
          <div
            className={cn(
              'relative w-full aspect-square border-b flex items-center justify-center overflow-hidden p-4',
              isUnlocked
                ? 'bg-primary/5 border-primary/15'
                : 'bg-muted/25 border-border/40'
            )}
          >
            {/* 左上角：佩戴增益标识 */}
            <div className="absolute top-2 left-2 z-10">
              {hasEffects && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25 backdrop-blur-xs px-1.5 py-0.5 text-[10px] md:text-[11px] font-medium">
                  <Zap className="h-3 w-3 fill-current shrink-0" />
                  增益
                </span>
              )}
            </div>

            {/* 右上角：展示开关（已解锁）或 未解锁标 */}
            <div className="absolute top-2 right-2 z-10">
              {isUnlocked && onToggleDisplay ? (
                <button
                  type="button"
                  onClick={handleToggle}
                  onKeyDown={handleToggleKeyDown}
                  disabled={isUpdating}
                  aria-label={isDisplayed ? '当前展示中，点击隐藏' : '当前已隐藏，点击展示'}
                  title={isDisplayed ? '主页展示中（点击隐藏）' : '已隐藏（点击展示）'}
                  className={cn(
                    'inline-flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-xs transition-colors active:scale-[0.96]',
                    isDisplayed
                      ? 'bg-background/90 text-primary border-primary/25 hover:bg-primary/10'
                      : 'bg-background/85 text-muted-foreground border-border/60 hover:text-foreground hover:bg-background',
                    isUpdating ? 'opacity-50 cursor-not-allowed animate-pulse' : 'cursor-pointer'
                  )}
                >
                  {isDisplayed ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
              ) : !isUnlocked ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-background/85 backdrop-blur-xs border border-border/60 px-1.5 py-0.5 text-[10px] md:text-[11px] text-muted-foreground">
                  <Lock className="h-2.5 w-2.5 shrink-0" />
                  未解锁
                </span>
              ) : null}
            </div>

            {/* 勋章主体图标 */}
            {badge.iconUrl ? (
              <img
                src={badge.iconUrl}
                alt={badge.name}
                className={cn(
                  'h-20 w-20 sm:h-24 sm:w-24 object-contain drop-shadow-sm transition-transform duration-300 group-hover:scale-105',
                  !isUnlocked && 'grayscale opacity-55'
                )}
              />
            ) : (
              <Award
                className={cn(
                  'h-12 w-12',
                  isUnlocked ? 'text-primary/60' : 'text-muted-foreground/35'
                )}
              />
            )}
          </div>

          {/* 底部信息区：2 行完整标题 + 状态/条件摘要 */}
          <div className="flex-1 flex flex-col p-3 md:p-3.5 text-center">
            <h3
              className={cn(
                'text-sm md:text-[15px] font-semibold leading-snug line-clamp-2 break-words transition-colors group-hover:text-primary',
                isUnlocked ? 'text-foreground' : 'text-muted-foreground'
              )}
              title={badge.name}
            >
              {badge.name}
            </h3>

            <div className="mt-1.5 flex-1 flex flex-col items-center justify-end gap-1">
              {isUnlocked ? (
                <>
                  <div className="flex flex-wrap items-center justify-center gap-1">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border',
                        isDisplayed
                          ? 'bg-primary/8 text-primary border-primary/15'
                          : 'bg-muted/60 text-muted-foreground border-border/60'
                      )}
                    >
                      <Award className="h-3 w-3 shrink-0" />
                      {isDisplayed ? '已获得' : '已隐藏'}
                    </span>
                  </div>
                  {badge.expiresAt && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                      <Clock className="h-3 w-3 shrink-0" />
                      <Time date={badge.expiresAt} fromNow />到期
                    </span>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2 min-h-[2.25rem] break-words">
                  {cardSubtitle}
                </p>
              )}
            </div>
          </div>
        </Card>
      </TooltipTrigger>

      <TooltipContent
        side="top"
        sideOffset={8}
        arrowClassName="bg-popover fill-popover"
        className="w-64 p-3.5 rounded-xl bg-popover text-popover-foreground border border-border shadow-lg text-left"
      >
        <div className="space-y-2.5">
          {/* 标题 + 状态 */}
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-sm leading-snug text-popover-foreground break-words">
              {badge.name}
            </div>
            <UiBadge
              variant={isUnlocked ? 'default' : 'secondary'}
              className="shrink-0 text-[10px] px-1.5 py-0 h-4.5 font-normal"
            >
              {isUnlocked ? '已获得' : '未解锁'}
            </UiBadge>
          </div>

          {/* 简介 */}
          {description && (
            <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap break-words">
              {description}
            </p>
          )}

          {/* 独立获取条件（避免与简介重复） */}
          {showSeparateCondition && (
            <div className="text-xs text-muted-foreground leading-relaxed">
              <span className="font-medium text-popover-foreground/80">获取条件：</span>
              {conditionText}
            </div>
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

          {/* 底部时间 / 操作提示 */}
          <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
            {isUnlocked && badge.earnedAt ? (
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3 w-3 shrink-0 opacity-75" />
                <Time date={badge.earnedAt} format="YYYY.MM.DD" />
              </span>
            ) : (
              <span>{isUnlocked ? '已收录' : '待解锁'}</span>
            )}
            <span className="text-primary/80">点击查看详情</span>
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
