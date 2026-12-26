'use client';

import { useState, useEffect, useRef } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Wallet, Trophy, TrendingUp, CreditCard } from 'lucide-react';
import Link from '@/components/common/Link';
import { useProfileCapabilities } from '@/extensions/ProfileCapabilitiesContext';
import { ledgerApi } from '../../api';
import { rewardsApi } from '@/lib/api';
import { CheckInStatus } from '../../components/user/CheckInStatus';
import { UserTransactionList } from '../../components/user/UserTransactionList';
import { formatCurrencyAmount } from '../../utils/formatters';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

function AccountBalanceCard({ account, className }) {
  const precision = account.currency.precision ?? 0;

  return (
    <div
      className={cn(
        'card-base relative overflow-hidden p-5 flex flex-col justify-between gap-4',
        className
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute -top-2 -right-2 p-4 opacity-[0.06]"
      >
        <Wallet className="h-24 w-24" />
      </div>

      <div className="relative z-10 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">
          {account.currency.name}
        </span>
        {account.isFrozen && (
          <Badge variant="destructive" className="h-5 px-1.5 text-[11px]">
            已冻结
          </Badge>
        )}
      </div>

      <div className="relative z-10 flex items-baseline gap-2 tabular-nums">
        <span className="text-3xl font-bold tracking-tight text-foreground">
          {formatCurrencyAmount(account.balance, precision)}
        </span>
        {account.currency.symbol && (
          <span className="text-base font-medium text-muted-foreground">
            {account.currency.symbol}
          </span>
        )}
      </div>

      <div className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1">
          <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          累计获得：{formatCurrencyAmount(account.totalEarned, precision)}
        </span>
        {Number(account.frozenBalance) > 0 && (
          <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
            冻结中：{formatCurrencyAmount(account.frozenBalance, precision)}
          </Badge>
        )}
      </div>
    </div>
  );
}

export default function UserWalletPage() {
  const { user } = useAuth();
  const { recharge: isRechargeEnabled } = useProfileCapabilities();
  const [accounts, setAccounts] = useState([]);
  const [checkInStatus, setCheckInStatus] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const [transactions, setTransactions] = useState([]);
  const [txLoading, setTxLoading] = useState(true);
  const [currencyFilter, setCurrencyFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const limit = 20;

  const txSectionRef = useRef(null);

  // 加载资产账户与签到状态（仅初始化加载，翻页不重刷）
  useEffect(() => {
    if (!user?.id) return;
    let active = true;

    async function fetchOverview() {
      setOverviewLoading(true);
      try {
        const [accountsData, checkInResult] = await Promise.all([
          ledgerApi.getAccounts(),
          rewardsApi.getCheckInStatus().catch(() => null),
        ]);
        if (!active) return;
        setAccounts(accountsData || []);
        if (checkInResult) {
          setCheckInStatus({
            checkInStreak: checkInResult.checkInStreak,
            lastCheckInDate: checkInResult.lastCheckInDate,
          });
        }
      } catch (err) {
        console.error('Failed to load wallet overview:', err);
        if (active) {
          toast.error('获取钱包资产失败');
        }
      } finally {
        if (active) {
          setOverviewLoading(false);
        }
      }
    }

    fetchOverview();
    return () => {
      active = false;
    };
  }, [user?.id]);

  // 加载资金流水（独立状态，支持分页与多货币筛选）
  useEffect(() => {
    if (!user?.id) return;
    let active = true;

    async function fetchTransactions() {
      setTxLoading(true);
      try {
        const params = { page, limit, userId: user.id };
        if (currencyFilter !== 'all') {
          params.currency = currencyFilter;
        }
        const txData = await ledgerApi.getTransactions(params);
        if (!active) return;
        setTransactions(txData.items || []);
        setTotal(txData.total || 0);
      } catch (err) {
        console.error('Failed to load wallet transactions:', err);
        if (active) {
          toast.error('获取资金流水失败');
        }
      } finally {
        if (active) {
          setTxLoading(false);
        }
      }
    }

    fetchTransactions();
    return () => {
      active = false;
    };
  }, [user?.id, page, currencyFilter]);

  const handlePageChange = (newPage) => {
    setPage(newPage);
    txSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleCurrencyChange = (nextCurrency) => {
    setCurrencyFilter(nextCurrency);
    setPage(1);
  };

  const hasMultipleCurrencies = accounts.length > 1;

  return (
    <div className="space-y-6">
      {/* Hero Header（与账户充值、会员中心、积分商城、我的道具、我的勋章保持一致） */}
      <div className="relative overflow-hidden rounded-2xl bg-muted/30 border border-border/50 p-6">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start text-center md:text-left justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center justify-center md:justify-start gap-3">
              <span className="p-2 rounded-lg bg-primary/10 text-primary">
                <Wallet className="h-5 w-5" />
              </span>
              我的钱包
            </h1>
            <p className="text-muted-foreground text-sm md:text-base max-w-lg">
              查看资产余额、每日签到与资金收支明细。
            </p>
          </div>

          <div className="shrink-0 flex items-center gap-2">
            {isRechargeEnabled && (
              <Link href="/profile/recharge">
                <Button className="gap-2 shadow-sm">
                  <CreditCard className="h-4 w-4" />
                  账户充值
                </Button>
              </Link>
            )}
            <Link href="/rank">
              <Button
                variant="outline"
                className="gap-2 bg-background/50 backdrop-blur-sm hover:bg-background/80 transition-colors border-border/50 shadow-sm"
              >
                <Trophy className="h-4 w-4 text-amber-500" />
                查看排行榜
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* 资产与签到概览区：根据货币数量自适应排版，消除留白 */}
        {overviewLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="card-base p-5 md:col-span-2 space-y-4">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-9 w-36" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <div className="card-base p-5 space-y-4">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-9 w-24" />
              <Skeleton className="h-3.5 w-full" />
            </div>
          </div>
        ) : accounts.length === 1 && checkInStatus ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <AccountBalanceCard account={accounts[0]} className="md:col-span-2" />
            <CheckInStatus
              checkInStreak={checkInStatus.checkInStreak}
              lastCheckInDate={checkInStatus.lastCheckInDate}
              layout="card"
            />
          </div>
        ) : (
          <div className="space-y-4">
            {accounts.length > 0 && (
              <div
                className={cn(
                  'grid grid-cols-1 gap-4',
                  accounts.length === 2 && 'sm:grid-cols-2',
                  accounts.length >= 3 && 'sm:grid-cols-2 xl:grid-cols-3'
                )}
              >
                {accounts.map((account) => (
                  <AccountBalanceCard key={account.currency.code} account={account} />
                ))}
              </div>
            )}

            {checkInStatus && (
              <CheckInStatus
                checkInStreak={checkInStatus.checkInStreak}
                lastCheckInDate={checkInStatus.lastCheckInDate}
                layout="horizontal"
              />
            )}
          </div>
        )}

        {/* 资金流水区 */}
        <section ref={txSectionRef} className="space-y-3 scroll-mt-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-semibold text-foreground">资金流水</h2>
              {!txLoading && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  共 {total} 条
                </span>
              )}
            </div>

            {hasMultipleCurrencies && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  aria-pressed={currencyFilter === 'all'}
                  onClick={() => handleCurrencyChange('all')}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer',
                    currencyFilter === 'all'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60'
                  )}
                >
                  全部货币
                </button>
                {accounts.map((acc) => {
                  const active = currencyFilter === acc.currency.code;
                  return (
                    <button
                      key={acc.currency.code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleCurrencyChange(acc.currency.code)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer',
                        active
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60'
                      )}
                    >
                      {acc.currency.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <UserTransactionList
            transactions={transactions}
            loading={txLoading}
            showCurrency={hasMultipleCurrencies}
            pagination={{
              page,
              limit,
              total,
              onPageChange: handlePageChange,
            }}
          />
        </section>
    </div>
  );
}
