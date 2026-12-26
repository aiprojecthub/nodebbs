'use client';

import React from 'react';
import {
  Award,
  Calendar,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShoppingBag,
  X,
  Zap,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge as UiBadge } from '@/components/ui/badge';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';
import { clientExtensionRegistry, useOptionalDefaultCurrencyName } from '@/extensions/client';
import {
  getBadgeConditionText,
  getBadgeDescription,
  getBadgeEffectItems,
  isDistinctConditionText,
  parseBadgeCondition,
} from '../utils/badgeHelpers';

/**
 * 勋章详情弹窗（精致单栏橱窗布局，兼顾移动端查看与主页展示切换）
 */
export function BadgeDetailDialog({
  open,
  onOpenChange,
  badge,
  onToggleDisplay,
  isUpdating = false,
}) {
  const currencyName = useOptionalDefaultCurrencyName();
  const hasShop = clientExtensionRegistry.has('shop');

  if (!badge) return null;

  const isUnlocked = Boolean(badge.isOwned);
  const isDisplayed = badge.isDisplayed !== false;
  const description = getBadgeDescription(badge);
  const conditionText = getBadgeConditionText(badge);
  const condition = parseBadgeCondition(badge);
  const isManualBadge = badge.category === 'manual' || condition.type === 'manual';
  const showSeparateCondition = isDistinctConditionText(description, conditionText);
  const effectItems = getBadgeEffectItems(badge, currencyName);

  const handleToggle = () => {
    if (onToggleDisplay && badge.userBadgeId && !isUpdating) {
      onToggleDisplay(badge.userBadgeId, !isDisplayed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-md rounded-2xl flex flex-col p-0 gap-0 overflow-hidden border-border/70 shadow-xl"
        style={{ maxHeight: 'calc(100dvh - 2rem)' }}
      >
        <DialogDescription className="sr-only">
          查看勋章「{badge.name}」的说明、获取条件与佩戴增益
        </DialogDescription>

        {/* 顶部全出血展示舞台 */}
        <div
          className={cn(
            'relative shrink-0 h-48 sm:h-52 w-full border-b border-border/50 flex items-center justify-center overflow-hidden px-6 py-5',
            isUnlocked
              ? 'bg-linear-to-b from-primary/10 via-muted/30 to-muted/10'
              : 'bg-linear-to-b from-muted/50 via-muted/30 to-muted/15'
          )}
        >
          {/* 左上角状态标签 */}
          <div className="absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-4.5rem)]">
            {isUnlocked ? (
              <UiBadge className="rounded-full px-2.5 py-0.5 text-xs font-medium">
                <Award className="h-3 w-3" />
                已获得
              </UiBadge>
            ) : (
              <UiBadge
                variant="secondary"
                className="rounded-full bg-background/85 backdrop-blur-md border border-border/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
              >
                <Lock className="h-3 w-3" />
                未解锁
              </UiBadge>
            )}
            {effectItems.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 backdrop-blur-md px-2.5 py-0.5 text-xs font-medium">
                <Zap className="h-3 w-3 fill-current" />
                佩戴增益
              </span>
            )}
          </div>

          {/* 右上角关闭按钮 */}
          <button
            type="button"
            onClick={() => onOpenChange?.(false)}
            aria-label="关闭"
            className="absolute top-3.5 right-3.5 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-background/80 hover:bg-background text-muted-foreground hover:text-foreground border border-border/60 backdrop-blur-md shadow-2xs transition-colors active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          {/* 中央勋章大图 */}
          <div className="relative flex items-center justify-center">
            {isUnlocked && (
              <div
                aria-hidden="true"
                className="absolute inset-0 -m-6 rounded-full bg-primary/15 blur-2xl pointer-events-none"
              />
            )}
            {badge.iconUrl ? (
              <img
                src={badge.iconUrl}
                alt={badge.name}
                className={cn(
                  'relative h-28 w-28 sm:h-32 sm:w-32 object-contain drop-shadow-md',
                  !isUnlocked && 'grayscale opacity-60'
                )}
              />
            ) : (
              <Award
                className={cn(
                  'relative h-20 w-20',
                  isUnlocked ? 'text-primary/70' : 'text-muted-foreground/40'
                )}
              />
            )}
          </div>
        </div>

        {/* 中间无框信息流主体 */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
          <div className="space-y-2.5">
            <DialogTitle className="text-lg sm:text-xl font-bold leading-snug tracking-tight text-foreground break-words text-balance">
              {badge.name}
            </DialogTitle>

            {/* 精简行内元信息 */}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground tabular-nums">
              {isUnlocked ? (
                <>
                  {badge.earnedAt && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      获得于 <Time date={badge.earnedAt} format="YYYY.MM.DD" />
                    </span>
                  )}
                  <span
                    className={cn(
                      'inline-flex items-center gap-1',
                      badge.expiresAt && 'text-amber-600 dark:text-amber-400 font-medium'
                    )}
                  >
                    <Clock className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    {badge.expiresAt ? (
                      <>
                        <Time date={badge.expiresAt} fromNow />
                        到期
                      </>
                    ) : (
                      '永久有效'
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {isDisplayed ? (
                      <>
                        <Eye className="h-3.5 w-3.5 shrink-0 text-primary" />
                        主页展示中
                      </>
                    ) : (
                      <>
                        <EyeOff className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        已隐藏
                      </>
                    )}
                  </span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  达成条件后自动或人工解锁
                </span>
              )}
            </div>
          </div>

          {/* 完整说明 */}
          {description ? (
            <p className="text-sm leading-relaxed text-foreground/85 whitespace-pre-wrap break-words text-pretty">
              {description}
            </p>
          ) : !conditionText ? (
            <p className="text-sm text-muted-foreground">探索社区互动以解锁这枚专属勋章。</p>
          ) : null}

          {/* 获取条件（与简介不同时单独呈现，避免重复） */}
          {showSeparateCondition && (
            <div className="pt-3.5 border-t border-border/50 flex items-start gap-2 text-xs text-muted-foreground leading-relaxed">
              <Award className="h-3.5 w-3.5 shrink-0 mt-0.5 text-primary/80" />
              <span>
                <span className="font-medium text-foreground/80">获取条件</span>
                <span className="mx-1.5 opacity-50">·</span>
                {conditionText}
              </span>
            </div>
          )}

          {/* 佩戴增益 */}
          {effectItems.length > 0 && (
            <div className="pt-3.5 border-t border-border/50 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                <Zap className="h-3.5 w-3.5 fill-current" />
                <span>佩戴增益</span>
              </div>
              <ul className="space-y-1.5 text-xs text-foreground/85 list-none">
                {effectItems.map((effect) => (
                  <li key={effect.key} className="flex items-center gap-2 tabular-nums">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                    <span>{effect.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="shrink-0 px-6 py-4 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-3">
          {isUnlocked && onToggleDisplay && badge.userBadgeId ? (
            <>
              <span className="text-xs text-muted-foreground">
                {isDisplayed ? '当前将在个人主页与帖子旁展示' : '已隐藏，仅自己可在勋章页查看'}
              </span>
              <Button
                type="button"
                size="sm"
                variant={isDisplayed ? 'outline' : 'default'}
                onClick={handleToggle}
                disabled={isUpdating}
                className="shrink-0 h-8 px-3.5 active:scale-[0.96] transition-transform"
              >
                {isUpdating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isDisplayed ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                {isDisplayed ? '设为隐藏' : '设为展示'}
              </Button>
            </>
          ) : !isUnlocked && isManualBadge && hasShop ? (
            <>
              <span className="text-xs text-muted-foreground">
                可通过商城兑换或活动发放获取
              </span>
              <Link href="/profile/shop" onClick={() => onOpenChange?.(false)}>
                <Button size="sm" className="shrink-0 h-8 px-3.5">
                  <ShoppingBag className="h-3.5 w-3.5" />
                  逛逛商城
                </Button>
              </Link>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              {isUnlocked ? '已收录至你的个人勋章墙' : '达成获取条件后将自动发放至你的账号'}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
