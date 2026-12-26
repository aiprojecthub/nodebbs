import { Calendar, Flame } from 'lucide-react';
import Time from '@/components/common/Time';
import { cn } from '@/lib/utils';

/**
 * 每日签到状态卡片（支持紧凑卡片与横向条两种形态）
 * @param {Object} props
 * @param {number} props.checkInStreak - 当前连续签到天数
 * @param {string} props.lastCheckInDate - 上次签到时间 (ISO string)
 * @param {'card'|'horizontal'} [props.layout='card'] - 布局模式
 * @param {string} [props.className] - 额外类名
 */
export function CheckInStatus({
  checkInStreak,
  lastCheckInDate,
  layout = 'card',
  className,
}) {
  const streak = checkInStreak || 0;

  if (layout === 'horizontal') {
    return (
      <div
        className={cn(
          'card-base px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3',
          className
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Flame className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground">每日签到</div>
            <p className="text-xs text-muted-foreground">
              每日首次访问自动签到，连续签到可获额外奖励
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 sm:gap-5 shrink-0 tabular-nums pl-12 sm:pl-0">
          <div className="flex items-baseline gap-1">
            <span className="text-xs text-muted-foreground">连续</span>
            <span className="text-xl font-bold text-foreground">{streak}</span>
            <span className="text-xs text-muted-foreground">天</span>
          </div>
          {lastCheckInDate && (
            <>
              <div className="h-4 w-px bg-border" />
              <div className="text-xs text-muted-foreground">
                上次：<Time date={lastCheckInDate} fromNow className="text-foreground font-medium" />
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'card-base p-5 flex flex-col justify-between gap-4 h-full',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Flame className="h-4 w-4" />
          </span>
          每日签到
        </div>
        {lastCheckInDate && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <Calendar className="h-3 w-3 shrink-0 opacity-75" />
            <Time date={lastCheckInDate} fromNow />
          </span>
        )}
      </div>

      <div className="flex items-baseline gap-1.5 tabular-nums">
        <span className="text-3xl font-bold tracking-tight text-foreground">
          {streak}
        </span>
        <span className="text-sm text-muted-foreground">天连续签到</span>
      </div>

      <p className="text-xs text-muted-foreground leading-relaxed">
        每日首次访问自动签到，连续签到可获额外奖励
      </p>
    </div>
  );
}
