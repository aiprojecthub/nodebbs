import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/common/DataTable';
import { TransactionTypeBadge } from './TransactionTypeBadge';
import Time from '@/components/common/Time';
import Link from '@/components/common/Link';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { extensionRegistry } from '@/extensions';
import { getPostHref } from '@/utils/topicHref';
import { formatCurrencyAmount } from '../../utils/formatters';

function formatAmount(amount, precision = 0) {
  if (typeof amount !== 'number') return '0';
  const sign = amount > 0 ? '+' : '';
  return `${sign}${formatCurrencyAmount(amount, precision)}`;
}

function getAmountColorClass(amount) {
    if (amount > 0) return 'text-green-600';
    if (amount < 0) return 'text-red-600';
    return 'text-muted-foreground';
}

/**
 * 带有搜索功能的账本交易历史表格 (通用版)
 * @param {Object} props
 * @param {Array} props.transactions - 交易记录数组
 * @param {boolean} props.loading - 加载状态
 * @param {Object} props.pagination - 分页信息 { page, total, limit, onPageChange }
 * @param {boolean} [props.showUserColumn=true] - 是否显示用户列 (用户自己查看时不需要)
 * @param {boolean} [props.compact=false] - 是否紧凑模式 (无 Card 外壳)
 */
export function LedgerTransactionTable({
  transactions,
  loading,
  pagination,
  showUserColumn = true,
  isAdmin = false,
  compact = false,
}) {
  const columns = [
    {
      label: 'ID',
      key: 'id',
      render: (value) => <span className="text-muted-foreground">#{value}</span>,
    },
    ...(showUserColumn ? [{
      label: '用户',
      key: 'username',
      render: (value, row) => (
        <a
          href={`/users/${row.username}`}
          className="hover:underline text-primary"
          target="_blank"
          rel="noopener noreferrer"
        >
          {row.username}
        </a>
      ),
    }] : []),
    {
      label: '应用货币',
      key: 'currencyName',
      render: (value, row) => (
        <span className="text-sm" title={row.currencyCode}>
          {value || row.currencyCode}
        </span>
      )
    },
    {
      label: '类型',
      key: 'type',
      render: (value, row) => {
        let meta = row.metadata;
        if (typeof meta === 'string') {
          try {
            meta = JSON.parse(meta);
          } catch (e) {
            // ignore error
          }
        }
        return <TransactionTypeBadge type={value} amount={row.amount} meta={meta} />;
      },
    },
    {
      label: '金额',
      key: 'amount',
      render: (value, row) => (
        <span className={`font-semibold tabular-nums ${getAmountColorClass(value)}`}>
          {formatAmount(value, row.currencyPrecision ?? 0)}
        </span>
      ),
    },
    {
      label: '余额',
      key: 'balance',
      render: (value, row) => (
        <span className="font-medium tabular-nums">
          {formatCurrencyAmount(value, row.currencyPrecision ?? 0)}
        </span>
      ),
    },
    ...(isAdmin
      ? [
          {
            label: '关联单据',
            key: 'referenceId',
            render: (value, row) => {
              if (!value) {
                return <span className="text-xs text-muted-foreground">-</span>;
              }
              const refMeta = extensionRegistry.findContribution(
                'ledger.referenceTypes',
                (item) => item.type === row.referenceType
              );
              const href = refMeta?.getAdminHref?.(value, row) || null;
              const displayId = row.referenceType === 'reversal' ? `#${value}` : value;
              const typeLabel = refMeta?.label || row.referenceType;
              return (
                <div className="space-y-0.5">
                  {typeLabel && (
                    <div className="text-[11px] text-muted-foreground">{typeLabel}</div>
                  )}
                  {href ? (
                    <Link
                      href={href}
                      className="font-mono text-xs text-primary hover:underline break-all"
                    >
                      {displayId}
                    </Link>
                  ) : (
                    <span className="font-mono text-xs text-muted-foreground break-all">
                      {displayId}
                    </span>
                  )}
                </div>
              );
            },
          },
        ]
      : []),
    {
      label: '描述',
      key: 'description',
    render: (value, row) => {
        let meta = row.metadata;
        if (typeof meta === 'string') {
          try {
            meta = JSON.parse(meta);
          } catch (e) {
            console.error('Failed to parse metadata:', e);
          }
        }
        
        const hasBonus = meta && meta.effectBonus > 0;
        
        // 1. 通用内容打赏（兼容历史 reward_post 与未来任意 reward_* 类型）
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

          const badgeInfo = hasBonus ? (
            <span className="ml-2 text-xs text-amber-600 font-medium whitespace-nowrap">
              (勋章加成 +{meta.effectBonus})
            </span>
          ) : null;

          if (href) {
            return (
              <div className="flex flex-col">
                <span className="text-sm">
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline text-primary"
                  >
                    {text}
                  </a>
                  {badgeInfo}
                </span>
                {meta?.message && (
                  <span className="text-xs text-muted-foreground line-clamp-1">
                    留言: {meta.message}
                  </span>
                )}
              </div>
            );
          }
        }

        return (
          <div className="flex flex-col">
            <span className="text-sm text-muted-foreground line-clamp-1">
              {value || '-'}
              {hasBonus && (
                <span className="ml-2 text-xs text-amber-600 font-medium">
                  (勋章加成 +{meta.effectBonus})
                </span>
              )}
            </span>
          </div>
        );
      },
    },
    {
      label: '时间',
      key: 'createdAt',
      render: (value) => <Time date={value} fromNow />,
    },
  ];

  const content = loading ? (
    <div className="bg-card border border-border rounded-lg overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => (
              <TableHead key={index} className={column.width}>
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: 5 }).map((_, rowIndex) => (
            <TableRow key={rowIndex}>
              {columns.map((column, colIndex) => (
                <TableCell key={colIndex}>
                  <Skeleton className="h-4 w-full" />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ) : (
    <DataTable
      columns={columns}
      data={transactions}
      pagination={pagination}
      emptyMessage="暂无资金流水"
    />
  );

  if (compact) {
    return content;
  }

  return (
    <Card className="shadow-none bg-transparent border-0">
      <CardHeader className="px-0">
          <CardTitle>资金流水</CardTitle>
          <CardDescription>查看所有站内货币资金变动明细</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {content}
      </CardContent>
    </Card>
  );
}
