import { Trophy, Coins, Crown, AlertCircle } from 'lucide-react';
import Link from '@/components/common/Link';
import UserAvatar from '@/components/user/UserAvatar';
import { cn } from '@/lib/utils';

/**
 * 排行榜页面
 * 包含余额榜/财富榜口径说明、本人当前排名卡片、领奖台、完整榜单与显式异常态
 */
function Podium({ top3, rankType, currentUserId, currencyName, hasMore }) {
  const [first, second, third] = [top3[0], top3[1], top3[2]];

  const PodiumItem = ({ user, rank, className }) => {
    if (!user) return <div className={cn('flex-1', className)} />;
    const isFirst = rank === 1;
    const isSecond = rank === 2;
    const isThird = rank === 3;
    const isCurrentUser = currentUserId === user.userId;
    const displayName = user.name || user.username;
    const score = rankType === 'balance' ? user.balance : user.totalEarned;

    return (
      <div className={cn('flex flex-col items-center z-10', className)}>
        <div className="relative mb-3 sm:mb-4">
          {isFirst && (
            <Crown className="absolute -top-6 left-1/2 -translate-x-1/2 w-6 h-6 sm:w-7 sm:h-7 text-amber-500 fill-amber-500" />
          )}
          <div
            className={cn(
              'rounded-full p-1 border-4',
              isFirst && 'border-amber-400 bg-amber-500/15',
              isSecond && 'border-slate-300 dark:border-slate-500 bg-slate-500/15',
              isThird && 'border-amber-700/70 bg-amber-700/15'
            )}
          >
            <UserAvatar
              url={user.avatar}
              name={displayName}
              size={isFirst ? 'xl' : 'lg'}
              className="border-2 border-background"
              modifiers="embed,s_200x200"
              frameMetadata={user.avatarFrame?.itemMetadata}
            />
          </div>
          <div
            className={cn(
              'absolute -bottom-3 left-1/2 -translate-x-1/2 flex items-center justify-center w-6 h-6 sm:w-7 sm:h-7 rounded-full font-bold text-white shadow-sm text-xs tabular-nums',
              isFirst && 'bg-amber-500',
              isSecond && 'bg-slate-400 dark:bg-slate-500',
              isThird && 'bg-amber-700'
            )}
          >
            {rank}
          </div>
        </div>
        <Link
          href={`/users/${user.username}`}
          className={cn(
            'text-center group p-2 rounded-lg hover:bg-muted/50 transition-colors w-full max-w-36 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            isCurrentUser && 'bg-primary/5 ring-1 ring-primary/20'
          )}
        >
          <div
            className={cn(
              'font-bold text-sm sm:text-base truncate w-full group-hover:text-primary transition-colors',
              isCurrentUser && 'text-primary'
            )}
          >
            {displayName}
          </div>
          <div className="flex items-center justify-center gap-1 mt-1 text-xs sm:text-sm font-semibold">
            <Coins
              className={cn(
                'w-3.5 h-3.5 shrink-0',
                isFirst ? 'text-amber-500' : 'text-muted-foreground'
              )}
            />
            <span className="tabular-nums">{score}</span>
            <span className="text-xs font-normal text-muted-foreground hidden sm:inline">
              {currencyName}
            </span>
          </div>
        </Link>
      </div>
    );
  };

  return (
    <div
      className={cn(
        'flex justify-center items-end gap-3 sm:gap-8 pb-8 pt-14',
        hasMore && 'mb-2 border-b border-border/60'
      )}
    >
      <PodiumItem user={second} rank={2} className="order-1 flex-1 sm:flex-none" />
      <PodiumItem user={first} rank={1} className="order-2 flex-1 sm:flex-none -mt-8 sm:-mt-12" />
      <PodiumItem user={third} rank={3} className="order-3 flex-1 sm:flex-none" />
    </div>
  );
}

function RankItem({ user, index, rankType, currentUserId, currencyName }) {
  const isCurrentUser = currentUserId === user.userId;
  const rank = index + 1;
  const score = rankType === 'balance' ? user.balance : user.totalEarned;
  const displayName = user.name || user.username;

  return (
    <Link
      href={`/users/${user.username}`}
      className="block group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div
        className={cn(
          'flex items-center gap-3 sm:gap-5 px-3 py-3 sm:px-4 sm:py-3.5 rounded-xl transition-colors hover:bg-muted/50 border border-transparent',
          isCurrentUser && 'bg-primary/5 hover:bg-primary/10 border-primary/20'
        )}
      >
        <div
          className={cn(
            'w-8 text-center font-bold text-base tabular-nums text-muted-foreground group-hover:text-foreground transition-colors',
            isCurrentUser && 'text-primary'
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
            <div className="flex items-center gap-2">
              <span className={cn('font-medium truncate', isCurrentUser && 'text-primary font-semibold')}>
                {displayName}
              </span>
              {isCurrentUser && (
                <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full whitespace-nowrap">
                  我
                </span>
              )}
            </div>
            {user.checkInStreak > 0 && (
              <div className="text-xs text-muted-foreground truncate">
                连续签到 {user.checkInStreak} 天
              </div>
            )}
          </div>
        </div>
        <div className="text-right shrink-0 ml-2">
          <div className="flex items-center justify-end gap-1.5 font-bold text-foreground/80 group-hover:text-foreground transition-colors">
            <Coins className="h-4 w-4 text-amber-500/80 group-hover:text-amber-500 transition-colors" />
            <span className="tabular-nums text-base">{score}</span>
            <span className="text-xs font-normal text-muted-foreground hidden sm:inline">
              {currencyName}
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
}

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

  const myScore = myRank
    ? rankType === 'balance'
      ? myRank.balance
      : myRank.totalEarned
    : 0;

  return (
    <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
              <Trophy className="h-6 w-6 text-amber-500 shrink-0" />
              {currencyName}排行榜
            </h1>
            <p className="text-muted-foreground text-sm mt-1">{rankDescription}</p>
          </div>
          <div className="inline-flex bg-muted p-1 rounded-lg self-start sm:self-auto">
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

        {/* 我的当前排名提示卡 */}
        {myRank && (
          <div className="card-base px-4 py-3 flex items-center justify-between gap-3 bg-primary/[0.03] border-primary/20">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex items-center justify-center min-w-9 h-7 px-2 rounded-full bg-primary/10 text-primary text-xs font-bold tabular-nums shrink-0">
                #{myRank.rank}
              </span>
              <UserAvatar
                url={myRank.avatar}
                name={myRank.name || myRank.username}
                size="sm"
              />
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground truncate">
                  我的当前排名：{myRank.rank <= 50 ? `第 ${myRank.rank} 名` : `第 ${myRank.rank} 名（前 50 名以外）`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground shrink-0 tabular-nums">
              <Coins className="h-4 w-4 text-amber-500" />
              <span>{myScore}</span>
              <span className="text-xs font-normal text-muted-foreground">{currencyName}</span>
            </div>
          </div>
        )}

        <div className="card-base p-3 sm:p-6">
          {error ? (
            <div className="text-center py-12 space-y-2">
              <AlertCircle className="h-10 w-10 text-destructive mx-auto" />
              <h3 className="text-base font-medium text-foreground">加载失败</h3>
              <p className="text-sm text-muted-foreground">{error}</p>
            </div>
          ) : ranking.length === 0 ? (
            <div className="text-center py-12">
              <Trophy className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-base font-semibold mb-1">暂无排行数据</h3>
              <p className="text-sm text-muted-foreground">还没有用户获得{currencyName}</p>
            </div>
          ) : (
            <div>
              <Podium
                top3={ranking.slice(0, 3)}
                rankType={rankType}
                currentUserId={currentUserId}
                currencyName={currencyName}
                hasMore={ranking.length > 3}
              />
              {ranking.length > 3 && (
                <div className="space-y-1 mt-4">
                  {ranking.slice(3).map((user, index) => (
                    <RankItem
                      key={user.userId}
                      user={user}
                      index={index + 3}
                      rankType={rankType}
                      currentUserId={currentUserId}
                      currencyName={currencyName}
                    />
                  ))}
                </div>
              )}
              <div className="mt-4 pt-3 border-t border-border/50 text-center text-xs text-muted-foreground">
                仅展示前 50 名成员
              </div>
            </div>
          )}
        </div>
      </div>
  );
}
