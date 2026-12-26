'use client';

import { ReceiptText, Sparkles } from 'lucide-react';
import Link from '@/components/common/Link';
import Time from '@/components/common/Time';
import { Skeleton } from '@/components/ui/skeleton';
import { Pager } from '@/components/common/Pagination';
import { cn } from '@/lib/utils';
import { getPostHref } from '@/utils/topicHref';
import { TransactionTypeBadge } from '../common/TransactionTypeBadge';
import { formatCurrencyAmount } from '../../utils/formatters';

function parseMeta(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function formatSignedAmount(amount, precision = 0) {
  if (typeof amount !== 'number') return '0';
  const sign = amount > 0 ? '+' : '';
  return `${sign}${formatCurrencyAmount(amount, precision)}`;
}

function getAmountColorClass(amount) {
  if (amount > 0) return 'text-emerald-600 dark:text-emerald-400';
  if (amount < 0) return 'text-rose-600 dark:text-rose-400';
  return 'text-muted-foreground';
}

function resolveDescriptionBlock(row, meta) {
  const hasBonus = Number(meta?.effectBonus) > 0;

  if (row.type === 'reward_post' || row.type?.startsWith('reward_')) {
    const isIncoming = row.amount > 0;
    const fallbackHref = getPostHref(meta?.topicId, meta?.postNumber);
    const href = meta?.href || fallbackHref;

    let text = row.description;
    if (!text) {
      if (row.type === 'reward_post' && meta?.isTopic !== undefined) {
        text = isIncoming
          ? (meta.isTopic ? '收到话题打赏' : '收到回复打赏')
          : (meta.isTopic ? '打赏话题' : '打赏回复');
      } else {
        text = meta?.message || (isIncoming ? '收到打赏' : '打赏内容');
      }
    }

    return {
      text,
      href,
      message: meta?.message && meta.message !== text ? meta.message : null,
      effectBonus: hasBonus ? meta.effectBonus : 0,
    };
  }

  return {
    text: row.description || '',
    href: null,
    message: null,
    effectBonus: hasBonus ? meta.effectBonus : 0,
  };
}

/**
 * 用户端钱包账单流（移动端与桌面端自适应，替代后台多列数据表）
 */
export function UserTransactionList({
  transactions = [],
  loading = false,
  pagination = null,
  showCurrency = false,
}) {
  if (loading && transactions.length === 0) {
    return (
      <div className="card-base divide-y divide-border/60 overflow-hidden">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="h-4 w-40" />
              </div>
              <Skeleton className="h-3.5 w-24" />
            </div>
            <div className="space-y-1.5 flex flex-col items-end shrink-0">
              <Skeleton className="h-5 w-14" />
              <Skeleton className="h-3.5 w-20" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (transactions.length === 0) {
    return (
      <div className="card-base border-dashed py-12 px-4 text-center">
        <div className="h-12 w-12 rounded-full bg-muted/50 flex items-center justify-center mx-auto mb-3">
          <ReceiptText className="h-6 w-6 text-muted-foreground/50" />
        </div>
        <h3 className="text-sm font-semibold text-foreground mb-1">暂无资金流水</h3>
        <p className="text-xs text-muted-foreground">
          参与签到、社区互动或商城交易后，收支明细将记录在这里
        </p>
      </div>
    );
  }

  const totalPages = pagination
    ? Math.max(1, Math.ceil((pagination.total || 0) / (pagination.limit || 20)))
    : 1;

  return (
    <div className="space-y-3">
      <div
        aria-busy={loading}
        className={cn(
          'card-base divide-y divide-border/60 overflow-hidden transition-opacity',
          loading && 'opacity-60 pointer-events-none'
        )}
      >
        {transactions.map((row) => {
          const meta = parseMeta(row.metadata);
          const desc = resolveDescriptionBlock(row, meta);
          const precision = row.currencyPrecision ?? 0;

          return (
            <div
              key={row.id}
              className="px-4 py-3.5 flex items-start justify-between gap-4 hover:bg-muted/25 transition-colors"
            >
              {/* 左侧：类型、说明与时间 */}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <TransactionTypeBadge
                    type={row.type}
                    amount={row.amount}
                    meta={meta}
                    className="text-xs px-2 py-0.5"
                  />
                  {showCurrency && (row.currencyName || row.currencyCode) && (
                    <span className="inline-flex items-center rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {row.currencyName || row.currencyCode}
                    </span>
                  )}
                  {desc.effectBonus > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                      <Sparkles className="h-3 w-3 shrink-0" />
                      勋章加成 +{desc.effectBonus}
                    </span>
                  )}
                </div>

                {desc.text && (
                  <div className="text-sm text-foreground/90 leading-snug break-words">
                    {desc.href ? (
                      <Link
                        href={desc.href}
                        className="text-primary hover:underline"
                      >
                        {desc.text}
                      </Link>
                    ) : (
                      <span>{desc.text}</span>
                    )}
                  </div>
                )}

                {desc.message && (
                  <p className="text-xs text-muted-foreground leading-relaxed break-words">
                    留言：{desc.message}
                  </p>
                )}

                <div className="text-xs text-muted-foreground tabular-nums">
                  <Time date={row.createdAt} fromNow />
                </div>
              </div>

              {/* 右侧：金额与变动后余额 */}
              <div className="shrink-0 text-right space-y-0.5 tabular-nums pt-0.5">
                <div className={cn('text-base font-bold leading-tight', getAmountColorClass(row.amount))}>
                  {formatSignedAmount(row.amount, precision)}
                </div>
                <div className="text-xs text-muted-foreground">
                  余额 {formatCurrencyAmount(row.balance, precision)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {pagination && totalPages > 1 && (
        <Pager
          total={pagination.total}
          page={pagination.page}
          pageSize={pagination.limit}
          onPageChange={pagination.onPageChange}
        />
      )}
    </div>
  );
}
