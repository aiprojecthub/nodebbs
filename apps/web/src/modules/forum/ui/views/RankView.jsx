import { Trophy, Coins, Crown, Medal, AlertCircle } from 'lucide-react';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import { ExtensionSlot } from '@/extensions/ExtensionSlot';
import { cn } from '@/lib/utils';

function formatScore(value) {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : '0';
}

const PODIUM_STYLES = {
  1: {
    medal:
      'h-7 px-3 bg-linear-to-br from-amber-300 via-amber-400 to-amber-500 text-amber-950 shadow-sm',
    halo: 'bg-amber-400/20 dark:bg-amber-400/15 blur-2xl -inset-3',
    watermark: 'text-[7.5rem] text-amber-500/[0.065] dark:text-amber-400/[0.075]',
    elevation: 'shadow-md hover:shadow-lg pt-7 pb-6 px-5 sm:min-h-[19rem]',
    avatarSize: 'xl',
    avatarClass: 'h-20 w-20 text-2xl',
    scoreClass: 'text-2xl',
    icon: Crown,
    label: '第 1 名',
    orderClass: 'order-1 sm:order-2',
  },
  2: {
    medal:
      'h-6.5 px-2.5 bg-linear-to-br from-slate-200 via-slate-300 to-slate-400 dark:from-slate-500 dark:via-slate-400 dark:to-slate-500 text-slate-900 dark:text-slate-950 shadow-xs',
    halo: 'bg-slate-400/15 dark:bg-slate-400/12 blur-xl -inset-2.5',
    watermark: 'text-[6.5rem] text-foreground/[0.04]',
    elevation: 'shadow-sm hover:shadow-md pt-6 pb-5 px-4 sm:min-h-[17.25rem]',
    avatarSize: 'lg',
    avatarClass: 'h-16 w-16 text-xl',
    scoreClass: 'text-xl',
    icon: Medal,
    label: '第 2 名',
    orderClass: 'order-2 sm:order-1',
  },
  3: {
    medal:
      'h-6.5 px-2.5 bg-linear-to-br from-amber-600 via-orange-700 to-amber-800 text-amber-50 shadow-xs',
    halo: 'bg-amber-700/15 dark:bg-amber-600/12 blur-xl -inset-2.5',
    watermark: 'text-[6.5rem] text-amber-700/[0.05] dark:text-amber-500/[0.06]',
    elevation: 'shadow-sm hover:shadow-md pt-5 pb-5 px-4 sm:min-h-[16rem]',
    avatarSize: 'lg',
    avatarClass: 'h-16 w-16 text-xl',
    scoreClass: 'text-xl',
    icon: Medal,
    label: '第 3 名',
    orderClass: 'order-3',
  },
};

/**
 * 前三名立体景深荣誉卡片
 * - 无彩色边框与边缘色条：通过阶梯高度、景深阴影、立体金属奖牌、大号水印、头像氛围光与社区荣誉资产体现层次
 * - 移动端按 1 → 2 → 3 排列，桌面端按 2 - 1 - 3 阶梯排列
 */
function Podium({ top3, rankType, currentUserId, currencyName }) {
  const entries = top3.map((user, idx) => ({ user, rank: idx + 1 }));

  const gridClass =
    entries.length === 1
      ? 'grid-cols-1 max-w-xs mx-auto'
      : entries.length === 2
        ? 'grid-cols-1 sm:grid-cols-2 max-w-xl mx-auto'
        : 'grid-cols-1 sm:grid-cols-3';

  return (
    <div className={cn('grid gap-4 items-end', gridClass)}>
      {entries.map(({ user, rank }) => {
        const style = PODIUM_STYLES[rank] || PODIUM_STYLES[3];
        const RankIcon = style.icon;
        const isFirst = rank === 1;
        const isCurrentUser = currentUserId === user.userId;
        const displayName = user.name || user.username;
        const score = rankType === 'balance' ? user.balance : user.totalEarned;
        const secondaryScore = rankType === 'balance' ? user.totalEarned : user.balance;
        const secondaryLabel = rankType === 'balance' ? '累计获得' : '当前余额';
        const showUsername = Boolean(user.username && user.username !== displayName);

        return (
          <div
            key={user.userId}
            className={cn(
              'card-base isolate group relative overflow-hidden rounded-xl flex flex-col items-center text-center transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5',
              style.elevation,
              entries.length === 3 && style.orderClass
            )}
          >
            {/* 背景巨型水印名次（-z-10 位于 card isolate 层最底，保证不遮挡正文与点击层） */}
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none select-none absolute -right-1.5 -top-4 -z-10 font-black leading-none tracking-tighter tabular-nums',
                style.watermark
              )}
            >
              {rank}
            </span>

            {/* 立体金属奖牌胶囊 */}
            <div className="relative mb-4 flex items-center justify-center gap-1.5">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full text-[11px] font-bold tracking-wide tabular-nums',
                  style.medal
                )}
              >
                <RankIcon className={cn('h-3.5 w-3.5 shrink-0', isFirst && 'fill-current')} />
                {style.label}
              </span>
              {isCurrentUser && (
                <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                  我
                </span>
              )}
            </div>

            {/* 头像与柔和径向光晕（预留充足留白供头像框完整展示） */}
            <div className="relative my-2">
              <div
                aria-hidden="true"
                className={cn('pointer-events-none absolute rounded-full', style.halo)}
              />
              <div className="relative transition-transform duration-300 group-hover:scale-105">
                <UserAvatar
                  url={user.avatar}
                  name={displayName}
                  size={style.avatarSize}
                  className={style.avatarClass}
                  modifiers="embed,s_200x200"
                  frameMetadata={user.avatarFrame?.itemMetadata}
                />
              </div>
            </div>

            {/* 身份信息（stretched link after:z-10 覆盖整张卡片，勋章层 z-20 保留悬停提示交互） */}
            <div className="mt-3 w-full min-w-0 space-y-1">
              <Link
                href={`/users/${user.username}`}
                className="font-semibold text-sm sm:text-base leading-snug text-foreground truncate block group-hover:text-primary transition-colors after:absolute after:inset-0 after:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                {displayName}
              </Link>

              <div className="flex items-center justify-center gap-1.5 flex-wrap text-xs text-muted-foreground">
                {user.displayRole?.name && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 text-[11px] font-medium text-foreground/80">
                    {user.displayRole.color && (
                      <span
                        className="h-1.5 w-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: user.displayRole.color }}
                      />
                    )}
                    {user.displayRole.name}
                  </span>
                )}
                {showUsername && (
                  <span className="truncate max-w-full">@{user.username}</span>
                )}
              </div>
            </div>

            {/* 展示勋章行（通过 ExtensionSlot 解耦 badges 扩展，最多 3 枚，z-20 保留悬停详情交互） */}
            <ExtensionSlot
              name="user.badges"
              slotProps={{
                badges: user.badges,
                max: 3,
                size: 'md',
                className: 'relative z-20 mt-2.5 justify-center',
              }}
            />

            {/* 底部主副积分数值 */}
            <div className="relative mt-auto pt-4 w-full">
              <div className="pt-3 border-t border-border/50 space-y-1 tabular-nums">
                <div className="flex items-baseline justify-center gap-1.5">
                  <Coins
                    className={cn(
                      'h-4 w-4 self-center shrink-0',
                      isFirst ? 'text-amber-500' : 'text-amber-500/75'
                    )}
                  />
                  <span className={cn('font-bold tracking-tight text-foreground', style.scoreClass)}>
                    {formatScore(score)}
                  </span>
                  <span className="text-xs text-muted-foreground">{currencyName}</span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {secondaryLabel} {formatScore(secondaryScore)}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * 榜单普通行（第 4~50 名）
 */
function RankItem({ user, rank, rankType, currentUserId, currencyName }) {
  const isCurrentUser = currentUserId === user.userId;
  const score = rankType === 'balance' ? user.balance : user.totalEarned;
  const displayName = user.name || user.username;
  const showUsername = Boolean(user.username && user.username !== displayName);

  return (
    <Link
      href={`/users/${user.username}`}
      className={cn(
        'group flex items-center gap-3 px-4 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        isCurrentUser ? 'bg-muted/45 hover:bg-muted/65' : 'hover:bg-muted/30'
      )}
    >
      <div
        className={cn(
          'w-9 text-center text-sm font-semibold tabular-nums shrink-0',
          isCurrentUser ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'
        )}
      >
        {rank}
      </div>

      <div className="flex-1 min-w-0 flex items-center gap-3">
        <UserAvatar
          url={user.avatar}
          name={displayName}
          size="md"
          modifiers="embed,s_200x200"
          frameMetadata={user.avatarFrame?.itemMetadata}
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium text-foreground truncate group-hover:text-primary transition-colors">
              {displayName}
            </span>
            {isCurrentUser && (
              <span className="inline-flex items-center rounded-full bg-background border border-border px-2 py-0.5 text-[10px] font-medium text-foreground shrink-0">
                我
              </span>
            )}
          </div>
          {(showUsername || user.displayRole?.name) && (
            <div className="text-xs text-muted-foreground truncate mt-0.5">
              {showUsername ? `@${user.username}` : user.displayRole.name}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 text-right tabular-nums pl-2">
        <div className="inline-flex items-baseline gap-1">
          <Coins className="h-3.5 w-3.5 self-center text-amber-500/80 group-hover:text-amber-500 transition-colors shrink-0" />
          <span className="text-sm sm:text-base font-semibold text-foreground">
            {formatScore(score)}
          </span>
          <span className="text-xs text-muted-foreground hidden sm:inline">
            {currencyName}
          </span>
        </div>
      </div>
    </Link>
  );
}

/**
 * 排行榜页面
 * 包含余额榜/财富榜切换、本人当前排名实底卡片、三栏立体荣誉领奖台与现代分隔线榜单
 */
export default function RankView({
  rankType,
  currentUserId,
  currencyName,
  ranking = [],
  myRank = null,
  error = null,
}) {
  const rankDescription =
    rankType === 'balance'
      ? `按当前可用${currencyName}余额排序（不含管理员）`
      : `按历史累计获得的${currencyName}总量排序（不含管理员）`;

  const scoreColumnLabel = rankType === 'balance' ? `当前${currencyName}` : `累计${currencyName}`;

  const myScore = myRank
    ? rankType === 'balance'
      ? myRank.balance
      : myRank.totalEarned
    : 0;

  return (
    <div className="space-y-5">
      {/* 页面头部与榜单切换 */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/12 text-amber-500 shrink-0">
              <Trophy className="h-4.5 w-4.5" />
            </span>
            <span className="truncate">{currencyName}排行榜</span>
          </h1>
          <p className="text-muted-foreground text-sm mt-1.5">{rankDescription}</p>
        </div>

        <div className="inline-flex bg-muted/80 p-1 rounded-lg border border-border/50 self-start sm:self-auto shrink-0">
          <Link
            href="/rank?type=balance"
            scroll={false}
            replace
            className={cn(
              'px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              rankType === 'balance'
                ? 'bg-background shadow-xs text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            余额榜
          </Link>
          <Link
            href="/rank?type=totalEarned"
            scroll={false}
            replace
            className={cn(
              'px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              rankType === 'totalEarned'
                ? 'bg-background shadow-xs text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            财富榜
          </Link>
        </div>
      </div>

      {/* 我的当前排名卡（实底中性卡片，无主色边框） */}
      {myRank && (
        <div className="card-base px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center min-w-10 h-7 px-2.5 rounded-md bg-muted text-foreground text-xs font-bold tabular-nums shrink-0">
              #{myRank.rank}
            </span>
            <UserAvatar
              url={myRank.avatar}
              name={myRank.name || myRank.username}
              size="sm"
              modifiers="embed,s_200x200"
              frameMetadata={myRank.avatarFrame?.itemMetadata}
            />
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground truncate">
                我的当前排名 · 第 {myRank.rank} 名
              </div>
              {myRank.rank > 50 && (
                <div className="text-xs text-muted-foreground">
                  暂未进入前 50 名榜单
                </div>
              )}
            </div>
          </div>
          <div className="inline-flex items-baseline gap-1 text-sm font-semibold text-foreground shrink-0 tabular-nums">
            <Coins className="h-3.5 w-3.5 self-center text-amber-500 shrink-0" />
            <span className="text-base font-bold">{formatScore(myScore)}</span>
            <span className="text-xs font-normal text-muted-foreground">{currencyName}</span>
          </div>
        </div>
      )}

      {/* 主榜区域 */}
      {error ? (
        <div className="card-base py-14 px-4 text-center space-y-2">
          <div className="h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-3">
            <AlertCircle className="h-6 w-6 text-destructive" />
          </div>
          <h3 className="text-base font-semibold text-foreground">加载失败</h3>
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
      ) : ranking.length === 0 ? (
        <div className="card-base border-dashed py-14 px-4 text-center">
          <div className="h-12 w-12 rounded-full bg-muted/60 flex items-center justify-center mx-auto mb-3">
            <Trophy className="h-6 w-6 text-muted-foreground/50" />
          </div>
          <h3 className="text-base font-semibold text-foreground mb-1">暂无排行数据</h3>
          <p className="text-sm text-muted-foreground">还没有成员获得{currencyName}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Top 3 立体景深领奖台 */}
          <Podium
            top3={ranking.slice(0, 3)}
            rankType={rankType}
            currentUserId={currentUserId}
            currencyName={currencyName}
          />

          {/* 第 4~50 名列表 */}
          {ranking.length > 3 && (
            <div className="card-base overflow-hidden">
              <div className="px-4 py-2.5 bg-muted/35 border-b border-border/60 flex items-center gap-3 text-xs font-medium text-muted-foreground">
                <span className="w-9 text-center shrink-0">排名</span>
                <span className="flex-1 min-w-0">成员</span>
                <span className="shrink-0 text-right">{scoreColumnLabel}</span>
              </div>

              <div className="divide-y divide-border/50">
                {ranking.slice(3).map((user, index) => (
                  <RankItem
                    key={user.userId}
                    user={user}
                    rank={index + 4}
                    rankType={rankType}
                    currentUserId={currentUserId}
                    currencyName={currencyName}
                  />
                ))}
              </div>
            </div>
          )}

          <p className="text-center text-xs text-muted-foreground pt-1">
            {ranking.length >= 50
              ? '榜单仅展示前 50 名成员'
              : `当前共 ${ranking.length} 名成员上榜`}
          </p>
        </div>
      )}
    </div>
  );
}
